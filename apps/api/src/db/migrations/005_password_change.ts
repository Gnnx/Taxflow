import { Migration } from './types';

/**
 * First sign-in of an account created for someone else.
 *
 * When a platform administrator registers a corporate, they hand the owner a
 * password they chose or one the platform generated. That password is a key to a
 * company's books, so it must not stay in use: the account is flagged and the API
 * refuses everything except setting a new one until the owner has done it.
 *
 * Self-registered accounts start with `false` — the person chose their own
 * password. `password_changed_at` is kept so support can answer "when was this
 * credential last set" without opening a session.
 */
export const migration005: Migration = {
  id: '005_password_change',
  sql: `
  alter table users add column if not exists must_change_password boolean not null default false;
  alter table users add column if not exists password_changed_at timestamptz;
  `,
};
