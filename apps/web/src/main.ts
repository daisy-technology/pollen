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

async function checkPMTilesAvailable(url: string): Promise<{ exists: boolean; valid: boolean }> {
  try {
    const res = await fetch(url, {
      headers: { Range: 'bytes=0-126' },
    });
    if (res.status === 404 || (res.status !== 200 && res.status !== 206)) {
      return { exists: false, valid: false };
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 127) {
      return { exists: true, valid: false };
    }
    const magic = new TextDecoder().decode(new Uint8Array(buf, 0, 7));
    if (magic !== 'PMTiles') {
      return { exists: true, valid: false };
    }
    return { exists: true, valid: true };
  } catch {
    return { exists: false, valid: false };
  }
}

async function initMap() {
  const statusMsgEl = document.getElementById('status-message');
  const regionNoticeEl = document.getElementById('region-notice');

  const worldStatus = await checkPMTilesAvailable('/world.pmtiles');
  if (!worldStatus.exists) {
    if (statusMsgEl) {
      statusMsgEl.textContent = 'ยังไม่มีไฟล์แผนที่ — รัน bash scripts/fetch-world.sh';
      statusMsgEl.style.display = 'block';
    }
    return;
  }
  if (!worldStatus.valid) {
    if (statusMsgEl) {
      statusMsgEl.textContent = 'ไฟล์แผนที่ world.pmtiles เสียหาย หรือรูปแบบไม่ถูกต้อง';
      statusMsgEl.style.display = 'block';
    }
    return;
  }

  const regionStatus = await checkPMTilesAvailable('/region.pmtiles');
  let regionAvailable = false;
  if (!regionStatus.exists) {
    if (regionNoticeEl) {
      regionNoticeEl.textContent = 'ยังไม่มีข้อมูลละเอียด';
      regionNoticeEl.style.display = 'block';
    }
  } else if (!regionStatus.valid) {
    if (regionNoticeEl) {
      regionNoticeEl.textContent = 'ไฟล์ข้อมูลละเอียด region.pmtiles เสียหาย';
      regionNoticeEl.style.display = 'block';
    }
  } else {
    regionAvailable = true;
  }

  const flavor = namedFlavor('light');

  const worldRawLayers = layers('world', flavor, { lang: 'th' });
  const worldStyleLayers = worldRawLayers.map((l) => {
    const layer = { ...l, id: `world_${l.id}` };
    if (layer.type === 'line' || layer.type === 'symbol') {
      layer.maxzoom = 7;
    }
    return layer;
  });

  const sources: maplibregl.StyleSpecification['sources'] = {
    world: {
      type: 'vector',
      url: `pmtiles://${window.location.origin}/world.pmtiles`,
      attribution:
        '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>',
    },
  };

  let allLayers = [...worldStyleLayers];

  if (regionAvailable) {
    sources.region = {
      type: 'vector',
      url: `pmtiles://${window.location.origin}/region.pmtiles`,
    };

    const regionRawLayers = layers('region', flavor, { lang: 'th' });
    const regionStyleLayers = regionRawLayers
      .filter((l) => l.type !== 'background')
      .map((l) => ({
        ...l,
        id: `region_${l.id}`,
        minzoom: 7,
      }));

    allLayers = allLayers.concat(regionStyleLayers);
  }

  const style: maplibregl.StyleSpecification = {
    version: 8,
    sources,
    layers: allLayers,
    glyphs: `${window.location.origin}/assets/fonts/{fontstack}/{range}.pbf`,
    sprite: `${window.location.origin}/assets/sprites/v4/light`,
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

  map.on('error', (e) => {
    console.error('Map error:', e);
    const sourceId = (e as any).sourceId;
    if (sourceId === 'world' || (!sourceId && !window.__mapReady)) {
      if (statusMsgEl) {
        statusMsgEl.textContent = 'เกิดข้อผิดพลาดในการโหลดข้อมูลแผนที่โลก';
        statusMsgEl.style.display = 'block';
      }
    } else if (sourceId === 'region') {
      if (regionNoticeEl) {
        regionNoticeEl.textContent = 'เกิดข้อผิดพลาดในการโหลดข้อมูลละเอียด';
        regionNoticeEl.style.display = 'block';
      }
    }
  });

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

  const bangkokBtn = document.getElementById('bangkok-btn');
  if (bangkokBtn) {
    bangkokBtn.addEventListener('click', () => {
      map.flyTo({
        center: [100.5018, 13.7563],
        zoom: 12,
        essential: true,
      });
    });
  }
}

initMap();
