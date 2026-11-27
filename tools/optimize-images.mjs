// Generates the web-sized WebP files from the original PNG sources.
// Requires `cwebp` (brew install webp). Run: node tools/optimize-images.mjs
import { readdir, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const img = path.join(root, 'assets/img');
let total = 0;

function cwebp(source, output, args) {
  const result = spawnSync('cwebp', ['-quiet', '-m', '6', '-mt', ...args, source, '-o', output], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`cwebp failed for ${source}`);
}
async function make(source, output, args) {
  cwebp(path.join(img, source), path.join(img, output), args);
  const size = (await stat(path.join(img, output))).size;
  total += size;
  console.log(`${output.padEnd(48)} ${(size / 1024).toFixed(1).padStart(7)} KB`);
}

// App screenshots: a small thumbnail for the panel (132 CSS px at up to 3x)
// and a large version that is only downloaded when the viewer opens.
for (const app of ['spotjar', 'phaseparadise']) {
  for (const lang of ['de', 'en']) {
    const dir = `mocks/${app}/${lang}`;
    for (const file of (await readdir(path.join(img, dir))).filter(name => name.endsWith('.png'))) {
      const base = `${dir}/${path.basename(file, '.png')}`;
      await make(`${dir}/${file}`, `${base}-thumb.webp`, ['-q', '80', '-resize', '400', '0']);
      await make(`${dir}/${file}`, `${base}.webp`, ['-q', '82', '-resize', '1080', '0']);
    }
  }
  // App icons are shown at 40 CSS px.
  await make(`mocks/${app}/icon.png`, `mocks/${app}/icon.webp`, ['-q', '88', '-resize', '0', '128']);
}
// Brand marks.
await make('wordmark-light.png', 'wordmark-light.webp', ['-q', '92', '-alpha_q', '100']);
await make('logo-mark-light.png', 'logo-mark-light.webp', ['-q', '90', '-alpha_q', '100', '-resize', '192', '0']);
await make('logo-mark-dark.png', 'logo-mark-dark.webp', ['-q', '90', '-alpha_q', '100', '-resize', '96', '0']);
console.log(`Total ${(total / 1024).toFixed(0)} KB`);
