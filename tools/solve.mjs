// 最短手数の探索と難しさの指標（開発用。アプリ本体からは読まない）。箱は a×b×c、始めは立方体か h0。
// 状態は「高さ h ＋ 印の位置と向き」（印は高さだけで決まるので、数え上げるときは h だけを見る）。
//   node tools/solve.mjs                    全組・全ステージの最短手数・印の必要性・難しさの指標（spec §3）を出す
//   node tools/solve.mjs count              さらに「最短手数以内の手順の数」も数える（重い）
//   node tools/solve.mjs gen 3x3x4 SEED 4,5,7 [試行回数 最少印数 最多印数 cube|rand uniq]
//       箱 a×b×c の候補を探して stages の素を出す。rand は始めの形がランダムな平面分割（h0 つきで出る）。
//       環境変数 ONCE=消える印の数 REVISIT=1（同じマスを通り直す道。消える印を普通にすると解けないものだけ）。
//       BALLS=2（ボール 2 個。COLORED=1 で色つきゴール）。衝突を避ける面は tools/two.mjs（AVOID=1）。
//       uniq は「d 手で解ける形が 1 つだけ」のものに絞る。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { loadCF } from './load.mjs';
const CF = loadCF();
let A = 3, B = 3, C = 3;
const useSize = (a, b = a, c = a) => { CF.setSize(a, b, c); A = a; B = b; C = c; };

const G = require('../gen.js')(CF);
const { solve, solSet, pinKind, starKind, allNeeded, wallsNeeded, analyze } = G;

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
    const o = { rand, nPins, wantSprings, wantR, minT, noWall, nStars, starWall, minM, maxM, uniq, jump2: !!process.env.JUMP2, balls: process.env.BALLS === '2' ? 2 : 1, colored: process.env.COLORED === '1', nOnce: Number(process.env.ONCE || 0), revisit: process.env.REVISIT === '1', dbg: !!process.env.DBG };
    const st = G.attempt(o, rnd, ri, w);
    if (!st) continue;
    if (found[w] && G.cnt(found[w]) <= G.cnt(st)) continue;
    if (!G.sieve(st, w, o)) continue;
    found[w] = st;
    console.log(w, JSON.stringify(st));
  }
} else {
  const withCount = process.argv[2] === 'count';
  let bad = 0;
  console.log('組 面  最短 best 状態 解ける形 当て率   惜しい 欲ばり 逆印 解d 印 全印必要 壁必須 釘 星');
  for (const [name, set] of Object.entries(CF.SETS)) {
    set.stages.forEach((st, n) => {
      useSize(...CF.dims(st));
      const d = solve(st, Math.max(16, st.best + 2));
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
