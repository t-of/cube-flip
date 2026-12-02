// 面の生成と最短手数の探索・難しさの指標。ブラウザ（実験の画面の Web Worker）と node（tools/solve.mjs）の両方から読む。
// 使い方: const G = create(CF)（CF は logic.js）。箱の大きさは先に CF.setSize で決めておく。
//   G.solve(st, maxD)   立方体（か h0）から maxD 手以内で解ける最短手数（なければ -1）
//   G.analyze(st)       全部の状態を数え上げて難しさの指標を出す
//   G.attempt(o, rnd, ri, w)   最短 w 手の面の候補を 1 つ作る（できなければ null）。o は生成の設定（solve.mjs の gen の環境変数と同じ意味）
//   G.sieve(st, m, o)   候補のふるい（印が全部要る・壁が要る・uniq）
// ボール 2 個の面は o.balls = 2（色つきゴールは o.colored）。実験の画面では cfg.balls = 2、cfg.goals = 'color'
(function (root) {
  function create(CF) {
// 立方体から maxD 手以内で、歩いてゴールできる最短手数（なければ -1）
// 印の位置は高さ h だけで決まるので、同じ形かどうかは h だけで見る。新しい形のときだけ apply で印を動かす
// （隣を全部 apply して key を作っていた昔の版と同じ結果で、数倍速い）
let deadline = 0, tickN = 0;
const TIMEOUT = { timeout: true };
const tick = () => { if (deadline && (++tickN & 255) === 0 && Date.now() > deadline) throw TIMEOUT; };
const hAfter = (h, m) => { const g = h.slice(); g[m.i * CF.B + m.j] += m.kind === 'place' ? 1 : -1; return g.join(''); };
function solveState(s0, maxD) {
  const seen = new Set([s0.h.join('')]);
  let front = [s0];
  for (let d = 0; front.length && d <= maxD; d++) {
    const next = [];
    for (const s of front) {
      tick();
      if (CF.walk(s).ok) return d;
      if (d === maxD) continue;
      for (const m of CF.moves(s.h)) {
        const k = hAfter(s.h, m);
        if (!seen.has(k)) { seen.add(k); next.push(CF.apply(s, m)); }
      }
    }
    front = next;
  }
  return -1;
}
const solve = (st, maxD = 16) => solveState(CF.init(st), maxD);
// solveState と同じ探索で、最短の手の列を返す（なければ null）。答えのボタンが使う
function solveMoves(s0, maxD) {
  const seen = new Set([s0.h.join('')]);
  let front = [{ s: s0, par: null, m: null }];
  for (let d = 0; front.length && d <= maxD; d++) {
    const next = [];
    for (const n of front) {
      tick();
      if (CF.walk(n.s).ok) { const out = []; for (let x = n; x.par; x = x.par) out.push(x.m); return out.reverse(); }
      if (d === maxD) continue;
      for (const m of CF.moves(n.s.h)) {
        const k = hAfter(n.s.h, m);
        if (!seen.has(k)) { seen.add(k); next.push({ s: CF.apply(n.s, m), par: n, m }); }
      }
    }
    front = next;
  }
  return null;
}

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
  const s0 = CF.init(st), out = new Set(), seen = new Set([s0.h.join('')]);
  let front = [s0];
  for (let d = 0; front.length && d <= maxD; d++) {
    const next = [];
    for (const s of front) {
      tick();
      if (CF.walk(s).ok) out.add(s.h.join(''));
      if (d === maxD) continue;
      for (const m of CF.moves(s.h)) { const k = hAfter(s.h, m); if (!seen.has(k)) { seen.add(k); next.push(CF.apply(s, m)); } }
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
// どの印（曲がる矢印・壁・ばね・右左。消える印も）を 1 つ抜いても maxD 手以内で解けない（maxD = Infinity なら、どの手数でも解けない）。
// onceToo なら、消える印を 1 つずつ普通の印にしても解けない。星と釘は抜くと解きやすくなるだけなので、ここでは数えない
const neededAny = (st, maxD, onceToo) => parts(st).every((_, k) => solve(without(st, k), maxD) === -1)
  && (!onceToo || onceList(st).every(([key, idx]) => solve(unOnce(st, key, idx), maxD) === -1));
const wallsNeeded = (st, best) => (st.walls || []).length > 0 && needed({ ...st, walls: [] }, best);



// 全部の状態を数え上げて、難しさの指標を出す（spec §3）
function analyze(st) {
  const s0 = CF.init(st);
  const id = new Map([[s0.h.join(''), 0]]), states = [s0], dist = [0], adj = [];
  for (let x = 0; x < states.length; x++) {
    adj[x] = [];
    tick();
    for (const m of CF.moves(states[x].h)) {
      const k = hAfter(states[x].h, m);
      if (!id.has(k)) { id.set(k, states.length); states.push(CF.apply(states[x], m)); dist.push(dist[x] + 1); }
      adj[x].push(id.get(k));
    }
  }
  const n = states.length;
  const wk = states.map((s) => CF.walk(s));
  const ok = wk.map((w) => w.ok), steps = wk.map((w) => (w.steps != null ? w.steps : w.path.length - 1));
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
  // 道: 最短で解ける形（1 つ目）で歩いた道のマス（ボール 2 個なら 1 個ずつ）と歩数
  const wsol = wk[atD[0]];
  const road = (wsol.paths || [wsol.path]).map((p) => p.map((c) => [c.i, c.j]));
  return { d, W, states: n, U: atD.length, guess: hit, near, greedy, rev, steps: steps[atD[0]], road };
}

  // おとりの印を足す（attempt から。marks は目標の形 H の上の印）。道（seenC）の外のマスに曲がる矢印・ばね・右左、道の外の壁に壁の矢印を置く。
  // o.decoys が 'full' なら道の外の全マスに置き（道の中の印のないマスにも、通る向きのままの矢印を置く）、数なら その個数
  function addDecoys(o, rnd, ri, H, marks, seenC, dirsAt, visit, goal) {
    const { A, B } = CF;
    const kinds = o.decoyKinds || ['turn', 'wall', 'spring', 'rturn'];
    const tops = kinds.filter((k) => k !== 'wall');
    const full = o.decoys === 'full';
    const ky = (a, b) => a + ',' + b;
    const onceP = o.decoyOnce || 0;
    const mkTop = (a, b, d0) => {
      const t = tops[ri(tops.length)];
      const k = { t, f: [0, a, b, H[a * B + b]], decoy: true, d: t === 'rturn' ? (rnd() < 0.5 ? 1 : -1) : d0 != null ? d0 : ri(4) };
      if (onceP && rnd() < onceP) k.once = true;
      marks.push(k);
    };
    if (tops.length) {
      const marked = new Set(marks.filter((k) => k.t === 'turn' || k.t === 'spring' || k.t === 'rturn').map((k) => ky(k.f[1], k.f[2])));
      const cells = [];
      for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) if (!seenC.has(ky(a, b))) cells.push([a, b]);
      let pick = cells;
      if (!full) { pick = []; const pool = cells.slice(); const n = Math.min(o.decoys, pool.length); while (pick.length < n) pick.push(pool.splice(ri(pool.length), 1)[0]); }
      for (const [a, b] of pick) mkTop(a, b);
      if (full && !o.revisit) {
        // 道の中で印のないマス（始めとゴールは除く）には、通る向きのまま進む矢印
        for (const k of seenC) {
          const [a, b] = k.split(',').map(Number);
          if (marked.has(k) || k === ky(marks[0].f[1], marks[0].f[2]) || k === ky(goal[0], goal[1]) || visit.get(k) !== 1) continue;
          const dd = dirsAt.get(k);
          if (dd && dd.length === 1) marks.push({ t: 'turn', f: [0, a, b, H[a * B + b]], d: dd[0], decoy: true });
        }
      }
    }
    if (kinds.includes('wall')) {
      const have = new Set(marks.filter((k) => k.t === 'wall').map((k) => k.f.join()));
      const faces = [], seenF = new Set();
      for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) for (let e = 0; e < 4; e++) {
        const na = a + CF.DI[e], nb = b + CF.DJ[e];
        if (na < 0 || nb < 0 || na >= A || nb >= B) continue;
        const df = H[na * B + nb] - H[a * B + b];
        if (Math.abs(df) !== 1) continue;
        const f = CF.wallFace(H, a, b, e, df);
        if (!f || have.has(f.join()) || seenF.has(f.join()) || (!o.rand && f[1] !== (f[0] === 1 ? A : B))) continue;
        seenF.add(f.join()); faces.push(f);
      }
      const nW = o.decoyWalls != null ? o.decoyWalls : (full ? ri(4) : tops.length ? ri(1 + Math.floor(o.decoys / 3)) : o.decoys);
      for (let n = 0; n < nW && faces.length; n++) {
        const k = { t: 'wall', f: faces.splice(ri(faces.length), 1)[0], d: rnd() < 0.5 ? 1 : -1, decoy: true };
        if (onceP && rnd() < onceP) k.once = true;
        marks.push(k);
      }
    }
  }

  // 形 h で見えているひし形の全部（黄 A*B・ピンク B*C・水色 A*C 枚。裏返しはこの集まりを入れ替えるだけなので、枚数はいつも同じ）
  function faces(h) {
    const { A, B, C } = CF, out = [];
    const hh = (a, b) => (a < 0 || b < 0 ? C : a >= A || b >= B ? 0 : h[a * B + b]);
    for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) out.push([0, a, b, h[a * B + b]]);
    for (let p = 0; p <= A; p++) for (let b = 0; b < B; b++) for (let k = hh(p, b) + 1; k <= hh(p - 1, b); k++) out.push([1, p, b, k]);
    for (let q = 0; q <= B; q++) for (let a = 0; a < A; a++) for (let k = hh(a, q) + 1; k <= hh(a, q - 1); k++) out.push([2, q, a, k]);
    return out;
  }
  // 全部の面に印を置く（o.decoys === 'all'。marks はスタート・ゴール・道の印・星まで置いたもの）。見えているひし形の残り全部に 1 つずつ:
  //   道の外の黄: 曲がる矢印・ばね・右左（おとり）。道の上の印のない黄: 1 回だけ通るマスは通る向きのままの矢印（おとり）、それ以外（通り直し・ばねの着地）は星
  //   ピンク・水色: 壁の矢印（おとり。登る・降りるはでたらめ）
  // 消える印は o.decoyOnce の割合。1 つの面に印 2 つになったら false
  function fillAll(o, rnd, ri, H, marks, seenC, dirsAt, visit) {
    const { B } = CF;
    const tops = (o.decoyKinds || ['turn', 'spring', 'rturn']).filter((k) => k !== 'wall');
    const onceP = o.decoyOnce || 0;
    const fs = new Set(marks.map((k) => k.f.join()));
    if (fs.size !== marks.length) return false;
    for (const f of faces(H)) {
      if (fs.has(f.join())) continue;
      let k;
      if (f[0] === 0) {
        const key = f[1] + ',' + f[2], dd = dirsAt.get(key);
        if (!seenC.has(key)) { const t = tops[ri(tops.length)]; k = { t, f, decoy: true, d: t === 'rturn' ? (rnd() < 0.5 ? 1 : -1) : ri(4) }; }
        else if (visit.get(key) === 1 && dd && dd.length === 1 && !(o.pathStar && rnd() < o.pathStar)) k = { t: 'turn', f, d: dd[0], decoy: true, onPath: true };
        else k = { t: 'star', f, d: 0 };
      } else k = { t: 'wall', f, d: rnd() < 0.5 ? 1 : -1, decoy: true };
      if (k.decoy && onceP && rnd() < onceP) k.once = true;
      marks.push(k);
    }
    return marks.length === faces(H).length;
  }

  // 始めの形 H0 から、毎手 H0 との差（違う立方体の数）が 1 ずつ増える手を w 回選ぶ。できなければ null。seq に手を入れる
  function monoWalk(s, H0, w, ri, seq) {
    const B = CF.B;
    for (let n = 0; n < w; n++) {
      const ms = CF.moves(s.h).filter((m) => { const v = s.h[m.i * B + m.j], v0 = H0[m.i * B + m.j]; return m.kind === 'remove' ? v <= v0 : v >= v0; });
      if (!ms.length) return null;
      const m = ms[ri(ms.length)];
      seq.push(m); s = CF.apply(s, m);
    }
    return s;
  }

  // 最短 w 手の面の候補を作る。o: { rand, nPins, wantSprings, wantR, minT, noWall, nStars, starWall, minM, maxM, jump2, dbg, lenSpan, exactT, exactW }
  // rnd() は 0〜1 の乱数、ri(n) は 0〜n-1 の整数。釘の列・始めの形・手・印を作り、最短がちょうど w のものだけを返す
  function attempt(o, rnd, ri, w) {
    if (o.balls === 2) return attempt2(o, rnd, ri, w);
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
    if (o.mono) { s = monoWalk(s, H0, w, ri, seq); if (!s) return null; }   // 長い手数: 毎手、始めの形との差が 1 ずつ増える手だけ選ぶ（最短＝w が保てる）
    else {
    for (let n = 0; n < w; n++) {
      const ms = CF.moves(s.h).filter((m) => !seq.length || !(m.i === seq[seq.length - 1].i && m.j === seq[seq.length - 1].j));
      if (!ms.length) break;
      const m = ms[ri(ms.length)];
      seq.push(m); s = CF.apply(s, m);
    }
    if (seq.length < w) return null;
    }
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
    // 全部の面に印（o.decoys === 'all'）: 星は 1 つの面に印 1 つになるよう、道の上の印のない黄の面にだけ置く
    if (o.decoys === 'all') { const fs = new Set(marks.map((k) => k.f.join())); for (let x = cand.length - 1; x >= 0; x--) if (cand[x].wall || fs.has(cand[x].f.join()) || (cand[x].f[1] === i && cand[x].f[2] === j)) cand.splice(x, 1); }
    if (cand.length < nStars) return null;
    const pickS = [];
    while (pickS.length < nStars) { const c = cand[ri(cand.length)]; if (!pickS.includes(c)) pickS.push(c); }
    if (starWall && nStars && !pickS.some((c) => c.wall)) return null;
    // おとり（o.decoys = 個数か 'full'。'all' は下の fillAll）: 解く道の外のマスと壁に、使わない印を置く。置いたあとも最短が w のままかは、最後の solve が確かめる
    if (o.decoys && o.decoys !== 'all') addDecoys(o, rnd, ri, H, marks, seenC, dirsAt, visit, [i, j]);
    marks.push({ t: 'goal', f: [0, i, j, H[i * B + j]], d: 0 });
    for (const c of pickS) marks.push({ t: 'star', f: c.f, d: 0 });
    if (o.decoys === 'all' && !fillAll(o, rnd, ri, H, marks, seenC, dirsAt, visit)) return null;
    // 手をさかのぼって、始めの形のときの印の位置にする
    let back = { h: H, marks };
    for (let n = seq.length - 1; n >= 0; n--) back = CF.apply(back, CF.inverse(seq[n]));
    const dk = o.decoys ? (o.decoyKinds || ['turn', 'wall', 'spring', 'rturn']) : [];
    const st = rand ? { h0: H0, turns: [], walls: [] } : { turns: [], walls: [] };
    if (wantSprings || dk.includes('spring')) st.springs = [];
    if (wantR || dk.includes('rturn')) st.rturns = [];
    if (nPins) st.pins = pins;
    let bad = false;
    const once = {}, dec = {};
    const oi = (key, k) => { if (k.once) (once[key] = once[key] || []).push(st[key].length - 1); if (k.decoy) (dec[key] = dec[key] || []).push(st[key].length - 1); };
    // 始めの形に戻したとき、立方体の外の面や、高さが合わない面に来るおとりは捨てる
    back.marks = back.marks.filter((k) => !k.decoy || rand || (k.f[0] ? k.f[1] === (k.f[0] === 1 ? A : B) : k.f[3] === C));
    // 全部の面に印: 近道ができたら、その近道で使ったおとりを変えて探し直す（o.repairs 回まで）。最短が w になったら、最後の solve は省く
    let checked = false;
    if (o.decoys === 'all') { if (!repairAll(o, rnd, ri, back, w)) return null; checked = true; }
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
    if (Object.keys(dec).length) st._dec = dec;
    const m = checked ? w : solve(st, w);
    if (o.dbg) console.log(w, m, JSON.stringify(st));
    if (m !== w) return null;
    return st;
  }

  // 全部の面に印の面（back は始めの形の状態）で、w 手より短い解があれば、その解の歩く道で使ったおとりを変える。
  // 道の外の黄は種類と向きを選び直し、壁は向きを逆に、道の上の「通る向きのまま」の矢印は星にする。使ったおとりがなければあきらめる
  function repairAll(o, rnd, ri, back, w) {
    const tops = (o.decoyKinds || ['turn', 'spring', 'rturn']).filter((k) => k !== 'wall');
    for (let n = 0; n <= (o.repairs != null ? o.repairs : 30); n++) {
      const mv = solveMoves(back, w);
      if (!mv) return false;
      if (mv.length === w) return true;
      let s = back;
      for (const m of mv) s = CF.apply(s, m);
      const { h, marks } = s, B = CF.B, used = new Set();
      for (const p of CF.walk(s).paths) {
        for (let x = 0; x < p.length; x++) {
          const c = p[x];
          marks.forEach((k, y) => { if ((k.t === 'turn' || k.t === 'spring' || k.t === 'rturn') && k.f[1] === c.i && k.f[2] === c.j) used.add(y); });
          if (!x || c.jump) continue;
          const q = p[x - 1], df = h[c.i * B + c.j] - h[q.i * B + q.j];
          const f = Math.abs(df) === 1 && CF.wallFace(h, q.i, q.j, q.d, df);
          if (f) marks.forEach((k, y) => { if (k.t === 'wall' && CF.same(k.f, f)) used.add(y); });
        }
      }
      const dec = [...used].filter((y) => back.marks[y].decoy);
      if (!dec.length) return false;
      back.marks = back.marks.slice();
      for (const y of dec) {
        const k = back.marks[y];
        if (k.t === 'wall') back.marks[y] = { ...k, d: -k.d };
        else if (k.onPath) back.marks[y] = { t: 'star', f: k.f, d: 0 };
        else { const t = tops[ri(tops.length)]; back.marks[y] = { ...k, t, d: t === 'rturn' ? (rnd() < 0.5 ? 1 : -1) : ri(4) }; }
      }
    }
    return false;
  }

  // ---- ボール 2 個の面（o.balls === 2）。o.colored なら色つきゴール 2 つ、そうでなければ共通のゴール 1 つ ----
  // 釘・始めの形・目標の形を作る（attempt と同じ順で乱数を使う）。{ H0, H, seq, pins } か null
  function form(o, rnd, ri, w) {
    const { A, B, C } = CF;
    const pins = [];
    while (pins.length < o.nPins) { const c = [ri(A), ri(B)]; if (!pins.some((q) => q[0] === c[0] && q[1] === c[1])) pins.push(c); }
    CF.setPins(pins);
    let s = { h: new Array(A * B).fill(C), marks: [] };
    if (o.rand) {
      const k = 8 + ri(60);
      for (let n = 0; n < k; n++) { const ms = CF.moves(s.h); if (!ms.length) break; s = CF.apply(s, ms[ri(ms.length)]); }
    }
    const H0 = s.h.slice();
    if (o.rand && H0.every((v) => v === H0[0])) return null;
    const seq = [];
    for (let n = 0; n < w; n++) {
      const ms = CF.moves(s.h).filter((m) => !seq.length || !(m.i === seq[seq.length - 1].i && m.j === seq[seq.length - 1].j));
      if (!ms.length) break;
      const m = ms[ri(ms.length)];
      seq.push(m); s = CF.apply(s, m);
    }
    if (seq.length < w) return null;
    return { H0, H: s.h, seq, pins };
  }

  // 目標の形 H の上に、ボール 1 個ぶんの道を敷いて印を足す（revisit・消える印はなし）。
  // P: { b: ボールの番号, len: 歩数, taken: 先の道のマス（ここには印を足さず、まっすぐ通る）, marked: 先の道の印があるマス（キー → 印）, goalKey: 先のゴールのマス, merge: 先の道に合流して終わる }
  // cn: 印の数（ボール 2 個で共有）。返り値は { i, j, cand, cells, merged } か null
  function lay(o, rnd, ri, H, marks, cn, P) {
    const { A, B } = CF;
    const ky = (a, b) => a + ',' + b;
    let i = ri(A), j = ri(B), d = ri(4);
    if (P.taken.has(ky(i, j))) return null;
    marks.push({ t: 'start', f: [0, i, j, H[i * B + j]], d, ...(P.b ? { b: P.b } : {}) });
    const cells = new Set([ky(i, j)]), cand = [];
    // 着けるマスか（合流できるのは先のゴールか、向きの決まった印（曲がる・ばね）のあるマスだけ）
    const landOk = (a, b) => {
      const k = ky(a, b);
      if (cells.has(k)) return false;
      if (k === P.goalKey) return P.merge;
      const m = P.marked.get(k);
      return !m || (P.merge && m.t !== 'rturn');
    };
    const mergeCell = (a, b) => ky(a, b) === P.goalKey || P.marked.has(ky(a, b));
    for (let n = 0; n < P.len; n++) {
      const locked = P.taken.has(ky(i, j));
      const dirs = [0, 1, 2, 3].filter((e) => {
        const ni = i + CF.DI[e], nj = j + CF.DJ[e];
        return ni >= 0 && nj >= 0 && ni < A && nj < B && Math.abs(H[ni * B + nj] - H[i * B + j]) <= 1 && (!locked || e === d) && landOk(ni, nj);
      });
      let e = d, merged = false;
      const jd = n > 0 && !locked && cn.sp < o.wantSprings && rnd() < 0.5 ? [0, 1, 2, 3].filter((x) => {
        const ni = i + 2 * CF.DI[x], nj = j + 2 * CF.DJ[x];
        return ni >= 0 && nj >= 0 && ni < A && nj < B && landOk(ni, nj) && (!o.jump2 || Math.abs(H[ni * B + nj] - H[i * B + j]) >= 2);
      }) : [];
      if (jd.length) {
        e = jd[ri(jd.length)];
        marks.push({ t: 'spring', f: [0, i, j, H[i * B + j]], d: e });
        cn.sp++; d = e;
        i += 2 * CF.DI[d]; j += 2 * CF.DJ[d]; cells.add(ky(i, j));
        if (P.merge && mergeCell(i, j)) return { i, j, cand, cells, merged: true };
        cand.push({ f: [0, i, j, H[i * B + j]] });
        continue;
      }
      if (n === 0) { if (!dirs.includes(d)) return null; }
      else {
        if (!dirs.length) return null;
        e = rnd() < 0.5 && dirs.includes(d) ? d : dirs[ri(dirs.length)];
        if (P.merge) { const mg = dirs.filter((x) => mergeCell(i + CF.DI[x], j + CF.DJ[x])); if (mg.length && rnd() < 0.6) e = mg[ri(mg.length)]; }
        if (e !== d) {
          const q = (e - d) & 3;
          if (cn.r < o.wantR && q !== 2 && rnd() < 0.6) { marks.push({ t: 'rturn', f: [0, i, j, H[i * B + j]], d: q === 3 ? 1 : -1 }); cn.r++; }
          else { marks.push({ t: 'turn', f: [0, i, j, H[i * B + j]], d: e }); cn.t++; }
        }
        d = e;
      }
      const df = H[(i + CF.DI[d]) * B + j + CF.DJ[d]] - H[i * B + j];
      let wf = null;
      if (df) {
        const f = CF.wallFace(H, i, j, d, df);
        if (!f) return null;
        const old = marks.find((k) => k.t === 'wall' && CF.same(k.f, f));
        if (old && old.d !== df) return null;
        if (!old) marks.push({ t: 'wall', f, d: df });
        wf = f;
      }
      i += CF.DI[d]; j += CF.DJ[d]; cells.add(ky(i, j));
      if (P.merge && mergeCell(i, j)) return { i, j, cand, cells, merged: true };
      cand.push(wf ? { wall: true, f: wf } : { f: [0, i, j, H[i * B + j]] });
    }
    return { i, j, cand, cells, merged: false };
  }

  function attempt2(o, rnd, ri, w) {
    const { A, B, C } = CF;
    const fm = form(o, rnd, ri, w);
    if (!fm) return null;
    const { H0, H, seq, pins } = fm;
    const rand = o.rand;
    const marks = [], cn = { sp: 0, r: 0, t: 0 };
    const span = o.lenSpan || 6;
    const ky = (a, b) => a + ',' + b;
    const r1 = lay(o, rnd, ri, H, marks, cn, { b: 0, len: 2 + ri(span), taken: new Set(), marked: new Map(), goalKey: null, merge: false });
    if (!r1) return null;
    const markedAt = (a, b) => marks.some((k) => (k.t === 'turn' || k.t === 'spring' || k.t === 'rturn') && k.f[1] === a && k.f[2] === b);
    if (markedAt(r1.i, r1.j)) return null;
    const marked = new Map();
    marks.forEach((k) => { if (k.t === 'turn' || k.t === 'spring' || k.t === 'rturn') marked.set(ky(k.f[1], k.f[2]), k); });
    const g1 = ky(r1.i, r1.j);
    const r2 = lay(o, rnd, ri, H, marks, cn, { b: 1, len: 2 + ri(span), taken: r1.cells, marked, goalKey: g1, merge: !o.colored });
    if (!r2 || (!o.colored && !r2.merged)) return null;
    if (o.colored && (markedAt(r2.i, r2.j) || ky(r2.i, r2.j) === g1)) return null;
    if (cn.sp < o.wantSprings || cn.r < o.wantR || cn.t < o.minT) return null;
    if (o.exactT !== undefined && cn.t !== o.exactT) return null;
    const nw = marks.filter((k) => k.t === 'wall').length;
    if (o.exactW !== undefined && nw !== o.exactW) return null;
    const nm = marks.filter((k) => k.t !== 'start').length;
    if ((!o.noWall && !nw) || nm > o.maxM || nm < o.minM) return null;
    // 星: 道の途中のマスと壁（ゴールのマスは除く）
    const goalKeys = new Set(o.colored ? [g1, ky(r2.i, r2.j)] : [g1]);
    const seenF = new Set();
    const cand = [...r1.cand, ...r2.cand].filter((c) => {
      const k = c.f.join();
      if (seenF.has(k) || (!c.wall && goalKeys.has(ky(c.f[1], c.f[2])))) return false;
      seenF.add(k); return true;
    });
    if (cand.length < o.nStars) return null;
    const pickS = [];
    while (pickS.length < o.nStars) { const c = cand[ri(cand.length)]; if (!pickS.includes(c)) pickS.push(c); }
    if (o.starWall && o.nStars && !pickS.some((c) => c.wall)) return null;
    marks.push({ t: 'goal', f: [0, r1.i, r1.j, H[r1.i * B + r1.j]], d: 0, ...(o.colored ? { c: 0 } : {}) });
    if (o.colored) marks.push({ t: 'goal', f: [0, r2.i, r2.j, H[r2.i * B + r2.j]], d: 0, c: 1 });
    for (const c of pickS) marks.push({ t: 'star', f: c.f, d: 0 });
    // 目標の形で 2 つとも抜けられること（早い判定）
    // avoid（衝突を避ける面）: 設計した形は衝突を許したときの最短 w 手。本当の最短（衝突を避ける）はそれより長い
    if (o.avoid) CF.collide = false;
    let early;
    try { early = CF.walk({ h: H, marks }).ok; } finally { CF.collide = true; }
    if (!early) return null;
    let back = { h: H, marks };
    for (let n = seq.length - 1; n >= 0; n--) back = CF.apply(back, CF.inverse(seq[n]));
    const st = rand ? { h0: H0, turns: [], walls: [] } : { turns: [], walls: [] };
    if (o.wantSprings) st.springs = [];
    if (o.wantR) st.rturns = [];
    if (o.nPins) st.pins = pins;
    st.starts = []; st.goals = [];
    let bad = false;
    for (const k of back.marks) {
      if (k.t === 'start') st.starts[k.b || 0] = [k.f[1], k.f[2], k.d];
      else if (k.t === 'goal') st.goals.push([k.f[1], k.f[2], ...(k.c != null ? [k.c] : [])]);
      else if (k.t === 'turn') st.turns.push([k.f[1], k.f[2], k.d]);
      else if (k.t === 'rturn') st.rturns.push([k.f[1], k.f[2], k.d === 1 ? 'R' : 'L']);
      else if (k.t === 'spring') st.springs.push([k.f[1], k.f[2], k.d]);
      else if (k.t === 'star') { if (!rand && k.f[0] && k.f[1] !== (k.f[0] === 1 ? A : B)) bad = true; (st.stars = st.stars || []).push(k.f[0] ? [k.f[0] === 1 ? 'p' : 'c', k.f[2], k.f[3], ...(rand ? [k.f[1]] : [])] : [k.f[1], k.f[2]]); }
      else if (!rand && k.f[1] !== (k.f[0] === 1 ? A : B)) bad = true;
      else st.walls.push([k.f[0] === 1 ? 'p' : 'c', k.f[2], k.f[3], k.d === 1 ? 'up' : 'down', ...(rand ? [k.f[1]] : [])]);
    }
    if (bad || (!rand && back.marks.some((k) => k.f[0] === 0 && k.f[3] !== C))) return null;
    if (o.avoid) {
      CF.collide = false;
      let free;
      try { free = solve(st, w); } finally { CF.collide = true; }
      if (free !== w) return null;
      const real = solve(st, w + 3);
      if (real <= w) return null;
      st._best = real;
      return st;
    }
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
      nOnce: cfg.onces || 0, exactO: cfg.onces || 0, revisit: !!cfg.revisit, balls: cfg.balls === 2 ? 2 : 1, colored: cfg.goals === 'color', avoid: !!cfg.avoid,
      lenSpan: Math.max(6, cfg.turns + cfg.walls + cfg.springs + cfg.rturns + (cfg.onces || 0) + 3),
    };
    const t0 = Date.now();
    let tries = 0;
    while (Date.now() - t0 < limitMs) {
      tries++;
      const w = cfg.lo + ri(cfg.hi - cfg.lo + 1);
      const st = attempt(o, rnd, ri, w);
      if (!st) continue;
      const bw = st._best || w;
      delete st._best;
      // 衝突を避ける面（avoid）は、衝突を許したときの最短（設計の w 手）で印が全部要るものを選ぶ（本当の最短 bw では、避けるための回り道に使わない印が混じってよい）
      if (o.avoid) { CF.collide = false; let ok; try { ok = sieve(st, w, o); } finally { CF.collide = true; } if (!ok) continue; }
      else if (!sieve(st, bw, o)) continue;
      if (!st.h0) st.h0 = new Array(A * B).fill(C);
      const ms1 = Date.now() - t0;
      return { st, best: bw, tries, ms: ms1, metrics: analyze(st) };
    }
    return { none: true, tries };
  }

  // 大量に作る用（tools/mass.mjs）。cfg の条件で候補を 1 つ作って指標をつける。できなければ null。
  // o は attempt の設定。o.decoys があるときは「印が全部要る」ふるいをせず（おとりは要らない印）、最短が w のままかは attempt が確かめる。o.uniq なら U=1 のものだけ
  // 返り値: { st, best, metrics, decoys（おとりの印の番号 { turns: [], walls: [] …}） }
  function candidate(o, rnd, ri, w) {
    const st = attempt(o, rnd, ri, w);
    if (!st) return null;
    const bw = st._best || w, decoys = st._dec || null;
    delete st._best; delete st._dec;
    if (!o.decoys) {
      const o2 = { ...o, uniq: false };
      let ok;
      if (o.avoid) { CF.collide = false; try { ok = sieve(st, w, o2); } finally { CF.collide = true; } }
      else ok = sieve(st, bw, o2);
      if (!ok) return null;
    }
    // おとりを全部抜いても最短が w のまま（おとりが道をふさいで最短を延ばしていない）
    if (decoys) {
      let free = st;
      for (const key of Object.keys(decoys)) for (const idx of decoys[key].slice().sort((a, b) => b - a)) free = dropAt(free, key, idx);
      if (solve(free, w) !== w) return null;
    }
    const metrics = analyze(st);
    if (metrics.d !== bw) return null;
    if (o.uniq && metrics.U !== 1) return null;
    return { st, best: bw, metrics, decoys };
  }
  // 1 つの面にかけてよい時刻（ミリ秒。0 で無制限）。超えたら solve・analyze が TIMEOUT を投げる（candidate を呼ぶ側で受ける）
  const setDeadline = (t) => { deadline = t; };

  const cnt = (x) => x.turns.length + x.walls.length + (x.springs || []).length + (x.rturns || []).length;

  return { neededAny, faces, oncesNeeded, oncesAllNeeded, solve, solveState, solveMoves, solSet, pinKind, starKind, allNeeded, wallsNeeded, parts, analyze, attempt, sieve, lab, cnt, candidate, setDeadline, TIMEOUT, dropAt };
  }
  if (typeof module !== 'undefined') module.exports = create;
  else root.CFGen = create;
})(typeof self !== 'undefined' ? self : this);
