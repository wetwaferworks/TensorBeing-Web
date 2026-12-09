/* Home smoke battery — the Being's Home build (JD, Dec 8 2026).
 *
 * What is under test:
 *  - The home naming: the heading over the room is "The Being's
 *    Home" (it is a home, not a room, so the being can find a sense
 *    of self in there; JD's words and ruling).
 *  - The painting easel: a seeded procedural painter on the
 *    environment side (paintArtwork is a pure function of its seed),
 *    artwork records journaled in the page journal and the
 *    experiment log (art_created) with their origin.
 *  - The two wall frames: hanging is the being's own act. A
 *    being-deliberate painting fills a free frame as the second
 *    half of the visit; a visitor-occasion painting is never hung
 *    by the invitation; the hang-art activity replaces the
 *    longest-hung piece when both frames are full (art_hung /
 *    art_replaced).
 *  - The bed: blanket and pillow colors are page state, rendered
 *    onto the bed, journaled with origin, and persistent across a
 *    save / reload.
 *  - The closet's ten starter outfits: ten named presets, all
 *    different colors, shorts and jeans, shoes and slippers; each
 *    stages its garments and rides the existing avatar path
 *    (Propose, then Decide) to a body_worn event, with a mock
 *    engine bridge standing in for the wasm module exactly as the
 *    dream battery's mock does.
 *
 * Run: node web/tests/home-smoke.mjs [path/to/app.js]
 */
import { loadApp, makeChecker } from './harness.mjs';

const app = await loadApp();
const { ctx } = app;
const check = makeChecker('home smoke');
app.pinEmotions();

const xlog = (t) => app.xlogOf(t);
const lastX = (t) => { const l = xlog(t); return l[l.length - 1]; };
const deepEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---- the home naming ---- */
check(app.el('h-room').textContent === "The Being's Home",
  'naming: the heading over the room reads "The Being\u2019s Home"');
check(ctx.ACTIVITY_DEFS.wander.label === 'Wander the home',
  'naming: even the wander activity is named for the home, not the room');

/* ---- the painter: a pure function of its seed ---- */
const p42a = ctx.paintArtwork(42), p42b = ctx.paintArtwork(42), p43 = ctx.paintArtwork(43);
check(deepEq(p42a, p42b), 'painter: the same seed paints the same picture, every time');
check(!deepEq(p42a.grid, p43.grid) || p42a.motif !== p43.motif || p42a.paletteName !== p43.paletteName,
  'painter: a different seed paints a different picture');
check(p42a.grid.length === ctx.ART_H && p42a.grid[0].length === ctx.ART_W
  && ctx.ART_PALETTES.some((p) => p.name === p42a.paletteName)
  && ctx.ART_MOTIFS.includes(p42a.motif),
  'painter: the canvas is ' + ctx.ART_W + 'x' + ctx.ART_H + ', the palette and motif are from the house tables');

/* ---- the registry: paint is a station activity at the easel ---- */
const paintEntry = ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'paint');
check(!!paintEntry && paintEntry.place === 'easel',
  'registry: paint is registered from the room itself, at the easel');
check(!ctx.ACTIVITY_REGISTRY.some((e) => e.id === 'hangart'),
  'registry: hang-art is not a standing activity; it is scored in only while an unhung piece waits');
const paintScore = ctx.scoreOne({ id: 'paint', place: 'easel' }, ctx.rngFromSeed(3), Date.now());
check(paintScore.total > 75 && paintScore.why.includes('never painted'),
  'scoring: a bare easel and empty frames pull hard (total ' + paintScore.total.toFixed(1) + '): ' + paintScore.why);

/* ---- a visitor-occasion painting: made, recorded, NOT hung ---- */
const first = ctx.beingPaint('being-visitor-occasion', 4242);
check(ctx.state.art.length === 1 && first.art.id === 'art-1' && first.art.seed === 4242
  && first.art.origin === 'being-visitor-occasion' && typeof first.art.createdAt === 'string'
  && first.art.palette.name === ctx.paintArtwork(4242).paletteName
  && first.art.motif === ctx.paintArtwork(4242).motif
  && deepEq(first.art.grid, ctx.paintArtwork(4242).grid),
  'paint: the record carries id, seed, palette, motif, the grid, a timestamp and its origin');
const createdEv = lastX('art_created');
check(createdEv && createdEv.data.artworkId === 'art-1' && createdEv.data.seed === 4242
  && createdEv.data.origin === 'being-visitor-occasion',
  'log: art_created carries the artwork id, the seed and the visitor-occasion origin');
await app.flushJournal();
check(app.journalOf('art').some((e) => e.text.includes('painted') && e.text.includes('origin: being-visitor-occasion')),
  'journal: the painting is journaled in the page journal with its origin');
check(first.hung === null && ctx.state.artHung.every((s) => s === null) && ctx.unhungArt().length === 1,
  'paint: a visitor\u2019s invitation never hangs the piece; it waits in the gallery');
check(ctx.house.easelArtId === first.art.id,
  'render: the easel shows the fresh piece, still wet (house.easelArtId, the canvas scene\'s easel record)');
check(app.el('artGallery').children.length === 1
  && app.el('artGallery').children[0].textContent.includes(first.art.title),
  'render: the gallery lists the piece under its title');

/* ---- the being hangs it: a free frame first ---- */
const hang1 = ctx.beingHangArt('being-deliberate');
check(hang1 && hang1.slot === 1 && hang1.replaced === null && ctx.state.artHung[0] === 'art-1',
  'hang: the first hanging takes wall slot 1');
const hungEv = lastX('art_hung');
check(hungEv && hungEv.data.slot === 1 && hungEv.data.artworkId === 'art-1'
  && hungEv.data.origin === 'being-deliberate',
  'log: art_hung carries the slot, the artwork id and the being-deliberate origin');
check(ctx.house.slotArtIds[0] === 'art-1' && ctx.house.slotArtIds[1] === null,
  'render: slot 1\u2019s frame shows the piece; slot 2 is still bare (house.slotArtIds, pushed to the engine via setSlotArt)');

/* ---- a deliberate cycle chooses painting, and hangs its own work ---- */
ctx.lastDoneAt = {};
ctx.ACTIVITY_REGISTRY.forEach((e) => { if (e.id !== 'paint') ctx.lastDoneAt[e.id] = Date.now(); });
await ctx.deliberate('smoke battery');
check(ctx.lastPlan && ctx.lastPlan.selected === 'paint',
  'deliberate: with every rival freshly done and a bare easel behind it, the cycle selects Paint at the easel');
const cycleArt = lastX('art_created');
check(cycleArt && cycleArt.data.origin === 'being-deliberate' && cycleArt.data.seed === ctx.lastPlan.seed,
  'deliberate: the painting it made carries the plan\u2019s own seed (the cycle is replayable)');
check(ctx.state.artHung[1] === cycleArt.data.artworkId && lastX('art_hung').data.slot === 2,
  'deliberate: the new piece is hung in slot 2 as the second half of the paint visit');
if (ctx.lastPlan.ponder) {
  check(ctx.lastPlan.ponder.subject === 'what to paint',
    'ponder: when a ponder beat ran, its subject was the art subject ("what to paint")');
}

/* ---- the distributed slots: a third piece hangs in slot 3, and only
 * when every one of the 14 slots is full does a new piece wait, then
 * replace the longest-hung (updated for JD's per-room gallery ruling,
 * 2026-12-08: the home battery originally encoded the two-frame wall;
 * the multi-room truth is 14 slots, 2 to 3 per room, 4 in the studio) ---- */
const third = ctx.beingPaint('being-deliberate', 777);
check(third.hung && third.hung.slot === 3 && ctx.state.artHung[2] === third.art.id,
  'hang: with slots free elsewhere in the home, a fresh painting hangs in the next free slot (slot 3)');
let fillSeed = 1000;
while (ctx.state.artHung.includes(null)) ctx.beingPaint('being-deliberate', fillSeed++);
check(ctx.state.artHung.every((x) => x !== null) && ctx.state.artHung.length === ctx.GALLERY_SLOT_COUNT,
  'hang: the home fills all ' + ctx.GALLERY_SLOT_COUNT + ' distributed display slots before anything waits');
const waiting = ctx.beingPaint('being-deliberate', 7777);
check(waiting.hung === null && ctx.unhungArt().some((a) => a.id === waiting.art.id),
  'hang: with every slot in the home full, a fresh painting waits instead of displacing anything on its own');
ctx.state.artHungAt = ctx.state.artHungAt.map((_, i) => (i + 1) * 1000); /* slot 1 has hung the longest, deterministically */
const hang3 = ctx.beingHangArt('being-deliberate');
check(hang3 && hang3.slot === 1 && hang3.replaced === 'art-1' && ctx.state.artHung[0] === waiting.art.id,
  'hang: the hang-art act replaces the longest-hung piece (slot 1, the visitor-occasion piece)');
const repEv = lastX('art_replaced');
check(repEv && repEv.data.slot === 1 && repEv.data.artworkId === waiting.art.id
  && repEv.data.replacedArtworkId === 'art-1',
  'log: art_replaced names the slot, the new piece and the piece taken down');
await app.flushJournal();
check(app.journalOf('art').some((e) => e.text.includes('took down')),
  'journal: the replacement is journaled in plain words');

/* ---- the hang-art activity, chosen by a cycle of its own ---- */
check(ctx.unhungArt().some((a) => a.id === 'art-1'),
  'hang: the taken-down piece waits in the gallery again (nothing is destroyed by a replacement)');
ctx.lastDoneAt = {};
ctx.ACTIVITY_REGISTRY.forEach((e) => { ctx.lastDoneAt[e.id] = Date.now(); });
await ctx.deliberate('smoke battery');
check(ctx.lastPlan && ctx.lastPlan.selected === 'hangart',
  'deliberate: with an unhung piece waiting and everything else freshly done, the cycle selects Hang a painting');
check(ctx.state.artHung.includes('art-1'),
  'deliberate: the waiting piece is back on the wall by the being\u2019s own choice');
if (ctx.lastPlan.ponder) {
  check(ctx.lastPlan.ponder.subject === 'whether the home feels like theirs',
    'ponder: when a ponder beat ran, its subject was the home subject ("whether the home feels like theirs")');
}

/* ---- the overlay: a hung piece, shown larger ---- */
ctx.showArtOverlay('art-1');
check(app.el('artOverlay').hidden === false && app.el('artOverlayTitle').textContent.includes(ctx.titleOfArt('art-1')),
  'overlay: a hung piece opens large, under its own title');
ctx.closeArtOverlay();
check(app.el('artOverlay').hidden === true, 'overlay: it closes again');

/* ---- the bed: defaults, a change, and persistence ---- */
check(ctx.state.bed.blanket === '#7A4FD0' && ctx.state.bed.pillow === '#FFF4E0',
  'bed: the defaults are the colors the bed was first drawn with');
check(ctx.house.bedColors.blanket === '#7A4FD0'
  && ctx.house.bedColors.pillow === '#FFF4E0',
  'bed: the bed in the home wears the saved colors (house.bedColors, the bed piece\'s arg)');
check(app.el('blanketSwatches').children.length === 8 && app.el('pillowSwatches').children.length === 8,
  'bed: eight blanket swatches and eight pillow swatches stand ready');
ctx.setBedColor('blanket', '#B03A5B', 'visitor');
check(ctx.state.bed.blanket === '#B03A5B' && ctx.house.bedColors.blanket === '#B03A5B'
  && ctx.house.bedColors.shade !== '#B03A5B',
  'bed: a new blanket color lands on the bed at once, shading and all');
const bedEv = lastX('bed_colors');
check(bedEv && bedEv.data.slot === 'blanket' && bedEv.data.color === '#B03A5B' && bedEv.data.origin === 'visitor',
  'log: the redecoration is recorded with its slot, color and origin');
await app.flushJournal();
check(app.journalOf('home').some((e) => e.text.includes('redecorated') && e.text.includes('origin: visitor')),
  'journal: the redecoration is journaled with its origin');
ctx.saveNow();
const savedState = ctx.localStorage.getItem('tensorpets-web-state-v1');
const savedJournal = ctx.localStorage.getItem('tensorpets-web-journal-v1');
const app2 = await loadApp({ storage: { 'tensorpets-web-state-v1': savedState, 'tensorpets-web-journal-v1': savedJournal } });
check(app2.ctx.state.bed.blanket === '#B03A5B' && app2.ctx.state.bed.pillow === '#FFF4E0'
  && app2.ctx.house.bedColors.blanket === '#B03A5B',
  'bed: the colors persist across the state save / load, and the reloaded bed wears them');
check(app2.ctx.state.art.length === ctx.state.art.length
  && app2.ctx.state.artHung.includes('art-1'),
  'art: the paintings and the wall persist across the same save / load');

/* ---- the ten starter outfits: staged, proposed, decided, worn ---- */
check(ctx.STARTER_OUTFITS.length === 10, 'closet: exactly ten starter outfits');
check(new Set(ctx.STARTER_OUTFITS.map((o) => o.color)).size === 10,
  'closet: every starter outfit is a different color');
check(ctx.STARTER_OUTFITS.some((o) => o.wardrobe.pants === 'shorts')
  && ctx.STARTER_OUTFITS.some((o) => o.wardrobe.pants === 'jeans'),
  'closet: shorts and jeans are both in the mix');
check(ctx.STARTER_OUTFITS.some((o) => o.wardrobe.shoes === 'slippers')
  && ctx.STARTER_OUTFITS.some((o) => ['canvas', 'sneakers', 'boots'].includes(o.wardrobe.shoes)),
  'closet: slippers and shoes are both in the mix');
check(app.el('outfitRail').children.length === ctx.OUTFITS.length
  && ctx.OUTFITS.length === 20,
  'closet: the rail carries the earlier looks and the ten starters together');

/* A mock engine bridge, the dream battery's pattern: the avatar
 * path's calls land, the decide seals, and the page wears the staged
 * wardrobe through its own fallback record. */
let mockState = 0;
ctx.window.TensorBeingsEngine = {
  avatarProposeDefault: () => { mockState = 1; return { ok: true }; },
  avatarDecide: () => { mockState = 2; return { ok: true }; },
  avatarState: () => mockState,
  mirror: () => ({ ok: true, hasBody: true, hasSelfImage: true,
    form: 'anthropomorphic default', parts: 14, garments: 3, digest: 'abcdef0123456789',
    body: { appearanceState: 1, appearance: 'DECIDED', outfit: ['shirt', 'trousers', 'shoes'], accessories: [],
      position: { x: 50, y: 55 }, facingName: 'down', postureName: 'standing',
      activityName: 'idle', clipName: 'idle', frame: 0 } }),
  journalExport: () => ({ ok: true, entries: [], verify: { liveChain: 1, fileReplay: { ok: true, records: 0, head: 'abcdef0123' } } }),
};
ctx.engineReady = true;
const wornBefore = xlog('body_worn').length;
for (const preset of ctx.STARTER_OUTFITS) {
  ctx.bodyDecided = null;
  ctx.applyOutfit(preset);
  const staged = deepEq(ctx.state.wardrobe, preset.wardrobe) && ctx.state.color === preset.color;
  ctx.onAvatarPropose();
  ctx.onAvatarDecide();
  const wornEv = lastX('body_worn');
  const worn = wornEv && deepEq(wornEv.data.outfit, preset.wardrobe) && deepEq(ctx.wornOutfit(), preset.wardrobe);
  check(staged && worn, 'outfit: "' + preset.name + '" stages its garments, and Propose / Decide seals it as what the being wears (body_worn)');
}
check(xlog('body_worn').length === wornBefore + 10,
  'outfit: ten decisions, ten body_worn events; no new decision machinery was built');

process.exit(check.finish() ? 0 : 1);
