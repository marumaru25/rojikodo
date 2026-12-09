/* U5 メモ帳: TG.UI.memoPad({targetCount, getCands, storageKey}) -> {el, refresh()}
 * 列=位置1〜N、行=数字0〜9。各セルに 赤・青（5は黄）の小マス。
 * タップ: 空 → × → ○ → 空（手動メモ、sessionStorage）
 * 自動メモ ON: Solver の候補から「ありえない」をグレー、「確定」を強調。 */
(function () {
  var G = (typeof window !== 'undefined' ? window : globalThis);
  var TG = G.TG = G.TG || {};
  TG.UI = TG.UI || {};

  var COLOR_NAME = { R: '赤', B: '青', Y: '黄' };
  var MARKS = ['', '×', '○'];

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function loadMarks(key) {
    if (!key) return {};
    try {
      var s = G.sessionStorage && G.sessionStorage.getItem('tg-memo:' + key);
      var o = s ? JSON.parse(s) : {};
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }
  function saveMarks(key, marks) {
    if (!key) return;
    try { G.sessionStorage && G.sessionStorage.setItem('tg-memo:' + key, JSON.stringify(marks)); } catch (e) { /* 保存できなくても続行 */ }
  }

  function autoOn() {
    if (TG.UI && typeof TG.UI.autoMemoOn === 'function') return TG.UI.autoMemoOn();
    try {
      var s = TG.UI.settings;
      if (!s || typeof s.get !== 'function') return true;
      var v = s.get('autoMemo');
      return v == null ? true : !!v;
    } catch (e) { return true; }
  }

  // posMatrix 相当（TG.Solver.posMatrix があればそれを使う）: [{ 'R3': weight, ... }] 位置ごと
  function matrixOf(cands, n) {
    if (TG.Solver && typeof TG.Solver.posMatrix === 'function') {
      try { return TG.Solver.posMatrix(cands); } catch (e) { /* fallthrough */ }
    }
    var out = [];
    for (var j = 0; j < n; j++) out.push({});
    cands.forEach(function (c) {
      var w = c.weight == null ? 1 : c.weight;
      (c.hand || []).forEach(function (t, j2) {
        if (!out[j2]) out[j2] = {};
        var k = t.c + t.n; out[j2][k] = (out[j2][k] || 0) + w;
      });
    });
    return out;
  }

  function sound(name) {
    try { TG.UI.sound && TG.UI.sound.play && TG.UI.sound.play(name); } catch (e) { /* noop */ }
  }

  TG.UI.memoPad = function (opts) {
    opts = opts || {};
    var N = Math.max(1, opts.targetCount | 0 || 5);
    var storageKey = opts.storageKey || null;
    var getCands = typeof opts.getCands === 'function' ? opts.getCands : function () { return null; };
    // 自分の手牌（相手は持っていないので、どの位置にも入らない → 自動で×）
    var getOwnHand = typeof opts.getOwnHand === 'function' ? opts.getOwnHand : function () { return null; };
    var own = {}; // 'R7' -> true（黄5は自分が2枚とも持っているときだけ）
    var marks = loadMarks(storageKey);   // { '2:R7': 1|2 }  pos は 1 始まり

    var root = el('div', 'memo-pad');
    root.style.setProperty('--memo-n', N);

    // ---- 上部: 残り候補
    var head = el('div', 'memo-head');
    var count = el('div', 'memo-count');
    var clearBtn = el('button', 'memo-clear', '自分の印を消す');
    clearBtn.type = 'button';
    head.appendChild(count);
    head.appendChild(clearBtn);
    root.appendChild(head);

    var list = el('div', 'memo-list');
    root.appendChild(list);

    // ---- グリッド
    var grid = el('div', 'memo-grid');
    var corner = el('div', 'memo-corner', '数');
    corner.setAttribute('aria-hidden', 'true');
    grid.appendChild(corner);
    for (var p = 1; p <= N; p++) grid.appendChild(el('div', 'memo-colhead', p + '番目')); // 左から何枚目のタイルか

    var cellMap = {}; // 'pos:key' -> button
    for (var n = 0; n <= 9; n++) {
      grid.appendChild(el('div', 'memo-rowhead' + (n === 5 ? ' is-five' : ''), n + ''));
      for (p = 1; p <= N; p++) {
        var cell = el('div', 'memo-cell' + (n === 5 ? ' is-five' : ''));
        var colors = n === 5 ? ['Y'] : ['R', 'B'];
        colors.forEach(function (c) {
          var b = el('button', 'memo-mini memo-' + c);
          b.type = 'button';
          var id = p + ':' + c + n;
          b.setAttribute('data-id', id);
          b.setAttribute('aria-label', p + '番目 ' + COLOR_NAME[c] + 'の' + n);
          cellMap[id] = b;
          cell.appendChild(b);
        });
        grid.appendChild(cell);
      }
    }
    root.appendChild(grid);

    // 凡例（色つきマスの意味を初めての人にも分かるように）
    var legend = el('div', 'memo-legend');
    legend.setAttribute('aria-hidden', 'true');
    function legendItem(cls, mark, text) {
      var it = el('span', 'memo-legend-item');
      var sw = el('span', 'memo-legend-sw ' + cls, mark);
      it.appendChild(sw); it.appendChild(document.createTextNode(text));
      return it;
    }
    var lgAlive = legendItem('memo-R', '', 'ありえる');
    var lgDead = legendItem('memo-R is-dead', '', 'ありえない（自動）');
    var lgSure = legendItem('memo-R is-sure', '', '確定');
    legend.appendChild(lgAlive); legend.appendChild(lgDead); legend.appendChild(lgSure);
    root.appendChild(legend);
    var ownLegend = el('div', 'memo-legend memo-legend-own');
    ownLegend.setAttribute('aria-hidden', 'true');
    ownLegend.appendChild(legendItem('memo-R is-own', '×', '自分の手牌（相手は持っていない）'));
    root.appendChild(ownLegend);

    // タップの説明（×・○ の見本つき）
    var hint = el('div', 'memo-hint');
    hint.appendChild(el('span', 'memo-hint-lead', 'タップで印：'));
    function hintStep(cls, mark, text) {
      var it = el('span', 'memo-legend-item');
      it.appendChild(el('span', 'memo-legend-sw ' + cls, mark));
      it.appendChild(document.createTextNode(text));
      return it;
    }
    hint.appendChild(hintStep('memo-B is-x', '×', 'ちがう'));
    hint.appendChild(el('span', 'memo-hint-arrow', '→'));
    hint.appendChild(hintStep('memo-B is-o', '○', 'これかも'));
    hint.appendChild(el('span', 'memo-hint-arrow', '→'));
    hint.appendChild(el('span', 'memo-legend-item', '消える'));
    root.appendChild(hint);

    // ---- 操作
    function onTap(ev) {
      var t = ev.target;
      while (t && t !== grid && !(t.getAttribute && t.getAttribute('data-id'))) t = t.parentNode;
      if (!t || t === grid) return;
      ev.preventDefault();
      var id = t.getAttribute('data-id');
      if (own[id.split(':')[1]]) {
        if (TG.UI.toast) TG.UI.toast('自分の手牌にあるタイルなので、相手は持っていません');
        return;
      }
      var v = ((marks[id] | 0) + 1) % 3;
      if (v) marks[id] = v; else delete marks[id];
      saveMarks(storageKey, marks);
      paintCell(id);
      sound('tap');
    }
    grid.addEventListener('click', onTap);
    grid.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    clearBtn.addEventListener('click', function () {
      if (!Object.keys(marks).length) {
        if (TG.UI.toast) TG.UI.toast('自分でつけた印（×・○）はまだありません');
        return;
      }
      var doClear = function () {
        marks = {}; saveMarks(storageKey, marks); refresh();
      };
      if (TG.UI.modal) {
        var close = TG.UI.modal({
          title: '自分の印を消す？',
          body: el('p', 'memo-confirm', '×・○ をすべて消します。自動メモはそのままです。'),
          actions: [
            { label: 'やめる', onClick: function () { close && close(); } },
            { label: '消す', primary: true, onClick: function () { doClear(); close && close(); } }
          ]
        });
      } else doClear();
    });

    // ---- 表示
    var auto = { on: false, mat: null, total: 0 };

    function paintCell(id) {
      var b = cellMap[id];
      if (!b) return;
      var isOwn = !!own[id.split(':')[1]];
      var m = isOwn ? 0 : (marks[id] | 0);
      b.textContent = isOwn ? '×' : MARKS[m];
      b.classList.toggle('is-own', isOwn);
      b.classList.toggle('is-x', m === 1);
      b.classList.toggle('is-o', m === 2);
      var dead = false, sure = false;
      if (auto.on && auto.mat) {
        var parts = id.split(':');
        var col = auto.mat[(+parts[0]) - 1] || {};
        var w = col[parts[1]] || 0;
        dead = w <= 0;
        sure = auto.total > 0 && w >= auto.total;
      }
      b.classList.toggle('is-dead', dead);
      b.classList.toggle('is-sure', sure);
      var base = b.getAttribute('data-label');
      if (!base) { base = b.getAttribute('aria-label') || ''; b.setAttribute('data-label', base); }
      var extra = [];
      if (isOwn) extra.push('自分の手牌なので×');
      if (m === 1) extra.push('×ちがう');
      if (m === 2) extra.push('○これかも');
      if (dead) extra.push('自動: ありえない');
      if (sure) extra.push('自動: 確定');
      b.setAttribute('aria-label', base + (extra.length ? '（' + extra.join('・') + '）' : ''));
    }

    function tileChip(t) {
      return el('span', 'memo-chip memo-chip-' + t.c, t.n + '');
    }

    function refreshOwn() {
      own = {};
      var hand = null;
      try { hand = getOwnHand(); } catch (e) { hand = null; }
      var y5 = 0;
      (hand || []).forEach(function (t) {
        if (!t) return;
        if (t.n === 5) y5++;
        else own[t.c + t.n] = true;
      });
      if (y5 >= 2) own.Y5 = true;
      ownLegend.hidden = !Object.keys(own).length;
    }

    function refresh() {
      refreshOwn();
      var cands = null;
      try { cands = getCands(); } catch (e) { cands = null; }
      auto.on = autoOn() && Array.isArray(cands);
      auto.mat = null; auto.total = 0;
      list.textContent = '';
      list.hidden = true;

      if (auto.on) {
        auto.mat = matrixOf(cands, N);
        cands.forEach(function (c) { auto.total += (c.weight == null ? 1 : c.weight); });
        var k = cands.length;
        count.textContent = '';
        if (k === 0) {
          count.appendChild(el('span', 'memo-count-warn', '候補が見つかりません'));
        } else {
          count.appendChild(document.createTextNode('残り候補 '));
          count.appendChild(el('b', 'memo-count-num' + (k === 1 ? ' is-one' : ''), k.toLocaleString('ja-JP')));
          count.appendChild(document.createTextNode(' 通り'));
          if (k === 1) count.appendChild(el('span', 'memo-count-tip', ' これで宣言できます！'));
        }
        if (k > 0 && k <= 10) {
          list.hidden = false;
          var sorted = cands.slice().sort(function (a, b) { return (b.weight || 1) - (a.weight || 1); });
          sorted.forEach(function (c, i) {
            var row = el('div', 'memo-cand');
            row.appendChild(el('span', 'memo-cand-no', (i + 1) + ''));
            (c.hand || []).forEach(function (t) { row.appendChild(tileChip(t)); });
            list.appendChild(row);
          });
        }
      } else {
        count.textContent = autoOn() ? '自分の印' : '自分の印（自動メモ OFF）';
      }
      root.classList.toggle('is-auto', auto.on);
      lgAlive.hidden = lgDead.hidden = lgSure.hidden = !auto.on;
    legend.hidden = !auto.on;
      for (var id in cellMap) paintCell(id);
    }

    // ---- 宣言のための提案: メモ（×・○・自分の手牌・自動メモ）と矛盾しない並びを、ありえそうな順に
    function allowed(pos, key, hasO) {
      if (own[key]) return false;
      var m = marks[pos + ':' + key] | 0;
      if (m === 1) return false;
      if (hasO[pos] && m !== 2) return false;          // ○を付けた位置は ○ のタイルだけ
      if (auto.on && auto.mat) {
        var w = (auto.mat[pos - 1] || {})[key] || 0;
        if (w <= 0) return false;
      }
      return true;
    }
    function suggest(limit) {
      refreshOwn();
      var cands = null;
      try { cands = getCands(); } catch (e) { cands = null; }
      auto.on = autoOn() && Array.isArray(cands);
      auto.mat = auto.on ? matrixOf(cands, N) : null;
      var hasO = {};
      Object.keys(marks).forEach(function (id) { if (marks[id] === 2) hasO[id.split(':')[0]] = true; });
      var out = [];
      function fits(hand) {
        for (var i = 0; i < hand.length; i++) if (!allowed(i + 1, hand[i].c + hand[i].n, hasO)) return false;
        return true;
      }
      if (auto.on) {
        cands.forEach(function (c) { if (c.hand && c.hand.length === N && fits(c.hand)) out.push({ hand: c.hand, weight: c.weight == null ? 1 : c.weight }); });
      } else if (TG.Tiles && TG.Tiles.ALL) {
        // 自動メモなし: 自分の手牌を除いた残りから、印と合う並びを全部数える
        var pool = TG.Tiles.ALL.slice();
        var ownHand = null; try { ownHand = getOwnHand(); } catch (e) { ownHand = null; }
        (ownHand || []).forEach(function (t) {
          for (var i = 0; i < pool.length; i++) if (pool[i].n === t.n && pool[i].c === t.c) { pool.splice(i, 1); return; }
        });
        var seen = {}, pick = [];
        (function rec(start) {
          if (pick.length === N) {
            var hand = TG.Tiles.sort(pick.slice());
            if (!fits(hand)) return;
            var k = TG.Tiles.handKey(hand);
            if (seen[k]) seen[k].weight++; else { seen[k] = { hand: hand, weight: 1 }; out.push(seen[k]); }
            return;
          }
          for (var i = start; i < pool.length; i++) { pick.push(pool[i]); rec(i + 1); pick.pop(); }
        })(0);
      }
      out.sort(function (a, b) { return b.weight - a.weight; });
      var total = out.length, tw = 0;
      out.forEach(function (c) { tw += c.weight; });
      return { total: total, totalWeight: tw, auto: auto.on, marked: Object.keys(marks).length > 0, list: out.slice(0, limit || 20) };
    }

    refresh();
    return { el: root, refresh: refresh, suggest: suggest };
  };
})();
