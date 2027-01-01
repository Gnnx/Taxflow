/**
 * A tiny, dependency-free ZIP writer (deflate, no zip64). Bundling the app for
 * upload must work on a machine with nothing but Node installed, which rules
 * out the `zip` binary and rules out adding a native dependency for it.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, readFileSync, statSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[i] = value;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function dosDateTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/**
 * @param {string} target  path of the .zip to write
 * @param {{ path: string, name: string }[]} entries  absolute path + name inside the archive
 */
export function writeZip(target, entries) {
  const stream = createWriteStream(target);
  const write = (buffer) =>
    new Promise((resolve, reject) => {
      stream.write(buffer, (error) => (error ? reject(error) : resolve()));
    });

  return (async () => {
    const central = [];
    let offset = 0;

    for (const entry of entries) {
      const stats = statSync(entry.path);
      const data = readFileSync(entry.path);
      const deflated = deflateRawSync(data, { level: 9 });
      const useDeflate = deflated.length < data.length;
      const payload = useDeflate ? deflated : data;
      const name = Buffer.from(entry.name.replaceAll('\\', '/'), 'utf8');
      const { time, day } = dosDateTime(stats.mtime);
      const checksum = crc32(data);

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(useDeflate ? 0x0800 : 0, 6); // UTF-8 names
      local.writeUInt16LE(useDeflate ? 8 : 0, 8);
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(day, 12);
      local.writeUInt32LE(checksum, 14);
      local.writeUInt32LE(payload.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(0, 28);

      await write(Buffer.concat([local, name]));
      await write(payload);

      // Unix permissions: a shell script has to stay executable after unzip on a
      // Linux host, which reads the high 16 bits of externalFileAttributes. The
      // "made by" field says Unix so those bits are not read as DOS attributes.
      const isScript = /\.sh$/i.test(entry.name);
      const header = Buffer.alloc(46);
      header.writeUInt32LE(0x02014b50, 0);
      header.writeUInt16LE(0x0314, 4);
      header.writeUInt16LE(20, 6);
      header.writeUInt16LE(useDeflate ? 0x0800 : 0, 8);
      header.writeUInt16LE(useDeflate ? 8 : 0, 10);
      header.writeUInt16LE(time, 12);
      header.writeUInt16LE(day, 14);
      header.writeUInt32LE(checksum, 16);
      header.writeUInt32LE(payload.length, 20);
      header.writeUInt32LE(data.length, 24);
      header.writeUInt16LE(name.length, 28);
      header.writeUInt32LE(((isScript ? 0o100755 : 0o100644) << 16) >>> 0, 38);
      header.writeUInt32LE(offset, 42);

      central.push(Buffer.concat([header, name]));
      offset += local.length + name.length + payload.length;
    }

    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);

    await write(directory);
    await write(end);
    await new Promise((resolve, reject) => stream.end((error) => (error ? reject(error) : resolve())));
  })();
}

/** Recursively lists files under `dir`, skipping anything matched by `skip`. */
export function listFiles(dir, skip = () => false, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    const relative = path.relative(base, absolute);
    if (skip(relative, entry)) continue;
    if (entry.isDirectory()) out.push(...listFiles(absolute, skip, base));
    else if (entry.isFile()) out.push(absolute);
  }
  return out;
}

export function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}
