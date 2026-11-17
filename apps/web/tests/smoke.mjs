import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webRoot, '../..');
const worldDataFile = path.resolve(repoRoot, 'data/world.pmtiles');
const regionDataFile = path.resolve(repoRoot, 'data/region.pmtiles');

if (!fs.existsSync(worldDataFile)) {
  console.error('ยังไม่มี data/world.pmtiles — รัน bash scripts/fetch-world.sh ก่อน');
  process.exit(2);
}

if (!fs.existsSync(regionDataFile)) {
  console.error('ยังไม่มี data/region.pmtiles — รัน bash scripts/fetch-region.sh ก่อน');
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

  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
  });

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
  page.on('response', (response) => {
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

  // 3. ตรวจสอบระบบแคชและสถิติ (M3)
  const cacheStatsBefore = await page.evaluate(async () => {
    return window.__tileCache ? await window.__tileCache.getStats() : null;
  });
  if (!cacheStatsBefore || cacheStatsBefore.totalBytes <= 0) {
    throw new Error('ข้อ 7 ผิดพลาด: ไม่พบข้อมูลที่ถูกเก็บในแคชหลังจากเปิดแผนที่');
  }
  console.log(`ตรวจสอบระบบแคช: ผ่าน (แคชไทล์สะสมแล้ว ${cacheStatsBefore.entryCount} รายการ, ${(cacheStatsBefore.totalBytes / (1024 * 1024)).toFixed(2)} MB, hits: ${cacheStatsBefore.hits})`);

  // 4. ทดสอบความทนทานต่อการตัดเน็ต / ออฟไลน์ (M3 Offline Verification)
  // ตัดการเชื่อมต่อไฟล์ไทล์เครือข่ายทั้งหมด (จำลองออฟไลน์)
  let offlineBlockedCount = 0;
  await page.route('**/*.pmtiles', (route) => {
    offlineBlockedCount++;
    route.abort('failed');
  });

  // บังคับ reload หน้าขณะออฟไลน์ เพื่อทดสอบการบูตและการเรนเดอร์จาก IndexedDB ล้วน
  await page.reload({ waitUntil: 'load' });
  try {
    await page.waitForFunction(() => window.__mapReady === true, null, { timeout: 60000 });
  } catch {
    throw new Error('ข้อ 9 ผิดพลาด: window.__mapReady ไม่เป็น true ในโหมดออฟไลน์หลังจาก reload');
  }

  const offlineFeatures = await page.evaluate(() => {
    const map = window.__map;
    return map ? map.queryRenderedFeatures().length : 0;
  });
  if (offlineFeatures <= 0) {
    throw new Error('ข้อ 9 ผิดพลาด: เมื่อออฟไลน์และ reload หน้า ไม่สามารถแสดงผลข้อมูลจากแคชได้');
  }
  const offlineScreenshotPath = path.resolve(resultsDir, 'offline.png');
  await canvas.screenshot({ path: offlineScreenshotPath });
  console.log(`ตรวจสอบโหมดออฟไลน์ (reload จาก IndexedDB): ผ่าน (ยังคงเรนเดอร์ได้ ${offlineFeatures} features จากแคช, บันทึกภาพ ${offlineScreenshotPath})`);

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
  console.log('ตรวจสอบปุ่มล้างแคช: ผ่าน (ขนาดแคชรีเซ็ตเป็น 0 ไบต์สำเร็จ)');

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
