#!/usr/bin/env node
/* hosted_browser_check.mjs — the hosted pack path proven in a REAL
 * BROWSER, which is the only place the Dec 9 failure could happen:
 * Node's fetch does not enforce CORS, so hosted_live_check.mjs
 * passed while every browser refused the old github.com download
 * route. This check drives the actual Load pack button, with the
 * hosted source selected and no files picked, in headless Chromium,
 * on a page served from a local directory under a throwaway https
 * origin (CDP Fetch interception fulfils the page's own files from
 * this repository; every other request goes to the real network).
 *
 * Mode A (the live route, nothing about GitHub intercepted):
 * the manifest and tokenizer stages must complete same-origin, the
 * GitHub API release index must resolve, and the first shard fetch
 * must be refused by the browser with the documented CORS error
 * (MissingAllowOriginHeader on the release-storage payload hop),
 * ending at a status line that names the missing
 * Access-Control-Allow-Origin header. That refusal is the expected
 * result today: it is GitHub's hosting policy, not a loader defect
 * (shards/HOSTING.md, "Browser CORS diagnosis").
 *
 * Mode B (the machinery, bytes reachable): the API index and the
 * asset host are fulfilled locally with the release's real shard
 * bytes (TPW_SHARDS_DIR, default ~/workspace/bench-tmp/qwen3-web/
 * shards-qwen25), simulating exactly the CORS-clean asset host the
 * route needs. The same unmodified page code must then download,
 * verify, assemble and bind the pack, genInit must accept it, and
 * a bounded chat act is attempted through the page's own dispatch
 * (its completion is reported, not required: sampled decode speed
 * is a separate, known wall). Skipped, loudly, when the shard
 * bytes are not on disk.
 *
 * Bench accommodations, none of which touch what is proven: the
 * bench Chromium requires the Hatch WebGL domain-policy switches
 * at startup (an all-origins policy file is written to a temp dir);
 * the bench egress proxy is chained through a local CONNECT relay
 * built from the https_proxy environment variable, with certificate
 * errors ignored because that proxy intercepts TLS with a private
 * CA this Chromium does not trust. CORS enforcement is independent
 * of both and remains fully in force (Mode A is the proof of that).
 *
 * Usage: node engine-wasm/test/hosted_browser_check.mjs
 * Exit 0 = Mode A held, and Mode B held or was skipped for missing
 * local shard bytes.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(DIR, '..', '..');
const CHROME = process.env.TPW_CHROME || '/opt/meta-chromium/chrome';
const SHARDS_DIR = process.env.TPW_SHARDS_DIR
  || path.join(os.homedir(), 'workspace', 'bench-tmp', 'qwen3-web', 'shards-qwen25');
const ORIGIN = 'https://tensorpets-proof.invalid';
const ASSET_HOST = 'https://assets.tensorpets-proof.invalid';
const SHOT_DIR = path.join(os.tmpdir(), 'tpw-browser-check');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(ok, label) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + label);
  if (!ok) failures++;
}

/* ---------------- bench plumbing: policy file + egress relay ---------------- */
async function policySwitches() {
  const dir = path.join(os.tmpdir(), 'tpw-browser-check');
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, 'webgl-policy.txt');
  const body = 'hatch-webgl-all-origins-v1\n';
  await writeFile(file, body);
  const sha = createHash('sha256').update(body).digest('hex');
  return ['--hatch-webgl-allowed-domains-file=' + file,
    '--hatch-webgl-allowed-domains-sha256=' + sha];
}

async function startRelay() {
  const raw = process.env.https_proxy || process.env.HTTPS_PROXY;
  if (!raw) return null;
  const UP = new URL(raw);
  const AUTH = 'Basic ' + Buffer.from(
    decodeURIComponent(UP.username) + ':' + decodeURIComponent(UP.password)).toString('base64');
  const server = net.createServer((client) => {
    let buf = Buffer.alloc(0);
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1) return;
      client.off('data', onData);
      const m = buf.slice(0, idx).toString('latin1').match(/^CONNECT\s+(\S+)\s+HTTP\/1\.1/i);
      if (!m) { client.end('HTTP/1.1 405\r\n\r\n'); return; }
      const target = m[1];
      const rest = buf.slice(idx + 4);
      const up = net.connect(Number(UP.port), UP.hostname, () => {
        up.write('CONNECT ' + target + ' HTTP/1.1\r\nHost: ' + target
          + '\r\nProxy-Authorization: ' + AUTH + '\r\nProxy-Connection: keep-alive\r\n\r\n');
      });
      let ubuf = Buffer.alloc(0);
      const onU = (ud) => {
        ubuf = Buffer.concat([ubuf, ud]);
        const uidx = ubuf.indexOf('\r\n\r\n');
        if (uidx === -1) return;
        up.off('data', onU);
        if (!/ 200 /.test(ubuf.slice(0, uidx).toString('latin1'))) {
          client.end('HTTP/1.1 502\r\n\r\n'); up.destroy(); return;
        }
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        const urest = ubuf.slice(uidx + 4);
        if (urest.length) client.write(urest);
        if (rest.length) up.write(rest);
        client.pipe(up); up.pipe(client);
      };
      up.on('data', onU);
      up.on('error', () => client.destroy());
      client.on('error', () => up.destroy());
    };
    client.on('data', onData);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, url: 'http://127.0.0.1:' + server.address().port };
}

/* ---------------- the CDP session ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
};

async function launch({ modeB }) {
  const port = 9500 + Math.floor(Math.random() * 400);
  const relay = await startRelay();
  const args = [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--mute-audio',
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + path.join(os.tmpdir(), 'tpw-browser-check', 'profile-' + Date.now()),
    '--window-size=1400,1000',
    ...(await policySwitches()),
    ...(relay ? ['--proxy-server=' + relay.url, '--ignore-certificate-errors'] : ['--no-proxy-server']),
    ORIGIN + '/web/',
  ];
  const chrome = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let chromeErr = '';
  chrome.stderr.on('data', (d) => { chromeErr += d; });
  let wsUrl;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      const page = list.find((t) => t.type === 'page');
      if (page) wsUrl = page.webSocketDebuggerUrl;
    } catch {}
    await sleep(300);
  }
  if (!wsUrl) throw new Error('no page target; chrome stderr tail: ' + chromeErr.slice(-400));

  let seq = 0; const pending = new Map();
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let sessionId;
  const netLog = [];
  const rawSend = (method, params) => ws.send(JSON.stringify({ id: ++seq, method, params, sessionId }));

  const manifest = JSON.parse(readFileSync(path.join(REPO, 'shards', 'manifests', '5ffe91cf6e137a3d.manifest.json'), 'utf8'));
  const syntheticIndex = {
    tag_name: 'weights-qwen2.5-1.5b-u4-v1',
    assets: manifest.shards.map((s) => ({ name: s.file, url: ASSET_HOST + '/' + s.file })),
  };
  async function fulfill(params, code, type, body, corsClean) {
    const headers = [{ name: 'Content-Type', value: type }];
    /* A fulfilled response still passes through the browser's CORS
     * checks for fetch(). The two cross-origin stand-ins must send
     * the header their real counterparts are defined by here: the
     * real api.github.com sends Access-Control-Allow-Origin: *,
     * and the Mode B asset host is by construction the CORS-clean
     * mirror whose absence Mode A documents. */
    if (corsClean) headers.push({ name: 'Access-Control-Allow-Origin', value: '*' });
    rawSend('Fetch.fulfillRequest', {
      requestId: params.requestId, responseCode: code,
      responseHeaders: headers,
      body: (Buffer.isBuffer(body) ? body : Buffer.from(body)).toString('base64'),
    });
  }
  async function onPaused(params) {
    const url = params.request.url;
    try {
      if (modeB && url.startsWith(ASSET_HOST + '/')) {
        const name = decodeURIComponent(url.slice(ASSET_HOST.length + 1));
        const file = path.join(SHARDS_DIR, name);
        if (!file.startsWith(SHARDS_DIR) || !existsSync(file)) return fulfill(params, 404, 'text/plain', 'no local shard', true);
        return fulfill(params, 200, 'application/octet-stream', await readFile(file), true);
      }
      if (modeB && url.includes('api.github.com/repos/wetwaferworks/TensorBeing-Web/releases/tags/')) {
        return fulfill(params, 200, 'application/json', JSON.stringify(syntheticIndex), true);
      }
      if (url.startsWith(ORIGIN + '/')) {
        let rel = decodeURIComponent(new URL(url).pathname);
        if (rel.endsWith('/')) rel += 'index.html';
        const file = path.join(REPO, rel);
        if (!file.startsWith(REPO) || !existsSync(file)) return fulfill(params, 404, 'text/plain', 'not found: ' + rel);
        return fulfill(params, 200, MIME[path.extname(file)] || 'application/octet-stream', await readFile(file));
      }
      rawSend('Fetch.continueRequest', { requestId: params.requestId });
    } catch (e) {
      rawSend('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' });
    }
  }
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    } else if (m.method === 'Fetch.requestPaused') {
      onPaused(m.params).catch(() => {});
    } else if (m.method === 'Network.loadingFailed' || m.method === 'Network.responseReceived') {
      const p = m.params || {};
      const u = (p.response && p.response.url) || '';
      if (/github/.test(u) || m.method === 'Network.loadingFailed') {
        netLog.push({ method: m.method, url: u.slice(0, 100),
          status: p.response && p.response.status,
          errorText: p.errorText, cors: p.corsErrorStatus && p.corsErrorStatus.corsError });
      }
    }
  };
  function send(method, params = {}) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  const targets = await send('Target.getTargets');
  const page = targets.targetInfos.find((t) => t.type === 'page');
  ({ sessionId } = await send('Target.attachToTarget', { targetId: page.targetId, flatten: true }));
  await sleep(500);
  const patterns = [{ urlPattern: ORIGIN + '/*', requestStage: 'Request' }];
  if (modeB) {
    patterns.unshift({ urlPattern: ASSET_HOST + '/*', requestStage: 'Request' });
    patterns.unshift({ urlPattern: 'https://api.github.com/repos/wetwaferworks/TensorBeing-Web/releases/tags/*', requestStage: 'Request' });
  }
  await send('Fetch.enable', { patterns });
  await send('Network.enable');
  await send('Page.enable');
  await send('Runtime.enable');
  try { await send('Page.reload', { ignoreCache: true }); }
  catch { await sleep(700); await send('Page.reload', { ignoreCache: true }); }

  async function evaluate(expression, timeoutMs = 60000) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: timeoutMs });
    if (r.exceptionDetails) throw new Error('page exception: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description));
    return r.result.value;
  }
  async function screenshot(name) {
    await mkdir(SHOT_DIR, { recursive: true });
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(SHOT_DIR, name);
    await writeFile(file, Buffer.from(shot.data, 'base64'));
    return file;
  }
  return { evaluate, screenshot, netLog,
    close: () => { try { ws.close(); } catch {} chrome.kill('SIGKILL'); if (relay) relay.server.close(); } };
}

/* ---------------- driving the page's own UI ---------------- */
async function waitForApp(s) {
  for (let i = 0; i < 120; i++) {
    const ready = await s.evaluate(`!!(document.getElementById('genPackSource')
      && document.getElementById('genPackSource').options.length > 1
      && window.TensorBeingsEngine)`);
    if (ready) return true;
    await sleep(500);
  }
  return false;
}

async function driveLoad(s, capMs) {
  /* A MutationObserver records every status line, so fast early
   * stages (same-origin manifest and tokenizer) cannot slip past
   * the poll loop unrecorded. */
  await s.evaluate(`(() => {
    window.__statusLog = [];
    const el = document.getElementById('genPackStatus');
    new MutationObserver(() => {
      const t = el.textContent;
      if (t && window.__statusLog[window.__statusLog.length - 1] !== t) window.__statusLog.push(t);
    }).observe(el, { childList: true, characterData: true, subtree: true });
    const sel = document.getElementById('genPackSource');
    sel.value = 'hosted-qwen2.5-1.5b-u4';
    document.getElementById('genPackLoadBtn').click();
    return true;
  })()`);
  const t0 = Date.now();
  let snap = { status: '' };
  while (Date.now() - t0 < capMs) {
    snap = await s.evaluate(`(() => {
      const el = document.getElementById('genPackStatus');
      return { status: el ? el.textContent : '', log: window.__statusLog || [],
               bound: !!(window.genPack && window.genPack.bound),
               ready: typeof window.genReady === 'function' ? window.genReady() : null };
    })()`);
    if (/^Pack bound:/.test(snap.status)) return { outcome: 'bound', transcript: snap.log, snap };
    if (/^Pack not bound:/.test(snap.status)) return { outcome: 'refused', transcript: snap.log, snap };
    await sleep(1500);
  }
  return { outcome: 'timeout', transcript: snap.log || [], snap };
}

/* ---------------- Mode A: the live route ---------------- */
console.log('--- Mode A: the hosted Load pack in a real browser, live GitHub route ---');
{
  const s = await launch({ modeB: false });
  try {
    check(await waitForApp(s), 'Mode A: the page loaded and the engine bridge is live');
    const r = await driveLoad(s, 180000);
    for (const line of r.transcript) console.log('  status| ' + line);
    check(r.transcript.some((l) => /Fetching the release manifest/.test(l)),
      'Mode A: the manifest stage fired');
    check(r.transcript.some((l) => /tokenizer table/.test(l)),
      'Mode A: the tokenizer stage fired (same-origin table, verified by the page)');
    check(r.outcome === 'refused' && /Access-Control-Allow-Origin/.test(r.transcript[r.transcript.length - 1] || ''),
      'Mode A: the load stopped at the first shard and the status line names the missing CORS header');
    const corsKill = s.netLog.filter((e) => e.method === 'Network.loadingFailed' && e.cors === 'MissingAllowOriginHeader');
    check(corsKill.length >= 1,
      'Mode A: the browser network log shows the CORS kill (MissingAllowOriginHeader) on the release-storage hop');
    const apiOk = s.netLog.some((e) => e.method === 'Network.responseReceived' && /api\.github\.com/.test(e.url) && e.status === 200);
    check(apiOk, 'Mode A: the GitHub API release index itself resolved in the browser (HTTP 200, CORS-clean)');
    const shot = await s.screenshot('mode-a.png');
    console.log('  screenshot: ' + shot);
  } finally { s.close(); }
}

/* ---------------- Mode B: the machinery with reachable bytes ---------------- */
console.log('--- Mode B: the same page code, shard bytes served by a CORS-clean host (local release bytes) ---');
{
  const manifest = JSON.parse(readFileSync(path.join(REPO, 'shards', 'manifests', '5ffe91cf6e137a3d.manifest.json'), 'utf8'));
  const missing = manifest.shards.filter((sh) => !existsSync(path.join(SHARDS_DIR, sh.file)));
  if (missing.length) {
    console.log('SKIP  Mode B: ' + missing.length + ' shard files are not on disk under ' + SHARDS_DIR
      + '; the full in-browser bind remains proven by hosted_live_check.mjs in Node and is owed here when the bytes are present');
  } else {
    const s = await launch({ modeB: true });
    try {
      check(await waitForApp(s), 'Mode B: the page loaded and the engine bridge is live');
      const t0 = Date.now();
      const r = await driveLoad(s, 1200000);
      for (const line of r.transcript) console.log('  status| ' + line);
      check(r.outcome === 'bound',
        'Mode B: Load pack bound the hosted pack in the browser (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
      check(r.snap && r.snap.bound === true && r.snap.ready === true,
        'Mode B: genPack.bound is set and genReady() reports the engine ready (genInit accepted the pack)');
      const shot = await s.screenshot('mode-b.png');
      console.log('  screenshot: ' + shot);
      /* One bounded chat act through the page's own dispatch.
       * Completion is reported, not required (sampled decode speed
       * is the known separate wall). */
      try {
        const reply = await s.evaluate(`(async () => {
          window.GEN_OPTS.maxTokens = 6;
          const r = await window.sendChat('What is the capital of France?');
          return { provenance: r && r.provenance, text: r && r.text };
        })()`, 600000);
        check(!!reply && reply.provenance === 'model',
          'Mode B: the page chat dispatch answered with provenance model: ' + JSON.stringify(reply && reply.text));
      } catch (e) {
        console.log('NOTE  Mode B: the bounded chat act did not complete inside 10 minutes ('
          + (e && e.message ? e.message : e) + '); genInit success above is the required bar, decode speed is the known separate item');
      }
    } finally { s.close(); }
  }
}

console.log(failures === 0 ? 'PASS: hosted browser check' : 'FAIL: hosted browser check, ' + failures + ' failed');
process.exit(failures === 0 ? 0 : 1);
