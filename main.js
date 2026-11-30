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

const { N, C, DI, DJ } = CF;
const COL = { bg: '#0d0d16', top: '#F5C73B', pink: '#E8337A', cyan: '#35E0DD', line: '#000' };
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const $ = (id) => document.getElementById(id);
const K = Math.sqrt(3) / 2;

let stageNo = 0;
let st, h, history, mode;     // mode: edit / walking / failed / cleared
let anim = null;              // 裏返し { m, t0 }
let walker = null;            // 歩き { path, ok, t0 }
let view = { s: 40, ox: 0, oy: 0 };

// 3D（i, j, 高さ）→ 画面（単位は一辺の長さ）
const px = (i, j) => (j - i) * K;
const py = (i, j, z) => (i + j) / 2 - z;

function loadStage(n) {
  stageNo = n;
  st = CF.STAGES[n];
  h = st.h.slice();
  history = [];
  anim = null; walker = null;
  mode = 'edit';
  ui();
  draw();
}

function ui() {
  $('stageNo').textContent = `ステージ ${stageNo + 1}`;
  $('count').textContent = `手数 ${history.length} / 最短 ${st.best}`;
  const go = $('go');
  go.textContent = mode === 'failed' ? 'やり直す' : mode === 'cleared' ? (stageNo + 1 < CF.STAGES.length ? '次へ' : '最初から') : '出発';
  go.disabled = mode === 'walking' || !!anim;
  $('undo').disabled = !history.length || mode === 'walking' || mode === 'cleared' || !!anim;
  $('reset').disabled = (!history.length && mode === 'edit') || mode === 'walking' || !!anim;
}

function resize() {
  const r = $('board').getBoundingClientRect();
  const d = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * d);
  cv.height = Math.round(r.height * d);
  const pad = 0.3;
  const s = Math.min(r.width / (2 * N * K + pad * 2), r.height / (N + C + pad * 2));
  view = { s: s * d, ox: cv.width / 2, oy: (cv.height + (N - C) * s * d) / 2 };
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

// 壁の面の矢印。見えている面（高さが k 以上で、隣が k より低い）のひし形に、上か下を指す黒い矢印を描く
function drawFaceArrows(i, j) {
  for (const [ei, ej, ax, k, type] of st.edges || []) {
    if (ei !== i || ej !== j || !CF.faceVisible(h, i, j, ax, k)) continue;
    const u = type === 'up' ? 1 : -1;
    const P = (a, b) => (ax === 'i' ? [i + 1, j + 0.5 + b, k - 0.5 + u * a] : [i + 0.5 - b, j + 1, k - 0.5 + u * a]);
    face3([[-0.32, -0.11], [0.04, -0.11], [0.04, -0.27], [0.36, 0], [0.04, 0.27], [0.04, 0.11], [-0.32, 0.11]].map(([a, b]) => P(a, b)), '#0d0d16');
  }
}

// 上面の上の図形（a: 前向き, b: 横向きの座標）
function onTop(i, j, z, d, pts, fill) {
  const fi = DI[d], fj = DJ[d], si = -fj, sj = fi;
  const p = pts.map(([a, b]) => [i + 0.5 + fi * a + si * b, j + 0.5 + fj * a + sj * b, z]);
  face3(p, fill);
}

function drawMarks(i, j, z) {
  const A = st.arrows.find((r) => r[0] === i && r[1] === j);
  if (A) onTop(i, j, z, A[2], [[-0.3, -0.1], [0.05, -0.1], [0.05, -0.24], [0.36, 0], [0.05, 0.24], [0.05, 0.1], [-0.3, 0.1]], '#0d0d16');
  if (st.goal[0] === i && st.goal[1] === j) {
    const ring = (r, rev) => { const a = []; for (let k = 0; k < 24; k++) { const t = (rev ? -k : k) / 24 * Math.PI * 2; a.push([Math.cos(t) * r, Math.sin(t) * r]); } return a; };
    onTop(i, j, z, 0, ring(0.34), '#fff');
    onTop(i, j, z, 0, ring(0.2), COL.top);
    onTop(i, j, z, 0, ring(0.1), '#0d0d16');
  }
}

function drawChar(ci, cj, z, d) {
  const x = X(ci + 0.5, cj + 0.5) , y = Y(ci + 0.5, cj + 0.5, z);
  const s = view.s;
  // 影
  ctx.fillStyle = 'rgba(0,0,0,.35)';
  ctx.beginPath(); ctx.ellipse(x, y, s * 0.26, s * 0.13, 0, 0, 7); ctx.fill();
  // 体
  ctx.lineWidth = Math.max(1, s * 0.035); ctx.strokeStyle = COL.line;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(x, y - s * 0.34, s * 0.24, 0, 7); ctx.fill(); ctx.stroke();
  // 向き（頭の上から前へ伸ばす三角）
  const fx = X(ci + 0.5 + DI[d], cj + 0.5 + DJ[d]) - x, fy = Y(ci + 0.5 + DI[d], cj + 0.5 + DJ[d], z) - y;
  const L = Math.hypot(fx, fy), ux = fx / L, uy = fy / L;
  const cx = x + ux * s * 0.2, cy = y - s * 0.34 + uy * s * 0.12;
  ctx.fillStyle = COL.pink;
  ctx.beginPath();
  ctx.moveTo(cx + ux * s * 0.16, cy + uy * s * 0.1);
  ctx.lineTo(cx - uy * s * 0.1, cy + ux * s * 0.06);
  ctx.lineTo(cx + uy * s * 0.1, cy - ux * s * 0.06);
  ctx.closePath(); ctx.fill();
}

// 歩いているキャラの位置と向き
function charPose() {
  if (!walker) return { i: st.start[0], j: st.start[1], d: st.dir, z: h[st.start[0] * N + st.start[1]], owner: [st.start[0], st.start[1]] };
  const p = walker.path;
  const t = Math.min((performance.now() - walker.t0) / STEP, p.length - 1);
  const k = Math.min(Math.floor(t), p.length - 1);
  const a = p[k], b = p[Math.min(k + 1, p.length - 1)];
  const f = k === p.length - 1 ? 0 : t - k;
  const d = a.d;
  const za = h[a.i * N + a.j], zb = h[b.i * N + b.j];
  return { z: za + (zb - za) * f, i: a.i + (b.i - a.i) * f, j: a.j + (b.j - a.j) * f, d, owner: DI[d] + DJ[d] > 0 && f > 0 ? [b.i, b.j] : [a.i, a.j] };
}

function draw() {
  if (!st) return;
  ctx.fillStyle = COL.bg;
  ctx.fillRect(0, 0, cv.width, cv.height);
  // 奥の 2 枚の壁
  for (let a = 0; a < N; a++) {
    for (let z = 0; z < C; z++) {
      face3([[0, a, z], [0, a + 1, z], [0, a + 1, z + 1], [0, a, z + 1]], COL.pink);
      face3([[a, 0, z], [a + 1, 0, z], [a + 1, 0, z + 1], [a, 0, z + 1]], COL.cyan);
    }
  }
  const pose = charPose();
  for (let sum = 0; sum <= 2 * N - 2; sum++) {
    for (let i = 0; i < N; i++) {
      const j = sum - i;
      if (j < 0 || j >= N) continue;
      const v = h[i * N + j];
      for (let z = 0; z < v; z++) {
        face3([[i + 1, j, z], [i + 1, j + 1, z], [i + 1, j + 1, z + 1], [i + 1, j, z + 1]], COL.pink);
        face3([[i, j + 1, z], [i + 1, j + 1, z], [i + 1, j + 1, z + 1], [i, j + 1, z + 1]], COL.cyan);
      }
      face3([[i, j, v], [i + 1, j, v], [i + 1, j + 1, v], [i, j + 1, v]], COL.top);
      drawFaceArrows(i, j);
      drawMarks(i, j, v);
      if (pose.owner[0] === i && pose.owner[1] === j) drawChar(pose.i, pose.j, pose.z, pose.d);
    }
  }
  if (anim) drawFlip();
}

// 裏返し中は、六角形を黒く抜いて、3 枚のひし形を回す
function drawFlip() {
  const { m, t0 } = anim;
  const t = Math.min((performance.now() - t0) / FLIP, 1);
  const e = t * t * (3 - 2 * t);
  const H = h[m.i * N + m.j];                 // 裏返したあとの高さ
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
  ctx.restore();
}

const FLIP = 250;
const STEP = 300;

function tick() {
  draw();
  if (anim && performance.now() - anim.t0 >= FLIP) { anim = null; ui(); draw(); }
  if (walker) {
    const n = walker.path.length - 1;
    if (performance.now() - walker.t0 >= n * STEP + (walker.ok ? 0 : 150)) {
      mode = walker.ok ? 'cleared' : 'failed';
      ui(); draw();
      return;
    }
  }
  if (anim || (walker && mode === 'walking')) requestAnimationFrame(tick);
}

function flip(m, record) {
  if (mode !== 'edit' || anim) return;
  h = CF.apply(h, m);
  if (record) history.push(m);
  anim = { m, t0: performance.now() };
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
    const v = h[m.i * N + m.j];
    const P = m.kind === 'remove' ? [m.i + 1, m.j + 1, v] : [m.i, m.j, v];
    const dd = Math.hypot(X(P[0], P[1]) - tx, Y(P[0], P[1], P[2]) - ty);
    if (dd < bd) { bd = dd; best = m; }
  }
  if (best) flip(best, true);
});

// 失敗のあとは、キャラをスタートに戻す
function backToEdit() { walker = null; mode = 'edit'; ui(); draw(); }

$('go').addEventListener('click', () => {
  if (mode === 'failed') return backToEdit();
  if (mode === 'cleared') return loadStage(stageNo + 1 < CF.STAGES.length ? stageNo + 1 : 0);
  if (mode !== 'edit' || anim) return;
  const w = CF.walk(h, st);
  walker = { path: w.path, ok: w.ok, t0: performance.now() };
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

resize();
loadStage(0);
