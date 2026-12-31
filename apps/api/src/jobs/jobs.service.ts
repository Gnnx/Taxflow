import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';

type Handler = (payload: Record<string, unknown>) => Promise<void>;

interface JobRow {
  id: string;
  queue: string;
  payload: Record<string, unknown>;
  attempts: number;
}

/**
 * Durable background queue backed by the `jobs` table. In production the same
 * interface is backed by Redis/BullMQ; behaviour (retry, backoff, dead-letter)
 * is identical, which keeps the domain code unchanged.
 */
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Jobs');
  private readonly handlers = new Map<string, Handler>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly db: DatabaseService) {}

  register(queue: string, handler: Handler): void {
    if (this.handlers.has(queue)) throw new Error(`Handler already registered for queue ${queue}`);
    this.handlers.set(queue, handler);
  }

  onModuleInit(): void {
    this.timer = setInterval(() => void this.drain(), 2500);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async enqueue(queue: string, payload: Record<string, unknown>, delayMs = 0): Promise<string> {
    const row = await this.db.one<{ id: string }>(
      `insert into jobs (queue, payload, run_at) values ($1,$2,$3) returning id`,
      [queue, JSON.stringify(payload), new Date(Date.now() + delayMs)],
    );
    setTimeout(() => void this.drain(), 25).unref?.();
    return row!.id;
  }

  /** Processes queued jobs; safe to call concurrently (claim is atomic). */
  async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const queue of this.handlers.keys()) {
        for (let i = 0; i < 3; i += 1) {
          const claimed = await this.db.one<JobRow>(
            `update jobs set status = 'RUNNING', attempts = attempts + 1
              where id = (
                select id from jobs
                 where queue = $1 and status = 'QUEUED' and run_at <= now()
                 order by run_at asc limit 1
                 for update skip locked
              ) returning id, queue, payload, attempts`,
            [queue],
          );
          if (!claimed) break;
          const handler = this.handlers.get(queue);
          if (!handler) {
            await this.db.query(`update jobs set status = 'DEAD', last_error = 'no handler' where id = $1`, [claimed.id]);
            continue;
          }
          try {
            await handler(claimed.payload ?? {});
            await this.db.query(`update jobs set status = 'DONE' where id = $1`, [claimed.id]);
          } catch (err) {
            const message = (err as Error).message.slice(0, 1000);
            const dead = claimed.attempts >= 3;
            await this.db.query(
              `update jobs set status = $2, last_error = $3, run_at = now() + ($4 || ' seconds')::interval where id = $1`,
              [claimed.id, dead ? 'DEAD' : 'QUEUED', message, String(claimed.attempts * 15)],
            );
            this.logger.warn(`Job ${queue}/${claimed.id} failed (attempt ${claimed.attempts}): ${message}`);
          }
        }
      }
    } finally {
      this.running = false;
    }
  }

  async stats(): Promise<Record<string, number>> {
    const rows = await this.db.query<{ queue: string; status: string; count: string }>(
      'select queue, status, count(*) as count from jobs group by queue, status',
    );
    return rows.reduce<Record<string, number>>((acc, r) => {
      acc[`${r.queue}.${r.status}`] = Number(r.count);
      return acc;
    }, {});
  }
}
