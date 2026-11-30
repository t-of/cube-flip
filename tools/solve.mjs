// 最短手数の探索と難しさの指標（開発用。アプリ本体からは読まない）。箱は a×b×c、始めは立方体か h0。
// 状態は「高さ h ＋ 印の位置と向き」（印は高さだけで決まるので、数え上げるときは h だけを見る）。
//   node tools/solve.mjs                    全組・全ステージの最短手数・印の必要性・難しさの指標（spec §3）を出す
//   node tools/solve.mjs count              さらに「最短手数以内の手順の数」も数える（重い）
//   node tools/solve.mjs gen 3x3x4 SEED 4,5,7 [試行回数 最少印数 最多印数 cube|rand uniq]
//       箱 a×b×c の候補を探して stages の素を出す。rand は始めの形がランダムな平面分割（h0 つきで出る）。
//       uniq は「d 手で解ける形が 1 つだけ」のものに絞る。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const CF = require('../logic.js');
let A = 3, B = 3, C = 3;
const useSize = (a, b = a, c = a) => { CF.setSize(a, b, c); A = a; B = b; C = c; };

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
const parts = (st) => [...(st.turns || []).map((x) => ['turns', x]), ...(st.springs || []).map((x) => ['springs', x]), ...(st.rturns || []).map((x) => ['rturns', x]), ...(st.walls || []).map((x) => ['walls', x])];
const without = (st, k) => { const [key, a] = parts(st)[k]; return { ...st, [key]: st[key].filter((x) => x !== a) }; };
// 抜くと最短が増えるか解けなくなる（best 手以内で解けない）
// 釘 1 本を抜いたとき、best 手以内で解ける形の集まりが変わるか（最短が縮む場合も含む）。S=最短が縮む、O=最短は同じで別の解が増える、-=変わらない
function solSet(st, maxD) {
  const s0 = CF.init(st), out = new Set(), seen = new Set([CF.key(s0)]);
  let front = [s0];
  for (let d = 0; front.length && d <= maxD; d++) {
    const next = [];
    for (const s of front) {
      if (CF.walk(s).ok) out.add(s.h.join(''));
      if (d === maxD) continue;
      for (const m of CF.moves(s.h)) { const g = CF.apply(s, m), k = CF.key(g); if (!seen.has(k)) { seen.add(k); next.push(g); } }
    }
    front = next;
  }
  return out;
}
function pinKind(st, best, k) {
  const free = { ...st, pins: st.pins.filter((_, x) => x !== k) };
  if (solve(free, best - 1) !== -1) return 'S';
  const a = solSet(st, best), b = solSet(free, best);
  const r = b.size !== a.size ? 'O' : '-';
  CF.setPins(st.pins);
  return r;
}
// 星 1 つを抜いたとき（pinKind と同じ見方。S=最短が縮む、O=最短は同じで別の解が増える、-=変わらない）
function starKind(st, best, k) {
  const free = { ...st, stars: st.stars.filter((_, x) => x !== k) };
  if (solve(free, best - 1) !== -1) return 'S';
  return solSet(free, best).size !== solSet(st, best).size ? 'O' : '-';
}
const starsNeeded = (st, best) => (st.stars || []).every((_, k) => starKind(st, best, k) !== '-');
const pinsNeeded = (st, best) => (st.pins || []).every((_, k) => pinKind(st, best, k) !== '-');
const needed = (st, best) => solve(st, best) === -1;
const allNeeded = (st, best) => parts(st).every((_, k) => needed(without(st, k), best)) && pinsNeeded(st, best) && starsNeeded(st, best);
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

// 全部の状態を数え上げて、難しさの指標を出す（spec §3）
function analyze(st) {
  const s0 = CF.init(st);
  const id = new Map([[s0.h.join(''), 0]]), states = [s0], dist = [0], adj = [];
  for (let x = 0; x < states.length; x++) {
    adj[x] = [];
    for (const m of CF.moves(states[x].h)) {
      const g = CF.apply(states[x], m), k = g.h.join('');
      if (!id.has(k)) { id.set(k, states.length); states.push(g); dist.push(dist[x] + 1); }
      adj[x].push(id.get(k));
    }
  }
  const n = states.length;
  const wk = states.map((s) => CF.walk(s));
  const ok = wk.map((w) => w.ok), steps = wk.map((w) => w.path.length - 1);
  let d = Infinity, W = 0;
  for (let x = 0; x < n; x++) if (ok[x]) { W++; d = Math.min(d, dist[x]); }
  if (d === Infinity) return { d: -1, W: 0, states: n };
  const atD = [];
  for (let x = 0; x < n; x++) if (ok[x] && dist[x] === d) atD.push(x);
  // 当てずっぽう率: 押せる手から一様に選び、3d 手のあいだに一度でも解ける形に着く確率
  let p = new Array(n).fill(0), hit = 0;
  p[0] = 1;
  for (let t = 0; t < 3 * d; t++) {
    const q = new Array(n).fill(0);
    for (let x = 0; x < n; x++) {
      if (!p[x]) continue;
      const w = p[x] / adj[x].length;
      for (const y of adj[x]) { if (ok[y]) hit += w; else q[y] += w; }
    }
    p = q;
  }
  // 惜しい形: d 手以内で、解の道の半分以上を歩けたのに解けない
  const L = Math.min(...atD.map((x) => steps[x]));
  let near = 0;
  for (let x = 0; x < n; x++) if (!ok[x] && dist[x] <= d && steps[x] * 2 >= L) near++;
  // 欲ばり: 毎手、歩ける長さが一番延びる手を選ぶ（同点は全部試す）。3d 手以内に解けるか
  let cur = new Set([0]), greedy = false;
  for (let t = 0; t < 3 * d && !greedy && cur.size; t++) {
    const nx = new Set();
    for (const x of cur) {
      const best = Math.max(...adj[x].map((y) => steps[y]));
      for (const y of adj[x]) if (steps[y] === best) { if (ok[y]) greedy = true; nx.add(y); }
    }
    cur = nx;
  }
  // 逆を向かせる印: 解けた形で、向きが始めと逆の印（ゴール以外）
  const sol = states[atD[0]];
  const rev = sol.marks.filter((k, x) => k.t !== 'goal' && k.d !== s0.marks[x].d).length;
  return { d, W, states: n, U: atD.length, guess: hit, near, greedy, rev };
}
const pct = (x) => (x * 100 < 10 ? (x * 100).toFixed(2) : (x * 100).toFixed(1)) + '%';

if (process.argv[2] === 'gen') {
  const dm = (process.argv[3] || '3x3x3').split('x').map(Number);
  useSize(dm[0], dm[1], dm[2]);
  const rand = process.argv[9] === 'rand', uniq = process.argv[10] === 'uniq';
  let sd = Number(process.argv[4] || 1) >>> 0;
  const rnd = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
  const ri = (n) => Math.floor(rnd() * n);
  const want = (process.argv[5] || '3,5,7,9,11').split(',').map(Number);
  const tries = Number(process.argv[6] || 3000);
  const minM = Number(process.argv[7] || 0), maxM = Number(process.argv[8] || 5);
  const found = {};
  const nPins = Number(process.env.PINS || 0);
  let nSprings = 0, nR = 0, nT = 0;
  const wantR = Number(process.env.RT || 0), minT = Number(process.env.MINT || 0);
  const wantSprings = Number(process.env.SPRINGS || 0), noWall = process.env.NOWALL === '1';
  const nStars = Number(process.env.STARS || 0), starWall = process.env.STARW === '1';
  for (let t = 0; t < tries && want.some((w) => !found[w]); t++) {
    const w = want[ri(want.length)];
    if (found[w]) continue;
    // 釘の列を先に決める（以降の手は釘の列を変えない）
    const pins = [];
    while (pins.length < nPins) { const c = [ri(A), ri(B)]; if (!pins.some((q) => q[0] === c[0] && q[1] === c[1])) pins.push(c); }
    CF.setPins(pins);
    // 始めの形（立方体、またはランダムな平面分割）から w 手ほど裏返した形を目標にする
    let s = { h: new Array(A * B).fill(C), marks: [] };
    if (rand) {
      const k = 8 + ri(60);
      for (let n = 0; n < k; n++) { const ms = CF.moves(s.h); if (!ms.length) break; s = CF.apply(s, ms[ri(ms.length)]); }
    }
    const H0 = s.h.slice();
    if (rand && H0.every((v) => v === H0[0])) continue;   // 平らな形は立方体と変わらない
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
    let i = ri(A), j = ri(B), d = ri(4);
    const marks = [{ t: 'start', f: [0, i, j, H[i * B + j]], d }];
    const seenC = new Set([i + ',' + j]);
    nSprings = 0; nR = 0; nT = 0;
    const cand = [];   // 星を置ける場所（歩いた道の途中のマスと壁）
    const len = 2 + ri(6);
    let ok = true;
    for (let n = 0; n < len && ok; n++) {
      const dirs = [0, 1, 2, 3].filter((e) => {
        const ni = i + CF.DI[e], nj = j + CF.DJ[e];
        return ni >= 0 && nj >= 0 && ni < A && nj < B && !seenC.has(ni + ',' + nj) && Math.abs(H[ni * B + nj] - H[i * B + j]) <= 1;
      });
      let e = d;
      // ばね: 向き e へ 2 マス先（盤の中・まだ通っていない）へとばす
      const jd = n > 0 && nSprings < wantSprings && rnd() < 0.5 ? [0, 1, 2, 3].filter((x) => {
        const ni = i + 2 * CF.DI[x], nj = j + 2 * CF.DJ[x];
        return ni >= 0 && nj >= 0 && ni < A && nj < B && !seenC.has(ni + ',' + nj) && (!process.env.JUMP2 || Math.abs(H[ni * B + nj] - H[i * B + j]) >= 2);
      }) : [];
      if (jd.length) {
        e = jd[ri(jd.length)];
        marks.push({ t: 'spring', f: [0, i, j, H[i * B + j]], d: e });
        nSprings++; d = e;
        i += 2 * CF.DI[d]; j += 2 * CF.DJ[d]; seenC.add(i + ',' + j);
        cand.push({ f: [0, i, j, H[i * B + j]] });
        continue;
      }
      if (n === 0) { if (!dirs.includes(d)) { ok = false; break; } }
      else {
        if (!dirs.length) { ok = false; break; }
        e = rnd() < 0.5 && dirs.includes(d) ? d : dirs[ri(dirs.length)];
        if (e !== d) {
          const q = (e - d) & 3;
          if (nR < wantR && q !== 2 && rnd() < 0.6) { marks.push({ t: 'rturn', f: [0, i, j, H[i * B + j]], d: q === 3 ? 1 : -1 }); nR++; }
          else { marks.push({ t: 'turn', f: [0, i, j, H[i * B + j]], d: e }); nT++; }
        }
        d = e;
      }
      const df = H[(i + CF.DI[d]) * B + j + CF.DJ[d]] - H[i * B + j];
      let wf = null;
      if (df) { const f = CF.wallFace(H, i, j, d, df); if (!f) { ok = false; break; } marks.push({ t: 'wall', f, d: df }); wf = f; }
      i += CF.DI[d]; j += CF.DJ[d]; seenC.add(i + ',' + j);
      cand.push(wf ? { wall: true, f: wf } : { f: [0, i, j, H[i * B + j]] });
    }
    if (nSprings < wantSprings || nR < wantR || nT < minT) continue;
    if (!ok || (!noWall && !marks.some((k) => k.t === 'wall')) || marks.filter((k) => k.t !== 'star').length > maxM + 1 || marks.length < minM + 1) continue;
    if (marks.some((k) => (k.t === 'turn' || k.t === 'spring' || k.t === 'rturn') && k.f[1] === i && k.f[2] === j)) continue;
    cand.pop();   // 最後はゴールのマス（その手前の壁は残す）
    if (cand.length < nStars) continue;
    const pickS = [];
    while (pickS.length < nStars) { const c = cand[ri(cand.length)]; if (!pickS.includes(c)) pickS.push(c); }
    if (starWall && nStars && !pickS.some((c) => c.wall)) continue;
    marks.push({ t: 'goal', f: [0, i, j, H[i * B + j]], d: 0 });
    for (const c of pickS) marks.push({ t: 'star', f: c.f, d: 0 });
    // 手をさかのぼって、始めの形のときの印の位置にする
    let back = { h: H, marks };
    for (let n = seq.length - 1; n >= 0; n--) back = CF.apply(back, CF.inverse(seq[n]));
    const st = rand ? { h0: H0, turns: [], walls: [] } : { turns: [], walls: [] };
    if (wantSprings) st.springs = [];
    if (wantR) st.rturns = [];
    if (nPins) st.pins = pins;
    let bad = false;
    for (const k of back.marks) {
      if (k.t === 'start') st.start = [k.f[1], k.f[2], k.d];
      else if (k.t === 'goal') st.goal = [k.f[1], k.f[2]];
      else if (k.t === 'turn') st.turns.push([k.f[1], k.f[2], k.d]);
      else if (k.t === 'rturn') st.rturns.push([k.f[1], k.f[2], k.d === 1 ? 'R' : 'L']);
      else if (k.t === 'spring') st.springs.push([k.f[1], k.f[2], k.d]);
      else if (k.t === 'star') { if (!rand && k.f[0] && k.f[1] !== (k.f[0] === 1 ? A : B)) bad = true; (st.stars = st.stars || []).push(k.f[0] ? [k.f[0] === 1 ? 'p' : 'c', k.f[2], k.f[3], ...(rand ? [k.f[1]] : [])] : [k.f[1], k.f[2]]); }
      else if (!rand && k.f[1] !== (k.f[0] === 1 ? A : B)) bad = true;
      else st.walls.push([k.f[0] === 1 ? 'p' : 'c', k.f[2], k.f[3], k.d === 1 ? 'up' : 'down', ...(rand ? [k.f[1]] : [])]);
    }
    if (bad || (!rand && back.marks.some((k) => k.f[0] === 0 && k.f[3] !== C))) continue;
    const m = solve(st, w);
    if (process.env.DBG) console.log(w, m, JSON.stringify(st));
    if (m !== w) continue;
    const cnt = (x) => x.turns.length + x.walls.length + (x.springs || []).length + (x.rturns || []).length;
    if (found[w] && cnt(found[w]) <= cnt(st)) continue;
    if (!allNeeded(st, m) || (!noWall && !wallsNeeded(st, m))) continue;
    if (uniq && analyze(st).U !== 1) continue;
    found[w] = st;
    console.log(w, JSON.stringify(st));
  }
} else {
  const withCount = process.argv[2] === 'count';
  let bad = 0;
  console.log('組 面  最短 best 状態 解ける形 当て率   惜しい 欲ばり 逆印 解d 印 全印必要 壁必須 釘 星');
  for (const [name, set] of Object.entries(CF.SETS)) {
    useSize(...CF.dims(set));
    set.stages.forEach((st, n) => {
      const d = solve(st);
      const ok = d > 0 && allNeeded(st, d), wn = wallsNeeded(st, d);
      if (d !== st.best) bad++;
      const nm = (st.turns || []).length + (st.walls || []).length + (st.springs || []).length + (st.rturns || []).length;
      const a = analyze(st);
      if (a.d !== d) bad++;
      let extra = '';
      if (withCount) { const c = count(st, d); extra = ` 解の手順 ${c.seqs} 通り・解ける盤面 ${c.boards} 個`; }
      console.log(`${name.padEnd(3)} ${String(n + 1).padStart(2)} ${String(d).padStart(4)} ${String(st.best).padStart(4)}${d === st.best ? '' : '!'} ${String(a.states).padStart(5)} ${String(a.W).padStart(6)} ${pct(a.guess).padStart(7)} ${String(a.near).padStart(6)} ${(a.greedy ? '解ける' : '解けない').padEnd(5)} ${String(a.rev).padStart(3)} ${String(a.U).padStart(4)} ${String(nm).padStart(2)} ${ok} ${wn} ${(st.pins || []).map((_, k) => pinKind(st, d, k)).join('') || '・'} ${(st.stars || []).map((_, k) => starKind(st, d, k)).join('') || '・'}${extra}`);
    });
  }
  if (bad) process.exitCode = 1;
}
