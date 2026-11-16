import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import * as maplibregl from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import { layers, namedFlavor } from '@protomaps/basemaps';

declare global {
  interface Window {
    __mapReady?: boolean;
    __map?: maplibregl.Map;
  }
}

window.__mapReady = false;

const protocol = new Protocol();
maplibregl.addProtocol('pmtiles', protocol.tile);

const pmtilesUrl = `${window.location.origin}/world.pmtiles`;

const flavor = namedFlavor('light');
const style: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    protomaps: {
      type: 'vector',
      url: `pmtiles://${pmtilesUrl}`,
      attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>',
    },
  },
  layers: layers('protomaps', flavor, { lang: 'en' }),
  glyphs: 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
  sprite: 'https://protomaps.github.io/basemaps-assets/sprites/v4/light',
};

const initialCenter: [number, number] = [0, 0];
const initialZoom = 1;

const map = new maplibregl.Map({
  container: 'map',
  style,
  center: initialCenter,
  zoom: initialZoom,
  minZoom: 0,
  maxZoom: 18,
  attributionControl: false,
});

window.__map = map;

map.once('idle', () => {
  window.__mapReady = true;
});

const overviewBtn = document.getElementById('overview-btn');
if (overviewBtn) {
  overviewBtn.addEventListener('click', () => {
    map.flyTo({
      center: initialCenter,
      zoom: initialZoom,
      essential: true,
    });
  });
}
