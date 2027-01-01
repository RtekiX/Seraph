import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const URL = 'http://127.0.0.1:3131';

async function isUp() {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 600);
  try {
    const r = await fetch(`${URL}/api/state`, { signal: ac.signal });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

function openBrowser() {
  spawn('cmd', ['/c', 'start', '', URL], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}

async function main() {
  if (!(await isUp())) {
    const child = spawn(process.execPath, [path.join(__dirname, 'server.mjs')], {
      cwd: __dirname,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();

    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 150));
      if (await isUp()) break;
    }
  }
  openBrowser();
}

main();
