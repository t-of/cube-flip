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
const BALL = ['#fff', '#8E6BFF'];   // ボールの色（1 つ目は今までのキャラの白）
const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)');   // 動きを減らす設定
let cv = document.getElementById('cv');
let ctx = cv.getContext('2d');   // 一覧のカードを描くときだけ、よそのキャンバスに差し替える
const $ = (id) => document.getElementById(id);
const K = Math.sqrt(3) / 2;

let setName = '3';   // 章の名前（stages.json の chapters[].name）
let stageNo = 0;
let st, h, marks, history, mode;  // mode: edit / walking / failed / cleared。marks は印（logic.js 冒頭）
let anim = null;              // 裏返し { m, t0, prev（裏返す前の印）, moved（動いた印の番号） }
let shake = 0;                // 押せない合図の揺れの始まり（時刻）
let walker = null;            // 歩き { paths（ボールごとの道）, T（歩ごとの時刻）, ok, out, who, hit, t0 }
let view = { s: 40, ox: 0, oy: 0 };

// 3D（i, j, 高さ）→ 画面（単位は一辺の長さ）
const px = (i, j) => (j - i) * K;
const py = (i, j, z) => (i + j) / 2 - z;

// 実験（setName が '実験'）の面は、作った面か記録から選んだ面 1 つだけの組
const LAB = '実験';
const LAB_SIZE = [3, 3, 3];
const stages = () => CF.SETS[setName].stages;

// 面の箱の大きさに合わせる。変わったら盤を描き直す
function fit(size) {
  const same = A === size[0] && B === size[1] && C === size[2];
  CF.setSize(...size);
  A = CF.A; B = CF.B; C = CF.C;
  return !same;
}

function loadStage(n) {
  stageNo = n;
  st = stages()[n];
  if (fit(st.size || LAB_SIZE)) resize();
  ({ h, marks } = CF.init(st));
  history = [];
  anim = null; walker = null;
  answerStop(); assisted = false;
  mode = 'edit';
  ui();
  draw();
}

function chooseSet(name) {
  if (mode === 'walking' || anim) return;
  setName = name;
  fit((stages()[0] || {}).size || LAB_SIZE);
  document.querySelectorAll('#sets button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.set === name)));
  $('lab').hidden = $('labPlay').hidden = name !== LAB;
  if (name !== LAB) labStop();
  st = null;
  resize();
  if (name === LAB) labUi();
  if (name === LAB && !stages().length) return labMake();
  loadStage(0);
}
// 組のボタンは stages.json の章から作る（本編の章、「試作」の見出し、試作の章、最後に実験）
const PROTO = '試作';
const isFirstProto = (name) => name !== LAB && CF.SETS[name].proto && CF.CHAPTERS.find((c) => CF.SETS[c].proto) === name;
function buildSets() {
  const root = $('sets');
  root.innerHTML = '';
  for (const name of [...CF.CHAPTERS, LAB]) {
    if (isFirstProto(name)) { const sep = document.createElement('span'); sep.className = 'sets__sep'; sep.textContent = PROTO; root.append(sep); }
    const b = document.createElement('button');
    b.dataset.set = name;
    b.textContent = name === LAB ? LAB : CF.SETS[name].label;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => chooseSet(name));
    root.append(b);
  }
}

function ui() {
  $('stageNo').textContent = setName === LAB ? '実験' : `ステージ ${stageNo + 1}`;
  $('count').textContent = `手数 ${history.length} / 最短 ${st.best}`;
  const go = $('go');
  go.textContent = mode === 'failed' ? 'やり直す' : mode === 'cleared' ? (setName === LAB || stageNo + 1 < stages().length ? '次へ' : '最初から') : '出発';
  go.disabled = mode === 'walking' || !!anim || !!auto;
  if (setName === LAB) labUi();
  $('listOpen').disabled = mode === 'walking' || !!anim;
  $('undo').disabled = !history.length || mode === 'walking' || mode === 'cleared' || !!anim || !!auto;
  $('reset').disabled = (!history.length && mode === 'edit') || mode === 'walking' || !!anim || !!auto;
  const ans = $('answer');
  ans.disabled = mode === 'walking' || (!!anim && !auto) || !!answerBusy;
  ans.classList.toggle('busy', !!answerBusy);
  ans.setAttribute('aria-pressed', String(!!auto));
  // 再生中は止めるボタン（■）に変わる
  $('answerIcon').setAttribute('d', auto ? 'M6 6h12v12H6z' : ANSWER_ICON);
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
  walker.paths.forEach((path) => path.forEach((p, n) => { if (walker.T[n] <= el) p.got.forEach((x) => got.set(x, walker.T[n])); }));
  return got;
}
// 歩きで使って消えた印（marks の番号 → 使った時刻の歩数）。歩いていなければ空。やり直し・回す・歩き直しで元に戻る（walker が空になる）
function burntMarks() {
  const out = new Map();
  if (!walker) return out;
  const el = (performance.now() - walker.t0) / STEP;
  walker.paths.forEach((path) => path.forEach((p, n) => { if (walker.T[n] <= el) p.burn.forEach((x) => out.set(x, walker.T[n])); }));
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
    // 色つきのゴール（c はボールの番号）は、そのボールの色の輪と点
    const rc = k.c != null ? BALL[k.c] : '#fff';
    if (!open) {   // 閉じている（星が残っている）: ふたをした丸
      const q = []; for (let n = 0; n < 24; n++) { const t = n / 24 * Math.PI * 2; q.push([Math.cos(t) * 0.34, Math.sin(t) * 0.34]); }
      onTop(a, b, c, 0, q, rc);
      onTop(a, b, c, 0, q.map(([x, y]) => [x * 0.6, y * 0.6]), '#6a6a78');
      return;
    }
    const ring = (r) => { const q = []; for (let n = 0; n < 24; n++) { const t = n / 24 * Math.PI * 2; q.push([Math.cos(t) * r, Math.sin(t) * r]); } return q; };
    onTop(a, b, c, 0, ring(0.34), rc);
    onTop(a, b, c, 0, ring(0.2), k.c != null ? DARK : COL.top);
    onTop(a, b, c, 0, ring(0.1), k.c != null ? rc : DARK);
  } else if (ty === 0 && k.t === 'rturn') {
    RTURN[k.d].forEach((pts) => onTop(a, b, c, 0, pts, DARK));
  } else if (ty === 0 && k.t === 'spring') {
    const pr = press.find((q) => q.i === a && q.j === b), pk = pr ? 1 - 0.35 * pr.q : 1;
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
function drawChar(x, y, d, sy = 1, noShadow = false, col = '#fff') {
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
  ctx.fillStyle = col;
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

const startIdxs = () => { const l = []; marks.forEach((k, x) => { if (k.t === 'start') l.push(x); }); return l; };

// ばねの跳び: 約 0.13 秒のため、そのあと放物線。sy はキャラの縦の縮み、press はばねの印の縮み
const JUMP = 2, CROUCH = 1 / 6 / JUMP * 1;   // JUMP は STEP 単位（0.8 秒）。CROUCH は全体のうちの割合（約 0.13 秒）
const LAND = 1 / 3;                          // 着地でつぶれる長さ（STEP 単位、約 0.13 秒）
function jumpPhase(f) {
  if (f < CROUCH) { const c = Math.sin(f / CROUCH * Math.PI); return { u: 0, sy: 1 - 0.3 * c, press: c }; }
  return { u: (f - CROUCH) / (1 - CROUCH), sy: 1, press: 0 };
}
let press = [];   // 縮んで見えるばねの印 [{ i, j, q }]

// 歩いているボール b の位置と向き（抜けたあとは null）
function charPose(b) {
  const sm = marks[startIdxs()[b]];
  const col = BALL[b];
  if (!walker) return { i: sm.f[1], j: sm.f[2], d: sm.d, z: sm.f[3], owner: [sm.f[1], sm.f[2]], col };
  const p = walker.paths[b];
  const el = (performance.now() - walker.t0) / STEP;
  const T = walker.T, last = p.length - 1;
  if (walker.out && walker.who === b && el > T[last]) {
    // 盤の外へ 1 歩（ばねなら 2 歩）はみ出し、そのあと落ちる。ばねからは弧を描く
    const a = p[last], sp = a.spring, dur = sp ? JUMP : 1, e = el - T[last];
    const q = Math.max((e - dur) * STEP / FALL, 0);
    if (!sp) {
      const o = Math.min(e, 1);
      return { z: h[a.i * B + a.j], i: a.i + DI[a.d] * o, j: a.j + DJ[a.d] * o, d: a.d, owner: [a.i, a.j], fall: q, col };
    }
    const ph = jumpPhase(Math.min(e / dur, 1));
    if (ph.press) press.push({ i: a.i, j: a.j, q: ph.press });
    const o = ph.u * 2, air = ph.u > 0 && q === 0;
    return { z: h[a.i * B + a.j] + 4 * ph.u * (1 - ph.u) * 1.6, i: a.i + DI[a.d] * o, j: a.j + DJ[a.d] * o, d: a.d, owner: [a.i, a.j], fall: q, sy: ph.sy, air, col };
  }
  const t = Math.min(el, T[last]);
  let k = 0;
  while (k < last && T[k + 1] <= t) k++;
  const a = p[k], c = p[Math.min(k + 1, last)];
  const f = k === last ? 0 : (t - T[k]) / (T[k + 1] - T[k]);
  const d = a.d;
  const za = h[a.i * B + a.j], zb = h[c.i * B + c.j];
  const owner = DI[d] + DJ[d] > 0 && f > 0 ? [c.i, c.j] : [a.i, a.j];
  if (k < last && c.jump) {
    // 跳ぶ: ため → 放物線。頂点は、とばすマスと両端のどれより 1.4 段以上上
    const mi = a.i + DI[d], mj = a.j + DJ[d];
    const zm = mi >= 0 && mi < A && mj >= 0 && mj < B ? h[mi * B + mj] : 0;
    const top = Math.max(za, zb, zm) + 1.4;
    const ph = jumpPhase(f), u = ph.u;
    if (ph.press) press.push({ i: a.i, j: a.j, q: ph.press });
    const zl = za + (zb - za) * u;
    return { z: zl + 4 * u * (1 - u) * (top - (za + zb) / 2), i: a.i + (c.i - a.i) * u, j: a.j + (c.j - a.j) * u, d, owner, sy: ph.sy, air: u > 0, col };
  }
  // ゴールに着いて抜けるボールは、着いたあと少しのあいだに薄れて消える
  if (p[last].exit && el > T[last]) {
    const e = (el - T[last]) / 0.5;
    if (e >= 1) return null;
    return { z: zb, i: c.i, j: c.j, d, owner, col, fade: e };
  }
  // ぶつかったボールは、ぶつかる先へ少し進んで跳ね返る（動きを減らす設定では動かない）
  const hit = walker.hit;
  if (hit && (hit.a === b || hit.b === b) && el > T[last]) {
    const to = hit.to[hit.a === b ? 0 : 1];
    const g = REDUCED && REDUCED.matches ? 0 : Math.sin(Math.min((el - T[last]) / HITLEN, 1) * Math.PI) * 0.4;
    const ti = c.i + (to[0] - c.i) * g, tj = c.j + (to[1] - c.j) * g;
    return { z: zb + (h[to[0] * B + to[1]] - zb) * g, i: ti, j: tj, d, owner: (to[0] - c.i) + (to[1] - c.j) > 0 && g > 0 ? [to[0], to[1]] : [c.i, c.j], col };
  }
  // ばねの着地で、少しつぶれて戻る
  let sy = 1;
  if (a.jump && t - T[k] < LAND) sy = 1 - 0.25 * Math.sin((t - T[k]) / LAND * Math.PI);
  // 段差（壁）は面に沿って進む: 面の端まで平らに → 角で 90 度曲がって壁をまっすぐ上り下り → また平らに
  const dz = zb - za, L = 1 + Math.abs(dz), s = f * L;
  let g = f, z = za + dz * f;
  if (dz) {
    if (s < 0.5) { g = s; z = za; }
    else if (s < 0.5 + Math.abs(dz)) { g = 0.5; z = za + Math.sign(dz) * (s - 0.5); }
    else { g = s - Math.abs(dz); z = zb; }
  }
  return { z, i: a.i + (c.i - a.i) * g, j: a.j + (c.j - a.j) * g, d, owner, sy, col };
}
const charPoses = () => { press = []; return startIdxs().map((_, b) => charPose(b)); };
const HITLEN = 0.8;   // ぶつかって跳ね返る長さ（STEP 単位）
function drawPose(q, noShadow) {
  if (q.fade) ctx.globalAlpha = 1 - q.fade;
  drawChar(X(q.i + 0.5, q.j + 0.5), Y(q.i + 0.5, q.j + 0.5, q.z), q.d, q.sy, noShadow, q.col);
  ctx.globalAlpha = 1;
}
// ぶつかった所の輪（広がって消える。動きを減らす設定では出しっぱなし）
function drawHit() {
  if (!walker || !walker.hit) return;
  const el = (performance.now() - walker.t0) / STEP - walker.T[walker.T.length - 1];
  if (el < 0) return;
  const { a, to } = walker.hit, pa = walker.paths[a][walker.paths[a].length - 1];
  const ci = walker.hit.kind === 'same' ? to[0][0] : (pa.i + to[0][0]) / 2, cj = walker.hit.kind === 'same' ? to[0][1] : (pa.j + to[0][1]) / 2;
  const z = (h[to[0][0] * B + to[0][1]] + h[pa.i * B + pa.j]) / 2;
  const r = REDUCED && REDUCED.matches ? 1 : Math.min(el / HITLEN, 1);
  const x = X(ci + 0.5, cj + 0.5), y = Y(ci + 0.5, cj + 0.5, z) - view.s * 0.3, rad = view.s * (0.2 + 0.4 * r);
  ctx.save();
  ctx.globalAlpha = REDUCED && REDUCED.matches ? 1 : 1 - r * 0.6;
  for (const [w, col] of [[0.12, COL.line], [0.06, '#fff']]) {
    ctx.lineWidth = view.s * w; ctx.strokeStyle = col;
    ctx.beginPath(); ctx.ellipse(x, y, rad, rad * 0.6, 0, 0, 7); ctx.stroke();
  }
  ctx.restore();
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
  const poses = charPoses();
  const sIdx = startIdxs();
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
      poses.forEach((pose, b) => {
        if (pose && !pose.fall && !pose.air && pose.owner[0] === i && pose.owner[1] === j && !(anim && !walker && anim.moved.has(sIdx[b]))) drawPose(pose);
      });
    }
  }
  for (const pose of poses) {
    if (!pose) continue;
    if (pose.air && !pose.fall) {
      // 跳んでいるあいだは盤の一番手前。真下の面に影を落とす
      const gi = Math.floor(pose.i + 0.5), gj = Math.floor(pose.j + 0.5);
      if (gi >= 0 && gi < A && gj >= 0 && gj < B) {
        const gz = h[gi * B + gj], k = 1 / (1 + (pose.z - gz) * 0.25);
        ctx.fillStyle = 'rgba(0,0,0,.3)';
        ctx.beginPath(); ctx.ellipse(X(pose.i + 0.5, pose.j + 0.5), Y(pose.i + 0.5, pose.j + 0.5, gz), view.s * 0.26 * k, view.s * 0.13 * k, 0, 0, 7); ctx.fill();
      }
      drawPose(pose, true);
    }
    if (pose.fall) {
      const q = Math.min(pose.fall, 1), x = X(pose.i + 0.5, pose.j + 0.5), y = Y(pose.i + 0.5, pose.j + 0.5, pose.z) + q * q * view.s * 8;
      ctx.save();
      ctx.globalAlpha = 1 - q * 0.8;
      ctx.translate(x, y); ctx.scale(1 - q * 0.5, 1 - q * 0.5); ctx.translate(-x, -y);
      drawChar(x, y, pose.d, 1, false, pose.col);
      ctx.restore();
    }
  }
  drawHit();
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
  startIdxs().forEach((si, b) => {
    if (!moved.has(si)) return;
    const k = prev[si];
    const sx = X(k.f[1] + 0.5, k.f[2] + 0.5), sy = Y(k.f[1] + 0.5, k.f[2] + 0.5, k.f[3]);
    const c = Math.cos(e * Math.PI), sn = Math.sin(e * Math.PI);
    drawChar(x + (sx - x) * c - (sy - y) * sn, y + (sx - x) * sn + (sy - y) * c, e < 0.5 ? k.d : marks[si].d, 1, false, BALL[b]);
  });
}

const FLIP = 250;
const STEP = 400;
const FALL = 600;
const SHAKE = 300;

function tick() {
  draw();
  if (anim && performance.now() - anim.t0 >= FLIP) { anim = null; ui(); draw(); }
  if (walker) {
    const n = walker.T[walker.T.length - 1];
    const hitEnd = REDUCED && REDUCED.matches ? 600 : HITLEN * STEP + 100;
    if (performance.now() - walker.t0 >= n * STEP + (walker.ok ? 0 : walker.out ? STEP + FALL : walker.hit ? hitEnd : 150)) {
      mode = walker.ok ? 'cleared' : 'failed';
      if (walker.ok && setName === LAB && !assisted) labCleared();
      else if (walker.ok && !assisted) saveProgress(st.id, history.length);
      ui(); draw();
      return;
    }
  }
  if (anim || (walker && mode === 'walking') || performance.now() - shake < SHAKE) requestAnimationFrame(tick);
}

function flip(m, record) {
  if (mode !== 'edit' || anim) return;
  if (auto && REDUCED && REDUCED.matches) {   // 動きを減らす設定の答えは、動きなしで切り替える
    ({ h, marks } = CF.apply({ h, marks }, m));
    if (record) history.push(m);
    ui(); draw();
    return;
  }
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
  if (auto) return answerStop(true);   // 答えの再生中に盤を押すと止まる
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

function start() {
  const w = CF.walk({ h, marks });
  // T[n] は n 番目の着地の時刻（STEP 単位）。とぶ区間は 2 STEP（0.8 秒）
  // 2 個のときは全員が同じ歩で進み、誰かが跳ぶ歩は 2 STEP
  const T = [0];
  // 段差を上り下りする歩は、道のりが長いぶん時間をかける（1 段で 1.6 STEP）
  const climb = (n) => Math.max(0, ...w.paths.map((pa) => pa[n] && pa[n - 1] && !pa[n].jump ? Math.abs(h[pa[n].i * B + pa[n].j] - h[pa[n - 1].i * B + pa[n - 1].j]) : 0));
  for (let n = 1; n <= w.steps; n++) T.push(T[n - 1] + (w.paths.some((pa) => pa[n] && pa[n].jump) ? JUMP : 1 + 0.6 * climb(n)));
  walker = { paths: w.paths, ok: w.ok, out: w.why === 'out', who: w.who || 0, hit: w.hit || null, t0: performance.now(), T };
  mode = 'walking';
  ui();
  requestAnimationFrame(tick);
}
$('go').addEventListener('click', () => {
  if (mode === 'failed') return backToEdit();
  if (mode === 'cleared') return setName === LAB ? labMake() : loadStage(stageNo + 1 < stages().length ? stageNo + 1 : 0);
  if (mode !== 'edit' || anim || auto) return;
  start();
});

// ---- 答え: 始めの形に戻し、最短の手順を 1 手ずつ再生してから歩かせる ----
// 手順は gen-worker.js で求め（重い面でも画面が止まらない）、面ごとに覚える。答えで解けた面は記録に残さない（assisted）。
const ANSWER_ICON = 'M12 2a7 7 0 0 0-4 12.7V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.3A7 7 0 0 0 12 2zM9 20h6v1.5a.5.5 0 0 1-.5.5h-5a.5.5 0 0 1-.5-.5z';
const ANSWER_GAP = 600;       // 1 手ごとの間（ミリ秒）
const answers = new Map();    // 面の中身 → 手の列
let auto = null;              // 再生中 { timer }
let answerBusy = null;        // 求めている最中 { worker }
let assisted = false;         // この盤は答えを使った（解けても記録しない）
function answerStop(redraw) {
  if (answerBusy) { if (answerBusy.worker) answerBusy.worker.terminate(); answerBusy = null; }
  if (!auto) return;
  clearTimeout(auto.timer);
  auto = null;
  if (redraw) { ui(); draw(); }
}
function answerSolve(done) {
  const key = JSON.stringify(st);
  if (answers.has(key)) return done(answers.get(key));
  const me = answerBusy = {};
  const fin = (moves) => { if (answerBusy !== me) return; answerBusy = null; if (moves) answers.set(key, moves); ui(); done(moves); };
  try {
    me.worker = new Worker('./gen-worker.js');
    me.worker.onmessage = (e) => { me.worker.terminate(); fin(e.data.moves); };
    me.worker.onerror = () => { me.worker.terminate(); fin(null); };
    me.worker.postMessage({ solve: { ...st, size: st.size || LAB_SIZE } });
  } catch { fin(null); return; }
  ui();
}
function answerPlay(moves) {
  if (!moves) return;
  const stage = st;
  loadStage(stageNo);
  assisted = true;
  auto = { timer: 0 };
  ui();
  let n = 0;
  const step = () => {
    if (!auto || st !== stage) return;
    if (n < moves.length) { flip(moves[n++], true); auto.timer = setTimeout(step, ANSWER_GAP); return; }
    auto = null;
    start();
  };
  auto.timer = setTimeout(step, 300);
}
$('answer').addEventListener('click', () => {
  if (auto || answerBusy) return answerStop(true);
  if (mode === 'walking' || anim) return;
  answerSolve(answerPlay);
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
const labCfg = Object.assign({ box: '3,3,3', start: 'rand', balls: 1, goals: 'shared', turns: 2, walls: 1, pins: 0, stars: 0, springs: 0, rturns: 0, onces: 0, revisit: false, lo: 3, hi: 6 }, load('labcfg', {}));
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
  $('labBalls').value = String(labCfg.balls); $('labGoals').value = labCfg.goals; $('labGoals').disabled = labCfg.balls !== 2;
  $('labRevisit').setAttribute('aria-pressed', String(!!labCfg.revisit));
  [...$('labNums').children].forEach((d, x) => { d.querySelector('b').textContent = labCfg[LAB_NUMS[x][0]]; });
}
$('labBox').addEventListener('change', () => { labCfg.box = $('labBox').value; save('labcfg', labCfg); });
$('labStart').addEventListener('change', () => { labCfg.start = $('labStart').value; save('labcfg', labCfg); });
$('labBalls').addEventListener('change', () => { labCfg.balls = Number($('labBalls').value); save('labcfg', labCfg); labCfgUi(); });
$('labGoals').addEventListener('change', () => { labCfg.goals = $('labGoals').value; save('labcfg', labCfg); });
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
  set.stages = [{ ...rec.st, size: rec.box }];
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

// ---- ステージ一覧: 始めの盤面を小さく描いたカードを、組ごとに並べる ----
// 解いた記録は localStorage 'cube-flip.progress'（{ 面の id: 最少の手数 }）。昔の '組名/番号' のキーは読み捨てる
let progress = load('progress', {});
if (!progress || typeof progress !== 'object') progress = {};
for (const k of Object.keys(progress)) if (k.includes('/')) delete progress[k];
function saveProgress(k, moves) {
  if (!k) return;
  if (progress[k] != null && progress[k] <= moves) return;
  progress[k] = moves;
  save('progress', progress);
}
const thumbs = new Map();   // 'name/n' → 描いた画像（一度だけ描く）
const THUMB_W = 240;
// 遊ぶ画面と同じ draw() で、よそのキャンバスに始めの盤面を描く。グローバルの状態は描いたあと元に戻す
function thumbOf(name, n) {
  const key = `${name}/${n}`;
  if (thumbs.has(key)) return thumbs.get(key);
  const keep = { cv, ctx, view, A, B, C, st, h, marks, history, mode, anim, walker, shake, press };
  const pins = keep.st && keep.st.pins;
  const s0 = CF.SETS[name].stages[n];
  CF.useStage(s0);
  A = CF.A; B = CF.B; C = CF.C;
  ({ h, marks } = CF.init(s0));
  st = s0; mode = 'edit'; anim = null; walker = null; shake = 0; history = [];
  const pad = 0.3, w = (A + B) * K + pad * 2, hh = (A + B) / 2 + C + pad * 2, d = 1;
  cv = document.createElement('canvas');
  cv.width = THUMB_W; cv.height = Math.round(THUMB_W * hh / w);
  ctx = cv.getContext('2d');
  const s = cv.width / w;
  view = { s, ox: cv.width / 2 - (B - A) * K / 2 * s, oy: cv.height / 2 - ((A + B) / 2 - C) / 2 * s };
  let url = '';
  try { draw(); url = cv.toDataURL(); } finally {
    ({ cv, ctx, view, A, B, C, st, h, marks, history, mode, anim, walker, shake, press } = keep);
    CF.setSize(A, B, C);
    CF.setPins(pins);
  }
  thumbs.set(key, { url, w: THUMB_W, h: Math.round(THUMB_W * hh / w) });
  return thumbs.get(key);
}
function listSets() { return CF.CHAPTERS.map((name) => ({ name, label: CF.SETS[name].label })); }
let listBuilt = false;
function buildList() {
  const root = $('listBody');
  for (const { name, label } of listSets()) {
    if (isFirstProto(name)) { const g = document.createElement('h2'); g.className = 'list__group'; g.textContent = PROTO; root.append(g); }
    const sec = document.createElement('section');
    const hd = document.createElement('h2'); hd.className = 'list__set'; hd.textContent = label;
    const grid = document.createElement('div'); grid.className = 'list__grid';
    CF.SETS[name].stages.forEach((s, n) => {
      const b = document.createElement('button');
      b.className = 'card'; b.dataset.set = name; b.dataset.n = n;
      b.setAttribute('aria-label', `${label} ${n + 1} 最短 ${s.best}`);
      const t = thumbOf(name, n);
      const img = document.createElement('img'); img.src = t.url; img.width = t.w; img.height = t.h; img.alt = '';
      const meta = document.createElement('span'); meta.className = 'card__meta';
      meta.innerHTML = `<b>${n + 1}</b><i>${s.best}</i><em></em>`;
      b.append(img, meta);
      grid.append(b);
    });
    sec.append(hd, grid); root.append(sec);
  }
  root.addEventListener('click', (e) => {
    const b = e.target.closest('.card');
    if (!b) return;
    closeList();
    chooseSet(b.dataset.set);
    loadStage(+b.dataset.n);
  });
  listBuilt = true;
}
function openList() {
  if (mode === 'walking' || anim) return;
  if (!listBuilt) buildList();
  document.querySelectorAll('#listBody .card').forEach((b) => {
    const s = CF.SETS[b.dataset.set].stages[+b.dataset.n], m = progress[s.id];
    const best = s.best;
    b.querySelector('em').textContent = m == null ? '' : m <= best ? '♛' : '✓';
    b.classList.toggle('card--now', b.dataset.set === setName && +b.dataset.n === stageNo);
  });
  $('list').hidden = false;
  const now = document.querySelector('#listBody .card--now');
  if (now) now.scrollIntoView({ block: 'center' });
  $('listClose').focus({ preventScroll: true });
}
function closeList() { $('list').hidden = true; $('listOpen').focus({ preventScroll: true }); }
$('listOpen').addEventListener('click', openList);
$('listClose').addEventListener('click', closeList);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('list').hidden) closeList(); });

// 面のデータ（stages.json）を読んでから始める
fetch('./stages.json').then((r) => r.json()).then((json) => {
  CF.loadStages(json);
  CF.SETS[LAB] = { id: 'lab', label: LAB, stages: [] };
  buildSets();
  chooseSet(CF.CHAPTERS[0]);
});
