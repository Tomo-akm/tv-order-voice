// TV Order Voice — Desktop watcher (prototype v0.1)
//
// Connects to TradingView Desktop over CDP (launch the app with
// --remote-debugging-port=9222; start-tv-voice.ps1 does that), injects
// inject.js into every page target, and plays the same WAV clips as the
// Chrome extension when the injected script reports an event through
// the __tvovPlay binding. Events are appended to watcher.log.
//
// Usage: node watcher.mjs [--selftest]

import { readFileSync, appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const PORT = 9222;
const SELFTEST = process.argv.includes('--selftest');

const settings = JSON.parse(readFileSync(join(DIR, 'settings.json'), 'utf8'));
const injectSource =
  'window.__TVOV_SETTINGS__ = ' + JSON.stringify(settings) + ';\n' +
  readFileSync(join(DIR, 'inject.js'), 'utf8');

function log(line) {
  const msg = `[${new Date().toISOString()}] ${line}`;
  console.log(msg);
  try { appendFileSync(join(DIR, 'watcher.log'), msg + '\n'); } catch { /* ignore */ }
}

function playSound(kind) {
  const file = kind === 'order-filled'
    ? `order-filled-${settings.filled === '2' ? '2' : '1'}.wav`
    : `${kind}.wav`;
  const path = join(DIR, 'sounds', file);
  log(`PLAY ${kind} -> ${file}`);
  const ps = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `(New-Object Media.SoundPlayer '${path.replace(/'/g, "''")}').PlaySync()`
  ], { detached: true, stdio: 'ignore', windowsHide: true });
  ps.unref();
}

// ---- minimal CDP client over the global WebSocket ----
class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 0;
    this.pending = new Map();
    this.onBinding = null;
    this.ws.addEventListener('message', (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
      } else if (m.method === 'Runtime.bindingCalled' && this.onBinding) {
        this.onBinding(m.params.name, m.params.payload);
      }
    });
  }
  ready() {
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
  }
  call(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  get closed() { return this.ws.readyState >= 2; }
}

const sessions = new Map(); // targetId -> Cdp
let selftestState = SELFTEST ? 'pending' : 'off';

async function attach(target) {
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.ready();
  cdp.onBinding = (name, payload) => {
    let data = {};
    try { data = JSON.parse(payload); } catch { /* ignore */ }
    if (name === '__tvovPlay' && data.kind) {
      playSound(data.kind);
      if (selftestState === 'awaiting' && data.kind === 'order-filled') {
        selftestState = 'done';
        log('SELFTEST PASS: fake toast produced an order-filled play');
      }
    } else if (name === '__tvovLog') {
      log(`PAGE ${JSON.stringify(data)}`);
    }
  };
  await cdp.call('Runtime.enable');
  await cdp.call('Runtime.addBinding', { name: '__tvovPlay' });
  await cdp.call('Runtime.addBinding', { name: '__tvovLog' });
  await cdp.call('Page.enable');
  await cdp.call('Page.addScriptToEvaluateOnNewDocument', { source: injectSource });
  await cdp.call('Runtime.evaluate', { expression: injectSource, returnByValue: true });
  sessions.set(target.id, cdp);
  log(`attached: ${target.id} ${String(target.title || '').slice(0, 60)}`);
  if (selftestState === 'pending') {
    selftestState = 'awaiting';
    const fake = `(() => {
      const wrap = document.createElement('div');
      wrap.setAttribute('role', 'log');
      wrap.innerHTML = '<div class="toastGroup-test"><ul><li class="item-test">' +
        '<div class="header-test"><span>Market order executed on </span></div>' +
        '<div>Buy 1 at 3,655.310</div></li></ul></div>';
      document.body.appendChild(wrap);
      setTimeout(() => wrap.remove(), 3000);
      return 'fake toast inserted';
    })()`;
    setTimeout(() => {
      cdp.call('Runtime.evaluate', { expression: fake, returnByValue: true })
        .then(() => log('SELFTEST: fake toast inserted'))
        .catch((e) => log('SELFTEST insert failed: ' + e.message));
    }, 1500);
    setTimeout(() => {
      if (selftestState === 'awaiting') log('SELFTEST FAIL: no play within timeout');
    }, 12000);
  }
}

async function loop() {
  for (;;) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await res.json();
      for (const t of targets) {
        if (t.type !== 'page' || !t.webSocketDebuggerUrl) continue;
        const existing = sessions.get(t.id);
        if (existing && !existing.closed) continue;
        if (existing) sessions.delete(t.id);
        try { await attach(t); } catch (e) { log(`attach failed ${t.id}: ${e.message}`); }
      }
      for (const [id, cdp] of sessions) {
        if (cdp.closed) { sessions.delete(id); log(`detached: ${id}`); }
      }
    } catch {
      // CDP endpoint not up yet (app not started / restarting) — retry quietly.
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

log(`watcher started (port ${PORT}, selftest=${SELFTEST})`);
loop();
