// -*- coding: utf-8 -*-
/**
 * 本地只读文件桥（宿主进程执行，供 Agent 工具调用）。
 *
 * 安全边界（硬约束）：
 *  1. 只读：绝不写、不删、不移动任何文件；
 *  2. 路径白名单：realpath 解析后必须位于允许根目录内，拒绝 `..` 与符号链接逃逸；
 *  3. 类型白名单：仅放行文本类扩展名与 docx/图片（图片不读正文，仅返回 data URL 供垫图复用）；
 *  4. 大小上限：单文件不超过 1MB，返回正文截断不超过 32k 字符；
 *  5. 根目录可由 roots 注入（测试隔离），默认仅 ~/.dsh/storages 与进程工作目录。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_RETURN_CHARS = 32 * 1024;
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'yaml', 'yml', 'csv', 'log', 'xml', 'html', 'css', 'py', 'java', 'c', 'cpp',
  'h', 'hpp', 'go', 'rs', 'rb', 'php', 'sh', 'ps1', 'bat', 'ini', 'toml', 'sql', 'vue'
]);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
const IMAGE_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp'
};

function defaultRoots() {
  const roots = [];
  try {
    roots.push(path.join(os.homedir(), '.dsh', 'storages'));
  } catch (_) {}
  try {
    const cwd = process.cwd();
    if (cwd && path.isAbsolute(cwd)) roots.push(cwd);
  } catch (_) {}
  return roots;
}

function normalizeRoots(roots) {
  const list = Array.isArray(roots) && roots.length ? roots : defaultRoots();
  const seen = new Set();
  const out = [];
  for (const r of list) {
    const raw = String(r || '').trim();
    if (!raw) continue;
    try {
      const resolved = fs.realpathSync(raw);
      if (!seen.has(resolved)) {
        seen.add(resolved);
        out.push(resolved);
      }
    } catch (_) {}
  }
  return out;
}

function isUnderRoot(candidate, root) {
  if (candidate === root) return true;
  const rel = path.relative(root, candidate);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function resolvePath(input, roots) {
  // 兼容两种传法：直接传 roots 数组，或传 { roots: [...] }（避免调用方与内部实现口径不一致踩坑）。
  const rootArg = (roots && !Array.isArray(roots) && typeof roots === 'object') ? roots.roots : roots;
  const rootsList = normalizeRoots(rootArg);
  if (!rootsList.length) return { ok: false, reason: 'no-roots' };
  const raw = String(input || '').trim();
  if (!raw) return { ok: false, reason: 'empty-path' };
  if (/[\x00-\x1f]/.test(raw)) return { ok: false, reason: 'illegal-char' };
  const abs = path.resolve(raw);
  let real;
  try {
    real = fs.realpathSync(abs);
  } catch (_) {
    return { ok: false, reason: 'not-found' };
  }
  for (const root of rootsList) {
    if (isUnderRoot(real, root)) {
      return { ok: true, resolved: real, root };
    }
  }
  return { ok: false, reason: 'path-not-allowed' };
}

function extOf(file) {
  return path.extname(String(file || '')).replace('.', '').toLowerCase();
}

function listDir(dirPath, options = {}) {
  const resolved = resolvePath(dirPath || '.', options.roots);
  if (!resolved.ok) return { ok: false, reason: resolved.reason };
  try {
    const stat = fs.statSync(resolved.resolved);
    if (!stat.isDirectory()) return { ok: false, reason: 'not-a-directory' };
    const items = fs.readdirSync(resolved.resolved, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.'))
      .map((d) => ({
        name: d.name,
        type: d.isDirectory() ? 'dir' : 'file',
        path: path.join(resolved.resolved, d.name)
      }))
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : (a.type === 'dir' ? -1 : 1)))
      .slice(0, Number(options.limit) || 200);
    return { ok: true, dir: resolved.resolved, items };
  } catch (err) {
    return { ok: false, reason: 'list-failed', detail: err && err.message };
  }
}

function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractDocxText(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    const sig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    if (buf.length < 4 || !buf.subarray(0, 4).equals(sig)) {
      return { ok: false, reason: 'invalid-docx' };
    }
    const zlib = require('zlib');
    let offset = 0;
    while (offset < buf.length - 4) {
      const nameLen = buf.readUInt16LE(offset + 26);
      const extraLen = buf.readUInt16LE(offset + 28);
      const compressedSize = buf.readUInt32LE(offset + 18);
      const method = buf.readUInt16LE(offset + 8);
      const nameStart = offset + 30;
      const name = buf.toString('utf8', nameStart, nameStart + nameLen);
      const dataStart = nameStart + nameLen + extraLen;
      if (name === 'word/document.xml') {
        const raw = method === 0
          ? buf.subarray(dataStart, dataStart + compressedSize)
          : zlib.inflateRawSync(buf.subarray(dataStart, dataStart + compressedSize));
        const xml = raw.toString('utf8');
        const text = xml
          .replace(/<w:p\b[^>]*>/g, '\n')
          .replace(/<w:tab[^>]*>/g, '\t')
          .replace(/<w:br[^>]*>/g, '\n')
          .replace(/<[^>]+>/g, '')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        return { ok: true, text: decodeXmlEntities(text) };
      }
      offset = dataStart + compressedSize;
    }
    return { ok: false, reason: 'document-not-found' };
  } catch (err) {
    return { ok: false, reason: 'parse-failed', detail: err && err.message };
  }
}

function readFile(filePath, options = {}) {
  const resolved = resolvePath(filePath, options.roots);
  if (!resolved.ok) return { ok: false, reason: resolved.reason };
  try {
    const stat = fs.statSync(resolved.resolved);
    if (!stat.isFile()) return { ok: false, reason: 'not-a-file' };
    if (stat.size > MAX_FILE_BYTES) {
      return { ok: false, reason: 'too-large', size: stat.size, limit: MAX_FILE_BYTES };
    }
    const ext = extOf(resolved.resolved);
    const name = path.basename(resolved.resolved);

    if (IMAGE_EXTS.has(ext)) {
      const data = fs.readFileSync(resolved.resolved).toString('base64');
      const mime = IMAGE_MIME[ext] || 'application/octet-stream';
      return {
        ok: true,
        path: resolved.resolved,
        name,
        kind: 'image',
        mime,
        size: stat.size,
        dataUrl: `data:${mime};base64,${data}`,
        hint: '图片已读取为 data URL，可作为 winetoken_generate_image 的 image_url 垫图参数复用，或粘贴到支持视觉输入的对话模型。'
      };
    }

    let text;
    let kind = 'text';
    if (ext === 'docx') {
      const parsed = extractDocxText(resolved.resolved);
      if (!parsed.ok) return parsed;
      text = parsed.text;
      kind = 'docx';
    } else if (TEXT_EXTS.has(ext)) {
      text = fs.readFileSync(resolved.resolved, 'utf8');
    } else {
      return { ok: false, reason: 'unsupported-type', ext };
    }

    const totalChars = text.length;
    const truncated = totalChars > MAX_RETURN_CHARS;
    if (truncated) text = text.slice(0, MAX_RETURN_CHARS);
    return {
      ok: true,
      path: resolved.resolved,
      name,
      kind,
      size: stat.size,
      totalChars,
      truncated,
      text
    };
  } catch (err) {
    return { ok: false, reason: 'read-failed', detail: err && err.message };
  }
}

module.exports = {
  MAX_FILE_BYTES,
  MAX_RETURN_CHARS,
  TEXT_EXTS,
  IMAGE_EXTS,
  normalizeRoots,
  resolvePath,
  listDir,
  readFile
};
