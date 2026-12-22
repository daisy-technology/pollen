import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol, PMTiles, EtagMismatch, type Header } from 'pmtiles';
import { TileCache, CachedSource } from 'pollen-cache';
import { ADDED_POI_COLORS, buildLayers } from './map-style.mjs';
import { loadPoiIcons } from './poi-icons.mjs';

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

const isEmbed = new URLSearchParams(window.location.search).has('embed');
document.documentElement.classList.toggle('embed', isEmbed);

const protocol = new Protocol();
maplibregl.setWorkerUrl(maplibreWorkerUrl);
maplibregl.addProtocol('pmtiles', protocol.tile);

// ระบบแคชข้อมูลไทล์และช่วงไบต์ พร้อมเพดาน 100 MB
const tileCache = new TileCache({
  maxBytes: 100 * 1024 * 1024,
});
window.__tileCache = tileCache;

const appUrl = (relativePath: string): string => new URL(relativePath, document.baseURI).href;

async function checkPMTilesAvailable(url: string, cache?: TileCache): Promise<{ exists: boolean; valid: boolean; size?: number }> {
  const fullUrl = url.startsWith('http') ? url : appUrl(url);

  const isValidPMTiles = (buf: ArrayBuffer): boolean => {
    if (buf.byteLength < 127) return false;
    const magic = new TextDecoder().decode(new Uint8Array(buf, 0, 7));
    return magic === 'PMTiles';
  };

  const checkFromCache = async (): Promise<{ exists: boolean; valid: boolean }> => {
    if (!cache) return { exists: false, valid: false };
    // 1. ตรวจสอบจาก PMTiles initial header (0-16384)
    const cached16k = await cache.get(fullUrl, 0, 16384);
    if (cached16k && isValidPMTiles(cached16k.data)) {
      return { exists: true, valid: true };
    }
    // 2. ตรวจสอบจาก probe header (0-127)
    const cached127 = await cache.get(fullUrl, 0, 127);
    if (cached127 && isValidPMTiles(cached127.data)) {
      return { exists: true, valid: true };
    }
    // 3. ตรวจสอบช่วงไบต์ใด ๆ ที่เริ่มต้นที่ offset 0 ในแคช
    try {
      const storage = await cache._getStorage();
      const allMeta = await storage.getAllMetadata();
      const prefix = `${fullUrl}#offset=0&`;
      const zeroEntry = allMeta.find((m: any) => m.key && m.key.startsWith(prefix) && (m.size || 0) >= 127);
      if (zeroEntry) {
        const item = await storage.get(zeroEntry.key);
        if (item && isValidPMTiles(item.data)) {
          return { exists: true, valid: true };
        }
      }
    } catch {}
    return { exists: false, valid: false };
  };

  try {
    // ขอช่วงไบต์ 0-16383 (16KB) เพื่อให้ครอบคลุม PMTiles header ทั้งหมดและนำไปใช้ซ้ำกับ getHeader()
    const res = await fetch(fullUrl, {
      headers: { Range: 'bytes=0-16383' },
    });
    if (res.status === 404) {
      return { exists: false, valid: false };
    }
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
      if (res.status === 200 && size !== undefined && size > 16384) {
        try { await res.body?.cancel(); } catch {}
        return { exists: true, valid: false, size };
      }
      const buf = await res.arrayBuffer();
      if (isValidPMTiles(buf)) {
        if (cache) {
          const etagHeader = res.headers.get('ETag');
          const etag = etagHeader && !etagHeader.startsWith('W/') ? etagHeader : undefined;
          const headerSlice = buf.byteLength <= 16384 ? buf : buf.slice(0, 16384);
          await cache.put(fullUrl, 0, headerSlice.byteLength, headerSlice, { etag }).catch(() => {});
        }
        return { exists: true, valid: true, size };
      }
      return { exists: true, valid: false, size };
    }
  } catch {
    // เครือข่ายล้มเหลว (เช่น โหมดออฟไลน์) -> ตรวจสอบว่ามีข้อมูลในแคชหรือไม่
    return await checkFromCache();
  }

  return await checkFromCache();
}

const contains = (outer: Header, inner: Header): boolean =>
  outer.minLon <= inner.minLon && outer.minLat <= inner.minLat && outer.maxLon >= inner.maxLon && outer.maxLat >= inner.maxLat;

async function initMap() {
  const statusMsgEl = document.getElementById('status-message');
  const regionNoticeEl = document.getElementById('region-notice');

  let regionAvailable = false;
  let regionStatus: { exists: boolean; valid: boolean; size?: number } = { exists: false, valid: false };
  let worldStatus: { exists: boolean; valid: boolean; size?: number } = { exists: false, valid: false };

  // ลงทะเบียน CachedSource ให้กับ protocol ตั้งแต่เริ่มต้น เพื่อให้พร้อมตอบสนองแม้จะออฟไลน์
  const worldUrl = appUrl('world.pmtiles');
  const worldSource = new CachedSource(worldUrl, tileCache, { EtagMismatchClass: EtagMismatch });
  const worldPMTiles = new PMTiles(worldSource);
  protocol.add(worldPMTiles);

  const regionUrl = appUrl('region.pmtiles');
  const regionSource = new CachedSource(regionUrl, tileCache, { EtagMismatchClass: EtagMismatch });
  const regionPMTiles = new PMTiles(regionSource);
  protocol.add(regionPMTiles);

  const thailandPMTiles = new PMTiles(
    new CachedSource(appUrl('thailand.pmtiles'), tileCache, { EtagMismatchClass: EtagMismatch }),
  );
  protocol.add(thailandPMTiles);

  const [worldChecked, thailandStatus, regionChecked] = await Promise.all(
    ['world.pmtiles', 'thailand.pmtiles', 'region.pmtiles'].map((file) => checkPMTilesAvailable(file, tileCache)),
  );
  worldStatus = worldChecked;
  regionStatus = regionChecked;
  const thailandAvailable = thailandStatus.exists && thailandStatus.valid;

  const sizeText = ({ exists, valid, size }: { exists: boolean; valid: boolean; size?: number }): string => {
    if (!exists) return 'ไม่มี';
    if (!valid) return 'เสียหาย';
    return typeof size === 'number' ? `${(size / (1024 * 1024)).toFixed(1)} MB` : 'มีในแคช';
  };

  async function getStorageInfoText(): Promise<string> {
    const stats = await tileCache.getStats();
    const cacheMb = (stats.totalBytes / (1024 * 1024)).toFixed(1);
    return `ข้อมูลแผนที่ในเครื่อง: ภาพรวมโลก ${sizeText(worldStatus)} · ประเทศไทย ${sizeText(thailandStatus)} · กรุงเทพฯ ${sizeText(regionStatus)} · แคช ${cacheMb} MB`;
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
      regionNoticeEl.style.display = isEmbed && regionAvailable ? 'none' : 'block';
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

  const sources: maplibregl.StyleSpecification['sources'] = {
    world: {
      type: 'vector',
      url: `pmtiles://${appUrl('world.pmtiles')}`,
      attribution:
        '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>',
    },
  };

  if (thailandAvailable) {
    sources.thailand = {
      type: 'vector',
      url: `pmtiles://${appUrl('thailand.pmtiles')}`,
    };
  }

  if (regionAvailable) {
    sources.region = {
      type: 'vector',
      url: `pmtiles://${appUrl('region.pmtiles')}`,
    };
  }

  const regionInThailand =
    thailandAvailable && regionAvailable && contains(await thailandPMTiles.getHeader(), await regionPMTiles.getHeader());

  const style: maplibregl.StyleSpecification = {
    version: 8,
    sources,
    layers: buildLayers({ thailand: thailandAvailable, region: regionAvailable, regionInThailand }),
    glyphs: `${appUrl('assets/fonts/')}{fontstack}/{range}.pbf`,
    sprite: appUrl('assets/sprites/v4/light'),
  };

  const initialCenter: [number, number] = [0, 0];
  const initialZoom = 1;

  const isCompare = new URLSearchParams(window.location.search).has('compare');

  const poiIcons = await loadPoiIcons(ADDED_POI_COLORS);

  const map = new maplibregl.Map({
    container: 'map',
    style,
    center: initialCenter,
    zoom: initialZoom,
    minZoom: 0,
    maxZoom: 18,
    attributionControl: false,
    ...(isCompare ? { fadeDuration: 0 } : {}),
    cooperativeGestures: isEmbed,
  });

  window.__map = map;

  map.once('style.load', () => {
    for (const { id, image, options } of poiIcons) map.addImage(id, image, options);
  });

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
    } else if (sourceId === 'region' || sourceId === 'thailand') {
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
