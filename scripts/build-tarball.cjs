// Build shipping tarball + checksums.txt without publishing (for local install/verify).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createTarGz } = require('./tar-util.cjs');

const REPO_OWNER = 'AyzRuoshui';
const REPO_NAME = 'dsh-plugin-winetoken';

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = `v${pkg.version}`;
const tarballName = `dsh-plugin-winetoken-${version}.tar.gz`;
const topDir = `${REPO_NAME}-${version}/`;

function collectShippingFiles() {
  const entries = [];
  const pushDir = (relDir) => {
    const abs = path.join(rootDir, relDir);
    if (!fs.existsSync(abs)) return;
    for (const name of fs.readdirSync(abs, { withFileTypes: true })) {
      const full = path.join(abs, name.name);
      if (name.isDirectory()) pushDir(path.join(relDir, name.name).replace(/\\/g, '/'));
      else if (name.isFile()) entries.push({ name: topDir + path.join(relDir, name.name).replace(/\\/g, '/'), full });
    }
  };
  ['src', 'dist', 'locale', 'scripts'].forEach(pushDir);
  ['cordis.patch.yml', 'icon.svg', 'README.md', 'package.json'].forEach((name) => {
    const full = path.join(rootDir, name);
    if (fs.existsSync(full)) entries.push({ name: topDir + name, full });
  });
  const blacklist = /\.credentials|update_status\.json$|update_prefs\.json$|update_command\.json$|failstreak\.json$|\/src\/config\.json$|\.release-upload-tmp\.cjs$|\/gen-upload-tmp\.cjs$/i;
  return entries.filter(e => !blacklist.test(e.name)).sort((a, b) => a.name.localeCompare(b.name));
}

const files = collectShippingFiles().map(e => ({ name: e.name, data: fs.readFileSync(e.full) }));
const tarball = createTarGz(files);
const sha256 = crypto.createHash('sha256').update(tarball).digest('hex');
const checksums = `${sha256}  ${tarballName}\n`;

const outDir = path.join(rootDir, 'release-artifacts');
fs.mkdirSync(outDir, { recursive: true });
const tarballPath = path.join(outDir, tarballName);
fs.writeFileSync(tarballPath, tarball);
fs.writeFileSync(path.join(outDir, 'checksums.txt'), checksums);

console.log(`tarball: ${tarballPath} (${tarball.length} bytes, ${files.length} files)`);
console.log(`sha256: ${sha256}`);
console.log(`checksums.txt written`);
