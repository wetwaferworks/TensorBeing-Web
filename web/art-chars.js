/* Tensor Beings — Pixel House: character art (Art Crew B).
 * web/art-chars.js — registers PXH.chars. ONE file: JD's visitor
 * avatar, Miso the cat in all her behaviors, a pure expression
 * reader, and the study's framed slot motifs. Nothing here edits
 * the being's body system in app.js; JD is composed in the same
 * grammar (32x48 canvas, same sprite-map composition rules) and
 * Miso / the slots are ported from the art study
 * (tensorpets-art-study/web/art-study/index.html), which is the
 * binding style reference.
 *
 * JD'S BINDING GAIT AND GROUNDING RULES (from his study reviews):
 *  - Feet-line anchoring: standing feet at local y 37, seated at
 *    local y 40, on the 32x48 canvas; the contact shadow is drawn
 *    by the draw function, in world space, never bobbing: wide and
 *    dark on contact frames, smaller and lighter on passing
 *    frames, spread when seated.
 *  - Profile walk is a true four-beat gait: far leg drawn first,
 *    1px shorter (drawn a pixel lower in composed space, exactly
 *    as the study's composeBeing does it), shaded; the far arm
 *    swings with the far leg; stride synced to travel (one full
 *    walk cycle per 16px of floor — the caller's distance-driven
 *    frame does this; this file only renders the frame given).
 *  - Expressions are COMPOSED from emotion state: graphics may
 *    READ emotion state, never write it (see expressionFor).
 *
 * =====================================================================
 * VARIANTS — what a composer hook would need (for Engine Crew B)
 * =====================================================================
 * expressionFor(emotions) returns {eyes, mouth} variant ids:
 *   eyes:  'open' | 'calm' | 'bright' | 'narrow' | 'closed'
 *   mouth: 'smile' | 'soft' | 'flat' | 'open' | 'small'
 *
 * A composer (e.g. app.js bodyComposeFront / bodyComposeSide, NOT
 * edited by this crew) would consume them at exactly two draw steps:
 *
 *  1. THE EYE STEP. Front view: the two eye draws currently at
 *     local (11,9) and (18,9) on the 32x48 canvas (side view: the
 *     single eye at (12,9)). The variant changes only the pixels
 *     inside each eye's 3x3 cell:
 *       open:   the study's eyeS — 2x3 dark post, 1px white glint
 *               at the top-left. The neutral, awake eye.
 *       calm:   a low 2x2 block (lid lowered, no glint): the eye
 *               drawn one pixel lower and one shorter than open.
 *       bright: open plus a second glint pixel at bottom-right of
 *               the post (the app's existing 'bright' eye shape).
 *       narrow: a 2x1 slit at mid-height plus a 1px brow tick
 *               above the inner corner (suspicion, anger, grief).
 *       closed: a single 3x1 horizontal line at mid-height
 *               (sleep, deep boredom, contented blink held).
 *     Back view ('up') has no eye step; the variant is ignored
 *     there, exactly as the current composer ignores its face.
 *
 *  2. THE MOUTH STEP. Front view only: the mouth draw currently
 *     at local (14,13), a 4x2 cell. The variant changes only the
 *     pixels inside that cell:
 *       smile:  the study's mouthS — corner pixels up, 2px bar
 *               one row below center.
 *       soft:   a single 2px bar at center row (a small, quiet
 *               smile; no corner ticks).
 *       flat:   a single 4px bar at center row (neutral-to-tense
 *               straight mouth).
 *       open:   a 2x2 dark block centered in the cell (surprise,
 *               alarm, awe spoken aloud).
 *       small:  a single 1px dot/short 2px bar low in the cell
 *               (attentive listening, sadness held small).
 *     Side view draws only its 2x1 mouth tick at (10,13); a hook
 *     there could map 'open' to a 2x2 block and leave the rest as
 *     the tick. Lying poses keep their closed eye regardless.
 *
 * That is the whole hook: two draw steps, five shapes each, no
 * other step of the composition (hair, torso, arms, legs, props,
 * indicators) reads the variants. expressionFor itself is pure:
 * it allocates a fresh result, reads only its argument, and
 * never mutates the emotion state (or anything else).
 * =====================================================================
 */
'use strict';
(function (global) {
  var PXH = global.PXH = global.PXH || {};

  /* ---------- drawing kit ----------
   * Provided by Engine Crew A's house-engine.js as PXH.kit /
   * PXH.makeCanvas / PXH.shade, with the study's semantics. The
   * tiny local fallbacks below only keep this file loadable when
   * the engine has not registered yet; they implement the same
   * semantics and are never preferred over PXH's own. */
  function shade(hex, f) {
    if (typeof PXH.shade === 'function') return PXH.shade(hex, f);
    var n = parseInt(hex.slice(1), 16);
    var r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * f)));
    var g = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * f)));
    var b = Math.min(255, Math.max(0, Math.round((n & 255) * f)));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function makeCanvas(w, h) {
    if (typeof PXH.makeCanvas === 'function') return PXH.makeCanvas(w, h);
    var c = global.document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function drawMap(ctx, map, ox, oy, pal) {
    for (var y = 0; y < map.length; y++) {
      var row = map[y];
      for (var x = 0; x < row.length; x++) {
        var c = pal[row[x]];
        if (c) { ctx.fillStyle = c; ctx.fillRect(ox + x, oy + y, 1, 1); }
      }
    }
  }
  function kit(ctx) {
    if (typeof PXH.kit === 'function') return PXH.kit(ctx);
    return {
      ctx: ctx,
      R: function (x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); },
      OR: function (x, y, w, h) { ctx.strokeStyle = '#3A2318'; ctx.lineWidth = 1; ctx.strokeRect(x + .5, y + .5, w - 1, h - 1); },
      M: function (map, ox, oy, pal) { drawMap(ctx, map, ox, oy, pal); }
    };
  }
  function flipMap(map) { return map.map(function (r) { return r.split('').reverse().join(''); }); }

  /* =====================================================================
   * JD — the visitor avatar
   * =====================================================================
   * Grey hoodie with NEON-GREEN drawstrings, long dark hair, a
   * beard, and a gold "JD" nameplate on the chest. Skin and denim
   * from the production palette; the hoodie is grey with the
   * house outline umber #3A2318. Composed on the being's grammar:
   * head 16x13 at (8,3), torso at (10,16), arms at (7,17)/(22,17),
   * legs at (11,27)/(17,27); profile head at (10,3), torso side
   * at (12,16). Poses: 'idle', 'walk', and 'sit' (the seated
   * anchor, y 40, comes from the same rule as the being's sit).
   * Facing 'right' is composed as 'left' and flipped by drawJD,
   * exactly like the study's drawBeing. */
  var JD_NEON = '#39FF4A';       /* the drawstrings: neon green */
  var JD_GOLD = '#FFD93C';       /* the nameplate: crayon gold */
  var JD_PAL = {
    K: '#3A2318',                /* Outline Umber, JD's outline */
    S: '#F4C79B', s: '#DFA878',  /* Skin + shade (production palette) */
    H: '#241A20', h: '#171014',  /* long dark hair + shade */
    T: '#8A8D93', t: shade('#8A8D93', 0.72), /* hoodie grey + shade */
    P: '#3E5C9B', p: shade('#3E5C9B', 0.72), /* Jeans Blue + shade */
    B: '#FFF6E8',                /* canvas shoes */
    N: JD_NEON, G: JD_GOLD
  };
  var JD_SPR = {
    headFront: [
      "....KKKKKKKK....","..KKSSSSSSSSKK..",".KSSSSSSSSSSSSK.","KSSSSSSSSSSSSSSK",
      "KSSSSSSSSSSSSSSK","KSSSSSSSSSSSSSSK","KSSSSSSSSSSSSSSK","KSSSSSSSSSSSSSSK",
      "KSSSSSSSSSSSSSSK","KSSSSSSSSSSSSSSK",".KSSSSSSSSSSSSK.","..KKSSSSSSSSKK..",
      "....KKKKKKKK...."],
    headBackHair: [
      "....KKKKKKKK....","..KKHHHHHHHHKK..",".KHHHHHHHHHHHHK.","KHHHHHHHHHHHHHHK",
      "KHHHHHHHHHHHHHHK","KHHHHHHHHHHHHHHK","KHHHHHHHHHHHHHHK","KHHHHHHHHHHHHHHK",
      "KHHHHHHHHHHHHHHK","KHHHHHHHHHHHHHHK","KHHHHHHHHHHHHHHK",".KHHHHHHHHHHHHK.",
      "..KKHHHHHHHHKK.."],
    headSide: [
      "....KKKKKKK...","..KKSSSSSSSK..",".KSSSSSSSSSSK.","KSSSSSSSSSSSK.",
      "KSSSSSSSSSSSK.","SSSSSSSSSSSSK.","KSSSSSSSSSSSK.","KSSSSSSSSSSSK.",
      "KSSSSSSSSSSSK.",".KSSSSSSSSSSK.",".KSSSSSSSSSSK.","..KKSSSSSSSK..",
      "....KKKKKKK..."],
    /* long hair, front: falls past the shoulders (12 rows) */
    hairLong: [
      "....HHHHHHHH....","..HHHHHHHHHHHH..",".HHHHHHHHHHHHHH.","HHHHHHHHHHHHHHHH",
      "HHH..........HHH","HHH..........HHH","HHH..........HHH","HHH..........HHH",
      "HHH..........HHH","HHH..........HHH","HHH..........HHH","HHH..........HHH"],
    hairSideLong: [
      "....HHHHHHH...","..HHHHHHHHHK..",".HHHHHHHHHHK..","HHHHHHHHHHHK..",
      "HHHH.......K..","HHHH..........","HHHH..........","HHHH..........",
      "HHHH..........","HHHH..........","HHHH..........","HHHH.........."],
    /* the beard, front: a U around the mouth (mouth shows through
       the gap on row 3), chin full below it. Drawn at (8,10). */
    beardFront: [
      "HH............HH","HHH..........HHH",".HHH........HHH.",".HHHH......HHHH.",
      "..HHHHHHHHHHHH..","...HHHHHHHHHH...","....HHHHHHHH...."],
    /* the beard, profile: along the jaw, front of the face. (10,10) */
    beardSide: [
      "HH..........","HHH.........","HHHH........",".HHHH.......","..HHHH......","...HHH......"],
    torso: [
      "..TTTTTTTT..",".TTTTTTTTTT.","TTTTTTTTTTTT","TTTTTTTTTTTT","TTTTTTTTTTTT",
      "TTTTTTTTTTTT","TTTTTTTTTTTT","TTTTTTTTTTTT","TTTTTTTTTTTT","TTTTTTTTTTTT",
      ".TTTTTTTTTT."],
    torsoSide: [
      "..TTTTTT",".TTTTTTT","TTTTTTTT","TTTTTTTT","TTTTTTTT","TTTTTTTT",
      "TTTTTTTT","TTTTTTTT","TTTTTTTT","TTTTTTTT",".TTTTTTT"],
    armDown: ["TTT","TTT","TTT","SSS","SSS","SSS","SSS","SSS","SSS","SSS","SSS"],
    legStand: ["PPPP","PPPP","PPPP","PPPP","PPPP","PPPP","PPPP","PPPP","BBBB","BBBBB"],
    legStride: ["PPPP..","PPPP..",".PPPP.",".PPPP.",".PPPP.","..PPPP","..PPPP","..PPPP","..BBBB",".BBBBB"],
    legTrail: ["..PPPP","..PPPP",".PPPP.",".PPPP.",".PPPP.","PPPP..","PPPP..","PPPP..","BBBB..","BBBBB."],
    legsSit: ["PPPPPPP..PPPPPPP","PPPPPPP..PPPPPPP","PPPPPPP..PPPPPPP","BBBBBBB..BBBBBBB"],
    legSideStand: [".PPPP.",".PPPP.",".PPPP.",".PPPP.",".PPPP.",".PPPP.",".PPPP.",".PPPP.",".BBBB.","BBBBBB"],
    /* the profile gait, verbatim from the study: contact / stance /
       toe / swing, a quarter cycle apart */
    legGaitContact: ["...PPPP","...PPPP","..PPPP..","..PPPP..",".PPPP...",".PPPP...",".PPPP...",".PPPP...",".BBBB..","BBBBBB."],
    legGaitStance: [".PPPP.",".PPPP.",".PPPP.",".PPPP.",".PPPP.",".PPPP.",".PPPP.",".PPPP.",".BBBB.","BBBBBB"],
    legGaitToe: [".PPPP..",".PPPP..","..PPPP.","..PPPP.","..PPPP.","...PPPP","...PPPP","...PPPP","....BBB",".....BB"],
    legGaitSwing: ["..PPPP..","..PPPP..",".PPPP...",".PPPP...","PPPP....",".BBB....","BBBBB...","........","........","........"]
  };
  JD_SPR.legStrideF = flipMap(JD_SPR.legStride);
  JD_SPR.legTrailF = flipMap(JD_SPR.legTrail);

  function jdEye(ctx, x, y) {
    ctx.fillStyle = '#241335'; ctx.fillRect(x, y, 2, 3);
    ctx.fillStyle = '#FFF6E8'; ctx.fillRect(x, y, 1, 1);
  }
  function jdMouth(ctx, x, y) {
    ctx.fillStyle = '#241335';
    ctx.fillRect(x, y, 1, 1); ctx.fillRect(x + 3, y, 1, 1); ctx.fillRect(x + 1, y + 1, 2, 1);
  }
  /* hoodie details, front view: the hood roll behind the neck, the
     two neon drawstrings, the kangaroo pocket, and the gold JD
     nameplate (a gold plate, umber edge, the letters JD in dark
     pixels: J a hook at left, D a post-and-bowl at right). */
  function jdDetailsFront(ctx, bobY) {
    var R = function (x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    R(15, 17 + bobY, 1, 5, JD_NEON); R(17, 17 + bobY, 1, 5, JD_NEON);
    R(15, 22 + bobY, 1, 1, JD_NEON); R(17, 22 + bobY, 1, 1, JD_NEON);
    R(13, 24 + bobY, 7, 3, JD_PAL.t);                    /* pocket */
    R(12, 22 + bobY, 8, 4, JD_GOLD);                    /* nameplate */
    R(12, 22 + bobY, 8, 1, '#3A2318'); R(12, 25 + bobY, 8, 1, '#3A2318');
    R(13, 23 + bobY, 1, 2, '#3A2318'); R(14, 24 + bobY, 1, 1, '#3A2318'); /* J */
    R(16, 23 + bobY, 1, 2, '#3A2318'); R(17, 23 + bobY, 1, 1, '#3A2318');
    R(17, 24 + bobY, 1, 1, '#3A2318');                   /* D */
  }
  function jdDetailsSide(ctx, bobY) {
    var R = function (x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    R(14, 17 + bobY, 1, 4, JD_NEON);                    /* one drawstring, profile */
    R(12, 22 + bobY, 3, 3, JD_GOLD);                    /* the nameplate's edge */
    R(13, 23 + bobY, 1, 1, '#3A2318');
  }

  function composeJD(pose, facing, frame) {
    pose = pose || 'idle'; facing = facing || 'down'; frame = frame | 0;
    var cv = makeCanvas(32, 48);
    var ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 32, 48);
    var pal = JD_PAL;
    var bobY = 0;
    if (pose === 'walk') bobY = (frame === 1 || frame === 3) ? -1 : 0;
    if (pose === 'idle') bobY = frame === 1 ? 1 : 0;
    /* no shadow in here: the contact shadow is drawJD's, in world
       space, anchored to the floor plane under the feet */
    if (facing === 'left' || facing === 'right') {
      /* profile: far leg first, shaded and a pixel lower (the
         study's 1px-shorter far leg), half a cycle behind the
         near leg; the far arm swings with the far leg */
      var farLegPal = { P: pal.p, B: '#D9D0BE' };
      if (pose === 'walk') {
        var GAIT = [JD_SPR.legGaitContact, JD_SPR.legGaitStance, JD_SPR.legGaitToe, JD_SPR.legGaitSwing];
        var ARM_DY = [-2, 1, 2, -1];
        var fq = (frame + 2) % 4;
        drawMap(ctx, GAIT[fq], 13, 28 + bobY, farLegPal);
        drawMap(ctx, GAIT[frame], 12, 27 + bobY, pal);
        drawMap(ctx, JD_SPR.torsoSide, 12, 16 + bobY, pal);
        drawMap(ctx, JD_SPR.armDown, 18, 17 + bobY + ARM_DY[fq], { T: pal.t, S: pal.s });
        jdDetailsSide(ctx, bobY);
        drawMap(ctx, JD_SPR.armDown, 13, 17 + bobY + ARM_DY[frame], pal);
      } else if (pose === 'sit') {
        drawMap(ctx, JD_SPR.legsSit, 8, 29 + bobY, pal);
        drawMap(ctx, JD_SPR.torsoSide, 12, 16 + bobY, pal);
        jdDetailsSide(ctx, bobY);
        drawMap(ctx, JD_SPR.armDown, 13, 17 + bobY, pal);
      } else {
        drawMap(ctx, JD_SPR.legSideStand, 13, 28 + bobY, farLegPal);
        drawMap(ctx, JD_SPR.legSideStand, 12, 27 + bobY, pal);
        drawMap(ctx, JD_SPR.torsoSide, 12, 16 + bobY, pal);
        jdDetailsSide(ctx, bobY);
        drawMap(ctx, JD_SPR.armDown, 13, 17 + bobY, pal);
      }
      drawMap(ctx, JD_SPR.headSide, 10, 3 + bobY, pal);
      jdEye(ctx, 12, 9 + bobY);
      ctx.fillStyle = '#241335'; ctx.fillRect(10, 13 + bobY, 2, 1);
      drawMap(ctx, JD_SPR.beardSide, 10, 10 + bobY, pal);
      drawMap(ctx, JD_SPR.hairSideLong, 10, 2 + bobY, pal);
      return cv;
    }
    var back = facing === 'up';
    if (pose === 'sit') {
      drawMap(ctx, JD_SPR.legsSit, 8, 29 + bobY, pal);
    } else if (pose === 'walk' && !back) {
      /* front stride, the study's law: 0 = left planted forward /
         right trailing on its toe, 2 = the mirror, 1 and 3 = the
         passing beat, legs together, body up a pixel. The planted
         foot lands on the ground anchor, local y 37. */
      if (frame === 0) {
        drawMap(ctx, JD_SPR.legStride, 10, 27 + bobY, pal);
        drawMap(ctx, JD_SPR.legTrailF, 16, 26 + bobY, pal);
      } else if (frame === 2) {
        drawMap(ctx, JD_SPR.legTrail, 10, 26 + bobY, pal);
        drawMap(ctx, JD_SPR.legStrideF, 16, 27 + bobY, pal);
      } else {
        drawMap(ctx, JD_SPR.legStand, 11, 27 + bobY, pal);
        drawMap(ctx, JD_SPR.legStand, 17, 27 + bobY, pal);
      }
    } else {
      var lo = 0, ro = 0, ll = 0, rl = 0;
      if (pose === 'walk') {
        if (frame === 1) { lo = -1; rl = 1; }
        if (frame === 3) { ro = -1; ll = 1; }
      }
      drawMap(ctx, JD_SPR.legStand, 11 + lo, 27 + bobY + ll, pal);
      drawMap(ctx, JD_SPR.legStand, 17 + ro, 27 + bobY + rl, pal);
    }
    ctx.fillStyle = pal.S; ctx.fillRect(15, 14 + bobY, 2, 3);
    /* the hood, rolled behind the neck, over the hair's fall */
    ctx.fillStyle = pal.t; ctx.fillRect(11, 15 + bobY, 10, 2);
    ctx.fillStyle = pal.K; ctx.fillRect(11, 15 + bobY, 10, 1);
    drawMap(ctx, JD_SPR.torso, 10, 16 + bobY, pal);
    if (!back) jdDetailsFront(ctx, bobY);
    var swingL = 0, swingR = 0;
    if (pose === 'walk') {
      if (frame === 0) { swingL = -2; swingR = 2; }
      else if (frame === 2) { swingL = 2; swingR = -2; }
      else if (frame === 1) { swingL = 1; swingR = -1; }
      else { swingL = -1; swingR = 1; }
    }
    drawMap(ctx, JD_SPR.armDown, 7, 17 + bobY + swingL, pal);
    drawMap(ctx, JD_SPR.armDown, 22, 17 + bobY + swingR, pal);
    if (back) drawMap(ctx, JD_SPR.headBackHair, 8, 3 + bobY, pal);
    else drawMap(ctx, JD_SPR.headFront, 8, 3 + bobY, pal);
    if (!back) {
      drawMap(ctx, JD_SPR.beardFront, 8, 10 + bobY, pal);
      jdEye(ctx, 11, 9 + bobY); jdEye(ctx, 18, 9 + bobY);
      jdMouth(ctx, 14, 13 + bobY);
      drawMap(ctx, JD_SPR.hairLong, 8, 2 + bobY, pal);
    } else {
      /* from behind the long hair falls over the hood */
      drawMap(ctx, JD_SPR.hairLong, 8, 2 + bobY, pal);
    }
    return cv;
  }

  function drawJD(ctx, x, y, pose, facing, frame) {
    /* x, y = the ground point. The contact shadow lives on the
       floor plane and never bobs: wide/dark on contact frames,
       smaller/lighter on passing frames, spread when seated —
       the study's drawBeing numbers, unchanged. */
    pose = pose || 'idle'; facing = facing || 'down'; frame = frame | 0;
    var contact = (pose !== 'walk') || (frame === 0 || frame === 2);
    var shR = pose === 'sit' ? 15 : contact ? 12.5 : 10.5;
    var shA = pose === 'sit' ? 0.28 : contact ? 0.32 : 0.21;
    if (pose === 'idle') shA = 0.26;
    ctx.fillStyle = 'rgba(20,8,30,' + shA + ')';
    ctx.beginPath(); ctx.ellipse(Math.round(x), Math.round(y) - 1, shR, 3, 0, 0, Math.PI * 2); ctx.fill();
    var cv = composeJD(pose, facing === 'right' ? 'left' : facing, frame);
    var foot = pose === 'sit' ? 40 : 37;
    ctx.save();
    if (facing === 'right') { ctx.translate(Math.round(x) + 16, Math.round(y) - foot); ctx.scale(-1, 1); ctx.drawImage(cv, 0, 0); }
    else ctx.drawImage(cv, Math.round(x) - 16, Math.round(y) - foot);
    ctx.restore();
  }

  /* =====================================================================
   * Miso — the cat
   * =====================================================================
   * Palette and the sit / sit-blink / nap / tail maps are the
   * study's, verbatim (CAT_PAL / CAT_SIT / CAT_SIT_BLINK /
   * CAT_NAP / CAT_TAIL). The remaining behaviors are authored in
   * the same grammar: small maps, the same palette, every pose a
   * deterministic function of (behavior, tSec) — no Math.random,
   * no Date. (x, y) is her ground point; her own contact shadow
   * is drawn first, on the floor plane. */
  var CAT_PAL = { K: '#3A2318', G: '#E8933C', D: '#C9722A', W: '#FFF1DC', P: '#E88AA0', E: '#2E4A2A' };
  var CAT_SIT = [
    "..KK............KK..",".KGGK..........KGGK.",".KGPK..........KPGK.",".KGGGGGGGGGGGGGGGGK.",
    "..KGGGGGGGGGGGGGGK..","..KGDGGGGGGGGDGGK...","..KGGGGGGGGGGGGGGK..","..KGEKGGGGGGKGEK....",
    "...KGKGGGGGGKGK.....","....KGGGGGGGGK......","...KGGGGGGGGGGK.....","..KGGGGGGGGGGGGK....",
    "..KGGKGGGGGGKGGK....",".KGGGKGGGGGGKGGGK...",".KGGGGGGGGGGGGGGK...","..KKKKKKKKKKKKKK...."
  ];
  var CAT_SIT_BLINK = CAT_SIT.slice();
  CAT_SIT_BLINK[7] = "..KGGKGGGGGGKGGK....";
  /* watch: sitting upright, head turned toward the action — eyes
     shifted to one side of the face, ears perked a pixel taller */
  var CAT_WATCH = CAT_SIT.slice();
  CAT_WATCH[1] = ".KGGK..........KGGK.";
  CAT_WATCH[7] = "..KGGGEKGGGEKGGGK...";
  var CAT_NAP = [
    "......KK....................",".....KGGK...................","....KGGGGGKKKK..............",
    "...KGGGGGGGGGGGKKK..........","..KGGDGGGGGGGGGGGGGKKK......",".KGGGGGGGGGGGGGGGGGGGGK.....",
    ".KGWGGGGGGGGGGGGGGGDGGK.....","..KGGGGGGGGGGGGGGGGGGK......","...KKKKKKKKKKKKKKKKKK......."
  ];
  var CAT_TAIL = [
    "......KK",".....KGGK","....KGGK.","....KGGK.","...KGGK..","..KGGK...",".KGGK....",".KGGK...."
  ];
  /* side-profile body, head at the right, for walk / scamper.
     Legs are separate small maps so the step cycle can move them. */
  var CAT_SIDE = [
    ".....................KK...","....................KGGK..","...................KGGGGK.",
    "..KK..............KGEGGGK.",".KGGK..KGGGGGGGGKGGGGGGK..","..KGGKKGGDGGGGGGGGGGGGK...",
    "...KGGGGGGGGGGGGGGGGK.....","....KGGGGGGGGGGGGK........",".....KKKKKKKKKKK.........."
  ];
  var CAT_LEG_A = ["GG","GG","GG","GK"];   /* planted, vertical */
  var CAT_LEG_B = [".GG","GG.","GG.","GK."]; /* swinging forward */
  var CAT_LEG_C = ["GG.",".GG",".GG",".GK"]; /* trailing back */
  /* zoomies: the same cat, stretched long and low, ears back */
  var CAT_ZOOM = [
    "..............................KK..","..KK........................KGGK..",
    ".KGGK....KGGGGGGGGGGGGGGGGKGGGGK..","..KGGKKGGDGGGGGGGGGGGGGGGGGGK.....",
    "...KGGGGGGGGGGGGGGGGGGGGGGK.......","....KKKKKKKKKKKKKKKKKKKK.........."
  ];
  /* leap: body extended in the air, front paws reaching forward */
  var CAT_LEAP = [
    "......................KK......",".....................KGGK.....",
    "..KK................KGGGGK....",".KGGK..KGGGGGGGGKGGGGGGGKGG...",
    "..KGGKKGGDGGGGGGGGGGGGGGK.GG..","...KGGGGGGGGGGGGGGGGK......GG.",
    "....KGGGGGGGGGGGGK............",".....KKKKKKKKKKK.............."
  ];
  /* knead: a loaf seen from the front, low and wide; the paws are
     drawn pressing alternately in front of it */
  var CAT_KNEAD = [
    "....KK................KK....","...KGGK..............KGGK...","...KGGGGGGGGGGGGGGGGGGGGK...",
    "..KGGDGGGGGGGGGGGGGGGGDGGK..","..KGGGGGGGGGGGGGGGGGGGGGGK..","..KGEKGGGGGGGGGGGGGGKGEK....",
    "...KGGGGGGGGGGGGGGGGGGGK....","..KGGGGGGGGGGGGGGGGGGGGGGK..","..KKKKKKKKKKKKKKKKKKKKKKKK.."
  ];
  /* hide: she is inside the closet. All that shows is honest:
     two ear tips and the tip of her tail above the floor line. */
  var CAT_HIDE_EARS = ["KK....KK","GGK..KGG","GGK..KGG"];
  var CAT_HIDE_TAIL = ["....KK","...KGGK","...KGGK","..KGGK."];

  function catShadow(ctx, x, y, r, a) {
    ctx.fillStyle = 'rgba(20,8,30,' + a + ')';
    ctx.beginPath(); ctx.ellipse(Math.round(x), Math.round(y) - 1, r, 3, 0, 0, Math.PI * 2); ctx.fill();
  }
  function catSitBase(ctx, x, y, tSec, map) {
    var sway = Math.floor(tSec * 1.4) % 2;
    drawMap(ctx, CAT_TAIL, Math.round(x) + 8 + sway, Math.round(y) - 9, CAT_PAL);
    var blink = (tSec % 3.7) < 0.22;
    drawMap(ctx, blink && map === CAT_SIT ? CAT_SIT_BLINK : map, Math.round(x) - 10, Math.round(y) - 16, CAT_PAL);
  }
  function catNapDraw(ctx, x, y, tSec, vib) {
    var dx = vib ? (Math.floor(tSec * 6) % 2 ? 1 : 0) : 0;
    drawMap(ctx, CAT_NAP, Math.round(x) - 14 + dx, Math.round(y) - 9, CAT_PAL);
    if (!vib) {
      var zz = Math.floor(tSec) % 2;
      ctx.fillStyle = '#FFF6E8';
      var zx = Math.round(x) + 8, zy = Math.round(y) - 18 - zz;
      ctx.fillRect(zx, zy, 4, 1); ctx.fillRect(zx + 2, zy + 1, 1, 1); ctx.fillRect(zx, zy + 2, 4, 1);
      ctx.fillRect(zx + 6, zy - 4 - zz, 3, 1); ctx.fillRect(zx + 7, zy - 3 - zz, 1, 1); ctx.fillRect(zx + 6, zy - 2 - zz, 3, 1);
    }
  }
  function catSideDraw(ctx, x, y, tSec, fps, low) {
    /* stepping side-profile: four-beat leg cycle, tail up behind */
    var f = Math.floor(tSec * fps) % 4;
    var legs = [CAT_LEG_A, CAT_LEG_B, CAT_LEG_A, CAT_LEG_C];
    var bob = (f === 1 || f === 3) ? -1 : 0;
    var top = Math.round(y) - 11 + (low ? 2 : 0) + bob;
    var ox = Math.round(x) - 13;
    drawMap(ctx, CAT_TAIL, ox - 2, top - 3 + (f % 2), CAT_PAL);
    drawMap(ctx, legs[(f + 2) % 4], ox + 5, Math.round(y) - 4 + (low ? 1 : 0), CAT_PAL);
    drawMap(ctx, legs[f], ox + 17, Math.round(y) - 4 + (low ? 1 : 0), CAT_PAL);
    drawMap(ctx, CAT_SIDE, ox, top, CAT_PAL);
  }

  function drawMiso(ctx, x, y, behavior, tSec) {
    behavior = behavior || 'sit';
    tSec = (typeof tSec === 'number' && isFinite(tSec)) ? tSec : 0;
    var k = kit(ctx);
    switch (behavior) {
      case 'nap':
        catShadow(ctx, x, y, 15, 0.20);
        catNapDraw(ctx, x, y, tSec, false);
        break;
      case 'purr':
        /* curled loaf beside the being, eyes closed (the nap loaf
           reads closed-eyed), humming: a 1px vibration offset on
           alternate frames, and two soft purr ticks by her head */
        catShadow(ctx, x, y, 15, 0.24);
        catNapDraw(ctx, x, y, tSec, true);
        if (Math.floor(tSec * 2) % 2 === 0) {
          k.R(Math.round(x) + 12, Math.round(y) - 13, 3, 1, '#FFF1DC');
          k.R(Math.round(x) + 14, Math.round(y) - 16, 2, 1, '#FFF1DC');
        }
        break;
      case 'walk':
        catShadow(ctx, x, y, 13, 0.22);
        catSideDraw(ctx, x, y, tSec, 4, false);
        break;
      case 'scamper':
        catShadow(ctx, x, y, 13, 0.18);
        catSideDraw(ctx, x, y, tSec, 9, true);
        break;
      case 'zoomies': {
        catShadow(ctx, x, y, 16, 0.16);
        var fz = Math.floor(tSec * 10) % 3;
        drawMap(ctx, CAT_ZOOM, Math.round(x) - 16, Math.round(y) - 7, CAT_PAL);
        /* motion ticks behind her, cycling with the sprint */
        ctx.fillStyle = CAT_PAL.D;
        for (var i = 0; i < 3; i++) {
          var len = 3 + ((fz + i) % 3);
          ctx.fillRect(Math.round(x) - 22 - i * 3, Math.round(y) - 6 + i * 2, len, 1);
        }
        break;
      }
      case 'groom':
        catShadow(ctx, x, y, 15, 0.20);
        catSitBase(ctx, x, y, tSec, CAT_SIT);
        /* one front paw raised to her face, tongue out at it */
        k.R(Math.round(x) + 3, Math.round(y) - 13, 3, 4, CAT_PAL.G);
        k.R(Math.round(x) + 3, Math.round(y) - 13, 3, 1, CAT_PAL.K);
        k.R(Math.round(x) + 1, Math.round(y) - 10, 2, 1, CAT_PAL.P);
        break;
      case 'knead': {
        catShadow(ctx, x, y, 16, 0.26);
        /* the cushion she works on */
        k.R(Math.round(x) - 15, Math.round(y) - 3, 30, 3, '#B03A5B');
        k.R(Math.round(x) - 15, Math.round(y) - 3, 30, 1, '#D96C86');
        drawMap(ctx, CAT_KNEAD, Math.round(x) - 14, Math.round(y) - 12, CAT_PAL);
        /* front paws alternating the press, two frames */
        var leftDown = Math.floor(tSec * 2.4) % 2 === 0;
        k.R(Math.round(x) - 8, Math.round(y) - (leftDown ? 3 : 4), 4, 3, CAT_PAL.G);
        k.R(Math.round(x) + 4, Math.round(y) - (leftDown ? 4 : 3), 4, 3, CAT_PAL.G);
        k.R(Math.round(x) - 8, Math.round(y) - 1, 4, 1, CAT_PAL.K);
        k.R(Math.round(x) + 4, Math.round(y) - 1, 4, 1, CAT_PAL.K);
        break;
      }
      case 'hide':
        /* inside the closet: a sliver only — ear tips and the
           tail tip over the floor line, and barely a shadow */
        catShadow(ctx, x, y, 9, 0.10);
        drawMap(ctx, CAT_HIDE_EARS, Math.round(x) - 4, Math.round(y) - 3, CAT_PAL);
        drawMap(ctx, CAT_HIDE_TAIL, Math.round(x) + 7, Math.round(y) - 4, CAT_PAL);
        break;
      case 'leap':
        /* airborne on her arc (the DISTRACT jump onto the desk):
           the shadow stays on the ground, smaller and lighter;
           the body rides extended above it, paws forward */
        catShadow(ctx, x, y, 10, 0.13);
        drawMap(ctx, CAT_LEAP, Math.round(x) - 15, Math.round(y) - 20, CAT_PAL);
        break;
      case 'watch':
        catShadow(ctx, x, y, 15, 0.20);
        catSitBase(ctx, x, y, tSec, CAT_WATCH);
        break;
      case 'sit':
      default:
        catShadow(ctx, x, y, 15, 0.20);
        catSitBase(ctx, x, y, tSec, CAT_SIT);
        break;
    }
  }

  /* =====================================================================
   * expressionFor — a PURE reader of the being's emotion state
   * =====================================================================
   * Input: the 34-emotion state object (keys are the EMOTIONS
   * names from app.js, values 0..255). Missing keys read as 0;
   * non-numeric values read as 0. The input is never mutated.
   *
   * Mapping rule (evaluated in this fixed priority order, so the
   * result is deterministic for every vector, ties included):
   *  1. ALARM — Fear, Anxiety or Horror at >= 170, or Surprise at
   *     >= 180: eyes 'open' (the widest shape in this small set),
   *     mouth 'open'. A strong alarm shows even off the top.
   *  2. TENSION — Anger, Contempt or Disgust at >= 140 (or the
   *     dominant emotion): eyes 'narrow', mouth 'flat'.
   *  3. ELATION — Joy, Excitement, Triumph or Amusement at >= 150
   *     (or dominant): eyes 'bright', mouth 'smile'.
   *  4. GRIEF — Sadness, Disappointment, Guilt or Empathic Pain
   *     dominant, or Sadness at >= 150: eyes 'narrow' (drooped
   *     reads as narrowed in this set), mouth 'small'.
   *  5. DROWSE — Boredom dominant, or Boredom >= 160 with Interest
   *     < 80: eyes 'closed', mouth 'flat'.
   *  6. ATTENTION — Interest, Awe, Entrancement, Admiration or
   *     Aesthetic Appreciation dominant: eyes 'bright',
   *     mouth 'small' (listening, looking hard).
   *  7. CALM — Calmness, Relief or Satisfaction dominant:
   *     eyes 'calm', mouth 'soft'.
   *  8. WARMTH — Adoration, Romance, Pride, Nostalgia or Sympathy
   *     dominant: eyes 'calm', mouth 'smile'.
   *  9. DEFAULT (including the all-zero vector): eyes 'open',
   *     mouth 'soft' — the neutral, awake face.
   * "Dominant" = the highest-valued of the 34 known emotions;
   * ties break by the fixed EMOTIONS order below, never by key
   * order in the input object. The all-255 vector therefore
   * resolves by rule 1 (alarm cluster present at max). */
  var EMOTION_NAMES = [
    'Adoration','Admiration','Aesthetic Appreciation','Amusement','Anger','Anxiety','Awe',
    'Awkwardness','Boredom','Calmness','Confusion','Contempt','Craving','Disappointment',
    'Disgust','Empathic Pain','Entrancement','Envy','Excitement','Fear','Guilt','Horror',
    'Interest','Joy','Nostalgia','Pride','Relief','Romance','Sadness','Satisfaction',
    'Sexual Desire','Surprise','Sympathy','Triumph'
  ];
  var EYE_VARIANTS = ['open', 'calm', 'bright', 'narrow', 'closed'];
  var MOUTH_VARIANTS = ['smile', 'soft', 'flat', 'open', 'small'];
  function expressionFor(emotions) {
    var e = emotions || {};
    function v(name) {
      var n = e[name];
      return (typeof n === 'number' && isFinite(n)) ? Math.max(0, Math.min(255, n)) : 0;
    }
    function anyAtLeast(names, floor) {
      for (var i = 0; i < names.length; i++) if (v(names[i]) >= floor) return true;
      return false;
    }
    function isDominant(names) {
      for (var i = 0; i < names.length; i++) if (names[i] === dom) return true;
      return false;
    }
    var dom = null, domVal = -1;
    for (var i = 0; i < EMOTION_NAMES.length; i++) {
      var val = v(EMOTION_NAMES[i]);
      if (val > domVal) { domVal = val; dom = EMOTION_NAMES[i]; }
    }
    if (domVal <= 0) dom = null;   /* no signal anywhere: no dominant, the default face */
    if (anyAtLeast(['Fear', 'Anxiety', 'Horror'], 170) || v('Surprise') >= 180)
      return { eyes: 'open', mouth: 'open' };
    if (anyAtLeast(['Anger', 'Contempt', 'Disgust'], 140) || isDominant(['Anger', 'Contempt', 'Disgust']))
      return { eyes: 'narrow', mouth: 'flat' };
    if (anyAtLeast(['Joy', 'Excitement', 'Triumph', 'Amusement'], 150) || isDominant(['Joy', 'Excitement', 'Triumph', 'Amusement']))
      return { eyes: 'bright', mouth: 'smile' };
    if (isDominant(['Sadness', 'Disappointment', 'Guilt', 'Empathic Pain']) || v('Sadness') >= 150)
      return { eyes: 'narrow', mouth: 'small' };
    if (dom === 'Boredom' || (v('Boredom') >= 160 && v('Interest') < 80))
      return { eyes: 'closed', mouth: 'flat' };
    if (isDominant(['Interest', 'Awe', 'Entrancement', 'Admiration', 'Aesthetic Appreciation', 'Confusion']))
      return { eyes: 'bright', mouth: 'small' };
    if (isDominant(['Calmness', 'Relief', 'Satisfaction']))
      return { eyes: 'calm', mouth: 'soft' };
    if (isDominant(['Adoration', 'Romance', 'Pride', 'Nostalgia', 'Sympathy']))
      return { eyes: 'calm', mouth: 'smile' };
    return { eyes: 'open', mouth: 'soft' };
  }

  /* =====================================================================
   * slotMotif — the study's seven framed placeholder motifs
   * =====================================================================
   * Ported from the study's slotArt, unchanged: 0 sun over hills,
   * 1 stack of tensors, 2 moon and stars, 3 waves, 4 house with a
   * lit window, 5 garden rows, 6 empty frame. Each is rendered
   * once to a 32x27 canvas and cached. These dress scene frames
   * that hold no being artwork yet: procedural dressing, never
   * the being's work. */
  var slotCache = {};
  function slotMotif(kind) {
    kind = (kind | 0);
    if (kind < 0 || kind > 6) kind = 6;
    if (slotCache[kind]) return slotCache[kind];
    var cv = makeCanvas(32, 27);
    var k = kit(cv.getContext('2d'));
    k.R(0, 0, 32, 27, '#5A3A22'); k.OR(0, 0, 32, 27);
    k.R(3, 3, 26, 21, '#241335'); k.OR(3, 3, 26, 21);
    if (kind === 0) { /* sun over hills, in the being's own hand */
      k.R(4, 4, 24, 11, '#8ED8FF');
      k.R(22, 6, 4, 4, '#FFD93C');
      k.R(4, 13, 24, 4, '#7BD88F'); k.R(4, 16, 24, 8, '#3E9B4F');
      k.R(8, 15, 5, 2, '#2F7D46'); k.R(18, 18, 6, 2, '#2F7D46');
    } else if (kind === 1) { /* a stack of tensors */
      k.R(4, 4, 24, 20, '#2A1A4A');
      k.R(8, 16, 16, 6, '#A970FF'); k.R(10, 11, 12, 5, '#4CC9F0');
      k.R(12, 6, 8, 5, '#FFD93C');
      k.R(9, 17, 14, 1, '#C39BFF');
    } else if (kind === 2) { /* moon and stars */
      k.R(3, 3, 26, 21, '#1D1440');
      k.R(19, 6, 7, 7, '#FFD93C'); k.R(21, 5, 7, 7, '#1D1440');
      k.R(6, 6, 1, 1, '#FFF4E0'); k.R(9, 11, 1, 1, '#FFF4E0'); k.R(6, 17, 1, 1, '#FFF4E0');
      k.R(13, 7, 1, 1, '#FFF4E0'); k.R(15, 19, 2, 1, '#FFF4E0'); k.R(10, 20, 1, 1, '#FFF4E0');
    } else if (kind === 3) { /* waves */
      k.R(3, 3, 26, 21, '#2A6FA8');
      k.R(5, 8, 5, 1, '#4CC9F0'); k.R(13, 8, 5, 1, '#4CC9F0'); k.R(21, 8, 5, 1, '#4CC9F0');
      k.R(8, 13, 5, 1, '#4CC9F0'); k.R(16, 13, 5, 1, '#4CC9F0'); k.R(24, 13, 4, 1, '#4CC9F0');
      k.R(5, 18, 5, 1, '#4CC9F0'); k.R(13, 18, 5, 1, '#4CC9F0'); k.R(21, 18, 5, 1, '#4CC9F0');
      k.R(7, 7, 1, 1, '#FFF4E0'); k.R(18, 12, 1, 1, '#FFF4E0'); k.R(10, 17, 1, 1, '#FFF4E0');
    } else if (kind === 4) { /* a house with a lit window */
      k.R(3, 3, 26, 21, '#3A2A63');
      k.R(6, 5, 1, 1, '#FFF4E0'); k.R(24, 6, 1, 1, '#FFF4E0');
      k.R(3, 18, 26, 6, '#241335');
      k.R(11, 13, 10, 8, '#FFF4E0');
      k.R(10, 11, 12, 3, '#A62B25'); k.R(13, 9, 6, 2, '#A62B25');
      k.R(14, 15, 3, 3, '#FFD93C'); k.R(18, 16, 3, 5, '#6E452A');
    } else if (kind === 5) { /* garden rows */
      k.R(3, 3, 26, 7, '#8ED8FF');
      k.R(24, 4, 3, 3, '#FFD93C');
      k.R(3, 10, 26, 14, '#6E452A');
      k.R(3, 15, 26, 1, '#54351D'); k.R(3, 20, 26, 1, '#54351D');
      [6, 11, 16, 21, 25].forEach(function (gx, gi) {
        k.R(gx, 11, 2, 3, gi % 2 ? '#7BD88F' : '#4CAF6D');
        k.R(gx, 16, 2, 3, gi % 2 ? '#4CAF6D' : '#7BD88F');
        k.R(gx, 21, 2, 2, '#4CAF6D');
      });
    } else { /* kind 6: an empty frame, awaiting work */
      k.R(3, 3, 26, 21, '#FFF4E0');
      var ctx = k.ctx; ctx.strokeStyle = '#E3CC9E'; ctx.lineWidth = 1;
      ctx.strokeRect(5.5, 5.5, 21, 16);
      k.R(14, 20, 4, 1, '#E3CC9E');
    }
    slotCache[kind] = cv;
    return cv;
  }

  PXH.chars = {
    composeJD: composeJD,
    drawJD: drawJD,
    drawMiso: drawMiso,
    expressionFor: expressionFor,
    slotMotif: slotMotif,
    EYE_VARIANTS: EYE_VARIANTS,
    MOUTH_VARIANTS: MOUTH_VARIANTS,
    CAT_PAL: CAT_PAL,
    JD_PAL: JD_PAL
  };
})(typeof window !== 'undefined' ? window : globalThis);
