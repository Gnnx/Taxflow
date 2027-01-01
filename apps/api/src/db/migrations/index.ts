import { Migration } from './types';
import { migration001 } from './001_schema';
import { migration002 } from './002_integrity';
import { migration003 } from './003_audit_chain';
import { migration004 } from './004_tenant_purge';
import { migration005 } from './005_password_change';

/** Ordered migration set. Append-only: never edit an applied migration. */
export const MIGRATIONS: Migration[] = [migration001, migration002, migration003, migration004, migration005];
