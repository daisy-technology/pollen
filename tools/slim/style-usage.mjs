import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { layers, namedFlavor } = require('@protomaps/basemaps');
// shortcut: flavor/lang และการปรับ zoom ซ้ำกับ main.ts; ถ้า main.ts เปลี่ยนต้องแก้ตาม
const flavor = namedFlavor('light');
const style = [
  ...layers('world', flavor, { lang: 'th' }).map(l =>
    l.type === 'line' || l.type === 'symbol' ? { ...l, maxzoom: 7 } : l),
  ...layers('region', flavor, { lang: 'th' }).filter(l => l.type !== 'background')
    .map(l => ({ ...l, minzoom: Math.max(l.minzoom ?? 0, 7) })),
];
const legacy = new Set(['==', '!=', '<', '<=', '>', '>=', 'in', '!in', 'has', '!has']);
function scan(value, keys, filter = false) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/\{([^{}]+)\}/g)) addKey(keys, match[1]);
  } else if (Array.isArray(value)) {
    if (value[0] === 'literal') return;
    if (value[0] === 'get' || value[0] === 'has') {
      addKey(keys, typeof value[1] === 'string' ? value[1] : '*');
    } else if (filter && legacy.has(value[0]) && typeof value[1] === 'string') {
      addKey(keys, value[1]);
    }
    for (const child of value) scan(child, keys, filter);
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) scan(child, keys, filter);
  }
}
function addKey(keys, key) {
  if (key !== '$type' && key !== '$id') keys.add(key);
}
const usage = new Map();
for (const layer of style) {
  const name = layer['source-layer'];
  if (!name) continue;
  const row = usage.get(name) ?? { min: 24, max: 0, keys: new Set() };
  row.min = Math.min(row.min, layer.minzoom ?? 0);
  row.max = Math.max(row.max, layer.maxzoom ?? 24);
  scan(layer.filter, row.keys, true);
  scan(layer.layout, row.keys);
  scan(layer.paint, row.keys);
  usage.set(name, row);
}
const output = [...usage].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, row]) =>
  `${name}\t${row.min}\t${row.max}\t${row.keys.has('*') ? '*' : [...row.keys].sort().join(',')}\n`).join('');
const target = new URL('./style-usage.tsv', import.meta.url);
if (process.argv.includes('--check')) {
  let existing = '';
  try { existing = readFileSync(target, 'utf8'); } catch { /* Missing is a mismatch. */ }
  if (existing !== output) {
    console.error('style-usage.tsv ไม่ตรงกับ style ปัจจุบัน');
    process.exitCode = 1;
  } else console.log('style-usage.tsv ตรง');
} else {
  writeFileSync(target, output);
  console.log(output.trimEnd());
}
