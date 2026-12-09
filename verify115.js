// Verify the packaged TubeGrab 1.1.5 asar: extract all, count hex colours in shipped text files.
const asar = require('@electron/asar');
const fs = require('fs');
const path = require('path');
const asarPath = path.join(__dirname, 'dist', 'win-unpacked', 'resources', 'app.asar');
const dest = path.join(__dirname, 'asar115-check');
fs.rmSync(dest, { recursive: true, force: true });
asar.extractAll(asarPath, dest);
function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(css|html|js|json|md)$/i.test(e.name)) out.push(p);
  }
  return out;
}
const files = walk(dest, []);
let total = '';
const perFile = {};
for (const f of files) {
  const t = fs.readFileSync(f, 'utf8');
  perFile[path.relative(dest, f)] = t;
  total += '\n' + t;
}
function count(pat) {
  const m = total.match(new RegExp(pat, 'gi'));
  return m ? m.length : 0;
}
const banned = ['FFFFFF', 'F6F4EF', 'F5F2EB', '5A45D6', '4836B8', '2E2360', 'EFEBE3', 'E4DED3', '1B1917', 'FF2D55', '0B0D12'];
const required = ['061E29', '0E2E3D', '123A4A', '1D546D', '2A6A85', '5F9598'];
console.log('files scanned:', files.length);
for (const h of banned) console.log('BANNED ' + h + ': ' + count(h));
for (const h of required) console.log('PRESENT ' + h + ': ' + count(h));
console.log('rgba white 255,255,255:', count('255,\\s*255,\\s*255'));
console.log('rgba warm-ink 27,25,23:', count('27,\\s*25,\\s*23'));
for (const h of banned) {
  for (const [f, t] of Object.entries(perFile)) {
    if (new RegExp(h, 'i').test(t)) console.log('  !! ' + h + ' in ' + f);
  }
}
console.log('version in package.json:', JSON.parse(perFile['package.json']).version);
