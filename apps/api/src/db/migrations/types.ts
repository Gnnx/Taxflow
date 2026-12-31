export interface Migration {
  /** Ordered, immutable identifier. Never rename an applied migration. */
  id: string;
  sql: string;
}
