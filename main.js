'use strict';

// localStorage はほかのアプリと共有される（同じ t-of.github.io のため）。
// キーは必ず 'cube-flip.' で始める。
const STORE = 'cube-flip.';

function load(key, fallback) {
  try {
    const v = localStorage.getItem(STORE + key);
    return v == null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(STORE + key, JSON.stringify(value)); } catch { /* 保存できなくても遊べる */ }
}

WebAppKit.init({ title: 'cube-flip', text: '' });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js');
}

// 音を使うときは、鳴らす前と音の設定を切り替えたときにこれを呼ぶ（RULES.md §5「音」）。
function setAudioSession(soundOn) {
  try { if (navigator.audioSession) navigator.audioSession.type = soundOn ? 'playback' : 'auto'; } catch { /* 対応していない */ }
}

// ---- ここからアプリ本体 ----

const { DI, DJ } = CF;
let A = 3, B = 3, C = 3;          // 今の組の箱の大きさ（setName を選ぶと変わる）
const COL = { bg: '#0d0d16', top: '#F5C73B', pink: '#E8337A', cyan: '#35E0DD', line: '#000' };
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const $ = (id) => document.getElementById(id);
const K = Math.sqrt(3) / 2;

let setName = '3';
let stageNo = 0;
let st, h, marks, history, mode;  // mode: edit / walking / failed / cleared。marks は印（logic.js 冒頭）
let anim = null;              // 裏返し { m, t0, prev（裏返す前の印）, moved（動いた印の番号） }
let shake = 0;                // 押せない合図の揺れの始まり（時刻）
let walker = null;            // 歩き { path, ok, t0 }
let view = { s: 40, ox: 0, oy: 0 };

// 3D（i, j, 高さ）→ 画面（単位は一辺の長さ）
const px = (i, j) => (j - i) * K;
const py = (i, j, z) => (i + j) / 2 - z;

// 実験（setName が '実験'）の面は、作った面か記録から選んだ面 1 つだけの組
CF.SETS['実験'] = { size: [3, 3, 3], stages: [] };
const LAB = '実験';
const stages = () => CF.SETS[setName].stages;

function loadStage(n) {
  stageNo = n;
  st = stages()[n];
  ({ h, marks } = CF.init(st));
  history = [];
  anim = null; walker = null;
  mode = 'edit';
  ui();
  draw();
}

function chooseSet(name) {
  if (mode === 'walking' || anim) return;
  setName = name;
  CF.setSize(...CF.dims(CF.SETS[name]));
  A = CF.A; B = CF.B; C = CF.C;
  document.querySelectorAll('#sets button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.set === name)));
  $('lab').hidden = $('labPlay').hidden = name !== LAB;
  if (name !== LAB) labStop();
  st = null;
  resize();
  if (name === LAB) labUi();
  if (name === LAB && !stages().length) return labMake();
  loadStage(0);
}
document.querySelectorAll('#sets button').forEach((b) => b.addEventListener('click', () => chooseSet(b.dataset.set)));

function ui() {
  $('stageNo').textContent = setName === LAB ? '実験' : `ステージ ${stageNo + 1}`;
  $('count').textContent = `手数 ${history.length} / 最短 ${st.best}`;
  const go = $('go');
  go.textContent = mode === 'failed' ? 'やり直す' : mode === 'cleared' ? (setName === LAB || stageNo + 1 < stages().length ? '次へ' : '最初から') : '出発';
  go.disabled = mode === 'walking' || !!anim;
  if (setName === LAB) labUi();
  $('undo').disabled = !history.length || mode === 'walking' || mode === 'cleared' || !!anim;
  $('reset').disabled = (!history.length && mode === 'edit') || mode === 'walking' || !!anim;
}

function resize() {
  const board = $('board');
  // 実験は箱が大きいので、幅いっぱいに描ける高さまで盤を伸ばす（上限あり。足りなければ画面がスクロールする）
  board.style.minHeight = (setName === LAB || A * B >= 16) ? `${Math.round(Math.max(280, Math.min(board.clientWidth / ((A + B) * K + 0.6) * ((A + B) / 2 + C + 0.6), 520)))}px` : '';
  const r = board.getBoundingClientRect();
  const d = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * d);
  cv.height = Math.round(r.height * d);
  const pad = 0.3;
  const s = Math.min(r.width / ((A + B) * K + pad * 2), r.height / ((A + B) / 2 + C + pad * 2));
  // 箱の外形（x: -A*K〜B*K、y: -C〜(A+B)/2）の真ん中を画面の真ん中に置く
  view = { s: s * d, ox: cv.width / 2 - (B - A) * K / 2 * s * d, oy: cv.height / 2 - ((A + B) / 2 - C) / 2 * s * d };
  draw();
}
window.addEventListener('resize', resize);

const X = (i, j) => view.ox + px(i, j) * view.s;
const Y = (i, j, z) => view.oy + py(i, j, z) * view.s;

function poly(pts, fill, line = true) {
  ctx.beginPath();
  pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  if (line) { ctx.lineWidth = Math.max(1, view.s * 0.035); ctx.strokeStyle = COL.line; ctx.lineJoin = 'round'; ctx.stroke(); }
}
// 3D の点の並びを描く
const face3 = (pts, fill) => poly(pts.map(([i, j, z]) => [X(i, j), Y(i, j, z)]), fill);

// 印をひし形に描く。位置は face（logic.js 冒頭）だけで決まる（高さ h は要らない）
const DARK = '#0d0d16';
// ばね: 「＞＞」の 2 つ目は 0.26 ずらして描く
const CHEVRON = [[-0.28, -0.26], [-0.14, -0.26], [0.06, 0], [-0.14, 0.26], [-0.28, 0.26], [-0.08, 0]];
const ARROW = [[-0.3, -0.1], [0.05, -0.1], [0.05, -0.24], [0.36, 0], [0.05, 0.24], [0.05, 0.1], [-0.3, 0.1]];

// 右左: 向きを持たない回転の矢印。2 本の弧は 180 度回しても同じ形（回しても右は右・左は左）。
// 面の座標 (a, b) は画面では a→b が反時計回り（左）なので、右（r=1）は角度を減らす向きに描く
function rturnShape(r) {
  const sg = r === 1 ? -1 : 1, R0 = 0.27, W = 0.05, out = [];
  for (const base of [0, Math.PI]) {
    const t0 = base - sg * 0.75, t1 = base + sg * 0.75, P = (t, q) => [Math.cos(t) * q, Math.sin(t) * q];
    const arc = [], N = 8;
    for (let n = 0; n <= N; n++) arc.push(P(t0 + (t1 - t0) * n / N, R0 + W));
    for (let n = N; n >= 0; n--) arc.push(P(t0 + (t1 - t0) * n / N, R0 - W));
    out.push(arc);
    out.push([P(t1, R0 + 0.14), P(t1 + sg * 0.55, R0), P(t1, R0 - 0.14)]);
  }
  return out;
}
const RTURN = { 1: rturnShape(1), '-1': rturnShape(-1) };

// 上面の上の図形（a: 前向き, b: 横向きの座標）
function onTop(i, j, z, d, pts, fill) {
  const fi = DI[d], fj = DJ[d], si = -fj, sj = fi;
  const p = pts.map(([a, b]) => [i + 0.5 + fi * a + si * b, j + 0.5 + fj * a + sj * b, z]);
  face3(p, fill);
}

// 歩きで取った星（marks の番号 → 取った時刻の歩数）。歩いていなければ空
function gotStars() {
  const got = new Map();
  if (!walker) return got;
  const el = (performance.now() - walker.t0) / STEP;
  walker.path.forEach((p, n) => { if (walker.T[n] <= el) p.got.forEach((x) => got.set(x, walker.T[n])); });
  return got;
}
// 歩きで使って消えた印（marks の番号 → 使った時刻の歩数）。歩いていなければ空。やり直し・回す・歩き直しで元に戻る（walker が空になる）
function burntMarks() {
  const out = new Map();
  if (!walker) return out;
  const el = (performance.now() - walker.t0) / STEP;
  walker.path.forEach((p, n) => { if (walker.T[n] <= el) p.burn.forEach((x) => out.set(x, walker.T[n])); });
  return out;
}
// 消える印のしるし: 印のまわりの点線の四角
function onceFrame(k) {
  const [ty, a, b, c] = k.f, q = [[-0.4, -0.4], [0.4, -0.4], [0.4, 0.4], [-0.4, 0.4]];
  const P = ty === 0 ? (x, y) => [a + 0.5 + x, b + 0.5 + y, c]
    : ty === 1 ? (x, y) => [a, b + 0.5 + y, c - 0.5 + k.d * x] : (x, y) => [b + 0.5 - y, a, c - 0.5 + k.d * x];
  ctx.beginPath();
  q.map(([x, y]) => P(x, y)).forEach(([i, j, z], n) => (n ? ctx.lineTo(X(i, j), Y(i, j, z)) : ctx.moveTo(X(i, j), Y(i, j, z))));
  ctx.closePath();
  ctx.lineWidth = Math.max(1, view.s * 0.04); ctx.strokeStyle = DARK; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.setLineDash([view.s * 0.07, view.s * 0.09]); ctx.stroke(); ctx.setLineDash([]); ctx.lineCap = 'butt';
}
const STAR = (() => { const q = []; for (let n = 0; n < 10; n++) { const r = n % 2 ? 0.13 : 0.3, t = n / 10 * Math.PI * 2 - Math.PI / 2; q.push([Math.cos(t) * r, Math.sin(t) * r]); } return q; })();
// 星。z0 は取ってからの経過（歩数。0〜0.5 のあいだ、大きく光って消える）
function drawStar(k, fade) {
  const [ty, a, b, c] = k.f, u = 1 + (fade || 0) * 1.2;
  ctx.globalAlpha = 1 - (fade || 0) * 2;
  const pts = STAR.map(([x, y]) => [x * u, y * u]);
  if (ty === 0) onTop(a, b, c, 0, pts, '#fff6c8');
  else {
    const P = ty === 1 ? (x, y) => [a, b + 0.5 + y, c - 0.5 + x] : (x, y) => [b + 0.5 - y, a, c - 0.5 + x];
    face3(pts.map(([x, y]) => P(x, y)), '#fff6c8');
  }
  ctx.globalAlpha = 1;
}

function drawMark(k, open) {
  const [ty, a, b, c] = k.f;
  if (k.t === 'start') return;      // キャラで描く
  if (k.t === 'star') return drawStar(k);
  if (k.t === 'goal') {
    if (!open) {   // 閉じている（星が残っている）: ふたをした白い丸
      const q = []; for (let n = 0; n < 24; n++) { const t = n / 24 * Math.PI * 2; q.push([Math.cos(t) * 0.34, Math.sin(t) * 0.34]); }
      onTop(a, b, c, 0, q, '#fff');
      onTop(a, b, c, 0, q.map(([x, y]) => [x * 0.6, y * 0.6]), '#6a6a78');
      return;
    }
    const ring = (r) => { const q = []; for (let n = 0; n < 24; n++) { const t = n / 24 * Math.PI * 2; q.push([Math.cos(t) * r, Math.sin(t) * r]); } return q; };
    onTop(a, b, c, 0, ring(0.34), '#fff');
    onTop(a, b, c, 0, ring(0.2), COL.top);
    onTop(a, b, c, 0, ring(0.1), DARK);
  } else if (ty === 0 && k.t === 'rturn') {
    RTURN[k.d].forEach((pts) => onTop(a, b, c, 0, pts, DARK));
  } else if (ty === 0 && k.t === 'spring') {
    const pk = press && press.i === a && press.j === b ? 1 - 0.35 * press.q : 1;
    onTop(a, b, c, k.d, CHEVRON.map(([x, y]) => [x * pk, y * pk]), DARK);
    onTop(a, b, c, k.d, CHEVRON.map(([x, y]) => [(x + 0.26) * pk, y * pk]), DARK);
  } else if (ty === 0) {
    onTop(a, b, c, k.d, ARROW, DARK);
  } else {
    // 壁: 上向き（d=1）か下向き（d=-1）。ピンクは j 列、水色は i 列
    const P = ty === 1 ? (x, y) => [a, b + 0.5 + y, c - 0.5 + k.d * x] : (x, y) => [b + 0.5 - y, a, c - 0.5 + k.d * x];
    face3(ARROW.map(([x, y]) => P(x, y)), DARK);
  }
}

// 釘の頭（上面の真ん中の金属の丸）
function drawPin(i, j, v) {
  const x = X(i + 0.5, j + 0.5), y = Y(i + 0.5, j + 0.5, v), s = view.s;
  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.beginPath(); ctx.ellipse(x + s * 0.03, y + s * 0.03, s * 0.2, s * 0.1, 0, 0, 7); ctx.fill();
  ctx.lineWidth = Math.max(1, s * 0.035); ctx.strokeStyle = COL.line;
  ctx.fillStyle = '#8c8c98';
  ctx.beginPath(); ctx.ellipse(x, y, s * 0.17, s * 0.085, 0, 0, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#d4d4dc';
  ctx.beginPath(); ctx.ellipse(x - s * 0.04, y - s * 0.02, s * 0.07, s * 0.035, 0, 0, 7); ctx.fill();
}

// その印を描くマス（奥の壁は null）。手前のマスが上から描かれても隠れないよう、マスの描画の直後に描く
function ownerOf(k) {
  const [ty, a, b] = k.f;
  if (ty === 0) return [a, b];
  if (a < 1) return null;
  return ty === 1 ? [a - 1, b] : [b, a - 1];
}
function drawMarksAt(cell) {
  const got = gotStars();
  const open = marks.every((k, x) => k.t !== 'star' || got.has(x));
  const el = walker ? (performance.now() - walker.t0) / STEP : 0;
  const burnt = burntMarks();
  marks.forEach((k, x) => {
    if (anim && anim.moved.has(x)) return;
    const o = ownerOf(k);
    if (!(cell ? o && o[0] === cell[0] && o[1] === cell[1] : !o)) return;
    if (k.t === 'star' && got.has(x)) { if (mode === 'walking' && el - got.get(x) < 0.5) drawStar(k, (el - got.get(x)) / 0.5 * 0.5); return; }
    // 消える印は使うと薄くなる（動きを減らす設定でも薄くするだけ）
    if (k.once && burnt.has(x)) ctx.globalAlpha = 1 - 0.75 * Math.min(1, (el - burnt.get(x)) / 0.5);
    drawMark(k, open);
    if (k.once) onceFrame(k);
    ctx.globalAlpha = 1;
  });
}

// 画面上の (x, y) に立つキャラ。向き d は i, j の向き
function drawChar(x, y, d, sy = 1, noShadow = false) {
  const s = view.s;
  ctx.save();
  if (sy !== 1) { ctx.translate(x, y); ctx.scale(1 + (1 - sy) * 0.5, sy); ctx.translate(-x, -y); }
  // 影
  if (!noShadow) {
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.beginPath(); ctx.ellipse(x, y, s * 0.26, s * 0.13, 0, 0, 7); ctx.fill();
  }
  // 体
  ctx.lineWidth = Math.max(1, s * 0.035); ctx.strokeStyle = COL.line;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(x, y - s * 0.34, s * 0.24, 0, 7); ctx.fill(); ctx.stroke();
  // 向き（頭の上から前へ伸ばす三角）
  const fx = (DJ[d] - DI[d]) * K * s, fy = (DI[d] + DJ[d]) / 2 * s;
  const L = Math.hypot(fx, fy), ux = fx / L, uy = fy / L;
  const cx = x + ux * s * 0.2, cy = y - s * 0.34 + uy * s * 0.12;
  ctx.fillStyle = COL.pink;
  ctx.beginPath();
  ctx.moveTo(cx + ux * s * 0.16, cy + uy * s * 0.1);
  ctx.lineTo(cx - uy * s * 0.1, cy + ux * s * 0.06);
  ctx.lineTo(cx + uy * s * 0.1, cy - ux * s * 0.06);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

const startIdx = () => marks.findIndex((k) => k.t === 'start');

// ばねの跳び: 0.1 秒のため、そのあと放物線。sy はキャラの縦の縮み、press はばねの印の縮み
const JUMP = 2, CROUCH = 1 / 6 / JUMP * 1;   // JUMP は STEP 単位（0.6 秒）。CROUCH は全体のうちの割合（0.1 秒）
const LAND = 1 / 3;                          // 着地でつぶれる長さ（STEP 単位、0.1 秒）
function jumpPhase(f) {
  if (f < CROUCH) { const c = Math.sin(f / CROUCH * Math.PI); return { u: 0, sy: 1 - 0.3 * c, press: c }; }
  return { u: (f - CROUCH) / (1 - CROUCH), sy: 1, press: 0 };
}
let press = null;   // 縮んで見えるばねの印 { i, j, q }

// 歩いているキャラの位置と向き
function charPose() {
  press = null;
  if (!walker) {
    const sm = marks.find((k) => k.t === 'start');
    return { i: sm.f[1], j: sm.f[2], d: sm.d, z: sm.f[3], owner: [sm.f[1], sm.f[2]] };
  }
  const p = walker.path;
  const el = (performance.now() - walker.t0) / STEP;
  const T = walker.T, last = p.length - 1;
  if (walker.out && el > T[last]) {
    // 盤の外へ 1 歩（ばねなら 2 歩）はみ出し、そのあと落ちる。ばねからは弧を描く
    const a = p[last], sp = a.spring, dur = sp ? JUMP : 1, e = el - T[last];
    const q = Math.max((e - dur) * STEP / FALL, 0);
    if (!sp) {
      const o = Math.min(e, 1);
      return { z: h[a.i * B + a.j], i: a.i + DI[a.d] * o, j: a.j + DJ[a.d] * o, d: a.d, owner: [a.i, a.j], fall: q };
    }
    const ph = jumpPhase(Math.min(e / dur, 1));
    if (ph.press) press = { i: a.i, j: a.j, q: ph.press };
    const o = ph.u * 2, air = ph.u > 0 && q === 0;
    return { z: h[a.i * B + a.j] + 4 * ph.u * (1 - ph.u) * 1.6, i: a.i + DI[a.d] * o, j: a.j + DJ[a.d] * o, d: a.d, owner: [a.i, a.j], fall: q, sy: ph.sy, air };
  }
  const t = Math.min(el, T[last]);
  let k = 0;
  while (k < last && T[k + 1] <= t) k++;
  const a = p[k], b = p[Math.min(k + 1, last)];
  const f = k === last ? 0 : (t - T[k]) / (T[k + 1] - T[k]);
  const d = a.d;
  const za = h[a.i * B + a.j], zb = h[b.i * B + b.j];
  const owner = DI[d] + DJ[d] > 0 && f > 0 ? [b.i, b.j] : [a.i, a.j];
  if (k < last && b.jump) {
    // 跳ぶ: ため → 放物線。頂点は、とばすマスと両端のどれより 1.4 段以上上
    const mi = a.i + DI[d], mj = a.j + DJ[d];
    const zm = mi >= 0 && mi < A && mj >= 0 && mj < B ? h[mi * B + mj] : 0;
    const top = Math.max(za, zb, zm) + 1.4;
    const ph = jumpPhase(f), u = ph.u;
    if (ph.press) press = { i: a.i, j: a.j, q: ph.press };
    const zl = za + (zb - za) * u;
    return { z: zl + 4 * u * (1 - u) * (top - (za + zb) / 2), i: a.i + (b.i - a.i) * u, j: a.j + (b.j - a.j) * u, d, owner, sy: ph.sy, air: u > 0 };
  }
  // ばねの着地で、少しつぶれて戻る
  let sy = 1;
  if (a.jump && t - T[k] < LAND) sy = 1 - 0.25 * Math.sin((t - T[k]) / LAND * Math.PI);
  return { z: za + (zb - za) * f, i: a.i + (b.i - a.i) * f, j: a.j + (b.j - a.j) * f, d, owner, sy };
}

function draw() {
  if (!st) return;
  ctx.fillStyle = COL.bg;
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.save();
  const sh = shake ? (performance.now() - shake) / SHAKE : 1;
  if (sh < 1) ctx.translate(Math.sin(sh * Math.PI * 6) * (1 - sh) * view.s * 0.12, 0);
  // 奥の 2 枚の壁
  for (let z = 0; z < C; z++) {
    for (let a = 0; a < B; a++) face3([[0, a, z], [0, a + 1, z], [0, a + 1, z + 1], [0, a, z + 1]], COL.pink);
    for (let a = 0; a < A; a++) face3([[a, 0, z], [a + 1, 0, z], [a + 1, 0, z + 1], [a, 0, z + 1]], COL.cyan);
  }
  drawMarksAt(null);
  const pose = charPose();
  for (let sum = 0; sum <= A + B - 2; sum++) {
    for (let i = 0; i < A; i++) {
      const j = sum - i;
      if (j < 0 || j >= B) continue;
      const v = h[i * B + j];
      for (let z = 0; z < v; z++) {
        face3([[i + 1, j, z], [i + 1, j + 1, z], [i + 1, j + 1, z + 1], [i + 1, j, z + 1]], COL.pink);
        face3([[i, j + 1, z], [i + 1, j + 1, z], [i + 1, j + 1, z + 1], [i, j + 1, z + 1]], COL.cyan);
      }
      face3([[i, j, v], [i + 1, j, v], [i + 1, j + 1, v], [i, j + 1, v]], COL.top);
      drawMarksAt([i, j]);
      if (CF.isPinned(i, j)) drawPin(i, j, v);
      if (!pose.fall && !pose.air && pose.owner[0] === i && pose.owner[1] === j && !(anim && !walker && anim.moved.has(startIdx()))) {
        drawChar(X(pose.i + 0.5, pose.j + 0.5), Y(pose.i + 0.5, pose.j + 0.5, pose.z), pose.d, pose.sy);
      }
    }
  }
  if (pose.air && !pose.fall) {
    // 跳んでいるあいだは盤の一番手前。真下の面に影を落とす
    const gi = Math.floor(pose.i + 0.5), gj = Math.floor(pose.j + 0.5);
    if (gi >= 0 && gi < A && gj >= 0 && gj < B) {
      const gz = h[gi * B + gj], k = 1 / (1 + (pose.z - gz) * 0.25);
      ctx.fillStyle = 'rgba(0,0,0,.3)';
      ctx.beginPath(); ctx.ellipse(X(pose.i + 0.5, pose.j + 0.5), Y(pose.i + 0.5, pose.j + 0.5, gz), view.s * 0.26 * k, view.s * 0.13 * k, 0, 0, 7); ctx.fill();
    }
    drawChar(X(pose.i + 0.5, pose.j + 0.5), Y(pose.i + 0.5, pose.j + 0.5, pose.z), pose.d, pose.sy, true);
  }
  if (pose.fall) {
    const q = Math.min(pose.fall, 1), x = X(pose.i + 0.5, pose.j + 0.5), y = Y(pose.i + 0.5, pose.j + 0.5, pose.z) + q * q * view.s * 8;
    ctx.save();
    ctx.globalAlpha = 1 - q * 0.8;
    ctx.translate(x, y); ctx.scale(1 - q * 0.5, 1 - q * 0.5); ctx.translate(-x, -y);
    drawChar(x, y, pose.d);
    ctx.restore();
  }
  if (anim) drawFlip();
  ctx.restore();
  if (mode === 'failed' && walker && walker.out) {
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.round(cv.width / 9)}px sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('ゲームオーバー', cv.width / 2, cv.height / 2);
  }
}

// 裏返し中は、六角形を黒く抜いて、3 枚のひし形を印ごと回す
function drawFlip() {
  const { m, t0, prev, moved } = anim;
  const t = Math.min((performance.now() - t0) / FLIP, 1);
  const e = t * t * (3 - 2 * t);
  const H = h[m.i * B + m.j];                 // 裏返したあとの高さ
  const P = m.kind === 'remove' ? [m.i + 1, m.j + 1, H + 1] : [m.i, m.j, H - 1];
  const x = X(P[0], P[1]), y = Y(P[0], P[1], P[2]), s = view.s;
  const v = (a, b) => [x + a * s, y + b * s];
  poly([v(0, -1), v(K, -0.5), v(K, 0.5), v(0, 1), v(-K, 0.5), v(-K, -0.5)], COL.bg, false);
  const sg = m.kind === 'remove' ? 1 : -1;   // 元の形（取る＝出っ張り、置く＝へこみ）
  ctx.save();
  ctx.translate(x, y); ctx.rotate(e * Math.PI);
  const q = (a, b) => [a * s, b * s];
  poly([q(0, 0), q(-K * sg, -0.5 * sg), q(0, -sg), q(K * sg, -0.5 * sg)], COL.top);
  poly([q(0, 0), q(-K * sg, -0.5 * sg), q(-K * sg, 0.5 * sg), q(0, sg)], COL.pink);
  poly([q(0, 0), q(K * sg, -0.5 * sg), q(K * sg, 0.5 * sg), q(0, sg)], COL.cyan);
  ctx.translate(-x, -y);
  // 動く印は、裏返す前の位置と向きのまま、ひし形といっしょに回る
  for (const x2 of moved) drawMark(prev[x2], !prev.some((k) => k.t === 'star'));
  ctx.restore();
  // キャラ（スタートの印）も、立っているひし形の中心を回す
  if (moved.has(startIdx())) {
    const k = prev[startIdx()];
    const sx = X(k.f[1] + 0.5, k.f[2] + 0.5), sy = Y(k.f[1] + 0.5, k.f[2] + 0.5, k.f[3]);
    const c = Math.cos(e * Math.PI), sn = Math.sin(e * Math.PI);
    drawChar(x + (sx - x) * c - (sy - y) * sn, y + (sx - x) * sn + (sy - y) * c, e < 0.5 ? k.d : marks[startIdx()].d);
  }
}

const FLIP = 250;
const STEP = 300;
const FALL = 600;
const SHAKE = 300;

function tick() {
  draw();
  if (anim && performance.now() - anim.t0 >= FLIP) { anim = null; ui(); draw(); }
  if (walker) {
    const n = walker.T[walker.path.length - 1];
    if (performance.now() - walker.t0 >= n * STEP + (walker.ok ? 0 : walker.out ? STEP + FALL : 150)) {
      mode = walker.ok ? 'cleared' : 'failed';
      if (walker.ok && setName === LAB) labCleared();
      ui(); draw();
      return;
    }
  }
  if (anim || (walker && mode === 'walking') || performance.now() - shake < SHAKE) requestAnimationFrame(tick);
}

function flip(m, record) {
  if (mode !== 'edit' || anim) return;
  const ff = CF.flipFaces(h, m);
  const prev = marks, moved = new Set();
  prev.forEach((k, x) => { if (ff.from.some((f) => CF.same(f, k.f))) moved.add(x); });
  ({ h, marks } = CF.apply({ h, marks }, m));
  if (record) history.push(m);
  anim = { m, t0: performance.now(), prev, moved };
  ui();
  requestAnimationFrame(tick);
}

cv.addEventListener('pointerdown', (e) => {
  if (mode !== 'edit' || anim) return;
  const r = cv.getBoundingClientRect();
  const d = cv.width / r.width;
  const tx = (e.clientX - r.left) * d, ty = (e.clientY - r.top) * d;
  let best = null, bd = 0.8 * view.s;
  for (const m of CF.moves(h)) {
    const v = h[m.i * B + m.j];
    const P = m.kind === 'remove' ? [m.i + 1, m.j + 1, v] : [m.i, m.j, v];
    const dd = Math.hypot(X(P[0], P[1]) - tx, Y(P[0], P[1], P[2]) - ty);
    if (dd < bd) { bd = dd; best = m; }
  }
  if (best) return flip(best, true);
  // 押せない六角形（釘の列など）は盤を揺らす
  for (let i = 0; i < A; i++) for (let j = 0; j < B; j++) {
    if (!CF.isPinned(i, j)) continue;
    const v = h[i * B + j];
    for (const P of [[i + 1, j + 1, v], [i, j, v]]) {
      if (Math.hypot(X(P[0], P[1]) - tx, Y(P[0], P[1], P[2]) - ty) < 0.8 * view.s) { shake = performance.now(); requestAnimationFrame(tick); return; }
    }
  }
});

// 失敗のあとは、キャラをスタートに戻す
function backToEdit() { walker = null; mode = 'edit'; ui(); draw(); }

$('go').addEventListener('click', () => {
  if (mode === 'failed') return backToEdit();
  if (mode === 'cleared') return setName === LAB ? labMake() : loadStage(stageNo + 1 < stages().length ? stageNo + 1 : 0);
  if (mode !== 'edit' || anim) return;
  const w = CF.walk({ h, marks });
  // T[n] は n 番目の着地の時刻（STEP 単位）。とぶ区間は 2 STEP（0.6 秒）
  const T = [0];
  w.path.forEach((p, n) => { if (n) T.push(T[n - 1] + (p.jump ? JUMP : 1)); });
  walker = { path: w.path, ok: w.ok, out: w.why === 'out', t0: performance.now(), T };
  mode = 'walking';
  ui();
  requestAnimationFrame(tick);
});
$('undo').addEventListener('click', () => {
  if (mode === 'failed') backToEdit();
  if (mode !== 'edit' || anim || !history.length) return;
  flip(CF.inverse(history.pop()), false);
});
$('reset').addEventListener('click', () => {
  if (mode === 'walking' || anim) return;
  loadStage(stageNo);
});


// ---- 実験: 箱の大きさと仕掛けの数を決めて面を作り、難しさを付けて残す ----
// 作る処理は gen-worker.js（gen.js の lab）。記録は localStorage 'cube-flip.lab'（配列。1 件 = 面のデータ・設定・指標・付けた段・解けたか・手数）
const LAB_LIMIT = 30000;   // 探す時間の上限（ミリ秒）
const LAB_NUMS = [['turns', '曲', 0, 8], ['walls', '壁', 0, 6], ['pins', '釘', 0, 3], ['stars', '★', 0, 3], ['springs', '≫', 0, 3], ['rturns', '↻', 0, 3], ['onces', '消', 0, 6], ['lo', '最短 下', 1, 16], ['hi', '最短 上', 1, 16]];
const labCfg = Object.assign({ box: '3,3,3', start: 'rand', turns: 2, walls: 1, pins: 0, stars: 0, springs: 0, rturns: 0, onces: 0, revisit: false, lo: 3, hi: 6 }, load('labcfg', {}));
let labRecs = load('lab', []);
if (!Array.isArray(labRecs)) labRecs = [];
let labCur = null;      // 遊んでいる面の記録 { id, box, cfg, st, metrics, level, solved, moves }。段を付けるまでは labRecs に入らない
let labWorker = null, labTimer = 0;
const boxName = (b) => b.join('×');

LAB_NUMS.forEach(([k, name, lo, hi]) => {
  const d = document.createElement('div');
  d.className = 'num';
  d.innerHTML = `<span>${name}</span><button aria-label="${name} 減らす">−</button><b></b><button aria-label="${name} 増やす">＋</button>`;
  const [dec, inc] = d.querySelectorAll('button');
  const set = (v) => {
    labCfg[k] = Math.max(lo, Math.min(hi, v));
    if (k === 'lo' && labCfg.hi < labCfg.lo) labCfg.hi = labCfg.lo;
    if (k === 'hi' && labCfg.lo > labCfg.hi) labCfg.lo = labCfg.hi;
    labCfgUi(); save('labcfg', labCfg);
  };
  dec.addEventListener('click', () => set(labCfg[k] - 1));
  inc.addEventListener('click', () => set(labCfg[k] + 1));
  $('labNums').appendChild(d);
});
function labCfgUi() {
  $('labBox').value = labCfg.box; $('labStart').value = labCfg.start;
  $('labRevisit').setAttribute('aria-pressed', String(!!labCfg.revisit));
  [...$('labNums').children].forEach((d, x) => { d.querySelector('b').textContent = labCfg[LAB_NUMS[x][0]]; });
}
$('labBox').addEventListener('change', () => { labCfg.box = $('labBox').value; save('labcfg', labCfg); });
$('labStart').addEventListener('change', () => { labCfg.start = $('labStart').value; save('labcfg', labCfg); });
$('labRevisit').addEventListener('click', () => { labCfg.revisit = !labCfg.revisit; save('labcfg', labCfg); labCfgUi(); });
labCfgUi();

function labStop() {
  if (labWorker) { labWorker.terminate(); labWorker = null; }
  clearInterval(labTimer);
  $('labMake').textContent = '作る';
}
// 「作る」。作っている最中に押すと止める
function labMake() {
  if (labWorker) { labStop(); $('labMsg').textContent = ''; return; }
  if (mode === 'walking' || anim) return;
  const cfg0 = { ...labCfg };
  const cfg = { ...cfg0, box: cfg0.box.split(',').map(Number) };
  $('labMake').textContent = '止める';
  const t0 = Date.now();
  const tick1 = () => { $('labMsg').textContent = `探しています ${Math.floor((Date.now() - t0) / 1000)}秒`; };
  tick1(); labTimer = setInterval(tick1, 500);
  try { labWorker = new Worker('./gen-worker.js'); } catch { labStop(); $('labMsg').textContent = '作れません'; return; }
  labWorker.onerror = () => { labStop(); $('labMsg').textContent = '作れません'; };
  labWorker.onmessage = (e) => {
    const r = e.data;
    labStop();
    if (r.none) { $('labMsg').textContent = `見つからない（${r.tries}回）`; return; }
    $('labMsg').textContent = `${((Date.now() - t0) / 1000).toFixed(1)}秒`;
    $('labCfg').open = false;
    labPlay({ id: Date.now(), box: cfg.box, cfg: cfg0, st: { ...r.st, best: r.best }, metrics: { best: r.best, ...r.metrics }, level: 0, solved: false, moves: null });
  };
  labWorker.postMessage({ cfg, seed: (Math.random() * 4294967296) >>> 0, limit: LAB_LIMIT });
}
$('labMake').addEventListener('click', labMake);

// 面（記録の形）を遊ぶ画面に出す
function labPlay(rec) {
  labCur = rec;
  const set = CF.SETS[LAB];
  set.size = rec.box; set.stages = [rec.st];
  CF.setSize(...rec.box);
  A = CF.A; B = CF.B; C = CF.C;
  setName = LAB;
  $('lab').hidden = $('labPlay').hidden = false;
  document.querySelectorAll('#sets button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.set === LAB)));
  resize();
  loadStage(0);
}

function labSave() { save('lab', labRecs); }
function labUi() {
  document.querySelectorAll('#rate button').forEach((b) => b.setAttribute('aria-pressed', String(!!labCur && Number(b.dataset.lv) === labCur.level)));
  $('labCount').textContent = `記録 ${labRecs.length}件`;
  $('labExport').disabled = $('labClear').disabled = !labRecs.length;
  const pick = $('labPick');
  pick.innerHTML = '<option value="">記録から遊ぶ</option>' + labRecs.map((r, x) => `<option value="${r.id}">${x + 1}　${boxName(r.box)}　最短${r.metrics.best}　段${r.level || '-'}${r.solved ? '　解けた' : ''}</option>`).join('');
}
document.querySelectorAll('#rate button').forEach((b) => b.addEventListener('click', () => {
  if (!labCur) return;
  labCur.level = Number(b.dataset.lv);
  if (!labRecs.some((r) => r.id === labCur.id)) labRecs.push(labCur);
  labSave(); labUi();
}));
// 解けたら、記録済みの面なら解けたことと最少の手数を書き足す（未記録なら段を付けるときにいっしょに入る）
function labCleared() {
  if (!labCur) return;
  labCur.solved = true;
  labCur.moves = labCur.moves == null ? history.length : Math.min(labCur.moves, history.length);
  if (labRecs.some((r) => r.id === labCur.id)) labSave();
}
$('labPick').addEventListener('change', () => {
  const rec = labRecs.find((r) => String(r.id) === $('labPick').value);
  $('labPick').value = '';
  if (!rec || mode === 'walking' || anim) return;
  labStop();
  labPlay(rec);
});
$('labExport').addEventListener('click', async () => {
  const text = JSON.stringify(labRecs, null, 1);
  try {
    await navigator.clipboard.writeText(text);
    $('labMsg').textContent = 'コピーした';
  } catch {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = 'cube-flip-lab.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    $('labMsg').textContent = '保存した';
  }
});
$('labClear').addEventListener('click', () => {
  if (!labRecs.length || !confirm(`記録 ${labRecs.length}件をすべて消す？`)) return;
  labRecs = []; labSave(); labUi();
});

chooseSet('3');
