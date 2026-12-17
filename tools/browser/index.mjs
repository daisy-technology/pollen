import fs from 'fs';
import os from 'os';
import path from 'path';

const CHANNELS = ['chrome', 'msedge'];
const ENGINES = ['chromium', 'firefox', 'webkit'];

const MAC_APPS = [
  ['Google Chrome', 'Google Chrome'],
  ['Microsoft Edge', 'Microsoft Edge'],
  ['Brave Browser', 'Brave Browser'],
  ['Chromium', 'Chromium'],
  ['Vivaldi', 'Vivaldi'],
];

const WINDOWS_APPS = [
  ['Google Chrome', 'Google\\Chrome\\Application\\chrome.exe'],
  ['Microsoft Edge', 'Microsoft\\Edge\\Application\\msedge.exe'],
  ['Brave Browser', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'],
  ['Chromium', 'Chromium\\Application\\chrome.exe'],
  ['Vivaldi', 'Vivaldi\\Application\\vivaldi.exe'],
];

const LINUX_APPS = [
  ['Google Chrome', '/opt/google/chrome/chrome'],
  ['Google Chrome', '/usr/bin/google-chrome'],
  ['Microsoft Edge', '/usr/bin/microsoft-edge'],
  ['Brave Browser', '/usr/bin/brave-browser'],
  ['Chromium', '/usr/bin/chromium'],
  ['Chromium', '/usr/bin/chromium-browser'],
  ['Chromium', '/snap/bin/chromium'],
  ['Vivaldi', '/usr/bin/vivaldi'],
];

export function installedCandidates({ platform, env, home }) {
  if (platform === 'darwin') {
    return [path.posix.join('/Applications'), path.posix.join(home, 'Applications')].flatMap((root) =>
      MAC_APPS.map(([name, binary]) => ({ name, executablePath: path.posix.join(root, `${name}.app`, 'Contents', 'MacOS', binary) })),
    );
  }
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
    return WINDOWS_APPS.flatMap(([name, relative]) =>
      roots.map((root) => ({ name, executablePath: path.win32.join(root, relative) })),
    );
  }
  return LINUX_APPS.map(([name, executablePath]) => ({ name, executablePath }));
}

export function resolveBrowser({ env = process.env, platform = process.platform, home = os.homedir(), exists = fs.existsSync, bundledChromiumPath = '' } = {}) {
  const requested = (env.POLLEN_BROWSER || '').trim();

  if (requested) {
    if (CHANNELS.includes(requested)) {
      return { engine: 'chromium', channel: requested, label: requested };
    }
    if (ENGINES.includes(requested)) {
      return { engine: requested, label: `${requested} (Playwright)` };
    }
    if (requested.includes('/') || requested.includes('\\')) {
      if (!exists(requested)) {
        throw new Error(`POLLEN_BROWSER ชี้ไปที่ไฟล์ที่ไม่มีอยู่จริง: ${requested}`);
      }
      return { engine: 'chromium', executablePath: requested, label: requested };
    }
    throw new Error(`ไม่รู้จัก POLLEN_BROWSER=${requested} (ใช้ได้: ${[...CHANNELS, ...ENGINES].join(', ')} หรือ path ของไฟล์โปรแกรม)`);
  }

  const candidates = installedCandidates({ platform, env, home });
  const found = candidates.find((candidate) => exists(candidate.executablePath));
  if (found) {
    return { engine: 'chromium', executablePath: found.executablePath, label: found.name };
  }

  if (bundledChromiumPath && exists(bundledChromiumPath)) {
    return { engine: 'chromium', executablePath: bundledChromiumPath, label: 'Chromium (Playwright)' };
  }

  const tried = [...candidates.map((candidate) => candidate.executablePath), bundledChromiumPath || 'Chromium ของ Playwright'];
  throw new Error(
    `ไม่พบ browser ที่ใช้ได้ ติดตั้ง Chrome, Edge, Brave, Chromium หรือ Vivaldi หรือรัน \`npx playwright-core install chromium\` ใน apps/web แล้วลองใหม่\nตำแหน่งที่ตรวจแล้ว:\n${tried.map((item) => `  - ${item}`).join('\n')}`,
  );
}

export async function launchBrowser(playwright, { headless = true, chromiumArgs = [] } = {}) {
  const pw = playwright.chromium ? playwright : playwright.default;
  let bundledChromiumPath = '';
  try {
    bundledChromiumPath = pw.chromium.executablePath();
  } catch {
    bundledChromiumPath = '';
  }
  const choice = resolveBrowser({ bundledChromiumPath });
  const options = { headless };
  if (choice.engine === 'chromium') {
    options.args = chromiumArgs;
    if (choice.channel) options.channel = choice.channel;
    if (choice.executablePath) options.executablePath = choice.executablePath;
  }
  const browser = await pw[choice.engine].launch(options);
  return { browser, label: choice.label };
}
