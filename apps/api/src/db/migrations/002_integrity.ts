import { Migration } from './types';

/**
 * Integrity guards. Financial and audit records must be append-only; the
 * database enforces it so no application bug (or SQL injection) can rewrite
 * history. Production additionally REVOKEs UPDATE/DELETE on these tables.
 */
export const migration002: Migration = {
  id: '002_integrity',
  sql: `
  create or replace function taxflow_forbid_mutation() returns trigger
  language plpgsql as $$
  begin
    raise exception 'Table % is append-only; record cannot be modified or deleted', TG_TABLE_NAME
      using errcode = 'restrict_violation';
  end;
  $$;

  create trigger audit_log_immutable
    before update or delete on audit_log
    for each row execute function taxflow_forbid_mutation();

  -- A computation is a historical snapshot: it may be superseded, never rewritten.
  create or replace function taxflow_guard_computation() returns trigger
  language plpgsql as $$
  begin
    if new.status = 'SUPERSEDED' and old.status <> 'SUPERSEDED' then
      return new;
    end if;
    raise exception 'tax_computations are immutable snapshots; create a new computation instead'
      using errcode = 'restrict_violation';
  end;
  $$;

  create trigger tax_computation_immutable
    before update or delete on tax_computations
    for each row execute function taxflow_guard_computation();

  -- Helper: current balance of an obligation, derived rather than trusted.
  create or replace view obligation_balances as
  select o.id,
         o.tenant_id,
         o.tax_type,
         o.due_date,
         o.amount,
         coalesce(sum(m.allocated_amount), 0)::numeric(18,2) as matched_amount,
         (o.amount - coalesce(sum(m.allocated_amount), 0))::numeric(18,2) as balance
  from obligations o
  left join payment_matches m on m.obligation_id = o.id
  group by o.id;
  `,
};
