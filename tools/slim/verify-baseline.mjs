import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const binary = fileURLToPath(new URL(`target/release/pollen-cli${process.platform === 'win32' ? '.exe' : ''}`, root));
const docs = readFileSync(new URL('docs/measurements.md', root), 'utf8')
  .replace(/\r/g, '').split('# M2:')[0];
const blocks = [...docs.matchAll(/```text\n([\s\S]*?)```/g)].map(m => m[1].trim());
for (const file of ['world', 'region']) {
  for (const command of ['stats', 'layers']) {
    const got = execFileSync(binary, [command, `data/${file}.pmtiles`], {
      cwd: fileURLToPath(root), encoding: 'utf8',
    }).replace(/\r/g, '').trim();
    if (!blocks.includes(got)) throw new Error(`M0/M1 ไม่ตรง: ${command} ${file}`);
    console.log(`M0/M1 ${command} ${file}: ตรง`);
  }
}
console.log('M0/M1: 4/4 ตรง');
