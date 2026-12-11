/* Runner for the Tensor Beings — Web Edition smoke batteries.
 *
 * Runs each battery in its own Node process (each loads a fresh copy
 * of the page, exactly as a fresh visit would), relays its output,
 * and reports the totals. Exit code is non-zero if any battery fails.
 *
 *   node web/tests/run-all.mjs            # all four batteries
 *   node web/tests/run-all.mjs cat dream  # a subset, by short name
 *
 * The batteries: cat (Miso's state machine, care, the distraction
 * instrument), cat-rename (JD's naming ruling), jd-spawn (the front
 * door and the visit), dream (Rest, Sleep & Dream, the waking
 * ponder, and the engine port seams), home (the Being's Home: the
 * easel and its seeded painter, the two wall frames, the bed's
 * colors, and the ten starter outfits), logcopy (the scrolling
 * session log: full history, scroll behavior, and the copy buttons
 * for the narration log and the experiment log, http fallback
 * included), mirror (the mirror rewire: the reflection, its two
 * layers, and the appearance ponder a look leaves behind), gen
 * (harness generation: tokenizer, forward, the sealed GENERATE
 * act), kitchen (the Knowledge Broker, the pantry, and the
 * procedural generator, against a mocked fetch), studio (the Art
 * Studio: deterministic op canvas, undo/redo, symbolic inspect,
 * records, replay, the gallery registry), rooms (the multi-room
 * residence: doorway navigation, the room-keyed registry, origin
 * classification, inactivity outcomes, placement records),
 * wardrobe (the wardrobe completion: the engine garment
 * vocabulary, propose from both origins, decide sealing through
 * the body record, the mirror reflecting the decided outfit),
 * verify (Crew F verification: origin completeness, migration
 * and persistence, broker adversarial isolation, determinism and
 * replay, budget caps, gallery reconciliation, baseline
 * integrity), phase5 (Crew E cognitive integration: bounded
 * model-selected activities, decided-only generation context, the
 * dream-to-wake ponder in full form, the hosted pack source, and
 * the F-2 origin resolution), library (Phase 4, Crew C4: the
 * Wikidata and Open Library broker adapters, cached knowledge
 * browsing, reading intentions, and interleaved topic offers,
 * against a mocked fetch), phase6 (Phase 6, Crew G: snapshots and
 * restore, the F-4 quarantine and salvage, the F-3 migration
 * archive, the F-5 section 14 caps, the session generation budget,
 * offline operation, broker concurrency, and the comparative
 * experiment scaffold's results file), hosted-wiring (the Dec 9
 * fix: the hosted Load pack dispatch from the page's own button,
 * the release tokenizer fetch and its SHA-256 refusal, and honest
 * failure in the status line), metacognate-feed (JD's ruling,
 * 2026-12-09: the metacognate text feed: whole-string receipt
 * with no hemisphere interleave, the string overload of
 * deliberate, request evaluation against the existing activity
 * set, and the ponder on the string), storage-migration (Crew
 * W1: the localStorage to IndexedDB migration, verified against
 * the journal chain before the legacy copies retire, refusal on
 * a broken chain, quarantine survival, exclusive writer ownership),
 * storage-restore-faults (Crew W1: Gizmo's W-H4 acceptance test...
 * a storage failure injected at every write position of a
 * snapshot restore leaves the complete original or the complete
 * restored generation, never a mixture, and failed slot storage
 * is never claimed as a snapshot). They are slow on purpose
 * where the page is slow: ponder and rest beats run at their real
 * lengths.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ALL = [
  ['cat', 'cat-smoke.mjs'],
  ['cat-rename', 'cat-rename-smoke.mjs'],
  ['jd-spawn', 'jd-spawn-smoke.mjs'],
  ['dream', 'dream-smoke.mjs'],
  ['home', 'home-smoke.mjs'],
  ['logcopy', 'logcopy-smoke.mjs'],
  ['mirror', 'mirror-smoke.mjs'],
  ['gen', 'gen-smoke.mjs'],
  ['kitchen', 'kitchen-smoke.mjs'],
  ['studio', 'studio-smoke.mjs'],
  ['rooms', 'rooms-smoke.mjs'],
  ['wardrobe', 'wardrobe-smoke.mjs'],
  ['verify', 'verify-smoke.mjs'],
  ['phase5', 'phase5-smoke.mjs'],
  ['library', 'library-smoke.mjs'],
  ['phase6', 'phase6-smoke.mjs'],
  ['live-int', 'live-int-smoke.mjs'],
  ['knowledge-eval', 'knowledge-eval-smoke.mjs'],
  ['knowledge-stream', 'knowledge-stream-smoke.mjs'],
  ['hosted-wiring', 'hosted-wiring-smoke.mjs'],
  ['metacognate-feed', 'metacognate-feed-smoke.mjs'],
  ['station-parity', 'station-parity-smoke.mjs'],
  ['gallery-unification', 'gallery-unification-smoke.mjs'],
  ['art-a', 'art-a-smoke.mjs'],
  ['art-b', 'art-b-smoke.mjs'],
  ['house-engine', 'house-engine-smoke.mjs'],
  ['house-visual', 'house-visual.mjs'],
  ['house-live-order', 'house-live-order-smoke.mjs'],
  ['art-a-contract', 'art-a-contract-smoke.mjs'],
  ['art-b-contract', 'art-b-contract-smoke.mjs'],
  ['house-engine-contract', 'house-engine-contract-smoke.mjs'],
  ['storage-migration', 'storage-migration-smoke.mjs'],
  ['storage-restore-faults', 'storage-restore-faults-smoke.mjs'],
];
const wanted = process.argv.slice(2);
const suite = wanted.length ? ALL.filter(([name]) => wanted.includes(name)) : ALL;
if (!suite.length) {
  console.error('no batteries matched: ' + wanted.join(', '));
  process.exit(2);
}

let totalPass = 0, totalChecks = 0, failures = 0;
for (const [name, file] of suite) {
  console.log('\n=== ' + name + ' (' + file + ') ===');
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(DIR, file)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    child.on('close', resolve);
    child.stdout.on('end', () => {
      const m = out.match(/\((\d+)\/(\d+)(?:, \d+ failed)?\)\s*$/m);
      if (m) { totalPass += Number(m[1]); totalChecks += Number(m[2]); }
    });
  });
  if (code !== 0) failures++;
}

console.log('\n=== summary ===');
console.log(totalPass + '/' + totalChecks + ' checks passed across ' + suite.length + ' batteries');
if (failures) {
  console.log('FAIL: ' + failures + ' battery(ies) failed');
  process.exit(1);
}
console.log('PASS: all smoke batteries green');
