import { layers, namedFlavor } from '@protomaps/basemaps';
import config from './map.config.json' with { type: 'json' };

const { lang, icons, pois } = config;

export const flavor = { ...namedFlavor(config.flavor), ...config.colors };

export const poiColors = Object.fromEntries(
  Object.entries(pois).map(([kind, { color }]) => [kind, flavor.pois[color]]),
);

const contains = ([w, s, e, n], [west, south, east, north]) => w <= west && s <= south && e >= east && n >= north;
const overlaps = ([w, s, e, n], [west, south, east, north]) => w < east && e > west && s < north && n > south;

export function planMaps(maps) {
  const coarseFirst = [...maps].sort((a, b) => a.maxZoom - b.maxZoom);
  const started = coarseFirst.map((map) => {
    const coarser = coarseFirst.filter((other) => other.maxZoom < map.maxZoom && contains(other.bounds, map.bounds));
    return { ...map, start: Math.max(map.minZoom, ...coarser.map((other) => other.maxZoom + 1)) };
  });
  return started.map((map) => {
    const finer = started.filter((other) => other.maxZoom > map.maxZoom && overlaps(other.bounds, map.bounds));
    return finer.length > 0 ? { ...map, end: Math.min(...finer.map((other) => other.start)) } : map;
  });
}

const ENGLISH = ['coalesce', ['get', 'name:en'], ['get', 'name2'], ''];
const isThai = ['==', ['get', 'script'], 'Thai'];
const thaiOnly = ['format', ['get', 'name'], {}];

// The tiles omit name:th when it equals name, so the stock style falls back to English first.
const thaiFirst = (stock) => [
  'case',
  isThai,
  [
    'case',
    ['any', ['==', ENGLISH, ''], ['==', ENGLISH, ['get', 'name']]],
    thaiOnly,
    ['format', ['get', 'name'], {}, '\n', {}, ENGLISH, { 'font-scale': 0.8 }],
  ],
  stock,
];

// A second line on a curved road pushes Thai letters apart, so names along a line stay on one line.
const thaiAlongLine = (stock) => ['case', isThai, thaiOnly, stock];

function withThaiFirst(layer) {
  const text = layer.layout?.['text-field'];
  if (!JSON.stringify(text ?? '').includes(`"name:${lang}"`)) return layer;
  const rule = layer.layout['symbol-placement'] === 'line' ? thaiAlongLine : thaiFirst;
  // MapLibre only accepts a zoom step at the top level, so the label rule goes inside it.
  const field = text[0] === 'step' ? [...text.slice(0, -1), rule(text.at(-1))] : rule(text);
  return { ...layer, layout: { ...layer.layout, 'text-field': field } };
}

function withAddedPois(layer) {
  if (layer.id !== 'pois') return layer;
  const kind = ['get', 'kind'];
  return {
    ...layer,
    filter: ['any', layer.filter, [
      'all',
      ['in', kind, ['literal', Object.keys(pois)]],
      ['>=', ['zoom'], ['get', 'min_zoom']],
    ]],
    layout: { ...layer.layout, 'icon-image': ['match', kind, ...Object.entries(icons).flat(), kind] },
    paint: {
      ...layer.paint,
      'text-color': ['match', kind, ...Object.entries(poiColors).flat(), layer.paint['text-color']],
    },
  };
}

function mapLayers({ id, start, end }, isBase) {
  return layers(id, flavor, { lang })
    .filter((layer) => isBase || layer.type !== 'background')
    .map(withThaiFirst)
    .map(withAddedPois)
    .map((layer) => ({
      ...layer,
      id: `${id}_${layer.id}`,
      minzoom: Math.max(layer.minzoom ?? 0, start),
      ...(end !== undefined && ['line', 'symbol'].includes(layer.type) ? { maxzoom: Math.min(layer.maxzoom ?? end, end) } : {}),
    }))
    .filter((layer) => layer.minzoom < (layer.maxzoom ?? Infinity));
}

export const buildLayers = (plannedMaps) => plannedMaps.flatMap((map, index) => mapLayers(map, index === 0));
