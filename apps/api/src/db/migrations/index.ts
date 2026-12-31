import { Migration } from './types';
import { migration001 } from './001_schema';
import { migration002 } from './002_integrity';
import { migration003 } from './003_audit_chain';

/** Ordered migration set. Append-only: never edit an applied migration. */
export const MIGRATIONS: Migration[] = [migration001, migration002, migration003];
