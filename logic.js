'use strict';

// 盤面のきまり（画面から独立）。tools/solve.mjs（最短手数の探索）からも読む。
// 箱は A×B×C（i 方向に A マス、j 方向に B マス、高さ C）。h は A*B の平坦な配列（h[i*B+j]）。奥（i=0・j=0）ほど高い。向き d: 0=+i 1=+j 2=-i 3=-j
//
// ひし形の位置（face）は [型, a, b, c]
//   [0, i, j, z]      上面（黄）。マス (i,j) の高さ z の面
//   [1, p, j, k]      ピンク。i=p の平面にある、j 列・段 k（高さ k-1〜k）の面（p=0 は奥の壁）
//   [2, q, i, k]      水色。j=q の平面にある、i 列・段 k の面（q=0 は奥の壁）
// ひし形はいつも全部見えている。裏返しでは六角形の 3 枚が中心について点対称へ移る。
// 印（mark）は {t, f, d}（消える印は once: true、2 つ目のスタートは b: 1、色つきのゴールは c: ボールの番号も持つ。turn・wall・spring・rturn に付く。歩いている間だけ 1 回使うと消え、回す操作には関係しない）。t: start / goal / turn（黄）、wall（ピンク・水色）。
//   spring（ばね）は黄のひし形に付く向きつきの印。乗ると向きへ曲がり、隣をとばして 2 マス先へ着地する（高さの差は問わない）。
//   rturn（右左）は黄のひし形に付く、向きの変わらない印。d=1 は右・-1 は左に、今の進む向きから 90 度曲がる。回っても d は変わらない。
//   （右＝向き番号を 1 減らす。画面で d が 1 増えると反時計回りなので、右は時計回り）
//   star（星）は黄・ピンク・水色のどのひし形にも付き、向きはない（d=0）。通ると取れて、全部取るまでゴールは通り過ぎる。
//   向き d: 黄は 0..3（i+ j+ i- j-）、wall は 1=上 / -1=下。回ると 180 度ひっくり返る。
(function (root) {
  // 箱の大きさ A×B×C。setSize(n) は n×n×n、setSize(a, b, c) はそれぞれ
  let A = 3, B = 3, C = 3;
  function setSize(a, b = a, c = a) { A = a; B = b; C = c; api.A = a; api.B = b; api.C = c; }
  const DI = [1, 0, -1, 0];
  const DJ = [0, 1, 0, -1];

  const hAt = (h, i, j, out) => (i < 0 || j < 0 || i >= A || j >= B ? out : h[i * B + j]);
  const same = (f, g) => f[0] === g[0] && f[1] === g[1] && f[2] === g[2] && f[3] === g[3];

  // 釘の刺さった列（h と同じ添字 i*B+j の集合）。init(st) が st.pins から決める。釘の列は高さを変えられない
  let pinned = new Set();
  const setPins = (list) => { pinned = new Set((list || []).map(([i, j]) => i * B + j)); };
  const isPinned = (i, j) => pinned.has(i * B + j);

  function canRemove(h, i, j) {
    const v = h[i * B + j];
    return !isPinned(i, j) && v > 0 && v > hAt(h, i + 1, j, 0) && v > hAt(h, i, j + 1, 0);
  }
  function canPlace(h, i, j) {
    const v = h[i * B + j];
    return !isPinned(i, j) && v < C && v < hAt(h, i - 1, j, C) && v < hAt(h, i, j - 1, C);
  }

  // 裏返せる角の一覧
  function moves(h) {
    const out = [];
    for (let i = 0; i < A; i++) {
      for (let j = 0; j < B; j++) {
        if (canRemove(h, i, j)) out.push({ kind: 'remove', i, j });
        if (canPlace(h, i, j)) out.push({ kind: 'place', i, j });
      }
    }
    return out;
  }

  // 裏返す前の h で、動く 3 枚の「前の位置 → 後の位置」（黄・ピンク・水色の順）
  function flipFaces(h, m) {
    const { i, j } = m, v = h[i * B + j];
    if (m.kind === 'remove') {
      return { from: [[0, i, j, v], [1, i + 1, j, v], [2, j + 1, i, v]], to: [[0, i, j, v - 1], [1, i, j, v], [2, j, i, v]] };
    }
    return { from: [[0, i, j, v], [1, i, j, v + 1], [2, j, i, v + 1]], to: [[0, i, j, v + 1], [1, i + 1, j, v + 1], [2, j + 1, i, v + 1]] };
  }
  const turned = (k) => (k.t === 'goal' || k.t === 'star' || k.t === 'rturn' ? k.d : k.t === 'wall' ? -k.d : (k.d + 2) & 3);

  // s = { h, marks }。裏返したあとの s（もとは変えない）
  function apply(s, m) {
    const ff = flipFaces(s.h, m);
    const h = s.h.slice();
    h[m.i * B + m.j] += m.kind === 'place' ? 1 : -1;
    const marks = s.marks.map((k) => {
      const x = ff.from.findIndex((f) => same(f, k.f));
      return x < 0 ? k : { ...k, f: ff.to[x], d: turned(k) };
    });
    return { h, marks };
  }
  const inverse = (m) => ({ kind: m.kind === 'place' ? 'remove' : 'place', i: m.i, j: m.j });
  const key = (s) => s.h.join('') + '|' + s.marks.map((k) => k.f.join() + ':' + k.d + (k.once ? '!' : '')).join(';');

  // (i,j) から向き d へ進んで 1 段だけ違うときに使う壁のひし形（なければ null）。
  // 登りは隣（こちら向きの一番上の面）、降りは今いるマス（隣向きの一番上の面）。
  function wallFace(h, i, j, d, df) {
    const ni = i + DI[d], nj = j + DJ[d];
    if (df === 1) return d >= 2 ? (d === 2 ? [1, i, j, h[ni * B + nj]] : [2, j, i, h[ni * B + nj]]) : null;
    if (df === -1) return d < 2 ? (d === 0 ? [1, i + 1, j, h[i * B + j]] : [2, j + 1, i, h[i * B + j]]) : null;
    return null;
  }

  // キャラを歩かせる。path は通ったマス（そこを出るときの向きつき。got はそこに着いて取った星の marks の番号）。ok はゴールに着いたか。
  // 星は、黄ならそのマスに乗ったとき、ピンク・水色ならその壁を登り降りしたときに取れる。全部取るまでゴールは通り過ぎる。
  function walk1(s) {
    const { h, marks } = s;
    const sm = marks.find((k) => k.t === 'start'), gm = marks.find((k) => k.t === 'goal');
    const stars = [];
    marks.forEach((k, x) => { if (k.t === 'star') stars.push(x); });
    const left = new Set(stars);
    const take = (test) => { const got = []; for (const x of left) if (test(marks[x].f)) got.push(x); got.forEach((x) => left.delete(x)); return got; };
    // 消える印（once）は使うと used に入り、あとはないのと同じ。使った印の組もループ判定の状態に入れる（増える一方なので必ず止まる）
    const onceList = [];
    marks.forEach((k, x) => { if (k.once) onceList.push(x); });
    const used = new Set();
    let um = 0;
    const burnMark = (x, burn) => { if (marks[x].once) { used.add(x); um += 2 ** onceList.indexOf(x); burn.push(x); } };
    let i = sm.f[1], j = sm.f[2], d = sm.d, jump = false;
    const path = [{ i, j, d, got: take((f) => f[0] === 0 && f[1] === i && f[2] === j), burn: [] }];
    const seen = new Set();
    for (;;) {
      const step = jump ? 2 : 1;
      const ni = i + DI[d] * step, nj = j + DJ[d] * step;
      if (ni < 0 || nj < 0 || ni >= A || nj >= B) return { path, ok: false, why: 'out' };
      let wf = null;
      const burn = [];
      if (!jump) {
        const df = h[ni * B + nj] - h[i * B + j];
        if (df) {
          const f = Math.abs(df) === 1 && wallFace(h, i, j, d, df);
          const wx = f ? marks.findIndex((k, x) => k.t === 'wall' && k.d === df && same(k.f, f) && !used.has(x)) : -1;
          if (wx < 0) return { path, ok: false };
          burnMark(wx, burn);
          wf = f;
        }
      }
      i = ni; j = nj;
      const got = take((f) => (f[0] === 0 ? f[1] === i && f[2] === j : !!wf && same(f, wf)));
      const tx = marks.findIndex((k, x) => (k.t === 'turn' || k.t === 'spring' || k.t === 'rturn') && k.f[1] === i && k.f[2] === j && !used.has(x));
      const t = tx < 0 ? null : marks[tx];
      if (t) burnMark(tx, burn);
      if (t) d = t.t === 'rturn' ? (d + (t.d === 1 ? 3 : 1)) & 3 : t.d;
      const landed = jump;
      jump = !!t && t.t === 'spring';
      path.push({ i, j, d, got, jump: landed, spring: jump, burn });
      if (i === gm.f[1] && j === gm.f[2] && !left.size) return { path, ok: true };
      const q = (((i * B + j) * 4 + d) * 2 + (jump ? 1 : 0)) * 64 + (stars.length - left.size) + um * 1048576;
      if (seen.has(q)) return { path, ok: false };
      seen.add(q);
    }
  }

  // ボールが 2 個のとき（スタートの印が 2 つ。2 つ目は b: 1）。全員が同時に 1 歩ずつ進む（ばねの跳びも 1 歩）。
  // 衝突（同じ歩で同じマスに入る・入れ替わる）、落ちる・段差で止まる・ループは失敗。跳ぶボールは着地のマスだけで判定する。
  // ゴールに着いたボールは盤から抜け、全員が抜けたらクリア。ゴールの印の c はボールの番号（なければ誰でもよい）。
  // 返り値: { ok, why: 'out'|'hit'|'stuck'|'loop'?, who（落ちた・止まったボール）, hit: { kind: 'same'|'swap', a, b, to: [[i,j],[i,j]] }, paths: [ボールごとの path], path: paths[0], steps }
  //   paths[b][n] は n 歩目に着いたマス（0 は出発）。抜けたボールの最後の項目は exit: true。失敗した歩は入らない。
  function walkN(s) {
    const { h, marks } = s;
    const sms = marks.filter((k) => k.t === 'start'), gms = marks.filter((k) => k.t === 'goal');
    const n = sms.length;
    const stars = [];
    marks.forEach((k, x) => { if (k.t === 'star') stars.push(x); });
    const left = new Set(stars);
    const take = (test) => { const got = []; for (const x of left) if (test(marks[x].f)) got.push(x); got.forEach((x) => left.delete(x)); return got; };
    const onceList = [];
    marks.forEach((k, x) => { if (k.once) onceList.push(x); });
    const used = new Set();
    let um = 0;
    const burnMark = (x, burn) => { if (marks[x].once) { used.add(x); um += 2 ** onceList.indexOf(x); burn.push(x); } };
    const bs = sms.map((sm) => ({ i: sm.f[1], j: sm.f[2], d: sm.d, jump: false, done: false }));
    const paths = bs.map((q) => [{ i: q.i, j: q.j, d: q.d, got: take((f) => f[0] === 0 && f[1] === q.i && f[2] === q.j), burn: [] }]);
    const fail = (extra) => ({ ok: false, paths, path: paths[0], steps: Math.max(...paths.map((p) => p.length)) - 1, ...extra });
    const seen = new Set();
    for (;;) {
      // 1. 全員の次のマスを決める（落ちる・止まるならそこで失敗）
      const mv = [];
      for (let b = 0; b < n; b++) {
        const q = bs[b];
        if (q.done) { mv.push(null); continue; }
        const step = q.jump ? 2 : 1;
        const ni = q.i + DI[q.d] * step, nj = q.j + DJ[q.d] * step;
        if (ni < 0 || nj < 0 || ni >= A || nj >= B) return fail({ why: 'out', who: b });
        let wf = null;
        const burn = [];
        if (!q.jump) {
          const df = h[ni * B + nj] - h[q.i * B + q.j];
          if (df) {
            const f = Math.abs(df) === 1 && wallFace(h, q.i, q.j, q.d, df);
            const wx = f ? marks.findIndex((k, x) => k.t === 'wall' && k.d === df && same(k.f, f) && !used.has(x)) : -1;
            if (wx < 0) return fail({ why: 'stuck', who: b });
            burnMark(wx, burn);
            wf = f;
          }
        }
        mv.push({ ni, nj, wf, burn });
      }
      // 2. 衝突
      if (api.collide !== false) {
        for (let a = 0; a < n; a++) {
          for (let b = a + 1; b < n; b++) {
            if (!mv[a] || !mv[b]) continue;
            const same1 = mv[a].ni === mv[b].ni && mv[a].nj === mv[b].nj;
            const swap = mv[a].ni === bs[b].i && mv[a].nj === bs[b].j && mv[b].ni === bs[a].i && mv[b].nj === bs[a].j;
            if (same1 || swap) return fail({ why: 'hit', hit: { kind: same1 ? 'same' : 'swap', a, b, to: [[mv[a].ni, mv[a].nj], [mv[b].ni, mv[b].nj]] } });
          }
        }
      }
      // 3. 動く。星を取り、印で曲がり、ゴールに着いたら抜ける
      for (let b = 0; b < n; b++) {
        const q = bs[b], m = mv[b];
        if (!m) continue;
        q.i = m.ni; q.j = m.nj;
        const got = take((f) => (f[0] === 0 ? f[1] === q.i && f[2] === q.j : !!m.wf && same(f, m.wf)));
        const tx = marks.findIndex((k, x) => (k.t === 'turn' || k.t === 'spring' || k.t === 'rturn') && k.f[1] === q.i && k.f[2] === q.j && !used.has(x));
        const t = tx < 0 ? null : marks[tx];
        if (t) burnMark(tx, m.burn);
        if (t) q.d = t.t === 'rturn' ? (q.d + (t.d === 1 ? 3 : 1)) & 3 : t.d;
        const landed = q.jump;
        q.jump = !!t && t.t === 'spring';
        paths[b].push({ i: q.i, j: q.j, d: q.d, got, jump: landed, spring: q.jump, burn: m.burn });
      }
      if (!left.size) {
        bs.forEach((q, b) => {
          if (q.done || !gms.some((g) => g.f[1] === q.i && g.f[2] === q.j && (g.c == null || g.c === b))) return;
          q.done = true; paths[b][paths[b].length - 1].exit = true;
        });
        if (bs.every((q) => q.done)) return { ok: true, paths, path: paths[0], steps: Math.max(...paths.map((p) => p.length)) - 1 };
      }
      const q = bs.map((o) => (o.done ? -1 : ((o.i * B + o.j) * 4 + o.d) * 2 + (o.jump ? 1 : 0))).join(',') + '|' + (stars.length - left.size) + '|' + um;
      if (seen.has(q)) return fail({ why: 'loop' });
      seen.add(q);
    }
  }
  function walk(s) {
    if (s.marks.some((k) => k.b)) return walkN(s);
    const r = walk1(s);
    r.paths = [r.path]; r.steps = r.path.length - 1;
    return r;
  }

  // ステージの初期状態。h0（A*B の高さ。省略すると全部 C の立方体）から始まる。
  // 印の位置は h0 の形のときの位置で書く（上面の印は高さ h0[i][j] の面、ピンク・水色は plane の面）。
  // pins [[i,j]] は釘の列。
  // start [i,j,向き]、goal [i,j]（ボール 2 個の面は starts [[i,j,向き],[i,j,向き]]、goals [[i,j],[i,j,ボールの番号]]）、turns [[i,j,向き]]、springs [[i,j,向き]]（ばね。turns と同じ書き方）、rturns [[i,j,'R'|'L']]（右に曲がる・左に曲がる）、
  // once { turns, walls, springs, rturns }（各配列の何番目が「1 回使うと消える印」か。歩いている間だけ消え、回すときは普通の印と同じ）
  // stars [[i,j] か ['p'|'c', 列, 段, 平面]]（上面の星か壁の星。平面は walls と同じ）、
  // walls [['p'|'c', 列, 段, 'up'|'down', 平面]]（p は j 列、c は i 列。平面は p なら i=平面、c なら j=平面。
  //   省略すると立方体の手前の面 p=A / q=B）
  function checkH0(h) {
    if (h.length !== A * B) throw new Error('h0 の長さが A*B と違う');
    for (let i = 0; i < A; i++) {
      for (let j = 0; j < B; j++) {
        const v = h[i * B + j];
        if (!(v >= 0 && v <= C) || v > hAt(h, i - 1, j, C) || v > hAt(h, i, j - 1, C)) throw new Error('h0 が平面分割でない');
      }
    }
  }
  function init(st) {
    const h = st.h0 ? st.h0.slice() : new Array(A * B).fill(C);
    if (st.h0) checkH0(h);
    setPins(st.pins);
    const top = (i, j) => [0, i, j, h[i * B + j]];
    const O = st.once || {};
    const on = (key) => (_, x) => (O[key] && O[key].includes(x) ? { once: true } : {});
    // ボール 1 個は start・goal、2 個は starts・goals（goals の 3 つ目はボールの番号＝色。省くと誰でもよい）
    const starts = st.starts || [st.start], goals = st.goals || [st.goal];
    const marks = [
      ...starts.map(([i, j, d], b) => ({ t: 'start', f: top(i, j), d, ...(b ? { b } : {}) })),
      ...goals.map(([i, j, c]) => ({ t: 'goal', f: top(i, j), d: 0, ...(c != null ? { c } : {}) })),
      ...(st.turns || []).map(([i, j, d], x) => ({ t: 'turn', f: top(i, j), d, ...on('turns')(0, x) })),
      ...(st.springs || []).map(([i, j, d], x) => ({ t: 'spring', f: top(i, j), d, ...on('springs')(0, x) })),
      ...(st.rturns || []).map(([i, j, r], x) => ({ t: 'rturn', f: top(i, j), d: r === 'R' ? 1 : -1, ...on('rturns')(0, x) })),
      ...(st.walls || []).map(([c, a, k, u, pl], x) => ({ t: 'wall', f: [c === 'p' ? 1 : 2, pl == null ? (c === 'p' ? A : B) : pl, a, k], d: u === 'up' ? 1 : -1, ...on('walls')(0, x) })),
      ...(st.stars || []).map((x) => ({ t: 'star', f: typeof x[0] === 'string' ? [x[0] === 'p' ? 1 : 2, x[3] == null ? (x[0] === 'p' ? A : B) : x[3], x[1], x[2]] : top(x[0], x[1]), d: 0 })),
    ];
    return { h, marks };
  }

  // 面のデータは stages.json（章ごと。面は id・size [a,b,c]・best などを持つ）。
  // loadStages(json) で SETS（キーは章の名前。{ id, label, stages, free（無料）, proto（試作）}）と CHAPTERS（章の並び）に入れる。
  const SETS = {};
  const CHAPTERS = [];
  function loadStages(json) {
    for (const k of Object.keys(SETS)) delete SETS[k];
    CHAPTERS.length = 0;
    for (const c of json.chapters) {
      SETS[c.name] = { id: c.id, label: c.label || c.name, stages: c.stages, free: !!c.free, proto: !!c.proto };
      CHAPTERS.push(c.name);
    }
    return SETS;
  }
  // 面の箱の大きさ [a, b, c]
  const dims = (st) => st.size;
  // 面を読み込むとき、まず箱の大きさを合わせる
  const useStage = (st) => setSize(...st.size);


  const api = { A, B, C, setSize, dims, useStage, loadStages, CHAPTERS, SETS, DI, DJ, moves, apply, inverse, key, walk, wallFace, flipFaces, init, canRemove, canPlace, same, isPinned, setPins };
  if (typeof module !== 'undefined') module.exports = api;
  else root.CF = api;
})(typeof self !== 'undefined' ? self : this);
