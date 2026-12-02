// stages.json の道具（開発用）。
//   node tools/stages.mjs add <章id> <面の JSON …>   面を章の末尾に足す。次の空き id（s0064 のような）を振る。
//       面の JSON は {size:[a,b,c], start, goal, ...}（配列で何面かまとめて渡してもよい）。best が無ければ solve で入れる。
//   node tools/stages.mjs check                       全面を solve して best と合うか、id の重なり、size を確かめる
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { loadCF, readStages, STAGES_FILE } from './load.mjs';
const require = createRequire(import.meta.url);

// 1 面 1 行で書く（差分が読みやすい）。章の free（無料）・proto（試作）は付いているときだけ書く
export function writeStages(json, file = STAGES_FILE) {
  const flags = (c) => (c.free ? ', "free": true' : '') + (c.proto ? ', "proto": true' : '');
  const out = '{\n"chapters": [\n' + json.chapters.map((c) =>
    ` { "id": ${JSON.stringify(c.id)}, "name": ${JSON.stringify(c.name)}, "label": ${JSON.stringify(c.label || c.name)}${flags(c)}, "stages": [\n` +
    c.stages.map((s) => '  ' + JSON.stringify(s)).join(',\n') + '\n ] }').join(',\n') + '\n]\n}\n';
  writeFileSync(file, out);
}

const idNo = (id) => Number(/^s(\d+)$/.exec(id)?.[1] ?? 0);
export const nextId = (json) => 's' + String(1 + Math.max(0, ...json.chapters.flatMap((c) => c.stages.map((s) => idNo(s.id))))).padStart(4, '0');
const validSize = (z) => Array.isArray(z) && z.length === 3 && z.every((v) => Number.isInteger(v) && v >= 2);

// 面を足す（file に書く）。足した面の id の配列を返す
export function addStages(chapterId, list, { solveBest = true } = {}) {
  const json = readStages();
  const ch = json.chapters.find((c) => c.id === chapterId);
  if (!ch) throw new Error(`章 ${chapterId} が無い（${json.chapters.map((c) => c.id).join(' ')}）`);
  const CF = loadCF();
  const G = require('../gen.js')(CF);
  const ids = [];
  for (const raw of list) {
    if (!validSize(raw.size)) throw new Error(`size が要る: ${JSON.stringify(raw).slice(0, 80)}`);
    const { id: _drop, ...rest } = raw;
    const st = { id: nextId(json), size: rest.size, ...rest };
    if (st.best == null && solveBest) {
      CF.useStage(st);
      const d = G.solve(st);
      if (!(d > 0)) throw new Error(`解けない面: ${JSON.stringify(raw).slice(0, 80)}`);
      st.best = d;
    }
    ch.stages.push(st);
    ids.push(st.id);
  }
  writeStages(json);
  return ids;
}

export function checkStages() {
  const json = readStages();
  const CF = loadCF();
  const G = require('../gen.js')(CF);
  let bad = 0, n = 0;
  const seen = new Set(), chSeen = new Set();
  const ng = (m) => { bad++; console.log('NG', m); };
  for (const c of json.chapters) {
    if (chSeen.has(c.id)) ng(`章 id が重なる ${c.id}`);
    chSeen.add(c.id);
    c.stages.forEach((st, i) => {
      n++;
      const where = `${c.id} ${i + 1}（${st.id}）`;
      if (!/^s\d{4,}$/.test(st.id || '')) ng(`${where} id の形`);
      else if (seen.has(st.id)) ng(`${where} id が重なる`);
      seen.add(st.id);
      if (!validSize(st.size)) return ng(`${where} size が無い`);
      CF.useStage(st);
      const d = G.solve(st, Math.max(16, (st.best || 0) + 2));   // 激ムズは 30 手まであるので、best より少し先まで探す
      if (d !== st.best) ng(`${where} 最短 ${d} と best ${st.best} が合わない`);
    });
  }
  console.log(bad ? `NG ${bad} 件` : `OK ${n} 面・${json.chapters.length} 章`);
  return bad;
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'check') process.exitCode = checkStages() ? 1 : 0;
  else if (cmd === 'add' && args.length >= 2) {
    const list = args.slice(1).flatMap((a) => [].concat(JSON.parse(a)));
    console.log(addStages(args[0], list).join(' '));
  } else { console.log('node tools/stages.mjs check | add <章id> <面の JSON …>'); process.exitCode = 1; }
}
