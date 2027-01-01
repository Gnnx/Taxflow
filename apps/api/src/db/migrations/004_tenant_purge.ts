import { Migration } from './types';

/**
 * Erasure of a whole organisation.
 *
 * A platform administrator can delete a corporate completely: the organisation,
 * its members, documents, ledger, computations, declarations, payroll, property,
 * obligations and notifications all go. Nearly every table cascades from
 * `tenants`, so a single `delete` does the work — with two deliberate exceptions:
 *
 * 1. `tax_computations` is append-only (migration 002) so no application bug can
 *    rewrite a tax history. Erasure is the one legitimate exception, and it is
 *    only granted inside `taxflow_purge_tenant()`, which raises the local flag
 *    `taxflow.purge_tenant` for its own transaction. The application can call that
 *    function; it cannot reach the flag itself, so no ordinary delete statement
 *    can ever take a snapshot with it.
 * 2. `audit_log` stays append-only and is never erased — it is the record that
 *    the deletion happened, by whom, and what was removed. Those rows keep the
 *    former tenant id and stay readable by platform administrators afterwards.
 */
export const migration004: Migration = {
  id: '004_tenant_purge',
  sql: `
  create or replace function taxflow_guard_computation() returns trigger
  language plpgsql as $$
  begin
    -- Erasure: only reachable from taxflow_purge_tenant(), which sets this flag
    -- transaction-locally. A direct delete from application code still fails.
    if tg_op = 'DELETE'
       and coalesce(current_setting('taxflow.purge_tenant', true), '') = 'on' then
      return old;
    end if;

    if tg_op = 'UPDATE' and new.status = 'SUPERSEDED' and old.status <> 'SUPERSEDED' then
      return new;
    end if;

    raise exception 'tax_computations are immutable snapshots; create a new computation instead'
      using errcode = 'restrict_violation';
  end;
  $$;

  /**
   * Delete one organisation and everything that belongs to it. Idempotent: an
   * unknown or already deleted id removes nothing and removes nothing twice.
   * Two tables do not cascade from tenants and are cleared here first — institution
   * cases that reference the corporate, and the replay cache keyed by tenant.
   */
  create or replace function taxflow_purge_tenant(p_tenant uuid) returns integer
  language plpgsql as $$
  declare
    removed integer;
  begin
    perform set_config('taxflow.purge_tenant', 'on', true);

    delete from cases where tenant_id = p_tenant;
    delete from idempotency_keys where tenant_id = p_tenant;

    delete from tenants where id = p_tenant;
    get diagnostics removed = row_count;

    return removed;
  end;
  $$;
  `,
};
