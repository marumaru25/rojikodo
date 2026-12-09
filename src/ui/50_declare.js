var TG = (typeof window!=='undefined'?window:globalThis).TG = (typeof window!=='undefined'?window:globalThis).TG || {};

/* U7 宣言ダイアログ
 * TG.UI.declareDialog({count, cands?, onSubmit(hand), exclude?, note?}) -> close()
 *   count   : 当てる枚数（4 or 5）
 *   cands   : [{hand, weight}]（あれば「候補から選ぶ」タブ）
 *   exclude : （任意）ありえないタイル（自分の手牌など）。パレットで選べなくする
 *   note    : （任意）確認画面に出す注意（例「外れたら脱落です」）
 */
(function () {
  'use strict';
  TG.UI = TG.UI || {};

  var MAX_CANDS = 20;

  function h() { return TG.UI.h.apply(null, arguments); }
  function snd(n) { try { if (TG.UI.sound && TG.UI.sound.play) TG.UI.sound.play(n); } catch (e) { /* 音は無くてもよい */ } }
  function tkey(t) { return t.c + t.n; }
  function sortHand(hand) {
    return TG.Tiles && TG.Tiles.sort ? TG.Tiles.sort(hand)
      : hand.slice().sort(function (a, b) { return a.n - b.n || (a.c === 'R' ? -1 : b.c === 'R' ? 1 : 0); });
  }
  function maxOf(t) { return t.n === 5 ? 2 : 1; }
  function usedCount(list, t) {
    var k = tkey(t), c = 0;
    for (var i = 0; i < list.length; i++) if (tkey(list[i]) === k) c++;
    return c;
  }
  function tileNode(t, opt) {
    if (TG.UI.tile) return TG.UI.tile(t, opt);
    return h('span', { class: 'decl-fallback-tile decl-c' + t.c }, String(t.n));
  }
  function totalW(cands) {
    var s = 0;
    for (var i = 0; i < cands.length; i++) s += cands[i].weight == null ? 1 : cands[i].weight;
    return s || 1;
  }
  function pct(w, total) {
    var p = w / total * 100;
    if (p >= 99.5 && w < total) return '99%';
    if (p < 1) return '1%未満';
    return Math.round(p) + '%';
  }

  function declareDialog(opts) {
    opts = opts || {};
    var count = opts.count || 5;
    var cands = Array.isArray(opts.cands) ? opts.cands.slice() : null;
    // 候補が渡されていなくても、自動メモがONなら今の対局の候補を「候補から選ぶ」に出す（メモと同じ情報）
    if (!cands) {
      try {
        var on = TG.UI.autoMemoOn ? TG.UI.autoMemoOn() : (TG.UI.settings && TG.UI.settings.get ? TG.UI.settings.get('autoMemo') !== false : false);
        var ss = TG.App && TG.App.session;
        if (on && ss && typeof ss.candidates === 'function' &&
            ss.targetCount && ss.targetCount() === count) {
          var cc = ss.candidates();
          if (Array.isArray(cc) && cc.length) cands = cc.slice();
        }
      } catch (e) { cands = null; }
    }
    var excludeKeys = {};
    (opts.exclude || []).forEach(function (t) { var k = tkey(t); excludeKeys[k] = (excludeKeys[k] || 0) + 1; });

    var picked = [];          // 選んだタイル（常に昇順）
    var sel = 0;              // 選択中のスロット（picked.length なら「空きスロット」）
    var tab = 'input';        // 'input' | 'cands'
    var step = 'edit';        // 'edit' | 'confirm'
    var closed = false;
    var closeFn = null;
    var newKey = null;        // 直前に入れたタイル（並びかえ先をピカッと光らせる）
    var lastMsg = null;       // 直前の操作の説明（「赤4を3番目に入れました」など）

    var root = h('div', { class: 'decl-root' });

    function close() {
      if (closed) return;
      closed = true;
      if (closeFn) try { closeFn(); } catch (e) { /* noop */ }
    }

    function remaining(t) {
      var lim = maxOf(t) - (excludeKeys[tkey(t)] || 0);
      return lim - usedCount(picked, t);
    }

    function choose(t) {
      var replacing = sel < picked.length;
      var next = picked.slice();
      if (replacing) {
        if (tkey(next[sel]) === tkey(t)) { return; }
        next.splice(sel, 1);
      }
      if (usedCount(next, t) >= maxOf(t) - (excludeKeys[tkey(t)] || 0)) {
        if (TG.UI.toast) TG.UI.toast(t.n === 5 ? '黄5は2枚までです' : 'そのタイルはもう使っています');
        return;
      }
      next.push({ n: t.n, c: t.c });
      picked = sortHand(next);
      snd('tap');
      // 入った場所（同じタイルが2枚ある黄5は後ろ側）
      var at = -1;
      for (var i = 0; i < picked.length; i++) if (tkey(picked[i]) === tkey(t)) at = i;
      newKey = at;
      var moved = !replacing && at !== picked.length - 1;
      lastMsg = TG.Tiles.label(t) + 'を' + (at + 1) + '番目に入れました' + (moved ? '（小さい順に並びかえ）' : '');
      sel = picked.length < count ? picked.length : count; // 次の空きへ（全部うまったら選択なし）
      render();
    }

    function removeAt(i) {
      var t = picked[i];
      picked.splice(i, 1);
      sel = picked.length;
      newKey = null;
      lastMsg = t ? TG.Tiles.label(t) + 'を外しました' : null;
      snd('tap');
      render();
    }
    // パレットで「もう使っている」タイルをタップ → 外す（入れ直しが楽になる）
    function removeTile(t) {
      for (var i = picked.length - 1; i >= 0; i--) {
        if (tkey(picked[i]) === tkey(t)) { removeAt(i); return; }
      }
    }

    function goConfirm(hand) {
      picked = sortHand(hand);
      step = 'confirm';
      snd('tap');
      render();
    }

    // ------------------------------------------------------------ 部品
    function slots() {
      var row = h('div', { class: 'decl-slots' });
      for (var i = 0; i < count; i++) {
        (function (i) {
          var t = picked[i];
          var isSel = sel === i || (sel >= picked.length && i === picked.length && picked.length < count);
          var cell = h('button', {
            class: 'decl-slot' + (t ? ' is-filled' : ' is-empty') + (isSel ? ' is-sel' : '') + (t && newKey === i ? ' is-new' : ''),
            type: 'button',
            'aria-label': (i + 1) + '番目' + (t ? '（' + TG.Tiles.label(t) + '）' : '（空き）'),
            onclick: function () {
              if (t) { sel = sel === i ? picked.length : i; }
              else { sel = picked.length; }
              newKey = null;
              snd('tap');
              render();
            }
          },
            h('span', { class: 'decl-box' },
              t ? tileNode(t, { size: 'm' }) : h('span', { class: 'decl-empty' }, isSel ? '▼' : '？')),
            h('span', { class: 'decl-pos' }, (i + 1) + '番目'),
            t && sel === i ? h('span', {
              class: 'decl-del', role: 'button', 'aria-label': '消す',
              onclick: function (ev) { ev.stopPropagation(); removeAt(i); }
            }, '×') : null
          );
          row.appendChild(cell);
        })(i);
      }
      return h('div', { class: 'decl-slotwrap' }, row,
        h('div', { class: 'decl-order', 'aria-hidden': 'true' },
          h('span', null, '◀ 小さい'), h('span', { class: 'decl-order-mid' }, '自動で小さい順に並びます'), h('span', null, '大きい ▶')));
    }

    // 1マス 44px 以上を確保するため、0〜4 と 5〜9 の2ブロック（各ブロック 上=赤 / 下=青、5は黄で2段ぶち抜き）
    function pbtn(t) {
      var left = remaining(t);
      var isCur = sel < picked.length && tkey(picked[sel]) === tkey(t);
      // 自分の手牌などで「ありえない」タイル（使い切りではなく最初から選べない）
      var excluded = !!excludeKeys[tkey(t)] && maxOf(t) - excludeKeys[tkey(t)] <= 0;
      var used = !excluded && usedCount(picked, t) > 0 && left <= 0 && !isCur; // 使い切り → タップで外せる
      var off = excluded;
      var cls = 'decl-pbtn decl-pbtn-' + t.c + (used ? ' is-used' : '') + (excluded ? ' is-off is-excluded' : '') + (isCur ? ' is-cur' : '');
      return h('button', {
        class: cls,
        type: 'button',
        disabled: off ? true : null,
        title: excluded ? 'あなたの手にあるので選べません' : used ? 'タップで外す' : null,
        'aria-label': TG.Tiles.label(t) + (excluded ? '（あなたの手にあるので選べません）' : used ? '（選択ずみ・タップで外す）' : ''),
        onclick: function () {
          if (off) return;
          if (used) { removeTile(t); return; }
          choose(t);
        }
      }, tileNode(t, { size: 's', faded: used }),
        used ? h('span', { class: 'decl-check', 'aria-hidden': 'true' }, '✓') : null,
        t.n === 5 && left === 1 && !excluded ? h('span', { class: 'decl-badge' }, 'のこり1') : null);
    }

    function palette() {
      var hasEx = Object.keys(excludeKeys).length > 0;
      function block(nums, withFive) {
        var g = h('div', { class: 'decl-pblock' + (withFive ? ' has-five' : '') });
        if (withFive) g.appendChild(h('div', { class: 'decl-pfive' }, pbtn({ n: 5, c: 'Y' })));
        ['R', 'B'].forEach(function (c) {
          nums.forEach(function (n) { g.appendChild(pbtn({ n: n, c: c })); });
        });
        return g;
      }
      return h('div', { class: 'decl-palette' + (hasEx ? ' has-ex' : '') },
        block([0, 1, 2, 3, 4], false),
        block([6, 7, 8, 9], true),
        h('p', { class: 'decl-exnote' },
          hasEx ? h('span', { class: 'decl-exitem' }, h('span', { class: 'decl-exmark', 'aria-hidden': 'true' }), '自分の手にある（選べない）') : null,
          h('span', { class: 'decl-exitem' }, h('span', { class: 'decl-usedmark', 'aria-hidden': 'true' }, '✓'), '選んだ（タップで外す）')));
    }

    function hint() {
      var text, sub = null;
      if (sel < picked.length) {
        text = (sel + 1) + '番目の' + TG.Tiles.label(picked[sel]) + 'を入れかえ中';
        sub = '下のタイルをタップで入れかえ／×で消す';
      } else if (picked.length >= count) {
        text = 'ぜんぶ選べました！「確認へ」をタップ';
        sub = lastMsg || '並んだタイルをタップすると入れかえできます';
      } else if (!picked.length) {
        text = '下のタイルをタップして' + count + '枚選んでね';
        sub = '数字の小さい順に自動で並びます';
      } else {
        text = 'あと' + (count - picked.length) + '枚。下のタイルをタップ';
        sub = lastMsg;
      }
      return h('div', { class: 'decl-hint', role: 'status', 'aria-live': 'polite' },
        h('span', { class: 'decl-hint-main' }, text),
        sub ? h('span', { class: 'decl-hint-sub' }, sub) : null);
    }

    function candList() {
      var total = candTotalW != null ? candTotalW : totalW(cands);
      var list = cands.slice().sort(function (a, b) {
        return (b.weight == null ? 1 : b.weight) - (a.weight == null ? 1 : a.weight);
      }).slice(0, MAX_CANDS);
      var box = h('div', { class: 'decl-cands' });
      if (!list.length) {
        box.appendChild(h('p', { class: 'decl-empty-msg' }, sug ? 'メモの印に合う並びがありません。印を見なおすか、自分で入力してね' : '候補が見つかりません。自分で入力してね'));
        return box;
      }
      list.forEach(function (c, i) {
        var w = c.weight == null ? 1 : c.weight;
        box.appendChild(h('button', {
          class: 'decl-cand' + (i === 0 ? ' is-top' : ''),
          type: 'button',
          onclick: function () { goConfirm(c.hand); }
        },
          h('span', { class: 'decl-cand-rank' }, String(i + 1)),
          h('span', { class: 'decl-cand-tiles' }, sortHand(c.hand).map(function (t) { return tileNode(t, { size: 's' }); })),
          h('span', { class: 'decl-cand-pct' }, pct(w, total))
        ));
      });
      var allN = candCount != null ? candCount : cands.length;
      if (allN > MAX_CANDS) {
        box.appendChild(h('p', { class: 'decl-more' }, 'ほか ' + (allN - MAX_CANDS).toLocaleString('ja-JP') + ' 通り（ありえそうな順に20件）' + (sug && allN > 100 ? '。メモに×や○をつけると絞りこめるよ' : '')));
      }
      return box;
    }

    var memo = opts.memo && opts.memo.el ? opts.memo : null; // 宣言中に見られるメモ帳（ゲーム画面と同じもの）
    // メモから提案: ×・○・自分の手牌・自動メモと合う並びを、ありえそうな順に（最初はこのタブを開く）
    var sug = null, candTotalW = null, candCount = null;
    if (memo && typeof memo.suggest === 'function') {
      try { sug = memo.suggest(MAX_CANDS); } catch (e) { sug = null; }
    }
    if (sug) {
      cands = sug.list.slice();
      candTotalW = sug.totalWeight; candCount = sug.total;
      if (sug.total > 0) tab = 'cands';
    }
    function tabs() {
      if (!cands && !memo) return null;
      function tb(id, label) {
        return h('button', {
          class: 'decl-tab' + (tab === id ? ' is-on' : ''), type: 'button',
          role: 'tab', 'aria-selected': tab === id ? 'true' : 'false',
          onclick: function () { if (tab !== id) { tab = id; snd('tap'); render(); } }
        }, label);
      }
      return h('div', { class: 'decl-tabs', role: 'tablist' },
        tb('input', '自分で入力'),
        cands ? tb('cands', [sug ? 'メモから提案' : '候補から選ぶ', h('small', { class: 'decl-tab-n' }, (candCount != null ? candCount : cands.length).toLocaleString('ja-JP'))]) : null,
        memo ? tb('memo', '📝 メモ') : null);
    }

    function memoView() {
      try { memo.refresh(); } catch (e) { /* noop */ }
      var box = h('div', { class: 'decl-memo-box' });
      box.appendChild(memo.el);
      return box;
    }

    // ------------------------------------------------------------ 画面
    function editView() {
      var body = [tabs()];
      if (tab === 'memo' && memo) {
        body.push(h('p', { class: 'decl-hint' }, 'メモを見ながら考えよう。印もつけられます'));
        body.push(memoView());
        body.push(h('div', { class: 'decl-foot' },
          h('button', { class: 'decl-btn', type: 'button', onclick: function () { snd('tap'); close(); } }, 'やめる'),
          h('button', { class: 'decl-btn is-primary', type: 'button', onclick: function () { tab = 'input'; snd('tap'); render(); } }, '入力にもどる')));
      } else if (tab === 'cands' && cands) {
        body.push(h('p', { class: 'decl-hint' }, sug
          ? (sug.auto ? '自動メモと自分の印から考えた並びです。' : '自分の印と手牌から考えた並びです。') + 'タップで確認へ'
          : 'タップするとその並びで確認画面へ進みます'));
        body.push(candList());
        body.push(h('div', { class: 'decl-foot' },
          h('button', { class: 'decl-btn', type: 'button', onclick: function () { snd('tap'); close(); } }, 'やめる')));
      } else {
        body.push(hint());
        body.push(slots());
        body.push(palette());
        body.push(h('div', { class: 'decl-foot' },
          h('button', { class: 'decl-btn', type: 'button', onclick: function () { snd('tap'); close(); } }, 'やめる'),
          h('button', {
            class: 'decl-btn', type: 'button', disabled: picked.length ? null : true,
            onclick: function () { picked = []; sel = 0; newKey = null; lastMsg = null; snd('tap'); render(); }
          }, 'ぜんぶ消す'),
          h('button', {
            class: 'decl-btn is-primary', type: 'button', disabled: picked.length === count ? null : true,
            onclick: function () { if (picked.length === count) goConfirm(picked); }
          }, '確認へ')));
      }
      return body;
    }

    function confirmView() {
      var row = h('div', { class: 'decl-confirm-row' });
      picked.forEach(function (t, i) {
        row.appendChild(h('div', { class: 'decl-confirm-cell' }, tileNode(t, { size: 'l', pos: i + 1 })));
      });
      return [
        h('p', { class: 'decl-confirm-q' }, 'この並びで宣言する？'),
        row,
        h('p', { class: 'decl-confirm-text' }, picked.map(TG.Tiles.label).join('・')),
        h('p', { class: 'decl-confirm-sub' }, '色と数字が全部合っていれば正解です'),
        opts.note ? h('p', { class: 'decl-note' }, opts.note) : null,
        h('div', { class: 'decl-foot' },
          h('button', { class: 'decl-btn', type: 'button', onclick: function () { step = 'edit'; sel = count; snd('tap'); render(); } }, 'もどる'),
          h('button', {
            class: 'decl-btn is-primary is-big', type: 'button',
            onclick: function () {
              var hand = sortHand(picked).map(function (t) { return { n: t.n, c: t.c }; });
              close();
              if (opts.onSubmit) opts.onSubmit(hand);
            }
          }, '宣言する！'))
      ];
    }

    function render() {
      while (root.firstChild) root.removeChild(root.firstChild);
      root.className = 'decl-root decl-step-' + step;
      var kids = step === 'confirm' ? confirmView() : editView();
      kids.forEach(function (k) { if (k) root.appendChild(k); });
    }

    render();
    // 自前の「やめる」「宣言する！」で閉じる（core の既定「とじる」ボタンは出さない）
    closeFn = TG.UI.modal({
      title: '宣言する',
      className: 'decl-modal',
      closable: false,
      body: root,
      actions: [],
      onClose: function () {
        closed = true;
        if (typeof opts.onClose === 'function') { try { opts.onClose(); } catch (e) { /* noop */ } }
      }
    });
    return close;
  }

  TG.UI.declareDialog = declareDialog;
})();
