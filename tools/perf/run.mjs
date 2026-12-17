import { createRequire } from 'module';
import { launchBrowser } from '../browser/index.mjs';
import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const webRoot = path.resolve(repoRoot, 'apps/web');
const benchDir = path.resolve(repoRoot, 'bench');
const resultsDir = path.resolve(benchDir, 'results');
const baselineFile = path.resolve(benchDir, 'baseline.json');
const worldFileEnv = process.env.POLLEN_WORLD_FILE;
const worldDataFile = worldFileEnv
  ? (path.isAbsolute(worldFileEnv) ? worldFileEnv : path.resolve(repoRoot, worldFileEnv))
  : path.resolve(repoRoot, 'data/world.pmtiles');

const regionFileEnv = process.env.POLLEN_REGION_FILE;
const regionDataFile = regionFileEnv
  ? (path.isAbsolute(regionFileEnv) ? regionFileEnv : path.resolve(repoRoot, regionFileEnv))
  : path.resolve(repoRoot, 'data/region.pmtiles');

if (!fs.existsSync(worldDataFile)) {
  console.error(`[bench] ไม่พบไฟล์ world: ${worldDataFile}`);
  process.exit(1);
}

if (!fs.existsSync(regionDataFile)) {
  console.error(`[bench] ไม่พบไฟล์ region: ${regionDataFile}`);
  process.exit(1);
}

// โหลด dependencies จาก apps/web
const require = createRequire(path.resolve(webRoot, 'package.json'));
const vitePath = pathToFileURL(require.resolve('vite')).href;
const playwrightPath = pathToFileURL(require.resolve('playwright-core')).href;

const { createServer } = await import(vitePath);
const pw = await import(playwrightPath);

const runsRaw = process.env.RUNS || '5';
const RUNS = Number(runsRaw);
if (!Number.isInteger(RUNS) || RUNS <= 0) {
  console.error(`[bench] ค่า RUNS ไม่ถูกต้อง: "${runsRaw}" — ต้องเป็นจำนวนเต็มบวก (> 0)`);
  process.exit(1);
}

function calcPercentile(arr, p) {
  if (!arr || arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const index = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;
  if (lower === upper) return sorted[lower];
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function calcStats(values) {
  if (!values || values.length === 0) return { median: 0, min: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 !== 0
      ? sorted[mid]
      : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
  return {
    median: typeof median === 'number' ? Number(median.toFixed(2)) : median,
    min: typeof min === 'number' ? Number(min.toFixed(2)) : min,
    max: typeof max === 'number' ? Number(max.toFixed(2)) : max,
  };
}

function getCommitHash() {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: repoRoot }).toString().trim();
  } catch {
    return 'unknown';
  }
}

function isWorkingTreeDirty() {
  try {
    return execSync('git status --porcelain', { cwd: repoRoot }).toString().trim().length > 0;
  } catch {
    return null;
  }
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}

let server;
let browser;

const cleanup = async () => {
  if (browser) {
    try {
      await browser.close();
    } catch {}
    browser = null;
  }
  if (server) {
    try {
      await server.close();
    } catch {}
    server = null;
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
const BENCH_TIMEOUT_MS = 600000; // 10 minutes max
const benchTimer = setTimeout(async () => {
  console.error('[bench] เวลาทดสอบรวมเกิน 10 นาที — กำลังยกเลิก');
  await cleanup();
  process.exit(1);
}, BENCH_TIMEOUT_MS);
benchTimer.unref();

try {
  // 1. เปิด Vite server ด้วย JS API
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
  console.log(`[bench] เริ่ม Vite server ที่ ${baseUrl}`);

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

  console.log(`[bench] browser: ${browserLabel} ${chromeVersion}`);
  console.log(`[bench] WebGL Renderer: ${webglInfo.renderer} (Software: ${isSoftwareRenderer})`);
  console.log(`[bench] กำลังรันการทดสอบจำนวน ${RUNS} รอบ...`);

  const runsData = [];

  for (let r = 1; r <= RUNS; r++) {
    console.log(`\n--- รอบที่ ${r}/${RUNS} ---`);
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const page = await context.newPage();

    // บล็อก external requests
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

    const checkMapErrors = async (scenario) => {
      if (pageErrors.length > 0) {
        throw new Error(`พบข้อผิดพลาดบนหน้าเว็บระหว่าง ${scenario} (รอบที่ ${r}): ${pageErrors.join('; ')}`);
      }
      const mapErrors = await page.evaluate(() => window.__mapErrors || []);
      if (mapErrors.length > 0) {
        throw new Error(`แผนที่ยิงเหตุการณ์ error ระหว่าง ${scenario} (รอบที่ ${r}): ${mapErrors.join('; ')}`);
      }
    };

    // ----------------------------------------------------
    // สถานการณ์ 1: world-cold
    // ----------------------------------------------------
    let bodyError = null;
    let worldRequests = 0;
    let worldBytes = 0;
    const worldPendingBodies = [];

    const onWorldResponse = (response) => {
      if (response.url().includes('/world.pmtiles')) {
        worldRequests++;
        worldPendingBodies.push(
          response.body().then((buf) => {
            worldBytes += buf.length;
          }).catch((err) => {
            bodyError = err;
          })
        );
      }
    };

    page.on('response', onWorldResponse);

    const worldStart = performance.now();
    await page.goto(baseUrl, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__mapReady === true, null, { timeout: 60000 });
    const worldReadyMs = Math.round(performance.now() - worldStart);

    if (fs.existsSync(regionDataFile)) {
      const hasRegion = await page.evaluate(() => {
        return !!(window.__map && window.__map.getSource('region'));
      });
      if (!hasRegion) {
        throw new Error(`[bench] รอบที่ ${r}: คาดว่ามีไฟล์ region (${path.relative(repoRoot, regionDataFile)}) แต่ไม่พบ source "region" บนแผนที่`);
      }
    }

    await Promise.all(worldPendingBodies);
    page.off('response', onWorldResponse);

    if (bodyError) {
      throw new Error(`อ่าน response body ของ world.pmtiles ล้มเหลว: ${bodyError.message}`);
    }

    const worldFeatureCount = await page.evaluate(() => {
      const map = window.__map;
      if (!map) return 0;
      return map.queryRenderedFeatures().length;
    });
    if (worldFeatureCount <= 0) {
      throw new Error(`ไม่พบ feature ใด ๆ ถูกวาดในมุมมอง world-cold (รอบที่ ${r})`);
    }

    await checkMapErrors('world-cold');

    console.log(`  [world-cold]   ready: ${worldReadyMs} ms | reqs: ${worldRequests} | bytes: ${formatBytes(worldBytes)}`);

    // ----------------------------------------------------
    // สถานการณ์ 2: bangkok-jump
    // ----------------------------------------------------
    let regionRequests = 0;
    let regionBytes = 0;
    const regionPendingBodies = [];

    const onRegionResponse = (response) => {
      if (response.url().includes('/region.pmtiles')) {
        regionRequests++;
        regionPendingBodies.push(
          response.body().then((buf) => {
            regionBytes += buf.length;
          }).catch((err) => {
            bodyError = err;
          })
        );
      }
    };

    page.on('response', onRegionResponse);

    const jumpStart = performance.now();
    await page.evaluate(() => {
      return new Promise((resolve, reject) => {
        const map = window.__map;
        if (!map) {
          reject(new Error('ไม่พบ window.__map'));
          return;
        }
        const timer = setTimeout(() => {
          map.off('idle', onIdle);
          reject(new Error('หมดเวลา (30 วินาที) รอเหตุการณ์ idle สำหรับ bangkok-jump'));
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
    const bangkokIdleMs = Math.round(performance.now() - jumpStart);

    await Promise.all(regionPendingBodies);
    page.off('response', onRegionResponse);

    if (bodyError) {
      throw new Error(`อ่าน response body ของ region.pmtiles ล้มเหลว: ${bodyError.message}`);
    }

    const bangkokRegionFeatures = await page.evaluate(() => {
      const map = window.__map;
      if (!map) return 0;
      return map.queryRenderedFeatures().filter((f) => f.source === 'region').length;
    });
    if (bangkokRegionFeatures <= 0) {
      throw new Error(`ไม่พบ feature ใด ๆ จาก source "region" ถูกวาดในมุมมอง bangkok-jump (รอบที่ ${r})`);
    }

    await checkMapErrors('bangkok-jump');

    console.log(`  [bangkok-jump] idle: ${bangkokIdleMs} ms | reqs: ${regionRequests} | bytes: ${formatBytes(regionBytes)}`);

    // ----------------------------------------------------
    // สถานการณ์ 3: pan-zoom
    // ----------------------------------------------------
    // ตั้งค่าเริ่มต้นที่กรุงเทพฯ zoom 11
    await page.evaluate(() => {
      return new Promise((resolve, reject) => {
        const map = window.__map;
        if (!map) {
          reject(new Error('ไม่พบ window.__map'));
          return;
        }
        const timer = setTimeout(() => {
          map.off('idle', onIdle);
          reject(new Error('หมดเวลา (30 วินาที) รอเหตุการณ์ idle ก่อนเริ่ม pan-zoom'));
        }, 30000);
        function onIdle() {
          clearTimeout(timer);
          resolve();
        }
        map.once('idle', onIdle);
        map.jumpTo({
          center: [100.45, 13.72],
          zoom: 11,
        });
      });
    });

    await page.waitForTimeout(200);

    const frameDeltas = await page.evaluate(() => {
      return new Promise((resolve) => {
        const map = window.__map;
        if (!map) {
          resolve([]);
          return;
        }
        const deltas = [];
        let lastTime = 0;
        let animId = null;
        let isMeasuring = true;

        function onFrame(now) {
          if (!isMeasuring) return;
          if (lastTime > 0) {
            deltas.push(now - lastTime);
          }
          lastTime = now;
          animId = requestAnimationFrame(onFrame);
        }

        animId = requestAnimationFrame(onFrame);

        function cleanupAnim() {
          isMeasuring = false;
          if (animId) cancelAnimationFrame(animId);
        }

        const timer = setTimeout(() => {
          cleanupAnim();
          map.off('moveend', onMoveEnd);
          resolve(deltas);
        }, 9000);

        function onMoveEnd() {
          clearTimeout(timer);
          cleanupAnim();
          resolve(deltas);
        }

        map.once('moveend', onMoveEnd);

        map.easeTo({
          center: [100.56, 13.78],
          zoom: 14,
          duration: 8000,
          easing: (t) => t,
        });
      });
    });

    // รอ idle (มี timeout) ก่อนตรวจ feature และ error ครั้งสุดท้าย
    await page.evaluate(() => {
      return new Promise((resolve, reject) => {
        const map = window.__map;
        if (!map) return reject(new Error('ไม่พบ window.__map หลัง pan-zoom'));
        if (map.loaded() && map.areTilesLoaded()) {
          return resolve();
        }
        const timer = setTimeout(() => {
          map.off('idle', onIdle);
          reject(new Error('หมดเวลา (30 วินาที) รอเหตุการณ์ idle หลัง pan-zoom'));
        }, 30000);
        function onIdle() {
          clearTimeout(timer);
          resolve();
        }
        map.once('idle', onIdle);
      });
    });

    if (fs.existsSync(regionDataFile)) {
      const hasRegionAfterPan = await page.evaluate(() => {
        return !!(window.__map && window.__map.getSource('region'));
      });
      if (!hasRegionAfterPan) {
        throw new Error(`[bench] รอบที่ ${r}: คาดว่ามีไฟล์ region แต่ไม่พบ source "region" บนแผนที่หลัง pan-zoom`);
      }
    }

    const panZoomFeatures = await page.evaluate(() => {
      const map = window.__map;
      if (!map) return 0;
      return map.queryRenderedFeatures().length;
    });
    if (panZoomFeatures <= 0) {
      throw new Error(`ไม่พบ feature ใด ๆ ถูกวาดในมุมมอง pan-zoom (รอบที่ ${r})`);
    }
    if (frameDeltas.length === 0) {
      throw new Error(`ไม่พบ frame interval ที่วัดได้ใน pan-zoom (รอบที่ ${r})`);
    }

    const panZoomP50 = Number(calcPercentile(frameDeltas, 50).toFixed(2));
    const panZoomP95 = Number(calcPercentile(frameDeltas, 95).toFixed(2));
    const panZoomJank = frameDeltas.filter((d) => d > 33).length;

    await checkMapErrors('pan-zoom');

    console.log(`  [pan-zoom]     p50: ${panZoomP50} ms | p95: ${panZoomP95} ms | jank (>33ms): ${panZoomJank} | frames: ${frameDeltas.length}`);

    runsData.push({
      run: r,
      worldCold: {
        readyMs: worldReadyMs,
        requests: worldRequests,
        bytes: worldBytes,
      },
      bangkokJump: {
        idleMs: bangkokIdleMs,
        requests: regionRequests,
        bytes: regionBytes,
      },
      panZoom: {
        p50Ms: panZoomP50,
        p95Ms: panZoomP95,
        jankCount: panZoomJank,
        totalFrames: frameDeltas.length,
      },
    });

    await context.close();
  }

  // คำนวณค่าสรุป (Summary)
  const summary = {
    worldColdReadyMs: calcStats(runsData.map((d) => d.worldCold.readyMs)),
    worldColdRequests: calcStats(runsData.map((d) => d.worldCold.requests)),
    worldColdBytes: calcStats(runsData.map((d) => d.worldCold.bytes)),
    bangkokJumpIdleMs: calcStats(runsData.map((d) => d.bangkokJump.idleMs)),
    bangkokJumpRequests: calcStats(runsData.map((d) => d.bangkokJump.requests)),
    bangkokJumpBytes: calcStats(runsData.map((d) => d.bangkokJump.bytes)),
    panZoomP50Ms: calcStats(runsData.map((d) => d.panZoom.p50Ms)),
    panZoomP95Ms: calcStats(runsData.map((d) => d.panZoom.p95Ms)),
    panZoomJankCount: calcStats(runsData.map((d) => d.panZoom.jankCount)),
  };

  const commitHash = getCommitHash();
  const commitDirty = isWorkingTreeDirty();
  const worldFileStat = fs.statSync(worldDataFile);
  const regionFileStat = fs.statSync(regionDataFile);
  const now = new Date();

  const pad = (n) => String(n).padStart(2, '0');
  const timestampStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;

  const benchLabel = process.env.BENCH_LABEL ? process.env.BENCH_LABEL.trim() : '';
  const resultFileName = benchLabel
    ? `${timestampStr}_${benchLabel}.json`
    : `${timestampStr}.json`;

  const resultData = {
    timestamp: now.toISOString(),
    commit: commitHash,
    commitDirty,
    label: benchLabel || undefined,
    environment: {
      browser: browserLabel,
      chromeVersion,
      webglRenderer: webglInfo.renderer,
      webglVendor: webglInfo.vendor,
      isSoftwareRenderer,
      headless: true,
      viewport: { width: 1280, height: 720 },
      cacheMode: 'cold browser context per run (IndexedDB/HTTP cache empty on start; shared local loopback Vite server)',
      files: {
        worldPmtilesPath: path.relative(repoRoot, worldDataFile).replace(/\\/g, '/'),
        worldPmtilesBytes: worldFileStat.size,
        regionPmtilesPath: path.relative(repoRoot, regionDataFile).replace(/\\/g, '/'),
        regionPmtilesBytes: regionFileStat.size,
      },
    },
    runsCount: RUNS,
    runs: runsData,
    summary,
  };

  if (!fs.existsSync(resultsDir)) {
    fs.mkdirSync(resultsDir, { recursive: true });
  }

  const resultFilePath = path.resolve(resultsDir, resultFileName);
  fs.writeFileSync(resultFilePath, JSON.stringify(resultData, null, 2), 'utf-8');
  console.log(`\n[bench] บันทึกผลลัพธ์ที่: ${resultFilePath}`);

  const hasBaseline = fs.existsSync(baselineFile);
  let baselineData = null;

  if (!hasBaseline) {
    fs.writeFileSync(baselineFile, JSON.stringify(resultData, null, 2), 'utf-8');
    console.log(`[bench] ไม่พบ baseline — บันทึกผลรอบนี้เป็น baseline เริ่มต้นที่: ${baselineFile}`);
  } else {
    try {
      baselineData = JSON.parse(fs.readFileSync(baselineFile, 'utf-8'));
      console.log(`[bench] พบ baseline เดิมที่: ${baselineFile} (เปรียบเทียบโดยไม่เขียนทับ)`);
    } catch (e) {
      console.warn(`[bench] ไม่สามารถอ่าน baseline.json ได้: ${e.message}`);
    }
  }

  // พิมพ์ตารางสรุป
  console.log('\n============================== ตารางสรุปผลการทดสอบ ==============================');
  console.log(`สภาพแวดล้อม: ${browserLabel} ${chromeVersion} | WebGL: ${webglInfo.renderer}`);
  console.log(`ขนาดไฟล์: world.pmtiles (${formatBytes(worldFileStat.size)}, ${path.relative(repoRoot, worldDataFile).replace(/\\/g, '/')}) | region.pmtiles (${formatBytes(regionFileStat.size)}, ${path.relative(repoRoot, regionDataFile).replace(/\\/g, '/')})`);
  if (benchLabel) {
    console.log(`Label: ${benchLabel}`);
  }
  console.log(`จำนวนรอบ: ${RUNS} รอบ | Commit: ${commitHash}${commitDirty ? ' (dirty)' : ''}`);
  console.log('---------------------------------------------------------------------------------');

  const metricDefs = [
    { key: 'worldColdReadyMs', label: 'world-cold: ready time (ms)', unit: 'ms' },
    { key: 'worldColdRequests', label: 'world-cold: requests (world.pmtiles)', unit: '' },
    { key: 'worldColdBytes', label: 'world-cold: bytes (world.pmtiles)', unit: 'bytes' },
    { key: 'bangkokJumpIdleMs', label: 'bangkok-jump: idle time (ms)', unit: 'ms' },
    { key: 'bangkokJumpRequests', label: 'bangkok-jump: requests (region.pmtiles)', unit: '' },
    { key: 'bangkokJumpBytes', label: 'bangkok-jump: bytes (region.pmtiles)', unit: 'bytes' },
    { key: 'panZoomP50Ms', label: 'pan-zoom: frame interval p50 (ms)', unit: 'ms' },
    { key: 'panZoomP95Ms', label: 'pan-zoom: frame interval p95 (ms)', unit: 'ms' },
    { key: 'panZoomJankCount', label: 'pan-zoom: jank frames (>33ms)', unit: 'frames' },
  ];

  if (!hasBaseline || !baselineData) {
    const tableData = metricDefs.map((m) => {
      const s = summary[m.key];
      return {
        'Metric': m.label,
        'Median': s.median,
        'Min': s.min,
        'Max': s.max,
      };
    });
    console.table(tableData);
  } else {
    const tableData = metricDefs.map((m) => {
      const curr = summary[m.key];
      const base = baselineData.summary?.[m.key];
      let diffStr = 'N/A';
      if (base && typeof base.median === 'number' && base.median !== 0) {
        const diffPercent = ((curr.median - base.median) / base.median) * 100;
        const sign = diffPercent > 0 ? '+' : '';
        diffStr = `${sign}${diffPercent.toFixed(1)}%`;
      } else if (base && base.median === 0 && curr.median === 0) {
        diffStr = '0.0%';
      }

      return {
        'Metric': m.label,
        'Baseline': base ? base.median : 'N/A',
        'Current': curr.median,
        'Diff (%)': diffStr,
        'Min': curr.min,
        'Max': curr.max,
      };
    });
    console.table(tableData);
  }
  console.log('=================================================================================\n');

  clearTimeout(benchTimer);
} catch (err) {
  console.error(`[bench] เกิดข้อผิดพลาด: ${err.message}`);
  if (err.stack) console.error(err.stack);
  exitCode = 1;
} finally {
  await cleanup();
}

process.exit(exitCode);
