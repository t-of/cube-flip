// 印が多く、どの印を 1 つ抜いても解けない面を探す（開発用。章「極」の素）。おとりなし・ボール 1 個。
//   node tools/most.mjs [--minutes N] [--workers K] [--seed S] [--boxes 3x3x4,3x4x4] [--extra E] [--keep N]
//       箱をランダムに選び、でたらめな始めの形から 1〜6 手の目標の形の上で、印が一番多くなる道（通り直し・消える印・ばね・右左）を
//       乱択の深さ優先（--nodes 回、既定 20000）で探し、今までの一番以上なら確かめる。
//       抜いて解けないかの確かめ: 既定は全部の形（どの手数でも。4x4x4 でも 1 つ抜いて 1〜2 秒）。--extra E を付けると best+E 手以内だけ（速い）。
//       消える印は、普通の印にしても解けないものだけ残す（消えないと困る印だけが点線になる）。
//       --keep（既定 14）個以上の面を cand/most[.<SLURM_JOB_ID>].jsonl に書く。1 行 { n（印の数）, check: 'any'|'+E', stage }
//   星と釘は数えない（抜くと解きやすくなるだけで、解けなくなることはない）。
import { createRequire } from 'node:module';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

// 目標の形 H の上で、印が一番多くなる道を、乱択の深さ優先で探す（nodes 回まで）。返り値: 道の印（H の上の { t, f, d, once? }。スタート・ゴールつき）か null
// 決まり（gen.js の attempt の通り直しと同じ）: 初めて着いたマスでだけ曲がる・ばねを置ける。通り直しのマスはまっすぐで、前に通った向きでは入らない。
//   通り直すマスの印は消える印にする。同じ壁は 1 回しか通らない。ばねの着地は初めてのマス。ゴールは初めてのマスで印なし
export function longest(CF, H, rnd, ri, nodes) {
  const { A, B, DI, DJ } = CF;
  const inB = (a, b) => a >= 0 && b >= 0 && a < A && b < B;
  const visits = new Map(), dirsAt = new Map(), topMark = new Map(), usedWall = new Set();
  const marks = [];
  let best = null, bestN = -1, left = nodes;
  const key = (a, b) => a * B + b;
  const shuffle = (l) => { for (let x = l.length - 1; x > 0; x--) { const y = ri(x + 1); [l[x], l[y]] = [l[y], l[x]]; } return l; };
  // (i,j) から向き e へ 1 歩: 入れるなら { ni, nj, wf }、だめなら null
  const step = (i, j, e) => {
    const ni = i + DI[e], nj = j + DJ[e];
    if (!inB(ni, nj)) return null;
    const df = H[key(ni, nj)] - H[key(i, j)];
    if (Math.abs(df) > 1) return null;
    let wf = null;
    if (df) { wf = CF.wallFace(H, i, j, e, df); if (!wf || usedWall.has(wf.join())) return null; }
    const k = key(ni, nj);
    if (visits.get(k) && (dirsAt.get(k) || []).includes(e)) return null;
    return { ni, nj, wf, df };
  };
  // (i,j) に向き d で着いたところ。first は初めて着いたか
  function at(i, j, d, first, isStart) {
    if (--left < 0) return;
    const n = marks.length;
    if (first && !isStart && n > bestN) { bestN = n; best = [...marks.map((k) => ({ ...k })), { t: 'goal', f: [0, i, j, H[key(i, j)]], d: 0 }]; }
    const opts = [];
    if (!first) opts.push(['go', d]);
    else {
      for (const e of [0, 1, 2, 3]) opts.push(['go', e]);
      if (!isStart) for (const e of [0, 1, 2, 3]) opts.push(['spring', e]);
    }
    for (const [kind, e] of shuffle(opts)) {
      if (left < 0) return;
      if (isStart && kind === 'go') marks[0].d = e;
      const k0 = key(i, j);
      let tm = null;
      if (first && !isStart && (kind === 'spring' || e !== d)) {
        const q = (e - d) & 3;
        tm = kind === 'spring' ? { t: 'spring', f: [0, i, j, H[k0]], d: e } : q !== 2 && rnd() < 0.4 ? { t: 'rturn', f: [0, i, j, H[k0]], d: q === 3 ? 1 : -1 } : { t: 'turn', f: [0, i, j, H[k0]], d: e };
      }
      if (kind === 'spring') {
        const ni = i + 2 * DI[e], nj = j + 2 * DJ[e];
        if (!inB(ni, nj) || visits.get(key(ni, nj))) continue;
        marks.push(tm); topMark.set(k0, tm);
        enter(ni, nj, e, null);
        marks.pop(); topMark.delete(k0);
        continue;
      }
      const s = step(i, j, e);
      if (!s) continue;
      if (tm) { marks.push(tm); topMark.set(k0, tm); }
      enter(s.ni, s.nj, e, s.wf ? { t: 'wall', f: s.wf, d: s.df } : null);
      if (tm) { marks.pop(); topMark.delete(k0); }
    }
  }
  function enter(ni, nj, e, wm) {
    const k = key(ni, nj), v = visits.get(k) || 0;
    const tm = topMark.get(k), wasOnce = tm && tm.once;
    if (v && tm) tm.once = true;
    if (wm) { marks.push(wm); usedWall.add(wm.f.join()); }
    visits.set(k, v + 1);
    if (!dirsAt.has(k)) dirsAt.set(k, []);
    dirsAt.get(k).push(e);
    at(ni, nj, e, !v, false);
    dirsAt.get(k).pop();
    visits.set(k, v);
    if (wm) { marks.pop(); usedWall.delete(wm.f.join()); }
    if (tm) tm.once = wasOnce;
  }
  const si = ri(A), sj = ri(B);
  marks.push({ t: 'start', f: [0, si, sj, H[key(si, sj)]], d: 0 });
  visits.set(key(si, sj), 1); dirsAt.set(key(si, sj), []);
  at(si, sj, 0, true, true);
  return best && bestN > 1 ? { marks: best, n: bestN - 1 } : null;
}

// H の上の印を、手 seq をさかのぼって始めの形 H0 の面に直す（gen.js の attempt と同じ書き方。rand の面）
export function toStage(CF, H0, H, seq, marks) {
  let back = { h: H, marks };
  for (let n = seq.length - 1; n >= 0; n--) back = CF.apply(back, CF.inverse(seq[n]));
  const st = { h0: H0, turns: [], walls: [], springs: [], rturns: [] };
  const once = {};
  const oi = (key, k) => { if (k.once) (once[key] = once[key] || []).push(st[key].length - 1); };
  for (const k of back.marks) {
    if (k.t === 'start') st.start = [k.f[1], k.f[2], k.d];
    else if (k.t === 'goal') st.goal = [k.f[1], k.f[2]];
    else if (k.t === 'turn') { st.turns.push([k.f[1], k.f[2], k.d]); oi('turns', k); }
    else if (k.t === 'rturn') { st.rturns.push([k.f[1], k.f[2], k.d === 1 ? 'R' : 'L']); oi('rturns', k); }
    else if (k.t === 'spring') { st.springs.push([k.f[1], k.f[2], k.d]); oi('springs', k); }
    else { st.walls.push([k.f[0] === 1 ? 'p' : 'c', k.f[2], k.f[3], k.d === 1 ? 'up' : 'down', k.f[1]]); oi('walls', k); }
  }
  if (!st.springs.length) delete st.springs;
  if (!st.rturns.length) delete st.rturns;
  if (Object.keys(once).length) st.once = once;
  return st;
}

function worker() {
  const { seed, endAt, boxes, extra, keep, nodes } = workerData;
  const CF = require(join(ROOT, 'logic.js'));
  const G = require(join(ROOT, 'gen.js'))(CF);
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const ri = (n) => Math.floor(rnd() * n);
  let tries = 0, best = keep - 1;
  const why = { low: 0, solve: 0, best: 0, any: 0, ok: 0 };   // 確かめで落ちた理由の数（low=今の一番に届かない、solve=解けない、best=最短の範囲で要らない印がある、any=広い範囲で要らない印がある）
  while (Date.now() < endAt) {
    tries++;
    const box = boxes[ri(boxes.length)];
    CF.setSize(...box);
    CF.setPins([]);
    const { A, B, C } = CF;
    // 始めの形（でたらめな平面分割）と、そこから w 手の目標の形
    let s = { h: new Array(A * B).fill(C), marks: [] };
    const kk = 8 + ri(60);
    for (let n = 0; n < kk; n++) { const ms = CF.moves(s.h); s = CF.apply(s, ms[ri(ms.length)]); }
    const H0 = s.h.slice();
    if (H0.every((v) => v === H0[0])) continue;
    const w = 1 + ri(6), seq = [];
    for (let n = 0; n < w; n++) {
      const ms = CF.moves(s.h).filter((m) => !seq.length || !(m.i === seq[seq.length - 1].i && m.j === seq[seq.length - 1].j));
      if (!ms.length) break;
      const m = ms[ri(ms.length)]; seq.push(m); s = CF.apply(s, m);
    }
    if (seq.length < w) continue;
    const p = longest(CF, s.h, rnd, ri, nodes);
    if (!p || p.n < best) { why.low++; continue; }   // 今の一番に届かないものは確かめない（同じ数は残す）
    let st = toStage(CF, H0, s.h, seq, p.marks);
    const full = !extra;
    let bw;
    try {
      bw = G.solve(st, w);
      if (bw < 1) { why.solve++; continue; }
      if (!G.allNeeded(st, bw)) { why.best++; continue; }   // まず最短の範囲（安い）
      const lim = full ? Infinity : bw + extra;
      // 消える印のうち、普通の印にしても解けないままのもの（消えなくてよい）は普通の印に戻す
      if (st.once) {
        for (const key of Object.keys(st.once)) for (const idx of st.once[key].slice()) {
          const t = { ...st, once: { ...st.once, [key]: st.once[key].filter((x) => x !== idx) } };
          if (G.solve(t, lim) === bw) st = t;
        }
        for (const key of Object.keys(st.once)) if (!st.once[key].length) delete st.once[key];
        if (!Object.keys(st.once).length) delete st.once;
      }
      if (!G.neededAny(st, lim)) { why.any++; continue; }
    } catch (e) { continue; }
    why.ok++;
    best = Math.max(best, p.n);
    parentPort.postMessage({ type: 'found', rec: { n: p.n, check: full ? 'any' : '+' + extra, stage: { size: box, ...st, best: bw } } });
  }
  parentPort.postMessage({ type: 'done', tries, why });
}

function main() {
  const args = process.argv.slice(2);
  const flag = (name, d) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : d; };
  const workers = Number(flag('workers', process.env.SLURM_NTASKS || 8));
  const minutes = Number(flag('minutes', 1));
  const boxes = flag('boxes', '3x3x4,3x4x4,4x4x4').split(',').map((b) => b.split('x').map(Number));
  const extra = Number(flag('extra', 0)), keep = Number(flag('keep', 14)), seed = Number(flag('seed', 1)), nodes = Number(flag('nodes', 20000));
  const file = join(ROOT, 'cand', 'most' + (process.env.SLURM_JOB_ID ? '.' + process.env.SLURM_JOB_ID : '') + '.jsonl');
  mkdirSync(join(ROOT, 'cand'), { recursive: true });
  const endAt = Date.now() + minutes * 60000;
  let done = 0, tries = 0, top = 0;
  const why = {};
  const count = {};
  console.log(`ワーカー ${workers} 個・${minutes} 分・箱 ${boxes.map((b) => b.join('x')).join(' ')}・${keep} 個以上を ${file} へ`);
  for (let k = 0; k < workers; k++) {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { seed: (seed * 1000003 + k * 7919 + process.pid) >>> 0, endAt, boxes, extra, keep, nodes } });
    wk.on('message', (m) => {
      if (m.type === 'found') {
        appendFileSync(file, JSON.stringify(m.rec) + '\n');
        count[m.rec.n] = (count[m.rec.n] || 0) + 1;
        if (m.rec.n > top) { top = m.rec.n; console.log(`印 ${top} 個（${m.rec.stage.size.join('x')}・最短 ${m.rec.stage.best}・${m.rec.check}）`); }
      } else if (m.type === 'done') {
        tries += m.tries;
        for (const k of Object.keys(m.why)) why[k] = (why[k] || 0) + m.why[k];
        if (++done === workers) console.log(`おわり。試行 ${tries}・見つかった数（印の数: 件）${JSON.stringify(count)}・落ちた理由 ${JSON.stringify(why)}`);
      }
    });
    wk.on('error', (e) => { console.log('ワーカーの異常', e && e.message); done++; });
  }
}

if (!isMainThread) worker();
else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
