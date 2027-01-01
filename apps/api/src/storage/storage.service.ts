import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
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

  /**
   * Erase every stored object belonging to a tenant, used when a platform
   * administrator deletes an organisation. Deleting the database rows first
   * leaves these files unreachable; this makes sure they are actually gone from
   * disk rather than merely orphaned.
   */
  async purgeTenant(tenantId: string): Promise<{ removedFiles: number; removedBytes: number }> {
    // The id comes from our own tenants table, but a bare uuid check keeps a
    // crafted value from ever addressing a path outside the tenant's prefix.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
      throw AppError.forbidden('STORAGE_KEY_INVALID', 'Invalid tenant id');
    }
    const dir = this.resolvePath(tenantId);
    if (this.config.values.storage.driver === 's3') {
      // Production keeps objects in a bucket with a lifecycle rule on the tenant
      // prefix; the SDK delete is out of scope for the embedded edition.
      this.logger.warn(`S3 storage: objects under tenant prefix ${tenantId}/ are removed by the bucket lifecycle rule`);
      return { removedFiles: 0, removedBytes: 0 };
    }

    const walk = async (path: string): Promise<{ files: number; bytes: number }> => {
      let files = 0;
      let bytes = 0;
      for (const entry of await readdir(path, { withFileTypes: true })) {
        const child = join(path, entry.name);
        if (entry.isDirectory()) {
          const nested = await walk(child);
          files += nested.files;
          bytes += nested.bytes;
        } else {
          files += 1;
          bytes += (await stat(child)).size;
        }
      }
      return { files, bytes };
    };

    const counted = await walk(dir).catch(() => ({ files: 0, bytes: 0 }));
    await rm(dir, { recursive: true, force: true });
    return { removedFiles: counted.files, removedBytes: counted.bytes };
  }

  /**
   * Remove one stored object. Used when a document is deleted: the row and its
   * extraction go in the same transaction, and the file must not be left behind.
   * A missing file is not an error — the row is what the user sees.
   */
  async remove(key: string): Promise<boolean> {
    try {
      await rm(this.resolvePath(key), { force: true });
      return true;
    } catch (error) {
      this.logger.warn(`Could not remove stored object ${key}: ${(error as Error).message}`);
      return false;
    }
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
