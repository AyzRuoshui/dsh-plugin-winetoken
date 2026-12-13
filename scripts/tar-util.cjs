// -*- coding: utf-8 -*-
/**
 * 零依赖 ustar/gzip 工具（L3 可信更新专用）。
 * - createTarGz：release.cjs 发版时把 shipping 文件打成可复现 tarball。
 * - extractSafeTarGz：updater.js 安装前逐条校验路径并安全解包，防 Zip-Slip。
 * 不调用外部 tar 命令，不引入新依赖，产物与Node内置 zlib 互通。
 */
const zlib = require('zlib');

const BLOCK = 512;

function asciiFill(str, len) {
  const buf = Buffer.alloc(len, 0);
  Buffer.from(String(str || ''), 'utf8').copy(buf, 0, 0, Math.min(len, Buffer.byteLength(String(str || ''), 'utf8')));
  return buf;
}

function octalField(num, len = 12) {
  const s = Math.max(0, Math.floor(Number(num) || 0)).toString(8);
  if (s.length > len - 1) throw new Error('[tar-util] 数值字段溢出: ' + num);
  return asciiFill(s.padStart(len - 1, '0') + '\0', len);
}

function headerChecksum(header) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) {
    sum += (i >= 148 && i < 156) ? 0x20 : header[i];
  }
  return sum;
}

function makeHeader(name, size) {
  if (!name || typeof name !== 'string' || name.length > 100) {
    throw new Error('[tar-util] 条目名非法或超长(>100): ' + name);
  }
  if (name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..')) {
    throw new Error('[tar-util] 条目名不安全: ' + name);
  }
  const h = Buffer.alloc(BLOCK, 0);
  asciiFill(name, 100).copy(h, 0);
  asciiFill('0000644', 8).copy(h, 100);
  asciiFill('0000000', 8).copy(h, 108);
  asciiFill('0000000', 8).copy(h, 116);
  octalField(size, 12).copy(h, 124);
  octalField(0, 12).copy(h, 136);
  h.fill(0x20, 148, 156);
  h[156] = 0x30; // '0' regular file
  asciiFill('ustar', 6).copy(h, 257);
  asciiFill('00', 2).copy(h, 263);
  const sum = headerChecksum(h);
  asciiFill(sum.toString(8).padStart(6, '0') + '\0 ', 8).copy(h, 148);
  return h;
}

/** files: [{ name, data: Buffer|string }]，返回 gzip 后的 Buffer。 */
function createTarGz(files) {
  if (!Array.isArray(files)) throw new Error('[tar-util] files 必须是数组');
  const chunks = [];
  for (const f of files) {
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data == null ? '' : f.data), 'utf8');
    chunks.push(makeHeader(f.name, data.length));
    chunks.push(data);
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
    if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
  }
  chunks.push(Buffer.alloc(BLOCK * 2, 0));
  return zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}

function parseOctal(buf) {
  const s = buf.toString('ascii').replace(/\0.*$/, '').trim();
  if (!s) return 0;
  const n = parseInt(s, 8);
  return Number.isFinite(n) ? n : NaN;
}

function isZeroBlock(block) {
  for (let i = 0; i < BLOCK; i++) if (block[i] !== 0) return false;
  return true;
}

/**
 * 安全解包。opts:
 *   - allow(name): (string)=>boolean  必填，逐条路径白名单，返回 false 整包拒绝
 *   - maxEntries / maxFileBytes：上限防御
 * 返回 [{ name, data }]。
 */
function extractSafeTarGz(gzBuffer, opts = {}) {
  if (!Buffer.isBuffer(gzBuffer)) throw new Error('[tar-util] 输入必须是 Buffer');
  const tar = zlib.gunzipSync(gzBuffer);
  const allow = typeof opts.allow === 'function' ? opts.allow : () => true;
  const maxEntries = Number(opts.maxEntries) || 4096;
  const maxFileBytes = Number(opts.maxFileBytes) || 30 * 1024 * 1024;
  const out = [];
  let off = 0;
  let entries = 0;
  while (off + BLOCK <= tar.length) {
    const header = tar.slice(off, off + BLOCK);
    off += BLOCK;
    if (isZeroBlock(header)) break;
    if (header.slice(257, 263).toString('ascii').replace(/\0.*$/, '') !== 'ustar') {
      throw new Error('[tar-util] 非法 tar magic，整包拒绝');
    }
    const want = headerChecksum(header);
    const got = parseOctal(header.slice(148, 156));
    if (want !== got) throw new Error('[tar-util] tar 头校验和不符，整包拒绝');
    let name = header.slice(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.slice(345, 500).toString('utf8').replace(/\0.*$/, '');
    if (prefix) name = prefix + '/' + name;
    const size = parseOctal(header.slice(124, 136));
    const type = String.fromCharCode(header[156]);
    if (!name || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..') || name.includes('\0')) {
      throw new Error('[tar-util] 检出路径穿越/绝对路径，整包拒绝: ' + JSON.stringify(name));
    }
    if (!allow(name)) throw new Error('[tar-util] 条目不在代码白名单，整包拒绝: ' + name);
    if (!Number.isFinite(size) || size < 0 || size > maxFileBytes) {
      throw new Error('[tar-util] 条目大小非法或超限，整包拒绝: ' + name);
    }
    if (type !== '0' && type !== '\0') {
      throw new Error('[tar-util] 非普通文件条目，整包拒绝: ' + name + ' type=' + type);
    }
    entries++;
    if (entries > maxEntries) throw new Error('[tar-util] 条目数超限，整包拒绝');
    if (off + size > tar.length) throw new Error('[tar-util] tar 数据截断，整包拒绝');
    out.push({ name, data: tar.slice(off, off + size) });
    off += size;
    const pad = (BLOCK - (size % BLOCK)) % BLOCK;
    off += pad;
  }
  if (out.length === 0) throw new Error('[tar-util] 空包，整包拒绝');
  return out;
}

module.exports = { createTarGz, extractSafeTarGz, BLOCK };
