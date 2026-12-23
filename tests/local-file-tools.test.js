// -*- coding: utf-8 -*-
// v2.5.72 C 档本地文件工具：注册、权限、execute 离线零网络、路径白名单、截断、docx、图片。
// 全程临时目录 fixture，零网络、零真实生成。
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const tool = require('../src/tool.js');
const lf = require('../src/local-files.js');

function tmpDir(tag) {
  const d = path.join(os.tmpdir(), 'wt-local-test-' + tag + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));
  fs.mkdirSync(d, { recursive: true });
  return d;
}

test('LocalFilesBridge：resolvePath 白名单与越界拒绝', () => {
  const root = tmpDir('roots');
  const sub = path.join(root, 'sub');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'ok.txt'), 'hello');

  const ok = lf.resolvePath(path.join(sub, 'ok.txt'), { roots: [root] });
  assert.equal(ok.ok, true);
  assert.equal(ok.resolved, path.join(sub, 'ok.txt'));

  const outside = lf.resolvePath(path.join(root, '..', 'etc', 'hosts'), { roots: [root] });
  assert.equal(outside.ok, false);
  // 路径不存在时先报 not-found，存在但越界时报 path-not-allowed；两者都必须拒绝。
  assert.ok(['not-found', 'path-not-allowed'].includes(outside.reason), `越界路径必须被拒绝: ${outside.reason}`);

  const deep = lf.resolvePath(path.join(sub, '..', '..', 'Windows', 'System32', 'drivers', 'etc', 'hosts'), { roots: [root] });
  assert.equal(deep.ok, false);
  assert.ok(['not-found', 'path-not-allowed'].includes(deep.reason), `穿越路径必须被拒绝: ${deep.reason}`);

  fs.rmSync(root, { recursive: true, force: true });
});

test('LocalFilesBridge：listDir 返回条目与类型', () => {
  const root = tmpDir('list');
  fs.mkdirSync(path.join(root, 'sub'));
  fs.writeFileSync(path.join(root, 'a.txt'), 'a');
  fs.writeFileSync(path.join(root, '.hidden'), 'h');

  const r = lf.listDir(root, { roots: [root] });
  assert.equal(r.ok, true);
  assert.equal(r.dir, root);
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].type, 'dir');
  assert.equal(r.items[0].name, 'sub');
  assert.equal(r.items[1].name, 'a.txt');

  const notDir = lf.listDir(path.join(root, 'a.txt'), { roots: [root] });
  assert.equal(notDir.ok, false);
  assert.equal(notDir.reason, 'not-a-directory');

  fs.rmSync(root, { recursive: true, force: true });
});

test('LocalFilesBridge：readFile 文本、docx、图片、截断与类型拒绝', () => {
  const root = tmpDir('read');
  fs.writeFileSync(path.join(root, 'a.txt'), 'hello world');

  const r1 = lf.readFile(path.join(root, 'a.txt'), { roots: [root] });
  assert.equal(r1.ok, true);
  assert.equal(r1.kind, 'text');
  assert.equal(r1.text, 'hello world');
  assert.equal(r1.truncated, false);
  assert.equal(r1.totalChars, 11);

  const long = 'x'.repeat(40000);
  fs.writeFileSync(path.join(root, 'long.md'), long);
  const r2 = lf.readFile(path.join(root, 'long.md'), { roots: [root] });
  assert.equal(r2.ok, true);
  assert.equal(r2.truncated, true);
  assert.equal(r2.text.length, lf.MAX_RETURN_CHARS);
  assert.equal(r2.totalChars, 40000);

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  fs.writeFileSync(path.join(root, 'a.png'), png);
  const r3 = lf.readFile(path.join(root, 'a.png'), { roots: [root] });
  assert.equal(r3.ok, true);
  assert.equal(r3.kind, 'image');
  assert.equal(r3.mime, 'image/png');
  assert.ok(r3.dataUrl.startsWith('data:image/png;base64,'));
  assert.ok(r3.hint.includes('垫图'));

  fs.writeFileSync(path.join(root, 'a.exe'), 'MZ');
  const r4 = lf.readFile(path.join(root, 'a.exe'), { roots: [root] });
  assert.equal(r4.ok, false);
  assert.equal(r4.reason, 'unsupported-type');

  const big = Buffer.alloc(lf.MAX_FILE_BYTES + 1, 65);
  fs.writeFileSync(path.join(root, 'big.txt'), big);
  const r5 = lf.readFile(path.join(root, 'big.txt'), { roots: [root] });
  assert.equal(r5.ok, false);
  assert.equal(r5.reason, 'too-large');

  fs.rmSync(root, { recursive: true, force: true });
});

test('LocalFilesBridge：docx 正文提取（最小合法 zip 结构）', () => {
  const root = tmpDir('docx');
  const zlib = require('zlib');
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>第一段内容</w:t></w:r></w:p><w:p><w:r><w:t>第二段内容</w:t></w:r></w:p></w:body></w:document>';
  const xmlBuf = Buffer.from(xml, 'utf8');
  // 最小合法 zip：local file header + 文件名 + deflate 压缩的 document.xml
  const compressed = zlib.deflateRawSync(xmlBuf);
  const name = Buffer.from('word/document.xml', 'utf8');
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);  // version needed
  header.writeUInt16LE(0, 6);   // flags
  header.writeUInt16LE(8, 8);   // compression method = 8 (deflate)，与真实 docx 一致
  header.writeUInt16LE(0, 10);  // mod time
  header.writeUInt16LE(0, 12);  // mod date
  header.writeUInt32LE(crc32(xmlBuf), 14);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(xmlBuf.length, 22);
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(0, 28);
  const docx = Buffer.concat([header, name, compressed]);
  fs.writeFileSync(path.join(root, 'a.docx'), docx);

  const r = lf.readFile(path.join(root, 'a.docx'), { roots: [root] });
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'docx');
  assert.ok(r.text.includes('第一段内容'));
  assert.ok(r.text.includes('第二段内容'));
  assert.ok(r.text.includes('\n'));

  fs.rmSync(root, { recursive: true, force: true });
});

function crc32(buf) {
  let table = [];
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

test('tool.js：5 工具注册与只读权限', () => {
  const tools = [];
  const sections = [];
  const ctx = {
    tools: { register(d) { tools.push(d); return () => {}; } },
    systemPrompt: { section() { return () => {}; } },
    inject() {}
  };
  const dispose = tool.registerWineTokenTools(ctx);
  assert.equal(tools.length, 5);
  const names = tools.map(t => t.name);
  assert.ok(names.includes('winetoken_list_dir'));
  assert.ok(names.includes('winetoken_read_file'));
  assert.ok(!names.some(n => n.startsWith('winetoken_canvas_')));

  const listTool = tools.find(t => t.name === 'winetoken_list_dir');
  const readTool = tools.find(t => t.name === 'winetoken_read_file');
  assert.equal(listTool.permission, 'safe');
  assert.equal(listTool.isConcurrencySafe(), true);
  assert.equal(readTool.permission, 'safe');
  assert.equal(readTool.isConcurrencySafe(), true);
  assert.equal(listTool.parameters.required.length, 0);
  assert.deepEqual(readTool.parameters.required, ['file_path']);
  dispose();
});

test('tool.js：execute 离线零网络（路径白名单注入）', async () => {
  const root = tmpDir('tool-exec');
  fs.writeFileSync(path.join(root, 'a.txt'), 'hello agent');
  const spacedDir = path.join(root, 'dir with space');
  fs.mkdirSync(spacedDir, { recursive: true });
  fs.writeFileSync(path.join(spacedDir, 'note copy.txt'), 'spaced ok');
  const tools = [];
  const ctx = {
    tools: { register(d) { tools.push(d); return () => {}; } },
    systemPrompt: { section() { return () => {}; } },
    inject() {}
  };
  const dispose = tool.registerWineTokenTools(ctx);
  const readTool = tools.find(t => t.name === 'winetoken_read_file');
  const listTool = tools.find(t => t.name === 'winetoken_list_dir');

  const r1 = await readTool.execute({ file_path: path.join(root, 'a.txt'), roots: [root] });
  assert.equal(r1.success, true);
  assert.equal(r1.text, 'hello agent');

  const rSpaced = await readTool.execute({ file_path: path.join(spacedDir, 'note copy.txt'), roots: [root] });
  assert.equal(rSpaced.success, true);
  assert.equal(rSpaced.text, 'spaced ok');

  const r2 = await listTool.execute({ dir_path: root, roots: [root] });
  assert.equal(r2.success, true);
  assert.equal(r2.items.length, 2);

  const bad = await readTool.execute({ file_path: 'C:/Windows/System32/drivers/etc/hosts', roots: [root] });
  assert.equal(bad.success, false);
  assert.equal(bad.error, 'path-not-allowed');

  fs.rmSync(root, { recursive: true, force: true });
  dispose();
});

test('tool.js：默认根目录（~/.dsh/storages）可读写', async () => {
  const storageDir = path.join(os.homedir(), '.dsh', 'storages');
  const manifestFile = path.join(storageDir, 'winetoken_manifest.json');
  if (!fs.existsSync(manifestFile)) {
    fs.mkdirSync(storageDir, { recursive: true });
    fs.writeFileSync(manifestFile, JSON.stringify({ imageModels: ['gpt-image-1'], videoModels: [] }), 'utf8');
  }
  const tools = [];
  const ctx = {
    tools: { register(d) { tools.push(d); return () => {}; } },
    systemPrompt: { section() { return () => {}; } },
    inject() {}
  };
  const dispose = tool.registerWineTokenTools(ctx);
  const readTool = tools.find(t => t.name === 'winetoken_read_file');
  const listTool = tools.find(t => t.name === 'winetoken_list_dir');

  const r1 = await listTool.execute({ dir_path: path.join(os.homedir(), '.dsh', 'storages') });
  assert.equal(r1.success, true);
  assert.ok(r1.items.length >= 1);

  const r2 = await readTool.execute({ file_path: path.join(os.homedir(), '.dsh', 'storages', 'winetoken_manifest.json') });
  assert.equal(r2.success, true);
  assert.ok(r2.text.includes('imageModels'));

  dispose();
});
