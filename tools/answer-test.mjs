// 答えのボタンの手順（gen.js の solveMoves）を、全面で確かめる（開発用）。node tools/answer-test.mjs
// 求めた手順を始めの状態に順に apply すると walk が ok になり、手数が best と同じ。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { loadCF } from './load.mjs';
const CF = loadCF();
const G = require('../gen.js')(CF);
let n = 0, bad = 0, slow = [];
for (const name of CF.CHAPTERS) {
  for (const st of CF.SETS[name].stages) {
    CF.useStage(st);
    const t0 = Date.now();
    let s = CF.init(st);
    const moves = G.solveMoves(s, 40);
    const ms = Date.now() - t0;
    for (const m of moves || []) s = CF.apply(s, m);
    const ok = !!moves && CF.walk(s).ok && moves.length === st.best;
    n++; if (!ok) { bad++; console.log('NG', st.id, moves && moves.length, st.best); }
    if (ms > 500) slow.push(`${st.id} ${ms}ms`);
  }
}
console.log(bad ? `NG ${bad}/${n}` : `OK ${n} 面`, slow.length ? '遅い: ' + slow.join(', ') : '');
process.exit(bad ? 1 : 0);
