// 候補（mass.mjs の cand/*.jsonl）から本編の章の面を選び、stages.json に書く（開発用）。
//   node tools/select.mjs <候補のフォルダかファイル…> [--out stages.json] [--dry] [--seed S]
// 流れ: 1 行ずつ読む → 似ている面を省く（a 左右で同じ＝key、c 難しさの特徴がほぼ同じ）→ 章ごとに層（レシピ・箱・始め・手数）に分けて取っておく
//   → 難しさの帯ごとに、特徴が遠いものから選ぶ（b 目指す形がほぼ同じで道が半分以上重なる面はここで省く）→ のこぎり型に並べる → 書く。
// 本編の章は先頭に書き直し、本編のあとに足した章（proto なし。ch11 など）はその次に、試作の章（proto）はあとに残す。前に選んだ面と同じ面なら id を引き継ぐ。
// 重みは tools/select-weights.json。結果の報告は cand/select-report.md。
import { createRequire } from 'node:module';
import { createReadStream, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonKey } from './mass.mjs';
import { loadCF, readStages } from './load.mjs';
import { writeStages, nextId } from './stages.mjs';
const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

// ---- 章（本編）。recipes=使うレシピ、boxes=箱（省くと全部）、start=cube なら立方体だけ、hard=激ムズ（おとり可・U=1 優先・hard の重み）----
const CHAPTERS = [
  { id: 'ch1', label: '基本', free: true, n: 25, recipes: ['basic'], boxes: ['2x2x2', '2x2x3', '2x3x3', '3x3x3'], start: 'cube' },
  { id: 'ch2', label: '釘', free: true, n: 30, recipes: ['pin', 'pin-intro'] },
  { id: 'ch3', label: '★', n: 30, recipes: ['star', 'star-intro'] },
  { id: 'ch4', label: '≫', n: 30, recipes: ['spring', 'spring-intro'] },
  { id: 'ch5', label: '↻', n: 30, recipes: ['rturn', 'rturn-intro'] },
  { id: 'ch6', label: '消', n: 30, recipes: ['once', 'once-intro'] },
  { id: 'ch7', label: '●●', n: 30, recipes: ['ball2', 'ball2c', 'ball2avoid'] },
  { id: 'ch8', label: '高', n: 30, recipes: ['tall', 'combo'], boxes: ['3x3x4', '3x4x4'] },
  { id: 'ch9', label: '大', n: 30, recipes: ['combo', 'hard'], boxes: ['4x4x4'] },
  { id: 'ch10', label: '激', n: 35, recipes: ['hard', 'hard-full', 'hard-long', 'hard-allfaces'], hard: true, maxD: 30 },
];
// 1 章の最初の 5 面（spec §1 の表）。d は手数の候補（前ほど優先）、want は合うほど良い条件
const FIRST5 = [
  { box: '2x2x2', d: [1], want: (m) => [m.guess] },                                     // どこを押しても解ける
  { box: '2x2x2', d: [2], want: (m) => [m.guess, -m.marks] },                           // 印が逆を向く
  { box: '2x2x2', d: [3, 2], want: (m) => [m.near > 0 ? 1 : 0, -m.marks] },              // 外れの手がある
  { box: '2x2x2', d: [4, 3], want: (m, st) => [(st.walls || []).length >= 2 ? 1 : 0, m.rev] }, // 壁の印の向き
  { box: '3x3x3', d: [2], want: (m) => [m.guess, -m.marks] },                           // 盤が大きくなっても同じ
];
const CH1_GROUPS = [['2x2x3', 5], ['2x3x3', 6], ['3x3x3', 9]];   // 1 章の 6 面目から（箱が順に大きくなる）

// ---- しきい値（見本で試して決めた）----
let EPS = 0.02;          // (c) guess・near の log10 の差がこれ未満、ほかの特徴（d steps marks rev greedy）は同じ
const ROAD_OVER = 0.5;     // (b) 道のマスの重なり（短いほうの何割）
let SHAPE_FRAC = 0.04;   // (b) 目指す形の違う立方体の数が、箱の体積のこれ以下（最少 1）
const STRAT_CAP = 150;     // 層ごとに取っておく数（全件でもメモリに載る量に抑える）
const BANDS = 5;           // 難しさの帯

// ---- 引数 ----
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : null; };
const dry = args.includes('--dry');
const outFile = opt('out') ? resolve(opt('out')) : undefined;
const seed = Number(opt('seed') || 1);
if (opt('eps')) EPS = Number(opt('eps'));
if (opt('shape')) SHAPE_FRAC = Number(opt('shape'));
const inputs = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--out', '--seed', '--eps', '--shape'].includes(args[i - 1])));
if (!inputs.length) { console.log('node tools/select.mjs <候補のフォルダかファイル…> [--out stages.json] [--dry] [--seed S]'); process.exit(1); }
const files = inputs.flatMap((p) => (statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith('.jsonl')).sort().map((f) => join(p, f)) : [p]));

const W = JSON.parse(readFileSync(join(HERE, 'select-weights.json'), 'utf8'));
let a = seed >>> 0;
const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const clip = (v) => Math.max(0, Math.min(1, v));

// ---- 特徴 ----
const onceN = (st) => (st.once ? Object.values(st.once).reduce((s, v) => s + v.length, 0) : 0);
function mech(st) {
  return { pins: (st.pins || []).length, stars: (st.stars || []).length, springs: (st.springs || []).length, rturns: (st.rturns || []).length, onces: onceN(st), balls: st.starts ? st.starts.length : 1 };
}
function score(m, hard) {
  const N = W.norm, w = W.weights[hard ? 'hard' : 'normal'];
  const f = {
    d: clip(m.d / N.d), guess: clip(-Math.log10(Math.max(m.guess, Math.pow(10, -N.guess))) / N.guess), near: clip(Math.log10(1 + m.near) / N.near),
    greedy: m.greedy ? 0 : 1, rev: clip(m.rev / N.rev), marks: clip(m.marks / N.marks),
  };
  return Object.keys(w).reduce((s, k) => s + w[k] * f[k], 0);
}
// 道の形: マスの数と、曲がりの割合
function roadShape(road) {
  let cells = 0, turns = 0, segs = 0;
  for (const p of road) {
    cells += p.length;
    for (let x = 2; x < p.length; x++) {
      const d1 = [p[x - 1][0] - p[x - 2][0], p[x - 1][1] - p[x - 2][1]], d2 = [p[x][0] - p[x - 1][0], p[x][1] - p[x - 1][1]];
      segs++; if (d1[0] !== d2[0] || d1[1] !== d2[1]) turns++;
    }
  }
  return { cells, bend: segs ? turns / segs : 0 };
}

// ---- 1. 読む・(a)(c) で省く・章ごとに層へ ----
const stat = { lines: 0, bad: 0, dupKey: 0, dupFeat: 0, noChapter: 0, kept: 0 };
const seenKey = new Set();
const featCells = new Map();
const strata = CHAPTERS.map(() => new Map());
const poolN = CHAPTERS.map(() => 0);
const featSig = (r) => {
  const mc = mech(r.stage);
  const kinds = ['pins', 'stars', 'springs', 'rturns', 'onces'].filter((k) => mc[k] > 0).join('+');
  return [r.m.box, r.m.start, kinds, mc.balls, r.m.decoys > 0 ? 'D' : '', r.m.d, r.m.steps, r.m.marks, r.m.rev, r.m.greedy ? 1 : 0].join('|');
};
function similarFeat(r) {
  const sig = featSig(r), lg = Math.log10(r.m.guess + 1e-6), ln = Math.log10(r.m.near + 1);
  const cg = Math.floor(lg / EPS), cn = Math.floor(ln / EPS);
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
    const list = featCells.get(sig + '|' + (cg + x) + '|' + (cn + y));
    if (list) for (const [g, n] of list) if (Math.abs(g - lg) < EPS && Math.abs(n - ln) < EPS) return true;
  }
  const k = sig + '|' + cg + '|' + cn;
  if (!featCells.has(k)) featCells.set(k, []);
  featCells.get(k).push([lg, ln]);
  return false;
}
const fits = (ch, r) => ch.recipes.includes(r.r) && (!ch.boxes || ch.boxes.includes(r.m.box)) && (!ch.start || r.m.start === ch.start)
  && (ch.hard ? r.m.d <= ch.maxD : r.m.decoys === 0);

const t0 = Date.now();
for (const f of files) {
  const rl = createInterface({ input: createReadStream(f), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    stat.lines++;
    let r;
    try { r = JSON.parse(line); } catch (e) { stat.bad++; continue; }
    if (!r.m || !(r.m.d > 0)) { stat.bad++; continue; }
    const key = r.key || canonKey(r.stage);
    if (seenKey.has(key)) { stat.dupKey++; continue; }
    seenKey.add(key);
    const chs = CHAPTERS.map((ch, x) => (fits(ch, r) ? x : -1)).filter((x) => x >= 0);
    if (!chs.length) { stat.noChapter++; continue; }
    if (similarFeat(r)) { stat.dupFeat++; continue; }
    stat.kept++;
    const item = { key, r: r.r, stage: r.stage, m: r.m, mc: mech(r.stage), road: roadShape(r.m.road) };
    for (const x of chs) {
      poolN[x]++;
      const sk = [r.r, r.m.box, r.m.start, r.m.d, CHAPTERS[x].hard ? r.m.U === 1 : ''].join('|');
      const s = strata[x].get(sk) || { n: 0, items: [] };
      strata[x].set(sk, s);
      s.n++;
      if (s.items.length < STRAT_CAP) s.items.push(item);
      else { const j = Math.floor(rnd() * s.n); if (j < STRAT_CAP) s.items[j] = item; }   // 層ごとの抽出（reservoir）
    }
  }
}
const readMs = Date.now() - t0;

// ---- 2. (b) 目指す形と道 ----
const CF = loadCF();
const G = require('../gen.js')(CF);
function targets(it) {
  if (!it.tg) {
    CF.useStage(it.stage);
    it.tg = [...G.solSet(it.stage, it.stage.best)].map((s) => s.split('').map(Number));
  }
  return it.tg;
}
const cellsOf = (it) => it.cells || (it.cells = new Set(it.m.road.flat().map((c) => c[0] + ',' + c[1])));
let shapeRejects = 0;
const curRej = { n: 0 };
function similarShape(p, q) {
  const [A, B, C] = p.stage.size, [A2, B2, C2] = q.stage.size;
  if (C !== C2) return false;
  const ways = [];
  if (A === A2 && B === B2) ways.push(false);
  if (A === B2 && B === A2) ways.push(true);
  for (const mir of ways) {
    const cp = cellsOf(p), cq = [...cellsOf(q)].map((s) => (mir ? s.split(',').reverse().join(',') : s));
    const over = cq.filter((s) => cp.has(s)).length / Math.min(cp.size, cq.length);
    if (over < ROAD_OVER) continue;
    const lim = Math.floor(SHAPE_FRAC * A * B * C);
    for (const hp of targets(p)) for (const hq of targets(q)) {
      let diff = 0;
      for (let i = 0; i < A; i++) for (let j = 0; j < B; j++) diff += Math.abs(hp[i * B + j] - (mir ? hq[j * A + i] : hq[i * B + j]));
      if (diff <= lim) return true;
    }
  }
  return false;
}

// ---- 3. 選ぶ ----
const used = new Set();
const chosenAll = [];
const vec = (it, ch, boxes, recs) => [
  ...boxes.map((b) => (it.m.box === b ? 1 : 0)), ...recs.map((x) => (it.r === x ? 0.7 : 0)), it.m.start === 'rand' ? 0.5 : 0,
  ...['pins', 'stars', 'springs', 'rturns', 'onces'].map((k) => Math.min(it.mc[k], 3) / 6), it.mc.balls > 1 ? 0.5 : 0, it.m.decoys > 0 ? 0.5 : 0,
  it.road.cells / 16, it.road.bend, it.s * 2, it.m.d / 15,
];
const dist2 = (u, v) => u.reduce((s, x, k) => s + (x - v[k]) * (x - v[k]), 0);
function accept(it) {
  for (const q of chosenAll) if (similarShape(it, q)) { shapeRejects++; curRej.n++; it.rejected = true; return false; }
  used.add(it.key); chosenAll.push(it);
  return true;
}
// 難しさの帯ごとに、すでに選んだ面から遠いものを選ぶ
function spread(pool, count, picked, preferU1) {
  pool = pool.filter((it) => !used.has(it.key)).sort((x, y) => x.s - y.s);
  const out = [];
  const bands = Math.max(1, Math.min(BANDS, count));
  for (let b = 0; b < bands; b++) {
    const lo = Math.floor((b * pool.length) / bands), hi = Math.floor(((b + 1) * pool.length) / bands);
    let band = pool.slice(lo, hi);
    const want = Math.floor(((b + 1) * count) / bands) - out.length;
    for (let k = 0; k < want; k++) {
      band = band.filter((it) => !used.has(it.key) && !it.rejected);
      if (!band.length) break;
      let cand = preferU1 && band.some((it) => it.m.U === 1) ? band.filter((it) => it.m.U === 1) : band;
      const refs = picked.concat(out);
      let best = null, bd = -1;
      if (!refs.length) best = cand[Math.floor(cand.length / 2)];
      else for (const it of cand) { const d = Math.min(...refs.map((q) => dist2(it.v, q.v))); if (d > bd) { bd = d; best = it; } }
      if (accept(best)) out.push(best); else k--;
    }
  }
  // 帯が足りなかった分は、残りから遠い順に
  while (out.length < count) {
    const rest = pool.filter((it) => !used.has(it.key) && !it.rejected);
    if (!rest.length) break;
    const refs = picked.concat(out);
    let best = rest[0], bd = -1;
    for (const it of rest) { const d = refs.length ? Math.min(...refs.map((q) => dist2(it.v, q.v))) : 0; if (d > bd) { bd = d; best = it; } }
    if (accept(best)) out.push(best);
  }
  return out;
}
// のこぎり型: 易しい順の 4 つ組 [x0 x1 x2 x3] を x1 x2 x3 x0 と並べる（3 面上がって 1 面下がる）
function saw(list) {
  const s = list.slice().sort((x, y) => x.s - y.s), out = [];
  for (let x = 0; x < s.length; x += 4) { const g = s.slice(x, x + 4); out.push(...(g.length === 4 ? [g[1], g[2], g[3], g[0]] : g)); }
  return out;
}
const lexMax = (list, f) => list.reduce((b, it) => { if (!b) return it; const u = f(it), v = f(b); for (let k = 0; k < u.length; k++) { if (u[k] !== v[k]) return u[k] > v[k] ? it : b; } return b; }, null);

const result = [];
CHAPTERS.forEach((ch, x) => {
  curRej.n = 0;
  const boxes = [...new Set([...strata[x].values()].flatMap((s) => s.items.map((it) => it.m.box)))].sort();
  const pool = [...strata[x].values()].flatMap((s) => s.items);
  for (const it of pool) { it.s = score(it.m, ch.hard); it.v = vec(it, ch, boxes, ch.recipes); }
  let order = [];
  const firstOf = (list) => {
    for (;;) {
      const free = list.filter((it) => !used.has(it.key) && !it.rejected);
      if (!free.length) return null;
      const it = lexMax(free, (q) => [-q.m.d, -q.m.marks, q.m.guess]);
      if (accept(it)) return it;
    }
  };
  if (ch.id === 'ch1') {
    for (const f of FIRST5) {
      let it = null;
      for (const d of f.d) {
        for (;;) {
          const free = pool.filter((q) => q.m.box === f.box && q.m.d === d && !used.has(q.key) && !q.rejected);
          if (!free.length) break;
          const c = lexMax(free, (q) => f.want(q.m, q.stage));
          if (accept(c)) { it = c; break; }
        }
        if (it) break;
      }
      if (!it) it = firstOf(pool.filter((q) => q.m.box === f.box));
      if (it) order.push(it);
    }
    for (const [box, k] of CH1_GROUPS) order.push(...saw(spread(pool.filter((q) => q.m.box === box), k, order, false)));
    if (order.length < ch.n) order.push(...saw(spread(pool, ch.n - order.length, order, false)));
  } else {
    const first = firstOf(pool);
    if (first) order.push(first, ...saw(spread(pool, ch.n - 1, [first], !!ch.hard)));
  }
  result.push({ ch, order, pool: poolN[x], kept: pool.length, rej: curRej.n });
});

// ---- 4. 書く ----
const json = readStages();
const mainIds = new Set(CHAPTERS.map((c) => c.id));
const oldId = new Map();
for (const c of json.chapters) if (mainIds.has(c.id)) for (const s of c.stages) oldId.set(canonKey(s), s.id);
let next = Number(nextId(json).slice(1));
const chapters = result.map(({ ch, order }) => ({
  id: ch.id, name: ch.id, label: ch.label, free: !!ch.free,
  stages: order.map((it) => {
    const id = oldId.get(it.key) || 's' + String(next++).padStart(4, '0');
    const { id: _drop, ...rest } = it.stage;
    return { id, ...rest };
  }),
}));
// 本編のあとに足した章（ch11「極」など、proto の付いていない章）はそのまま本編のすぐあとに残す
const extras = json.chapters.filter((c) => !mainIds.has(c.id) && !c.proto);
const protos = json.chapters.filter((c) => !mainIds.has(c.id) && c.proto);
if (!dry) writeStages({ chapters: [...chapters, ...extras, ...protos] }, outFile);

// ---- 5. 報告 ----
const q = (v, p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
const fmt = (n) => (Math.round(n * 1000) / 1000).toString();
const desc = (it) => `${it.r} ${it.m.box} ${it.m.start} d${it.m.d} U${it.m.U} guess ${it.m.guess} near ${it.m.near} 欲ばり${it.m.greedy ? '○' : '×'} rev ${it.m.rev} 印 ${it.m.marks} おとり ${it.m.decoys} 道 ${it.road.cells} 曲がり ${fmt(it.road.bend)} 点 ${fmt(it.s)}`;
const L = [];
L.push(`# select.mjs の結果（${new Date().toISOString().slice(0, 16)}）`, '');
L.push(`入力: ${files.join(', ')}`, '');
L.push(`- 読んだ行 ${stat.lines}（読めない ${stat.bad}）`);
L.push(`- (a) 左右で同じ（key が同じ）で省いた ${stat.dupKey}`);
L.push(`- どの章にも合わない ${stat.noChapter}（おとりありの面をふつうの章に、など）`);
L.push(`- (c) 難しさの特徴がほぼ同じで省いた ${stat.dupFeat}（同じ箱・始め・仕掛けの組・おとりの有無で、d steps marks rev greedy が同じ、guess と near の log10 の差が ${EPS} 未満）`);
L.push(`- 残り ${stat.kept}（${stat.lines - stat.bad} → ${stat.kept}）`);
L.push(`- (b) 選ぶときに、目指す形がほぼ同じ（違う立方体が ⌊体積×${SHAPE_FRAC}⌋ 以下。2×2×2〜2×3×3 は同じ形だけ）で道が ${ROAD_OVER} 以上重なる面として省いた ${shapeRejects}`);
L.push(`- 読む時間 ${(readMs / 1000).toFixed(1)} 秒、全体 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`, '');
L.push('| 章 | 表示 | 面 | ねらい | 足りない | 章に合う候補 | 取っておいた | (b) で省いた | 点 最小/25%/中央/75%/最大 | d 最小〜最大 | 箱 |', '|---|---|---|---|---|---|---|---|---|---|---|');
for (const { ch, order, pool, kept, rej } of result) {
  const s = order.map((it) => it.s).sort((x, y) => x - y), d = order.map((it) => it.m.d);
  const bx = {}; order.forEach((it) => { bx[it.m.box] = (bx[it.m.box] || 0) + 1; });
  L.push(`| ${ch.id} | ${ch.label} | ${order.length} | ${ch.n} | ${Math.max(0, ch.n - order.length) || ''} | ${pool} | ${kept} | ${rej} | ${s.length ? [0, 0.25, 0.5, 0.75, 1].map((p) => fmt(q(s, p))).join(' / ') : '-'} | ${d.length ? Math.min(...d) + '〜' + Math.max(...d) : '-'} | ${Object.entries(bx).map(([k, v]) => k + ':' + v).join(' ')} |`);
}
L.push('');
for (const { ch, order } of result) {
  if (!order.length) continue;
  L.push(`## ${ch.id} ${ch.label}`, '');
  L.push(`点の並び: ${order.map((it) => fmt(it.s)).join(' ')}`, '');
  const mid = Math.floor(order.length / 2);
  for (const [nm, k] of [['1', 0], [String(mid + 1), mid], [String(order.length), order.length - 1]]) L.push(`- ${nm} 面: ${desc(order[k])}`);
  if (ch.id === 'ch1') L.push(`- 最初の 5 面: ${order.slice(0, 5).map((it) => it.m.box + ' d' + it.m.d).join(' / ')}`);
  if (ch.hard) L.push(`- U=1 の面 ${order.filter((it) => it.m.U === 1).length} / ${order.length}、欲ばりで解けない面 ${order.filter((it) => !it.m.greedy).length}`);
  L.push('');
}
mkdirSync(join(ROOT, 'cand'), { recursive: true });
writeFileSync(join(ROOT, 'cand', 'select-report.md'), L.join('\n'));
const total = result.reduce((s, x) => s + x.order.length, 0);
console.log(`読んだ ${stat.lines} → (a) -${stat.dupKey} 章なし -${stat.noChapter} (c) -${stat.dupFeat} → ${stat.kept}、(b) -${shapeRejects}`);
for (const { ch, order } of result) console.log(`${ch.id.padEnd(4)} ${ch.label.padEnd(3)} ${order.length}/${ch.n}`);
console.log(`${total} 面${dry ? '（--dry なので書いていない）' : ' を書いた'}。${((Date.now() - t0) / 1000).toFixed(1)} 秒・報告 cand/select-report.md`);
