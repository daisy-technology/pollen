import { layers, namedFlavor } from '@protomaps/basemaps';

const LANG = 'th';
const DETAIL_MIN_ZOOM = 7;
const CITY_MIN_ZOOM = 11;

const LAND = '#f4f1ea';
const WATER = '#a9d3e6';
const MINOR_ROAD = '#ffffff';
const MAJOR_ROAD = '#fdeab0';
const HIGHWAY = '#f7cf5a';
const MINOR_CASING = '#ddd6c8';
const MAJOR_CASING = '#dcc78a';
const HIGHWAY_CASING = '#d9a92e';

const base = namedFlavor('light');

export const flavor = {
  ...base,
  background: LAND,
  earth: LAND,
  water: WATER,
  buildings: '#d9d3c7',
  park_a: '#dbe8d0',
  park_b: '#c5dfb8',
  wood_a: '#d3e5c8',
  wood_b: '#bbd8ae',
  scrub_a: '#e0ead3',
  scrub_b: '#cfe2bf',
  hospital: '#f3e3e0',
  school: '#ebe6da',
  industrial: '#e8e6e1',
  zoo: '#dfe3d2',
  other: MINOR_ROAD,
  minor_service: MINOR_ROAD,
  minor_a: MINOR_ROAD,
  minor_b: MINOR_ROAD,
  minor_service_casing: MINOR_CASING,
  minor_casing: MINOR_CASING,
  bridges_other: MINOR_ROAD,
  bridges_other_casing: MINOR_CASING,
  bridges_minor_casing: MINOR_CASING,
  link: MAJOR_ROAD,
  link_casing: MAJOR_CASING,
  bridges_link: MAJOR_ROAD,
  bridges_link_casing: MAJOR_CASING,
  major: MAJOR_ROAD,
  major_casing_early: MAJOR_CASING,
  major_casing_late: MAJOR_CASING,
  bridges_major: MAJOR_ROAD,
  bridges_major_casing: MAJOR_CASING,
  highway: HIGHWAY,
  highway_casing_early: HIGHWAY_CASING,
  highway_casing_late: HIGHWAY_CASING,
  bridges_highway: HIGHWAY,
  bridges_highway_casing: HIGHWAY_CASING,
  city_label: '#1f2a33',
  city_label_halo: LAND,
  subplace_label: '#5d6670',
  subplace_label_halo: LAND,
  state_label: '#5d6670',
  state_label_halo: LAND,
  country_label: '#4a535c',
  ocean_label: '#1f5674',
  address_label: '#6b635e',
  roads_label_minor: '#5f5a55',
  roads_label_major: '#4a4642',
  pois: {
    blue: '#0b6a94',
    green: '#1d7344',
    lapis: '#2b53bd',
    pink: '#b0307f',
    red: '#b3283f',
    slategray: '#5f5183',
    tangerine: '#a34f00',
    turquoise: '#00707b',
  },
};

const { pois } = flavor;

export const ADDED_POI_COLORS = {
  place_of_worship: pois.turquoise,
  hospital: pois.red,
  clinic: pois.red,
  pharmacy: pois.red,
  hotel: pois.lapis,
  mall: pois.blue,
  marketplace: pois.blue,
  bank: pois.slategray,
  fuel: pois.slategray,
  police: pois.slategray,
};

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
  if (!JSON.stringify(text ?? '').includes(`"name:${LANG}"`)) return layer;
  const rule = layer.layout['symbol-placement'] === 'line' ? thaiAlongLine : thaiFirst;
  // MapLibre only accepts a zoom step at the top level, so the label rule goes inside it.
  const field = text[0] === 'step' ? [...text.slice(0, -1), rule(text.at(-1))] : rule(text);
  return { ...layer, layout: { ...layer.layout, 'text-field': field } };
}

function withAddedPois(layer) {
  if (layer.id !== 'pois') return layer;
  const added = Object.keys(ADDED_POI_COLORS);
  return {
    ...layer,
    filter: ['any', layer.filter, [
      'all',
      ['in', ['get', 'kind'], ['literal', added]],
      ['>=', ['zoom'], ['get', 'min_zoom']],
    ]],
    layout: {
      ...layer.layout,
      'icon-image': ['match', ['get', 'kind'], 'station', 'train_station', 'townhall', 'building', ['get', 'kind']],
    },
    paint: {
      ...layer.paint,
      'text-color': [
        'match',
        ['get', 'kind'],
        ...Object.entries(ADDED_POI_COLORS).flat(),
        layer.paint['text-color'],
      ],
    },
  };
}

const baseLayers = (source) =>
  layers(source, flavor, { lang: LANG }).map(withThaiFirst).map(withAddedPois);

const namesAndLinesEndAt = (layer, maxzoom) =>
  layer.type === 'line' || layer.type === 'symbol' ? { maxzoom } : {};

const detailLayers = (source, minzoom) =>
  baseLayers(source)
    .filter((layer) => layer.type !== 'background')
    .map((layer) => ({
      ...layer,
      id: `${source}_${layer.id}`,
      minzoom: Math.max(layer.minzoom ?? 0, minzoom),
    }));

export function buildLayers({ thailand, region, regionInThailand }) {
  const world = baseLayers('world').map((layer) => ({
    ...layer,
    id: `world_${layer.id}`,
    ...namesAndLinesEndAt(layer, DETAIL_MIN_ZOOM),
  }));
  const country = detailLayers('thailand', DETAIL_MIN_ZOOM)
    .filter((layer) => (layer.minzoom ?? 0) < CITY_MIN_ZOOM || layer.type === 'fill')
    .map((layer) => ({ ...layer, ...namesAndLinesEndAt(layer, CITY_MIN_ZOOM) }));
  const city = detailLayers('region', thailand && regionInThailand ? CITY_MIN_ZOOM : DETAIL_MIN_ZOOM);

  return [...world, ...(thailand ? country : []), ...(region ? city : [])];
}
