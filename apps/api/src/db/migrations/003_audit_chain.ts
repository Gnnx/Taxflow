import { Migration } from './types';

/**
 * Audit chain correctness.
 *
 * The chain previously linked to "the last row by created_at, id" — with
 * microsecond ties and random UUIDs that is not insertion order, so the chain
 * could fork and verification failed. `seq` gives a strict insertion order, and
 * `body` stores the exact canonical payload that was hashed so verification can
 * recompute the digest instead of only checking the linkage.
 */
export const migration003: Migration = {
  id: '003_audit_chain',
  sql: `
  alter table audit_log add column if not exists seq bigserial;
  alter table audit_log add column if not exists body text;

  create index if not exists audit_log_seq_idx on audit_log (seq);
  `,
};
