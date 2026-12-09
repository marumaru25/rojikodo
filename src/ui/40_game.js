/* 40_game.js — ゲーム画面（U6）
 * TG.UI.register('game', { mount(root, {session}) })
 * スマホ: 上部バー / ヒント / 相手 / (中央) / [場|メモ|ログ] / 自分の手 / 宣言 / タブ
 * PC(>=760px): 左=手牌・場・宣言、右=メモ・ログ（タブなし）
 */
(function () {
  var G = typeof window !== 'undefined' ? window : globalThis;
  var TG = (G.TG = G.TG || {});
  TG.UI = TG.UI || {};

  // ------------------------------------------------------------ 小道具
  function h() {
    if (TG.UI.h) return TG.UI.h.apply(null, arguments);
    // コアが無いときの最小実装（単体確認用）
    var tag = arguments[0], attrs = arguments[1] || {};
    var el = document.createElement(tag);
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    (function add(list) {
      list.forEach(function (c) {
        if (c == null || c === false) return;
        if (Array.isArray(c)) add(c);
        else el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
      });
    })([].slice.call(arguments, 2));
    return el;
  }
  function toast(t, ms) { if (TG.UI.toast) TG.UI.toast(t, ms); }
  function sound(n) { try { if (TG.UI.sound && TG.UI.sound.play) TG.UI.sound.play(n); } catch (e) {} }
  function setting(k, d) {
    try { if (TG.UI.settings) { var v = TG.UI.settings.get(k); return v == null ? d : v; } } catch (e) {}
    return d;
  }
  function errMsg(e) { return (e && e.message) || 'その操作はできません'; }

  var COLOR_JA = { R: '赤', B: '青', Y: '黄' };
  function keyLabel(k) { // 'R3' -> '赤3'
    return String(k || '').split(',').map(function (s) { return (COLOR_JA[s[0]] || '') + s.slice(1); }).join(' ');
  }
  function cardText(id, param) {
    var c = TG.Cards && TG.Cards.byId(id);
    if (!c) return 'カード' + id;
    if (c.choice && param != null) return param + 'はどこ？';
    return c.text;
  }
  function answerText(id, param, ans) {
    try {
      if (TG.UI.answerText) return TG.UI.answerText(id, param, ans);
      return TG.Cards.formatAnswer(id, ans, param);
    } catch (e) { return String(ans); }
  }

  // ---- 部品（担当者の部品が無いときだけ簡易表示）
  function tileNode(t, o) {
    if (TG.UI.tile) return TG.UI.tile(t, o);
    return h('div', { class: 'game-fb-tile game-fb-' + t.c }, String(t.n));
  }
  function handRow(hand, o) {
    if (TG.UI.handRow) return TG.UI.handRow(hand, o);
    var n = hand ? hand.length : o.count, kids = [];
    for (var i = 0; i < n; i++) {
      kids.push(h('div', { class: 'game-fb-slot' },
        hand ? tileNode(hand[i], { size: o.size }) : h('div', { class: 'game-fb-tile game-fb-back' }, '?'),
        o.showPos ? h('div', { class: 'game-fb-pos' }, String(i + 1)) : null));
    }
    return h('div', { class: 'game-fb-row' }, kids);
  }
  function fieldRow(ids, o) {
    if (TG.UI.fieldRow) return TG.UI.fieldRow(ids, o);
    return h('div', { class: 'game-fb-field' }, ids.map(function (id) {
      var c = TG.Cards.byId(id);
      return h('button', { class: 'game-fb-card', onclick: function () {
        if (c.choice) {
          var close = TG.UI.modal ? TG.UI.modal({ title: c.text, body: h('div', null, 'どちらの数字を聞く？'),
            actions: c.choice.map(function (v) { return { label: String(v), primary: true, onClick: function () { o.onPick(id, v); } }; })
              .concat([{ label: 'やめる', onClick: function () {} }]) }) : o.onPick(id, c.choice[0]);
        } else o.onPick(id, null);
      } }, c.text);
    }));
  }

  // メモ帳の保存キー（同じゲーム・同じ人なら再mountしても同じ）
  function memoKey(session, view, me) {
    var hand = view.players[me] && view.players[me].hand;
    var hk = hand ? hand.map(function (t) { return t.c + t.n; }).join('') : 'x';
    return 'tg-memo-' + session.mode + '-' + view.numPlayers + '-' + view.firstPlayer + '-' + me + '-' + hk;
  }

  // 低い画面（360x640 など）ではタイルを1段小さくして場のカードの高さを確保する
  function isShort() { return (G.innerHeight || 800) < 720; }
  function isTiny() { return (G.innerHeight || 800) < 600; }   // iPhone SE(1世代) など

  // ------------------------------------------------------------ 画面
  function mount(root, params) {
    var session = params && params.session;
    if (!session) { root.appendChild(h('div', { class: 'game-error' }, 'ゲームが見つかりません')); return; }

    // hotseat: まだ目隠し画面を通っていない交代が残っていれば先に目隠しへ（もう一戦・取りこぼし対策）
    var pp = null;
    try { pp = session.mode === 'hotseat' && typeof session.pendingPass === 'function' ? session.pendingPass() : null; } catch (e) { pp = null; }
    if (pp) {
      var gone = false;
      root.appendChild(h('div', { class: 'game' }));
      setTimeout(function () {
        if (gone) return;
        TG.UI.show('pass', { name: pp.name, onReady: function () {
          try { if (typeof session.ackPass === 'function') session.ackPass(); } catch (e) {}
          TG.UI.show('game', { session: session });
        } });
      }, 0);
      return function () { gone = true; };
    }

    var alive = true;
    var busy = false;           // act の結果待ち
    var animating = false;       // 答え演出中
    var tab = 'field';
    var queue = [];
    var memo = null, memoK = null, memoLogLen = -1;
    var view0 = session.getView();
    var me = session.viewerIdx();
    var mountViewer = me;          // hotseat: この画面を開いた人（途中で viewer が変わったら描き直さない）
    var short = isShort();
    var pxHud = null;              // 練習モードの HUD（開始時に1回だけ作る）
    if (session.mode === 'practice' && TG.UI.practiceHud) {
      try { pxHud = TG.UI.practiceHud(session); } catch (e) { pxHud = null; }
    }

    var el = h('div', { class: 'game', 'data-tab': tab, 'data-np': String(session.numPlayers) });
    root.appendChild(el);
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    var hot = session.mode === 'hotseat';
    function nameOf(view, i) {
      // ふたりで1台では「あなた」が誰か分からないので名前で呼ぶ
      if (i === session.viewerIdx() && !hot) return 'あなた';
      var p = view.players[i];
      return (p && p.name) || ('プレイヤー' + (i + 1));
    }
    function handSize(view) { return view.numPlayers === 4 ? 4 : 5; }

    // ---- 1行ヒント
    function hintText(view, mine) {
      var two = view.numPlayers === 2;
      if (view.phase === 'over') return 'ゲーム終了！ 結果を見てみよう';
      var meP = view.players[me];
      if (meP && meP.eliminated && !mine) return 'あなたは脱落（質問には答えます）。' + nameOf(view, view.turn) + 'の番…';
      if (animating) return '答えを確認中…';
      if (!mine && hot) return nameOf(view, view.turn) + 'の番。スマホを渡してね';
      if (!mine && view.log.length === 0 && session.mode !== 'online') return nameOf(view, view.turn) + 'が先攻。考え中…';
      if (!mine) return (session.mode === 'online' ? nameOf(view, view.turn) + 'の番。待っててね…' : nameOf(view, view.turn) + 'が考え中…');
      if (view.phase === 'lastChance') return '相手が正解！ 最後の宣言で当てれば引き分け';
      if (view.declareOnly || !view.field.length) return '場のカードがありません。宣言しかできません';
      var t;
      if (view.log.length === 0) t = 'カードをタップして質問しよう';
      else t = two ? '質問するか、わかったら宣言！' : '質問しよう。宣言は1回だけ（外れたら脱落）';
      if (session.mode === 'practice') t += '。迷ったら💡ヒント';
      return t;
    }

    // ---- 上部バー
    function topBar(view, mine) {
      var turnTxt = view.phase === 'over' ? 'おしまい' : animating ? '答えを確認中' : (mine ? (hot ? nameOf(view, me) : 'あなた') + 'の番' : nameOf(view, view.turn) + 'の番');
      var offline = false;
      try { offline = session.mode === 'online' && typeof session.isConnected === 'function' && !session.isConnected(); } catch (e) {}
      return h('header', { class: 'game-top' },
        h('div', { class: 'game-turn' + (mine ? ' game-turn-mine' : ''), 'aria-live': 'polite' }, turnTxt),
        offline ? h('span', { class: 'game-badge game-badge-off', role: 'status' }, '再接続待ち…') : null,
        h('div', { class: 'game-deck', title: '山札の残り' },
          h('span', { class: 'game-deck-ico' }, '🂠'), '山札 ', h('b', null, String(view.deck.length))),
        h('button', { class: 'game-menu-btn', 'aria-label': 'メニュー', onclick: openMenu }, '☰'));
    }

    // ---- 相手・中央
    function miniHand(hand, count) {
      var kids = [];
      for (var k = 0; k < count; k++) {
        var t = hand && hand[k];
        kids.push(t ? h('i', { class: 'game-mini game-mini-' + t.c }, String(t.n)) : h('i', { class: 'game-mini game-mini-back' }));
      }
      return h('span', { class: 'game-minis', 'aria-label': count + '枚' }, kids);
    }
    function oppArea(view) {
      var two = view.numPlayers === 2;
      var rows = [];
      if (!two) {
        for (var j = 0; j < view.numPlayers; j++) {
          if (j === me) continue;
          var q = view.players[j];
          var nm = q.name || ('プレイヤー' + (j + 1));
          var turnNow = view.turn === j && view.phase !== 'over';
          rows.push(h('div', { class: 'game-chip' + (turnNow ? ' game-opp-turn' : '') + (q.eliminated ? ' game-opp-out' : ''),
            'aria-label': nm + (q.eliminated ? '（脱落）' : '') + (turnNow ? '（考え中）' : '') },
            // 状態（考え中/脱落）は名前の横に。せまい3人並びでは CPU 札は省く（重なり防止）
            h('div', { class: 'game-chip-head' },
              h('span', { class: 'game-opp-name' }, nm),
              q.isCPU && !/^CPU/i.test(nm) ? h('span', { class: 'game-badge game-badge-cpu' }, 'CPU') : null,
              q.eliminated ? h('span', { class: 'game-badge game-badge-out' }, '脱落')
                : (turnNow ? h('span', { class: 'game-badge game-badge-turn' }, '考え中') : null)),
            h('div', { class: 'game-chip-foot' },
              miniHand(q.hand || null, handSize(view)))));
        }
        return h('div', { class: 'game-opps game-opps-chips', 'data-n': String(rows.length) }, rows);
      }
      for (var i = 0; i < view.numPlayers; i++) {
        if (i === me) continue;
        var p = view.players[i];
        var cls = 'game-opp' + (view.turn === i && view.phase !== 'over' ? ' game-opp-turn' : '') +
          (p.eliminated ? ' game-opp-out' : '');
        rows.push(h('div', { class: cls },
          h('div', { class: 'game-opp-head' },
            h('span', { class: 'game-opp-name' }, p.name || ('プレイヤー' + (i + 1))),
            p.isCPU && !/^CPU/i.test(p.name || '') ? h('span', { class: 'game-badge' }, 'CPU') : null,
            view.turn === i && view.phase !== 'over' ? h('span', { class: 'game-badge game-badge-turn' }, '考え中') : null,
            p.eliminated ? h('span', { class: 'game-badge game-badge-out' }, '脱落') : null,
            two ? h('span', { class: 'game-opp-target' }, '当てる手') : null),
          handRow(p.hand || null, { count: handSize(view), size: short ? 's' : 'm', showPos: true })));
      }
      return h('div', { class: 'game-opps' }, rows);
    }
    function centerArea(view) {
      if (view.numPlayers === 2) return null;
      return h('div', { class: 'game-center' },
        h('div', { class: 'game-center-label' }, '伏せたタイル（これを当てる）'),
        handRow(view.center || null, { count: handSize(view), size: short ? 's' : 'm', showPos: true }));
    }

    // ---- 直前の出来事（1行）
    function lastLine(view) {
      var e = view.log[view.log.length - 1];
      if (!e) return h('div', { class: 'game-last' }, 'まだ誰も質問していません');
      return h('button', { type: 'button', class: 'game-last game-last-btn', 'aria-label': '直前の出来事（タップでログを見る）',
        onclick: function () { setTab('log'); } }, '直前: ', summary(view, e), h('span', { class: 'game-last-more' }, 'ログ ›'));
    }
    function summary(view, e) {
      if (e.type === 'ask') {
        var keys = Object.keys(e.answers || {}).map(Number).sort(function (a, b) { return a - b; });
        // 同じ答えはまとめる（例: あなた・ハル ない / ミナト 左から2番目）
        var groups = [], byAns = {};
        keys.forEach(function (pi) {
          var a = answerText(e.cardId, e.param, e.answers[pi]);
          if (!byAns[a]) { byAns[a] = { a: a, names: [] }; groups.push(byAns[a]); }
          byAns[a].names.push(nameOf(view, pi));
        });
        var ans = groups.map(function (g) { return g.names.join('・') + ' ' + g.a; }).join(' / ');
        return nameOf(view, e.by) + '「' + cardText(e.cardId, e.param) + '」→ ' + ans;
      }
      return nameOf(view, e.by) + 'が宣言 → ' + (e.correct ? '正解！' : 'はずれ');
    }

    // ---- 場
    function fieldPanel(view, mine) {
      var body;
      var locked = !mine || busy || animating;
      if (view.phase === 'lastChance') {
        body = h('div', { class: 'game-empty' }, mine ? h('span', null, '最後のチャンス！', h('br'), '下の赤いボタンで宣言しよう') : '最後の宣言を待っています…');
      } else if (view.declareOnly || !view.field.length) {
        body = h('div', { class: 'game-empty' }, '場にカードがありません。', h('br'), '宣言しかできません');
      } else {
        body = fieldRow(view.field, { disabled: locked, numPlayers: view.numPlayers,
          onPick: function (cardId, param) { doAsk(cardId, param); } });
      }
      return h('section', { class: 'game-panel game-panel-field' + (locked ? ' game-locked' : ''), id: 'game-pnl-field', role: 'tabpanel', 'aria-label': '場の質問カード' },
        fieldTitle(view),
        h('div', { class: 'game-field-body' }, body),
        locked && view.phase !== 'over' ? h('div', { class: 'game-lock-msg' }, mine ? 'ちょっと待ってね…' : nameOf(view, view.turn) + 'の番…') : null);
    }
    // 低い画面では「直前」の行を出す場所が無いので、場の見出しを「直前の出来事」に置きかえる（タップでログ）
    function fieldTitle(view) {
      var e = view.log[view.log.length - 1];
      if (short && e) {
        return h('button', { type: 'button', class: 'game-panel-title game-title-last', 'aria-label': '直前の出来事（タップでログを見る）',
          onclick: function () { setTab('log'); } },
          h('span', { class: 'game-title-last-txt' }, h('b', null, '直前 '), summary(view, e)), h('small', null, 'ログ ›'));
      }
      return h('div', { class: 'game-panel-title' }, '場の質問カード', h('small', null, 'タップで質問'));
    }

    // ---- メモ
    function memoPanel() {
      var view = session.getView();
      var k = memoKey(session, view, me);
      if (!memo || memoK !== k) {
        memoK = k;
        if (TG.UI.memoPad) {
          memo = TG.UI.memoPad({
            targetCount: session.targetCount(),
            getCands: function () {
              if (TG.UI.autoMemoOn ? !TG.UI.autoMemoOn(session) : !setting('autoMemo', true)) return null;
              try { return session.candidates(); } catch (e) { return null; }
            },
            getOwnHand: function () {
              try { var v = session.getView(); var p = v.players[session.viewerIdx()]; return p && p.hand; } catch (e) { return null; }
            },
            storageKey: k
          });
        } else memo = { el: h('div', { class: 'game-empty' }, 'メモ帳は準備中です'), refresh: function () {} };
      } else if (memoLogLen !== view.log.length) { try { memo.refresh(); } catch (e) {} }
      memoLogLen = view.log.length;
      return h('section', { class: 'game-panel game-panel-memo', id: 'game-pnl-memo', role: 'tabpanel', 'aria-label': 'メモ' },
        h('div', { class: 'game-panel-title' }, 'メモ（' + String(session.targetLabel()).replace('中央のタイル', '伏せたタイル') + '）'),
        h('div', { class: 'game-scroll' }, memo.el));
    }

    // ---- ログ（新しい順）
    // ログ用の名前: 自分には（あなた）を付ける（名前が「あなた」ならそのまま）
    function youName(view, pi) {
      var n = nameOf(view, pi);
      return pi === me && !hot && n !== 'あなた' ? n + '（あなた）' : n;
    }
    function logPanel(view) {
      var items = [];
      for (var i = view.log.length - 1; i >= 0; i--) items.push(logItem(view, view.log[i], i));
      // だれの質問か色で見分ける（席ごとの色）
      var legend = h('div', { class: 'game-log-legend' }, view.players.map(function (p, pi) {
        return h('span', { class: 'game-log-key game-log-p' + (pi % 4) }, h('i', { 'aria-hidden': 'true' }), youName(view, pi));
      }));
      return h('section', { class: 'game-panel game-panel-log', id: 'game-pnl-log', role: 'tabpanel', 'aria-label': 'ログ' },
        h('div', { class: 'game-panel-title' }, 'ログ', h('small', null, '新しい順')),
        legend,
        h('div', { class: 'game-scroll game-log' },
          items.length ? items : h('div', { class: 'game-empty' }, 'ここに質問と答えがたまっていきます')));
    }
    // 自分の最後の行動より後の出来事に NEW を付ける
    function lastMineIdx(view) {
      for (var i = view.log.length - 1; i >= 0; i--) if (view.log[i].by === me) return i;
      return -1;
    }
    function logItem(view, e, idx) {
      var isNew = idx > lastMineIdx(view) && e.by !== me;
      var who = youName(view, e.by);
      var head = h('div', { class: 'game-log-head' },
        h('span', { class: 'game-log-no' }, '#' + (idx + 1)),
        h('b', { class: 'game-log-who' }, who + (e.type === 'ask' ? 'の質問' : 'の宣言')),
        isNew ? h('span', { class: 'game-badge game-badge-new' }, 'NEW') : null);
      if (e.type === 'ask') {
        var ans = Object.keys(e.answers || {}).map(Number).sort(function (a, b) { return a - b; }).map(function (pi) {
          return h('li', { class: pi === me ? 'game-log-me' : '' },
            h('span', null, nameOf(view, pi)), h('b', null, answerText(e.cardId, e.param, e.answers[pi])));
        });
        return h('div', { class: 'game-log-item game-log-p' + (e.by % 4) + (isNew ? ' game-log-new' : '') }, head,
          h('div', { class: 'game-log-q' }, 'Q. ' + cardText(e.cardId, e.param)),
          h('ul', { class: 'game-log-ans' }, ans));
      }
      return h('div', { class: 'game-log-item game-log-decl game-log-p' + (e.by % 4) + ' ' + (e.correct ? 'game-log-ok' : 'game-log-ng') + (isNew ? ' game-log-new' : '') }, head,
        h('div', { class: 'game-log-q' }, '宣言' + (e.guessKey ? '：' + keyLabel(e.guessKey) : '') + ' → ' + (e.correct ? '正解！' : 'はずれ')));
    }

    // ---- 自分
    function myArea(view) {
      var p = view.players[me];
      return h('div', { class: 'game-me' + (p.eliminated ? ' game-me-out' : '') },
        h('div', { class: 'game-me-label' }, (hot ? nameOf(view, me) : 'あなた') + 'の手', p.eliminated ? h('span', { class: 'game-badge game-badge-out' }, '脱落') : null,
          h('small', null, '（相手からは見えません）')),
        handRow(p.hand, { count: handSize(view), size: isTiny() ? 's' : (short ? 'm' : 'l'), showPos: true }));
    }
    function actArea(view, mine) {
      var two = view.numPlayers === 2;
      var p = view.players[me];
      var can = mine && !busy && !animating && view.phase !== 'over' && !p.eliminated && (two || !p.declared);
      var last = view.phase === 'lastChance' && mine;
      var only = mine && (view.declareOnly || !view.field.length);
      return h('div', { class: 'game-act' },
        h('button', { class: 'game-declare' + (last || only ? ' game-declare-hot' : ''), disabled: !can, onclick: openDeclare },
          last ? '最後の宣言をする！' : '宣言する！'),
        !two ? h('div', { class: 'game-act-note' }, p.declared ? 'あなたは宣言済み' : '宣言は1回だけ・外れたら脱落') : null);
    }
    function tabs() {
      function b(id, label) {
        return h('button', { type: 'button', class: 'game-tab' + (tab === id ? ' game-tab-on' : ''), role: 'tab',
          'aria-selected': tab === id ? 'true' : 'false', 'aria-controls': 'game-pnl-' + id,
          onclick: function () { setTab(id); } }, label);
      }
      return h('nav', { class: 'game-tabs', role: 'tablist', 'aria-label': '表示の切りかえ' }, b('field', '🃏 場'), b('memo', '📝 メモ'), b('log', '📜 ログ'));
    }
    function setTab(id) {
      if (tab === id) return;
      sound('tap'); tab = id; el.setAttribute('data-tab', tab); render();
    }

    // ---- 描画（スクロール位置は保つ）
    function render() {
      if (!alive) return;
      // hotseat: 次の人に viewer が切り替わった後は描き直さない（目隠し画面の前に次の人の手が見えないように）
      if (session.mode === 'hotseat' && session.viewerIdx() !== mountViewer) return;
      var view = session.getView();
      me = session.viewerIdx();
      short = isShort();
      var mine = !!session.isMyTurn() && view.phase !== 'over';
      var oldLog = el.querySelector('.game-panel-log .game-scroll');
      var oldMemo = el.querySelector('.game-panel-memo .game-scroll');
      var logTop = oldLog ? oldLog.scrollTop : 0, memoTop = oldMemo ? oldMemo.scrollTop : 0;
      el.className = 'game' + (mine ? ' game-mine' : '') + (view.phase === 'lastChance' ? ' game-last-chance' : '') + (short ? ' game-short' : '') + (isTiny() ? ' game-tiny' : '');
      el.textContent = '';
      el.appendChild(topBar(view, mine));
      el.appendChild(h('div', { class: 'game-hint' + (mine ? ' game-hint-mine' : ''), role: 'status', 'aria-live': 'polite' },
        h('span', { class: 'game-hint-ico', 'aria-hidden': 'true' }, mine ? '👉' : '⏳'), h('span', { class: 'game-hint-text' }, hintText(view, mine)),
        !mine && view.phase !== 'over' ? h('span', { class: 'game-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')) : null));
      if (pxHud) el.appendChild(h('div', { class: 'game-hud' }, pxHud));
      el.appendChild(oppArea(view));
      var c = centerArea(view); if (c) el.appendChild(c);
      el.appendChild(lastLine(view));
      el.appendChild(fieldPanel(view, mine));
      el.appendChild(h('div', { class: 'game-side' }, memoPanel(), logPanel(view)));
      el.appendChild(myArea(view));
      el.appendChild(actArea(view, mine));
      el.appendChild(tabs());
      var nl = el.querySelector('.game-panel-log .game-scroll');
      var nm = el.querySelector('.game-panel-memo .game-scroll');
      if (nl) nl.scrollTop = logTop; // 新しい順なので先頭が最新
      if (nm) nm.scrollTop = memoTop;
    }

    // ---- 操作
    function doAsk(cardId, param) {
      var view = session.getView();
      if (!session.isMyTurn()) { toast(nameOf(view, view.turn) + 'の番です'); return; }
      if (busy || animating) return;
      busy = true; render();
      sound('ask');
      Promise.resolve().then(function () {
        return session.act({ type: 'ask', by: session.viewerIdx(), cardId: cardId, param: param == null ? null : param });
      }).catch(function (e) { toast(errMsg(e)); })
        .then(function () { busy = false; render(); });
    }
    function openDeclare() {
      var view = session.getView();
      if (!session.isMyTurn() || busy || animating) return;
      sound('tap');
      var go = function () {
        try { memoPanel(); } catch (e) { /* メモ帳を用意しておく（宣言中に見られるように） */ }
        var v = session.getView();
        var myHand = v.players[session.viewerIdx()] && v.players[session.viewerIdx()].hand;
        var opts = {
          count: session.targetCount(),
          exclude: myHand ? myHand.slice() : [],   // 自分の手牌は「ありえない」
          note: v.numPlayers > 2 ? '宣言は1回だけ。外れたら脱落です' : null,
          memo: memo && memo.el ? memo : null,       // 宣言中もメモを見られる
          onClose: function () { render(); },         // メモをゲーム画面にもどす
          onSubmit: function (hand) {
            busy = true; render();
            Promise.resolve().then(function () {
              return session.act({ type: 'declare', by: session.viewerIdx(), guess: hand });
            }).catch(function (e) { toast(errMsg(e)); })
              .then(function () { busy = false; render(); });
          }
        };
        if (session.mode === 'practice') { try { opts.cands = session.candidates(); } catch (e) {} }
        if (TG.UI.declareDialog) TG.UI.declareDialog(opts);
        else toast('宣言画面は準備中です');
      };
      if (view.numPlayers > 2 && TG.UI.modal) {
        TG.UI.modal({ title: '宣言しますか？', body: h('div', { class: 'game-confirm' },
          '宣言は1人1回だけ。外れると脱落します（質問には答え続けます）。'),
          actions: [{ label: 'やめておく', onClick: function () {} }, { label: '宣言する！', primary: true, onClick: go }] });
      } else go();
    }
    function goHome() {
      if (TG.App && typeof TG.App.goHome === 'function') { TG.App.goHome(); return; }
      try { session.leave(); } catch (e) {}
      TG.UI.show('home');
    }
    function paused(b) { try { if (typeof session.setPaused === 'function') session.setPaused(b); } catch (e) {} }
    function openMenu() {
      sound('tap');
      if (!TG.UI.modal) return;
      var on = !!setting('sound', true);
      var close = TG.UI.modal({
        title: 'メニュー',
        body: h('div', { class: 'game-menu' },
          h('p', null, '遊び方の確認や、音の切りかえができます。'),
          h('p', { class: 'game-menu-now' }, '音：いまは ' + (on ? 'ON 🔊' : 'OFF 🔇'))),
        actions: [
          { label: 'ルールを見る', onClick: function () {
            paused(true); // ルールを見ている間は CPU を止める（戻って mount し直すと解除）
            TG.UI.show('rules', { back: 'game', backParams: { session: session } }); } },
          { label: on ? '🔇 音を消す' : '🔊 音を出す', onClick: function () {
            if (TG.UI.settings) TG.UI.settings.set('sound', !on); toast(on ? '音をOFFにしました' : '音をONにしました'); } },
          { label: 'ゲームをやめる', onClick: function () {
            TG.UI.modal({ title: 'ゲームをやめますか？', body: h('div', null, 'いまのゲームは終わりになります。'),
              actions: [{ label: 'つづける', primary: true, onClick: function () {} },
                { label: 'やめる', onClick: goHome }] });
          } },
          { label: 'もどる', primary: true, onClick: function () {} }
        ]
      });
      return close;
    }

    // ---- イベント（順番に処理。答え演出が終わってから次へ）
    function pump() {
      if (!alive || animating || !queue.length) return;
      var ev = queue.shift();
      if (ev.type === 'update') { render(); return pump(); }
      if (ev.type === 'log') {
        var e = ev.entry, view = session.getView();
        if (e && e.type === 'ask' && TG.UI.showAnswers) {
          animating = true; paused(true); render();
          var done = function () { animating = false; paused(false); if (alive) { render(); pump(); } };
          var p; try { p = TG.UI.showAnswers(e, view.players); } catch (er) { p = null; }
          Promise.resolve(p).then(done, done);
          return;
        }
        if (e && e.type === 'declare') {
          sound(e.correct ? 'correct' : 'wrong');
          var extra = '';
          if (e.correct && view.phase === 'lastChance') extra = ' ' + nameOf(view, view.turn) + 'に最後のチャンス';
          else if (!e.correct && view.numPlayers > 2) extra = '（脱落）';
          else if (!e.correct && session.mode === 'practice') extra = '。質問を続けてOK';
          toast(nameOf(view, e.by) + 'の宣言… ' + (e.correct ? '正解！' : 'はずれ') + extra, 2600);
        }
        render(); return pump();
      }
      if (ev.type === 'pass') {
        alive = false; cleanup();
        TG.UI.show('pass', { name: ev.name, onReady: function () {
          try { if (typeof session.ackPass === 'function') session.ackPass(); } catch (e) {}
          TG.UI.show('game', { session: session });
        } });
        return;
      }
      if (ev.type === 'over') {
        animating = true;
        setTimeout(function () { if (!alive) return; alive = false; cleanup(); TG.UI.show('result', { session: session }); }, 700);
        return;
      }
      pump();
    }
    var unsub = session.subscribe(function (ev) {
      if (!alive || !ev) return;
      if (ev.type === 'status') { toast(ev.text); if (!animating) render(); return; }
      queue.push(ev); pump();
    });
    var resizeT = null;
    function onResize() {
      clearTimeout(resizeT);
      resizeT = setTimeout(function () { if (alive) render(); }, 150);
    }
    if (G.addEventListener) G.addEventListener('resize', onResize);
    function cleanup() {
      if (typeof unsub === 'function') { try { unsub(); } catch (e) {} unsub = null; }
      if (G.removeEventListener) G.removeEventListener('resize', onResize);
      clearTimeout(resizeT);
      if (animating) paused(false);
      if (pxHud && pxHud.pxDestroy) { try { pxHud.pxDestroy(); } catch (e) {} }
    }

    paused(false); // ルール画面などから戻ったときの一時停止を解除
    render();
    // ふたりで1台: 交代したら、前の人の質問と自分の答えを一度だけ知らせる
    if (hot && view0.phase !== 'over' && view0.log.length) {
      var le = view0.log[view0.log.length - 1];
      if (le && le.by !== me) { try { toast('前の番: ' + summary(view0, le), 3500); } catch (e) {} }
    }
    if (view0.phase === 'over') { queue.push({ type: 'over' }); pump(); }

    return function unmount() { if (alive) { alive = false; cleanup(); } };
  }

  if (TG.UI.register) TG.UI.register('game', { mount: mount });
  else (TG.UI._pending = TG.UI._pending || []).push(['game', { mount: mount }]);
})();
