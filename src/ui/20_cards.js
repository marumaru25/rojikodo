// U4 質問カード: TG.UI.questionCard / fieldRow / answerText / showAnswers
var TG = (typeof window !== 'undefined' ? window : globalThis).TG = (typeof window !== 'undefined' ? window : globalThis).TG || {};
TG.UI = TG.UI || {};

(function () {
  'use strict';
  var UI = TG.UI;

  var KIND_ICON = { sum: 'Σ', where: '📍', groups: '📍', count: '#', hilo: '↕' };
  var KIND_LABEL = { sum: '合計', where: '位置', groups: '位置', count: '枚数', hilo: '大小' };

  // 日本語の変な改行を防ぐための「区切ってよい場所」（| で改行候補）。keep-all と組み合わせる
  var PHRASES = {
    1: '赤の数の|合計は？', 2: '青の数の|合計は？', 3: '中央の|3枚の|数の合計は？',
    4: '小さいほうから|3枚の|数の合計は？', 5: '大きいほうから|3枚の|数の合計は？',
    6: '数字タイル|すべての|数の合計は？', 7: '数字タイルの|最大の数から|最小の数を|引いた数は？',
    8: '中央の|数字タイルは|5以上？|4以下？', 9: '0は|どこ？', 10: '1または2は|どこ？', 11: '3または4は|どこ？',
    12: '5は|どこ？', 13: '6または7は|どこ？', 14: '8または9は|どこ？',
    15: '同じ色が|となり|合っている|数字タイルは|どこ？', 16: '数が|連続している|数字タイルは|どこ？',
    17: '赤の|数字タイルは|何枚ある？', 18: '青の|数字タイルは|何枚ある？', 19: '奇数は|何枚ある？',
    20: '偶数は|何枚ある？', 21: '同じ|数字タイルの|ペアは|何組ある？'
  };
  // 文字列を「区切り候補に <wbr> を入れた」子ノード配列にする
  function phraseNodes(str) {
    var out = [];
    String(str).split('|').forEach(function (part, i) {
      if (i > 0 && typeof document !== 'undefined') out.push(document.createElement('wbr'));
      out.push(part);
    });
    return out;
  }
  function cardTextNodes(c) {
    var ph = PHRASES[c.id];
    // 文言が変わっていたら区切りは使わず、そのままの文字を出す
    return phraseNodes(ph && ph.replace(/\|/g, '') === c.text ? ph : c.text);
  }

  function h() { return UI.h.apply(null, arguments); }
  function card(id) { return TG.Cards && TG.Cards.byId(id); }
  function play(name) { try { if (UI.sound && UI.sound.play) UI.sound.play(name); } catch (e) {} }

  // modal を開き、二重 close を防ぐラッパー。
  // opt.onClose(reason) は ボタン・×・Esc・画面切替 など「どう閉じても」必ず1回だけ呼ばれる。
  function openModal(opt) {
    var closeFn = null, closed = false, ended = false;
    function fireEnd(reason) {
      if (ended) return; ended = true;
      if (typeof opt.onClose === 'function') { try { opt.onClose(reason); } catch (e) { if (typeof console !== 'undefined') console.error(e); } }
    }
    function close() { if (closed) return; closed = true; try { closeFn && closeFn(); } catch (e) {} fireEnd('close'); }
    var actions = (opt.actions || []).map(function (a) {
      return { label: a.label, primary: a.primary, onClick: function () { close(); if (a.onClick) a.onClick(); } };
    });
    try {
      closeFn = UI.modal({ title: opt.title, body: opt.body, actions: actions, className: opt.className,
        onClose: function (reason) { closed = true; fireEnd(reason); } });
    } catch (e) {
      // modal が作れなかったときも待っている側を止めない
      if (typeof console !== 'undefined') console.error(e);
      closed = true; fireEnd('error');
    }
    if (typeof closeFn !== 'function') { closed = true; fireEnd('error'); }
    return close;
  }

  // 4人戦では全カードが「みんなで答える」扱い（TG.Cards.isShared に従う）
  function sharedFor(c, numPlayers) {
    try { if (TG.Cards && TG.Cards.isShared) return TG.Cards.isShared(c, numPlayers); } catch (e) {}
    return !!c.shared;
  }

  // 選択式カードの文言を、選んだ数字で言い換える（例: 「1」はどこ？）
  function askText(c, param) {
    if (c.choice && param != null) return param + 'はどこ？';
    return c.text;
  }
  // 他の画面（直前の質問表示・ログ）でも同じ言い換えを使えるように公開
  UI.askText = function (cardId, param) { var c = card(cardId); return c ? askText(c, param) : ''; };

  // ---------- questionCard ----------
  UI.questionCard = function (cardId, opts) {
    opts = opts || {};
    var c = card(cardId);
    if (!c) return h('div', { class: 'card-q card-empty' }, '？');
    var shared = sharedFor(c, opts.numPlayers);
    var tappable = !!(opts.onClick && !opts.disabled);
    var cls = 'card-q card-k-' + c.kind +
      (shared ? ' card-shared' : '') +
      (opts.compact ? ' card-compact' : '') +
      (opts.disabled ? ' card-disabled' : '') +
      (tappable ? ' card-tappable' : '');
    var attrs = { class: cls, 'data-card': String(c.id) };
    if (tappable) {
      attrs.onclick = function (ev) { play('tap'); opts.onClick(c.id, ev); };
      attrs.role = 'button';
      attrs.tabindex = '0';
      attrs['aria-label'] = (KIND_LABEL[c.kind] ? KIND_LABEL[c.kind] + 'のカード：' : '') + c.text +
        (shared ? '（2人とも答える）' : '') + (c.choice ? '（数字をえらぶ）' : '');
      attrs.onkeydown = function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
          ev.preventDefault(); play('tap'); opts.onClick(c.id, ev);
        }
      };
    } else if (opts.disabled && opts.onClick) {
      attrs['aria-disabled'] = 'true';
    }
    var el = h('div', attrs,
      h('div', { class: 'card-head' },
        h('span', { class: 'card-icon', title: KIND_LABEL[c.kind] || '' }, KIND_ICON[c.kind] || '?'),
        h('span', { class: 'card-kind' }, KIND_LABEL[c.kind] || ''),
        shared ? h('span', { class: 'card-badge' }, '★2人とも') : null
      ),
      h('div', { class: 'card-text' },
        // せまいカードでは見出し行をしまい、アイコンを文の頭に入れる（card-tight）
        h('span', { class: 'card-ticon', 'aria-hidden': 'true' }, (shared && !(opts.numPlayers >= 3) ? '★' : '') + (KIND_ICON[c.kind] || '?')),
        cardTextNodes(c)),
      c.choice ? h('div', { class: 'card-choice' }, 'タップで数字をえらぶ') : null
    );
    if (opts.compact) watchFit(el);
    return el;
  };

  // ---------- 場のカード: 文字がカードに収まるように自動で調整 ----------
  // 1) 見出しあり で 文字を少しずつ小さく（最小 12px）
  // 2) 入らなければ 見出しをしまって、アイコンを文の頭に（card-tight）
  // 3) まだ入らなければ アイコンも外して文だけ（card-tight card-bare、最後の手段で 11px まで）
  var FIT_MIN = 12, FIT_LAST_MIN = 11;
  function overflowing(t) { return t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1; }
  function shrink(t, from, min) {
    var fs = from; t.style.fontSize = fs + 'px';
    while (overflowing(t) && fs > min) { fs = Math.max(min, fs - 0.5); t.style.fontSize = fs + 'px'; }
    return !overflowing(t);
  }
  function fitCard(el) {
    var t = el.querySelector('.card-text');
    if (!t || !el.isConnected || !el.clientHeight) return;
    var key = el.clientWidth + 'x' + el.clientHeight;
    if (el._fitKey === key) return;
    el._fitKey = key;
    el.classList.remove('card-tight', 'card-bare');
    t.style.fontSize = '';
    var base = parseFloat(getComputedStyle(t).fontSize) || 14;
    if (shrink(t, base, FIT_MIN)) return;
    el.classList.add('card-tight');
    var from = Math.max(base, 13);
    if (shrink(t, from, FIT_MIN)) return;
    el.classList.add('card-bare');
    if (shrink(t, from, FIT_MIN)) return;
    shrink(t, FIT_MIN, FIT_LAST_MIN);
  }
  var fitRO = null;
  function watchFit(el) {
    if (typeof window === 'undefined') return;
    if (typeof ResizeObserver !== 'undefined') {
      if (!fitRO) fitRO = new ResizeObserver(function (list) { list.forEach(function (e) { if (!e.target.isConnected) { fitRO.unobserve(e.target); return; } fitCard(e.target); }); });
      fitRO.observe(el);
    }
    // ResizeObserver が無い環境・画面に入った直後の保険
    var tries = 0;
    (function tick() {
      if (el.isConnected && el.clientHeight) { el._fitKey = null; fitCard(el); return; }
      if (++tries < 20 && window.requestAnimationFrame) window.requestAnimationFrame(tick);
    })();
  }
  UI.fitCards = function (root) {
    (root || document).querySelectorAll('.card-compact').forEach(function (el) { el._fitKey = null; fitCard(el); });
  };

  // ---------- 質問の流れ（数字選択 → 確認） ----------
  function confirmAsk(c, param, onPick, numPlayers) {
    var shared = sharedFor(c, numPlayers);
    var body = h('div', { class: 'card-confirm' },
      UI.questionCard(c.id, { numPlayers: numPlayers }),
      c.choice ? h('div', { class: 'card-confirm-q' }, h('span', { class: 'card-confirm-sub' }, 'えらんだ質問'), askText(c, param)) : null,
      h('div', { class: 'card-hint' },
        shared ? (numPlayers === 4 ? '4人戦では、あなたも含めて全員が答えます。' : '★のカードは、あなたも答えます（2人とも答える）。')
               : 'あなた以外の人が答えます。')
    );
    openModal({
      title: 'このカードで質問する？',
      body: body,
      actions: [
        { label: 'やめる' },
        { label: '質問する！', primary: true, onClick: function () { play('ask'); onPick(c.id, param); } }
      ]
    });
  }

  function pickNumber(c, onPick, numPlayers) {
    var close;
    var btns = c.choice.map(function (n) {
      return h('button', {
        class: 'card-numbtn', type: 'button', 'aria-label': n + 'はどこ？ を聞く',
        onclick: function () { play('tap'); close(); confirmAsk(c, n, onPick, numPlayers); }
      }, String(n));
    });
    var body = h('div', { class: 'card-pick' },
      h('div', { class: 'card-pick-q' }, cardTextNodes(c)),
      h('div', { class: 'card-numrow' }, btns),
      h('div', { class: 'card-hint' }, '聞きたい数字をタップしてね')
    );
    close = openModal({ title: 'どっちの数を聞く？', body: body, actions: [{ label: 'やめる' }] });
  }

  function startAsk(cardId, onPick, numPlayers) {
    var c = card(cardId);
    if (!c || !onPick) return;
    if (c.choice) pickNumber(c, onPick, numPlayers); else confirmAsk(c, null, onPick, numPlayers);
  }
  UI.startAsk = startAsk;

  // ---------- fieldRow ----------
  // fieldIds: 場のカード id（最大6）。opts: {onPick(cardId, param), disabled?, numPlayers?}
  // disabled のときはタップしても質問の流れに入らない（onDisabledTap があればそれを呼ぶ）
  UI.fieldRow = function (fieldIds, opts) {
    opts = opts || {};
    var np = opts.numPlayers;
    var ids = (fieldIds || []).slice(0, 6);
    var cells = [];
    for (var i = 0; i < 6; i++) {
      var id = ids[i];
      if (id == null) {
        cells.push(h('div', { class: 'card-q card-empty' }, 'カードなし'));
      } else {
        var qc = UI.questionCard(id, {
          compact: true,
          numPlayers: np,
          disabled: !!opts.disabled || !opts.onPick,
          onClick: opts.onPick ? (function (cid) { return function () { startAsk(cid, opts.onPick, np); }; })(id) : null
        });
        if (opts.disabled && typeof opts.onDisabledTap === 'function') {
          qc.addEventListener('click', function () { opts.onDisabledTap(); });
        }
        cells.push(qc);
      }
    }
    return h('div', { class: 'card-field' + (opts.disabled ? ' card-field-off' : '') }, cells);
  };

  // ---------- answerText ----------
  UI.answerText = function (cardId, param, answer) {
    try { return TG.Cards.formatAnswer(cardId, answer, param); }
    catch (e) { return String(answer); }
  };

  // ---------- 位置の小さな図 ----------
  function posDiagram(c, answer, n) {
    var mark = {};
    if (c.kind === 'where') {
      (answer || []).forEach(function (p) { mark[p] = 1; });
    } else if (c.kind === 'groups') {
      (answer || []).forEach(function (g, gi) { g.forEach(function (p) { mark[p] = 1 + (gi % 3); }); });
    }
    var maxPos = 0;
    Object.keys(mark).forEach(function (p) { maxPos = Math.max(maxPos, +p); });
    n = Math.max(n || 5, maxPos);
    var boxes = [];
    for (var p = 1; p <= n; p++) {
      boxes.push(h('div', { class: 'card-pos' + (mark[p] ? ' card-pos-on card-pos-g' + mark[p] : '') },
        h('span', { class: 'card-pos-n' }, String(p))));
    }
    return h('div', { class: 'card-posrow', 'aria-hidden': 'true' }, boxes);
  }

  function handSize(players, idx) {
    var p = players && players[idx];
    if (p && p.hand && p.hand.length) return p.hand.length;
    if (players && players.length === 4) return 4;
    return 5;
  }

  function playerName(players, idx) {
    var p = players && players[idx];
    return (p && p.name) || ('プレイヤー' + (Number(idx) + 1));
  }

  // ---------- showAnswers ----------
  // logEntry: {type:'ask', by, cardId, param, answers:{idx: Answer}}
  UI.showAnswers = function (logEntry, players) {
    return new Promise(function (resolve) {
      var c = logEntry && card(logEntry.cardId);
      if (!c) { resolve(); return; }
      var reduce = false;
      try { reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
      var isPos = c.kind === 'where' || c.kind === 'groups';
      var settled = false;
      function finish() { if (settled) return; settled = true; resolve(); }

      var keys = Object.keys(logEntry.answers || {}).map(Number).sort(function (a, b) { return a - b; });
      // 質問者の次の人から順に（時計回り）
      var np = (players && players.length) || (keys.length ? Math.max.apply(null, keys) + 1 : 1);
      // 質問者自身が答えていれば「みんなで答える」カード（4人戦は全カード）
      var shared = keys.indexOf(Number(logEntry.by)) >= 0 || sharedFor(c, np);
      keys.sort(function (a, b) {
        return ((a - logEntry.by - 1 + np) % np) - ((b - logEntry.by - 1 + np) % np);
      });

      var rows = keys.map(function (idx, i) {
        var ans = logEntry.answers[idx];
        var txt = UI.answerText(c.id, logEntry.param, ans);
        var none = isPos && Array.isArray(ans) && !ans.length;
        var row = h('div', { class: 'card-ans' + (none ? ' card-ans-none' : '') + (reduce ? '' : ' card-ans-anim'),
          style: reduce ? null : { animationDelay: (250 + i * 450) + 'ms' } },
          h('div', { class: 'card-ans-who' },
            h('span', { class: 'card-ans-name' }, playerName(players, idx)),
            idx === logEntry.by ? h('span', { class: 'card-ans-me' }, '質問した人') : null),
          // 「／」の後ろで改行してよい（長い答えが名前を押しつぶさないように）
          h('div', { class: 'card-ans-val' }, phraseNodes(String(txt).replace(/／/g, '／|').replace(/^左から/, '左から|'))),
          isPos ? posDiagram(c, ans, handSize(players, idx)) : null
        );
        return row;
      });

      var body = h('div', { class: 'card-answers' },
        h('div', { class: 'card-ans-ask card-k-' + c.kind },
          h('span', { class: 'card-ans-by' }, playerName(players, logEntry.by) + 'の質問',
            shared ? h('span', { class: 'card-badge' }, '★2人とも答えた') : null),
          h('div', { class: 'card-ans-q' },
            h('span', { class: 'card-icon', 'aria-hidden': 'true' }, KIND_ICON[c.kind] || '?'),
            h('span', { class: 'card-ans-qt' }, cardTextNodes(c),
              c.choice && logEntry.param != null ? h('span', { class: 'card-ans-sel' }, logEntry.param + 'を選択') : null))
        ),
        h('div', { class: 'card-ans-list' + (rows.length >= 3 ? ' card-ans-many' : '') },
          rows.length ? rows : h('div', { class: 'card-hint' }, '答えはありません')),
        h('div', { class: 'card-hint' }, '答えは「ログ」でいつでも見直せます')
      );

      play('answer');
      var timers = [];
      if (!reduce) {
        rows.forEach(function (_, i) { if (i > 0) timers.push(setTimeout(function () { if (!settled) play('answer'); }, 250 + i * 450)); });
      }
      // OK・×・Esc・画面切替（closeAllModals）のどれで閉じても必ず resolve する
      openModal({ title: '答え', body: body, className: 'card-ans-modal',
        actions: [{ label: 'OK', primary: true }],
        onClose: function () { timers.forEach(clearTimeout); finish(); } });
    });
  };
})();
