import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AppError } from '../common/errors';
import { Principal } from '../rbac/request-context';

const TAX_LABELS_SQ: Record<string, string> = {
  VAT: 'TVSH',
  CIT: 'Tatimi mbi të ardhurat e korporatave',
  PIT: 'Tatimi mbi të ardhurat personale',
  PAYROLL: 'Kontributet dhe tatimi i pagave',
  PROPERTY: 'Tatimi në pronë',
};

const MONTHS_SQ = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];

function formatSqDate(value: unknown): string {
  const raw = value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10);
  const [year, month, day] = raw.split('-');
  if (!year || !month || !day) return raw;
  return `${Number(day)} ${MONTHS_SQ[Number(month) - 1] ?? month} ${year}`;
}

/**
 * Rows written before notifications carried Albanian text. The two shapes below
 * are the only ones the platform generated before, so they are translated here
 * rather than leaving an English notification in an Albanian bell forever.
 */
function legacyAlbanianTitle(row: { kind: string; title: string }): string | null {
  if (row.kind === 'DEADLINE') {
    const match = row.title.match(/^([A-Z]+) due in (\d+) day/);
    if (match) return `${TAX_LABELS_SQ[match[1]] ?? match[1]} skadon pas ${match[2]} ditësh`;
  }
  if (row.title === 'Organisation created') return 'Organizata u krijua';
  if (row.title === 'Possible inconsistency detected in your invoices') return 'Mospërputhje e mundshme në faturat e tua';
  if (row.title === 'Property tax installment paid') return 'Kësti i tatimit në pronë u pagua';
  return null;
}

function legacyAlbanianBody(row: { kind: string; title: string; body: string }): string | null {
  if (row.kind === 'DEADLINE') {
    const match = row.body.match(/^An obligation of €([\d.,]+) is due on (.+)\.$/);
    if (match) return `Një detyrim prej €${match[1]} skadon më ${formatSqDate(match[2])}.`;
  }
  if (/is ready\. Open Getting started/.test(row.body)) {
    return `${row.body.split(' is ready.')[0]} është gati. Hap Udhëzuesin për të parë si lidhen ngarkimet, shqyrtimi, taksat dhe deklaratat.`;
  }
  if (row.title === 'Possible inconsistency detected in your invoices') {
    return 'Një faturë e furnitorit duket se është regjistruar dy herë. Hap Rrezikun për të parë provat.';
  }
  if (row.title === 'Property tax installment paid') {
    return 'Kësti i parë i tatimit në pronë u përputh me detyrimin përkatës.';
  }
  return null;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly db: DatabaseService) {}

  async list(principal: Principal) {
    const rows = await this.db.query<{
      id: string;
      kind: string;
      title: string;
      body: string;
      title_sq: string | null;
      body_sq: string | null;
      link: string | null;
      read_at: string | null;
      created_at: string;
    }>(
      `select id, kind, title, body, title_sq, body_sq, link, read_at, created_at
         from notifications
        where tenant_id = $1 and (user_id is null or user_id = $2)
        order by created_at desc limit 50`,
      [principal.tenantId, principal.userId],
    );
    const sq = principal.locale === 'sq';
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: (sq ? row.title_sq ?? legacyAlbanianTitle(row) : null) ?? row.title,
      body: (sq ? row.body_sq ?? legacyAlbanianBody(row) : null) ?? row.body,
      link: row.link,
      read_at: row.read_at,
      created_at: row.created_at,
    }));
  }

  async markRead(principal: Principal, id: string) {
    const updated = await this.db.one<{ id: string }>(
      `update notifications set read_at = now()
        where id = $1 and tenant_id = $2 and (user_id is null or user_id = $3) returning id`,
      [id, principal.tenantId, principal.userId],
    );
    if (!updated) throw AppError.notFound('NOTIFICATION_NOT_FOUND', 'Notification not found');
    return { id, read: true };
  }

  async markAllRead(principal: Principal) {
    await this.db.query(
      `update notifications set read_at = now()
        where tenant_id = $1 and read_at is null and (user_id is null or user_id = $2)`,
      [principal.tenantId, principal.userId],
    );
    return { ok: true };
  }

  async create(
    tenantId: string,
    input: { kind: string; title: string; body: string; titleSq?: string; bodySq?: string; link?: string; userId?: string },
  ) {
    await this.db.query(
      `insert into notifications (tenant_id, user_id, kind, title, body, title_sq, body_sq, link) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tenantId, input.userId ?? null, input.kind, input.title, input.body, input.titleSq ?? null, input.bodySq ?? null, input.link ?? null],
    );
  }

  /** Deadline sweep: turns obligations into reminders. Runs from the scheduler. */
  async sweepDeadlines(tenantId: string): Promise<number> {
    const rows = await this.db.query<{ id: string; tax_type: string; amount: string; due_date: string; days: string }>(
      `select id, tax_type, amount, due_date, (due_date - current_date) as days from obligations
        where tenant_id = $1 and status in ('OPEN','PARTIAL')
          and (due_date - current_date) between 0 and 14`,
      [tenantId],
    );
    let created = 0;
    for (const row of rows) {
      const existing = await this.db.one<{ id: string }>(
        `select id from notifications where tenant_id = $1 and kind = 'DEADLINE'
           and body like $2 and created_at::date = current_date limit 1`,
        [tenantId, `%${row.due_date}%`],
      );
      if (existing) continue;
      const label = TAX_LABELS_SQ[row.tax_type] ?? row.tax_type;
      await this.create(tenantId, {
        kind: 'DEADLINE',
        title: `${row.tax_type} due in ${row.days} day(s)`,
        body: `An obligation of €${Number(row.amount).toFixed(2)} is due on ${row.due_date}.`,
        titleSq: `${label} skadon pas ${row.days} ditësh`,
        bodySq: `Një detyrim prej €${Number(row.amount).toFixed(2)} skadon më ${formatSqDate(row.due_date)}.`,
        link: '/app/payments',
      });
      created += 1;
    }
    return created;
  }
}
