import { createServer } from 'vite';
import * as playwright from 'playwright-core';
import { launchBrowser } from '../../../tools/browser/index.mjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from '../src/map.config.json' with { type: 'json' };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webRoot, '../..');
const missingFiles = config.maps.map(({ id }) => `data/${id}.pmtiles`).filter((file) => !fs.existsSync(path.resolve(repoRoot, file)));
if (missingFiles.length > 0) {
  console.error(`ยังไม่มี ${missingFiles.join(', ')} — ดูคำสั่งดาวน์โหลดใน data/README.md`);
  process.exit(2);
}

let server;
let browser;
let exitCode = 0;

try {
  server = await createServer({
    configFile: path.resolve(webRoot, 'vite.config.ts'),
    root: webRoot,
    server: {
      port: 0,
    },
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  if (!port) {
    throw new Error('ไม่สามารถดึงพอร์ตของ Vite server ได้');
  }

  const baseUrl = `http://localhost:${port}`;
  console.log(`เปิด Vite server ที่ ${baseUrl}`);

  const launched = await launchBrowser(playwright, { headless: true });
  browser = launched.browser;
  console.log(`browser: ${launched.label} ${browser.version()}`);

  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });

  // บล็อกทุก request ที่ไม่ได้มาจาก localhost หรือ 127.0.0.1
  await page.route('**/*', (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.hostname !== 'localhost' && requestUrl.hostname !== '127.0.0.1') {
      console.warn(`บล็อก request ภายนอก: ${requestUrl.href}`);
      route.abort('blockedbyclient');
    } else {
      route.continue();
    }
  });

  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      pageErrors.push(`Console error: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(`Page error: ${err.message}`);
  });

  let has206 = false;
  const fontRequests = new Set();
  page.on('response', (response) => {
    if (response.ok() && response.url().includes(`/fonts/${config.font.family}/`)) {
      fontRequests.add(decodeURIComponent(response.url().split('/').pop()));
    }
    if (
      (response.url().includes('/world.pmtiles') || response.url().includes('/region.pmtiles')) &&
      response.status() === 206
    ) {
      has206 = true;
    }
  });

  // ตรวจสอบความปลอดภัย path traversal (ข้อ 1)
  const traversalUrl = `${baseUrl}/assets/..%2f..%2fapps%2fweb%2fpackage.json`;
  const traversalRes = await fetch(traversalUrl);
  const traversalBody = await traversalRes.text();
  if (traversalRes.status < 400 || traversalBody.includes('dependencies')) {
    throw new Error(`ข้อ 1 ผิดพลาด: path traversal ไม่ถูกบล็อก (status: ${traversalRes.status}, body: ${traversalBody.slice(0, 100)})`);
  }
  console.log(`ตรวจสอบความปลอดภัย path traversal: ผ่าน (ได้สถานะ ${traversalRes.status})`);

  await page.goto(baseUrl, { waitUntil: 'load' });

  try {
    await page.waitForFunction(() => window.__mapReady === true, null, { timeout: 60000 });
  } catch {
    throw new Error('ข้อ 1 ผิดพลาด: window.__mapReady ไม่เป็น true ภายใน 60 วินาที');
  }

  const storageInfoText = await page.evaluate(() => {
    const el = document.getElementById('region-notice') || document.getElementById('status-message');
    return el ? el.textContent : '';
  });
  const mbRegex = /ข้อมูลแผนที่ในเครื่อง:.*?\d+(\.\d+)?\s*MB/;
  if (!mbRegex.test(storageInfoText || '')) {
    throw new Error(`ข้อ 6 ผิดพลาด: ไม่พบบรรทัดข้อมูลแผนที่ในเครื่องที่มีตัวเลขตามด้วย MB (พบ: "${storageInfoText}")`);
  }
  console.log(`ตรวจสอบบรรทัดบอกพื้นที่: ผ่าน ("${storageInfoText.trim()}")`);

  if (!has206) {
    throw new Error('ข้อ 2 ผิดพลาด: ไม่มี request ไปที่ pmtiles ที่ได้สถานะ 206');
  }

  if (pageErrors.length > 0) {
    throw new Error(`ข้อ 3 ผิดพลาด: พบข้อผิดพลาดบนหน้าเว็บ:\n${pageErrors.join('\n')}`);
  }

  const resultsDir = path.resolve(webRoot, 'test-results');
  if (!fs.existsSync(resultsDir)) {
    fs.mkdirSync(resultsDir, { recursive: true });
  }
  const canvas = page.locator('canvas');
  await canvas.waitFor({ state: 'visible', timeout: 5000 });

  // 1. ตรวจสอบมุมมองโลก
  const worldScreenshotPath = path.resolve(resultsDir, 'world.png');
  await canvas.screenshot({ path: worldScreenshotPath });

  const worldFeatures = await page.evaluate(() => {
    const map = window.__map;
    if (!map) return 0;
    return map.queryRenderedFeatures().length;
  });

  if (worldFeatures <= 0) {
    throw new Error('ข้อ 4 ผิดพลาด: ไม่พบ feature ใด ๆ ในมุมมองโลก');
  }
  console.log(`มุมมองโลก: ผ่าน (พบ ${worldFeatures} rendered features, บันทึกภาพ ${worldScreenshotPath})`);

  // 2. นำทางไปกรุงเทพฯ zoom 13
  await page.evaluate(() => {
    return new Promise((resolve, reject) => {
      const map = window.__map;
      if (!map) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        map.off('idle', onIdle);
        reject(new Error('หมดเวลา (30 วินาที) รอเหตุการณ์ idle ที่กรุงเทพฯ'));
      }, 30000);
      function onIdle() {
        clearTimeout(timer);
        resolve();
      }
      map.once('idle', onIdle);
      map.jumpTo({
        center: [100.5018, 13.7563],
        zoom: 13,
      });
    });
  });

  await page.waitForTimeout(1000);

  const bangkokScreenshotPath = path.resolve(resultsDir, 'bangkok.png');
  await canvas.screenshot({ path: bangkokScreenshotPath });

  const bangkokCheck = await page.evaluate(() => {
    const map = window.__map;
    if (!map) return { totalCount: 0, regionCount: 0, symbolWithThaiCount: 0, sampleThaiLabels: [] };
    const features = map.queryRenderedFeatures();
    const regionFeatures = features.filter((f) => f.source === 'region');

    const thaiRegex = /[\u0E00-\u0E7F]/;
    const currentZoom = map.getZoom();
    const symbolWithThai = [];

    for (const f of features) {
      if (f.layer.type !== 'symbol') continue;
      const l = map.style.getLayer(f.layer.id);
      if (!l) continue;
      let text = '';
      if (typeof l.getValueAndResolveTokens === 'function') {
        try {
          const val = l.getValueAndResolveTokens('text-field', f);
          text = val && val.toString ? val.toString() : String(val || '');
        } catch {}
      }
      if (thaiRegex.test(text)) {
        symbolWithThai.push({
          layerId: f.layer.id,
          text: text.trim(),
        });
      }
    }

    const sampleThaiLabels = Array.from(new Set(symbolWithThai.map((s) => s.text))).slice(0, 5);

    return {
      totalCount: features.length,
      regionCount: regionFeatures.length,
      symbolWithThaiCount: symbolWithThai.length,
      sampleThaiLabels,
    };
  });

  if (bangkokCheck.totalCount <= 0) {
    throw new Error('ข้อ 5 ผิดพลาด: ไม่พบ feature ใด ๆ ที่มุมมองกรุงเทพฯ zoom 13');
  }

  if (bangkokCheck.regionCount <= 0) {
    throw new Error('ข้อ 5 ผิดพลาด: ไม่พบ feature จาก source "region" ที่กรุงเทพฯ zoom 13');
  }

  if (bangkokCheck.symbolWithThaiCount <= 0) {
    throw new Error('ข้อ 5 ผิดพลาด: ไม่พบ layer ชนิด symbol ที่แสดงข้อความอักษรภาษาไทยจริง ที่กรุงเทพฯ zoom 13');
  }

  if (pageErrors.length > 0) {
    throw new Error(`ข้อ 3 ผิดพลาด: พบข้อผิดพลาดบนหน้าเว็บระหว่างเรนเดอร์กรุงเทพฯ:\n${pageErrors.join('\n')}`);
  }

  console.log(
    `มุมมองกรุงเทพฯ zoom 13: ผ่าน (พบ ${bangkokCheck.totalCount} features, จาก region: ${bangkokCheck.regionCount}, symbol แสดงภาษาไทยจริง: ${bangkokCheck.symbolWithThaiCount})`
  );
  console.log('ตัวอย่างป้ายชื่อภาษาไทย:', bangkokCheck.sampleThaiLabels);
  console.log(`บันทึกภาพที่ ${bangkokScreenshotPath}`);

  await page.evaluate(
    () =>
      new Promise((resolve) => {
        window.__map.once('idle', resolve);
        window.__map.jumpTo({ center: [100.4945, 13.75], zoom: 15 });
      })
  );
  const drawnPlaces = await page.evaluate(() =>
    window.__map
      .queryRenderedFeatures({ layers: ['region_pois'] })
      .filter((f) => f.properties.kind === 'place_of_worship').length
  );
  if (drawnPlaces <= 0) {
    throw new Error('ข้อ 11 ผิดพลาด: ไม่พบวัดหรือศาสนสถานที่กรุงเทพฯ zoom 15');
  }
  if (pageErrors.length > 0) {
    throw new Error(`ข้อ 11 ผิดพลาด: พบข้อผิดพลาดบนหน้าเว็บที่ zoom 15:\n${pageErrors.join('\n')}`);
  }
  console.log(`สถานที่ที่เพิ่มใน style: ผ่าน (พบศาสนสถาน ${drawnPlaces} แห่ง)`);

  const drawnAt = (center, zoom) =>
    page.evaluate(
      ({ center, zoom }) =>
        new Promise((resolve) => {
          const map = window.__map;
          map.once('idle', () => {
            const features = map.queryRenderedFeatures().filter((f) => f.layer.type !== 'fill' && f.source);
            resolve({
              sources: [...new Set(features.map((f) => f.source))],
              roads: features.filter((f) => f.sourceLayer === 'roads').length,
              labels: features.filter((f) => f.sourceLayer === 'places').length,
            });
          });
          map.jumpTo({ center, zoom });
        }),
      { center, zoom }
    );
  const chiangMai = await drawnAt([98.9864, 18.788], 8);
  if (chiangMai.roads <= 0 || chiangMai.labels <= 0) {
    throw new Error(`ข้อ 12 ผิดพลาด: เชียงใหม่ zoom 8 ไม่มีถนนหรือป้ายชื่อ (${JSON.stringify(chiangMai)})`);
  }
  for (const [zoom, source] of [[9, 'thailand'], [12, 'region']]) {
    const { sources } = await drawnAt([100.5018, 13.7563], zoom);
    if (sources.join() !== source) {
      throw new Error(`ข้อ 12 ผิดพลาด: กรุงเทพฯ zoom ${zoom} ควรวาดเส้นและป้ายจาก ${source} เท่านั้น (พบ: ${sources})`);
    }
  }
  console.log(`ไฟล์ประเทศไทย: ผ่าน (เชียงใหม่ zoom 8: ถนน ${chiangMai.roads}, ป้าย ${chiangMai.labels})`);

  const buttonIds = await page.locator('.map-btn[data-map]').evaluateAll((all) => all.map((b) => b.dataset.map));
  if (buttonIds.slice().sort().join() !== config.maps.map(({ id }) => id).sort().join()) {
    throw new Error(`ข้อ 13 ผิดพลาด: ปุ่มไม่ครบตาม map.config.json (พบ: ${buttonIds})`);
  }
  const pageFont = await page.evaluate(async (family) => {
    await document.fonts.load(`16px "${family}"`);
    return {
      loaded: [...document.fonts].some((f) => f.family.replaceAll('"', '') === family && f.status === 'loaded'),
      button: getComputedStyle(document.querySelector('.map-btn')).fontFamily,
    };
  }, config.font.family);
  if (!pageFont.loaded || !pageFont.button.includes(config.font.family) || !fontRequests.has(Object.values(config.font.faces)[0])) {
    throw new Error(`ข้อ 13 ผิดพลาด: ไม่ได้ใช้ฟอนต์ ${config.font.family} (${JSON.stringify(pageFont)}, โหลด: ${[...fontRequests]})`);
  }
  console.log(`ปุ่มและฟอนต์ตาม map.config.json: ผ่าน (${buttonIds.join(', ')} · ${config.font.family})`);

  // 3. ตรวจสอบระบบแคชและสถิติ (M3)
  const cacheStatsBefore = await page.evaluate(async () => {
    return window.__tileCache ? await window.__tileCache.getStats() : null;
  });
  if (!cacheStatsBefore || cacheStatsBefore.totalBytes <= 0) {
    throw new Error('ข้อ 7 ผิดพลาด: ไม่พบข้อมูลที่ถูกเก็บในแคชหลังจากเปิดแผนที่');
  }
  console.log(`ตรวจสอบระบบแคช: ผ่าน (แคชไทล์สะสมแล้ว ${cacheStatsBefore.entryCount} รายการ, ${(cacheStatsBefore.totalBytes / (1024 * 1024)).toFixed(2)} MB, hits: ${cacheStatsBefore.hits})`);

  // 4. ทดสอบการโหลดซ้ำเมื่อตัดการเชื่อมต่อ .pmtiles (M3 Offline Reload Verification)
  // ขอบเขต: บล็อกคำขอ .pmtiles ทั้งหมดจากเครือข่าย (ส่วน app shell และ local glyphs/sprites จาก localhost ยังทำงาน)
  let offlineBlockedCount = 0;
  await page.route('**/*.pmtiles', (route) => {
    offlineBlockedCount++;
    route.abort('failed');
  });

  const offlineJsErrors = [];
  page.on('pageerror', (err) => {
    offlineJsErrors.push(err.message);
  });

  // บังคับ reload หน้าขณะบล็อก .pmtiles เพื่อพิสูจน์การบูตและเรนเดอร์จาก IndexedDB ล้วน
  await page.reload({ waitUntil: 'load' });
  try {
    await page.waitForFunction(() => window.__mapReady === true, null, { timeout: 60000 });
  } catch {
    throw new Error('ข้อ 9 ผิดพลาด: window.__mapReady ไม่เป็น true ในโหมดออฟไลน์หลังจาก reload');
  }

  const offlineState = await page.evaluate(async () => {
    const map = window.__map;
    const stats = window.__tileCache ? await window.__tileCache.getStats() : null;
    const noticeEl = document.getElementById('region-notice');
    return {
      features: map ? map.queryRenderedFeatures().length : 0,
      mapErrors: window.__mapErrors || [],
      stats,
      noticeText: noticeEl ? noticeEl.textContent : '',
    };
  });

  if (offlineState.features <= 0) {
    throw new Error('ข้อ 9 ผิดพลาด: เมื่อออฟไลน์และ reload หน้า ไม่สามารถแสดงผลข้อมูลจากแคชได้');
  }
  if (offlineState.features < worldFeatures) {
    throw new Error(
      `ข้อ 9 ผิดพลาด: จำนวน feature หลัง reload จากแคช (${offlineState.features}) น้อยกว่ามุมมองโลกออนไลน์ (${worldFeatures})`
    );
  }
  if (offlineState.mapErrors.length > 0) {
    throw new Error(`ข้อ 9 ผิดพลาด: พบ map error หลัง reload จากแคช: ${offlineState.mapErrors.join('; ')}`);
  }
  if (offlineJsErrors.length > 0) {
    throw new Error(`ข้อ 9 ผิดพลาด: พบ uncaught pageerror หลัง reload จากแคช: ${offlineJsErrors.join('; ')}`);
  }
  if (!offlineState.stats || offlineState.stats.hits <= 0) {
    throw new Error('ข้อ 9 ผิดพลาด: ไม่พบ cache hits หลัง reload แสดงว่าไม่ได้อ่านจาก IndexedDB');
  }
  if (offlineBlockedCount <= 0) {
    throw new Error('ข้อ 9 ผิดพลาด: route บล็อก .pmtiles ไม่ถูกเรียกใช้งาน');
  }

  const offlineScreenshotPath = path.resolve(resultsDir, 'offline.png');
  await canvas.screenshot({ path: offlineScreenshotPath });
  console.log(
    `ตรวจสอบโหมดออฟไลน์ (reload จาก IndexedDB โดยบล็อก .pmtiles ${offlineBlockedCount} คำขอ): ผ่าน (เรนเดอร์ได้ ${offlineState.features}/${worldFeatures} features, cache hits=${offlineState.stats.hits}, 0 map errors, บันทึกภาพ ${offlineScreenshotPath})`
  );

  // ปลดบล็อกเครือข่ายสำหรับขั้นตอนถัดไป
  await page.unroute('**/*.pmtiles');

  // 5. ทดสอบการล้างแคชผ่าน UI (Clear Cache)
  const clearCacheBtn = page.locator('#clear-cache-btn');
  await clearCacheBtn.waitFor({ state: 'visible', timeout: 5000 });
  await clearCacheBtn.click();
  await page.waitForTimeout(500);

  const clearBtnText = await clearCacheBtn.innerText();
  if (!clearBtnText.includes('ล้างแล้ว')) {
    throw new Error(`ข้อ 8 ผิดพลาด: ปุ่มล้างแคชไม่เปลี่ยนสถานะเป็น "ล้างแล้ว" (พบ: "${clearBtnText}")`);
  }

  const cacheStatsAfter = await page.evaluate(async () => {
    return window.__tileCache ? await window.__tileCache.getStats() : null;
  });
  if (!cacheStatsAfter || cacheStatsAfter.totalBytes !== 0) {
    throw new Error(`ข้อ 8 ผิดพลาด: แคชไม่ได้ถูกล้างเป็น 0 ไบต์ (พบ: ${cacheStatsAfter?.totalBytes})`);
  }
  const noticeAfterClear = await page.evaluate(() => {
    const el = document.getElementById('region-notice');
    return el ? el.textContent : '';
  });
  if (!/แคช\s*0\.0\s*MB/.test(noticeAfterClear || '')) {
    throw new Error(`ข้อ 8 ผิดพลาด: แถบสถานะไม่แสดง แคช 0.0 MB หลังล้างแคช (พบ: "${noticeAfterClear}")`);
  }
  console.log('ตรวจสอบปุ่มล้างแคช: ผ่าน (ขนาดแคชรีเซ็ตเป็น 0 ไบต์ และ UI แสดง แคช 0.0 MB)');

  // 6. ทดสอบกรณีผิดพลาดตอนเริ่มต้น (Startup Error Handling บน context ใหม่ที่แคชว่าง)
  // 6.1 world.pmtiles สูญหาย (404)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const errPage = await ctx.newPage();
    await errPage.route('**/world.pmtiles', (route) =>
      route.fulfill({ status: 404, body: 'Not Found' })
    );
    await errPage.goto(baseUrl, { waitUntil: 'load' });
    await errPage.waitForFunction(
      () => {
        const el = document.getElementById('status-message');
        return Boolean(el && el.style.display === 'block' && el.textContent);
      },
      null,
      { timeout: 15000 }
    );
    const msg = await errPage.locator('#status-message').innerText();
    if (!msg.includes('ยังไม่มีไฟล์แผนที่')) {
      await ctx.close();
      throw new Error(`ข้อ 10 ผิดพลาด: เมื่อ world.pmtiles เป็น 404 ไม่แสดงข้อความเตือนที่คาด (พบ: "${msg}")`);
    }
    await ctx.close();
    console.log('ตรวจสอบกรณี world.pmtiles สูญหาย (404): ผ่าน');
  }

  // 6.2 world.pmtiles เสียหาย (magic header ไม่ถูกต้อง)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const errPage = await ctx.newPage();
    const corruptBuf = Buffer.alloc(127, 0x58); // 'XXXX...'
    await errPage.route('**/world.pmtiles', (route) =>
      route.fulfill({
        status: 206,
        headers: {
          'Content-Range': 'bytes 0-126/127',
          'Content-Length': '127',
        },
        body: corruptBuf,
      })
    );
    await errPage.goto(baseUrl, { waitUntil: 'load' });
    await errPage.waitForFunction(
      () => {
        const el = document.getElementById('status-message');
        return Boolean(el && el.style.display === 'block' && el.textContent);
      },
      null,
      { timeout: 15000 }
    );
    const msg = await errPage.locator('#status-message').innerText();
    if (!msg.includes('เสียหาย')) {
      await ctx.close();
      throw new Error(`ข้อ 10 ผิดพลาด: เมื่อ world.pmtiles เสียหาย ไม่แสดงข้อความไฟล์เสีย (พบ: "${msg}")`);
    }
    await ctx.close();
    console.log('ตรวจสอบกรณี world.pmtiles เสียหาย: ผ่าน');
  }

  // 6.3 region.pmtiles ไม่มี (404) แต่ world ยังแสดงผลได้ปกติ
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const errPage = await ctx.newPage();
    await errPage.route('**/region.pmtiles', (route) =>
      route.fulfill({ status: 404, body: 'Not Found' })
    );
    await errPage.goto(baseUrl, { waitUntil: 'load' });
    await errPage.waitForFunction(() => window.__mapReady === true, null, { timeout: 60000 });
    const notice = await errPage.locator('#region-notice').innerText();
    const feats = await errPage.evaluate(() => (window.__map ? window.__map.queryRenderedFeatures().length : 0));
    if (!notice.includes('ยังไม่มีข้อมูลละเอียด') || feats <= 0) {
      await ctx.close();
      throw new Error(`ข้อ 10 ผิดพลาด: กรณีไม่มี region.pmtiles ทำงานไม่ถูกต้อง (notice="${notice}", feats=${feats})`);
    }
    await ctx.close();
    console.log('ตรวจสอบกรณี region.pmtiles ไม่มี (fallback ภาพรวมโลก): ผ่าน');
  }

  // 6.4 thailand.pmtiles ไม่มี (404) แต่ไฟล์กรุงเทพฯ ยังวาดตั้งแต่ zoom 7
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const errPage = await ctx.newPage();
    const errors = [];
    errPage.on('pageerror', (err) => errors.push(err.message));
    await errPage.route('**/thailand.pmtiles', (route) => route.fulfill({ status: 404, body: 'Not Found' }));
    await errPage.goto(baseUrl, { waitUntil: 'load' });
    await errPage.waitForFunction(() => window.__mapReady === true, null, { timeout: 60000 });
    const roads = await errPage.evaluate(
      () =>
        new Promise((resolve) => {
          const map = window.__map;
          map.once('idle', () =>
            resolve(map.queryRenderedFeatures().filter((f) => f.source === 'region' && f.sourceLayer === 'roads').length)
          );
          map.jumpTo({ center: [100.5018, 13.7563], zoom: 8 });
        })
    );
    errors.push(...(await errPage.evaluate(() => window.__mapErrors)));
    await ctx.close();
    if (roads <= 0 || errors.length > 0) {
      throw new Error(`ข้อ 10 ผิดพลาด: กรณีไม่มี thailand.pmtiles ทำงานไม่ถูกต้อง (roads=${roads}, errors=${errors.join('; ')})`);
    }
    console.log('ตรวจสอบกรณี thailand.pmtiles ไม่มี: ผ่าน');
  }

  console.log('ผ่านการทดสอบ smoke test ทั้งหมดสำเร็จ');
} catch (err) {
  console.error(`การทดสอบ smoke ล้มเหลว: ${err.message}`);
  exitCode = 1;
} finally {
  if (browser) {
    try {
      await browser.close();
    } catch (e) {
      console.error('เกิดข้อผิดพลาดในการปิด browser:', e);
    }
  }
  if (server) {
    try {
      await server.close();
    } catch (e) {
      console.error('เกิดข้อผิดพลาดในการปิด server:', e);
    }
  }
}

process.exit(exitCode);
