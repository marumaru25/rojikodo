/* 手牌を選ぶ画面 'pick' {session, ready}
 * ルール設定「手牌：自分で選ぶ」のとき、対局の前に自分の5枚を選ぶ。
 *  - 並びは自動で小さい順（同じ数なら赤が左）
 *  - ふたりで1台: 選ぶ前に目隠し画面を挟む（相手に見られないように）
 *  - オンライン: 選び終えたら相手を待つ
 */
var TG = (typeof window !== 'undefined' ? window : globalThis).TG = (typeof window !== 'undefined' ? window : globalThis).TG || {};
(function () {
  'use strict';
  var UI = TG.UI = TG.UI || {};
  if (typeof document === 'undefined' || typeof UI.register !== 'function') return;

  function h() { return UI.h.apply(null, arguments); }
  function tap() { try { UI.sound && UI.sound.play && UI.sound.play('tap'); } catch (e) { /* noop */ } }
  function toast(t) { try { UI.toast(t); } catch (e) { /* noop */ } }

  // パレット: 5列×4段（赤0-4 / 青0-4 / 黄5・赤6-9 / 黄5・青6-9）。黄5は2マスで2枚まで選べる
  var PALETTE = [
    [['R', 0], ['R', 1], ['R', 2], ['R', 3], ['R', 4]],
    [['B', 0], ['B', 1], ['B', 2], ['B', 3], ['B', 4]],
    [['Y', 5, 0], ['R', 6], ['R', 7], ['R', 8], ['R', 9]],
    [['Y', 5, 1], ['B', 6], ['B', 7], ['B', 8], ['B', 9]]
  ];
  var SIZE = 5;

  function keyOf(c, n, copy) { return c + n + (c === 'Y' ? '#' + (copy || 0) : ''); }
  function sortTiles(list) {
    var t = list.map(function (x) { return { n: x.n, c: x.c }; });
    return TG.Tiles && TG.Tiles.sort ? TG.Tiles.sort(t) : t.sort(function (a, b) { return a.n - b.n || (a.c === 'R' ? -1 : 1); });
  }

  function goGame(session) {
    var pp = typeof session.pendingPass === 'function' ? session.pendingPass() : null;
    if (session.mode === 'hotseat' && pp) {
      UI.show('pass', { name: pp.name, first: true, onReady: function () { UI.show('game', { session: session }); } });
    } else {
      UI.show('game', { session: session });
    }
  }

  function leaveGame(session) {
    var go = function () { try { session.leave(); } catch (e) { /* noop */ } UI.show('home'); };
    if (UI.modal) {
      var close = UI.modal({
        title: 'ゲームをやめる？', body: h('p', { class: 'pick-p' }, 'タイトルにもどります。'),
        actions: [
          { label: 'つづける', onClick: function () { close(); } },
          { label: 'やめる', primary: true, onClick: function () { close(); go(); } }
        ]
      });
    } else go();
  }

  UI.register('pick', {
    mount: function (root, params) {
      params = params || {};
      var session = params.session;
      if (!session || typeof session.pickPending !== 'function') { UI.show('home'); return; }
      var pend = session.pickPending();
      if (!pend) { goGame(session); return; }

      // ふたりで1台: まず目隠し（選ぶ人だけが見る）
      if (session.mode === 'hotseat' && !pend.waiting && !params.ready) {
        UI.show('pass', {
          name: pend.name,
          onReady: function () { UI.show('pick', { session: session, ready: true }); }
        });
        return;
      }

      var alive = true;
      var unsub = session.subscribe(function (ev) {
        if (!alive || !ev) return;
        if (ev.type === 'status' && ev.text) toast(ev.text);
        if (!waitingShown) return; // 自分が選んでいる間の更新は、決定ボタンの後で扱う
        var p = session.pickPending();
        if (!p) { alive = false; cleanup(); goGame(session); }
        else if (waitingShown && !p.waiting) { alive = false; cleanup(); UI.show('pick', { session: session, ready: true }); }
      });
      function cleanup() { alive = false; try { unsub(); } catch (e) { /* noop */ } }

      var waitingShown = false;
      var screen = h('div', { class: 'pick-screen' });
      root.appendChild(screen);

      if (pend.waiting) { drawWaiting(pend); return cleanup; }

      // ---- 選ぶ
      var chosen = []; // [{c,n,key}]
      var busy = false;

      var slots = h('div', { class: 'pick-slots', 'aria-live': 'polite' });
      var grid = h('div', { class: 'pick-grid', role: 'group', 'aria-label': 'タイルを選ぶ' });
      var countLabel = h('div', { class: 'pick-count' });
      var okBtn = h('button', { type: 'button', class: 'btn btn-primary pick-ok', onclick: submit }, 'この5枚で決定！');

      function has(key) { return chosen.some(function (x) { return x.key === key; }); }
      function toggle(c, n, copy) {
        tap();
        var key = keyOf(c, n, copy);
        if (has(key)) chosen = chosen.filter(function (x) { return x.key !== key; });
        else if (chosen.length >= SIZE) { toast('5枚えらんだよ。外したいタイルをもう一度タップしてね'); return; }
        else chosen.push({ c: c, n: n, key: key });
        draw();
      }
      function removeAt(i) {
        tap();
        var sorted = sortedChosen();
        var t = sorted[i]; if (!t) return;
        chosen = chosen.filter(function (x) { return x.key !== t.key; });
        draw();
      }
      function sortedChosen() {
        var withKey = chosen.slice();
        var order = sortTiles(withKey);
        // sortTiles はキーを落とすので、同じ見た目のものから順に対応づける
        var pool = withKey.slice();
        return order.map(function (t) {
          for (var i = 0; i < pool.length; i++) if (pool[i].c === t.c && pool[i].n === t.n) return pool.splice(i, 1)[0];
          return t;
        });
      }
      function randomPick() {
        tap();
        var all = [];
        PALETTE.forEach(function (row) { row.forEach(function (x) { all.push({ c: x[0], n: x[1], key: keyOf(x[0], x[1], x[2]) }); }); });
        for (var i = all.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = all[i]; all[i] = all[j]; all[j] = t; }
        chosen = all.slice(0, SIZE);
        draw();
      }
      function clearAll() { tap(); chosen = []; draw(); }

      function draw() {
        slots.textContent = '';
        var sorted = sortedChosen();
        for (var i = 0; i < SIZE; i++) {
          (function (i) {
            var t = sorted[i];
            var cell = h('div', { class: 'pick-slot' + (t ? ' is-filled' : '') },
              t ? UI.tile(t, { size: 'm', onClick: function () { removeAt(i); } }) : h('span', { class: 'pick-slot-empty', 'aria-hidden': 'true' }, '?'),
              h('span', { class: 'pick-slot-no' }, String(i + 1)));
            slots.appendChild(cell);
          })(i);
        }
        grid.textContent = '';
        PALETTE.forEach(function (row) {
          row.forEach(function (x) {
            var c = x[0], n = x[1], copy = x[2], key = keyOf(c, n, copy);
            var on = has(key);
            var full = !on && chosen.length >= SIZE;
            var b = h('button', {
              type: 'button', class: 'pick-cell' + (on ? ' is-on' : '') + (full ? ' is-full' : ''),
              'aria-pressed': on ? 'true' : 'false',
              onclick: function () { toggle(c, n, copy); }
            }, UI.tile({ c: c, n: n }, { size: 's', selected: on }), on ? h('span', { class: 'pick-check', 'aria-hidden': 'true' }, '✓') : null);
            grid.appendChild(b);
          });
        });
        var left = SIZE - chosen.length;
        countLabel.textContent = left > 0 ? 'あと ' + left + ' 枚えらんでね' : '5枚そろったよ！';
        countLabel.classList.toggle('is-done', left === 0);
        okBtn.disabled = left !== 0 || busy;
      }

      function submit() {
        if (chosen.length !== SIZE || busy) return;
        busy = true; draw();
        var hand = sortTiles(chosen);
        Promise.resolve(session.submitPick(pend.idx, hand)).then(function () {
          tap();
          if (!alive) return;
          var p = session.pickPending();
          if (!p) { cleanup(); goGame(session); }
          else if (p.waiting) { drawWaiting(p); }
          else { cleanup(); UI.show('pick', { session: session }); } // ふたりで1台: 次の人（目隠しから）
        }, function (e) {
          busy = false; draw();
          toast((e && e.message) || '決められませんでした');
        });
      }

      var who = session.mode === 'hotseat' ? pend.name + 'さんの手牌' : 'あなたの手牌';
      screen.appendChild(h('div', { class: 'pick-top' },
        h('button', { type: 'button', class: 'btn btn-ghost pick-back', onclick: function () { tap(); leaveGame(session); } }, '‹ やめる'),
        h('div', { class: 'pick-title' }, who + 'を選ぶ')));
      screen.appendChild(h('div', { class: 'pick-body' },
        h('p', { class: 'pick-lead' }, '好きな5枚を選んでね。並びは自動で小さい順（同じ数なら赤が左）になるよ。'),
        slots,
        countLabel,
        grid,
        h('div', { class: 'pick-tools' },
          h('button', { type: 'button', class: 'btn pick-tool', onclick: randomPick }, '🎲 おまかせ'),
          h('button', { type: 'button', class: 'btn btn-ghost pick-tool', onclick: clearAll }, '全部けす'))));
      screen.appendChild(h('div', { class: 'pick-foot' }, okBtn,
        h('div', { class: 'pick-hint' }, session.mode === 'hotseat' ? '決めたら相手にスマホを渡してね（画面はかくれます）' : '相手には見えません')));
      draw();

      function drawWaiting(p) {
        waitingShown = true;
        screen.textContent = '';
        var names = (p && p.names || []).filter(Boolean).join('、') || '相手';
        var mine = null;
        try { var v = session.getView(); mine = v && v.players[session.viewerIdx()] && v.players[session.viewerIdx()].hand; } catch (e) { mine = null; }
        screen.appendChild(h('div', { class: 'pick-top' },
          h('button', { type: 'button', class: 'btn btn-ghost pick-back', onclick: function () { tap(); leaveGame(session); } }, '‹ やめる'),
          h('div', { class: 'pick-title' }, '⏳ 相手を待っています')));
        screen.appendChild(h('div', { class: 'pick-body pick-wait' },
          h('div', { class: 'pick-wait-spin', 'aria-hidden': 'true' }),
          h('p', { class: 'pick-lead' }, names + 'さんが手牌を選んでいます…'),
          mine && UI.handRow ? h('div', { class: 'pick-wait-mine' }, h('div', { class: 'pick-cap' }, 'あなたの手牌'), UI.handRow(mine, { size: 'm', showPos: true })) : null,
          h('p', { class: 'pick-hint' }, '選び終わったら自動で始まるよ')));
      }

      return cleanup;
    }
  });
})();
