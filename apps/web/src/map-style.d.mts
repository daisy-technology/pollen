import type { Flavor } from '@protomaps/basemaps';
import type { LayerSpecification } from 'maplibre-gl';

export interface MapFile {
  id: string;
  minZoom: number;
  maxZoom: number;
  bounds: [west: number, south: number, east: number, north: number];
}
export interface PlannedMap {
  start: number;
  end?: number;
}

export const flavor: Flavor;
export const poiColors: Record<string, string>;
export function planMaps<T extends MapFile>(maps: T[]): (T & PlannedMap)[];
export function buildLayers(plannedMaps: (MapFile & PlannedMap)[]): LayerSpecification[];
