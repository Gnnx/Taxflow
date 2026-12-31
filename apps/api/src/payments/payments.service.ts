import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { ObligationsService, ObligationRow } from './obligations.service';
import { AppError } from '../common/errors';
import { round2, toAmount } from '../common/money';
import { Principal } from '../rbac/request-context';
import { sha256 } from '../common/crypto';

export interface PaymentRow {
  id: string;
  tenant_id: string;
  paid_on: string;
  amount: string;
  method: string;
  provider: string | null;
  provider_ref: string | null;
  reference: string | null;
  status: string;
  authorised_by: string | null;
  created_at: string;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');

  constructor(
    private readonly db: DatabaseService,
    private readonly obligations: ObligationsService,
    private readonly audit: AuditService,
  ) {}

  async listObligations(principal: Principal, filters: { status?: string }) {
    const items = await this.obligations.listForTenant(principal.tenantId, { status: filters.status, limit: 200 });
    return items.map((o) => ({
      ...o,
      amount: toAmount(o.amount),
      paidAmount: toAmount(o.paid_amount),
      balance: toAmount(o.balance ?? o.amount),
    }));
  }

  /**
   * Creates a payment instruction. This never moves money: it prepares the
   * authorisation step, which a human must complete explicitly.
   */
  async createInstruction(principal: Principal, obligationId: string, requestedAmount?: number) {
    const obligation = await this.obligations.byId(principal.tenantId, obligationId).catch(() => null);
    if (!obligation) throw AppError.notFound('OBLIGATION_NOT_FOUND', 'Obligation not found');
    if (obligation.status === 'SETTLED') throw AppError.conflict('OBLIGATION_SETTLED', 'This obligation is already settled');

    const balance = toAmount(obligation.balance ?? obligation.amount);
    const amount = round2(requestedAmount && requestedAmount > 0 ? Math.min(requestedAmount, balance) : balance);
    if (amount <= 0) throw AppError.badRequest('AMOUNT_INVALID', 'The amount to pay must be greater than zero');

    const paymentCode = `${obligation.tax_type}-${obligation.period_start.slice(0, 7)}-${obligation.id.slice(0, 8).toUpperCase()}`;
    const instruction = await this.db.one<{ id: string }>(
      `insert into payment_instructions (obligation_id, tenant_id, amount, payee, iban, payment_code, due_date, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [
        obligation.id,
        principal.tenantId,
        amount,
        obligation.authority === 'MUNICIPALITY' ? 'Komuna / Municipality' : 'Administrata Tatimore e Kosovës',
        null,
        paymentCode,
        obligation.due_date,
        principal.userId,
      ],
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'payment.instruction.created',
      entityType: 'payment_instruction',
      entityId: instruction!.id,
      after: { obligationId, amount, paymentCode },
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return {
      id: instruction!.id,
      obligationId: obligation.id,
      amount,
      payee: obligation.authority === 'MUNICIPALITY' ? 'Komuna / Municipality' : 'Administrata Tatimore e Kosovës',
      paymentCode,
      dueDate: obligation.due_date,
      status: 'PENDING',
      requiresAuthorisation: true,
    };
  }

  /** Explicit human authorisation. Separation of duties is enforced when possible. */
  async authoriseInstruction(principal: Principal, instructionId: string) {
    const instruction = await this.db.one<{
      id: string;
      tenant_id: string;
      obligation_id: string;
      amount: string;
      created_by: string | null;
      status: string;
      payment_code: string;
    }>('select * from payment_instructions where id = $1 and tenant_id = $2', [instructionId, principal.tenantId]);
    if (!instruction) throw AppError.notFound('INSTRUCTION_NOT_FOUND', 'Payment instruction not found');
    if (instruction.status !== 'PENDING') throw AppError.conflict('INSTRUCTION_NOT_PENDING', 'This instruction was already processed');

    if (instruction.created_by === principal.userId) {
      const otherAuthorisers = await this.db.one<{ count: string }>(
        `select count(*) as count from memberships
          where tenant_id = $1 and status = 'ACTIVE' and user_id <> $2
            and role in ('BUSINESS_OWNER','ACCOUNTANT_SENIOR')`,
        [principal.tenantId, principal.userId],
      );
      if (Number(otherAuthorisers?.count ?? 0) > 0) {
        throw AppError.forbidden(
          'SOD_VIOLATION',
          'The person who prepared this payment cannot also authorise it. Ask another authorised colleague.',
        );
      }
      this.logger.warn(`Separation-of-duties waived for single-authoriser tenant ${principal.tenantId}`);
    }

    await this.db.query(
      `update payment_instructions set status = 'AUTHORISED', authorised_by = $2, authorised_at = now() where id = $1`,
      [instructionId, principal.userId],
    );
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'payment.instruction.authorised',
      entityType: 'payment_instruction',
      entityId: instructionId,
      after: { amount: toAmount(instruction.amount), paymentCode: instruction.payment_code },
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return {
      id: instructionId,
      status: 'AUTHORISED',
      nextStep:
        'Complete the transfer with your bank using the payment code, then record the confirmation so the obligation is reconciled.',
    };
  }

  async recordPayment(
    principal: Principal,
    input: {
      obligationId?: string;
      paidOn: string;
      amount: number;
      method?: string;
      reference?: string;
      providerRef?: string;
      confirmationDocumentId?: string;
    },
  ) {
    if (!(input.amount > 0)) throw AppError.badRequest('AMOUNT_INVALID', 'Payment amount must be greater than zero');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) throw AppError.badRequest('DATE_INVALID', 'paidOn must be an ISO date');

    return this.db.tx(async () => {
      const payment = await this.db.one<PaymentRow>(
        `insert into payments (tenant_id, paid_on, amount, method, provider, provider_ref, reference,
                               confirmation_document_id, status, authorised_by, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING',$9,$9) returning *`,
        [
          principal.tenantId,
          input.paidOn,
          input.amount,
          input.method ?? 'BANK_TRANSFER',
          'manual',
          input.providerRef ?? null,
          input.reference ?? null,
          input.confirmationDocumentId ?? null,
          principal.userId,
        ],
      );

      const matches = input.obligationId
        ? await this.allocateToObligation(principal, payment!.id, input.obligationId, input.amount, 'MANUAL')
        : await this.autoMatch(principal, payment!.id, input.amount, input.reference);

      await this.audit.record({
        tenantId: principal.tenantId,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'payment.recorded',
        entityType: 'payment',
        entityId: payment!.id,
        after: { amount: input.amount, matched: matches.length, automatic: !input.obligationId },
        ip: principal.ip,
        requestId: principal.requestId,
      });

      return { payment: payment!, matches };
    });
  }

  /**
   * Confirmation matching: exact balance + reference wins; otherwise the
   * payment stays UNMATCHED for a human to allocate.
   */
  private async autoMatch(principal: Principal, paymentId: string, amount: number, reference?: string): Promise<unknown[]> {
    const candidates = await this.db.query<ObligationRow & { balance: string }>(
      `select o.*, b.balance from obligations o
         join obligation_balances b on b.id = o.id
        where o.tenant_id = $1 and b.balance > 0
          and abs(b.balance - $2) <= greatest(0.05, $2 * 0.01)
        order by abs(b.balance - $2) asc, o.due_date asc
        limit 3`,
      [principal.tenantId, amount],
    );

    const referenced = reference
      ? candidates.find((c) => c.reference && reference.toUpperCase().includes(String(c.reference).toUpperCase().slice(0, 8)))
      : undefined;
    const target = referenced ?? (candidates.length === 1 ? candidates[0] : undefined);

    if (!target) {
      await this.db.query(`update payments set status = 'UNMATCHED' where id = $1`, [paymentId]);
      return [];
    }
    return this.allocateToObligation(principal, paymentId, target.id, amount, 'AUTO');
  }

  private async allocateToObligation(
    principal: Principal,
    paymentId: string,
    obligationId: string,
    amount: number,
    matchType: 'AUTO' | 'MANUAL',
  ): Promise<unknown[]> {
    const obligation = await this.db.one<{ id: string; amount: string; tenant_id: string }>(
      'select id, amount, tenant_id from obligations where id = $1 and tenant_id = $2',
      [obligationId, principal.tenantId],
    );
    if (!obligation) throw AppError.notFound('OBLIGATION_NOT_FOUND', 'Obligation not found');

    const alreadyMatched = await this.db.one<{ total: string }>(
      'select coalesce(sum(allocated_amount), 0) as total from payment_matches where obligation_id = $1',
      [obligationId],
    );
    const remaining = round2(toAmount(obligation.amount) - toAmount(alreadyMatched?.total));
    const allocation = round2(Math.min(amount, Math.max(0, remaining)));
    if (allocation <= 0) throw AppError.conflict('OBLIGATION_SETTLED', 'This obligation is already fully matched');

    await this.db.query(
      `insert into payment_matches (payment_id, obligation_id, allocated_amount, match_type, confidence, matched_by)
       values ($1,$2,$3,$4,$5,$6)`,
      [paymentId, obligationId, allocation, matchType, matchType === 'AUTO' ? 0.95 : 1, principal.userId],
    );
    await this.db.query(
      `update payments set status = case when $2 >= (amount - 0.005) then 'MATCHED' else 'PARTIALLY_MATCHED' end where id = $1`,
      [paymentId, allocation],
    );
    await this.obligations.refreshStatuses(principal.tenantId);

    return this.db.query('select * from payment_matches where payment_id = $1', [paymentId]);
  }

  async manualMatch(principal: Principal, paymentId: string, obligationId: string, amount: number) {
    const payment = await this.db.one<{ amount: string }>('select amount from payments where id = $1 and tenant_id = $2', [
      paymentId,
      principal.tenantId,
    ]);
    if (!payment) throw AppError.notFound('PAYMENT_NOT_FOUND', 'Payment not found');

    const matches = await this.allocateToObligation(principal, paymentId, obligationId, amount, 'MANUAL');
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'payment.matched',
      entityType: 'payment',
      entityId: paymentId,
      after: { obligationId, amount },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { matches };
  }

  async listPayments(principal: Principal) {
    const rows = await this.db.query<PaymentRow>(
      `select * from payments where tenant_id = $1 order by paid_on desc, created_at desc limit 200`,
      [principal.tenantId],
    );
    return rows.map((r) => ({ ...r, amount: toAmount(r.amount) }));
  }

  async listInstructions(principal: Principal) {
    return this.db.query(
      `select i.*, o.tax_type, o.period_start, o.period_end, o.status as obligation_status
         from payment_instructions i join obligations o on o.id = i.obligation_id
        where i.tenant_id = $1 order by i.created_at desc limit 100`,
      [principal.tenantId],
    );
  }

  /** A receipt is an immutable statement derived from matched records. */
  async receipt(principal: Principal, paymentId: string) {
    const payment = await this.db.one<PaymentRow>('select * from payments where id = $1 and tenant_id = $2', [
      paymentId,
      principal.tenantId,
    ]);
    if (!payment) throw AppError.notFound('PAYMENT_NOT_FOUND', 'Payment not found');

    const allocations = await this.db.query<{
      obligation_id: string;
      tax_type: string;
      period_start: string;
      period_end: string;
      allocated_amount: string;
      authority: string;
    }>(
      `select m.obligation_id, o.tax_type, o.period_start, o.period_end, m.allocated_amount, o.authority
         from payment_matches m join obligations o on o.id = m.obligation_id
        where m.payment_id = $1`,
      [paymentId],
    );

    const tenant = await this.db.one<{ legal_name: string }>('select legal_name from tenants where id = $1', [
      principal.tenantId,
    ]);

    const receipt = {
      receiptNumber: `RCPT-${payment.id.slice(0, 8).toUpperCase()}`,
      issuedAt: new Date().toISOString(),
      taxpayer: tenant?.legal_name ?? principal.tenantName,
      paidOn: payment.paid_on,
      amount: toAmount(payment.amount),
      method: payment.method,
      reference: payment.reference,
      allocations: allocations.map((a) => ({
        obligationId: a.obligation_id,
        taxType: a.tax_type,
        period: `${a.period_start}..${a.period_end}`,
        authority: a.authority,
        amount: toAmount(a.allocated_amount),
      })),
      notice:
        'This receipt records a payment declared in TAXFLOW AI and matched to tax obligations. It is not itself proof of payment by the authority; the bank or tax administration confirmation remains the legal evidence.',
    };
    return { ...receipt, integrityHash: sha256(JSON.stringify(receipt)) };
  }
}
