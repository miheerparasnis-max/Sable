// Copies only what the public page needs (index.html, src/ and assets/) into dist/,
// for Netlify Drop or any static host. Run: npm run build
import { cpSync, rmSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
cpSync(join(root, 'index.html'), join(dist, 'index.html'));
cpSync(join(root, 'src'), join(dist, 'src'), { recursive: true });
cpSync(join(root, 'assets'), join(dist, 'assets'), { recursive: true });

let files = 0, bytes = 0;
const walk = (d) => readdirSync(d).forEach((f) => {
  const p = join(d, f);
  if (statSync(p).isDirectory()) walk(p); else { files++; bytes += statSync(p).size; }
});
walk(dist);
console.log(`dist/ ready: ${files} files, ${(bytes / 1024).toFixed(0)} KB. Drag it onto https://app.netlify.com/drop`);
