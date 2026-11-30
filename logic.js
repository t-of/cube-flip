'use strict';

// 盤面のきまり（画面から独立）。tools/solve.mjs（最短手数の探索）からも読む。
// h は N*N の平坦な配列（h[i*N+j]）。向き d: 0=+i 1=+j 2=-i 3=-j
(function (root) {
  const N = 4;
  const C = 4;
  const DI = [1, 0, -1, 0];
  const DJ = [0, 1, 0, -1];

  const hAt = (h, i, j, out) => (i < 0 || j < 0 || i >= N || j >= N ? out : h[i * N + j]);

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

  function apply(h, m) {
    const g = h.slice();
    g[m.i * N + m.j] += m.kind === 'place' ? 1 : -1;
    return g;
  }
  const inverse = (m) => ({ kind: m.kind === 'place' ? 'remove' : 'place', i: m.i, j: m.j });

  // 壁の面の矢印は、立方体 (i, j, 段 k) の +i 向き（軸 'i'、ピンク）か +j 向き（軸 'j'、水色）の面 1 枚に付く。
  // 段 k は高さ k-1〜k。矢印は [i, j, 軸, k, 'up'|'down']。
  // (i,j) から向き d へ進んで 1 段だけ違うときに使う面（なければ null）。登りは高い側へ、降りは今いる高い側から。
  function faceKey(h, i, j, d, df) {
    const ni = i + DI[d], nj = j + DJ[d];
    if (df === 1) return d >= 2 ? [ni, nj, d === 2 ? 'i' : 'j', h[ni * N + nj], 'up'] : null;
    if (df === -1) return d < 2 ? [i, j, d === 0 ? 'i' : 'j', h[i * N + j], 'down'] : null;
    return null;
  }
  // その面が見えているか（高さが k 以上で、隣が k より低い）
  function faceVisible(h, i, j, ax, k) {
    return h[i * N + j] >= k && hAt(h, ax === 'i' ? i + 1 : i, ax === 'i' ? j : j + 1, 0) < k;
  }

  // キャラを歩かせる。path は通ったマス（その場所を出るときの向きつき）。ok はゴールに着いたか。
  // arrows は上面の矢印 [i, j, 向き]（乗ると曲がる）。edges は壁の面の矢印（上）。
  // 矢印のない境目は、同じ高さのときだけ進む。矢印のある境目は、その矢印（登り・降り・段）どおりの段差のときだけ進む。矢印は面が隠れていても効く。
  function walk(h, st) {
    let i = st.start[0], j = st.start[1], d = st.dir;
    const path = [{ i, j, d }];
    for (let n = 0; n < 64; n++) {
      const ni = i + DI[d], nj = j + DJ[d];
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) return { path, ok: false };
      const df = h[ni * N + nj] - h[i * N + j];
      // この境目（高い側のマスの面）に矢印が付いていれば、それと同じ段差でなければ失敗。付いていなければ同じ高さだけ進める
      const hi = d < 2 ? [i, j] : [ni, nj], ax = d % 2 ? 'j' : 'i';
      const on = (st.edges || []).filter((r) => r[0] === hi[0] && r[1] === hi[1] && r[2] === ax);
      if (on.length || df) {
        const f = faceKey(h, i, j, d, df);
        if (!f || !on.some((r) => r.every((v, x) => v === f[x]))) return { path, ok: false };
      }
      i = ni; j = nj;
      const a = st.arrows.find((r) => r[0] === i && r[1] === j);
      if (a) d = a[2];
      path.push({ i, j, d });
      if (i === st.goal[0] && j === st.goal[1]) return { path, ok: true };
    }
    return { path, ok: false };
  }

  // ステージ: 初期は全部立方体（全マスの高さ C）。start/goal は [i, j]、arrows は [i, j, 向き]、edges は壁の面の矢印
  // tools/solve.mjs で最短手数を確かめた（best）。どの矢印も、抜くと最短が変わる
  const CUBE = new Array(N * N).fill(C);
  const STAGES = [
    { start: [1,3], dir: 3, goal: [1,1], arrows: [], edges: [[1,2,'j',4,'up']], best: 3 },
    { start: [1,3], dir: 0, goal: [3,3], arrows: [], edges: [[1,3,'i',3,'down']], best: 5 },
    { start: [3,0], dir: 2, goal: [2,1], arrows: [[2,0,1]], edges: [[2,0,'i',4,'up'],[2,0,'j',4,'down']], best: 7 },
    { start: [1,1], dir: 3, goal: [0,3], arrows: [[1,0,2],[0,0,1]], edges: [[1,0,'j',4,'up']], best: 9 },
    { start: [3,2], dir: 3, goal: [1,1], arrows: [[3,0,2],[2,0,1],[2,1,2]], edges: [[3,0,'j',3,'up'],[1,1,'i',4,'up']], best: 11 },
    { start: [2,1], dir: 2, goal: [2,2], arrows: [[0,1,1],[0,2,0]], edges: [[1,1,'i',4,'up'],[0,2,'i',4,'down'],[1,2,'i',3,'down']], best: 12 },
  ].map((s) => ({ ...s, h: CUBE }));

  const api = { N, C, DI, DJ, moves, apply, inverse, walk, faceKey, faceVisible, canRemove, canPlace, STAGES };
  if (typeof module !== 'undefined') module.exports = api;
  else root.CF = api;
})(typeof self !== 'undefined' ? self : this);
