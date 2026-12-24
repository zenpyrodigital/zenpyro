// Reads a ZIP in memory (the CRM's skill package, the upscaler's release), so
// no unzip program is needed. Stored and deflated entries; no ZIP64.
import { inflateRawSync } from 'node:zlib';

export function unzip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('The download is not a ZIP file.');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const files = [];
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('The ZIP file is damaged.');
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20), nameLength = buffer.readUInt16LE(at + 28);
    const mode = buffer.readUInt32LE(at + 38) >>> 16, local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    if (name.endsWith('/')) continue;
    // Never write outside the folder it's extracted to.
    if (name.includes('\\') || name.includes('\0') || /^([a-z]:|\/)/i.test(name) || name.split('/').includes('..')) throw new Error(`The ZIP file has an unsafe path: ${name}`);
    if ((mode & 0o170000) === 0o120000) throw new Error(`The ZIP file has a link in it: ${name}`);
    if (method !== 0 && method !== 8) throw new Error(`Can't read ${name} in the ZIP file.`);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + size);
    files.push({ name, executable: (mode & 0o111) !== 0, read: () => method === 8 ? inflateRawSync(raw) : Buffer.from(raw) });
  }
  return files;
}
