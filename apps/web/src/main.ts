import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import * as maplibregl from 'maplibre-gl';
import { Protocol, PMTiles } from 'pmtiles';
import { layers, namedFlavor } from '@protomaps/basemaps';
import { TileCache, CachedSource } from 'pollen-cache';

declare global {
  interface Window {
    __mapReady?: boolean;
    __map?: maplibregl.Map;
    __mapErrors?: string[];
    __tileCache?: TileCache;
    __clearCache?: () => Promise<void>;
  }
}

window.__mapReady = false;
window.__mapErrors = [];

const protocol = new Protocol();
maplibregl.addProtocol('pmtiles', protocol.tile);

// ระบบแคชข้อมูลไทล์และช่วงไบต์ พร้อมเพดาน 100 MB
const tileCache = new TileCache({
  maxBytes: 100 * 1024 * 1024,
});
window.__tileCache = tileCache;

async function checkPMTilesAvailable(url: string, cache?: TileCache): Promise<{ exists: boolean; valid: boolean; size?: number }> {
  const fullUrl = url.startsWith('http') ? url : `${window.location.origin}${url}`;
  try {
    const res = await fetch(fullUrl, {
      headers: { Range: 'bytes=0-126' },
    });
    if (res.status === 200 || res.status === 206) {
      let size: number | undefined;
      const contentRange = res.headers.get('content-range');
      if (contentRange) {
        const match = contentRange.match(/\/(\d+)$/);
        if (match) {
          size = parseInt(match[1], 10);
        }
      } else {
        const cl = res.headers.get('content-length');
        if (cl) {
          size = parseInt(cl, 10);
        }
      }
      const buf = await res.arrayBuffer();
      if (buf.byteLength >= 127) {
        const magic = new TextDecoder().decode(new Uint8Array(buf, 0, 7));
        if (magic === 'PMTiles') {
          if (cache) {
            cache.put(fullUrl, 0, 127, buf, {
              etag: res.headers.get('ETag') || undefined,
            }).catch(() => {});
          }
          return { exists: true, valid: true, size };
        }
        return { exists: true, valid: false, size };
      }
      return { exists: true, valid: false, size };
    }
  } catch {
    // เครือข่ายล้มเหลว (เช่น โหมดออฟไลน์) -> ตรวจสอบว่ามีข้อมูลในแคชหรือไม่
    if (cache) {
      const cached = await cache.get(fullUrl, 0, 127);
      if (cached && cached.data.byteLength >= 127) {
        const magic = new TextDecoder().decode(new Uint8Array(cached.data, 0, 7));
        if (magic === 'PMTiles') {
          return { exists: true, valid: true };
        }
        return { exists: true, valid: false };
      }
    }
    return { exists: false, valid: false };
  }

  if (cache) {
    const cached = await cache.get(fullUrl, 0, 127);
    if (cached && cached.data.byteLength >= 127) {
      const magic = new TextDecoder().decode(new Uint8Array(cached.data, 0, 7));
      if (magic === 'PMTiles') {
        return { exists: true, valid: true };
      }
    }
  }

  return { exists: false, valid: false };
}

async function initMap() {
  const statusMsgEl = document.getElementById('status-message');
  const regionNoticeEl = document.getElementById('region-notice');

  let regionAvailable = false;
  let regionStatus: { exists: boolean; valid: boolean; size?: number } = { exists: false, valid: false };
  let worldStatus: { exists: boolean; valid: boolean; size?: number } = { exists: false, valid: false };

  // ลงทะเบียน CachedSource ให้กับ protocol ตั้งแต่เริ่มต้น เพื่อให้พร้อมตอบสนองแม้จะออฟไลน์
  const worldUrl = `${window.location.origin}/world.pmtiles`;
  const worldSource = new CachedSource(worldUrl, tileCache);
  const worldPMTiles = new PMTiles(worldSource);
  protocol.add(worldPMTiles);

  const regionUrl = `${window.location.origin}/region.pmtiles`;
  const regionSource = new CachedSource(regionUrl, tileCache);
  const regionPMTiles = new PMTiles(regionSource);
  protocol.add(regionPMTiles);

  worldStatus = await checkPMTilesAvailable('/world.pmtiles', tileCache);
  regionStatus = await checkPMTilesAvailable('/region.pmtiles', tileCache);

  const worldSizeText = worldStatus.exists && typeof worldStatus.size === 'number'
    ? `${(worldStatus.size / (1024 * 1024)).toFixed(1)} MB`
    : (worldStatus.exists ? 'มีในแคช' : 'ไม่มี');
  const regionSizeText = regionStatus.exists && typeof regionStatus.size === 'number'
    ? `${(regionStatus.size / (1024 * 1024)).toFixed(1)} MB`
    : (regionStatus.exists ? 'มีในแคช' : 'ไม่มี');

  async function getStorageInfoText(): Promise<string> {
    const stats = await tileCache.getStats();
    const cacheMb = (stats.totalBytes / (1024 * 1024)).toFixed(1);
    return `ข้อมูลแผนที่ในเครื่อง: ภาพรวมโลก ${worldSizeText} · กรุงเทพฯ ${regionSizeText} · แคช ${cacheMb} MB`;
  }

  async function updateStorageNotice() {
    const infoText = await getStorageInfoText();
    if (regionNoticeEl) {
      if (regionAvailable) {
        regionNoticeEl.textContent = infoText;
      } else if (!regionStatus.exists) {
        regionNoticeEl.innerHTML = `<div>ยังไม่มีข้อมูลละเอียด</div><div style="margin-top: 4px;">${infoText}</div>`;
      } else if (!regionStatus.valid) {
        regionNoticeEl.innerHTML = `<div>ไฟล์ข้อมูลละเอียด region.pmtiles เสียหาย</div><div style="margin-top: 4px;">${infoText}</div>`;
      } else {
        regionNoticeEl.textContent = infoText;
      }
      regionNoticeEl.style.display = 'block';
    }
  }

  window.__clearCache = async () => {
    await tileCache.clear();
    await updateStorageNotice();
  };

  const clearCacheBtn = document.getElementById('clear-cache-btn');
  if (clearCacheBtn) {
    clearCacheBtn.addEventListener('click', async () => {
      await window.__clearCache?.();
      clearCacheBtn.textContent = 'ล้างแล้ว';
      setTimeout(() => {
        clearCacheBtn.textContent = 'ล้างแคช';
      }, 1500);
    });
  }

  const initialStorageInfo = await getStorageInfoText();

  if (!worldStatus.exists) {
    if (statusMsgEl) {
      statusMsgEl.innerHTML = `<div>ยังไม่มีไฟล์แผนที่ — รัน bash scripts/fetch-world.sh</div><div style="margin-top: 6px; font-size: 13px; font-weight: normal;">${initialStorageInfo}</div>`;
      statusMsgEl.style.display = 'block';
    }
    return;
  }
  if (!worldStatus.valid) {
    if (statusMsgEl) {
      statusMsgEl.innerHTML = `<div>ไฟล์แผนที่ world.pmtiles เสียหาย หรือรูปแบบไม่ถูกต้อง</div><div style="margin-top: 6px; font-size: 13px; font-weight: normal;">${initialStorageInfo}</div>`;
      statusMsgEl.style.display = 'block';
    }
    return;
  }

  if (regionStatus.exists && regionStatus.valid) {
    regionAvailable = true;
  }

  await updateStorageNotice();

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
        minzoom: Math.max(l.minzoom ?? 0, 7),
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

  const isCompare = new URLSearchParams(window.location.search).has('compare');

  const map = new maplibregl.Map({
    container: 'map',
    style,
    center: initialCenter,
    zoom: initialZoom,
    minZoom: 0,
    maxZoom: 18,
    attributionControl: false,
    ...(isCompare ? { fadeDuration: 0 } : {}),
  });

  window.__map = map;

  map.on('error', (e) => {
    console.error('Map error:', e);
    const errObj = (e as any).error || e;
    const msg = errObj?.message || (e as any)?.message || String(e);
    if (!window.__mapErrors) {
      window.__mapErrors = [];
    }
    window.__mapErrors.push(msg);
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

  map.on('idle', () => {
    window.__mapReady = true;
    updateStorageNotice().catch(() => {});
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
