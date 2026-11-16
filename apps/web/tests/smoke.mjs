import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webRoot, '../..');
const dataFile = path.resolve(repoRoot, 'data/world.pmtiles');

if (!fs.existsSync(dataFile)) {
  console.error('ยังไม่มี data/world.pmtiles — รัน bash scripts/fetch-world.sh ก่อน');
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

  if ([3000, 3417, 3418, 3419].includes(port)) {
    throw new Error(`พอร์ต ${port} ถูกสงวนไว้ ห้ามใช้งาน`);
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
    if (response.url().includes('/world.pmtiles') && response.status() === 206) {
      has206 = true;
    }
  });

  await page.goto(baseUrl, { waitUntil: 'load' });

  try {
    await page.waitForFunction(() => window.__mapReady === true, { timeout: 60000 });
  } catch {
    throw new Error('ข้อ 1 ผิดพลาด: window.__mapReady ไม่เป็น true ภายใน 60 วินาที');
  }

  if (!has206) {
    throw new Error('ข้อ 2 ผิดพลาด: ไม่มี request ไปที่ /world.pmtiles ที่ได้สถานะ 206');
  }

  if (pageErrors.length > 0) {
    throw new Error(`ข้อ 3 ผิดพลาด: พบข้อผิดพลาดบนหน้าเว็บ:\n${pageErrors.join('\n')}`);
  }

  const resultsDir = path.resolve(webRoot, 'test-results');
  if (!fs.existsSync(resultsDir)) {
    fs.mkdirSync(resultsDir, { recursive: true });
  }
  const screenshotPath = path.resolve(resultsDir, 'world.png');

  const canvas = page.locator('canvas');
  await canvas.waitFor({ state: 'visible', timeout: 5000 });
  const pngBuffer = await canvas.screenshot({ path: screenshotPath });

  const distinctColorCount = await page.evaluate(async (base64) => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        if (!ctx) {
          reject(new Error('Cannot get 2d context for color analysis'));
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, c.width, c.height);
        const data = imgData.data;
        const colors = new Set();
        for (let i = 0; i < data.length; i += 4) {
          const rgba = (data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3];
          colors.add(rgba);
          if (colors.size > 20) {
            resolve(colors.size);
            return;
          }
        }
        resolve(colors.size);
      };
      img.onerror = () => reject(new Error('Failed to load screenshot image for analysis'));
      img.src = 'data:image/png;base64,' + base64;
    });
  }, pngBuffer.toString('base64'));

  if (distinctColorCount <= 1) {
    throw new Error(`ข้อ 4 ผิดพลาด: ภาพ canvas เป็นสีเดียวทั้งภาพ (พบเพียง ${distinctColorCount} สี)`);
  }

  console.log(`ผ่านการทดสอบทั้งหมด (บันทึกภาพที่ ${screenshotPath}, จำนวนสีที่พบ: ${distinctColorCount})`);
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
