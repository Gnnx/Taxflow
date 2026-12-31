import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { StorageService } from '../src/storage/storage.service';

const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'taxflow-storage-'));
// A relative STORAGE_DIR has to live under the working directory, so this one is
// created inside the repo (git-ignored .data) rather than in the system temp dir:
// on Windows the temp dir is often on another drive, where path.relative returns
// an absolute path and the case stops testing anything.
const relativeRoot = path.join('.data', 'storage-test');

function service(dir: string): StorageService {
  const config = {
    values: { storage: { driver: 'local', dir }, jwt: { accessSecret: 'test-secret' } },
  } as unknown as ConstructorParameters<typeof StorageService>[0];
  return new StorageService(config);
}

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
  rmSync(path.resolve(relativeRoot), { recursive: true, force: true });
});

describe('document storage paths', () => {
  it('honours an absolute STORAGE_DIR instead of nesting it under the cwd', async () => {
    const absolute = path.join(tempRoot, 'absolute');
    const storage = service(absolute);

    const { key } = await storage.put('tenant-a', 'invoice.pdf', Buffer.from('pdf'));
    expect(existsSync(path.join(absolute, key))).toBe(true);
    expect((await storage.read(key)).toString()).toBe('pdf');
  });

  it('treats a relative STORAGE_DIR as relative to the working directory', async () => {
    mkdirSync(path.resolve(relativeRoot), { recursive: true });
    const storage = service(relativeRoot);

    const { key } = await storage.put('tenant-b', 'note.txt', Buffer.from('hello'));
    expect(existsSync(path.resolve(relativeRoot, key))).toBe(true);
    expect(readdirSync(path.resolve(relativeRoot)).length).toBeGreaterThan(0);
  });

  it('refuses keys that escape the base directory', async () => {
    const storage = service(path.join(tempRoot, 'guarded'));
    await expect(storage.read('../../etc/passwd')).rejects.toThrow();
  });
});
