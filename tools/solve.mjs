// 最短手数の探索（開発用。アプリ本体からは読まない）。全ステージは立方体（全マス高さ 4）から始まる。
// 状態は「高さ h ＋ 印の位置と向き」。
//   node tools/solve.mjs                    全組・全ステージの最短手数と、印の必要性を出す
//   node tools/solve.mjs count              さらに「最短手数以内の手順の数」も数える（重い）
//   node tools/solve.mjs gen N SEED 3,5,7 [試行回数 最少印数 最多印数]   n×n×n の候補を探して stages の素を出す
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const CF = require('../logic.js');
let N = 3, C = 3;
const useSize = (n) => { CF.setSize(n); N = n; C = n; };

// 立方体から maxD 手以内で、歩いてゴールできる最短手数（なければ -1）
function solveState(s0, maxD) {
  const seen = new Set([CF.key(s0)]);
  let front = [s0];
  for (let d = 0; front.length && d <= maxD; d++) {
    const next = [];
    for (const s of front) {
      if (CF.walk(s).ok) return d;
      if (d === maxD) continue;
      for (const m of CF.moves(s.h)) {
        const g = CF.apply(s, m);
        const k = CF.key(g);
        if (!seen.has(k)) { seen.add(k); next.push(g); }
      }
    }
    front = next;
  }
  return -1;
}
const solve = (st, maxD = 16) => solveState(CF.init(st), maxD);

// 印を 1 つ抜いた st（start・goal は抜かない）
const parts = (st) => [...(st.turns || []).map((x) => ['turns', x]), ...(st.walls || []).map((x) => ['walls', x])];
const without = (st, k) => { const [key, a] = parts(st)[k]; return { ...st, [key]: st[key].filter((x) => x !== a) }; };
// 抜くと最短が増えるか解けなくなる（best 手以内で解けない）
const needed = (st, best) => solve(st, best) === -1;
const allNeeded = (st, best) => parts(st).every((_, k) => needed(without(st, k), best));
const wallsNeeded = (st, best) => (st.walls || []).length > 0 && needed({ ...st, walls: [] }, best);

// 解の道すじ（1 つ）の手と、壁を登り降りした回数
function route(st, maxD) {
  const s0 = CF.init(st);
  const par = new Map([[CF.key(s0), null]]);
  let front = [s0];
  for (let d = 0; front.length && d <= maxD; d++) {
    const next = [];
    for (const s of front) {
      if (CF.walk(s).ok) return s;
      for (const m of CF.moves(s.h)) {
        const g = CF.apply(s, m), k = CF.key(g);
        if (!par.has(k)) { par.set(k, 1); next.push(g); }
      }
    }
    front = next;
  }
  return null;
}

// 最短手数以内の解（途中でゴールに着かない手順）の数と、解ける盤面の数
function count(st, maxD) {
  let seqs = 0;
  const boards = new Set();
  const go = (s, d) => {
    if (CF.walk(s).ok) { seqs++; boards.add(CF.key(s)); return; }
    if (d === maxD) return;
    for (const m of CF.moves(s.h)) go(CF.apply(s, m), d + 1);
  };
  go(CF.init(st), 0);
  return { seqs, boards: boards.size };
}

if (process.argv[2] === 'gen') {
  useSize(Number(process.argv[3] || 3));
  let sd = Number(process.argv[4] || 1) >>> 0;
  const rnd = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
  const ri = (n) => Math.floor(rnd() * n);
  const want = (process.argv[5] || '3,5,7,9,11').split(',').map(Number);
  const tries = Number(process.argv[6] || 3000);
  const minM = Number(process.argv[7] || 0), maxM = Number(process.argv[8] || 5);
  const found = {};
  for (let t = 0; t < tries && want.some((w) => !found[w]); t++) {
    const w = want[ri(want.length)];
    if (found[w]) continue;
    // 立方体から w 手ほど裏返した形を目標にする
    let s = { h: new Array(N * N).fill(C), marks: [] };
    const seq = [];
    for (let n = 0; n < w; n++) {
      const ms = CF.moves(s.h).filter((m) => !seq.length || !(m.i === seq[seq.length - 1].i && m.j === seq[seq.length - 1].j));
      if (!ms.length) break;
      const m = ms[ri(ms.length)];
      seq.push(m); s = CF.apply(s, m);
    }
    if (seq.length < w) continue;
    // 目標の形の上を歩いて、曲がる・登る・降りるところに印を置く
    const H = s.h;
    let i = ri(N), j = ri(N), d = ri(4);
    const marks = [{ t: 'start', f: [0, i, j, H[i * N + j]], d }];
    const seenC = new Set([i + ',' + j]);
    const len = 2 + ri(6);
    let ok = true;
    for (let n = 0; n < len && ok; n++) {
      const dirs = [0, 1, 2, 3].filter((e) => {
        const ni = i + CF.DI[e], nj = j + CF.DJ[e];
        return ni >= 0 && nj >= 0 && ni < N && nj < N && !seenC.has(ni + ',' + nj) && Math.abs(H[ni * N + nj] - H[i * N + j]) <= 1;
      });
      let e = d;
      if (n === 0) { if (!dirs.includes(d)) { ok = false; break; } }
      else {
        if (!dirs.length) { ok = false; break; }
        e = rnd() < 0.5 && dirs.includes(d) ? d : dirs[ri(dirs.length)];
        if (e !== d) marks.push({ t: 'turn', f: [0, i, j, H[i * N + j]], d: e });
        d = e;
      }
      const df = H[(i + CF.DI[d]) * N + j + CF.DJ[d]] - H[i * N + j];
      if (df) { const f = CF.wallFace(H, i, j, d, df); if (!f) { ok = false; break; } marks.push({ t: 'wall', f, d: df }); }
      i += CF.DI[d]; j += CF.DJ[d]; seenC.add(i + ',' + j);
    }
    if (!ok || !marks.some((k) => k.t === 'wall') || marks.length > maxM + 2 || marks.length < minM + 2) continue;
    if (marks.some((k) => k.t === 'turn' && k.f[1] === i && k.f[2] === j)) continue;
    marks.push({ t: 'goal', f: [0, i, j, H[i * N + j]], d: 0 });
    // 手をさかのぼって、立方体のときの印の位置にする
    let back = { h: H, marks };
    for (let n = seq.length - 1; n >= 0; n--) back = CF.apply(back, CF.inverse(seq[n]));
    const st = { turns: [], walls: [] };
    let bad = false;
    for (const k of back.marks) {
      if (k.t === 'start') st.start = [k.f[1], k.f[2], k.d];
      else if (k.t === 'goal') st.goal = [k.f[1], k.f[2]];
      else if (k.t === 'turn') st.turns.push([k.f[1], k.f[2], k.d]);
      else if (k.f[1] !== N) bad = true;
      else st.walls.push([k.f[0] === 1 ? 'p' : 'c', k.f[2], k.f[3], k.d === 1 ? 'up' : 'down']);
    }
    if (bad || back.marks.some((k) => k.f[0] === 0 && k.f[3] !== C)) continue;
    const m = solve(st, w);
    if (process.env.DBG) console.log(w, m, JSON.stringify(st));
    if (m !== w) continue;
    const cnt = (x) => x.turns.length + x.walls.length;
    if (found[w] && cnt(found[w]) <= cnt(st)) continue;
    if (!allNeeded(st, m) || !wallsNeeded(st, m)) continue;
    found[w] = st;
    console.log(w, JSON.stringify(st));
  }
} else {
  const withCount = process.argv[2] === 'count';
  let bad = 0;
  for (const [name, set] of Object.entries(CF.SETS)) {
    useSize(set.n);
    set.stages.forEach((st, n) => {
      const d = solve(st);
      const ok = d > 0 && allNeeded(st, d), wn = wallsNeeded(st, d);
      if (d !== st.best) bad++;
      const nm = (st.turns || []).length + (st.walls || []).length;
      let extra = '';
      if (withCount) { const c = count(st, d); extra = ` 解の手順 ${c.seqs} 通り・解ける盤面 ${c.boards} 個`; }
      console.log(`[${name}] ステージ${n + 1}: 最短 ${d} 手（best ${st.best}）${d === st.best ? '' : ' 不一致'} 印 ${nm} 全印必要=${ok} 壁の印必須=${wn}${extra}`);
    });
  }
  if (bad) process.exitCode = 1;
}
