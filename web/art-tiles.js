'use strict';
/* ============================================================
   PIXEL HOUSE ENGINE — Art Crew A: tiles, rooms, furniture.
   web/art-tiles.js registers PXH.artA.

   A production port of the art direction study
   (tensorpets-art-study/web/art-study/index.html). The study's
   painters, production palette, and rendering rules are binding:
   Outline Umber #3A2318 everywhere, never pure black; 2-3 tones
   per surface; texture suggested, never noise. All artwork is
   original, drawn in code; Stardew was a mood reference only.

   Painters are pure functions of their arguments (plus hash2
   for texture): no Date, no Math.random.

   Drawing kit: PXH.kit(ctx) -> {ctx, R, OR, M}, plus
   PXH.makeCanvas, PXH.shade, PXH.hash2 (Engine Crew A). Local
   fallbacks below mirror the study's kit semantics exactly so
   this file also loads standalone.
   ============================================================ */
(function(){
  var PXH = window.PXH = window.PXH || {};

  /* ---- fallbacks (study-identical semantics) ---- */
  function shade(hex, f){
    if (PXH.shade) return PXH.shade(hex, f);
    var n = parseInt(hex.slice(1), 16);
    var r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * f)));
    var g = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * f)));
    var b = Math.min(255, Math.max(0, Math.round((n & 255) * f)));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function hash2(x, y){
    if (PXH.hash2) return PXH.hash2(x, y);
    var n = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
    n = (n ^ (n >> 13)) * 1274126177;
    return ((n ^ (n >> 16)) >>> 0) / 4294967295;
  }

  /* ================= floors (study port) ================= */
  function paintFloor(k, rx, ry, rw, rh, style){
    var ctx = k.ctx;
    ctx.save(); ctx.beginPath(); ctx.rect(rx, ry, rw, rh); ctx.clip();
    if (style === 'diamond'){
      k.R(rx, ry, rw, rh, '#F7C59F');
      for (var ty = ry; ty < ry + rh; ty += 16){
        for (var tx = rx; tx < rx + rw; tx += 16){
          var alt = ((tx / 16 + ty / 16) % 2 === 0);
          if (alt) k.R(tx, ty, 16, 16, '#F9CEAC');
          ctx.strokeStyle = '#D97B4A'; ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(tx + 8, ty + 1.5); ctx.lineTo(tx + 14.5, ty + 8);
          ctx.lineTo(tx + 8, ty + 14.5); ctx.lineTo(tx + 1.5, ty + 8);
          ctx.closePath(); ctx.stroke();
          k.R(tx + 7, ty + 7, 2, 2, '#EFA96F');
        }
      }
    } else {
      k.R(rx, ry, rw, rh, '#9A5A30');
      for (var py = ry; py < ry + rh; py += 8){
        var off = ((py / 8) % 2) * 16;
        for (var px = rx - 32 + off; px < rx + rw; px += 32){
          var hv = hash2(px, py);
          k.R(px, py, 32, 8, hv > 0.66 ? '#A5663A' : hv > 0.33 ? '#9A5A30' : '#8F522B');
          k.R(px, py, 32, 1, '#B97A42');
          k.R(px, py + 7, 32, 1, '#6E3E1E');
          k.R(px + 4 + Math.floor(hv * 18), py + 3, 7, 1, '#8A4E26');
          k.R(px + 1, py + 1, 1, 1, '#4A2A10'); k.R(px + 30, py + 6, 1, 1, '#4A2A10');
        }
      }
      ctx.strokeStyle = '#4A2A10'; ctx.lineWidth = 1;
      for (var gy = ry; gy <= ry + rh; gy += 8){ ctx.beginPath(); ctx.moveTo(rx, gy + .5); ctx.lineTo(rx + rw, gy + .5); ctx.stroke(); }
    }
    ctx.restore();
  }

  /* ================= room shell (study port) =================
     room = {id, x, y, w, h, wall, wash?, name, floor} */
  function paintRoomShell(k, room){
    paintFloor(k, room.x, room.y, room.w, room.h, room.floor || 'plank');
    if (room.wash) k.R(room.x, room.y + 36, room.w, room.h - 36, room.wash);
    /* north wall strip, 36 tall, in the room's own tint */
    k.R(room.x, room.y, room.w, 36, room.wall || '#F3E3C2');
    for (var wx = room.x + 8; wx < room.x + room.w - 4; wx += 16){
      k.R(wx, room.y + 8, 1, 1, '#D9BE8E'); k.R(wx, room.y + 20, 1, 1, '#D9BE8E');
      k.R(wx + 4, room.y + 14, 2, 2, '#E3CC9E');
    }
    k.R(room.x, room.y + 32, room.w, 4, '#8A5A30');       /* wainscot rail */
    k.R(room.x, room.y + 32, room.w, 1, '#D09A55');
    k.R(room.x, room.y + 35, room.w, 1, '#3A2318');
    /* baseboard at the room's south edge */
    k.R(room.x, room.y + room.h - 4, room.w, 4, '#8A5A30');
    k.R(room.x, room.y + room.h - 4, room.w, 1, '#3A2318');
    /* room name, lettered on the floor */
    var ctx = k.ctx;
    ctx.font = 'bold 8px monospace'; ctx.fillStyle = 'rgba(58,35,24,0.38)';
    ctx.fillText(room.name, room.x + 8, room.y + room.h - 10);
  }

  /* ================= outside + whole-plan frame =================
     Dark surround (#170B24) and a warm wood border framing the
     whole 640x480 plan as one object (study: paintHouse frame). */
  function paintOutside(k){
    k.R(0, 0, 640, 480, '#170B24');
    k.R(0, 0, 640, 480, 'rgba(0,0,0,0.35)');
    /* warm wood border ring, 7px */
    k.R(0, 0, 640, 7, '#9A5A30');   k.R(0, 0, 640, 3, '#D09A55');
    k.R(0, 473, 640, 7, '#9A5A30'); k.R(0, 477, 640, 3, '#54351D');
    k.R(0, 0, 7, 480, '#9A5A30');   k.R(633, 0, 7, 480, '#9A5A30');
    k.OR(0, 0, 640, 480);
    k.OR(7, 7, 626, 466);
  }

  /* ================= living column: runner, lamps, stairs ================= */
  /* The red runner (study: paintHall's carpet, worn down the middle),
     generalized to any rect. */
  function paintRunner(k, x, y, w, h){
    k.R(x, y, w, h, '#A62B25'); k.OR(x, y, w, h);
    if (w > 8 && h > 8){
      k.R(x + 4, y + 4, w - 8, h - 8, '#B03A5B');
      var stripeW = Math.max(2, Math.round(w / 9));
      k.R(x + Math.round((w - stripeW) / 2), y + 4, stripeW, h - 8, '#FFD93C');
    }
  }
  /* Wall lamp (study: paintHall's lamps), drawn at (x, y) top-left. */
  function paintWallLamp(k, x, y){
    k.R(x + 3, y, 2, 3, '#6E452A');                 /* bracket */
    k.R(x, y + 3, 8, 7, '#FFD93C'); k.OR(x, y + 3, 8, 7);
    k.R(x + 2, y + 5, 4, 3, '#FFE98A');
  }
  /* The staircase: "the house continues" (study: paintHall's south end),
     drawn at (x, y) top-left, 52 wide, 36 tall. */
  function paintStaircase(k, x, y){
    k.R(x, y, 52, 36, '#54351D'); k.OR(x, y, 52, 36);
    for (var s = 0; s < 5; s++){
      var sy = y + 2 + s * 6;
      k.R(x + 2, sy, 48, 5, s % 2 ? '#8A5A30' : '#A9713A');
      k.R(x + 2, sy, 48, 1, '#D09A55');
      k.R(x + 2, sy + 4, 48, 1, '#3A2318');
    }
    k.R(x, y, 4, 36, '#6E452A');
    k.R(x + 48, y, 4, 36, '#6E452A');
  }

  /* ================= window & front door (study ports) ================= */
  function paintWindow(k, x, y){
    k.R(x - 2, y - 2, 60, 32, '#8A5A30'); k.OR(x - 2, y - 2, 60, 32);
    k.R(x, y, 56, 28, '#BDEBFF');
    k.R(x, y, 26, 13, '#DFF6FF');
    k.R(x + 38, y + 5, 9, 9, '#FFD93C'); k.OR(x + 38, y + 5, 9, 9);
    k.R(x + 6, y + 17, 12, 3, '#FFFFFF'); k.R(x + 30, y + 20, 14, 3, '#FFFFFF');
    k.R(x + 26, y, 4, 28, '#8A5A30'); k.R(x, y + 12, 56, 4, '#8A5A30');
    k.R(x - 4, y + 28, 64, 4, '#6E452A'); k.OR(x - 4, y + 28, 64, 4);
  }
  function paintFrontDoor(k, x, y){
    k.R(x - 3, y - 3, 38, 52, '#8A5A30'); k.OR(x - 3, y - 3, 38, 52);
    k.R(x, y, 32, 46, '#6E452A'); k.OR(x, y, 32, 46);
    k.R(x + 5, y + 5, 22, 15, '#5B3822'); k.OR(x + 5, y + 5, 22, 15);
    k.R(x + 5, y + 25, 22, 15, '#5B3822'); k.OR(x + 5, y + 25, 22, 15);
    k.R(x + 24, y + 21, 4, 4, '#FFD93C'); k.OR(x + 24, y + 21, 4, 4);
    k.R(x - 5, y + 47, 42, 6, '#B03A5B'); k.OR(x - 5, y + 47, 42, 6);
    k.R(x - 5, y + 49, 42, 1, '#D96C86');
  }

  /* ================= gallery frame (unified wall slot) =================
     Wood frame + mat, in the study's slot grammar. If artCanvas is
     non-null it is blitted into the art area; if null, blank paper
     (the study's empty frame, kind 6). */
  function paintFrame(k, x, y, w, h, artCanvas){
    k.R(x, y, w, h, '#5A3A22'); k.OR(x, y, w, h);
    k.R(x + 3, y + 3, w - 6, h - 6, '#FFF4E0'); k.OR(x + 3, y + 3, w - 6, h - 6);
    if (artCanvas){
      k.ctx.drawImage(artCanvas, x + 5, y + 5, w - 10, h - 10);
      k.OR(x + 5, y + 5, w - 10, h - 10);
    } else {
      var ctx = k.ctx; ctx.strokeStyle = '#E3CC9E'; ctx.lineWidth = 1;
      ctx.strokeRect(x + 5.5, y + 5.5, w - 11, h - 11);
      k.R(x + Math.round(w / 2) - 2, y + h - 7, 4, 1, '#E3CC9E');
    }
  }

  /* ================= floor decals (layer 2) ================= */
  function paintRug(k, cx, cy){
    var ctx = k.ctx;
    ctx.fillStyle = '#6E45BE'; ctx.beginPath(); ctx.ellipse(cx, cy, 52, 26, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#FF9A3C'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(cx, cy, 52, 26, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#7A4FD0'; ctx.beginPath(); ctx.ellipse(cx, cy, 38, 17, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#FFD93C'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(cx, cy, 38, 17, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#8F63E0'; ctx.beginPath(); ctx.ellipse(cx, cy, 20, 8, 0, 0, Math.PI * 2); ctx.fill();
  }
  /* The bedroom rug (study: paintHouse layer 2, the red ellipse). */
  function paintBedroomRug(k, cx, cy){
    var ctx = k.ctx;
    ctx.fillStyle = '#A62B25'; ctx.beginPath(); ctx.ellipse(cx, cy, 46, 15, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#FFD93C'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(cx, cy, 38, 11, 0, 0, Math.PI * 2); ctx.stroke();
  }
  function paintCushion(k, x, y){
    var ctx = k.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.ellipse(x + 17, y + 20, 19, 4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#B03A5B'; ctx.beginPath(); ctx.ellipse(x + 17, y + 13, 18, 8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#C74A6B'; ctx.beginPath(); ctx.ellipse(x + 17, y + 11, 13, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#D96C86'; ctx.beginPath(); ctx.ellipse(x + 17, y + 10, 6, 2, 0, 0, Math.PI * 2); ctx.fill();
    k.R(x + 38, y + 8, 3, 6, '#FFD93C'); k.R(x + 37, y + 14, 5, 2, '#FFF4E0'); k.OR(x + 37, y + 14, 5, 2);
  }
  /* The kitchen runner (study port). Parameterized by the coordinator
   * at integration: the study baked its own kitchen's coordinates in;
   * production's kitchen sits elsewhere on the plan, so the runner
   * takes an origin. Called with no origin it paints at the study's
   * position (96,426), exactly as the study drew it. */
  function paintKitchenRunner(k, x, y){
    if (x === undefined) x = 96;
    if (y === undefined) y = 426;
    k.R(x, y, 96, 12, '#A62B25'); k.OR(x, y, 96, 12);
    k.R(x + 4, y + 3, 88, 6, '#B03A5B'); k.R(x + 32, y + 5, 32, 2, '#FFD93C');
  }
  /* The studio's paint drops (study: paintHouse layer 2). */
  function paintDrops(k, x, y){
    ['#FF6B9D','#4CC9F0','#FFD93C','#7BD88F'].forEach(function(c, i){
      k.R(x + i * 14, y + (i % 2) * 7, 3, 3, c);
      k.R(x + 8 + i * 11, y + 12 - (i % 3) * 4, 2, 2, c);
    });
  }

  /* ================= shared piece painters (study ports) =================
     Internal painters keep the study's (k, x, y, ...) signature;
     PIECES below wrap them in local coordinates. */
  function paintPlantAt(k, x, y, s){
    k.R(x + 3 * s, y + 10 * s, 10 * s, 7 * s, '#B5651D');
    k.R(x + 3 * s, y + 10 * s, 10 * s, 2 * s, '#D98E4A');
    k.OR(x + 3 * s, y + 10 * s, 10 * s, 7 * s);
    k.R(x + 7 * s, y + 4 * s, 2 * s, 7 * s, '#2F7D46');
    k.R(x + 2 * s, y + 2 * s, 5 * s, 4 * s, '#4CAF6D');
    k.R(x + 9 * s, y + 1 * s, 5 * s, 5 * s, '#4CAF6D');
    k.R(x + 5 * s, y - 2 * s, 5 * s, 4 * s, '#7BD88F');
    k.R(x + 3 * s, y + 3 * s, 2 * s, 2 * s, '#2F7D46');
    k.R(x + 11 * s, y + 4 * s, 2 * s, 2 * s, '#2F7D46');
  }
  function paintFactJar(k, x, y, s, content){
    k.R(x + 1 * s, y, 8 * s, 2 * s, '#6E452A');
    k.R(x + 1 * s, y, 8 * s, 1 * s, '#FFF6E8');
    k.R(x, y + 2 * s, 10 * s, 11 * s, '#CDEFFF'); k.OR(x, y + 2 * s, 10 * s, 11 * s);
    k.R(x + 1 * s, y + 6 * s, 8 * s, 6 * s, content);
    k.R(x + 1 * s, y + 3 * s, 2 * s, 9 * s, 'rgba(255,255,255,0.55)');
    k.R(x + 2 * s, y + 8 * s, 6 * s, 3 * s, '#FFF9EE'); k.OR(x + 2 * s, y + 8 * s, 6 * s, 3 * s);
  }
  function paintCookieJar(k, x, y, s){
    k.R(x + 2 * s, y, 7 * s, 2 * s, '#8A5A30');
    k.R(x + 1 * s, y + 2 * s, 9 * s, 2 * s, '#6E452A');
    k.R(x, y + 4 * s, 11 * s, 9 * s, '#CDEFFF'); k.OR(x, y + 4 * s, 11 * s, 9 * s);
    k.R(x + 2 * s, y + 7 * s, 3 * s, 3 * s, '#C98A4B'); k.R(x + 6 * s, y + 8 * s, 3 * s, 3 * s, '#C98A4B');
    k.R(x + 4 * s, y + 10 * s, 3 * s, 3 * s, '#B97A42');
    k.R(x + 3 * s, y + 7 * s, 1, 1, '#54351D'); k.R(x + 7 * s, y + 9 * s, 1, 1, '#54351D');
    k.R(x + 1 * s, y + 5 * s, 2 * s, 7 * s, 'rgba(255,255,255,0.55)');
  }
  var FACT_CONTENTS = ['#FFD93C','#FF9A3C','#7BD88F','#4CC9F0','#FF6B9D','#C39BFF'];

  function paintBedAt(k, x, y, arg){
    var blanket = (arg && arg.blanket) || '#A970FF';
    var pillow = (arg && arg.pillow) || '#FFF9EE';
    k.R(x + 4, y + 38, 84, 6, 'rgba(0,0,0,0.18)');
    k.R(x, y, 88, 12, '#6E452A'); k.OR(x, y, 88, 12);
    k.R(x + 4, y + 3, 80, 3, '#8A5A30');
    k.R(x + 2, y + 12, 84, 30, '#A9713A'); k.OR(x + 2, y + 12, 84, 30);
    k.R(x + 5, y + 15, 78, 24, '#FFF4E0');
    k.R(x + 8, y + 17, 26, 13, pillow); k.OR(x + 8, y + 17, 26, 13);
    k.R(x + 10, y + 19, 22, 2, '#E8DCC4');
    k.R(x + 38, y + 15, 45, 24, blanket);
    k.R(x + 38, y + 15, 45, 5, shade(blanket, 1.28));
    k.R(x + 38, y + 36, 45, 3, shade(blanket, 0.7));
    k.R(x + 58, y + 20, 2, 14, shade(blanket, 0.82));
  }
  function paintDresserAt(k, x, y){
    k.R(x + 8, y, 34, 8, '#C74A6B'); k.R(x + 8, y, 34, 3, '#D96C86');
    k.R(x, y + 8, 50, 26, '#6E452A'); k.OR(x, y + 8, 50, 26);
    k.R(x + 4, y + 12, 42, 8, '#54351D'); k.R(x + 4, y + 23, 42, 8, '#54351D');
  }
  function paintBookshelfAt(k, x, y){
    k.R(x, y, 64, 48, '#6E452A'); k.OR(x, y, 64, 48);
    var shelfCols = ['#B03A5B','#4CC9F0','#FFD93C','#7BD88F','#A970FF','#FF9A3C'];
    for (var s = 0; s < 3; s++){
      var sy = y + 4 + s * 15;
      k.R(x + 4, sy, 56, 11, '#4A2C15');
      for (var b = 0; b < 6; b++){
        var bx = x + 6 + b * 9, bh = 7 + Math.floor(hash2(b, s) * 3);
        k.R(bx, sy + 11 - bh, 6, bh, shelfCols[(b + s * 2) % 6]);
        k.R(bx, sy + 11 - bh, 6, 1, 'rgba(255,255,255,0.35)');
      }
      k.R(x + 3, sy + 11, 58, 2, '#8A5A30');
    }
  }
  function paintDeskBase(k, x, y, w){
    k.R(x + 2, y + 34, w - 4, 5, 'rgba(0,0,0,0.18)');
    k.R(x, y + 26, w, 7, '#A9713A'); k.OR(x, y + 26, w, 7);
    k.R(x, y + 26, w, 2, '#D09A55');
    k.R(x + 4, y + 33, 6, 14, '#6E452A'); k.R(x + w - 10, y + 33, 6, 14, '#6E452A');
    k.R(x + 14, y + 34, w - 28, 10, '#8A5A30'); k.OR(x + 14, y + 34, w - 28, 10);
    k.R(x + w / 2 - 1, y + 38, 2, 2, '#FFD93C');
  }
  function paintComputerDeskAt(k, x, y){
    paintDeskBase(k, x, y, 128);
    k.R(x + 40, y, 48, 30, '#241335'); k.OR(x + 40, y, 48, 30);
    k.R(x + 43, y + 3, 42, 21, '#4CC9F0');
    k.R(x + 43, y + 3, 42, 6, '#8ED8FF');
    var ctx = k.ctx; ctx.strokeStyle = '#140A24'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + 46, y + 20); ctx.lineTo(x + 54, y + 13);
    ctx.lineTo(x + 61, y + 17); ctx.lineTo(x + 70, y + 8); ctx.lineTo(x + 77, y + 12);
    ctx.lineTo(x + 83, y + 6); ctx.stroke();
    k.R(x + 60, y + 24, 8, 3, '#241335');
    k.R(x + 48, y + 28, 32, 3, '#2A1A4A'); k.OR(x + 48, y + 28, 32, 3);
    k.R(x + 8, y + 14, 6, 13, '#FF6B9D'); k.R(x + 15, y + 11, 6, 16, '#FFD93C');
    k.R(x + 22, y + 16, 6, 11, '#7BD88F'); k.R(x + 6, y + 26, 24, 2, '#6E452A');
    k.R(x + 108, y + 16, 10, 11, '#FFF4E0'); k.OR(x + 108, y + 16, 10, 11);
    k.R(x + 110, y + 18, 6, 3, '#B03A5B');
  }
  function paintContemplateDeskAt(k, x, y){
    paintDeskBase(k, x, y, 128);
    k.R(x + 38, y + 12, 24, 15, '#FFF4E0'); k.OR(x + 38, y + 12, 24, 15);
    k.R(x + 62, y + 12, 24, 15, '#EADFC8'); k.OR(x + 62, y + 12, 24, 15);
    k.R(x + 61, y + 12, 2, 15, '#B9A6E0');
    k.R(x + 42, y + 17, 16, 1, '#B9A6E0'); k.R(x + 42, y + 21, 16, 1, '#B9A6E0');
    k.R(x + 66, y + 17, 16, 1, '#B9A6E0'); k.R(x + 66, y + 21, 16, 1, '#B9A6E0');
    k.R(x + 106, y + 22, 10, 4, '#5B3FA0');
    k.R(x + 110, y + 10, 2, 12, '#5B3FA0');
    k.R(x + 104, y + 2, 14, 9, '#FFD93C'); k.OR(x + 104, y + 2, 14, 9);
    k.R(x + 107, y + 4, 8, 5, '#FFE98A');
    k.R(x + 16, y + 22, 5, 5, '#241335');
    var ctx = k.ctx; ctx.strokeStyle = '#4CC9F0'; ctx.beginPath();
    ctx.moveTo(x + 20, y + 22); ctx.lineTo(x + 27, y + 13); ctx.stroke();
  }
  function paintPantryAt(k, x, y){
    k.R(x + 3, y + 82, 54, 5, 'rgba(0,0,0,0.18)');
    k.R(x, y, 58, 86, '#C98A4B'); k.OR(x, y, 58, 86);
    k.R(x, y, 58, 4, '#E8B06E');
    k.R(x + 8, y - 3, 42, 3, '#54351D');
    for (var s = 0; s < 3; s++){
      var sy = y + 8 + s * 25;
      k.R(x + 5, sy, 48, 20, '#8A5A30');
      for (var j = 0; j < 4; j++){
        paintFactJar(k, x + 8 + j * 12, sy + 6, 1, FACT_CONTENTS[(j + s * 2) % 6]);
      }
      k.R(x + 4, sy + 20, 50, 3, '#6E452A');
    }
    k.R(x + 28, y + 6, 2, 76, '#6E452A');
    k.R(x + 24, y + 42, 3, 3, '#FFD93C'); k.R(x + 31, y + 42, 3, 3, '#FFD93C');
  }
  function paintKitchenCounterAt(k, x, y){
    /* one counter run: stove (west), sink (east), facts within reach.
       The stove burners are part of this piece, as in the study. */
    k.R(x, y + 22, 192, 9, '#E8DCC4'); k.OR(x, y + 22, 192, 9);
    k.R(x, y + 22, 192, 2, '#FFF9EE');
    k.R(x, y + 31, 192, 25, '#8A5A30'); k.OR(x, y + 31, 192, 25);
    k.R(x, y + 31, 192, 2, '#D09A55');
    for (var cx = 12; cx < 180; cx += 28){
      k.R(x + cx, y + 38, 16, 13, '#6E452A'); k.OR(x + cx, y + 38, 16, 13);
      k.R(x + cx + 7, y + 43, 2, 2, '#FFD93C');
    }
    k.R(x + 10, y + 23, 26, 7, '#3A3A44'); k.OR(x + 10, y + 23, 26, 7);
    k.R(x + 13, y + 25, 6, 4, '#14141A'); k.R(x + 25, y + 25, 6, 4, '#14141A');
    k.R(x + 16, y + 26, 2, 2, '#FF6B3C'); k.R(x + 27, y + 26, 2, 2, '#FF6B3C');
    k.R(x + 154, y + 23, 30, 7, '#B9C4CC'); k.OR(x + 154, y + 23, 30, 7);
    k.R(x + 157, y + 25, 24, 3, '#8E9AA2');
    k.R(x + 167, y + 16, 3, 8, '#8E9AA2'); k.R(x + 167, y + 16, 10, 2, '#8E9AA2');
    paintFactJar(k, x + 96, y + 9, 1, '#FFD93C');
    paintFactJar(k, x + 180, y + 9, 1, '#7BD88F');
    paintPlantAt(k, x + 38, y + 2, 1);
  }
  function paintFridgeAt(k, x, y){
    k.R(x + 3, y + 62, 36, 5, 'rgba(0,0,0,0.18)');
    k.R(x, y, 36, 66, '#DFF3EE'); k.OR(x, y, 36, 66);
    k.R(x, y, 36, 3, '#FFFFFF'); k.R(x, y + 26, 36, 2, '#9FB8B0');
    k.R(x + 31, y + 8, 3, 14, '#8E9AA2'); k.R(x + 31, y + 32, 3, 20, '#8E9AA2');
    k.R(x + 7, y + 10, 4, 4, '#FF6B9D'); k.R(x + 16, y + 16, 4, 4, '#FFD93C'); k.R(x + 9, y + 36, 4, 4, '#4CC9F0');
  }
  function paintKitchenTableAt(k, x, y){
    k.R(x + 6, y + 34, 56, 5, 'rgba(0,0,0,0.18)');
    k.R(x, y, 60, 34, '#A9713A'); k.OR(x, y, 60, 34);
    k.R(x, y, 60, 3, '#D09A55');
    k.R(x + 6, y + 6, 48, 22, '#FFF4E0'); k.OR(x + 6, y + 6, 48, 22);
    k.R(x + 12, y + 11, 36, 1, '#E3CC9E'); k.R(x + 12, y + 18, 36, 1, '#E3CC9E'); k.R(x + 12, y + 25, 36, 1, '#E3CC9E');
    paintCookieJar(k, x + 24, y + 6, 1);
    k.R(x + 10, y + 36, 10, 10, '#6E452A'); k.OR(x + 10, y + 36, 10, 10);
    k.R(x + 40, y + 36, 10, 10, '#6E452A'); k.OR(x + 40, y + 36, 10, 10);
  }
  function paintClosetAt(k, x, y){
    k.R(x + 3, y + 54, 62, 5, 'rgba(0,0,0,0.18)');
    k.R(x, y, 66, 56, '#5A3A22'); k.OR(x, y, 66, 56);
    k.R(x + 4, y + 4, 26, 48, '#6E452A'); k.OR(x + 4, y + 4, 26, 48);
    k.R(x + 36, y + 4, 26, 48, '#6E452A'); k.OR(x + 36, y + 4, 26, 48);
    var ctx = k.ctx; ctx.fillStyle = '#A970FF';
    ctx.beginPath(); ctx.moveTo(x + 12, y + 12); ctx.lineTo(x + 17, y + 8); ctx.lineTo(x + 22, y + 12);
    ctx.lineTo(x + 20, y + 12); ctx.lineTo(x + 20, y + 22); ctx.lineTo(x + 14, y + 22); ctx.lineTo(x + 14, y + 12); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#FF6B9D';
    ctx.beginPath(); ctx.moveTo(x + 44, y + 12); ctx.lineTo(x + 49, y + 8); ctx.lineTo(x + 54, y + 12);
    ctx.lineTo(x + 52, y + 12); ctx.lineTo(x + 52, y + 21); ctx.lineTo(x + 46, y + 21); ctx.lineTo(x + 46, y + 12); ctx.closePath(); ctx.fill();
    k.R(x + 26, y + 28, 3, 3, '#FFD93C'); k.R(x + 37, y + 28, 3, 3, '#FFD93C');
  }
  function paintMirrorAt(k, x, y){
    k.R(x + 2, y + 52, 24, 4, 'rgba(0,0,0,0.18)');
    k.R(x, y, 28, 54, '#5B3FA0'); k.OR(x, y, 28, 54);
    k.R(x + 3, y + 3, 22, 42, '#D9BFFF'); k.OR(x + 3, y + 3, 22, 42);
    k.R(x + 6, y + 6, 6, 30, 'rgba(255,244,224,0.6)');
    k.R(x + 14, y + 10, 3, 18, 'rgba(255,244,224,0.35)');
    k.R(x + 11, y + 45, 6, 5, '#5B3FA0');
    k.R(x + 6, y + 50, 16, 3, '#5B3FA0');
  }
  function paintFishTankAt(k, x, y){
    k.R(x + 2, y + 38, 40, 4, 'rgba(0,0,0,0.18)');
    k.R(x + 4, y + 26, 4, 14, '#6E452A'); k.R(x + 36, y + 26, 4, 14, '#6E452A');
    k.R(x, y + 22, 44, 5, '#A9713A'); k.OR(x, y + 22, 44, 5);
    k.R(x + 2, y, 40, 22, '#4CC9F0'); k.OR(x + 2, y, 40, 22);
    k.R(x + 2, y, 40, 4, '#8ED8FF');
    k.R(x + 4, y + 17, 36, 5, '#C98A4B');
    k.R(x + 34, y + 8, 4, 14, '#2F7D46'); k.R(x + 31, y + 5, 3, 6, '#4CAF6D'); k.R(x + 37, y + 4, 3, 7, '#4CAF6D');
    k.R(x + 10, y + 9, 6, 3, '#FF9A3C'); k.R(x + 15, y + 10, 2, 1, '#3A2318');
    k.R(x + 24, y + 13, 5, 2, '#FF6B9D'); k.R(x + 28, y + 13, 1, 1, '#3A2318');
    k.R(x + 8, y + 4, 2, 2, 'rgba(255,255,255,0.7)'); k.R(x + 20, y + 7, 1, 1, 'rgba(255,255,255,0.7)');
  }
  function paintEaselAt(k, x, y){
    var ctx = k.ctx;
    ctx.strokeStyle = '#6E452A'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x + 24, y); ctx.lineTo(x + 6, y + 58); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 24, y); ctx.lineTo(x + 42, y + 58); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 24, y + 10); ctx.lineTo(x + 24, y + 58); ctx.stroke();
    k.R(x + 4, y + 2, 40, 34, '#5A3A22'); k.OR(x + 4, y + 2, 40, 34);
    k.R(x + 7, y + 5, 34, 28, '#FFF4E0'); k.OR(x + 7, y + 5, 34, 28);
    k.R(x + 8, y + 6, 32, 12, '#8ED8FF');
    k.R(x + 30, y + 8, 5, 5, '#FFD93C');
    k.R(x + 8, y + 16, 32, 5, '#7BD88F'); k.R(x + 8, y + 20, 32, 13, '#3E9B4F');
    k.R(x + 24, y + 22, 16, 11, '#FFF4E0');
    k.R(x + 2, y + 34, 44, 5, '#5A3A22'); k.OR(x + 2, y + 34, 44, 5);
    k.R(x + 6, y + 30, 6, 6, '#FF6B9D'); k.OR(x + 6, y + 30, 6, 6);
    k.R(x + 15, y + 30, 6, 6, '#4CC9F0'); k.OR(x + 15, y + 30, 6, 6);
    k.R(x + 24, y + 30, 6, 6, '#FFD93C'); k.OR(x + 24, y + 30, 6, 6);
    k.R(x + 52, y + 44, 14, 12, '#6E452A'); k.OR(x + 52, y + 44, 14, 12);
    k.R(x + 52, y + 41, 14, 4, '#8A5A30');
  }
  function paintSmallEaselAt(k, x, y, kind){
    var ctx = k.ctx;
    ctx.strokeStyle = '#6E452A'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + 16, y + 4); ctx.lineTo(x + 5, y + 38); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 16, y + 4); ctx.lineTo(x + 27, y + 38); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 16, y + 8); ctx.lineTo(x + 16, y + 38); ctx.stroke();
    k.R(x + 3, y, 26, 20, '#5A3A22'); k.OR(x + 3, y, 26, 20);
    if (kind === 'wip'){
      k.R(x + 6, y + 3, 20, 14, '#FFF4E0'); k.OR(x + 6, y + 3, 20, 14);
      k.R(x + 6, y + 3, 20, 6, '#8ED8FF');
      k.R(x + 21, y + 4, 3, 3, '#FFD93C');
      k.R(x + 6, y + 9, 20, 2, '#7BD88F');
      k.R(x + 9, y + 13, 6, 1, '#B9A6E0');
    } else {
      k.R(x + 6, y + 3, 20, 14, '#FFF4E0'); k.OR(x + 6, y + 3, 20, 14);
      k.R(x + 8, y + 5, 16, 1, '#F1E4CB');
    }
    k.R(x + 1, y + 20, 30, 3, '#5A3A22'); k.OR(x + 1, y + 20, 30, 3);
  }
  function paintSupplyShelfAt(k, x, y){
    k.R(x, y, 50, 6, '#6E452A'); k.OR(x, y, 50, 6);
    k.R(x, y + 18, 50, 6, '#6E452A'); k.OR(x, y + 18, 50, 6);
    k.R(x + 4, y - 8, 8, 8, '#B03A5B'); k.R(x + 15, y - 10, 8, 10, '#4CC9F0');
    k.R(x + 26, y - 7, 8, 7, '#FFD93C'); k.R(x + 37, y - 9, 8, 9, '#7BD88F');
    paintFactJar(k, x + 5, y + 7, 1, '#C39BFF');
    k.R(x + 20, y + 8, 10, 10, '#FFF4E0'); k.OR(x + 20, y + 8, 10, 10);
    k.R(x + 36, y + 9, 9, 9, '#E8933C'); k.OR(x + 36, y + 9, 9, 9);
  }

  /* ---- new pieces in the study's grammar ---- */
  function paintSofaAt(k, x, y){
    /* warm gold sofa (production palette: Cat Face Sofa Gold). */
    k.R(x + 4, y + 36, 76, 5, 'rgba(0,0,0,0.18)');
    k.R(x + 6, y + 2, 72, 20, '#E8A33D'); k.OR(x + 6, y + 2, 72, 20);
    k.R(x + 6, y + 2, 72, 3, '#F2BC62');
    k.R(x + 40, y + 5, 2, 14, '#C9722A');
    k.R(x, y + 12, 12, 26, '#C9722A'); k.OR(x, y + 12, 12, 26);
    k.R(x + 72, y + 12, 12, 26, '#C9722A'); k.OR(x + 72, y + 12, 12, 26);
    k.R(x + 2, y + 14, 8, 3, '#E8A33D'); k.R(x + 74, y + 14, 8, 3, '#E8A33D');
    k.R(x + 12, y + 20, 29, 12, '#F0B45A'); k.OR(x + 12, y + 20, 29, 12);
    k.R(x + 43, y + 20, 29, 12, '#F0B45A'); k.OR(x + 43, y + 20, 29, 12);
    k.R(x + 12, y + 32, 60, 6, '#C9722A');
    k.R(x + 8, y + 38, 5, 4, '#6E452A'); k.R(x + 71, y + 38, 5, 4, '#6E452A');
  }
  function paintChairAt(k, x, y){
    k.R(x + 2, y + 34, 22, 4, 'rgba(0,0,0,0.18)');
    k.R(x + 3, y, 20, 18, '#A9713A'); k.OR(x + 3, y, 20, 18);
    k.R(x + 3, y, 20, 3, '#D09A55');
    k.R(x + 7, y + 6, 12, 8, '#8A5A30'); k.OR(x + 7, y + 6, 12, 8);
    k.R(x, y + 18, 26, 7, '#A9713A'); k.OR(x, y + 18, 26, 7);
    k.R(x, y + 18, 26, 2, '#D09A55');
    k.R(x + 3, y + 25, 4, 13, '#6E452A'); k.R(x + 19, y + 25, 4, 13, '#6E452A');
  }
  function paintKitchenStoveAt(k, x, y){
    /* a standalone stove/oven, split out of the counter run. */
    k.R(x + 2, y + 45, 36, 4, 'rgba(0,0,0,0.18)');
    k.R(x, y + 6, 40, 42, '#E8DCC4'); k.OR(x, y + 6, 40, 42);
    k.R(x, y + 6, 40, 2, '#FFF9EE');
    k.R(x, y, 40, 7, '#3A3A44'); k.OR(x, y, 40, 7);
    k.R(x + 3, y + 2, 8, 4, '#14141A'); k.R(x + 15, y + 2, 8, 4, '#14141A'); k.R(x + 27, y + 2, 8, 4, '#14141A');
    k.R(x + 5, y + 3, 2, 2, '#FF6B3C'); k.R(x + 29, y + 3, 2, 2, '#FF6B3C');
    for (var n = 0; n < 4; n++) k.R(x + 5 + n * 9, y + 10, 4, 4, '#FFD93C');
    k.R(x + 5, y + 18, 30, 22, '#3A3A44'); k.OR(x + 5, y + 18, 30, 22);
    k.R(x + 8, y + 21, 24, 12, '#14141A'); k.OR(x + 8, y + 21, 24, 12);
    k.R(x + 10, y + 23, 8, 3, 'rgba(255,255,255,0.35)');
    k.R(x + 3, y + 43, 34, 3, '#8E9AA2');
  }
  /* Miso's corner pieces (study: paintMisoCorner), in local coords. */
  function paintCatBedAt(k, x, y){
    var ctx = k.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.ellipse(x + 27, y + 14, 27, 4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#8A5BA6'; ctx.beginPath(); ctx.ellipse(x + 27, y + 9, 26, 10, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#C9A7EB'; ctx.beginPath(); ctx.ellipse(x + 27, y + 7, 19, 6, 0, 0, Math.PI * 2); ctx.fill();
  }
  function paintLitterBoxAt(k, x, y){
    /* local origin at the lid's top (study world offset (326,405)). */
    k.R(x, y + 3, 32, 18, '#6B5B8F'); k.OR(x, y + 3, 32, 18);
    k.R(x + 3, y, 26, 6, '#D9C9A8'); k.OR(x + 3, y, 26, 6);
    k.R(x + 8, y + 2, 5, 2, '#8A6D3B'); k.R(x + 18, y + 3, 6, 2, '#8A6D3B');
  }
  function paintScratchPostAt(k, x, y){
    /* local origin at the top cap's top (study world offset (327,346)). */
    k.R(x + 3, y + 6, 12, 34, '#C9A06A'); k.OR(x + 3, y + 6, 12, 34);
    for (var sy = y + 10; sy < y + 38; sy += 5) k.R(x + 3, sy, 12, 1, '#A87F45');
    k.R(x, y, 18, 7, '#8A5BA6'); k.OR(x, y, 18, 7);
    k.R(x + 2, y + 42, 14, 4, '#5A3A22'); k.OR(x + 2, y + 42, 14, 4);
  }
  function paintToyBoxAt(k, x, y){
    /* local origin at the yarn ball's top (study world offset (416,396)). */
    k.R(x, y + 8, 36, 26, '#5A3A22'); k.OR(x, y + 8, 36, 26);
    k.R(x, y + 8, 36, 5, '#4A2C15');
    k.R(x + 6, y, 10, 10, '#FF6B9D'); k.OR(x + 6, y, 10, 10);
    var ctx = k.ctx; ctx.strokeStyle = '#D94F7E'; ctx.beginPath();
    ctx.moveTo(x + 8, y + 4); ctx.lineTo(x + 14, y + 7); ctx.moveTo(x + 9, y + 8); ctx.lineTo(x + 13, y + 3); ctx.stroke();
    k.R(x + 22, y + 16, 9, 6, '#9AA3B2'); k.OR(x + 22, y + 16, 9, 6);
    k.R(x + 20, y + 17, 2, 2, '#9AA3B2'); k.R(x + 23, y + 17, 1, 1, '#241335');
  }
  function paintBowlsAt(k, x, y){
    /* food and water bowls as one piece (study: paintMisoCorner). */
    k.R(x, y, 18, 7, '#4CC9F0'); k.OR(x, y, 18, 7);
    k.R(x + 2, y + 1, 14, 2, '#B5651D');
    k.R(x + 22, y, 15, 7, '#7A4FD0'); k.OR(x + 22, y, 15, 7);
    k.R(x + 24, y + 1, 11, 2, '#4CC9F0');
  }

  /* ================= PIECES =================
     id -> {w, h, base, paint(k, arg)}. paint draws in LOCAL
     coordinates (0,0 = piece canvas top-left); base is the floor
     line in local px. Sizes/bases follow the study's
     buildFurniture registrations (local base = world base - y). */
  function piece(w, h, base, fn){
    return { w: w, h: h, base: base, paint: function(k, arg){ fn(k, arg); } };
  }
  var PIECES = {
    bed: piece(88, 44, 44, function(k, arg){ paintBedAt(k, 0, 0, arg); }),
    dresser: piece(50, 34, 34, function(k){ paintDresserAt(k, 0, 0); }),
    plant: piece(18, 20, 19, function(k){ paintPlantAt(k, 2, 2, 1); }),
    bookshelf: piece(64, 48, 48, function(k){ paintBookshelfAt(k, 0, 0); }),
    computerDesk: piece(128, 47, 47, function(k){ paintComputerDeskAt(k, 0, 0); }),
    contemplateDesk: piece(128, 47, 47, function(k){ paintContemplateDeskAt(k, 0, 0); }),
    kitchenCounter: piece(192, 56, 56, function(k){ paintKitchenCounterAt(k, 0, 0); }),
    pantry: piece(58, 87, 86, function(k){ paintPantryAt(k, 0, 0); }),
    kitchenTable: piece(60, 46, 46, function(k){ paintKitchenTableAt(k, 0, 0); }),
    fridge: piece(36, 67, 66, function(k){ paintFridgeAt(k, 0, 0); }),
    mirror: piece(28, 56, 56, function(k){ paintMirrorAt(k, 0, 0); }),
    fishTank: piece(44, 42, 42, function(k){ paintFishTankAt(k, 0, 0); }),
    closet: piece(66, 59, 59, function(k){ paintClosetAt(k, 0, 0); }),
    supplyShelf: piece(50, 34, 34, function(k){ paintSupplyShelfAt(k, 0, 10); }),
    easelMain: piece(68, 63, 61, function(k){ paintEaselAt(k, 0, 3); }),
    smallEaselBlank: piece(32, 40, 38, function(k){ paintSmallEaselAt(k, 0, 0, 'blank'); }),
    smallEaselWip: piece(32, 40, 38, function(k){ paintSmallEaselAt(k, 0, 0, 'wip'); }),
    sofa: piece(84, 42, 42, function(k){ paintSofaAt(k, 0, 0); }),
    chair: piece(26, 38, 38, function(k){ paintChairAt(k, 0, 0); }),
    kitchenStove: piece(40, 50, 48, function(k){ paintKitchenStoveAt(k, 0, 0); }),
    catBed: piece(54, 16, 15, function(k){ paintCatBedAt(k, 0, 0); }),
    litterBox: piece(32, 21, 21, function(k){ paintLitterBoxAt(k, 0, 0); }),
    scratchPost: piece(18, 46, 46, function(k){ paintScratchPostAt(k, 0, 0); }),
    toyBox: piece(36, 34, 34, function(k){ paintToyBoxAt(k, 0, 0); }),
    bowls: piece(37, 7, 7, function(k){ paintBowlsAt(k, 0, 0); })
  };

  PXH.artA = {
    paintFloor: paintFloor,
    paintRoomShell: paintRoomShell,
    paintOutside: paintOutside,
    paintRunner: paintRunner,
    paintWallLamp: paintWallLamp,
    paintStaircase: paintStaircase,
    paintWindow: paintWindow,
    paintFrontDoor: paintFrontDoor,
    paintFrame: paintFrame,
    paintRug: paintRug,
    paintBedroomRug: paintBedroomRug,
    paintKitchenRunner: paintKitchenRunner,
    paintCushion: paintCushion,
    paintDrops: paintDrops,
    PIECES: PIECES,
    /* glass rect of the mirror piece, in piece-local coords;
       the integration layer draws the reflection over it. */
    MIRROR_GLASS: { dx: 3, dy: 3, w: 22, h: 42 }
  };
})();
