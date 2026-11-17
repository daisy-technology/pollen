import { createRequire } from 'module';
import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const webRoot = path.resolve(repoRoot, 'apps/web');
const imgDir = path.resolve(repoRoot, 'docs/img/m2');

if (!fs.existsSync(imgDir)) {
  fs.mkdirSync(imgDir, { recursive: true });
}

const require = createRequire(path.resolve(webRoot, 'package.json'));
const playwrightPath = pathToFileURL(require.resolve('playwright-core')).href;
const pw = await import(playwrightPath);
const chromium = pw.chromium || pw.default.chromium;

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();

const tasks = [
  {
    src: path.resolve(webRoot, 'test-results/compare/aa/bkk-z16-A.png'),
    dest: path.resolve(imgDir, 'bkk-z16-original.jpg'),
  },
  {
    src: path.resolve(webRoot, 'test-results/compare/region-z14/bkk-z16-B.png'),
    dest: path.resolve(imgDir, 'bkk-z16-region-z14.jpg'),
  },
  {
    src: path.resolve(webRoot, 'test-results/compare/region-nobuildings/bkk-z16-B.png'),
    dest: path.resolve(imgDir, 'bkk-z16-region-nobuildings.jpg'),
  },
  {
    src: path.resolve(webRoot, 'test-results/compare/aa/thai-z6-A.png'),
    dest: path.resolve(imgDir, 'thai-z6-original.jpg'),
  },
  {
    src: path.resolve(webRoot, 'test-results/compare/world-z5/thai-z6-B.png'),
    dest: path.resolve(imgDir, 'thai-z6-world-z5.jpg'),
  },
];

let totalBytes = 0;

for (const t of tasks) {
  if (!fs.existsSync(t.src)) {
    throw new Error(`ไม่พบไฟล์ต้นทาง: ${t.src}`);
  }
  const buf = fs.readFileSync(t.src);
  const dataUrl = `data:image/png;base64,${buf.toString('base64')}`;

  const jpegDataUrl = await page.evaluate(async (src) => {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = src;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 960, 540);
    return canvas.toDataURL('image/jpeg', 0.6);
  }, dataUrl);

  const base64Data = jpegDataUrl.replace(/^data:image\/jpeg;base64,/, '');
  const jpegBuf = Buffer.from(base64Data, 'base64');
  fs.writeFileSync(t.dest, jpegBuf);
  totalBytes += jpegBuf.length;
  console.log(`บันทึก ${path.basename(t.dest)} ขนาด ${jpegBuf.length} ไบต์`);
}

await browser.close();
console.log(`ขนาดรวมทั้ง 5 ภาพ: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
