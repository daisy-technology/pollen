import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol, PMTiles, EtagMismatch } from 'pmtiles';
import { TileCache, CachedSource } from 'pollen-cache';
import config from './map.config.json' with { type: 'json' };
import { buildLayers, planMaps, poiColors, type MapFile, type PlannedMap } from './map-style.mjs';
import { loadPoiIcons } from './poi-icons.mjs';

declare global {
  interface Window {
    __mapReady?: boolean;
    __map?: maplibregl.Map;
    __mapErrors?: string[];
    __tileCache?: TileCache;
    __clearCache?: () => Promise<void>;
    __maps?: (LoadedMap & PlannedMap)[];
  }
}

type Label = Record<string, string>;
interface MapConfig {
  id: string;
  label: Label;
  required?: boolean;
  view?: { center: number[]; zoom: number };
}
interface LoadedMap extends MapFile {
  label: Label;
  size?: number;
  view?: MapConfig['view'];
}

const { font, lang } = config;
const mapConfigs: MapConfig[] = config.maps;

window.__mapReady = false;
window.__mapErrors = [];

const isEmbed = new URLSearchParams(window.location.search).has('embed');
document.documentElement.classList.toggle('embed', isEmbed);

const protocol = new Protocol();
maplibregl.setWorkerUrl(maplibreWorkerUrl);
maplibregl.addProtocol('pmtiles', protocol.tile);

const tileCache = new TileCache({
  maxBytes: config.cacheMaxMB * 1024 * 1024,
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

const fontUrl = (file: string): string => appUrl(`assets/fonts/${font.family}/${file}`);

async function loadPageFont(): Promise<void> {
  const face = new FontFace(font.family, `url("${fontUrl(Object.values(font.faces)[0])}")`);
  document.fonts.add(face);
  document.documentElement.style.setProperty('--font', `"${font.family}"`);
  await face.load();
}

async function initMap() {
  const statusMsgEl = document.getElementById('status-message');
  const regionNoticeEl = document.getElementById('region-notice');

  const files = await Promise.all(
    mapConfigs.map(async (map) => {
      const file = `${map.id}.pmtiles`;
      const archive = new PMTiles(new CachedSource(appUrl(file), tileCache, { EtagMismatchClass: EtagMismatch }));
      protocol.add(archive);
      return { map, file, archive, status: await checkPMTilesAvailable(file, tileCache) };
    }),
  );
  const usable = files.filter(({ status }) => status.exists && status.valid);
  const missing = files.filter(({ status }) => !status.exists);
  const damaged = files.filter(({ status }) => status.exists && !status.valid);

  const sizeText = ({ exists, valid, size }: { exists: boolean; valid: boolean; size?: number }): string => {
    if (!exists) return 'ไม่มี';
    if (!valid) return 'เสียหาย';
    return typeof size === 'number' ? `${(size / (1024 * 1024)).toFixed(1)} MB` : 'มีในแคช';
  };

  async function getStorageInfoText(): Promise<string> {
    const stats = await tileCache.getStats();
    const sizes = files.map(({ map, status }) => `${map.label[lang]} ${sizeText(status)}`);
    const cacheSize = `แคช ${(stats.totalBytes / (1024 * 1024)).toFixed(1)} MB`;
    return `ข้อมูลแผนที่ในเครื่อง: ${[...sizes, cacheSize].join(' · ')}`;
  }

  function showLines(element: HTMLElement, lines: string[]) {
    element.replaceChildren(
      ...lines.map((line) => {
        const row = document.createElement('div');
        row.textContent = line;
        return row;
      }),
    );
    element.style.display = 'block';
  }

  async function updateStorageNotice() {
    if (!regionNoticeEl) return;
    showLines(regionNoticeEl, [
      ...missing.map(({ map }) => `ยังไม่มีข้อมูลละเอียด: ${map.label[lang]}`),
      ...damaged.map(({ file }) => `ไฟล์ข้อมูลละเอียด ${file} เสียหาย`),
      await getStorageInfoText(),
    ]);
    if (isEmbed && usable.length === files.length) regionNoticeEl.style.display = 'none';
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

  const blocked = files.find((entry) => entry.map.required && !usable.includes(entry));
  if (blocked) {
    const reason = blocked.status.exists
      ? `ไฟล์แผนที่ ${blocked.file} เสียหาย หรือรูปแบบไม่ถูกต้อง`
      : `ยังไม่มีไฟล์แผนที่ — รัน bash scripts/fetch-${blocked.map.id}.sh`;
    if (statusMsgEl) showLines(statusMsgEl, [reason, await getStorageInfoText()]);
    return;
  }

  await updateStorageNotice();

  const maps = planMaps(
    await Promise.all(
      usable.map(async ({ map, archive, status }): Promise<LoadedMap> => {
        const { minZoom, maxZoom, minLon, minLat, maxLon, maxLat } = await archive.getHeader();
        const { id, label, view } = map;
        return { id, label, view, size: status.size, minZoom, maxZoom, bounds: [minLon, minLat, maxLon, maxLat] };
      }),
    ),
  );
  window.__maps = maps;

  const style: maplibregl.StyleSpecification = {
    version: 8,
    sources: Object.fromEntries(
      maps.map(({ id }) => [
        id,
        {
          type: 'vector',
          url: `pmtiles://${appUrl(`${id}.pmtiles`)}`,
          attribution:
            '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>',
        },
      ]),
    ),
    layers: buildLayers(maps),
    glyphs: `${appUrl('assets/fonts/')}{fontstack}/{range}.pbf`,
    'font-faces': Object.fromEntries(
      Object.entries(font.faces).map(([name, file]) => [
        name,
        [{ url: fontUrl(file), 'unicode-range': font.unicodeRange }],
      ]),
    ),
    sprite: appUrl(`assets/sprites/v4/${config.flavor}`),
  };

  const cameraFor = ({ view, bounds }: LoadedMap): maplibregl.CameraOptions | maplibregl.LngLatBoundsLike =>
    view ? { center: view.center as [number, number], zoom: view.zoom } : bounds;
  const start = cameraFor(maps[0]);

  const isCompare = new URLSearchParams(window.location.search).has('compare');

  const poiIcons = await loadPoiIcons(config.pois, poiColors);

  const map = new maplibregl.Map({
    container: 'map',
    style,
    ...('center' in start ? start : { bounds: start as maplibregl.LngLatBoundsLike }),
    minZoom: 0,
    maxZoom: config.maxZoom,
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
    const isRequired = mapConfigs.some(({ id, required }) => required && id === sourceId);
    if (isRequired || (!sourceId && !window.__mapReady)) {
      if (statusMsgEl) {
        statusMsgEl.textContent = 'เกิดข้อผิดพลาดในการโหลดข้อมูลแผนที่โลก';
        statusMsgEl.style.display = 'block';
      }
    } else if (sourceId) {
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

  const controlsEl = document.querySelector('.map-controls');
  const buttons = maps.map((entry) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'map-btn';
    button.dataset.map = entry.id;
    button.textContent = entry.label[lang];
    button.addEventListener('click', () => {
      const camera = cameraFor(entry);
      if ('center' in camera) map.flyTo({ ...camera, essential: true });
      else map.fitBounds(camera as maplibregl.LngLatBoundsLike, { essential: true });
    });
    return button;
  });
  controlsEl?.prepend(...buttons);
}

loadPageFont().catch((e) => console.warn('Font error:', e));
initMap();
