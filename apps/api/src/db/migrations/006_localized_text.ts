import { Migration } from './types';

/**
 * Server-written text in the reader's language.
 *
 * Notifications are written once by the API (a deadline sweep, a platform
 * administrator creating an account) and then read by whoever logs in. Storing
 * both languages on the row means the same notification reads correctly whether
 * the person is on the Albanian or the English interface — no retranslation of
 * historic rows, no drift between what was sent and what is shown.
 */
export const migration006: Migration = {
  id: '006_localized_text',
  sql: `
  alter table notifications add column if not exists title_sq text;
  alter table notifications add column if not exists body_sq text;
  `,
};
