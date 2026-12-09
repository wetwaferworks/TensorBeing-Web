/* Shared headless harness for the Tensor Beings — Web Edition smoke batteries.
 *
 * This recreates, as permanent in-repo tests, the vm + DOM-stub
 * pattern the Dec 8 2026 crews used for their (since lost) /tmp
 * batteries: web/app.js is loaded verbatim into a Node vm whose
 * globals are stubs for document / window / localStorage / timers.
 * The stub document is built by parsing the real web/index.html, so
 * every element id, .station and .catspot the app wires up in init()
 * is the page's own.
 *
 * Deliberate harness choices (so the batteries stay deterministic):
 *  - setInterval is CAPTURED, never auto-fired. Ambient clocks (the
 *    cat's 2.8 s tick, the deliberate scheduler, the body animation
 *    clock) would otherwise wander into assertions at random. The
 *    batteries drive the tick functions directly, by name, exactly
 *    as the original crews did. setTimeout stays real: travel,
 *    ponder and sleep beats resolve through it.
 *  - matchMedia reports prefers-reduced-motion, so travelMs() takes
 *    its 60 ms path instead of 3.3 s.
 *  - Math.random is routed through a replaceable implementation
 *    (setRandom / queueRandom) so a battery can force a toy draw, a
 *    hide roll, a zoomies roll, on purpose.
 *  - fetch always rejects (no network in tests) and the wasm engine
 *    bridge (window.TensorBeingsEngine) starts absent, which is the
 *    page's honest fail-soft state; a battery may install a mock.
 *
 * Usage: const app = await loadApp(); app.ctx.catCare('feed', 'visitor');
 * app.ctx is the vm global: every top-level var and function of
 * app.js is reachable on it (state, xlog events via state.xlog,
 * journal, appendChain for flushing the async journal, ...).
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const WEB_DIR = path.join(TESTS_DIR, '..');
export const APP_PATH = process.argv[2] || path.join(WEB_DIR, 'app.js');
export const HTML_PATH = path.join(WEB_DIR, 'index.html');

export const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

/* ---------------- element stub ---------------- */

const VOID_TAGS = new Set(['AREA', 'BASE', 'BR', 'COL', 'EMBED', 'HR', 'IMG',
  'INPUT', 'LINK', 'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR']);

function ctx2dStub(canvas) {
  const base = {
    canvas,
    measureText: () => ({ width: 8 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({}),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }),
  };
  return new Proxy(base, {
    get(t, p) {
      if (p in t) return t[p];
      return () => undefined; /* every other 2d method is a no-op */
    },
    set(t, p, v) { t[p] = v; return true; },
  });
}

let EL_SEQ = 0;
export class El {
  constructor(tag, doc) {
    this._seq = ++EL_SEQ;
    this.ownerDocument = doc || null;
    this.tagName = String(tag || 'div').toUpperCase();
    this.parentNode = null;
    this.children = [];
    this._attrs = {};
    this._classes = new Set();
    this._listeners = {};
    this._text = '';
    this._html = null;
    this._ctx2d = null;
    this.style = {};
    this.dataset = {};
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.title = '';
    this.placeholder = '';
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.width = 0;
    this.height = 0;
    const self = this;
    this.classList = {
      add: (...cs) => cs.forEach((c) => self._classes.add(c)),
      remove: (...cs) => cs.forEach((c) => self._classes.delete(c)),
      toggle: (c, force) => {
        const want = force === undefined ? !self._classes.has(c) : !!force;
        if (want) self._classes.add(c); else self._classes.delete(c);
        return want;
      },
      contains: (c) => self._classes.has(c),
    };
  }
  get id() { return this._attrs.id || ''; }
  set id(v) { this._attrs.id = String(v); }
  get className() { return [...this._classes].join(' '); }
  set className(v) {
    this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean));
  }
  get textContent() {
    let t = this._text;
    for (const c of this.children) t += c.textContent;
    return t;
  }
  set textContent(v) { this._text = String(v == null ? '' : v); this.children = []; this._html = null; }
  get innerHTML() {
    if (this.children.length) return this.children.map(serializeEl).join('');
    return this._html != null ? this._html : '';
  }
  set innerHTML(v) {
    this._html = String(v == null ? '' : v);
    this.children = [];
    this._text = '';
    if (this.ownerDocument) this.ownerDocument._parseInto(this._html, this);
  }
  getAttribute(name) {
    if (name === 'class') return this.className;
    return name in this._attrs ? this._attrs[name] : null;
  }
  setAttribute(name, value) {
    value = String(value);
    if (name === 'class') { this.className = value; return; }
    this._attrs[name] = value;
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (m, c) => c.toUpperCase());
      this.dataset[key] = value;
    }
    if (name === 'checked') this.checked = true;
    if (name === 'value') this.value = value;
    if (name === 'width') this.width = Number(value) || 0;
    if (name === 'height') this.height = Number(value) || 0;
  }
  hasAttribute(name) { return name in this._attrs; }
  removeAttribute(name) { delete this._attrs[name]; }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  removeEventListener(type, fn) {
    const l = this._listeners[type]; if (!l) return;
    const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1);
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    this._html = null;
    return child;
  }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    child.parentNode = null;
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  focus() {}
  blur() {}
  click() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; }
  closest() { return null; }
  getContext() {
    if (!this._ctx2d) this._ctx2d = ctx2dStub(this);
    return this._ctx2d;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const parts = sel.trim().split(/\s+/).map(parseSimpleSelector);
    const out = [];
    const walk = (el) => {
      for (const c of el.children) {
        if (matchesChain(c, parts, this)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
}

function serializeEl(el) {
  if (el.tagName === '#text') return el._text;
  const attrs = [];
  for (const [k, v] of Object.entries(el._attrs)) attrs.push(k + '="' + v + '"');
  const cls = el.className;
  if (cls) attrs.push('class="' + cls + '"');
  const open = '<' + el.tagName.toLowerCase() + (attrs.length ? ' ' + attrs.join(' ') : '') + '>';
  if (VOID_TAGS.has(el.tagName)) return open;
  return open + el._text + el.children.map(serializeEl).join('')
    + '</' + el.tagName.toLowerCase() + '>';
}

function parseSimpleSelector(s) {
  if (s.startsWith('.')) return { cls: s.slice(1) };
  if (s.startsWith('#')) return { id: s.slice(1) };
  const dot = s.indexOf('.');
  if (dot > 0) return { tag: s.slice(0, dot).toUpperCase(), cls: s.slice(dot + 1) };
  return { tag: s.toUpperCase() };
}
function matchesSimple(el, p) {
  if (p.cls && !el._classes.has(p.cls)) return false;
  if (p.id && el.id !== p.id) return false;
  if (p.tag && el.tagName !== p.tag) return false;
  return true;
}
function matchesChain(el, parts, root) {
  if (!matchesSimple(el, parts[parts.length - 1])) return false;
  let need = parts.length - 2;
  let cur = el.parentNode;
  while (need >= 0 && cur && cur !== root) {
    if (matchesSimple(cur, parts[need])) need--;
    cur = cur.parentNode;
  }
  if (need >= 0 && cur === root && parts.length > 1 && matchesSimple(root, parts[need])) need--;
  return need < 0;
}

/* ---------------- document stub ---------------- */

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
const ATTR_RE = /([a-zA-Z_:][a-zA-Z0-9_:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'/>]+)))?/g;

export class DocStub {
  constructor() {
    this._all = [];
    this._listeners = {};
    this.hidden = false;
    this.activeElement = null;
    this.documentElement = this.createElement('html');
    this.body = this.createElement('body');
    this.documentElement.appendChild(this.body);
  }
  createElement(tag) {
    const el = new El(tag, this);
    this._all.push(el);
    return el;
  }
  createTextNode(text) {
    const el = new El('#text', this);
    el._text = String(text == null ? '' : text);
    this._all.push(el);
    return el;
  }
  getElementById(id) {
    for (const el of this._all) if (el.id === id) return el;
    return null;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const parts = sel.trim().split(/\s+/).map(parseSimpleSelector);
    return this._all.filter((el) => matchesChain(el, parts, null));
  }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  removeEventListener() {}
  _applyAttrs(el, attrStr) {
    ATTR_RE.lastIndex = 0;
    let m;
    while ((m = ATTR_RE.exec(attrStr))) {
      const name = m[1];
      const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '';
      if (name === 'class') el.className = value;
      else if (name === 'checked') { el._attrs.checked = ''; el.checked = true; }
      else el.setAttribute(name, value);
    }
  }
  _parseInto(html, parent) {
    const stack = [parent];
    let last = 0;
    TAG_RE.lastIndex = 0;
    let m;
    const pushText = (txt) => {
      const t = txt.replace(/\s+/g, ' ').trim();
      if (t) stack[stack.length - 1]._text += (stack[stack.length - 1]._text ? ' ' : '') + t;
    };
    while ((m = TAG_RE.exec(html))) {
      pushText(html.slice(last, m.index));
      last = TAG_RE.lastIndex;
      const [, closing, tag, attrs, selfClose] = m;
      const tagU = tag.toUpperCase();
      if (closing) {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].tagName === tagU) { stack.length = i; break; }
        }
        continue;
      }
      const el = this.createElement(tagU);
      this._applyAttrs(el, attrs || '');
      stack[stack.length - 1].appendChild(el);
      if (!selfClose && !VOID_TAGS.has(tagU)) stack.push(el);
    }
    pushText(html.slice(last));
    return parent.children;
  }
  static fromHTML(html) {
    const doc = new DocStub();
    const cleaned = html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
    doc._parseInto(cleaned, doc.body);
    return doc;
  }
}

/* ---------------- the pinned experimental clock ----------------
 * Phase 6 (Executive Integration Directive, Dec 8 2026) requires a
 * controlled experimental clock: the page reads time through
 * Date.now() and new Date(), and the Deliberate scheduler derives
 * its per-cycle seed from Date.now() (app.js: seed = Date.now() %
 * 2147483647 ^ cycle). Pinning only Math.random therefore left the
 * deliberate seeds wall-clock dependent.
 *
 * makePinnedClock(startMs, stepMs) returns a Date subclass whose
 * now() and no-argument constructor read a virtual clock that starts
 * at startMs and advances by exactly stepMs on EVERY read. Reads are
 * counted, so a run can record how many clock reads it consumed.
 * Explicit-argument construction (new Date(iso), new Date(ms)) and
 * the statics (parse, UTC) pass through to the real Date unchanged.
 * The advance-per-read rule makes the whole sequence of timestamps
 * a pure function of the number of reads, which is itself driven by
 * the pinned Math.random and the fixed script: two runs with the
 * same seed and the same pinned clock read the same timestamps in
 * the same order.
 *
 * What this does NOT pin (recorded honestly for the runner):
 *  - setTimeout / setInterval stay real Node timers (the harness
 *    captures setInterval and never fires it; setTimeout drives the
 *    page's travel / ponder / rest beats at their real lengths).
 *    Timer SCHEDULING is therefore real-time, but no timestamp the
 *    page records comes from a timer: every recorded timestamp goes
 *    through Date, which is pinned.
 *  - performance.now() is not provided by this harness at all and
 *    is used by app.js only on converter paths the experiment
 *    scripts never take.
 */
export function makePinnedClock(startMs, stepMs) {
  let t = startMs;
  let reads = 0;
  const read = () => { const v = t; t += stepMs; reads++; return v; };
  class PinnedDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(read());
      else super(...args);
    }
    static now() { return read(); }
  }
  return {
    DateClass: PinnedDate,
    reads: () => reads,
    current: () => t,
    startMs,
    stepMs,
  };
}

/* ---------------- the app loader ---------------- */

export async function loadApp(opts = {}) {
  const appPath = opts.appPath || APP_PATH;
  const htmlPath = opts.htmlPath || HTML_PATH;
  const document = DocStub.fromHTML(readFileSync(htmlPath, 'utf8'));

  const store = new Map(Object.entries(opts.storage || {}));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };

  const intervals = [];
  /* opts.random, when given, is the Math.random implementation from
   * the very first line of app.js (init itself consumes draws, so a
   * runner that needs a fully reproducible sequence must install
   * its source before load, not after). setRandom still swaps it
   * later for batteries that drive specific draws on purpose. */
  let randomImpl = opts.random || Math.random;
  const mathProxy = Object.create(Math);
  mathProxy.random = () => randomImpl();

  /* Optional pinned experimental clock (opts.clock = {startMs,
   * stepMs}); installed as the vm's Date BEFORE app.js loads, so
   * every page timestamp and every clock-derived seed (including
   * the Deliberate per-cycle seed) is reproducible. Absent the
   * option, the vm sees the real Date, exactly as before. */
  const clock = opts.clock ? makePinnedClock(opts.clock.startMs, opts.clock.stepMs) : null;

  const blobs = [];
  const urlStub = Object.create(URL);
  urlStub.createObjectURL = (blob) => { blobs.push(blob); return 'blob:smoke-' + blobs.length; };
  urlStub.revokeObjectURL = () => {};

  const ctx = {
    console,
    document,
    navigator: {},
    localStorage,
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    Blob,
    URL: urlStub,
    fetch: () => Promise.reject(new Error('network disabled in the smoke harness')),
    matchMedia: (q) => ({
      matches: /prefers-reduced-motion/.test(q),
      media: q,
      addEventListener() {}, removeEventListener() {},
      addListener() {}, removeListener() {},
    }),
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    Math: mathProxy,
    ...(clock ? { Date: clock.DateClass } : {}),
    setTimeout,
    clearTimeout,
    setInterval: (cb, ms) => { intervals.push({ cb, ms }); return intervals.length; },
    clearInterval: () => {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(appPath, 'utf8'), ctx, { filename: appPath });
  ctx.init();
  /* init() opens the journal genesis through the async append chain;
   * flushing it here means every battery starts from a sealed,
   * one-entry journal, like a freshly opened page. */
  await ctx.appendChain;

  return {
    ctx,
    document,
    intervals,
    blobs,
    clock,
    el: (id) => document.getElementById(id),
    sleep,
    setRandom: (fn) => { randomImpl = fn; },
    queueRandom: (values) => {
      const q = values.slice();
      randomImpl = () => (q.length ? q.shift() : Math.random());
    },
    flushJournal: async () => { await ctx.appendChain; },
    xlogOf: (type) => ctx.state.xlog.filter((e) => e.type === type),
    journalOf: (type) => ctx.journal.filter((e) => e.type === type),
    /* Pin the being's emotions to the EMOTIONS table defaults so score
     * arithmetic is deterministic (freshEmotions jitters by design). */
    pinEmotions: () => {
      const e = {};
      ctx.EMOTIONS.forEach(([k, v]) => { e[k] = v; });
      ctx.state.emotions = e;
    },
  };
}

/* ---------------- the check counter ---------------- */

export function makeChecker(name) {
  let n = 0, failed = 0;
  const check = (cond, label) => {
    n++;
    console.log((cond ? 'PASS  ' : 'FAIL  ') + label);
    if (!cond) failed++;
  };
  check.count = () => n;
  check.failed = () => failed;
  check.finish = () => {
    console.log(failed === 0
      ? 'PASS: ' + name + ' (' + n + '/' + n + ')'
      : 'FAIL: ' + name + ' (' + (n - failed) + '/' + n + ', ' + failed + ' failed)');
    return failed === 0;
  };
  return check;
}
