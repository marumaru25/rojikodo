#!/usr/bin/env node
// CPU同士の自動対戦で TG.AI を評価する。 node tests/arena.js [--n2 300] [--n34 100] [--mirror] [--seed 1]
'use strict';
const path = require('path');
const fs = require('fs');

const args = process.argv.slice(2);
function opt(name, def) {
  const i = args.indexOf('--' + name);
  if (i < 0) return def;
  const v = args[i + 1];
  return (v === undefined || v.startsWith('--')) ? true : (isNaN(+v) ? v : +v);
}
const N2 = opt('n2', 300), N34 = opt('n34', 100), MIRROR = !!opt('mirror', false);
const BASE_SEED = opt('seed', 1);
const MAX_ACTIONS = 300;          // これを超えたら無限ループ扱い
const SLOW_MS = 150;              // 1手150ms以内（最悪値）

// ---- 依存読み込み ----
const SRC = path.join(__dirname, '..', 'src', 'engine');
const FILES = ['tiles', 'cards', 'game', 'solver', 'solver_multi', 'ai'];
for (const f of FILES) {
  const p = path.join(SRC, f + '.js');
  if (!fs.existsSync(p)) { console.error('missing: ' + p); process.exit(2); }
}
globalThis.TG = globalThis.TG || {};
for (const f of FILES) {
  require(path.join(SRC, f + '.js'));
}
const TG = globalThis.TG;
for (const k of ['Tiles', 'Cards', 'Game', 'Solver', 'SolverMulti', 'AI'])
  if (!TG[k]) { console.error('TG.' + k + ' が未定義'); process.exit(2); }

const now = () => Number(process.hrtime.bigint()) / 1e6;
const LV = ['easy', 'normal', 'hard'];

function newStats() {
  return { decisions: 0, totalMs: 0, maxMs: 0, slow: 0, asks: 0, declares: 0, wrongDeclares: 0,
           solveAsks: [] /* 正解宣言までに自分が使った質問数 */ };
}
const levelStats = {}; for (const l of LV) levelStats[l] = newStats();
const errors = []; // {where, msg}

// 1ゲーム実行。levels[i] = 座席 i のレベル
function playGame(levels, seed) {
  const n = levels.length;
  const players = levels.map((lv, i) => ({ name: 'P' + i + '(' + lv + ')', isCPU: true, cpuLevel: lv }));
  let state;
  try { state = TG.Game.create({ numPlayers: n, players, seed }); }
  catch (e) { errors.push({ where: 'create seed=' + seed, msg: String(e && e.stack || e) }); return { error: true }; }
  const first = state.firstPlayer != null ? state.firstPlayer : state.turn;
  const asksBy = new Array(n).fill(0);
  let actions = 0;
  while (state.phase !== 'over') {
    if (actions >= MAX_ACTIONS) return { loop: true, actions, first, levels };
    const p = state.turn, lv = levels[p], st = levelStats[lv];
    let action, t0, dt;
    try {
      const view = TG.Game.viewFor(state, p);
      t0 = now();
      action = TG.AI.decide(view, p, lv);
      dt = now() - t0;
      if (!action) throw new Error('decide が null/undefined を返した (phase=' + state.phase + ')');
    } catch (e) {
      errors.push({ where: `decide lv=${lv} seed=${seed} n=${n} act=${actions}`, msg: String(e && e.stack || e) });
      return { error: true, actions, first, levels };
    }
    st.decisions++; st.totalMs += dt; if (dt > st.maxMs) st.maxMs = dt; if (dt > SLOW_MS) st.slow++;
    try { state = TG.Game.apply(state, action); }
    catch (e) {
      errors.push({ where: `apply lv=${lv} seed=${seed} n=${n} act=${actions} action=${JSON.stringify(action)}`, msg: String(e && e.stack || e) });
      return { error: true, actions, first, levels };
    }
    actions++;
    if (action.type === 'ask') { st.asks++; asksBy[p]++; }
    else if (action.type === 'declare') {
      st.declares++;
      const last = state.log[state.log.length - 1];
      const correct = last && last.type === 'declare' ? !!last.correct : null;
      if (correct === false) st.wrongDeclares++;
      if (correct === true) st.solveAsks.push(asksBy[p]);
    }
  }
  return { result: state.result, actions, first, levels, asksBy };
}

const pct = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '-';
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const out = [];
const log = s => { console.log(s); out.push(s); };

// ---- 2人戦 ----
const pairs = [['easy', 'normal'], ['easy', 'hard'], ['normal', 'hard']];
if (MIRROR) pairs.push(['easy', 'easy'], ['normal', 'normal'], ['hard', 'hard']);
log(`# 2人戦 各${N2}戦（同じ配牌・同じ先攻席で座席を入替した2局1組）`);
log('| 対戦 A vs B | A勝 | B勝 | 引分 | 先攻勝率 | 平均手数 | 無限ループ | 例外 |');
log('|---|---|---|---|---|---|---|---|');
const summary2 = [];
let seedCtr = BASE_SEED * 100000;
for (const [A, B] of pairs) {
  let aW = 0, bW = 0, draw = 0, firstW = 0, decided = 0, loops = 0, errs = 0; const acts = [];
  for (let g = 0; g < N2; g++) {
    const swap = g % 2 === 1;
    const levels = swap ? [B, A] : [A, B];
    const r = playGame(levels, seedCtr + (g >> 1)); // 同じ配牌で座席を入替
    if (r.loop) { loops++; continue; }
    if (r.error) { errs++; continue; }
    acts.push(r.actions);
    const res = r.result || {};
    if (res.type === 'win' && res.winners && res.winners.length === 1) {
      const w = res.winners[0]; decided++;
      const aSeat = swap ? 1 : 0;
      if (w === aSeat) aW++; else bW++;
      if (w === r.first) firstW++;
    } else draw++;
  }
  seedCtr += N2;
  const done = aW + bW + draw;
  summary2.push({ A, B, aW, bW, draw, done });
  log(`| ${A} vs ${B} | ${pct(aW, done)} | ${pct(bW, done)} | ${pct(draw, done)} | ${pct(firstW, decided)} | ${avg(acts).toFixed(1)} | ${loops} | ${errs} |`);
}

// ---- 3人・4人戦 ----
const multi = [
  { n: 3, lineup: ['easy', 'normal', 'hard'] },
  { n: 4, lineup: ['easy', 'normal', 'hard', 'hard'] },
  { n: 3, lineup: ['normal', 'normal', 'hard'] },
  { n: 4, lineup: ['easy', 'easy', 'normal', 'normal'] },
];
for (const { n, lineup } of multi) {
  log('');
  log(`# ${n}人戦 ${N34}戦（${lineup.join('/')}、座席ローテーション）`);
  const winsBy = {}; for (const l of LV) winsBy[l] = 0;
  let none = 0, loops = 0, errs = 0, done = 0; const acts = [];
  for (let g = 0; g < N34; g++) {
    const k = g % n;
    const levels = lineup.slice(k).concat(lineup.slice(0, k));
    const r = playGame(levels, ++seedCtr);
    if (r.loop) { loops++; continue; }
    if (r.error) { errs++; continue; }
    done++; acts.push(r.actions);
    const res = r.result || {};
    if (res.type === 'win' && res.winners && res.winners.length) for (const w of res.winners) winsBy[levels[w]]++;
    else none++;
  }
  const seats = {}; for (const l of lineup) seats[l] = (seats[l] || 0) + 1;
  log('| レベル | 席数 | 勝利 | 勝率(1席あたり) |');
  log('|---|---|---|---|');
  for (const l of LV) log(`| ${l} | ${seats[l] || 0} | ${winsBy[l]} | ${pct(winsBy[l] / (seats[l] || 1), done)} |`);
  log(`勝者なし: ${pct(none, done)} / 平均手数: ${avg(acts).toFixed(1)} / 無限ループ: ${loops} / 例外: ${errs}`);
}

// ---- レベル別 ----
log('');
log('# レベル別（全対戦合算）');
log('| レベル | 判断回数 | 平均ms | 最大ms | >150ms | 宣言 | 外れ宣言 | 正解時の自分の質問数 平均 (中央値, 最大) |');
log('|---|---|---|---|---|---|---|---|');
for (const l of LV) {
  const s = levelStats[l]; const sa = s.solveAsks.slice().sort((a, b) => a - b);
  const med = sa.length ? sa[sa.length >> 1] : NaN;
  log(`| ${l} | ${s.decisions} | ${(s.totalMs / (s.decisions || 1)).toFixed(2)} | ${s.maxMs.toFixed(1)} | ${s.slow} | ${s.declares} | ${s.wrongDeclares} | ${avg(sa).toFixed(2)} (${med}, ${sa.length ? sa[sa.length - 1] : '-'}) n=${sa.length} |`);
}

// ---- 例外 ----
log('');
log(`# 例外 ${errors.length}件`);
const uniq = new Map();
for (const e of errors) { const k = e.msg.split('\n')[0]; if (!uniq.has(k)) uniq.set(k, e); }
for (const [k, e] of uniq) log(`- ${k}  (${e.where})\n  ${e.msg.split('\n').slice(1, 3).join(' / ').trim()}`);

// ---- 自動チェック ----
log('');
log('# 自動チェック');
const warn = [];
for (const s of summary2) {
  const ia = LV.indexOf(s.A), ib = LV.indexOf(s.B);
  if (ia < ib && s.aW > s.bW) warn.push(`序列逆転: ${s.A} が ${s.B} に勝ち越し (${s.aW}-${s.bW})`);
}
const hs = levelStats.hard.solveAsks;
if (hs.length && (avg(hs) < 2 || avg(hs) > 9)) warn.push(`hard の正解までの質問数 ${avg(hs).toFixed(2)} が目安6〜9の範囲外`);
for (const l of LV) if (levelStats[l].maxMs > SLOW_MS) warn.push(`${l}: 最大思考時間 ${levelStats[l].maxMs.toFixed(0)}ms > ${SLOW_MS}ms`);
if (errors.length) warn.push(`例外 ${errors.length}件`);
log(warn.length ? warn.map(w => '- ' + w).join('\n') : '- 問題なし');

if (opt('out', null)) fs.writeFileSync(opt('out'), out.join('\n') + '\n');
process.exitCode = errors.length ? 1 : 0;
