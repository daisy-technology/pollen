import type { Flavor } from '@protomaps/basemaps';
import type { LayerSpecification } from 'maplibre-gl';

export const flavor: Flavor;
export const ADDED_POI_COLORS: Record<string, string>;
export function buildLayers(options: {
  thailand: boolean;
  region: boolean;
  regionInThailand: boolean;
}): LayerSpecification[];
