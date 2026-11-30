'use strict';

// 盤面のきまり（画面から独立）。tools/solve.mjs（最短手数の探索）からも読む。
// h は N*N の平坦な配列（h[i*N+j]）。向き d: 0=+i 1=+j 2=-i 3=-j
//
// ひし形の位置（face）は [型, a, b, c]
//   [0, i, j, z]      上面（黄）。マス (i,j) の高さ z の面
//   [1, p, j, k]      ピンク。i=p の平面にある、j 列・段 k（高さ k-1〜k）の面（p=0 は奥の壁）
//   [2, q, i, k]      水色。j=q の平面にある、i 列・段 k の面（q=0 は奥の壁）
// ひし形はいつも全部見えている。裏返しでは六角形の 3 枚が中心について点対称へ移る。
// 印（mark）は {t, f, d}。t: start / goal / turn（黄）、wall（ピンク・水色）。
//   向き d: 黄は 0..3（i+ j+ i- j-）、wall は 1=上 / -1=下。回ると 180 度ひっくり返る。
(function (root) {
  // 盤の大きさ n（箱は n×n×n）。setSize で変える。N は盤の一辺、C は高さ（どちらも n）
  let N = 3;
  let C = 3;
  function setSize(n) { N = n; C = n; api.N = n; api.C = n; }
  const DI = [1, 0, -1, 0];
  const DJ = [0, 1, 0, -1];

  const hAt = (h, i, j, out) => (i < 0 || j < 0 || i >= N || j >= N ? out : h[i * N + j]);
  const same = (f, g) => f[0] === g[0] && f[1] === g[1] && f[2] === g[2] && f[3] === g[3];

  function canRemove(h, i, j) {
    const v = h[i * N + j];
    return v > 0 && v > hAt(h, i + 1, j, 0) && v > hAt(h, i, j + 1, 0);
  }
  function canPlace(h, i, j) {
    const v = h[i * N + j];
    return v < C && v < hAt(h, i - 1, j, C) && v < hAt(h, i, j - 1, C);
  }

  // 裏返せる角の一覧
  function moves(h) {
    const out = [];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (canRemove(h, i, j)) out.push({ kind: 'remove', i, j });
        if (canPlace(h, i, j)) out.push({ kind: 'place', i, j });
      }
    }
    return out;
  }

  // 裏返す前の h で、動く 3 枚の「前の位置 → 後の位置」（黄・ピンク・水色の順）
  function flipFaces(h, m) {
    const { i, j } = m, v = h[i * N + j];
    if (m.kind === 'remove') {
      return { from: [[0, i, j, v], [1, i + 1, j, v], [2, j + 1, i, v]], to: [[0, i, j, v - 1], [1, i, j, v], [2, j, i, v]] };
    }
    return { from: [[0, i, j, v], [1, i, j, v + 1], [2, j, i, v + 1]], to: [[0, i, j, v + 1], [1, i + 1, j, v + 1], [2, j + 1, i, v + 1]] };
  }
  const turned = (k) => (k.t === 'goal' ? 0 : k.t === 'wall' ? -k.d : (k.d + 2) & 3);

  // s = { h, marks }。裏返したあとの s（もとは変えない）
  function apply(s, m) {
    const ff = flipFaces(s.h, m);
    const h = s.h.slice();
    h[m.i * N + m.j] += m.kind === 'place' ? 1 : -1;
    const marks = s.marks.map((k) => {
      const x = ff.from.findIndex((f) => same(f, k.f));
      return x < 0 ? k : { t: k.t, f: ff.to[x], d: turned(k) };
    });
    return { h, marks };
  }
  const inverse = (m) => ({ kind: m.kind === 'place' ? 'remove' : 'place', i: m.i, j: m.j });
  const key = (s) => s.h.join('') + '|' + s.marks.map((k) => k.f.join() + ':' + k.d).join(';');

  // (i,j) から向き d へ進んで 1 段だけ違うときに使う壁のひし形（なければ null）。
  // 登りは隣（こちら向きの一番上の面）、降りは今いるマス（隣向きの一番上の面）。
  function wallFace(h, i, j, d, df) {
    const ni = i + DI[d], nj = j + DJ[d];
    if (df === 1) return d >= 2 ? (d === 2 ? [1, i, j, h[ni * N + nj]] : [2, j, i, h[ni * N + nj]]) : null;
    if (df === -1) return d < 2 ? (d === 0 ? [1, i + 1, j, h[i * N + j]] : [2, j + 1, i, h[i * N + j]]) : null;
    return null;
  }

  // キャラを歩かせる。path は通ったマス（そこを出るときの向きつき）。ok はゴールに着いたか。
  function walk(s) {
    const { h, marks } = s;
    const sm = marks.find((k) => k.t === 'start'), gm = marks.find((k) => k.t === 'goal');
    let i = sm.f[1], j = sm.f[2], d = sm.d;
    const path = [{ i, j, d }];
    const seen = new Set();
    for (;;) {
      const ni = i + DI[d], nj = j + DJ[d];
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) return { path, ok: false, why: 'out' };
      const df = h[ni * N + nj] - h[i * N + j];
      if (df) {
        const f = Math.abs(df) === 1 && wallFace(h, i, j, d, df);
        if (!f || !marks.some((k) => k.t === 'wall' && k.d === df && same(k.f, f))) return { path, ok: false };
      }
      i = ni; j = nj;
      const t = marks.find((k) => k.t === 'turn' && k.f[1] === i && k.f[2] === j);
      if (t) d = t.d;
      path.push({ i, j, d });
      if (i === gm.f[1] && j === gm.f[2]) return { path, ok: true };
      const q = (i * N + j) * 4 + d;
      if (seen.has(q)) return { path, ok: false };
      seen.add(q);
    }
  }

  // ステージの初期状態（全部立方体。印は上面 z=C、ピンク・水色は p=N / q=N の面にある）
  // start [i,j,向き]、goal [i,j]、turns [[i,j,向き]]、walls [['p'|'c', 列, 段, 'up'|'down']]（p は j 列、c は i 列）
  function init(st) {
    const marks = [
      { t: 'start', f: [0, st.start[0], st.start[1], C], d: st.start[2] },
      { t: 'goal', f: [0, st.goal[0], st.goal[1], C], d: 0 },
      ...(st.turns || []).map(([i, j, d]) => ({ t: 'turn', f: [0, i, j, C], d })),
      ...(st.walls || []).map(([c, a, k, u]) => ({ t: 'wall', f: [c === 'p' ? 1 : 2, N, a, k], d: u === 'up' ? 1 : -1 })),
    ];
    return { h: new Array(N * N).fill(C), marks };
  }

  // ステージの組。キーは表示名、n は箱の大きさ。tools/solve.mjs で最短手数を確かめた（best）。
  const SETS = {
    '2': { n: 2, stages: [
      { start: [0,1,0], goal: [1,0], turns: [[1,1,1]], walls: [['p',1,2,'up'],['c',1,2,'down']], best: 1 },
      { start: [0,0,0], goal: [0,1], turns: [[1,0,3],[1,1,0]], walls: [['p',0,2,'up'],['p',1,2,'down']], best: 2 },
      { start: [0,1,1], goal: [1,1], turns: [[0,0,0],[1,0,3]], walls: [['c',0,2,'down'],['p',0,2,'up']], best: 3 },
      { start: [0,0,1], goal: [1,0], turns: [[0,1,2],[1,1,3]], walls: [['c',0,2,'up'],['p',1,1,'up'],['c',1,1,'down']], best: 4 },
      { start: [0,1,0], goal: [0,0], turns: [[1,1,3],[1,0,0]], walls: [['c',1,1,'down'],['p',0,2,'down']], best: 5 },
    ] },
    '3': { n: 3, stages: [
      { start: [2,1,3], goal: [0,0], turns: [[2,2,0],[0,2,3]], walls: [['p',2,3,'down']], best: 2 },
      { start: [2,0,2], goal: [2,1], turns: [[0,0,1],[0,2,0],[2,2,1]], walls: [['p',2,3,'down']], best: 3 },
      { start: [2,0,1], goal: [0,2], turns: [[2,2,0]], walls: [['c',2,3,'down']], best: 4 },
      { start: [2,2,2], goal: [1,0], turns: [[0,2,1],[0,0,0]], walls: [['p',2,2,'up'],['c',0,3,'down']], best: 5 },
      { start: [1,2,2], goal: [1,0], turns: [[2,2,3],[2,0,0]], walls: [['p',2,2,'up'],['c',2,2,'down']], best: 7 },
      { start: [1,1,2], goal: [2,2], turns: [[0,1,3],[0,2,2]], walls: [['p',1,2,'up'],['p',2,2,'down']], best: 10 },
      { start: [0,2,0], goal: [0,1], turns: [[2,2,1],[2,1,0]], walls: [['p',2,1,'up'],['p',1,1,'down']], best: 14 },
    ] },
    '3+': { n: 3, stages: [
      { start: [1,1,0], goal: [1,0], turns: [[0,1,1],[0,2,2],[2,2,1],[2,0,2]], walls: [['p',1,3,'up'],['c',0,3,'up'],['c',2,3,'up']], best: 5 },
      { start: [1,1,0], goal: [1,2], turns: [[0,1,3],[0,0,0],[2,0,3],[2,2,2]], walls: [['p',1,3,'up'],['p',0,3,'up'],['c',2,2,'up']], best: 7 },
      { start: [1,1,3], goal: [2,1], turns: [[1,2,2],[0,2,1],[0,0,0],[2,0,3]], walls: [['c',1,2,'up'],['p',2,2,'up'],['c',0,3,'up'],['p',0,3,'up']], best: 9 },
      { start: [0,0,1], goal: [1,0], turns: [[0,2,0],[2,2,3],[2,0,0]], walls: [['c',0,3,'down'],['c',0,2,'up'],['c',2,2,'up'],['p',0,3,'down']], best: 11 },
      { start: [2,0,0], goal: [2,1], turns: [[1,0,3],[1,1,0],[0,1,3],[0,2,0],[2,2,1]], walls: [['c',0,2,'up'],['p',2,1,'up'],['c',2,1,'down']], best: 13 },
      { start: [0,1,3], goal: [1,0], turns: [[0,2,0],[2,2,1],[2,0,0]], walls: [['c',0,2,'up'],['p',2,1,'down'],['c',2,1,'down'],['c',2,2,'up']], best: 14 },
    ] },
  };

  const api = { N, C, setSize, SETS, DI, DJ, moves, apply, inverse, key, walk, wallFace, flipFaces, init, canRemove, canPlace, same };
  if (typeof module !== 'undefined') module.exports = api;
  else root.CF = api;
})(typeof self !== 'undefined' ? self : this);
