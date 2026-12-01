// 面の生成と最短手数の探索・難しさの指標。ブラウザ（実験の画面の Web Worker）と node（tools/solve.mjs）の両方から読む。
// 使い方: const G = create(CF)（CF は logic.js）。箱の大きさは先に CF.setSize で決めておく。
//   G.solve(st, maxD)   立方体（か h0）から maxD 手以内で解ける最短手数（なければ -1）
//   G.analyze(st)       全部の状態を数え上げて難しさの指標を出す
//   G.attempt(o, rnd, ri, w)   最短 w 手の面の候補を 1 つ作る（できなければ null）。o は生成の設定（solve.mjs の gen の環境変数と同じ意味）
//   G.sieve(st, m, o)   候補のふるい（印が全部要る・壁が要る・uniq）
(function (root) {
  function create(CF) {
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
// 消える印の番号（st.once）は、抜いた印の分だけ詰める
function dropAt(st, key, idx) {
  const out = { ...st, [key]: st[key].filter((_, x) => x !== idx) };
  if (st.once) out.once = Object.fromEntries(Object.entries(st.once).map(([q, l]) => [q, q === key ? l.filter((x) => x !== idx).map((x) => (x > idx ? x - 1 : x)) : l]));
  return out;
}
const without = (st, k) => { const [key, a] = parts(st)[k]; return dropAt(st, key, st[key].indexOf(a)); };
// 消える印 1 つを普通の印にした st
const onceList = (st) => Object.entries(st.once || {}).flatMap(([key, l]) => l.map((x) => [key, x]));
const unOnce = (st, key, idx) => ({ ...st, once: { ...st.once, [key]: st.once[key].filter((x) => x !== idx) } });
// 消える印を 1 つずつ普通の印にすると、どれも最短 m 手では同じに解けなくなる（本当に消える印を使わないと解けない）
const oncesNeeded = (st, m) => onceList(st).every(([key, idx]) => solve(unOnce(st, key, idx), m) !== m);
// 消える印をすべて普通の印にすると、最短 m 手では同じに解けなくなる
const oncesAllNeeded = (st, m) => solve({ ...st, once: undefined }, m) !== m;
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

  // 最短 w 手の面の候補を作る。o: { rand, nPins, wantSprings, wantR, minT, noWall, nStars, starWall, minM, maxM, jump2, dbg, lenSpan, exactT, exactW }
  // rnd() は 0〜1 の乱数、ri(n) は 0〜n-1 の整数。釘の列・始めの形・手・印を作り、最短がちょうど w のものだけを返す
  function attempt(o, rnd, ri, w) {
    const { A, B, C } = CF;
    const { rand, nPins, wantSprings, wantR, minT, noWall, nStars, starWall, minM, maxM } = o;
    let nSprings = 0, nR = 0, nT = 0;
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
    if (rand && H0.every((v) => v === H0[0])) return null;   // 平らな形は立方体と変わらない
    const seq = [];
    for (let n = 0; n < w; n++) {
      const ms = CF.moves(s.h).filter((m) => !seq.length || !(m.i === seq[seq.length - 1].i && m.j === seq[seq.length - 1].j));
      if (!ms.length) break;
      const m = ms[ri(ms.length)];
      seq.push(m); s = CF.apply(s, m);
    }
    if (seq.length < w) return null;
    // 目標の形の上を歩いて、曲がる・登る・降りるところに印を置く
    const H = s.h;
    let i = ri(A), j = ri(B), d = ri(4);
    const marks = [{ t: 'start', f: [0, i, j, H[i * B + j]], d }];
    const seenC = new Set([i + ',' + j]);
    // 通り直し（o.revisit）: 同じマスを通ってよいのは、そのマスの印が消える印（1 回目で消える）か印がないとき。同じ向きでは通らない
    const visit = new Map([[i + ',' + j, 1]]), dirsAt = new Map([[i + ',' + j, [d]]]);
    let revisits = 0;
    const cellMarks = (a, b) => marks.filter((k) => (k.t === 'turn' || k.t === 'spring' || k.t === 'rturn') && k.f[1] === a && k.f[2] === b);
    nSprings = 0; nR = 0; nT = 0;
    const cand = [];   // 星を置ける場所（歩いた道の途中のマスと壁）
    const len = 2 + ri(o.lenSpan || 6);
    let ok = true;
    for (let n = 0; n < len && ok; n++) {
      const again = visit.get(i + ',' + j) > 1;   // 通り直しのマスでは印を足せず、まっすぐ進む
      const dirs = [0, 1, 2, 3].filter((e) => {
        const ni = i + CF.DI[e], nj = j + CF.DJ[e];
        if (!(ni >= 0 && nj >= 0 && ni < A && nj < B && Math.abs(H[ni * B + nj] - H[i * B + j]) <= 1)) return false;
        if (again && e !== d) return false;
        if (!seenC.has(ni + ',' + nj)) return true;
        if (!o.revisit || (dirsAt.get(ni + ',' + nj) || []).includes(e)) return false;
        const df = H[ni * B + nj] - H[i * B + j];
        if (!df) return true;
        const f = CF.wallFace(H, i, j, e, df);
        return !!f && !marks.some((k) => k.t === 'wall' && CF.same(k.f, f));
      });
      let e = d;
      // ばね: 向き e へ 2 マス先（盤の中・まだ通っていない）へとばす
      const jd = n > 0 && !again && nSprings < wantSprings && rnd() < 0.5 ? [0, 1, 2, 3].filter((x) => {
        const ni = i + 2 * CF.DI[x], nj = j + 2 * CF.DJ[x];
        return ni >= 0 && nj >= 0 && ni < A && nj < B && !seenC.has(ni + ',' + nj) && (!o.jump2 || Math.abs(H[ni * B + nj] - H[i * B + j]) >= 2);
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
        const old = dirs.filter((x) => seenC.has((i + CF.DI[x]) + ',' + (j + CF.DJ[x])));
        if (o.revisit && old.length && rnd() < 0.6) e = old[ri(old.length)];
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
      i += CF.DI[d]; j += CF.DJ[d];
      const ck = i + ',' + j;
      if (seenC.has(ck)) { revisits++; cellMarks(i, j).forEach((k) => { k.once = true; }); }
      seenC.add(ck); visit.set(ck, (visit.get(ck) || 0) + 1); (dirsAt.get(ck) || dirsAt.set(ck, []).get(ck)).push(d);
      cand.push(wf ? { wall: true, f: wf } : { f: [0, i, j, H[i * B + j]] });
    }
    if (nSprings < wantSprings || nR < wantR || nT < minT) return null;
    if (o.exactT !== undefined && nT !== o.exactT) return null;   // 実験の画面用。solve.mjs の gen では使わない
    if (o.exactW !== undefined && marks.filter((k) => k.t === 'wall').length !== o.exactW) return null;
    if (!ok || (!noWall && !marks.some((k) => k.t === 'wall')) || marks.filter((k) => k.t !== 'star').length > maxM + 1 || marks.length < minM + 1) return null;
    if (marks.some((k) => (k.t === 'turn' || k.t === 'spring' || k.t === 'rturn') && k.f[1] === i && k.f[2] === j)) return null;
    if (visit.get(i + ',' + j) > 1) return null;   // ゴールは通り直しのマスにしない
    if (o.revisit && !revisits) return null;
    // 消える印の数: 通り直しで決まったものに足して、ちょうど nOnce 個（足りなければ印からランダムに）
    const onceable = marks.filter((k) => k.t !== 'start' && k.t !== 'goal' && k.t !== 'star');
    let nO = onceable.filter((k) => k.once).length;
    if (o.exactO !== undefined && nO > o.exactO) return null;
    if (nO < (o.nOnce || 0)) for (const k of onceable.filter((x) => !x.once).sort(() => rnd() - 0.5)) { if (nO >= o.nOnce) break; k.once = true; nO++; }
    cand.pop();   // 最後はゴールのマス（その手前の壁は残す）
    if (cand.length < nStars) return null;
    const pickS = [];
    while (pickS.length < nStars) { const c = cand[ri(cand.length)]; if (!pickS.includes(c)) pickS.push(c); }
    if (starWall && nStars && !pickS.some((c) => c.wall)) return null;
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
    const once = {};
    const oi = (key, k) => { if (k.once) (once[key] = once[key] || []).push(st[key].length - 1); };
    for (const k of back.marks) {
      if (k.t === 'start') st.start = [k.f[1], k.f[2], k.d];
      else if (k.t === 'goal') st.goal = [k.f[1], k.f[2]];
      else if (k.t === 'turn') { st.turns.push([k.f[1], k.f[2], k.d]); oi('turns', k); }
      else if (k.t === 'rturn') { st.rturns.push([k.f[1], k.f[2], k.d === 1 ? 'R' : 'L']); oi('rturns', k); }
      else if (k.t === 'spring') { st.springs.push([k.f[1], k.f[2], k.d]); oi('springs', k); }
      else if (k.t === 'star') { if (!rand && k.f[0] && k.f[1] !== (k.f[0] === 1 ? A : B)) bad = true; (st.stars = st.stars || []).push(k.f[0] ? [k.f[0] === 1 ? 'p' : 'c', k.f[2], k.f[3], ...(rand ? [k.f[1]] : [])] : [k.f[1], k.f[2]]); }
      else if (!rand && k.f[1] !== (k.f[0] === 1 ? A : B)) bad = true;
      else { st.walls.push([k.f[0] === 1 ? 'p' : 'c', k.f[2], k.f[3], k.d === 1 ? 'up' : 'down', ...(rand ? [k.f[1]] : [])]); oi('walls', k); }
    }
    if (Object.keys(once).length) st.once = once;
    if (bad || (!rand && back.marks.some((k) => k.f[0] === 0 && k.f[3] !== C))) return null;
    const m = solve(st, w);
    if (o.dbg) console.log(w, m, JSON.stringify(st));
    if (m !== w) return null;
    return st;
  }

  // 候補のふるい。m は最短手数
  function sieve(st, m, o) {
    if (!allNeeded(st, m) || (!o.noWall && !wallsNeeded(st, m))) return false;
    if (o.revisit && onceList(st).length && !(o.onceEach ? oncesNeeded(st, m) : oncesAllNeeded(st, m))) return false;
    if (o.uniq && analyze(st).U !== 1) return false;
    return true;
  }
  // 実験の画面用。cfg の条件に合う面を limitMs ミリ秒まで探す。見つからなければ { none: true, tries }
  // cfg: { box: [a,b,c], start: 'cube'|'rand', turns, walls, pins, stars, springs, rturns, lo, hi }（数は全部ちょうどその数、lo〜hi は最短手数の範囲）
  function lab(cfg, seed, limitMs) {
    CF.setSize(...cfg.box);
    const { A, B, C } = CF;
    let sd = seed >>> 0;
    const rnd = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
    const ri = (n) => Math.floor(rnd() * n);
    const o = {
      rand: cfg.start === 'rand', nPins: cfg.pins, wantSprings: cfg.springs, wantR: cfg.rturns, minT: 0, noWall: cfg.walls === 0,
      nStars: cfg.stars, starWall: false, minM: 0, maxM: 99, uniq: false, exactT: cfg.turns, exactW: cfg.walls,
      nOnce: cfg.onces || 0, exactO: cfg.onces || 0, revisit: !!cfg.revisit,
      lenSpan: Math.max(6, cfg.turns + cfg.walls + cfg.springs + cfg.rturns + (cfg.onces || 0) + 3),
    };
    const t0 = Date.now();
    let tries = 0;
    while (Date.now() - t0 < limitMs) {
      tries++;
      const w = cfg.lo + ri(cfg.hi - cfg.lo + 1);
      const st = attempt(o, rnd, ri, w);
      if (!st || !sieve(st, w, o)) continue;
      if (!st.h0) st.h0 = new Array(A * B).fill(C);
      const ms1 = Date.now() - t0;
      return { st, best: w, tries, ms: ms1, metrics: analyze(st) };
    }
    return { none: true, tries };
  }

  const cnt = (x) => x.turns.length + x.walls.length + (x.springs || []).length + (x.rturns || []).length;

  return { oncesNeeded, oncesAllNeeded, solve, solveState, solSet, pinKind, starKind, allNeeded, wallsNeeded, parts, analyze, attempt, sieve, lab, cnt };
  }
  if (typeof module !== 'undefined') module.exports = create;
  else root.CFGen = create;
})(typeof self !== 'undefined' ? self : this);
