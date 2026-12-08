/* Tensorpets-Web app.js — dependency-free vanilla JS.
   Sections: constants · pet · state · chat (scripted, labelled) · journal
   (real SHA-256 hash chain) · wasm engine (real: engine.js bridge, Stage D
   reflective wiring) · engine-room probes · pack converter demo.
   Honesty rule of the house: anything that did not really happen is labelled
   as scripted, demo, scaffold or reserved, in the UI itself. */
'use strict';

/* ================= Constants (carried from the Tensor Pets prototype) ================= */
var EMOTIONS = [
  ['Adoration',40],['Admiration',55],['Aesthetic Appreciation',70],['Amusement',85],
  ['Anger',25],['Anxiety',45],['Awe',60],['Awkwardness',40],['Boredom',55],
  ['Calmness',150],['Confusion',40],['Contempt',15],['Craving',60],
  ['Disappointment',30],['Disgust',15],['Empathic Pain',35],['Entrancement',55],
  ['Envy',20],['Excitement',80],['Fear',30],['Guilt',20],['Horror',10],
  ['Interest',120],['Joy',105],['Nostalgia',50],['Pride',55],['Relief',70],
  ['Romance',35],['Sadness',30],['Satisfaction',110],['Sexual Desire',20],
  ['Surprise',55],['Sympathy',65],['Triumph',45]
];
var COLORS = [
  ['#A970FF','Tensor violet'],['#FF9A3C','Warm orange'],['#FF6B9D','Berry pink'],
  ['#4CC9F0','Signal sky'],['#7BD88F','Sprout green'],['#FFD93C','Crayon gold'],
  ['#D9BFFF','Pale lilac']
];
var PILLAR_DEFAULTS = {
  Personality:'Warm, curious, a little theatrical',
  Preferences:'Still learning, snack by snack',
  Memory:'Writes everything down in the journal',
  Mood:'Calm until proven bouncy'
};
var REPLIES = {
  hello:['Hello hello! Always good to see you.','Hi there! My tensors perked right up.',
    'Hey! I was just drifting through my feelings, waiting for a friendly signal.'],
  cheerful:['I feel like a freshly charged tensor, all sparkle and no static.',
    'Joy levels: excellent. I would high-five you in at least four bases.'],
  curious:['Ooh, a new signal. Tell me more, tell me everything.',
    'My attention heads all turned at once. What are we exploring?'],
  calm:['All quiet on the inner frontier. I am content to drift alongside you.',
    'Steady as a sealed hash. I am listening.'],
  nervous:['I am a little buzzy around the edges today. Stay close, would you?',
    'There is a static in my layers I cannot quite name. Keep chatting, it settles me.'],
  sleepy:['My eyelids are at about twelve percent opacity. Everything is... drifting.',
    'Boredom is just curiosity with the lights off. Wake me with a conversion?'],
  general:['Noted, logged, and felt, in that order.',
    'I turned that over in both hemispheres. Interesting shape.',
    'Somewhere between my layers, that landed warmly.']
};
var ZERO_HASH = '0000000000000000000000000000000000000000000000000000000000000000';
var GENESIS_TEXT = 'Journal opened. The Tensor Pets hash chain begins here; this genesis entry points back at a zero hash.';
var STATE_KEY = 'tensorpets-web-state-v1';
var JOURNAL_KEY = 'tensorpets-web-journal-v1';

/* ================= State ================= */
function clamp255(v){ return Math.max(0, Math.min(255, Math.round(v))); }
function freshEmotions(){
  var e = {};
  EMOTIONS.forEach(function(pair){ e[pair[0]] = clamp255(pair[1] + (Math.random()*24 - 12)); });
  return e;
}
function defaultState(){
  return {
    petName:'Glimmo', color:'#A970FF', accessory:'none', shape:'orb',
    emotions:freshEmotions(),
    pillars: JSON.parse(JSON.stringify(PILLAR_DEFAULTS)),
    messages:[{id:1, from:'pet', text:'Hello! I am your tensor pet. My replies are scripted for now; the converter down the page is a working demo, and my journal is real.'}],
    chatCount:0
  };
}
var state = defaultState();
var journal = [];
var nextMsgId = 2;

function loadPersisted(){
  try {
    var raw = localStorage.getItem(STATE_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.emotions) {
        state = Object.assign(defaultState(), parsed);
        var maxId = 1;
        state.messages.forEach(function(m){ if (m.id > maxId) maxId = m.id; });
        nextMsgId = maxId + 1;
      }
    }
    var jraw = localStorage.getItem(JOURNAL_KEY);
    if (jraw) { var j = JSON.parse(jraw); if (Array.isArray(j)) journal = j; }
  } catch (e) { /* storage unavailable: run in memory */ }
}
var saveTimer = null;
function scheduleSave(){
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 800);
}
function saveNow(){
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(journal));
  } catch (e) { /* run in memory */ }
}

/* ================= SHA-256 + journal (real, as in the prototype) ================= */
async function sha256hex(str){
  if (window.crypto && crypto.subtle) {
    var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map(function(b){ return b.toString(16).padStart(2,'0'); }).join('');
  }
  return null; /* no honest hash available in this context */
}
var appendChain = Promise.resolve();
function journalAppend(type, text){
  appendChain = appendChain.then(async function(){
    var seq = journal.length ? journal[journal.length-1].seq + 1 : 1;
    var prevHash = journal.length ? journal[journal.length-1].hash : ZERO_HASH;
    var ts = new Date().toISOString();
    var hash = await sha256hex(prevHash + seq + '|' + ts + '|' + type + '|' + text);
    if (hash === null) return; /* journal unavailable; the panel says so */
    journal.push({seq:seq, ts:ts, type:type, text:text, prevHash:prevHash, hash:hash});
    renderJournal();
    saveNow();
  });
  return appendChain;
}
async function ensureGenesis(){
  if (journal.length === 0) await journalAppend('genesis', GENESIS_TEXT);
  renderJournal();
}
async function verifyChain(){
  var btn = document.getElementById('verifyBtn');
  var out = document.getElementById('verifyResult');
  btn.disabled = true; btn.textContent = 'Verifying...';
  out.textContent = ''; out.className = 'jresult';
  var detail = null, prevHash = ZERO_HASH;
  for (var i = 0; i < journal.length; i++) {
    var e = journal[i];
    if (e.seq !== i + 1) { detail = 'Sequence gap at entry ' + e.seq + ': expected ' + (i + 1) + '.'; break; }
    if (e.prevHash !== prevHash) { detail = 'Entry ' + e.seq + ' does not point at the previous hash.'; break; }
    var h = await sha256hex(e.prevHash + e.seq + '|' + e.ts + '|' + e.type + '|' + e.text);
    if (h !== e.hash) { detail = 'Entry ' + e.seq + ' hash mismatch: the payload does not match its hash.'; break; }
    prevHash = e.hash;
  }
  if (detail === null) {
    out.textContent = 'PASS: All ' + journal.length + ' entries recomputed and linked correctly.';
    out.classList.add('pass');
  } else {
    out.textContent = 'FAIL: ' + detail;
    out.classList.add('fail');
  }
  btn.disabled = false; btn.textContent = 'Verify chain';
}
function renderJournal(){
  var list = document.getElementById('journalList');
  var count = document.getElementById('journalCount');
  if (!window.crypto || !crypto.subtle) {
    count.textContent = 'SHA-256 is unavailable in this browser context, so the journal is disabled rather than faked.';
    list.innerHTML = '';
    return;
  }
  count.textContent = journal.length + ' entries, each SHA-256 chained to the last';
  if (!journal.length) { list.innerHTML = '<p class="dim small">Writing the genesis entry...</p>'; return; }
  var html = '';
  for (var i = journal.length - 1; i >= 0; i--) {
    var e = journal[i];
    html += '<div class="jentry"><div class="jhead">'
      + '<span class="jseq">#' + e.seq + '</span>'
      + '<span class="jtype"></span>'
      + '<span class="jtime">' + new Date(e.ts).toLocaleString() + '</span>'
      + '<span class="jhash">sha ' + e.hash.slice(0,10) + '…</span></div>'
      + '<div class="jtext"></div></div>';
  }
  list.innerHTML = html;
  var heads = list.querySelectorAll('.jentry .jtype');
  var cards = list.querySelectorAll('.jentry .jtext');
  for (var j = 0; j < cards.length; j++) {
    heads[j].textContent = journal[journal.length - 1 - j].type;
    cards[j].textContent = journal[journal.length - 1 - j].text;
  }
}

/* ================= Pet rendering ================= */
var petAnim = 'idle';
var bounceTimer = null;
function bounce(){
  petAnim = 'bounce'; renderPet();
  if (bounceTimer) clearTimeout(bounceTimer);
  bounceTimer = setTimeout(function(){ if (petAnim === 'bounce') { petAnim = 'idle'; renderPet(); } }, 900);
}
function starPoints(cx, cy, r){
  var pts = [];
  for (var i = 0; i < 10; i++) {
    var rad = (i % 2 === 0) ? r : r * 0.45;
    var a = -Math.PI/2 + i * Math.PI/5;
    pts.push((cx + rad*Math.cos(a)).toFixed(1) + ',' + (cy + rad*Math.sin(a)).toFixed(1));
  }
  return pts.join(' ');
}
function petSVG(){
  var c = state.color, shape = state.shape, acc = state.accessory;
  var cls = petAnim === 'bounce' ? 'pet-bounce' : 'pet-bob';
  var s = '<svg viewBox="0 0 200 200" role="img" aria-label="Your tensor pet">';
  s += '<ellipse cx="100" cy="180" rx="52" ry="8" fill="#000" opacity="0.25"/>';
  s += '<g class="' + cls + '">';
  if (acc === 'cape') s += '<path d="M42 92 Q100 58 158 92 L168 176 Q100 198 32 176 Z" fill="#B03A5B"/>';
  if (shape === 'imp') {
    s += '<polygon points="60,68 44,28 82,50" fill="' + c + '"/>';
    s += '<polygon points="140,68 156,28 118,50" fill="' + c + '"/>';
  }
  if (shape === 'blob') {
    s += '<path d="M100 50 C138 50 158 84 155 116 C152 150 128 170 100 170 C72 170 48 150 45 116 C42 84 62 50 100 50 Z" fill="' + c + '"/>';
  } else if (shape === 'imp') {
    s += '<circle cx="100" cy="114" r="56" fill="' + c + '"/>';
  } else {
    s += '<circle cx="100" cy="112" r="58" fill="' + c + '"/>';
  }
  s += '<ellipse cx="100" cy="140" rx="30" ry="22" fill="#fff" opacity="0.14"/>';
  if (acc === 'santa') {
    s += '<path d="M62 62 Q100 20 138 62 L132 70 Q100 44 68 70 Z" fill="#D64545"/>';
    s += '<rect x="58" y="58" width="84" height="14" rx="7" fill="#FFF4E0"/>';
    s += '<circle cx="136" cy="34" r="9" fill="#FFF4E0"/>';
  }
  if (acc === 'leaf') {
    s += '<path d="M100 56 Q102 40 112 32" stroke="#3E7C4F" stroke-width="4" fill="none" stroke-linecap="round"/>';
    s += '<ellipse cx="88" cy="38" rx="13" ry="6" fill="#7BD88F" transform="rotate(-28 88 38)"/>';
    s += '<ellipse cx="114" cy="30" rx="12" ry="6" fill="#5CB870" transform="rotate(18 114 30)"/>';
  }
  s += '<circle cx="66" cy="122" r="8" fill="#FF9A7A" opacity="0.65"/>';
  s += '<circle cx="134" cy="122" r="8" fill="#FF9A7A" opacity="0.65"/>';
  s += '<g class="pet-eyes">'
     + '<circle cx="80" cy="106" r="7" fill="#241335"/><circle cx="120" cy="106" r="7" fill="#241335"/>'
     + '<circle cx="82.5" cy="103.5" r="2.4" fill="#FFF4E0"/><circle cx="122.5" cy="103.5" r="2.4" fill="#FFF4E0"/>'
     + '</g>';
  if (petAnim === 'bounce') {
    s += '<path d="M86 126 Q100 146 114 126 Q100 134 86 126 Z" fill="#241335"/>';
  } else {
    s += '<path d="M88 128 Q100 139 112 128" stroke="#241335" stroke-width="3.5" fill="none" stroke-linecap="round"/>';
  }
  if (shape === 'imp') {
    s += '<polygon points="90,132 95,132 92.5,140" fill="#FFF4E0"/>';
    s += '<polygon points="105,132 110,132 107.5,140" fill="#FFF4E0"/>';
  }
  if (acc === 'star') s += '<polygon points="' + starPoints(140, 140, 14) + '" fill="#FFD93C" stroke="#E0A81C" stroke-width="1.5"/>';
  s += '</g></svg>';
  return s;
}
function renderPet(){
  document.getElementById('petStage').innerHTML = petSVG();
  document.getElementById('petNameDisplay').textContent = state.petName;
  document.getElementById('headName').textContent = state.petName;
  document.getElementById('chatInput').placeholder = 'Message ' + state.petName + '...';
  var top = topEmotions(1)[0];
  document.getElementById('petFeeling').textContent = 'feeling ' + top[0].toLowerCase() + ' most of all';
  document.querySelectorAll('.swatch').forEach(function(b){
    b.setAttribute('aria-pressed', b.dataset.color === state.color ? 'true' : 'false');
  });
}

/* ================= State panel ================= */
function emo(name){ return state.emotions[name] || 0; }
function nudge(map){
  Object.keys(map).forEach(function(k){ state.emotions[k] = clamp255((state.emotions[k]||0) + map[k]); });
  renderState();
}
function topEmotions(n){
  return Object.keys(state.emotions).map(function(k){ return [k, state.emotions[k]]; })
    .sort(function(a,b){ return b[1]-a[1]; }).slice(0, n);
}
function moodInfo(){
  var pos = ['Joy','Calmness','Satisfaction','Excitement','Amusement','Interest','Relief','Pride','Triumph','Awe'];
  var neg = ['Anxiety','Sadness','Anger','Fear','Boredom','Disappointment'];
  function mean(list){ return list.reduce(function(s,k){ return s + emo(k); }, 0) / list.length; }
  var score = mean(pos) - mean(neg);
  var pct = Math.max(0, Math.min(100, ((score + 255) / 510) * 100));
  var word;
  if (emo('Anxiety') >= 170 || emo('Fear') >= 170) word = 'Anxious';
  else if (emo('Boredom') >= 165 && emo('Interest') < 110) word = 'Sleepy';
  else if (emo('Joy') >= 155) word = 'Bright';
  else if (emo('Interest') >= 150) word = 'Curious';
  else if (emo('Calmness') >= 145) word = 'Calm';
  else if (score > 25) word = 'Bright';
  else if (score < -25) word = 'Anxious';
  else word = 'Calm';
  return {word:word, pct:pct, score:score};
}
function renderState(){
  var m = moodInfo();
  document.getElementById('moodWord').textContent = m.word;
  document.getElementById('headMood').textContent = m.word;
  var knob = document.getElementById('valenceKnob');
  knob.style.left = m.pct + '%';
  document.getElementById('valenceBar').setAttribute('aria-label', 'Valence meter at ' + Math.round(m.pct) + ' percent');
  var t = topEmotions(3);
  document.getElementById('topFeelings').textContent =
    'Top feelings: ' + t[0][0] + ' ' + t[0][1] + ' · ' + t[1][0] + ' ' + t[1][1] + ' · ' + t[2][0] + ' ' + t[2][1];
  var html = '';
  EMOTIONS.forEach(function(pair){
    var v = state.emotions[pair[0]];
    html += '<div class="emorow"><span class="ename">' + pair[0] + '</span>'
      + '<span class="ebar"><span class="efill" style="display:block;width:' + (v/255*100) + '%"></span></span>'
      + '<span class="eval">' + v + '</span></div>';
  });
  document.getElementById('emoList').innerHTML = html;
  var pl = '';
  Object.keys(PILLAR_DEFAULTS).forEach(function(name){
    pl += '<div class="pillar-row"><span class="pname2">' + name + '</span>'
      + '<span class="pval"></span><span class="badge decided">DECIDED</span></div>';
  });
  var list = document.getElementById('pillarList');
  list.innerHTML = pl;
  var vals = list.querySelectorAll('.pval');
  Object.keys(PILLAR_DEFAULTS).forEach(function(name, i){ vals[i].textContent = state.pillars[name]; });
  renderPet();
  renderChatStatus();
}
function drift(){
  EMOTIONS.forEach(function(pair){
    var base = pair[1], cur = state.emotions[pair[0]];
    state.emotions[pair[0]] = clamp255(cur + (base - cur) * 0.04 + (Math.random()*10 - 5));
  });
  renderState();
}

/* ================= Chat (scripted, labelled) ================= */
var lastReply = '';
function pickReply(pool){
  var choices = pool.filter(function(t){ return t !== lastReply; });
  if (!choices.length) choices = pool;
  var t = choices[Math.floor(Math.random()*choices.length)];
  lastReply = t;
  return t;
}
function addMessage(from, text){
  state.messages.push({id: nextMsgId++, from: from, text: text});
  if (state.messages.length > 80) state.messages = state.messages.slice(-80);
  renderChat();
}
function renderChat(){
  var log = document.getElementById('chatLog');
  var html = '';
  state.messages.forEach(function(m){
    html += '<div class="msg ' + m.from + '"><div class="who"></div><div class="mt"></div></div>';
  });
  log.innerHTML = html;
  var nodes = log.querySelectorAll('.msg');
  state.messages.forEach(function(m, i){
    nodes[i].querySelector('.who').textContent = m.from === 'user' ? 'You' : state.petName + ' · scripted';
    nodes[i].querySelector('.mt').textContent = m.text;
  });
  log.scrollTop = log.scrollHeight;
  renderChatStatus();
}
function renderChatStatus(){
  var el = document.getElementById('chatStatus');
  if (!el) return;
  var top = topEmotions(1)[0];
  el.textContent = 'STATUS: ' + state.petName + ' is ' + moodInfo().word.toLowerCase()
    + ' · top feeling ' + top[0] + ' ' + top[1]
    + ' · ' + state.chatCount + ' messages from you · replies are scripted, state-aware';
}
function feelingsText(){
  var t = topEmotions(2);
  return 'Right now I feel mostly ' + t[0][0] + ' (' + t[0][1] + ' out of 255), with ' + t[1][0]
    + ' close behind at ' + t[1][1] + '. My mood reads ' + moodInfo().word
    + '. The full panel of 34 is over in State, if you want the whole weather report.';
}
function statePool(){
  if (emo('Anxiety') >= 165) return REPLIES.nervous;
  if (emo('Boredom') >= 165) return REPLIES.sleepy;
  if (emo('Joy') >= 155) return REPLIES.cheerful;
  if (emo('Interest') >= 150) return REPLIES.curious;
  if (emo('Calmness') >= 150) return REPLIES.calm;
  return REPLIES.general;
}
function petSay(text){
  setTimeout(function(){ addMessage('pet', text); scheduleSave(); }, 450);
}
function sendChat(rawText, kind){
  var text = (rawText || '').trim();
  if (!text) return;
  addMessage('user', text);
  state.chatCount += 1;
  nudge({Interest: 6, Amusement: 4});
  if (state.chatCount === 1) journalAppend('chat', 'First chat with ' + state.petName + '. The conversation begins.');
  var reply;
  if (kind === 'feelings') reply = feelingsText();
  else if (/feel|feeling|mood|how are you/i.test(text)) reply = feelingsText();
  else if (/^(hi|hello|hey)\b/i.test(text)) reply = pickReply(REPLIES.hello);
  else reply = pickReply(statePool());
  petSay(reply);
  scheduleSave();
}
function feedPet(){
  addMessage('user', 'Fed ' + state.petName + ' a tensor snack');
  nudge({Satisfaction: 22, Calmness: 12, Craving: -28, Joy: 6});
  journalAppend('emotion', 'Feeding: Satisfaction and Calmness rose, Craving fell. Tensor snacks work fast.');
  petSay(pickReply(REPLIES.cheerful));
  bounce();
  scheduleSave();
}

/* ================= Engine-room probes (real checks of the visitor's browser) ================= */
function runProbes(){
  var pw = document.getElementById('probeWasm');
  var hasWasm = typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
  var hasSimd = false, hasThreads = false;
  try { hasSimd = WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,26,11])); } catch (e) { /* no */ }
  try { hasThreads = typeof SharedArrayBuffer === 'function'; } catch (e) { /* no */ }
  pw.innerHTML = 'probe: WebAssembly <b>' + (hasWasm ? 'available' : 'NOT available') + '</b>'
    + ' · SIMD <b>' + (hasSimd ? 'yes' : 'no') + '</b>'
    + ' · shared memory <b>' + (hasThreads ? 'yes' : 'no') + '</b>'
    + ' · engine module itself: <b id="probeEngineState">loading…</b>';

  var pg = document.getElementById('probeGpu');
  if (!('gpu' in navigator)) {
    pg.innerHTML = 'probe: WebGPU <b>NOT available</b> in this browser · the converter design falls back to wasm SIMD, then to plain wasm (see CONVERTER-DESIGN.md)';
  } else {
    pg.innerHTML = 'probe: WebGPU <b>API present</b> · adapter details are requested by workstream 2 when it lands · kernels: <b>not landed yet</b>';
    if (navigator.gpu.requestAdapter) {
      navigator.gpu.requestAdapter().then(function(a){
        if (a) {
          var info = '';
          try { info = ' · adapter limits: maxBufferSize ' + a.limits.maxBufferSize + ', maxStorageBufferBindingSize ' + a.limits.maxStorageBufferBindingSize; } catch (e) { /* ignore */ }
          pg.innerHTML = 'probe: WebGPU <b>adapter found</b>' + info + ' · kernels: <b>not landed yet</b>';
        }
      }).catch(function(){ /* keep the API-present line */ });
    }
  }

  var ps = document.getElementById('probeStorage');
  var hasOPFS = !!(navigator.storage && navigator.storage.getDirectory);
  var hasCache = typeof caches === 'object';
  ps.innerHTML = 'probe: OPFS <b>' + (hasOPFS ? 'available' : 'not available') + '</b>'
    + ' · Cache API <b>' + (hasCache ? 'available' : 'not available') + '</b>'
    + ' · shard loader itself: <b>not landed yet</b>';
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then(function(est){
      if (est && est.quota) {
        ps.innerHTML += ' · this origin may keep about <b>' + (est.quota/1048576).toFixed(0) + ' MB</b> locally';
      }
    }).catch(function(){ /* keep the base line */ });
  }
}

/* ================= Pack converter core: converter.js =================
   The quantizers, the .nq2 v3 writer and the FNV-1a generation chain live in
   converter.js, loaded before this file, so the headless verifier
   (verify-converter.mjs) exercises the exact code this page runs. What is
   demo in the page is the INPUT: synthetic tensors seeded from the picked
   file's name and size, until the real checkpoint readers land
   (see CONVERTER-DESIGN.md). */
async function sha256BytesHex(bytes){
  if (!(window.crypto && crypto.subtle)) return 'unavailable in this browser context';
  var buf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buf)).map(function(b){ return b.toString(16).padStart(2,'0'); }).join('');
}

/* ---- converter UI state ---- */
var pickedFile = null;
var seats = { left: null, right: null };
var lastPack = null, childPack = null;
function convLog(line){
  var el = document.getElementById('convLog');
  if (el.dataset.empty) { el.textContent = ''; delete el.dataset.empty; }
  el.textContent += (el.textContent ? '\n' : '') + line;
  el.scrollTop = el.scrollHeight;
}
function download(name, data, type){
  var blob = data instanceof Blob ? data : new Blob([data], {type: type || 'application/octet-stream'});
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 400);
}
function seatCard(side){
  var card = document.getElementById(side === 'left' ? 'seatLeftCard' : 'seatRightCard');
  var s = seats[side];
  if (!s) {
    card.innerHTML = '<div class="stitle2">' + (side === 'left' ? 'Left' : 'Right') + ' hemisphere</div><div class="sempty">empty seat</div>';
    return;
  }
  card.innerHTML = '<div class="stitle2">' + (side === 'left' ? 'Left' : 'Right') + ' hemisphere</div>'
    + '<div>pack: <span class="mono">' + s.fileName + '</span></div>'
    + '<div>format: <b>' + s.format + '</b> · generation <span class="mono">' + genHex(s.gen) + '</span></div>'
    + '<div>' + s.bytes.length + ' bytes · SHA-256 <span class="mono">' + s.sha.slice(0, 16) + '…</span></div>'
    + '<div class="dim">demo seat: synthetic weights, nothing uploaded</div>';
}
function refreshConvButtons(){
  document.getElementById('dlPack').disabled = !lastPack;
  document.getElementById('dlSeat').disabled = !(seats.left || seats.right);
  document.getElementById('breedRun').disabled = !(seats.left && seats.right);
  document.getElementById('dlChild').disabled = !childPack;
}
async function runConversion(){
  var format = document.getElementById('convFormat').value;
  var seatSel = document.getElementById('convSeat').value;
  var seedText = pickedFile ? (pickedFile.name + ':' + pickedFile.size) : 'tensorpets-web-demo-seed';
  var t0 = performance.now();
  convLog('— conversion started (DEMO: synthetic tensors seeded from "' + seedText + '")');
  convLog('  target format: ' + format + ' · group 128 · binary16 scales · .nq2 v3 container');
  var model = syntheticTensors(strSeedHash(seedText));
  var totalW = model.reduce(function(s, e){ return s + e.t.rows * e.t.cols; }, 0);
  convLog('  input tensors: ' + model.length + ' · ' + totalW + ' weights (synthetic stand-ins for the real checkpoint)');
  var pack = quantizeModel(model, format);
  pack.sha = await sha256BytesHex(pack.bytes);
  pack.fileName = 'tensorpet-' + format.toLowerCase() + '-' + genHex(pack.gen) + '.nq2';
  var check = recomputeGeneration(pack.bytes);
  convLog('  quantized and packed in ' + (performance.now() - t0).toFixed(1) + ' ms'
    + ' · pack ' + pack.bytes.length + ' bytes (' + pack.tensorBytes + ' of them tensor bytes)');
  convLog('  generation ' + genHex(pack.gen) + ' · birthmark re-check from the written bytes: '
    + (check && check.ok ? 'MATCH' : 'MISMATCH') + ' · file SHA-256 ' + pack.sha.slice(0, 16) + '…');
  lastPack = pack;
  var targets = seatSel === 'both' ? ['left', 'right'] : [seatSel];
  targets.forEach(function(side){
    seats[side] = pack;
    seatCard(side);
    convLog('  seated as the ' + side + ' hemisphere (seat.json fields updated below)');
  });
  if (seatSel === 'both') convLog('  the default pass seats both hemispheres with the one pack, as pchie_pet does natively');
  journalAppend('convert', 'Demo conversion to ' + format + ' (synthetic tensors, seed "' + seedText + '"): generation '
    + genHex(pack.gen) + ', seated ' + targets.join(' + ') + '.');
  refreshConvButtons();
}
function buildSeatFile(){
  function entry(s){
    if (!s) return { seated: false };
    return { seated: true, family: s.family, bits: s.bits, format: s.format, generation: genHex(s.gen),
             tensors: s.tensors.length, file_sha256: s.sha, file_bytes: s.bytes.length, bytes: s.tensorBytes };
  }
  var seat = {
    format: 'tensor-pet-seat-v1',
    demo: true,
    provenance: 'Tensorpets-Web converter demo. Synthetic weights; no model ran; no journal was sealed by a live harness. '
      + 'Field shapes follow the seat.json contract written by pchie_pet in the Tensorpets repo; a production seat file is written by the wasm PCHIE port (workstream 1).',
    left: entry(seats.left),
    right: entry(seats.right),
    metacognate: 'Tensorpets-Web demo metacognate',
    metacognate_seat: entry(seats.left || seats.right),
    exchange: {
      said: '(demo) hello',
      reply: '[DEMO seat: no model ran. This file exists so the seat contract can be inspected end to end.]',
      engine_seconds: 0, prefill_seconds: 0, prompt_tokens: 0, threads: 0, stop: 'demo'
    },
    journal_head: ZERO_HASH,
    records: [],
    emotion_names: EMOTIONS.map(function(p){ return p[0]; }),
    emotion: {},
    mood: { valence: 0, arousal: 0, valence_decided: false, arousal_decided: false },
    pillars: PILLAR_DEFAULTS
  };
  return seat;
}
async function runBreed(){
  var outFormat = document.getElementById('breedFormat').value;
  var t0 = performance.now();
  convLog('— breeding started (DEMO recipe: per-weight mean of the two decoded parents)');
  var a = decodePack(seats.left), b = decodePack(seats.right);
  var childModel = a.map(function(ta, i){
    var w = new Float32Array(ta.w.length);
    for (var k = 0; k < w.length; k++) w[k] = (ta.w[k] + b[i].w[k]) / 2;
    return { name: ta.name, t: { rows: ta.rows, cols: ta.cols, w: w } };
  });
  childPack = quantizeModel(childModel, outFormat);
  childPack.sha = await sha256BytesHex(childPack.bytes);
  childPack.fileName = 'tensorpet-child-' + outFormat.toLowerCase() + '-' + genHex(childPack.gen) + '.nq2';
  var check = recomputeGeneration(childPack.bytes);
  convLog('  parents: left gen ' + genHex(seats.left.gen) + ' (' + seats.left.format + '), right gen '
    + genHex(seats.right.gen) + ' (' + seats.right.format + ')');
  convLog('  child: ' + outFormat + ' · generation ' + genHex(childPack.gen) + ' · ' + childPack.bytes.length + ' bytes'
    + ' · bred in ' + (performance.now() - t0).toFixed(1) + ' ms');
  convLog('  birthmark check, recomputed from the child bytes in this page: ' + (check && check.ok ? 'MATCH' : 'MISMATCH'));
  journalAppend('breed', 'Demo breeding: left gen ' + genHex(seats.left.gen) + ' x right gen ' + genHex(seats.right.gen)
    + ' -> child ' + outFormat + ' gen ' + genHex(childPack.gen) + ', birthmark ' + (check && check.ok ? 'MATCH' : 'MISMATCH') + '.');
  refreshConvButtons();
}
function onFilePicked(){
  var input = document.getElementById('convFile');
  var info = document.getElementById('convFileInfo');
  pickedFile = input.files && input.files[0] ? input.files[0] : null;
  if (!pickedFile) { info.textContent = 'no file picked yet'; return; }
  info.textContent = 'reading name, size and magic bytes only...';
  pickedFile.slice(0, 16).arrayBuffer().then(function(buf){
    var b = new Uint8Array(buf);
    var kind = 'unrecognized header';
    if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x47 && b[2] === 0x55 && b[3] === 0x46) kind = 'GGUF checkpoint';
    else if (b.length >= 4 && b[0] === 0x4E && b[1] === 0x51 && b[2] === 0x32 && b[3] === 0x00) kind = 'an .nq2 pack already (NQ2 stream)';
    else if (b.length >= 9) {
      var dv = new DataView(buf), hlen = Number(dv.getBigUint64(0, true));
      if (hlen > 0 && hlen < 268435456 && b[8] === 0x7B) kind = 'safetensors checkpoint (JSON header, ' + hlen + ' bytes)';
    }
    info.innerHTML = 'file: <b>' + pickedFile.name + '</b> · ' + pickedFile.size + ' bytes · detected: <b>' + kind + '</b>'
      + '<br>The file itself is never uploaded and, in this demo, never parsed beyond these bytes; '
      + 'its name and size seed the synthetic tensors so the flow produces a distinct pack per file.';
    convLog('file picked: ' + pickedFile.name + ' (' + pickedFile.size + ' bytes, ' + kind + ')');
  });
}

/* ================= Wasm engine (real, Stage D) =================
   engine.js (loaded before this file) creates window.TensorPetsEngine:
   it instantiates engine-wasm/build/engine.wasm with the module's two
   host imports and opens a pet session. Everything in this section is
   driven through that bridge and shows the engine's own returns and
   plain errors; nothing is simulated in JS. If the module cannot be
   fetched or instantiated, the controls stay disabled and the failure
   is shown in plain words. */
var engineReady = false;
function engineBox(id, text){ var el = document.getElementById(id); if (el) el.textContent = text; }
function setEngineControls(on){
  ['avatarProposeBtn','avatarDecideBtn','mirrorBtn','meditateBtn',
   'contemplateBtn','contemplateDecideBtn','engineJournalBtn'].forEach(function(id){
    var el = document.getElementById(id);
    if (el) el.disabled = !on;
  });
}
/* The avatar record as the ENGINE holds it: state first; the decided
 * record's fields come from a mirror call (the engine's pure read). */
function refreshAvatar(){
  var box = document.getElementById('avatarBox');
  if (!engineReady) return;
  var st = window.TensorPetsEngine.avatarState();
  if (st === -1) {
    box.textContent = 'The engine holds no self-image record. Mirror fails closed, '
      + 'and this panel shows no placeholder face and no invented default.';
    return;
  }
  if (st === 0) {
    box.textContent = 'The engine holds a PROPOSED self-image record (event 25 sealed). '
      + 'It is not the pet\u2019s self-image yet: mirror still fails closed until Decide runs.';
    return;
  }
  var m = window.TensorPetsEngine.mirror();
  if (!m.ok) { box.textContent = 'Engine error: ' + m.error; return; }
  box.textContent = 'DECIDED self-image record (event 26 sealed in the engine journal):\n'
    + 'form: ' + m.form + '\n'
    + 'parts: ' + m.parts + ' · garments: ' + m.garments + '\n'
    + 'record digest (SHA-256): ' + m.digest;
}
function renderEngineJournal(){
  var meta = document.getElementById('engineJournalMeta');
  var list = document.getElementById('engineJournalList');
  if (!engineReady) return;
  var j = window.TensorPetsEngine.journalExport();
  if (!j.ok) { meta.textContent = 'engine journal export failed: ' + j.error; list.innerHTML = ''; return; }
  var v = j.verify;
  var replay = v.fileReplay && v.fileReplay.ok
    ? 'file replay-verify PASS (' + v.fileReplay.records + ' records, head ' + v.fileReplay.head.slice(0, 10) + '…)'
    : 'file replay-verify FAILED' + (v.fileReplay && v.fileReplay.error ? ': ' + v.fileReplay.error : '');
  meta.textContent = 'engine session journal: ' + j.entries.length + ' records · live chain recompute '
    + (v.liveChain === 1 ? 'MATCH' : 'MISMATCH') + ' · ' + replay;
  if (!j.entries.length) { list.innerHTML = '<p class="dim small">The engine session has sealed no records yet.</p>'; return; }
  var html = '';
  for (var i = j.entries.length - 1; i >= 0; i--) {
    var e = j.entries[i];
    html += '<div class="jentry"><div class="jhead">'
      + '<span class="jseq">E#' + e.seq + '</span>'
      + '<span class="jtype"></span>'
      + '<span class="jhash">head ' + e.head.slice(0, 10) + '…</span></div>'
      + '<div class="jtext"></div></div>';
  }
  list.innerHTML = html;
  var types = list.querySelectorAll('.jentry .jtype');
  var texts = list.querySelectorAll('.jentry .jtext');
  for (var k = 0; k < texts.length; k++) {
    var ent = j.entries[j.entries.length - 1 - k];
    types[k].textContent = 'engine · ' + ent.event;
    texts[k].textContent = ent.what || '(act seal: the record carries its code and counts, no content text)';
  }
}
function onAvatarPropose(){
  var r = window.TensorPetsEngine.avatarProposeDefault();
  if (!r.ok) engineBox('avatarBox', 'Engine error: ' + r.error);
  refreshAvatar();
  renderEngineJournal();
}
function onAvatarDecide(){
  var r = window.TensorPetsEngine.avatarDecide();
  if (!r.ok) engineBox('avatarBox', 'Engine error: ' + r.error);
  refreshAvatar();
  renderEngineJournal();
}
function onMirror(){
  var m = window.TensorPetsEngine.mirror();
  if (!m.ok) { engineBox('mirrorBox', 'Mirror (engine, fail closed): ' + m.error); return; }
  engineBox('mirrorBox', 'Mirror (engine): the DECIDED self-image record.\n'
    + 'form: ' + m.form + ' · parts: ' + m.parts + ' · garments: ' + m.garments + '\n'
    + 'record digest (SHA-256): ' + m.digest);
}
function onMeditate(){
  var raw = document.getElementById('meditateWindow').value.trim();
  var win = /^\d+$/.test(raw) ? parseInt(raw, 10) : 0;
  var r = window.TensorPetsEngine.meditate(win);
  if (!r.ok) { engineBox('meditateBox', 'Meditate (engine error): ' + r.error); return; }
  var emo = r.emotions.length
    ? r.emotions.map(function(e){ return e.name + ' ' + e.value; }).join(' · ')
    : 'none set (the engine session\u2019s emotion pillar has no categories set; nothing is invented here)';
  engineBox('meditateBox', 'Meditate (engine): the meditation saw journal length '
    + r.journalLength + ' with a window of ' + r.journalWindow + ' entries.\n'
    + 'Emotion categories set in the engine pillars: ' + emo + '\n'
    + 'One act record (event 23) was sealed into the engine journal; see it below.');
  renderEngineJournal();
}
function onContemplate(){
  var target = parseInt(document.getElementById('contemplateTarget').value, 10);
  var key = document.getElementById('contemplateKey').value;
  var value = document.getElementById('contemplateValue').value;
  var reasoning = document.getElementById('contemplateReasoning').value;
  var r = window.TensorPetsEngine.contemplate(target, key, value, reasoning);
  if (!r.ok) { engineBox('contemplateBox', 'Contemplate (engine error): ' + r.error); renderEngineJournal(); return; }
  engineBox('contemplateBox', 'Contemplate (engine): the proposal now sits PROPOSED in the '
    + r.target + ' pillar (key "' + r.key + '"), undecided, exactly as the engine\u2019s proposal '
    + 'path leaves it. Contemplation cannot decide it. The act seal (event 24) and the '
    + 'proposal path\u2019s own propose record are in the engine journal below.');
  renderEngineJournal();
}
function onContemplateDecide(){
  var r = window.TensorPetsEngine.contemplateDecide();
  if (!r.ok) {
    engineBox('contemplateBox', 'Decide-through-contemplation (the engine\u2019s refusal, in its own words): ' + r.error);
  } else {
    engineBox('contemplateBox', 'Unexpected: the engine accepted the bypass. (Upstream fails closed; if you see this, the engine changed.)');
  }
  renderEngineJournal();
}
async function initEngine(){
  var status = document.getElementById('reflectStatus');
  var probe = document.getElementById('probeEngineState');
  if (!window.TensorPetsEngine) {
    var msg = 'engine bridge (engine.js) did not load; the reflective controls stay disabled.';
    if (status) status.textContent = 'Engine: ' + msg;
    engineBox('avatarBox', msg);
    document.getElementById('engineJournalMeta').textContent = msg;
    return;
  }
  try {
    var r = await window.TensorPetsEngine.load();
    if (!r.ok) throw new Error(r.error);
    engineReady = true;
    setEngineControls(true);
    var line = 'Engine: live. engine.wasm (' + r.wasmBytes + ' bytes, ' + r.exports
      + ' exports) instantiated and a pet session is open in it.';
    if (status) status.textContent = line;
    if (probe) probe.textContent = 'landed and live in this page (session open; reflective API wired)';
    refreshAvatar();
    renderEngineJournal();
  } catch (e) {
    var failMsg = 'Engine failed to load: ' + (e && e.message ? e.message : e)
      + ' The reflective controls stay disabled; nothing here is simulated in their place.';
    if (status) status.textContent = failMsg;
    if (probe) probe.textContent = 'failed to load in this browser (see the Reflect panel)';
    engineBox('avatarBox', failMsg);
    document.getElementById('engineJournalMeta').textContent = failMsg;
  }
}

/* ================= Wiring ================= */
function buildSwatches(){
  var box = document.getElementById('swatches');
  COLORS.forEach(function(pair){
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch';
    btn.dataset.color = pair[0];
    btn.style.background = pair[0];
    btn.title = pair[1];
    btn.setAttribute('aria-label', pair[1]);
    btn.setAttribute('aria-pressed', pair[0] === state.color ? 'true' : 'false');
    btn.addEventListener('click', function(){
      state.color = pair[0];
      renderPet();
      scheduleSave();
    });
    box.appendChild(btn);
  });
}
function init(){
  loadPersisted();
  buildSwatches();
  document.getElementById('nameInput').value = state.petName;
  document.getElementById('shapeSel').value = state.shape;
  document.getElementById('accSel').value = state.accessory;
  document.getElementById('nameInput').addEventListener('input', function(e){
    state.petName = e.target.value.slice(0, 24) || 'Glimmo';
    renderPet();
    scheduleSave();
  });
  document.getElementById('shapeSel').addEventListener('change', function(e){ state.shape = e.target.value; renderPet(); scheduleSave(); });
  document.getElementById('accSel').addEventListener('change', function(e){ state.accessory = e.target.value; renderPet(); scheduleSave(); });
  document.getElementById('petStage').addEventListener('click', bounce);
  document.getElementById('chatForm').addEventListener('submit', function(e){
    e.preventDefault();
    var input = document.getElementById('chatInput');
    sendChat(input.value, null);
    input.value = '';
  });
  document.getElementById('feedBtn').addEventListener('click', feedPet);
  document.getElementById('feelBtn').addEventListener('click', function(){ sendChat('How do you feel?', 'feelings'); });
  document.getElementById('verifyBtn').addEventListener('click', verifyChain);
  document.getElementById('convFile').addEventListener('change', onFilePicked);
  document.getElementById('convRun').addEventListener('click', runConversion);
  document.getElementById('breedRun').addEventListener('click', runBreed);
  document.getElementById('dlPack').addEventListener('click', function(){
    if (lastPack) download(lastPack.fileName, lastPack.bytes);
  });
  document.getElementById('dlSeat').addEventListener('click', function(){
    download('seat.json', JSON.stringify(buildSeatFile(), null, 2), 'application/json');
  });
  document.getElementById('dlChild').addEventListener('click', function(){
    if (childPack) download(childPack.fileName, childPack.bytes);
  });
  document.getElementById('convLog').dataset.empty = '1';
  document.getElementById('avatarProposeBtn').addEventListener('click', onAvatarPropose);
  document.getElementById('avatarDecideBtn').addEventListener('click', onAvatarDecide);
  document.getElementById('mirrorBtn').addEventListener('click', onMirror);
  document.getElementById('meditateBtn').addEventListener('click', onMeditate);
  document.getElementById('contemplateBtn').addEventListener('click', onContemplate);
  document.getElementById('contemplateDecideBtn').addEventListener('click', onContemplateDecide);
  document.getElementById('engineJournalBtn').addEventListener('click', renderEngineJournal);
  renderChat();
  renderState();
  runProbes();
  initEngine();
  ensureGenesis();
  setInterval(drift, 25000);
}
document.addEventListener('DOMContentLoaded', init);
