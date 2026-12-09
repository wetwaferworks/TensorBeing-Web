/* Log copy smoke battery — the scrolling session log and its copy
 * buttons (JD's ask, Dec 8 2026).
 *
 * What is under test:
 *  - The "What it's been up to" panel renders the being's FULL
 *    narration history for the visit: the page journal no longer
 *    trims itself to the old 7 entries, and every entry is a row.
 *  - The scroll behavior: pinned to the newest entry while the
 *    visitor is at the top; a visitor scrolled down into the
 *    history is not yanked when a new entry lands.
 *  - The Copy log button: the payload is a header line (the log's
 *    name, the being's name, the export time, the entry count)
 *    plus one timestamped line per entry, oldest first, complete.
 *  - The http fallback: with no navigator.clipboard (the plain
 *    http case at tensorpets.com), the textarea + execCommand
 *    route copies the same text.
 *  - The Copy experiment log button: its payload parses as the
 *    same JSON the Export button downloads (same events, exactly).
 *  - Button feedback: a successful copy relabels the button
 *    "Copied".
 *
 * Run: node web/tests/logcopy-smoke.mjs [path/to/app.js]
 */
import { loadApp, makeChecker } from './harness.mjs';

const app = await loadApp();
const { ctx } = app;
const check = makeChecker('logcopy smoke');
app.pinEmotions();

const fire = (el) => (el._listeners.click || []).forEach((f) => f({}));
const sleep = app.sleep;
const tail = (s) => s.split('\n').slice(1).join('\n'); /* payload minus its timestamped header */

/* ---- the buttons exist, beside the things they copy ---- */
const roomCopyBtn = app.el('roomLogCopyBtn');
const xlogCopyBtn = app.el('xlogCopyBtn');
check(!!roomCopyBtn && roomCopyBtn.textContent.includes('Copy log'),
  'buttons: the activity log panel has a Copy log button');
check(!!xlogCopyBtn && xlogCopyBtn.textContent.includes('Copy experiment log'),
  'buttons: the experiment log has a Copy button of its own');
check(!!app.el('xlogExportBtn'),
  'buttons: the Export button is still there beside it');

/* ---- the full history renders, well past the old 7-entry cap ---- */
const baseCount = ctx.roomLogItems.length;
const N = 15;
for (let i = 1; i <= N; i++) ctx.roomLog('history probe entry ' + i + ' of ' + N);
check(ctx.roomLogItems.length === baseCount + N,
  'history: the page journal keeps every entry, no 7-entry trim (' + ctx.roomLogItems.length + ' held)');
const ul = app.el('roomLog');
check(ul.children.length === ctx.roomLogItems.length,
  'history: the panel renders every journal entry (' + ul.children.length + ' rows)');
check(ul.children[0].textContent.includes('history probe entry ' + N + ' of'),
  'history: the newest entry renders first');
check(ul.children[ul.children.length - 1].textContent.includes('history probe entry 1 of'),
  'history: the oldest probe entry is still rendered, at the end of the list');

/* ---- scroll: follow the newest only when already at the top ---- */
ul.scrollHeight = 500; ul.scrollTop = 0;
ctx.roomLog('scroll probe: pinned');
check(ul.scrollTop === 0,
  'scroll: at the top, a new entry keeps the view pinned to the newest');
ul.scrollTop = 200;
ctx.roomLog('scroll probe: reading history');
check(ul.scrollTop === 200,
  'scroll: scrolled into the history, a new entry does not yank the view (position held)');

/* ---- Copy log through the modern clipboard route ---- */
let captured = null;
ctx.navigator.clipboard = { writeText: async (t) => { captured = t; } };
fire(roomCopyBtn);
await sleep(10);
check(typeof captured === 'string' && captured.length > 0,
  'copy: the Copy log button puts text on the clipboard');
const lines = (captured || '').split('\n');
check(lines[0].includes('Tensor Beings session log') && lines[0].includes(ctx.state.beingName),
  'copy: the payload opens with a header naming the log and the being');
check(lines.length === ctx.roomLogItems.length + 1,
  'copy: one header line plus one line per journal entry (' + lines.length + ' lines)');
check(lines[1].includes('history probe entry 1 of')
  && lines[lines.length - 1].includes('scroll probe: reading history'),
  'copy: the entries run oldest first and the history is complete, nothing truncated');
check(roomCopyBtn.textContent === 'Copied',
  'copy: the button says Copied after a successful copy');

/* ---- the http fallback: no clipboard API, same text ---- */
ctx.navigator.clipboard = undefined;
let legacyText = null;
app.document.execCommand = (cmd) => {
  if (cmd !== 'copy') return false;
  const tas = app.document.body.children.filter((c) => c.tagName === 'TEXTAREA');
  legacyText = tas.length ? tas[tas.length - 1].value : null;
  return true;
};
fire(roomCopyBtn);
await sleep(10);
check(typeof legacyText === 'string' && tail(legacyText) === tail(captured),
  'copy: with no clipboard API (plain http), the textarea fallback copies the same full text');

/* ---- the experiment log: copy payload is the Export JSON ---- */
ctx.xlog('logcopy_probe', { n: 1 });
ctx.xlog('logcopy_probe', { n: 2 });
captured = null;
ctx.navigator.clipboard = { writeText: async (t) => { captured = t; } };
fire(xlogCopyBtn);
await sleep(10);
let copiedJson = null;
try { copiedJson = JSON.parse(captured); } catch (e) { /* stays null; the check below reports it */ }
check(!!copiedJson && Array.isArray(copiedJson.events),
  'xlog copy: the payload parses as JSON with an events array');
check(!!copiedJson && copiedJson.events.length === ctx.state.xlog.length,
  'xlog copy: it carries every recorded event (' + (copiedJson ? copiedJson.events.length : 0)
  + ' of ' + ctx.state.xlog.length + ')');
const blobsBefore = app.blobs.length;
fire(app.el('xlogExportBtn'));
await sleep(10);
check(app.blobs.length === blobsBefore + 1,
  'xlog export: the Export button still downloads its file');
const exportedJson = JSON.parse(await app.blobs[app.blobs.length - 1].text());
check(!!copiedJson && JSON.stringify(exportedJson.events) === JSON.stringify(copiedJson.events),
  'xlog copy: the copied events are exactly the exported events');
check(xlogCopyBtn.textContent === 'Copied',
  'xlog copy: the button says Copied after a successful copy');

process.exit(check.finish() ? 0 : 1);
