// ボール 2 個の歩きの決まり（衝突・抜ける・色・ばね）を小さな盤で確かめる（開発用）。node tools/hit-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { loadCF } from './load.mjs';
const CF = loadCF();
CF.setSize(3, 3, 3);
let bad = 0;
const t = (name, st, want) => {
  const w = CF.walk(CF.init({ ...st, best: 0 }));
  const got = { ok: w.ok, why: w.why, hit: w.hit && w.hit.kind, steps: w.steps, exit0: !!w.paths[0][w.paths[0].length - 1].exit };
  const okAll = Object.entries(want).every(([k, v]) => got[k] === v);
  if (!okAll) bad++;
  console.log(okAll ? 'OK' : 'NG', name, JSON.stringify(got));
};
// 立方体の上面（高さ 3 でそろった平ら）。向き 0=+i 1=+j 2=-i 3=-j
t('同じマスに入る', { starts: [[0, 0, 0], [2, 0, 2]], goals: [[0, 2]] }, { ok: false, why: 'hit', hit: 'same', steps: 0 });
t('すれ違い', { starts: [[0, 0, 0], [1, 0, 2]], goals: [[0, 2]] }, { ok: false, why: 'hit', hit: 'swap' });
t('追いかけるのは衝突ではない', { starts: [[0, 0, 0], [1, 0, 0]], goals: [[2, 0]] }, { ok: true, steps: 2 });
t('ゴールで抜けたあとのマスは通れる', { starts: [[1, 0, 0], [0, 0, 0]], goals: [[2, 0]] }, { ok: true, steps: 2 });
t('同じ歩で同じゴールに着くと衝突', { starts: [[1, 0, 0], [2, 1, 3]], goals: [[2, 0]] }, { ok: false, why: 'hit', hit: 'same' });
t('色つきゴール', { starts: [[1, 0, 0], [1, 2, 0]], goals: [[2, 0, 0], [2, 2, 1]] }, { ok: true, steps: 1 });
t('色が逆だと通り過ぎて落ちる', { starts: [[1, 0, 0], [1, 2, 0]], goals: [[2, 0, 1], [2, 2, 0]] }, { ok: false, why: 'out' });
t('跳ぶボールは着地だけで判定（着地が同じなら衝突）', { starts: [[0, 1, 3], [2, 2, 3]], springs: [[0, 0, 0]], goals: [[0, 2]] }, { ok: false, why: 'hit', hit: 'same' });
t('跳び越されたマスは衝突しない', { starts: [[0, 1, 3], [1, 2, 3]], springs: [[0, 0, 0]], goals: [[0, 2]] }, { ok: false, why: 'out' });
t('星はどのボールが取ってもよい', { starts: [[0, 0, 0], [2, 2, 2]], goals: [[2, 0]], stars: [[1, 2]] }, { ok: false, why: 'out', exit0: true });
// 1 個の面は今まで通り
t('1 個', { start: [0, 0, 0], goal: [2, 0] }, { ok: true });
// 組「2個」: 最短が best どおり、3 面目は衝突を許すと 1 手短い（衝突を避ける形を選ぶ面）
{
  const G = require('../gen.js')(CF);
  const set = CF.SETS['2個'];
  set.stages.forEach((st, n) => {
    CF.useStage(st);
    const d = G.solve(st, 12);
    if (d !== st.best) { bad++; console.log('NG 2個', n + 1, '最短', d, 'best', st.best); }
  });
  CF.collide = false;
  CF.useStage(set.stages[2]);
  const free = G.solve(set.stages[2], 12);
  CF.collide = true;
  const okAvoid = free === set.stages[2].best - 1;
  if (!okAvoid) bad++;
  console.log(okAvoid ? 'OK' : 'NG', '2個 3 面目は衝突を許すと', free, '手');
}
if (bad) process.exitCode = 1;
