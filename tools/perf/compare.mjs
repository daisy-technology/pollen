import { createRequire } from 'module';
import { launchBrowser } from '../browser/index.mjs';
import mapConfig from '../../apps/web/src/map.config.json' with { type: 'json' };
import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const webRoot = path.resolve(repoRoot, 'apps/web');
const benchDir = path.resolve(repoRoot, 'bench');
const compareDir = path.resolve(benchDir, 'compare');

const label = process.env.LABEL ? process.env.LABEL.trim() : '';
if (!label) {
  console.error('[compare] ข้อผิดพลาด: ไม่ได้ระบุ env LABEL (ตัวอย่าง: LABEL=slim)');
  process.exit(1);
}

const expectSame = process.env.EXPECT_SAME === '1';

const origWorldPath = path.resolve(repoRoot, 'data/world.pmtiles');
const origRegionPath = path.resolve(repoRoot, 'data/region.pmtiles');

if (!fs.existsSync(origWorldPath)) {
  console.error(`[compare] ข้อผิดพลาด: ไม่พบไฟล์แผนที่โลกเดิม: ${origWorldPath}`);
  process.exit(1);
}
if (!fs.existsSync(origRegionPath)) {
  console.error(`[compare] ข้อผิดพลาด: ไม่พบไฟล์แผนที่ภูมิภาคเดิม: ${origRegionPath}`);
  process.exit(1);
}

const variantWorldEnv = process.env.VARIANT_WORLD ? process.env.VARIANT_WORLD.trim() : '';
const variantRegionEnv = process.env.VARIANT_REGION ? process.env.VARIANT_REGION.trim() : '';

const variantWorldPath = variantWorldEnv
  ? (path.isAbsolute(variantWorldEnv) ? variantWorldEnv : path.resolve(repoRoot, variantWorldEnv))
  : origWorldPath;

const variantRegionPath = variantRegionEnv
  ? (path.isAbsolute(variantRegionEnv) ? variantRegionEnv : path.resolve(repoRoot, variantRegionEnv))
  : origRegionPath;

if (variantWorldEnv && !fs.existsSync(variantWorldPath)) {
  console.error(`[compare] ข้อผิดพลาด: ไม่พบไฟล์ variant world ที่ระบุ: ${variantWorldPath}`);
  process.exit(1);
}
if (variantRegionEnv && !fs.existsSync(variantRegionPath)) {
  console.error(`[compare] ข้อผิดพลาด: ไม่พบไฟล์ variant region ที่ระบุ: ${variantRegionPath}`);
  process.exit(1);
}

// โหลด dependencies จาก apps/web
const require = createRequire(path.resolve(webRoot, 'package.json'));
const vitePath = pathToFileURL(require.resolve('vite')).href;
const playwrightPath = pathToFileURL(require.resolve('playwright-core')).href;

const { createServer } = await import(vitePath);
const pw = await import(playwrightPath);

function getCommitHash() {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: repoRoot }).toString().trim();
  } catch {
    return 'unknown';
  }
}

const ALL_ANGLES = [
  { name: 'world-z1.5', zoom: 1.5, center: [20, 20] },
  { name: 'asia-z4', zoom: 4, center: [100, 15] },
  { name: 'thai-z6', zoom: 6, center: [100.5018, 13.7563] },
  { name: 'bkk-z9', zoom: 9, center: [100.5018, 13.7563] },
  { name: 'bkk-z12', zoom: 12, center: [100.5018, 13.7563] },
  { name: 'bkk-z13', zoom: 13, center: [100.5018, 13.7563] },
  { name: 'bkk-z14.5', zoom: 14.5, center: [100.5018, 13.7563] },
  { name: 'bkk-z15', zoom: 15, center: [100.5018, 13.7563] },
  { name: 'bkk-z16', zoom: 16, center: [100.5018, 13.7563] },
];

const anglesEnv = process.env.ANGLES ? process.env.ANGLES.trim() : '';
let ANGLES = ALL_ANGLES;
if (anglesEnv) {
  const angleNames = anglesEnv.split(',').map((s) => s.trim()).filter(Boolean);
  if (angleNames.length === 0) {
    console.error('[compare] ข้อผิดพลาด: ค่า ANGLES ว่างเปล่า');
    process.exit(1);
  }
  const angleMap = new Map(ALL_ANGLES.map((a) => [a.name, a]));
  ANGLES = [];
  for (const name of angleNames) {
    if (!angleMap.has(name)) {
      console.error(`[compare] ข้อผิดพลาด: ไม่รู้จักมุมกล้อง "${name}" ใน ANGLES (มุมที่รู้จัก: ${ALL_ANGLES.map((a) => a.name).join(', ')})`);
      process.exit(1);
    }
    ANGLES.push(angleMap.get(name));
  }
}

const resultsScreenshotDir = path.resolve(webRoot, 'test-results/compare', label);
if (!fs.existsSync(resultsScreenshotDir)) {
  fs.mkdirSync(resultsScreenshotDir, { recursive: true });
}

let browser = null;
let currentServer = null;

const cleanup = async () => {
  if (currentServer) {
    try {
      await currentServer.close();
    } catch {}
    currentServer = null;
  }
  if (browser) {
    try {
      await browser.close();
    } catch {}
    browser = null;
  }
};

process.on('SIGINT', async () => {
  await cleanup();
  process.exit(130);
});

process.on('SIGTERM', async () => {
  await cleanup();
  process.exit(143);
});

let exitCode = 0;

try {
  const launched = await launchBrowser(pw, {
    headless: true,
    chromiumArgs: ['--enable-gpu', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])],
  });
  browser = launched.browser;
  const browserLabel = launched.label;

  const chromeVersion = browser.version();

  // ดึงข้อมูล WebGL renderer
  const infoPage = await browser.newPage();
  const webglInfo = await infoPage.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return { vendor: 'none', renderer: 'none' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) {
      return {
        vendor: gl.getParameter(gl.VENDOR),
        renderer: gl.getParameter(gl.RENDERER),
      };
    }
    return {
      vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),
      renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
    };
  });
  await infoPage.close();

  const isSoftwareRenderer =
    /swiftshader|llvmpipe|software/i.test(webglInfo.renderer) ||
    /swiftshader|llvmpipe|software/i.test(webglInfo.vendor);

  console.log(`[compare] Label: ${label}`);
  console.log(`[compare] ${browserLabel}: ${chromeVersion} | WebGL: ${webglInfo.renderer}`);
  console.log(`[compare] ไฟล์ A: world=${path.relative(repoRoot, origWorldPath)} region=${path.relative(repoRoot, origRegionPath)}`);
  console.log(`[compare] ไฟล์ B: world=${path.relative(repoRoot, variantWorldPath)} region=${path.relative(repoRoot, variantRegionPath)}`);

  const runConfigs = [
    { name: 'A', world: origWorldPath, region: origRegionPath, title: 'รอบ A (ไฟล์เดิม)' },
    { name: 'A2', world: origWorldPath, region: origRegionPath, title: 'รอบ A2 (ไฟล์เดิมซ้ำเพื่อวัด noise)' },
    { name: 'B', world: variantWorldPath, region: variantRegionPath, title: 'รอบ B (ไฟล์ variant)' },
  ];

  const roundResults = {}; // name -> array of angle results

  for (const rc of runConfigs) {
    console.log(`\n[compare] กำลังรัน ${rc.title}...`);
    process.env.POLLEN_WORLD_FILE = rc.world;
    process.env.POLLEN_REGION_FILE = rc.region;
    // ปิดไฟล์อื่นทั้งหมด ให้ไฟล์ region ที่กำลังเทียบเป็นตัววาดตั้งแต่ zoom ต่ำสุดของมัน
    for (const { id } of mapConfig.maps.filter(({ id }) => !['world', 'region'].includes(id))) {
      process.env[`POLLEN_${id.toUpperCase().replace(/\W/g, '_')}_FILE`] = 'data/disabled-for-compare.pmtiles';
    }

    currentServer = await createServer({
      configFile: path.resolve(webRoot, 'vite.config.ts'),
      root: webRoot,
      server: {
        port: 0,
      },
    });
    await currentServer.listen();
    const address = currentServer.httpServer?.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    if (!port) {
      throw new Error(`ไม่สามารถเปิด Vite server สำหรับรอบ ${rc.name} ได้`);
    }

    const baseUrl = `http://localhost:${port}`;
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const page = await context.newPage();

    await page.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
        route.abort('blockedbyclient');
      } else {
        route.continue();
      }
    });

    const pageErrors = [];
    page.on('pageerror', (err) => {
      pageErrors.push(`Page error: ${err.message}`);
    });

    await page.goto(`${baseUrl}/?compare=1`, { waitUntil: 'load' });
    try {
      await page.waitForFunction(() => window.__mapReady === true, null, { timeout: 60000 });
    } catch {
      throw new Error(`[compare] รอบ ${rc.name}: window.__mapReady ไม่เป็น true ภายใน 60 วินาที`);
    }

    const hasRegionSource = await page.evaluate(() => {
      return !!(window.__map && window.__map.getSource('region'));
    });
    if (!hasRegionSource) {
      throw new Error(`[compare] รอบ ${rc.name}: ไม่พบ source "region" บนแผนที่ (ไฟล์ region อาจไม่ใช่ PMTiles หรือเสียหาย)`);
    }

    await page.addStyleTag({
      content: '#region-notice,#status-message,.map-controls,.maplibregl-control-container{visibility:hidden!important}',
    });

    const canvas = page.locator('canvas');
    await canvas.waitFor({ state: 'visible', timeout: 5000 });

    const initialMapErrors = await page.evaluate(() => window.__mapErrors || []);
    if (initialMapErrors.length > 0 || pageErrors.length > 0) {
      throw new Error(`[compare] แผนที่ยิงข้อผิดพลาดตอนเริ่มต้น (${rc.name}): ${[...initialMapErrors, ...pageErrors].join('; ')}`);
    }

    const angleRecords = [];

    for (const angle of ANGLES) {
      // jumpTo and wait for moveend, idle, and all tiles loaded
      await page.evaluate(({ center, zoom }) => {
        return new Promise((resolve, reject) => {
          const map = window.__map;
          if (!map) return reject(new Error('ไม่พบ window.__map'));
          const timer = setTimeout(() => {
            reject(new Error(`หมดเวลา 30 วินาที รอเหตุการณ์ idle ที่มุม ${zoom}`));
          }, 30000);

          function checkLoaded() {
            if (map.loaded() && map.areTilesLoaded()) {
              clearTimeout(timer);
              resolve();
            } else {
              map.once('idle', () => {
                setTimeout(checkLoaded, 150);
              });
            }
          }

          map.once('moveend', () => {
            map.once('idle', () => {
              setTimeout(checkLoaded, 150);
            });
          });

          map.jumpTo({ center, zoom });
        });
      }, { center: angle.center, zoom: angle.zoom });

      // รอ render และ symbol placement ให้นิ่งสนิท
      await page.waitForFunction(
        () => window.__map && window.__map.loaded() && window.__map.areTilesLoaded(),
        null,
        { timeout: 10000 }
      );
      await page.waitForTimeout(1000);

      const mapErrors = await page.evaluate(() => window.__mapErrors || []);
      if (mapErrors.length > 0 || pageErrors.length > 0) {
        throw new Error(`[compare] แผนที่ยิงข้อผิดพลาดที่มุม ${angle.name} (${rc.name}): ${[...mapErrors, ...pageErrors].join('; ')}`);
      }

      const screenshotBuf = await canvas.screenshot();
      const screenshotPath = path.resolve(resultsScreenshotDir, `${angle.name}-${rc.name}.png`);
      fs.writeFileSync(screenshotPath, screenshotBuf);

      const featureInfo = await page.evaluate(() => {
        const map = window.__map;
        if (!map) return { total: 0, bySourceLayer: {}, byStyleLayer: {}, thaiSymbols: 0, featureLines: [] };
        const features = map.queryRenderedFeatures();
        const bySourceLayer = {};
        const byStyleLayer = {};
        const featureLines = [];

        function getFirstCoord(geom) {
          if (!geom || !geom.coordinates) return [0, 0];
          let c = geom.coordinates;
          while (Array.isArray(c) && c.length > 0 && Array.isArray(c[0])) {
            c = c[0];
          }
          if (Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
            return [c[0], c[1]];
          }
          return [0, 0];
        }

        for (const f of features) {
          const sl = f.sourceLayer || 'unknown';
          bySourceLayer[sl] = (bySourceLayer[sl] || 0) + 1;

          const lid = f.layer ? f.layer.id : 'unknown';
          byStyleLayer[lid] = (byStyleLayer[lid] || 0) + 1;

          const layerId = f.layer ? f.layer.id : '';
          const sourceLayer = f.sourceLayer || '';
          const idStr = (f.id !== undefined && f.id !== null) ? String(f.id) : '';

          const props = f.properties || {};
          let nameVal = '';
          if (props['name:th'] !== undefined && props['name:th'] !== null && String(props['name:th']).trim() !== '') {
            nameVal = String(props['name:th']).trim();
          } else if (props['name'] !== undefined && props['name'] !== null && String(props['name']).trim() !== '') {
            nameVal = String(props['name']).trim();
          } else if (props['addr_housenumber'] !== undefined && props['addr_housenumber'] !== null && String(props['addr_housenumber']).trim() !== '') {
            nameVal = String(props['addr_housenumber']).trim();
          } else if (props['addr:housenumber'] !== undefined && props['addr:housenumber'] !== null && String(props['addr:housenumber']).trim() !== '') {
            nameVal = String(props['addr:housenumber']).trim();
          }
          nameVal = nameVal.replace(/\r?\n/g, ' ');

          const [lng, lat] = getFirstCoord(f.geometry);
          const coordStr = `${lng.toFixed(5)},${lat.toFixed(5)}`;
          featureLines.push(`${layerId}|${sourceLayer}|${idStr}|${nameVal}|${coordStr}`);
        }

        const thaiRegex = /[\u0E00-\u0E7F]/;
        let thaiSymbols = 0;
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
            thaiSymbols++;
          }
        }
        return {
          total: features.length,
          bySourceLayer,
          byStyleLayer,
          thaiSymbols,
          featureLines,
        };
      });

      angleRecords.push({
        angleName: angle.name,
        zoom: angle.zoom,
        center: angle.center,
        features: featureInfo.total,
        bySourceLayer: featureInfo.bySourceLayer,
        byStyleLayer: featureInfo.byStyleLayer,
        thaiSymbols: featureInfo.thaiSymbols,
        featureLines: featureInfo.featureLines,
        screenshotBuf,
      });

      console.log(`  มุม ${angle.name.padEnd(11)} | features: ${String(featureInfo.total).padStart(5)} | thai: ${String(featureInfo.thaiSymbols).padStart(3)}`);
    }

    roundResults[rc.name] = angleRecords;

    await context.close();
    await currentServer.close();
    currentServer = null;
  }

  // คำนวณ Pixel Diff ในเบราว์เซอร์
  console.log('\n[compare] กำลังคำนวณ pixel diff และ noise...');
  const diffContext = await browser.newContext();
  const diffPage = await diffContext.newPage();

  async function diffBuffers(buf1, buf2) {
    const u1 = `data:image/png;base64,${buf1.toString('base64')}`;
    const u2 = `data:image/png;base64,${buf2.toString('base64')}`;
    return await diffPage.evaluate(async ({ url1, url2 }) => {
      const loadImg = (src) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = src;
        });
      const [img1, img2] = await Promise.all([loadImg(url1), loadImg(url2)]);
      const w = img1.width;
      const h = img1.height;
      const c1 = document.createElement('canvas');
      c1.width = w;
      c1.height = h;
      const ctx1 = c1.getContext('2d');
      ctx1.drawImage(img1, 0, 0);
      const d1 = ctx1.getImageData(0, 0, w, h).data;

      const c2 = document.createElement('canvas');
      c2.width = w;
      c2.height = h;
      const ctx2 = c2.getContext('2d');
      ctx2.drawImage(img2, 0, 0);
      const d2 = ctx2.getImageData(0, 0, w, h).data;

      let diffCount = 0;
      const totalPixels = w * h;
      for (let i = 0; i < d1.length; i += 4) {
        if (
          Math.abs(d1[i] - d2[i]) > 8 ||
          Math.abs(d1[i + 1] - d2[i + 1]) > 8 ||
          Math.abs(d1[i + 2] - d2[i + 2]) > 8 ||
          Math.abs(d1[i + 3] - d2[i + 3]) > 8
        ) {
          diffCount++;
        }
      }
      return Number(((diffCount / totalPixels) * 100).toFixed(4));
    }, { url1: u1, url2: u2 });
  }

  function diffMultiset(list1, list2) {
    const count1 = new Map();
    for (const item of list1) {
      count1.set(item, (count1.get(item) || 0) + 1);
    }
    const count2 = new Map();
    for (const item of list2) {
      count2.set(item, (count2.get(item) || 0) + 1);
    }

    const onlyIn1 = [];
    for (const [item, c1] of count1.entries()) {
      const c2 = count2.get(item) || 0;
      if (c1 > c2) {
        for (let k = 0; k < c1 - c2; k++) {
          onlyIn1.push(item);
        }
      }
    }

    const onlyIn2 = [];
    for (const [item, c2] of count2.entries()) {
      const c1 = count1.get(item) || 0;
      if (c2 > c1) {
        for (let k = 0; k < c2 - c1; k++) {
          onlyIn2.push(item);
        }
      }
    }

    onlyIn1.sort();
    onlyIn2.sort();

    return { onlyIn1, onlyIn2 };
  }

  const comparisonRows = [];
  let hasSameViolation = false;
  const violationReasons = [];

  for (let i = 0; i < ANGLES.length; i++) {
    const aData = roundResults['A'][i];
    const a2Data = roundResults['A2'][i];
    const bData = roundResults['B'][i];

    const noisePercent = await diffBuffers(aData.screenshotBuf, a2Data.screenshotBuf);
    const pixelDiffPercent = await diffBuffers(aData.screenshotBuf, bData.screenshotBuf);

    const diffAB = diffMultiset(aData.featureLines || [], bData.featureLines || []);
    const diffNoise = diffMultiset(aData.featureLines || [], a2Data.featureLines || []);

    const onlyInA = diffAB.onlyIn1.slice(0, 40);
    const onlyInB = diffAB.onlyIn2.slice(0, 40);
    const noiseOnlyInA = diffNoise.onlyIn1.slice(0, 40);
    const noiseOnlyInA2 = diffNoise.onlyIn2.slice(0, 40);

    if (diffAB.onlyIn1.length > 0 || diffAB.onlyIn2.length > 0) {
      console.log(`\n[compare] ความต่าง feature ของมุม ${ANGLES[i].name} (A vs B):`);
      if (onlyInA.length > 0) {
        console.log(`  onlyInA (${diffAB.onlyIn1.length} รายการ แสดง ${onlyInA.length} บรรทัดแรก):`);
        for (const item of onlyInA) console.log(`    - ${item}`);
      }
      if (onlyInB.length > 0) {
        console.log(`  onlyInB (${diffAB.onlyIn2.length} รายการ แสดง ${onlyInB.length} บรรทัดแรก):`);
        for (const item of onlyInB) console.log(`    + ${item}`);
      }
    }

    if (diffNoise.onlyIn1.length > 0 || diffNoise.onlyIn2.length > 0) {
      console.log(`\n[compare] noise feature ของมุม ${ANGLES[i].name} (A vs A2):`);
      if (noiseOnlyInA.length > 0) {
        console.log(`  noiseOnlyInA (${diffNoise.onlyIn1.length} รายการ แสดง ${noiseOnlyInA.length} บรรทัดแรก):`);
        for (const item of noiseOnlyInA) console.log(`    - ${item}`);
      }
      if (noiseOnlyInA2.length > 0) {
        console.log(`  noiseOnlyInA2 (${diffNoise.onlyIn2.length} รายการ แสดง ${noiseOnlyInA2.length} บรรทัดแรก):`);
        for (const item of noiseOnlyInA2) console.log(`    + ${item}`);
      }
    }

    // ตรวจสอบความเหมือนกรณี EXPECT_SAME=1 โดยผ่อนปรน feature ที่ไม่นิ่งตาม noise ระหว่าง A กับ A2
    let angleMismatch = false;
    const diffMessages = [];

    const noiseSet = new Set([...diffNoise.onlyIn1, ...diffNoise.onlyIn2]);
    const unexplainedInA = diffAB.onlyIn1.filter((f) => !noiseSet.has(f));
    const unexplainedInB = diffAB.onlyIn2.filter((f) => !noiseSet.has(f));
    const maxAllowedFeatureNoise = Math.max(diffNoise.onlyIn1.length, diffNoise.onlyIn2.length);

    if (Math.abs(aData.features - bData.features) > maxAllowedFeatureNoise) {
      angleMismatch = true;
      diffMessages.push(`feature รวมต่างกัน (A=${aData.features}, B=${bData.features})`);
    }
    if (Math.abs(aData.thaiSymbols - bData.thaiSymbols) > maxAllowedFeatureNoise) {
      angleMismatch = true;
      diffMessages.push(`ชื่อภาษาไทยต่างกัน (A=${aData.thaiSymbols}, B=${bData.thaiSymbols})`);
    }
    if (unexplainedInA.length > 0 || unexplainedInB.length > 0) {
      angleMismatch = true;
      diffMessages.push(`feature ต่างนอกเหนือจาก noise (unexplainedInA=${unexplainedInA.length}, unexplainedInB=${unexplainedInB.length})`);
    }

    // เทียบ layer ย่อย
    const allLayers = new Set([
      ...Object.keys(aData.bySourceLayer),
      ...Object.keys(bData.bySourceLayer),
    ]);
    for (const l of allLayers) {
      const cA = aData.bySourceLayer[l] || 0;
      const cB = bData.bySourceLayer[l] || 0;
      if (Math.abs(cA - cB) > maxAllowedFeatureNoise) {
        angleMismatch = true;
        diffMessages.push(`layer "${l}" ต่างกัน (A=${cA}, B=${cB})`);
      }
    }

    const maxAllowedPixelDiff = Math.max(2 * noisePercent, 0.2);
    if (pixelDiffPercent > maxAllowedPixelDiff) {
      angleMismatch = true;
      diffMessages.push(`pixel ต่าง ${pixelDiffPercent}% > เกณฑ์สูงสุด ${maxAllowedPixelDiff.toFixed(4)}%`);
    }

    if (angleMismatch) {
      hasSameViolation = true;
      violationReasons.push(`[${ANGLES[i].name}] ${diffMessages.join('; ')}`);
    }

    comparisonRows.push({
      angle: ANGLES[i].name,
      zoom: ANGLES[i].zoom,
      center: ANGLES[i].center,
      featuresA: aData.features,
      featuresA2: a2Data.features,
      featuresB: bData.features,
      bySourceLayerA: aData.bySourceLayer,
      bySourceLayerA2: a2Data.bySourceLayer,
      bySourceLayerB: bData.bySourceLayer,
      byStyleLayerA: aData.byStyleLayer,
      byStyleLayerA2: a2Data.byStyleLayer,
      byStyleLayerB: bData.byStyleLayer,
      thaiSymbolsA: aData.thaiSymbols,
      thaiSymbolsA2: a2Data.thaiSymbols,
      thaiSymbolsB: bData.thaiSymbols,
      pixelDiffABPercent: pixelDiffPercent,
      noiseAA2Percent: noisePercent,
      onlyInA,
      onlyInB,
      noiseOnlyInA,
      noiseOnlyInA2,
    });
  }

  await diffContext.close();

  // พิมพ์ตารางผลตามที่บรีฟกำหนดเป๊ะ ๆ
  console.log('\n======================================= ตารางผลเปรียบเทียบภาพ =======================================');
  console.log('| มุมกล้อง | feature A | feature B | ชื่อไทย A | ชื่อไทย B | pixel ต่าง A–B (%) | noise A–A2 (%) |');
  console.log('|---|---:|---:|---:|---:|---:|---:|');
  for (const row of comparisonRows) {
    console.log(
      `| ${row.angle.padEnd(10)} | ${String(row.featuresA).padStart(9)} | ${String(row.featuresB).padStart(9)} | ${String(row.thaiSymbolsA).padStart(9)} | ${String(row.thaiSymbolsB).padStart(9)} | ${row.pixelDiffABPercent.toFixed(3).padStart(18)} | ${row.noiseAA2Percent.toFixed(3).padStart(14)} |`
    );
  }
  console.log('====================================================================================================\n');

  // บันทึก JSON
  if (!fs.existsSync(compareDir)) {
    fs.mkdirSync(compareDir, { recursive: true });
  }

  const commitHash = getCommitHash();
  const origWorldStat = fs.statSync(origWorldPath);
  const origRegionStat = fs.statSync(origRegionPath);
  const varWorldStat = fs.statSync(variantWorldPath);
  const varRegionStat = fs.statSync(variantRegionPath);

  const jsonResult = {
    timestamp: new Date().toISOString(),
    commit: commitHash,
    label,
    expectSame,
    environment: {
      browser: browserLabel,
      chromeVersion,
      webglRenderer: webglInfo.renderer,
      webglVendor: webglInfo.vendor,
      isSoftwareRenderer,
      headless: true,
      viewport: { width: 1280, height: 720 },
      files: {
        originalWorld: {
          path: path.relative(repoRoot, origWorldPath).replace(/\\/g, '/'),
          bytes: origWorldStat.size,
        },
        originalRegion: {
          path: path.relative(repoRoot, origRegionPath).replace(/\\/g, '/'),
          bytes: origRegionStat.size,
        },
        variantWorld: {
          path: path.relative(repoRoot, variantWorldPath).replace(/\\/g, '/'),
          bytes: varWorldStat.size,
        },
        variantRegion: {
          path: path.relative(repoRoot, variantRegionPath).replace(/\\/g, '/'),
          bytes: varRegionStat.size,
        },
      },
    },
    angles: comparisonRows.map((r) => ({
      name: r.angle,
      zoom: r.zoom,
      center: r.center,
      featuresA: r.featuresA,
      featuresA2: r.featuresA2,
      featuresB: r.featuresB,
      bySourceLayerA: r.bySourceLayerA,
      bySourceLayerA2: r.bySourceLayerA2,
      bySourceLayerB: r.bySourceLayerB,
      byStyleLayerA: r.byStyleLayerA,
      byStyleLayerA2: r.byStyleLayerA2,
      byStyleLayerB: r.byStyleLayerB,
      thaiSymbolsA: r.thaiSymbolsA,
      thaiSymbolsA2: r.thaiSymbolsA2,
      thaiSymbolsB: r.thaiSymbolsB,
      pixelDiffABPercent: r.pixelDiffABPercent,
      noiseAA2Percent: r.noiseAA2Percent,
      onlyInA: r.onlyInA,
      onlyInB: r.onlyInB,
      noiseOnlyInA: r.noiseOnlyInA,
      noiseOnlyInA2: r.noiseOnlyInA2,
    })),
  };

  const jsonFilePath = path.resolve(compareDir, `${label}.json`);
  fs.writeFileSync(jsonFilePath, JSON.stringify(jsonResult, null, 2), 'utf-8');
  console.log(`[compare] บันทึกผลลัพธ์ลงไฟล์: ${jsonFilePath}`);

  if (expectSame && hasSameViolation) {
    console.error('\n[compare] ล้มเหลว: EXPECT_SAME=1 ตรวจพบความแตกต่างระหว่าง A กับ B:');
    for (const reason of violationReasons) {
      console.error(`  - ${reason}`);
    }
    exitCode = 1;
  } else {
    console.log('[compare] สำเร็จเรียบร้อย');
    exitCode = 0;
  }
} catch (err) {
  console.error(`[compare] เกิดข้อผิดพลาด: ${err.message}`);
  if (err.stack) console.error(err.stack);
  exitCode = 1;
} finally {
  await cleanup();
}

process.exit(exitCode);
