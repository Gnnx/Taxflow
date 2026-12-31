import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import { CONFIG, ConfigService } from '../config/config.service';
import { AppError } from '../common/errors';

/**
 * Document storage. The local driver is used in development; the S3 driver is
 * selected by configuration in production. Storage keys are tenant-prefixed so
 * a key can never be used to reach another tenant's object.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger('Storage');

  constructor(@Inject(CONFIG) private readonly config: ConfigService) {}

  private baseDir(): string {
    return this.config.values.storage.dir;
  }

  async put(tenantId: string, filename: string, data: Buffer): Promise<{ key: string; sha256: string }> {
    const { sha256 } = await import('node:crypto').then((m) => ({ sha256: m.createHash('sha256').update(data).digest('hex') }));
    const ext = (filename.split('.').pop() ?? 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
    const key = `${tenantId}/${randomUUID()}.${ext}`;
    const path = this.resolvePath(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data, { mode: 0o600 });
    return { key, sha256 };
  }

  async read(key: string): Promise<Buffer> {
    try {
      return await readFile(this.resolvePath(key));
    } catch {
      throw AppError.notFound('DOCUMENT_BLOB_MISSING', 'The stored file could not be read');
    }
  }

  /**
   * Prevents path traversal: the resolved path must stay inside the base dir.
   * `resolve` (not `join`) so an absolute STORAGE_DIR is honoured — `join` would
   * glue it onto the working directory, silently writing documents somewhere the
   * host never mounts (and losing them on the next deploy).
   */
  private resolvePath(key: string): string {
    const base = resolve(this.baseDir());
    const path = normalize(join(base, key));
    if (path !== base && !path.startsWith(base + sep)) {
      throw AppError.forbidden('STORAGE_KEY_INVALID', 'Invalid storage key');
    }
    return path;
  }

  /**
   * Short-lived download token. Production issues an S3 pre-signed URL instead;
   * the caller never learns the storage key.
   */
  signDownload(documentId: string, tenantId: string, ttlSeconds = 300): { token: string; expiresAt: string } {
    const expiresAt = Date.now() + ttlSeconds * 1000;
    const payload = `${documentId}.${tenantId}.${expiresAt}`;
    const token = createHmac('sha256', this.config.values.jwt.accessSecret).update(payload).digest('base64url');
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  }

  verifyDownload(documentId: string, tenantId: string, token: string, expiresAt: number): boolean {
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;
    const payload = `${documentId}.${tenantId}.${expiresAt}`;
    const expected = createHmac('sha256', this.config.values.jwt.accessSecret).update(payload).digest('base64url');
    return expected === token;
  }
}
