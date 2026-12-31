import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { RulesService } from '../rules/rules.service';
import { PeriodsService } from '../core/periods.service';
import { ObligationsService } from '../payments/obligations.service';
import { AppError } from '../common/errors';
import { round2, toAmount } from '../common/money';
import { sha256 } from '../common/crypto';
import { Principal } from '../rbac/request-context';
import { computePayslip } from '../tax/engine/kernel';
import { dueDateFor, isoDate } from '../tax/engine/ruleset';

interface EmployeeRow {
  id: string;
  full_name: string;
  position: string | null;
  department: string | null;
  status: string;
  start_date: string;
  end_date: string | null;
}

interface ContractRow {
  employee_id: string;
  gross_salary: string;
  allowances: string;
  effective_from: string;
  effective_to: string | null;
}

@Injectable()
export class PayrollService {
  private readonly logger = new Logger('Payroll');

  constructor(
    private readonly db: DatabaseService,
    private readonly rules: RulesService,
    private readonly periods: PeriodsService,
    private readonly obligations: ObligationsService,
    private readonly audit: AuditService,
  ) {}

  /* ------------------------------------------------------------ employees -- */

  async listEmployees(principal: Principal) {
    const rows = await this.db.query<Record<string, unknown>>(
      `select e.id, e.full_name, e.position, e.department, e.start_date, e.end_date, e.status,
              e.personal_id_last4, e.bank_account_masked,
              c.gross_salary, c.allowances, c.contract_type, c.weekly_hours
         from employees e
         left join lateral (
           select * from employment_contracts where employee_id = e.id order by effective_from desc limit 1
         ) c on true
        where e.tenant_id = $1
        order by e.status, e.full_name`,
      [principal.tenantId],
    );
    return rows.map((r) => ({
      ...r,
      gross_salary: r.gross_salary === null ? null : toAmount(r.gross_salary),
      allowances: r.allowances === null ? null : toAmount(r.allowances),
    }));
  }

  async createEmployee(
    principal: Principal,
    input: {
      fullName: string;
      position?: string;
      department?: string;
      startDate: string;
      grossSalary: number;
      allowances?: number;
      personalId?: string;
      bankAccount?: string;
    },
  ) {
    if (!input.fullName?.trim()) throw AppError.badRequest('NAME_REQUIRED', 'Employee name is required');
    if (!(input.grossSalary > 0)) throw AppError.badRequest('SALARY_REQUIRED', 'Gross salary must be greater than zero');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate ?? '')) throw AppError.badRequest('DATE_INVALID', 'Start date must be an ISO date');

    return this.db.tx(async () => {
      const employee = await this.db.one<{ id: string }>(
        `insert into employees (tenant_id, full_name, personal_id_hash, personal_id_last4, position, department,
                                start_date, bank_account_masked, status)
         values ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE') returning id`,
        [
          principal.tenantId,
          input.fullName.trim(),
          // Personal identifiers are stored hashed + last four only.
          input.personalId ? sha256(input.personalId) : null,
          input.personalId ? input.personalId.slice(-4) : null,
          input.position ?? null,
          input.department ?? null,
          input.startDate,
          input.bankAccount ? `****${input.bankAccount.slice(-4)}` : null,
        ],
      );

      await this.db.query(
        `insert into employment_contracts (employee_id, gross_salary, allowances, effective_from)
         values ($1,$2,$3,$4)`,
        [employee!.id, input.grossSalary, input.allowances ?? 0, input.startDate],
      );

      await this.audit.record({
        tenantId: principal.tenantId,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'employee.created',
        entityType: 'employee',
        entityId: employee!.id,
        after: { fullName: input.fullName, grossSalary: input.grossSalary },
        ip: principal.ip,
        requestId: principal.requestId,
      });

      return { id: employee!.id };
    });
  }

  /* ----------------------------------------------------------------- runs -- */

  async createRun(principal: Principal, year: number, month: number) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      throw AppError.badRequest('PERIOD_INVALID', 'A valid year and month (1-12) are required');
    }
    await this.periods.assertWritable(principal.tenantId, year, month, principal.permissions.includes('platform:admin'));

    const existing = await this.db.one<{ id: string }>(
      'select id from payroll_runs where tenant_id = $1 and year = $2 and month = $3',
      [principal.tenantId, year, month],
    );
    if (existing) throw AppError.conflict('RUN_EXISTS', 'A payroll run already exists for this period');

    const run = await this.db.one<{ id: string }>(
      `insert into payroll_runs (tenant_id, year, month, created_by) values ($1,$2,$3,$4) returning id`,
      [principal.tenantId, year, month, principal.userId],
    );
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'payroll.run.created',
      entityType: 'payroll_run',
      entityId: run!.id,
      after: { year, month },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id: run!.id, year, month, status: 'DRAFT' };
  }

  async calculate(principal: Principal, runId: string) {
    const run = await this.db.one<{ id: string; year: number; month: number; status: string }>(
      'select * from payroll_runs where id = $1 and tenant_id = $2',
      [runId, principal.tenantId],
    );
    if (!run) throw AppError.notFound('RUN_NOT_FOUND', 'Payroll run not found');
    if (run.status === 'POSTED') throw AppError.conflict('RUN_POSTED', 'A posted payroll run cannot be recalculated');
    if (run.status === 'APPROVED') throw AppError.conflict('RUN_APPROVED', 'Reset the approval before recalculating');

    const periodStart = `${run.year}-${String(run.month).padStart(2, '0')}-01`;
    const periodEnd = new Date(Date.UTC(run.year, run.month, 0)).toISOString().slice(0, 10);
    const pack = await this.rules.resolveForDate('XK', periodEnd);

    const employees = await this.db.query<EmployeeRow>(
      `select e.* from employees e
        where e.tenant_id = $1 and e.start_date <= $2 and (e.end_date is null or e.end_date >= $3)
          and e.status <> 'TERMINATED'
        order by e.full_name`,
      [principal.tenantId, periodEnd, periodStart],
    );

    const contracts = await this.db.query<ContractRow>(
      `select distinct on (employee_id) * from employment_contracts
        where employee_id = any($1::uuid[]) and effective_from <= $2
        order by employee_id, effective_from desc`,
      [employees.map((e) => e.id), periodEnd],
    );
    const contractByEmployee = new Map(contracts.map((c) => [c.employee_id, c]));

    return this.db.tx(async () => {
      await this.db.query('delete from payslips where payroll_run_id = $1', [runId]);

      const totals = {
        gross: 0,
        employeePension: 0,
        incomeTax: 0,
        net: 0,
        employerPension: 0,
        employees: 0,
      };
      const warnings: string[] = [];

      for (const employee of employees) {
        const contract = contractByEmployee.get(employee.id);
        if (!contract) {
          warnings.push(`${employee.full_name} has no active contract for this period and was skipped.`);
          continue;
        }
        const gross = round2(toAmount(contract.gross_salary) + toAmount(contract.allowances));
        const payslip = computePayslip(pack, { gross });

        if (payslip.net < 0) warnings.push(`${employee.full_name}: computed net salary is negative.`);
        if (payslip.net < 250 && gross > 0) {
          warnings.push(`${employee.full_name}: net salary of €${payslip.net.toFixed(2)} is below the statutory minimum wage.`);
        }

        await this.db.query(
          `insert into payslips (payroll_run_id, employee_id, gross, employee_pension, taxable_base,
                                 income_tax, other_deductions, net, employer_pension, explanation)
           values ($1,$2,$3,$4,$5,$6,0,$7,$8,$9)`,
          [
            runId,
            employee.id,
            payslip.gross,
            payslip.employeePension,
            payslip.taxableBase,
            payslip.incomeTax,
            payslip.net,
            payslip.employerPension,
            JSON.stringify({ steps: payslip.steps, citations: payslip.citations }),
          ],
        );

        totals.gross = round2(totals.gross + payslip.gross);
        totals.employeePension = round2(totals.employeePension + payslip.employeePension);
        totals.incomeTax = round2(totals.incomeTax + payslip.incomeTax);
        totals.net = round2(totals.net + payslip.net);
        totals.employerPension = round2(totals.employerPension + payslip.employerPension);
        totals.employees += 1;
      }

      const payrollDue = round2(totals.employeePension + totals.employerPension + totals.incomeTax);
      const summary = { ...totals, payrollDue, rulePack: pack.pack.version, usesUnverifiedRules: pack.citations(['PIT_MONTHLY_BRACKETS'])[0]?.verification !== 'LEGALLY_VERIFIED' };

      await this.db.query(
        `update payroll_runs set status = 'CALCULATED', totals = $2, rule_pack_id = $3 where id = $1`,
        [runId, JSON.stringify(summary), pack.pack.id],
      );

      await this.audit.record({
        tenantId: principal.tenantId,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'payroll.run.calculated',
        entityType: 'payroll_run',
        entityId: runId,
        after: summary,
        ip: principal.ip,
        requestId: principal.requestId,
      });

      return { id: runId, status: 'CALCULATED', totals: summary, warnings };
    });
  }

  async approve(principal: Principal, runId: string) {
    const run = await this.db.one<{ id: string; status: string; created_by: string | null; totals: Record<string, number>; year: number; month: number }>(
      'select * from payroll_runs where id = $1 and tenant_id = $2',
      [runId, principal.tenantId],
    );
    if (!run) throw AppError.notFound('RUN_NOT_FOUND', 'Payroll run not found');
    if (run.status !== 'CALCULATED') throw AppError.conflict('RUN_NOT_CALCULATED', 'Calculate the run before approving it');

    if (run.created_by === principal.userId) {
      const others = await this.db.scalar<string>(
        `select count(*) from memberships where tenant_id = $1 and status = 'ACTIVE' and user_id <> $2
           and role in ('BUSINESS_OWNER','PAYROLL_APPROVER','ACCOUNTANT_SENIOR')`,
        [principal.tenantId, principal.userId],
      );
      if (Number(others ?? 0) > 0) {
        throw AppError.forbidden('SOD_VIOLATION', 'The person who prepared this payroll run cannot also approve it.');
      }
    }

    await this.db.query(`update payroll_runs set status = 'APPROVED', approved_by = $2 where id = $1`, [runId, principal.userId]);
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'payroll.run.approved',
      entityType: 'payroll_run',
      entityId: runId,
      after: { totals: run.totals },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id: runId, status: 'APPROVED' };
  }

  async post(principal: Principal, runId: string) {
    const run = await this.db.one<{ id: string; status: string; year: number; month: number; totals: Record<string, number> }>(
      'select * from payroll_runs where id = $1 and tenant_id = $2',
      [runId, principal.tenantId],
    );
    if (!run) throw AppError.notFound('RUN_NOT_FOUND', 'Payroll run not found');
    if (run.status !== 'APPROVED') throw AppError.conflict('RUN_NOT_APPROVED', 'Only an approved run can be posted');

    const periodStart = `${run.year}-${String(run.month).padStart(2, '0')}-01`;
    const periodEnd = new Date(Date.UTC(run.year, run.month, 0)).toISOString().slice(0, 10);
    const fiscalPeriod = await this.periods.ensure(principal.tenantId, run.year, run.month);
    const pack = await this.rules.resolveForDate('XK', periodEnd);
    const dueDate = isoDate(dueDateFor(pack.deadline('PAYROLL_FILING_DEADLINE'), periodEnd));

    return this.db.tx(async () => {
      const gross = toAmount(run.totals.gross);
      const due = toAmount(run.totals.payrollDue);

      // Salary cost enters the ledger as an expense with no recoverable VAT.
      for (const slip of await this.db.query<{ gross: string; employee_id: string }>(
        'select gross, employee_id from payslips where payroll_run_id = $1',
        [runId],
      )) {
        await this.db.query(
          `insert into ledger_entries (tenant_id, fiscal_period_id, direction, account_code, account_label, description,
                                       net_amount, vat_amount, vat_rate, vat_category, deductible, occurred_on, source, created_by)
           values ($1,$2,'EXPENSE','5200','Salaries and contributions','Monthly payroll',$3,0,0,'OUT_OF_SCOPE',true,$4,'PAYROLL',$5)`,
          [principal.tenantId, fiscalPeriod.id, toAmount(slip.gross), periodEnd, principal.userId],
        );
      }

      if (due > 0) {
        await this.obligations.upsertForSource({
          tenantId: principal.tenantId,
          taxType: 'PAYROLL',
          periodStart,
          periodEnd,
          amount: due,
          dueDate,
          authority: 'TAX_ADMINISTRATION',
          sourceType: 'PAYROLL_RUN',
          sourceId: runId,
          reference: `PAYROLL/${run.year}-${String(run.month).padStart(2, '0')}`,
        });
      }

      await this.db.query(`update payroll_runs set status = 'POSTED', posted_at = now() where id = $1`, [runId]);
      await this.audit.record({
        tenantId: principal.tenantId,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'payroll.run.posted',
        entityType: 'payroll_run',
        entityId: runId,
        after: { gross, payrollDue: due, dueDate },
        ip: principal.ip,
        requestId: principal.requestId,
      });

      return { id: runId, status: 'POSTED', payrollDue: due, dueDate, gross };
    });
  }

  async getRun(principal: Principal, runId: string) {
    const run = await this.db.one<Record<string, unknown>>(
      'select * from payroll_runs where id = $1 and tenant_id = $2',
      [runId, principal.tenantId],
    );
    if (!run) throw AppError.notFound('RUN_NOT_FOUND', 'Payroll run not found');

    const payslips = await this.db.query<Record<string, unknown>>(
      `select p.*, e.full_name, e.position from payslips p join employees e on e.id = p.employee_id
        where p.payroll_run_id = $1 order by e.full_name`,
      [runId],
    );

    return {
      ...run,
      payslips: payslips.map((p) => ({
        ...p,
        gross: toAmount(p.gross),
        employee_pension: toAmount(p.employee_pension),
        taxable_base: toAmount(p.taxable_base),
        income_tax: toAmount(p.income_tax),
        net: toAmount(p.net),
        employer_pension: toAmount(p.employer_pension),
      })),
    };
  }

  async listRuns(principal: Principal) {
    const rows = await this.db.query<Record<string, unknown>>(
      `select id, year, month, status, totals, created_at, posted_at from payroll_runs
        where tenant_id = $1 order by year desc, month desc limit 36`,
      [principal.tenantId],
    );
    return rows;
  }

  /** Payroll inconsistency detection for the audit agent. */
  async inconsistencies(principal: Principal) {
    const findings: { code: string; severity: 'LOW' | 'MEDIUM' | 'HIGH'; message: string; subjectId?: string }[] = [];

    const negativeNet = await this.db.query<{ id: string; full_name: string; net: string }>(
      `select p.id, e.full_name, p.net from payslips p
         join employees e on e.id = p.employee_id
         join payroll_runs r on r.id = p.payroll_run_id
        where r.tenant_id = $1 and p.net < 0`,
      [principal.tenantId],
    );
    for (const row of negativeNet) {
      findings.push({
        code: 'NEGATIVE_NET_PAY',
        severity: 'HIGH',
        message: `${row.full_name} has a negative net salary of €${toAmount(row.net).toFixed(2)}.`,
        subjectId: row.id,
      });
    }

    const swing = await this.db.query<{ employee_id: string; full_name: string; current: string; previous: string }>(
      `with ranked as (
         select p.employee_id, e.full_name, r.year, r.month, p.gross,
                row_number() over (partition by p.employee_id order by r.year desc, r.month desc) as rn
           from payslips p join payroll_runs r on r.id = p.payroll_run_id join employees e on e.id = p.employee_id
          where r.tenant_id = $1
       )
       select a.employee_id, a.full_name, a.gross as current, b.gross as previous
         from ranked a join ranked b on b.employee_id = a.employee_id and b.rn = 2
        where a.rn = 1 and b.gross > 0 and abs(a.gross - b.gross) / b.gross > 0.3`,
      [principal.tenantId],
    );
    for (const row of swing) {
      findings.push({
        code: 'SALARY_SWING',
        severity: 'MEDIUM',
        message: `${row.full_name}'s gross pay changed by more than 30% month over month (€${toAmount(row.previous).toFixed(2)} → €${toAmount(row.current).toFixed(2)}).`,
        subjectId: row.employee_id,
      });
    }

    const missingContracts = await this.db.scalar<string>(
      `select count(*) from employees e
        where e.tenant_id = $1 and e.status = 'ACTIVE'
          and not exists (select 1 from employment_contracts c where c.employee_id = e.id)`,
      [principal.tenantId],
    );
    if (Number(missingContracts ?? 0) > 0) {
      findings.push({
        code: 'EMPLOYEE_WITHOUT_CONTRACT',
        severity: 'MEDIUM',
        message: `${missingContracts} active employee(s) have no employment contract on record.`,
      });
    }

    return findings;
  }
}
