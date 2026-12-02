// I9 ひとり推理練習モードのおまけ: TG.UI.practiceHud / practiceHint / practiceSummary / practiceStats
// 依存: TG.UI.h / modal / toast / sound.play（U2・U9）, TG.UI.questionCard（U4, 無ければ文字だけ）,
//       TG.Solver（bestQuestions / candidates / answerKey）, TG.Cards
// session 側にあれば使うもの（無くても動く）:
//   session.practiceStats() -> {questions, misses, ms, cleared, newBest}   ← 10_modes の正式API。あればこれを最優先
//   session.practiceBest() / TG.Session.practiceBest() -> {questions, ms} | null
//   session.getState().seed … 「もう一戦」（同じ session で作り直し）を見分けて記録をリセットする
var G = (typeof window !== 'undefined' ? window : globalThis); var TG = G.TG = G.TG || {};
(function () {
  'use strict';
  var UI = TG.UI = TG.UI || {};

  // つよいCPU（hard）が1人練習と同じ条件（相手は質問しない・2人戦5枚）で
  // 正解するまでに使った質問数の平均。scratch 外の node シミュレーション 500局で計測: 平均 4.11 / 中央値 4
  var HARD_AVG = 4.1;
  UI.practiceBaseline = HARD_AVG;

  // ---------------------------------------------------------------- 記録の保管（session ごと）
  var store = (typeof WeakMap === 'function') ? new WeakMap() : null;
  function snd(n) { try { if (UI.sound && UI.sound.play) UI.sound.play(n); else if (UI.playSound) UI.playSound(n); } catch (e) { /* 音は無くてよい */ } }
  function sessStats(session) {
    try { return (session && typeof session.practiceStats === 'function') ? session.practiceStats() : null; } catch (e) { return null; }
  }
  // 1ゲームを見分ける印（rematch で同じ session が作り直されると変わる）
  function gameMark(session) {
    try {
      if (typeof session.getState === 'function') { var st = session.getState(); if (st && st.seed != null) return 'seed:' + st.seed; }
    } catch (e) { /* 下で代用 */ }
    return null;
  }
  function newRec(session) {
    var r = { start: null, end: null, hints: 0, bestAtStart: undefined, hintCache: null, mark: gameMark(session), logLen: 0 };
    r.start = typeof session.practiceStartedAt === 'number' ? session.practiceStartedAt : Date.now();
    r.bestAtStart = readBest(session);   // 「今回でベスト更新したか」の比較用に、始めた時点のベストを覚えておく
    var v0 = safeView(session);
    // HUD を出さずに結果画面で初めて呼ばれた場合: 開始時刻もベストも「あと」の値なので信用しない
    r.late = !!(v0 && v0.phase === 'over');
    if (r.late && typeof session.practiceStartedAt !== 'number' && !sessStats(session)) r.noTime = true;
    r.logLen = v0 && v0.log ? v0.log.length : 0;
    return r;
  }
  function rec(session) {
    if (!session || typeof session !== 'object') return { start: Date.now(), hints: 0 };
    var r = store ? store.get(session) : session.__pxRec;
    if (r) {
      // 「もう一戦」で同じ session が新しいゲームになったら記録をリセット
      var m = gameMark(session), v = safeView(session), len = v && v.log ? v.log.length : 0;
      var renewed = (m !== null && r.mark !== null) ? m !== r.mark : len < r.logLen;
      if (renewed) r = null; else r.logLen = len;
    }
    if (!r) {
      r = newRec(session);
      if (store) store.set(session, r); else session.__pxRec = r;
    }
    return r;
  }

  function normBest(b) {
    if (!b || typeof b !== 'object') return null;
    var q = num(b.questions, num(b.q, num(b.asks, null)));
    var ms = num(b.ms, num(b.timeMs, num(b.time, null)));
    if (q === null) return null;
    return { questions: q, ms: ms, hints: num(b.hints, null) };
  }
  function num(v, d) { return (typeof v === 'number' && isFinite(v)) ? v : d; }
  function readBest(session) {
    try {
      if (session && typeof session.practiceBest === 'function') return normBest(session.practiceBest());
      if (TG.Session && typeof TG.Session.practiceBest === 'function') return normBest(TG.Session.practiceBest());
    } catch (e) { /* 読めなくても練習はできる */ }
    return null;
  }

  function safeView(session) {
    try { return session.getView(); } catch (e) { return null; }
  }
  function viewerOf(session) {
    try { return session.viewerIdx(); } catch (e) { return 0; }
  }

  // ---------------------------------------------------------------- いまの成績
  function stats(session) {
    var r = rec(session);
    var v = safeView(session);
    var me = viewerOf(session);
    var q = 0, wrong = 0, solved = false, over = false;
    if (v) {
      (v.log || []).forEach(function (e) {
        if (!e || e.by !== me) return;
        if (e.type === 'ask') q++;
        else if (e.type === 'declare' && e.correct === false) wrong++;
      });
      over = v.phase === 'over';
      solved = !!(v.result && v.result.winners && v.result.winners.indexOf(me) >= 0) ||
               (v.log || []).some(function (e) { return e && e.type === 'declare' && e.by === me && e.correct; });
    }
    if (over && r.end === null) r.end = Date.now();
    var ms = (r.end !== null ? r.end : Date.now()) - r.start;
    if (r.noTime && typeof session.practiceElapsedMs === 'number') ms = session.practiceElapsedMs;
    else if (r.noTime) ms = null;
    var out = { questions: q, wrongDeclares: wrong, hints: r.hints, ms: ms === null ? null : Math.max(0, ms), over: over, solved: solved, newBest: null };
    // session の記録（10_modes の practiceStats）があればそれを正とする（保存されたベストと表示を一致させる）
    var ss = sessStats(session);
    if (ss) {
      if (typeof ss.questions === 'number') out.questions = ss.questions;
      if (typeof ss.misses === 'number') out.wrongDeclares = ss.misses;
      if (typeof ss.ms === 'number') out.ms = Math.max(0, ss.ms);
      if (typeof ss.cleared === 'boolean' && over) out.solved = ss.cleared;
      if (typeof ss.newBest === 'boolean') out.newBest = ss.newBest;
    }
    return out;
  }
  UI.practiceStats = stats;   // {questions, ms, hints, wrongDeclares, solved, over, newBest}（session.practiceStats があればその値）

  function fmtTime(ms) {
    if (ms === null || ms === undefined) return '—';
    var s = Math.floor((ms || 0) / 1000);
    var m = Math.floor(s / 60); s = s % 60;
    if (m >= 60) return Math.floor(m / 60) + '時間' + (m % 60) + '分';
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function fmtBest(b) {
    if (!b) return null;
    return b.questions + '問' + (b.ms !== null && b.ms !== undefined ? '・' + fmtTime(b.ms) : '');
  }
  // 少ない質問数が上、同じなら速いほうが上
  function better(a, b) {
    if (!b) return true;
    if (a.questions !== b.questions) return a.questions < b.questions;
    if (b.ms === null || a.ms === null) return false;
    return a.ms < b.ms;
  }

  // ---------------------------------------------------------------- HUD
  UI.practiceHud = function (session) {
    var h = UI.h;
    var r = rec(session);
    var qEl = h('b', { class: 'px-hud-num px-hud-q' }, '0');
    var tEl = h('b', { class: 'px-hud-num px-hud-time' }, '0:00');
    var hEl = h('b', { class: 'px-hud-num' }, '0');
    var best = r.bestAtStart;
    var bestEl = h('span', { class: 'px-hud-best' + (best ? '' : ' px-hud-best-none') },
      best ? ['🏆 ', h('span', { class: 'px-hud-best-lbl' }, 'ベスト'), ' ', fmtBest(best)] : '🏆 はじめての記録に挑戦！');

    var hintBtn = h('button', {
      type: 'button', class: 'px-hud-hint', 'aria-label': 'ヒントを見る（いちばん役に立つ質問を教えます）',
      onclick: function () { UI.practiceHint(session); }
    }, '💡', h('span', null, 'ヒント'));

    var el = h('div', { class: 'px-hud', role: 'status', 'aria-live': 'off' },
      h('div', { class: 'px-hud-stats' },
        h('span', { class: 'px-hud-item' }, h('span', { class: 'px-hud-lbl' }, '質問'), qEl, h('span', { class: 'px-hud-unit' }, '回')),
        h('span', { class: 'px-hud-item' }, h('span', { class: 'px-hud-lbl' }, '⏱'), tEl),
        h('span', { class: 'px-hud-item' }, h('span', { class: 'px-hud-lbl' }, 'ヒント'), hEl, h('span', { class: 'px-hud-unit' }, '回')),
        bestEl),
      hintBtn);

    var lastQ = -1;
    function render() {
      var s = stats(session);
      if (s.questions !== lastQ) {
        if (lastQ >= 0) { qEl.classList.remove('px-bump'); void qEl.offsetWidth; qEl.classList.add('px-bump'); }
        lastQ = s.questions;
        qEl.textContent = String(s.questions);
        // ベストの質問数に並んだ・超えたら色で知らせる
        el.classList.toggle('px-hud-over', !!(best && s.questions > best.questions));
      }
      tEl.textContent = fmtTime(s.ms);
      hEl.textContent = String(s.hints);
      hintBtn.disabled = s.over;
      return s;
    }
    render();

    var unsub = null, timer = null, started = false;
    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
      if (typeof unsub === 'function') { try { unsub(); } catch (e) { /* 無視 */ } }
      unsub = null;
    }
    try {
      if (session && typeof session.subscribe === 'function') {
        unsub = session.subscribe(function () { r.hintCache = null; render(); });
      }
    } catch (e) { unsub = null; }
    timer = setInterval(function () {
      // 画面から外れたら自分で後片付け（U6 の unmount を待たなくても漏れない）
      if (!el.isConnected) { if (started) stop(); return; }
      started = true;
      var s = render();
      if (s.over) stop();
    }, 500);
    el.pxDestroy = stop;
    return el;
  };

  // ---------------------------------------------------------------- ヒント
  function getCands(session) {
    var c = null;
    try { c = session.candidates(); } catch (e) { c = null; }
    if (c && c.length) return c;
    var v = safeView(session);
    if (!v || !TG.Solver) return null;
    try { return TG.Solver.candidates(v, viewerOf(session)); } catch (e) { return null; }
  }
  function totalW(cands) {
    var t = 0; for (var i = 0; i < cands.length; i++) t += (cands[i].weight == null ? 1 : cands[i].weight); return t;
  }
  // 質問したあと、平均して何通りまで減るか（答えごとの重みの二乗和 / 全体）
  // 返り値: {left: 平均の残り, kinds: 答えの種類数, worst: いちばん残る場合, best: いちばん減る場合}
  function spread(cands, cardId, param) {
    var card = TG.Cards && TG.Cards.byId(cardId);
    if (!card) return null;
    var groups = {}, tot = 0;
    for (var i = 0; i < cands.length; i++) {
      var w = cands[i].weight == null ? 1 : cands[i].weight, a;
      try { a = card.answer(cands[i].hand, param); } catch (e) { a = '?'; }
      var k = (TG.Solver && TG.Solver.answerKey) ? TG.Solver.answerKey(a) : JSON.stringify(a);
      groups[k] = (groups[k] || 0) + w; tot += w;
    }
    if (!tot) return null;
    var s = 0, keys = Object.keys(groups), worst = 0, best = Infinity;
    keys.forEach(function (k) { s += groups[k] * groups[k]; if (groups[k] > worst) worst = groups[k]; if (groups[k] < best) best = groups[k]; });
    return { left: s / tot, kinds: keys.length, worst: worst, best: best };
  }
  function expectedLeft(cands, cardId, param) { var r = spread(cands, cardId, param); return r ? r.left : null; }
  function paramText(card, param) {
    if (!card || !card.choice || param == null) return null;
    return '数字は「' + param + '」をえらんで聞く';
  }
  function stars(bits, maxBits) {
    var n = maxBits > 0 ? Math.max(1, Math.round(bits / maxBits * 5)) : 1;
    if (bits <= 0.001) n = 0;
    return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
  }
  function fmtN(x) { var n = Number(x); return (isFinite(n) && n >= 1000) ? n.toLocaleString('ja-JP') : String(x); }
  function roundLeft(x) {
    if (x === null) return '?';
    return x < 10 ? (Math.round(x * 10) / 10).toString() : String(Math.round(x));
  }

  // 「なぜこのカードがいいのか」をやさしい言葉で
  function whyText(top, total, second) {
    var out = [], sp = top.sp;
    var ratio = (top.left > 0) ? total / top.left : 0;
    var rt = ratio >= 1.5 ? '（平均で約' + (ratio >= 10 ? Math.round(ratio) : Math.round(ratio * 10) / 10) + '分の1に）' : '';
    if (sp && sp.kinds > 2) out.push('答えが ' + sp.kinds + ' 種類に分かれるので、どの答えが返ってきても候補がしっかり減る' + rt + '。');
    else if (sp && sp.kinds === 2) out.push('答えは2通りだけど、ちょうど半分くらいに分かれるので候補がよく減る' + rt + '。');
    else out.push('どの質問もあまり絞れない場面。その中でこれが一番まし。');
    if (second && second.left !== null && top.left !== null && second.left > top.left * 1.1) out.push('下の2位・3位より、のこる候補が少なくなるよ。');
    else if (second) out.push('2位もほぼ同じくらい効くので、どちらを聞いてもOK。');
    return out;
  }

  function computeHint(session) {
    var v = safeView(session);
    if (!v) return { error: 'いまはヒントを出せません' };
    var cands = getCands(session);
    if (!cands || !cands.length) return { error: '候補を計算できませんでした' };
    var total = totalW(cands);
    var field = (v.field || []).slice();
    if (total <= 1 || cands.length === 1) return { solved: true, cands: cands };
    if (!field.length) return { noField: true, total: total };
    var list = [];
    try { list = TG.Solver.bestQuestions(cands, field, v.numPlayers) || []; } catch (e) { list = []; }
    list = list.filter(function (q) { return field.indexOf(q.cardId) >= 0; });
    if (!list.length) return { error: 'ヒントを計算できませんでした' };
    list.forEach(function (q) { var sp = spread(cands, q.cardId, q.param); q.left = sp ? sp.left : null; q.sp = sp; });
    return { list: list, total: total, maxBits: list[0].bits };
  }

  UI.practiceHint = function (session, opts) {
    opts = opts || {};
    var h = UI.h;
    var s0 = stats(session);
    if (s0.over) { UI.toast && UI.toast('このゲームはもう終わっています'); return function () {}; }
    var res;
    try { res = computeHint(session); } catch (e) { res = { error: 'ヒントを計算できませんでした' }; }
    if (res.error) { UI.toast && UI.toast(res.error); return function () {}; }

    var r = rec(session);
    r.hints++;
    try { if (typeof session.onPracticeHint === 'function') session.onPracticeHint(r.hints); } catch (e) { /* 無視 */ }
    snd('tap');

    var body, actions;
    if (res.solved) {
      body = h('div', { class: 'px-hint' },
        h('div', { class: 'px-hint-big' }, '🎯'),
        h('p', { class: 'px-hint-lead' }, 'もう答えは ', h('b', null, '1通り'), ' にしぼれています！'),
        h('p', { class: 'px-hint-sub' }, 'メモ帳を見て「宣言する！」で当ててみよう。'));
      actions = [{ label: 'わかった', primary: true }];
    } else if (res.noField) {
      body = h('div', { class: 'px-hint' },
        h('p', { class: 'px-hint-lead' }, '質問カードがもうありません。'),
        h('p', { class: 'px-hint-sub' }, 'のこり候補は ', h('b', null, String(res.total)), ' 通り。いちばんありそうな並びで宣言してみよう。'));
      actions = [{ label: 'わかった', primary: true }];
    } else {
      var top = res.list[0];
      var card = TG.Cards.byId(top.cardId);
      var pt = paramText(card, top.param);
      var others = [];
      var seen = {}; seen[top.cardId + ':' + top.param] = 1;
      for (var i = 1; i < res.list.length && others.length < 2; i++) {
        var q = res.list[i], key = q.cardId + ':' + q.param;
        if (seen[key]) continue; seen[key] = 1;
        others.push(q);
      }
      var cardNode = UI.questionCard ? UI.questionCard(top.cardId, { compact: true })
                                     : h('div', { class: 'px-hint-cardtext' }, card ? card.text : ('#' + top.cardId));
      var why = whyText(top, res.total, others[0]);
      body = h('div', { class: 'px-hint' },
        h('p', { class: 'px-hint-lead' }, 'いちばんよく効く質問はこれ！'),
        h('div', { class: 'px-hint-card' }, cardNode),
        pt ? h('div', { class: 'px-hint-param' }, '👉 ', pt) : null,
        h('div', { class: 'px-hint-meter' },
          h('div', { class: 'px-hint-row' }, h('span', null, 'いまの残り候補'), h('b', null, fmtN(res.total) + ' 通り')),
          h('div', { class: 'px-hint-row px-hint-row-arrow' }, h('span', null, '↓ これを聞くと'), h('b', null, 'だいたい ' + fmtN(roundLeft(top.left)) + ' 通り'))),
        h('div', { class: 'px-hint-why' },
          h('div', { class: 'px-hint-why-ttl' }, '🤔 なぜこのカード？'),
          why.map(function (t) { return h('p', null, t); })),
        others.length ? h('div', { class: 'px-hint-others' },
          h('div', { class: 'px-hint-others-ttl' }, 'ほかによく効く質問'),
          others.map(function (q, idx) {
            var c = TG.Cards.byId(q.cardId);
            return h('div', { class: 'px-hint-other' },
              h('span', { class: 'px-hint-rank' }, (idx + 2) + '位'),
              h('span', { class: 'px-hint-otext' }, (c ? c.text : '#' + q.cardId) + (c && c.choice && q.param != null ? '（' + q.param + '）' : '')),
              h('span', { class: 'px-hint-oleft' }, 'だいたい' + roundLeft(q.left) + '通り'));
          })) : null,
        h('p', { class: 'px-hint-note' }, 'ヒントの回数も記録に残ります（' + r.hints + '回目）'));

      var canAsk = false;
      try { canAsk = session.isMyTurn() && typeof session.act === 'function'; } catch (e) { canAsk = false; }
      actions = [{ label: 'じぶんで選ぶ' }];
      if (canAsk && opts.askButton !== false) {
        actions.push({
          label: 'これを聞く', primary: true,
          onClick: function () {
            var a = { type: 'ask', by: viewerOf(session), cardId: top.cardId };
            if (card && card.choice && top.param != null) a.param = top.param;
            snd('ask');
            Promise.resolve().then(function () { return session.act(a); })
              .catch(function (e) { UI.toast && UI.toast((e && e.message) || '質問できませんでした'); });
          }
        });
      } else {
        actions[0] = { label: 'わかった', primary: true };
      }
    }
    return UI.modal({ title: '💡 ヒント', body: body, actions: actions, className: 'px-hint-modal' });
  };

  // ---------------------------------------------------------------- 結果のまとめ
  UI.practiceSummary = function (session) {
    var h = UI.h;
    var r = rec(session);
    var s = stats(session);
    var prev = r.late ? null : r.bestAtStart;   // 始めた時点のベスト
    var nowBest = readBest(session);     // session が保存したあとのベスト
    var isNew = false;
    if (s.solved) {
      if (typeof s.newBest === 'boolean') isNew = s.newBest;
      else if (typeof session.practiceIsNewBest === 'boolean') isNew = session.practiceIsNewBest;
      else if (!r.late) isNew = better(s, prev);
      else isNew = !nowBest || (nowBest.questions === s.questions && (nowBest.ms === null || s.ms === null || Math.abs(nowBest.ms - s.ms) < 1500));
    }
    var shownBest = isNew ? { questions: s.questions, ms: s.ms } : (nowBest || prev || null);
    if (shownBest && shownBest.ms === undefined) shownBest.ms = null;

    var baseline = typeof UI.practiceBaseline === 'number' ? UI.practiceBaseline : HARD_AVG;
    var grade;
    if (!s.solved) grade = { icon: '🌙', text: '今回は当てられなかった…', sub: 'ヒントを使いながら、もう一度やってみよう！' };
    else if (s.questions < baseline - 0.6) grade = { icon: '🕵️', text: '名探偵！', sub: 'つよいCPUより少ない質問で当てました' };
    else if (s.questions <= Math.ceil(baseline)) grade = { icon: '🔍', text: 'つよいCPUと互角！', sub: 'かなりの推理力です' };
    else if (s.questions <= baseline + 3) grade = { icon: '📝', text: 'いい推理！', sub: 'あと ' + (s.questions - Math.ceil(baseline)) + ' 問へらせると、つよいCPU並み' };
    else grade = { icon: '🌱', text: '当てられた！', sub: '💡ヒントで「よく効く質問」をおぼえると早くなるよ' };

    // 比較バー（最大値に合わせて長さを決める）
    var maxQ = Math.max(s.questions, Math.ceil(baseline), 1);
    function bar(label, val, cls, text) {
      return h('div', { class: 'px-sum-bar ' + cls },
        h('span', { class: 'px-sum-bar-lbl' }, label),
        h('span', { class: 'px-sum-bar-track' },
          h('span', { class: 'px-sum-bar-fill', style: { width: Math.max(6, Math.round(val / maxQ * 100)) + '%' } })),
        h('span', { class: 'px-sum-bar-val' }, text));
    }

    return h('div', { class: 'px-sum' + (isNew ? ' px-sum-new' : '') },
      isNew ? h('div', { class: 'px-sum-newbest', role: 'status' }, '🎉 ベスト更新！ 🎉') : null,
      h('div', { class: 'px-sum-grade' },
        h('span', { class: 'px-sum-grade-icon', 'aria-hidden': 'true' }, grade.icon),
        h('span', { class: 'px-sum-grade-txt' }, h('b', null, grade.text), h('small', null, grade.sub))),
      h('div', { class: 'px-sum-stats' },
        cell('質問', s.questions + '回'),
        cell('時間', fmtTime(s.ms)),
        cell('ヒント', s.hints + '回'),
        cell('外れ宣言', s.wrongDeclares + '回')),
      s.solved ? h('div', { class: 'px-sum-compare' },
        bar('あなた', s.questions, 'px-sum-bar-me', s.questions + '問'),
        bar('つよいCPU', baseline, 'px-sum-bar-cpu', '平均 ' + baseline + '問')) : null,
      h('div', { class: 'px-sum-best' },
        '🏆 ベスト: ', shownBest ? h('b', null, fmtBest(shownBest)) : h('span', null, 'まだありません')));

    function cell(lbl, val) {
      return h('div', { class: 'px-sum-cell' }, h('span', { class: 'px-sum-cell-lbl' }, lbl), h('b', { class: 'px-sum-cell-val' }, val));
    }
  };
})();
