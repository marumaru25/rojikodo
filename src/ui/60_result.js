var TG = (typeof window!=='undefined'?window:globalThis).TG = (typeof window!=='undefined'?window:globalThis).TG || {};

/* U7 結果画面  TG.UI.show('result', {session})
 * 大見出し → 全員の手牌・中央・統計（「結果」タブ）／振り返りログ（「振り返り」タブ、パネル内スクロール）
 * 下部固定: もう一戦 / タイトルへ
 */
(function () {
  'use strict';
  TG.UI = TG.UI || {};

  function h() { return TG.UI.h.apply(null, arguments); }
  function snd(n) { try { if (TG.UI.sound && TG.UI.sound.play) TG.UI.sound.play(n); } catch (e) { /* noop */ } }
  function toast(t) { if (TG.UI.toast) TG.UI.toast(t); }

  function parseKey(k) {
    return String(k || '').split(',').filter(Boolean).map(function (s) { return { c: s.charAt(0), n: Number(s.slice(1)) }; });
  }
  function cardText(id) {
    var c = TG.Cards && TG.Cards.byId ? TG.Cards.byId(id) : null;
    return c ? c.text : ('カード' + id);
  }
  function answerText(cardId, param, ans) {
    if (TG.UI.answerText) return TG.UI.answerText(cardId, param, ans);
    return TG.Cards.formatAnswer(TG.Cards.byId(cardId), ans, param);
  }
  function handRow(hand, count) {
    if (TG.UI.handRow) return TG.UI.handRow(hand, { count: count, size: 's', showPos: false });
    return h('span', null, hand ? hand.map(TG.Tiles.label).join(' ') : '？');
  }

  // 「|」で区切った文節ごとに改行できるようにする（1文字だけ次の行に落ちない）
  function phrases(text) {
    return String(text || '').split('|').map(function (t) { return h('span', { class: 'res-ph' }, t); });
  }

  // 見出しと説明（viewer 目線）。「なぜ勝った／負けたか」を1行で
  function headline(view, session) {
    var r = view.result || { type: 'none', winners: [] };
    var me = session.viewerIdx ? session.viewerIdx() : 0;
    var personal = session.mode !== 'hotseat';
    var practice = session.mode === 'practice';
    var two = view.numPlayers === 2;
    var players = view.players || [];
    var log = view.log || [];
    var decls = log.filter(function (e) { return e.type === 'declare'; });
    var last = decls[decls.length - 1];
    var asks = log.filter(function (e) { return e.type === 'ask' && e.by === me; }).length;
    var name = function (i) { return players[i] ? players[i].name : '？'; };
    var san = function (i) { return name(i) + 'さん'; };

    if (r.type === 'win') {
      var w = r.winners[0];
      if (practice) {
        return { kind: w === me ? 'win' : 'lose', big: w === me ? '正解！' : '残念…',
          sub: w === me ? '質問 ' + asks + ' 回で当てました' : '答えを下で確認してみよう' };
      }
      if (two) {
        var o = 1 - w;
        // 先攻が当てたあと、後攻が最後のチャンスで外した
        var lc = w === view.firstPlayer && last && last.by === o && !last.correct;
        if (personal && w === me) return { kind: 'win', big: 'あなたの勝ち！',
          sub: lc ? '先に当てて、|' + san(o) + 'は|最後のチャンスで|外れました' : san(o) + 'の手を|ぴったり|当てました' };
        if (personal) return { kind: 'lose', big: '負け…',
          sub: lc ? san(w) + 'が先に当て、|あなたは|最後のチャンスで|外れました' : san(w) + 'が|先にあなたの手を|当てました' };
        return { kind: 'win', big: san(w) + 'の|勝ち！',
          sub: lc ? '先に当てて、|' + san(o) + 'は|最後のチャンスで|外れました' : san(o) + 'の手を|ぴったり|当てました' };
      }
      if (personal && w === me) return { kind: 'win', big: 'あなたの勝ち！', sub: '伏せたタイルを|ぴったり|当てました' };
      if (personal) return { kind: 'lose', big: '負け…',
        sub: players[me] && players[me].eliminated ? 'あなたの宣言は外れ（脱落）、|' + san(w) + 'が|伏せたタイルを|当てました' : san(w) + 'が|先に|伏せたタイルを|当てました' };
      return { kind: 'win', big: san(w) + 'の|勝ち！', sub: '伏せたタイルを|ぴったり|当てました' };
    }
    if (r.type === 'draw') {
      var allRight = decls.length >= 2 && decls.slice(-2).every(function (e) { return e.correct; });
      return { kind: 'draw', big: '引き分け', sub: allRight ? '2人とも正解！|後攻も|最後のチャンスで|当てました' : '質問カードが尽きて、|最後の宣言も|当たりませんでした' };
    }
    var allOut = players.length && players.every(function (p) { return p.eliminated; });
    return { kind: 'none', big: '勝者なし', sub: allOut ? '全員の宣言が|外れました' : '質問カードが尽きて、|だれも|当てられませんでした' };
  }

  // 宣言の結果（決め手）: だれが・何を宣言して・どこが違ったか
  function whyPanel(view, session) {
    var log = view.log || [];
    var players = view.players || [];
    var me = session.viewerIdx ? session.viewerIdx() : -1;
    var personal = session.mode !== 'hotseat';
    var two = view.numPlayers === 2;
    var decls = log.filter(function (e) { return e.type === 'declare'; });
    var box = h('div', { class: 'res-why' }, h('div', { class: 'res-why-title' }, '宣言の結果'));
    if (!decls.length) {
      box.appendChild(h('p', { class: 'res-why-none' }, 'だれも宣言しないまま、質問カードが尽きました'));
      return box;
    }
    decls.forEach(function (e) {
      var who = personal && e.by === me ? 'あなた' : (players[e.by] ? players[e.by].name : '？');
      var verdict = e.correct ? '⭕ 正解' : (two ? '❌ はずれ' : '❌ はずれ → 脱落');
      var item = h('div', { class: 'res-why-item' + (e.correct ? ' is-ok' : ' is-ng') },
        h('div', { class: 'res-why-head' },
          h('span', { class: 'res-why-who' }, who + 'の宣言'),
          h('span', { class: 'res-judge ' + (e.correct ? 'is-ok' : 'is-ng') }, verdict)));
      // 2人戦は宣言した並びが残っている → 1枚ずつ ○× を付ける
      var target = two && players[1 - e.by] ? players[1 - e.by].hand : null;
      if (e.guessKey && target) {
        var guess = parseKey(e.guessKey);
        var hit = 0;
        var row = h('div', { class: 'res-cmp' });
        guess.forEach(function (t, i) {
          var ok = target[i] && target[i].c === t.c && target[i].n === t.n;
          if (ok) hit++;
          row.appendChild(h('div', { class: 'res-cmp-cell' + (ok ? ' is-ok' : ' is-ng') },
            TG.UI.tile ? TG.UI.tile(t, { size: 's' }) : h('span', null, TG.Tiles.label(t)),
            h('span', { class: 'res-cmp-mark', 'aria-label': ok ? '合っている' : '違う' }, ok ? '○' : '×')));
        });
        item.appendChild(row);
        if (!e.correct) item.appendChild(h('div', { class: 'res-cmp-note' }, guess.length + '枚中 ' + hit + '枚が合っていました'));
      }
      box.appendChild(item);
    });
    return box;
  }

  function statsOf(view, i) {
    var q = 0, d = 0, ok = 0;
    (view.log || []).forEach(function (e) {
      if (e.by !== i) return;
      if (e.type === 'ask') q++;
      else if (e.type === 'declare') { d++; if (e.correct) ok++; }
    });
    return { q: q, d: d, ok: ok };
  }

  // ------------------------------------------------------------ 結果タブ
  function handsPanel(view, session) {
    var r = view.result || { winners: [] };
    var me = session.viewerIdx ? session.viewerIdx() : -1;
    var np = view.numPlayers;
    var count = np === 4 ? 4 : 5;
    var box = h('div', { class: 'res-hands' });
    if (view.center) {
      box.appendChild(h('div', { class: 'res-row res-center' },
        h('div', { class: 'res-who' }, h('span', { class: 'res-name' }, '伏せたタイル'), h('span', { class: 'res-tag is-win' }, '答え')),
        handRow(view.center, count)));
    }
    var personal = session.mode !== 'hotseat';
    var order = (view.players || []).map(function (p, i) { return i; });
    // 勝った人 → 自分 → ほか の順（大事な行を上に）
    function rank(i) { return (r.winners && r.winners.indexOf(i) >= 0) ? 0 : (i === me && personal) ? 1 : 2; }
    order.sort(function (a, b) { return rank(a) - rank(b) || a - b; });
    order.forEach(function (i) {
      var p = view.players[i];
      if (session.mode === 'practice' && i === me) return; // 練習では自分の手牌は関係ない
      var st = statsOf(view, i);
      var win = r.winners && r.winners.indexOf(i) >= 0;
      var tags = [];
      if (win) tags.push(h('span', { class: 'res-tag is-win' }, '👑 勝ち'));
      if (p.eliminated) tags.push(h('span', { class: 'res-tag is-out' }, '脱落'));
      if (p.isCPU) tags.push(h('span', { class: 'res-tag' }, 'CPU'));
      if (i === me && personal && p.name !== 'あなた') tags.push(h('span', { class: 'res-tag is-me' }, 'あなた'));
      // 2人戦: この手を当てるのはもう1人
      var cap = null;
      if (np === 2 && session.mode !== 'practice') {
        var o = 1 - i;
        cap = h('span', { class: 'res-cap' }, (personal && o === me ? 'あなた' : (view.players[o] ? view.players[o].name + 'さん' : '相手')) + 'が当てる手');
      }
      box.appendChild(h('div', { class: 'res-row' + (win ? ' is-win' : '') + (i === me && personal ? ' is-me' : '') },
        h('div', { class: 'res-who' },
          h('span', { class: 'res-name' }, p.name),
          tags,
          h('span', { class: 'res-stat' }, '質問' + st.q + '回' + (st.d ? '・宣言' + (st.ok ? '⭕' : '❌') : ''))),
        cap,
        handRow(p.hand, count)));
    });
    return box;
  }

  function fmtMs(ms) {
    var sec = Math.round(ms / 1000);
    return Math.floor(sec / 60) + '分' + (sec % 60) + '秒';
  }
  // 練習モードの記録（session.practiceStats() が正。無ければ null）
  function practiceStats(session) {
    try { return session.practiceStats ? session.practiceStats() : null; } catch (e) { return null; }
  }

  function summary(view, session) {
    var log = view.log || [];
    var asks = log.filter(function (e) { return e.type === 'ask'; }).length;
    var decls = log.filter(function (e) { return e.type === 'declare'; }).length;
    var items = [
      ['質問', asks + '回'],
      ['宣言', decls + '回']
    ];
    if (session.mode === 'practice') {
      var st = practiceStats(session);
      if (st && typeof st.ms === 'number') items.push(['時間', fmtMs(st.ms)]);
      if (st && st.newBest) items.push(['ベスト', '更新！']);
    }
    return h('div', { class: 'res-sum' }, items.map(function (it) {
      return h('div', { class: 'res-sum-item' }, h('span', { class: 'res-sum-k' }, it[0]), h('span', { class: 'res-sum-v' }, it[1]));
    }), h('span', { class: 'res-sum-cap' }, '（みんなの合計）'));
  }

  // 練習モード: 80_practice_extras のまとめ（無ければ従来の集計）
  function topSummary(view, session) {
    if (session.mode === 'practice' && typeof TG.UI.practiceSummary === 'function') {
      try { return TG.UI.practiceSummary(session); } catch (e) { /* 下の集計で代用 */ }
    }
    return summary(view, session);
  }

  // ------------------------------------------------------------ 振り返り
  function reviewPanel(view, session, timers) {
    var log = view.log || [];
    var players = view.players || [];
    var me = session.viewerIdx ? session.viewerIdx() : 0;
    var canSolve = !!(TG.Solver && TG.Solver.candidates && players[me] && players[me].hand);
    var target = view.numPlayers === 2 ? '相手の手' : '伏せたタイル';
    var box = h('div', { class: 'res-log' });
    if (!log.length) {
      box.appendChild(h('p', { class: 'res-empty' }, 'まだ記録がありません'));
      return box;
    }
    if (canSolve) {
      box.appendChild(h('p', { class: 'res-log-note' },
        (session.mode === 'hotseat' ? players[me].name + 'さん' : 'あなた') + 'から見た「' + target + '」の残り候補数も出しています'));
    }
    var slots = [];
    log.forEach(function (e, idx) {
      var who = players[e.by] ? players[e.by].name : '？';
      var cnt = canSolve ? h('span', { class: 'res-cnt is-wait' }, '計算中…') : null;
      slots.push(cnt);
      var body;
      if (e.type === 'ask') {
        var choice = (e.param != null && e.param !== '') ? h('span', { class: 'res-param' }, '「' + e.param + '」を選択') : null;
        var ans = Object.keys(e.answers || {}).map(function (k) {
          var pi = Number(k);
          return h('li', { class: 'res-ans' },
            h('span', { class: 'res-ans-who' }, players[pi] ? players[pi].name : '？'),
            h('span', { class: 'res-ans-v' }, answerText(e.cardId, e.param, e.answers[k])));
        });
        body = [
          h('div', { class: 'res-q' }, h('span', { class: 'res-q-text' }, cardText(e.cardId)), choice),
          h('ul', { class: 'res-anss' }, ans)
        ];
      } else {
        var guess = e.guessKey ? h('span', { class: 'res-guess' }, handRow(parseKey(e.guessKey), parseKey(e.guessKey).length)) : null;
        body = [h('div', { class: 'res-q' },
          h('span', { class: 'res-q-text' }, '宣言した'),
          h('span', { class: 'res-judge ' + (e.correct ? 'is-ok' : 'is-ng') }, e.correct ? '⭕ 正解' : '❌ はずれ')),
          guess];
      }
      box.appendChild(h('div', { class: 'res-entry is-' + e.type },
        h('div', { class: 'res-entry-head' },
          h('span', { class: 'res-no' }, String(idx + 1)),
          h('span', { class: 'res-by' }, who),
          cnt),
        body));
    });

    // 各手番のあとの残り候補数（重いので1件ずつ間をあけて計算）
    if (canSolve) {
      var i = 0;
      var step = function () {
        if (timers.dead || i >= log.length) return;
        var el = slots[i];
        try {
          var v = Object.assign({}, view, { log: log.slice(0, i + 1) });
          var c = TG.Solver.candidates(v, me);
          el.textContent = 'のこり ' + c.length + ' 通り';
          el.className = 'res-cnt' + (c.length === 1 ? ' is-one' : '');
        } catch (err) {
          el.textContent = '';
          el.className = 'res-cnt';
        }
        i++;
        timers.id = setTimeout(step, 0);
      };
      timers.id = setTimeout(step, 450); // 演出が落ち着いてから
    }
    return box;
  }

  // ------------------------------------------------------------ 画面
  TG.UI.register('result', {
    mount: function (root, params) {
      var session = params && params.session;
      if (!session) { TG.UI.show('home'); return; }
      var view = session.getView();
      var hl = headline(view, session);
      var tab = 'hands';
      var timers = { dead: false, id: 0 };
      var busy = false;
      var unsub = null;

      var tabBody = h('div', { class: 'res-body' });
      var handsEl = h('div', { class: 'res-pane' },
        session.mode === 'practice' ? topSummary(view, session) : null,
        session.mode === 'practice' ? null : whyPanel(view, session),
        handsPanel(view, session),
        session.mode === 'practice' ? null : topSummary(view, session));
      var reviewEl = null; // 開いたときに作る（計算もそこから）
      var tabBtns = {};

      function setTab(t) {
        tab = t;
        if (t === 'review' && !reviewEl) reviewEl = h('div', { class: 'res-pane' }, reviewPanel(view, session, timers));
        while (tabBody.firstChild) tabBody.removeChild(tabBody.firstChild);
        tabBody.appendChild(t === 'review' ? reviewEl : handsEl);
        tabBody.scrollTop = 0;
        Object.keys(tabBtns).forEach(function (k) {
          tabBtns[k].className = 'res-tab' + (k === t ? ' is-on' : '');
          tabBtns[k].setAttribute('aria-selected', k === t ? 'true' : 'false');
        });
      }
      function tb(id, label) {
        tabBtns[id] = h('button', { class: 'res-tab', type: 'button', role: 'tab', onclick: function () { if (tab !== id) { snd('tap'); setTab(id); } } }, label);
        return tabBtns[id];
      }

      // ゲーム画面へ（1回だけ）。hotseat は目隠し画面を先に出して、前の人に次の人の手牌を見せない
      var navigated = false;
      function isSession(x) { return !!(x && typeof x === 'object' && typeof x.getView === 'function'); }
      function goGame(next) {
        if (navigated || timers.dead) return;
        navigated = true;
        var s = isSession(next) ? next : session;
        var pp = null;
        try { pp = s.pendingPass ? s.pendingPass() : null; } catch (e) { pp = null; }
        if (pp && s.mode === 'hotseat') {
          TG.UI.show('pass', { name: pp.name, first: true, onReady: function () {
            if (s.ackPass) { try { s.ackPass(); } catch (e) { /* 何度呼んでも安全 */ } }
            TG.UI.show('game', { session: s });
          } });
          return;
        }
        TG.UI.show('game', { session: s });
      }
      function overNow() { try { var v = session.getView(); return v && v.phase === 'over'; } catch (e) { return true; } }
      function errText(err) { return err && err.message ? err.message : 'もう一戦を始められませんでした'; }

      // session.rematch() の戻り値（UI_CONTRACT）:
      //   cpu / hotseat（00_base）… undefined。同じ session を同期で作り直して 'update' を emit
      //   practice（10_modes）  … 新しい session（古い方は leave 済み）→ それで game を開く
      //   online（10_online）   … Promise。ホストはすぐ新しいゲーム、参加者はお願いするだけ（あとで 'update' が来る）
      function handle(res) {
        if (timers.dead || navigated) return;
        if (isSession(res)) return goGame(res);
        if (!overNow()) return goGame();
        busy = false;
        // 参加者には session が「ホストにお願いしました」を status で出すので、ここでは重ねない
        var waiting = false; try { waiting = session.mode === 'online' && !(session.isHost && session.isHost()); } catch (e) { waiting = false; }
        if (!waiting) toast('もう一戦を始められませんでした');
      }
      function rematch() {
        if (busy || navigated) return;
        busy = true;
        snd('tap');
        var r;
        try { r = session.rematch(); } catch (err) { busy = false; toast(errText(err)); return; }
        if (r && typeof r.then === 'function') {
          r.then(handle, function (err) {
            if (timers.dead) return;
            busy = false;
            toast(errText(err));
          });
          return;
        }
        handle(r);
      }
      function leave() {
        snd('tap');
        var App = TG.App;
        if (App && typeof App.goHome === 'function') {
          // main が持つ App.session も一緒に片付ける
          if (App.session !== session) { try { session.leave(); } catch (e) { /* noop */ } }
          App.goHome();
          return;
        }
        try { session.leave(); } catch (e) { /* noop */ }
        TG.UI.show('home');
      }

      if (session.subscribe) {
        unsub = session.subscribe(function (ev) {
          if (!ev || timers.dead) return;
          if (ev.type === 'status' && ev.text) toast(ev.text);
          if ((ev.type === 'update' || ev.type === 'pass') && !overNow()) goGame();  // オンラインで他の人が「もう一戦」した時も
        });
      }

      var head = h('header', { class: 'res-head is-' + hl.kind },
        h('div', { class: 'res-big' + (hl.big.replace(/\|/g, '').length > 7 ? ' is-long' : '') }, phrases(hl.big)),
        h('div', { class: 'res-sub' }, phrases(hl.sub)));

      var screen = h('div', { class: 'res-screen' },
        head,
        h('div', { class: 'res-tabs', role: 'tablist' }, tb('hands', '結果とみんなの手'), tb('review', '振り返り')),
        tabBody,
        h('footer', { class: 'res-foot' },
          h('button', { class: 'res-btn', type: 'button', onclick: leave }, 'タイトルへ'),
          h('button', { class: 'res-btn is-primary', type: 'button', onclick: rematch }, 'もう一戦')));
      root.appendChild(screen);
      setTab('hands');

      snd(hl.kind === 'win' ? 'win' : hl.kind === 'lose' ? 'lose' : 'answer');
      if (hl.kind === 'win' && TG.UI.fx && typeof TG.UI.fx.confetti === 'function') {
        try { TG.UI.fx.confetti(); } catch (e) { /* noop */ }
      }

      return function () {
        timers.dead = true;
        clearTimeout(timers.id);
        if (typeof unsub === 'function') unsub();
      };
    }
  });
})();
