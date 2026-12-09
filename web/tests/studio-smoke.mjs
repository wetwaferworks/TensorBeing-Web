/* Studio battery: the Art Studio's JS surface (web/artstudio.js),
 * mirroring the native art module. Checks canvas op determinism (same
 * ops, same hash, including the golden hash the native C canvas
 * produces for the same op sequence), undo/redo, symbolic inspect,
 * record save and replay, the 15-slot placement registry (JD's gallery
 * ruling, 2026-12-08), display/remove/archive rules, provenance, and
 * the provisional event-code documentation.
 * Run through web/tests/run-all.mjs as the "studio" battery. */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const A = require('../artstudio.js');

let n = 0, failed = 0;
function check(cond, label) {
  n++;
  console.log((cond ? 'PASS  ' : 'FAIL  ') + label);
  if (!cond) failed++;
}

/* The golden op sequence: select 2, pixel, line, filled rect, circle.
 * The native engine (verify-engine.mjs) produces the same hash. */
const GOLDEN = '9bbdfbbbbd6decd81149335633806da9ff561c8dd7706aeb1b1aa4e51ae757ea';
function goldenOps(st) {
  st.createCanvas(32, 32);
  st.select(2); st.pixel(3, 3); st.line(0, 0, 10, 0); st.rect(5, 5, 12, 9, true); st.circle(20, 20, 4, false);
  return st;
}

check(A.sha256Hex('') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  'sha256: the empty-string digest matches the FIPS known answer');
check(A.sha256Hex('abc') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  'sha256: the "abc" digest matches the FIPS known answer');

const s1 = goldenOps(A.createStudio(null));
check(s1.hash() === GOLDEN, 'determinism: the golden op sequence hashes to the native golden hash');
const s2 = goldenOps(A.createStudio(null));
check(s2.hash() === s1.hash() && s2.canvas().pixels.join(',') === s1.canvas().pixels.join(','),
  'determinism: a second run of the same ops gives identical pixels and hash');
const s3 = goldenOps(A.createStudio(null));
s3.pixel(31, 31);
check(s3.hash() !== GOLDEN, 'determinism: one extra op changes the hash');
check(s1.canvas().pixels[3 * 32 + 3] === 2 && s1.canvas().pixels[0 * 32 + 10] === 2 &&
  s1.canvas().pixels[7 * 32 + 7] === 2 && s1.canvas().pixels[31 * 32 + 31] === 0,
  'pixels land where the ops put them (pixel, line, filled rect; background elsewhere)');
check(s1.pixel(99, 0).ok === false && s1.canvas().ops.length === 5,
  'an out-of-bounds pixel refuses and records no op');
check(A.createStudio(null).createCanvas(65, 32).ok === false,
  'a 65-wide canvas refuses (bounded dimensions, structure supports 64)');

const before = s1.hash();
s1.erase(3, 3);
check(s1.canvas().pixels[3 * 32 + 3] === 0 && s1.hash() !== before, 'erase clears the pixel and changes the hash');
check(s1.undo().ok && s1.canvas().pixels[3 * 32 + 3] === 2 && s1.hash() === before,
  'undo restores the erased pixel and the exact prior hash');
check(s1.redo().ok && s1.canvas().pixels[3 * 32 + 3] === 0, 'redo reapplies the erase');
check(s1.undo().ok && s1.hash() === before, 'undo again returns to the golden hash');

const insp = s1.inspect();
check(insp.startsWith('INSPECT SYMBOLIC 1\nSIZE 32 32\n') && insp.includes('SHAPE line') &&
  insp.includes('SHAPE circle') && insp.includes('ROW 0') && insp.trimEnd().endsWith('END'),
  'inspect: the symbolic structured form (header, runs, named shapes), labeled SYMBOLIC');

const saved = s1.save({ residentId: 'visitor', title: 'Visitor Study', origin: 'visitor', createdTs: 1000 });
check(saved.ok && saved.record.id === 1 && saved.record.origin === 'visitor' &&
  saved.record.hash === GOLDEN && saved.record.revision === 1,
  'record: save stores title, origin visitor, revision 1 and the canvas content hash');
const rep = s1.replayRecord(1);
check(rep.ok && rep.hashMatches, 'record: replaying the ordered ops reproduces the stored hash');
check(s1.save({ residentId: 'visitor', title: 'x', origin: 'model' }).ok === false,
  'record: an origin outside the vocabulary refuses (provenance cannot be invented)');

/* The slot registry: placement records as data. */
check(A.SLOT_TABLE.length === 15, 'registry: 15 display slots (JD ruling: directive eight is the floor)');
const perRoom = {};
A.SLOT_TABLE.forEach((s) => { perRoom[s.room] = (perRoom[s.room] || 0) + 1; });
check(['living-room', 'bedroom', 'study', 'studio', 'kitchen', 'meditation'].every((r) => perRoom[r] >= 2),
  'registry: every room carries at least two slots ' + JSON.stringify(perRoom));
check(perRoom.studio === 4 && A.SLOT_TABLE.filter((s) => s.kind === 'display-easel').length === 2 &&
  A.SLOT_TABLE.filter((s) => s.kind === 'display-easel').every((s) => s.room === 'studio'),
  'registry: the studio carries four slots, two of them display easels');
check(A.SLOT_TABLE.every((s) => s.id && s.room && s.kind && typeof s.x === 'number' && typeof s.y === 'number'),
  'registry: every slot is a placement record (stable id, room, kind, position)');

check(s1.display(1, 'studio-easel-1').ok && s1.slotArtwork('studio-easel-1') === 1,
  'gallery: the work displays on a studio display easel');
check(s1.display(1, 'living-room-1').ok === false, 'gallery: displaying an already displayed work refuses');
check(s1.removeDisplay('studio-easel-1').ok && s1.slotArtwork('studio-easel-1') === null,
  'gallery: remove takes the work down');
check(s1.display(1, 'living-room-2').ok && s1.archive(1).ok && s1.slotArtwork('living-room-2') === null &&
  s1.recordById(1).archived === true,
  'gallery: archive seals the work away and clears its slot');
check(s1.display(1, 'bedroom-1').ok === false, 'gallery: an archived work cannot be displayed');

/* Provisional codes documented in the module surface. */
check(A.ART_EVENT_CODES.create === 48 && A.ART_EVENT_CODES.op === 49 && A.ART_EVENT_CODES.save === 52 &&
  A.ART_EVENT_CODES.archive === 55 && Object.values(A.ART_EVENT_CODES).every((c) => c >= 48),
  'provisional codes: the studio event block starts at 48, nothing under 48 taken');
const inv = readFileSync(new URL('../../engine-wasm/PORT-INVENTORY.md', import.meta.url), 'utf8');
check(inv.includes('[PROVISIONAL, pending Elfie ratification]') && inv.includes('48') && inv.includes('55'),
  'provisional codes: PORT-INVENTORY.md records the 48..55 block as PROVISIONAL');

/* Storage compatibility: the studio uses only its own versioned key. */
const backing = new Map();
const fakeStore = {
  getItem: (k) => (backing.has(k) ? backing.get(k) : null),
  setItem: (k, v) => backing.set(k, String(v)),
  removeItem: (k) => backing.delete(k)
};
const p1 = goldenOps(A.createStudio(fakeStore));
p1.save({ residentId: 'visitor', title: 'Persisted', origin: 'visitor', createdTs: 5 });
const p2 = A.createStudio(fakeStore);
check(backing.has(A.STORAGE_KEY) && backing.size === 1 && p2.records().length === 1 &&
  p2.records()[0].title === 'Persisted' && p2.records()[0].hash === GOLDEN,
  'storage: records persist under the single versioned studio key and restore intact');

console.log(failed === 0 ? 'PASS: studio (' + n + '/' + n + ')' : 'FAIL: studio (' + (n - failed) + '/' + n + ', ' + failed + ' failed)');
process.exit(failed === 0 ? 0 : 1);
