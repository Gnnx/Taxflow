import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { StorageService } from '../src/storage/storage.service';

const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'taxflow-storage-'));

function service(dir: string): StorageService {
  const config = {
    values: { storage: { driver: 'local', dir }, jwt: { accessSecret: 'test-secret' } },
  } as unknown as ConstructorParameters<typeof StorageService>[0];
  return new StorageService(config);
}

afterAll(() => rmSync(tempRoot, { recursive: true, force: true }));

describe('document storage paths', () => {
  it('honours an absolute STORAGE_DIR instead of nesting it under the cwd', async () => {
    const absolute = path.join(tempRoot, 'absolute');
    const storage = service(absolute);

    const { key } = await storage.put('tenant-a', 'invoice.pdf', Buffer.from('pdf'));
    expect(existsSync(path.join(absolute, key))).toBe(true);
    expect((await storage.read(key)).toString()).toBe('pdf');
  });

  it('treats a relative STORAGE_DIR as relative to the working directory', async () => {
    const relative = path.relative(process.cwd(), path.join(tempRoot, 'relative'));
    const storage = service(relative);

    const { key } = await storage.put('tenant-b', 'note.txt', Buffer.from('hello'));
    expect(existsSync(path.join(process.cwd(), relative, key))).toBe(true);
    expect(readdirSync(path.join(process.cwd(), relative)).length).toBeGreaterThan(0);
  });

  it('refuses keys that escape the base directory', async () => {
    const storage = service(path.join(tempRoot, 'guarded'));
    await expect(storage.read('../../etc/passwd')).rejects.toThrow();
  });
});
