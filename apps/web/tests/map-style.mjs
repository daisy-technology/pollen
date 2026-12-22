import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expression, latest } from '@maplibre/maplibre-gl-style-spec';
import { layers, namedFlavor } from '@protomaps/basemaps';
import { ADDED_POI_COLORS, buildLayers, flavor } from '../src/map-style.mjs';
import { ICON_KINDS } from '../src/poi-icons.mjs';

const MIN_CONTRAST = 4.5;
const style = buildLayers({ thailand: true, region: true, regionInThailand: true });
const layer = (id) => style.find((l) => l.id === id);
const stockLayer = (id) => layers('region', namedFlavor('light'), { lang: 'th' }).find((l) => l.id === id);

function evaluate(value, spec, properties, zoom = 13) {
  const parsed = expression.createExpression(value, spec);
  assert.equal(parsed.result, 'success', JSON.stringify(parsed.value));
  return parsed.value.evaluate({ zoom }, { type: 1, properties });
}
const label = (from, properties, zoom) =>
  evaluate(from.layout['text-field'], latest.layout_symbol['text-field'], properties, zoom).toString().trim();

const locality = layer('region_places_locality');
const bangkok = { name: 'กรุงเทพมหานคร', 'name:en': 'Bangkok', script: 'Thai' };
assert.equal(label(locality, bangkok), 'กรุงเทพมหานคร\nBangkok');
assert.equal(label(layer('world_places_region'), bangkok, 6), 'กรุงเทพมหานคร\nBangkok');
assert.equal(label(layer('world_places_country'), bangkok, 5), 'กรุงเทพมหานคร\nBangkok');
assert.equal(label(layer('region_roads_labels_major'), bangkok), 'กรุงเทพมหานคร');
assert.equal(label(locality, { name: 'บ้าน', script: 'Thai' }), 'บ้าน');
assert.equal(label(locality, { name: 'บ้าน', 'name:en': 'บ้าน', script: 'Thai' }), 'บ้าน');
assert.equal(label(locality, { name: 'สยาม', name2: 'Siam', script: 'Thai' }), 'สยาม\nSiam');
for (const other of [
  { name: 'Paris' },
  { name: 'បាត់ដំបង', 'name:en': 'Battambang', script: 'Khmer' },
  { name: '東京', 'name:en': 'Tokyo', 'name:th': 'โตเกียว', script: 'Han' },
]) {
  assert.equal(label(locality, other), label(stockLayer('places_locality'), other));
}

const drawsNamesOrLines = (layers, source, zoom) =>
  layers.some((l) => l.source === source && l.type !== 'fill' && (l.minzoom ?? 0) <= zoom && zoom < (l.maxzoom ?? 24));
const sourcesAt = (layers, zoom) => ['world', 'thailand', 'region'].filter((s) => drawsNamesOrLines(layers, s, zoom));
assert.deepEqual([5, 8, 12].map((zoom) => sourcesAt(style, zoom)), [['world'], ['thailand'], ['region']]);
const withoutThailand = buildLayers({ thailand: false, region: true, regionInThailand: false });
assert.deepEqual([5, 8, 12].map((zoom) => sourcesAt(withoutThailand, zoom)), [['world'], ['region'], ['region']]);
const cityElsewhere = buildLayers({ thailand: true, region: true, regionInThailand: false });
assert.ok(drawsNamesOrLines(cityElsewhere, 'region', 8));

const roadColors = ['region_roads_highway', 'region_roads_major', 'region_roads_minor_service'].map(
  (id) => layer(id).paint['line-color'],
);
assert.equal(new Set(roadColors).size, 3);

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
const textColors = Object.entries(flavor).filter(([key]) => /_label(_minor|_major)?$/.test(key));
assert.equal(textColors.length, 8);
for (const [key, color] of [...textColors, ...Object.entries(flavor.pois)]) {
  const background = key === 'ocean_label' ? flavor.water : flavor.earth;
  const ratio = contrast(color, background);
  assert.ok(ratio >= MIN_CONTRAST, `${key} ${color}: ${ratio.toFixed(2)}`);
}

const sprite = JSON.parse(readFileSync(new URL('../../../data/assets/sprites/v4/light.json', import.meta.url), 'utf8'));
const pois = layer('region_pois');
const stockKinds = stockLayer('pois').filter[1][2][1];
assert.deepEqual([...ICON_KINDS].sort(), Object.keys(ADDED_POI_COLORS).sort());
const landColor = evaluate(flavor.earth, latest.paint_symbol['text-color'], {}).toString();
for (const kind of [...stockKinds, ...ICON_KINDS]) {
  const icon = evaluate(pois.layout['icon-image'], latest.layout_symbol['icon-image'], { kind }).toString();
  assert.ok(sprite[icon] || ICON_KINDS.includes(icon), `no icon: ${kind}`);
  const color = evaluate(pois.paint['text-color'], latest.paint_symbol['text-color'], { kind }).toString();
  assert.notEqual(color, landColor, `no color: ${kind}`);
}

console.log('map-style: ผ่านทั้งหมด');
