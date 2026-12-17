import assert from 'node:assert/strict';
import { resolveBrowser } from './index.mjs';

const mac = { platform: 'darwin', home: '/Users/dev', env: {} };
const only = (...paths) => (candidate) => paths.includes(candidate);

const cases = [
  ['T-1 มี Chrome ใช้ Chrome', () => {
    const choice = resolveBrowser({ ...mac, exists: only('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser') });
    assert.equal(choice.label, 'Google Chrome');
  }],
  ['T-2 มีแค่ Brave ใช้ Brave', () => {
    const brave = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
    const choice = resolveBrowser({ ...mac, exists: only(brave) });
    assert.deepEqual(choice, { engine: 'chromium', executablePath: brave, label: 'Brave Browser' });
  }],
  ['T-2b Brave ใต้ ~/Applications', () => {
    const brave = '/Users/dev/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
    assert.equal(resolveBrowser({ ...mac, exists: only(brave) }).executablePath, brave);
  }],
  ['T-3 ไม่มีอะไรเลย ใช้ Chromium ของ Playwright', () => {
    const bundled = '/cache/chromium-1/chrome';
    const choice = resolveBrowser({ ...mac, exists: only(bundled), bundledChromiumPath: bundled });
    assert.equal(choice.label, 'Chromium (Playwright)');
  }],
  ['T-3b ไม่มีแม้แต่ Chromium ของ Playwright บอกตำแหน่งที่ตรวจแล้ว', () => {
    assert.throws(() => resolveBrowser({ ...mac, exists: () => false }), /ตำแหน่งที่ตรวจแล้ว[\s\S]*Brave Browser/);
  }],
  ['T-4 POLLEN_BROWSER=firefox', () => {
    assert.deepEqual(resolveBrowser({ ...mac, env: { POLLEN_BROWSER: 'firefox' }, exists: () => false }), { engine: 'firefox', label: 'firefox (Playwright)' });
  }],
  ['T-4b POLLEN_BROWSER=msedge เป็น channel', () => {
    assert.equal(resolveBrowser({ ...mac, env: { POLLEN_BROWSER: 'msedge' }, exists: () => false }).channel, 'msedge');
  }],
  ['T-4c POLLEN_BROWSER ชนะ browser ที่ติดตั้ง', () => {
    const choice = resolveBrowser({ ...mac, env: { POLLEN_BROWSER: 'webkit' }, exists: () => true });
    assert.equal(choice.engine, 'webkit');
  }],
  ['T-5 POLLEN_BROWSER เป็น path ที่ไม่มีจริง', () => {
    assert.throws(() => resolveBrowser({ ...mac, env: { POLLEN_BROWSER: '/nope/brave' }, exists: () => false }), /\/nope\/brave/);
  }],
  ['T-5b POLLEN_BROWSER เป็น path ที่มีจริง', () => {
    const choice = resolveBrowser({ ...mac, env: { POLLEN_BROWSER: '/opt/x/brave' }, exists: only('/opt/x/brave') });
    assert.equal(choice.executablePath, '/opt/x/brave');
  }],
  ['T-6 POLLEN_BROWSER ค่าที่ไม่รู้จัก', () => {
    assert.throws(() => resolveBrowser({ ...mac, env: { POLLEN_BROWSER: 'safari' }, exists: () => true }), /ใช้ได้: chrome, msedge, chromium, firefox, webkit/);
  }],
  ['T-7 Windows มี Brave ใต้ LOCALAPPDATA', () => {
    const env = { PROGRAMFILES: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local' };
    const brave = 'C:\\Users\\dev\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
    const choice = resolveBrowser({ platform: 'win32', home: 'C:\\Users\\dev', env, exists: only(brave) });
    assert.equal(choice.executablePath, brave);
  }],
  ['T-7b Linux มี chromium-browser', () => {
    const choice = resolveBrowser({ platform: 'linux', home: '/home/dev', env: {}, exists: only('/usr/bin/chromium-browser') });
    assert.equal(choice.label, 'Chromium');
  }],
];

let failed = 0;
for (const [name, run] of cases) {
  try {
    run();
    console.log(`ผ่าน ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`ไม่ผ่าน ${name}: ${error.message}`);
  }
}
if (failed) process.exit(1);
console.log(`ตัวเลือก browser ผ่านครบ ${cases.length} กรณี`);
