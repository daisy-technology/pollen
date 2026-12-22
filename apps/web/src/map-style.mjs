import { layers, namedFlavor } from '@protomaps/basemaps';

const LANG = 'th';
const REGION_MIN_ZOOM = 7;

const flavor = namedFlavor('light');

const baseLayers = (source) => layers(source, flavor, { lang: LANG });

export function buildLayers({ region }) {
  const world = baseLayers('world').map((layer) => ({
    ...layer,
    id: `world_${layer.id}`,
    ...(layer.type === 'line' || layer.type === 'symbol' ? { maxzoom: REGION_MIN_ZOOM } : {}),
  }));
  if (!region) return world;

  return world.concat(
    baseLayers('region')
      .filter((layer) => layer.type !== 'background')
      .map((layer) => ({
        ...layer,
        id: `region_${layer.id}`,
        minzoom: Math.max(layer.minzoom ?? 0, REGION_MIN_ZOOM),
      })),
  );
}
