/* U3 タイル: TG.UI.tile / hiddenTile / handRow */
(function () {
  var G = typeof window !== 'undefined' ? window : globalThis;
  var TG = G.TG = G.TG || {};
  var UI = TG.UI = TG.UI || {};

  var COLOR = {
    R: { cls: 'tile-red', name: '赤', mark: '●' },
    B: { cls: 'tile-blue', name: '青', mark: '▲' },
    Y: { cls: 'tile-yellow', name: '黄', mark: '★' }
  };
  var SIZES = { s: 1, m: 1, l: 1 };

  // TG.UI.h が未定義（または読み込み順で後から定義）でも動く小さな h
  function h(tag, attrs) {
    var kids = Array.prototype.slice.call(arguments, 2);
    if (typeof UI.h === 'function' && UI.h !== h) return UI.h.apply(null, arguments);
    var el = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        var v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class' || k === 'className') el.className = v;
        else if (k === 'style' && typeof v === 'object') { for (var s in v) el.style[s] = v[s]; }
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    (function add(list) {
      list.forEach(function (c) {
        if (c == null || c === false) return;
        if (Array.isArray(c)) add(c);
        else el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
      });
    })(kids);
    return el;
  }

  function sizeOf(o) { return o && SIZES[o.size] ? o.size : 'm'; }

  function ariaOf(tile) { var c = COLOR[tile.c] || COLOR.R; return c.name + 'の' + tile.n; }

  // ドラッグ・長押しメニュー防止 + onClick ならボタン化（Enter/Space 対応）
  function finish(el, opts, extraAria) {
    el.setAttribute('draggable', 'false');
    el.addEventListener('dragstart', function (e) { e.preventDefault(); });
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    if (opts && typeof opts.onClick === 'function') {
      el.classList.add('tile-clickable');
      el.setAttribute('role', 'button');
      el.setAttribute('tabindex', '0');
      var fire = function (e) {
        if (el.classList.contains('tile-disabled')) return;
        try { if (UI.sound && UI.sound.play) UI.sound.play('tap'); } catch (_) {}
        opts.onClick(e);
      };
      el.addEventListener('click', fire);
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); fire(e); }
      });
      if (opts.selected != null) el.setAttribute('aria-pressed', opts.selected ? 'true' : 'false');
    } else {
      el.setAttribute('role', 'img');
    }
    if (extraAria) el.setAttribute('aria-label', extraAria);
    return el;
  }

  function wrapPos(face, pos, size) {
    if (pos == null) return face;
    return h('div', { class: 'tile-slot tile-slot-' + size },
      face,
      h('span', { class: 'tile-pos', 'aria-hidden': 'true' }, String(pos)));
  }

  UI.tile = function (tile, opts) {
    opts = opts || {};
    var size = sizeOf(opts);
    var c = COLOR[tile && tile.c] || COLOR.R;
    var face = h('div', {
      class: 'tile tile-face tile-' + size + ' ' + c.cls +
        (opts.selected ? ' tile-selected' : '') + (opts.faded ? ' tile-faded' : '')
    },
      h('span', { class: 'tile-num', 'aria-hidden': 'true' }, String(tile ? tile.n : '?')),
      h('span', { class: 'tile-mark', 'aria-hidden': 'true' }, c.mark));
    var label = ariaOf(tile || { c: 'R', n: '?' });
    if (opts.pos != null) label = '左から' + opts.pos + '番目 ' + label;
    if (opts.faded) label += '（候補外）';
    if (opts.selected) label += '（選択中）';
    finish(face, opts, label);
    return wrapPos(face, opts.pos, size);
  };

  UI.hiddenTile = function (opts) {
    opts = opts || {};
    var size = sizeOf(opts);
    var back = h('div', {
      class: 'tile tile-back tile-' + size +
        (opts.selected ? ' tile-selected' : '') + (opts.faded ? ' tile-faded' : '')
    },
      h('span', { class: 'tile-back-mark', 'aria-hidden': 'true' }, opts.label != null ? String(opts.label) : '?'));
    var label = (opts.pos != null ? '左から' + opts.pos + '番目 ' : '') + 'ふせてあるタイル';
    finish(back, opts, label);
    return wrapPos(back, opts.pos, size);
  };

  UI.handRow = function (hand, opts) {
    opts = opts || {};
    var size = sizeOf(opts);
    var count = hand ? hand.length : (opts.count || 0);
    var row = h('div', { class: 'tile-row tile-row-' + size, role: 'group' });
    for (var i = 0; i < count; i++) {
      var pos = i + 1;
      var o = { size: size, pos: opts.showPos ? pos : null };
      if (typeof opts.onClickPos === 'function') {
        o.onClick = (function (p) { return function () { opts.onClickPos(p); }; })(pos);
      }
      row.appendChild(hand ? UI.tile(hand[i], o) : UI.hiddenTile(o));
    }
    row.setAttribute('aria-label', hand
      ? '手のタイル: ' + hand.map(ariaOf).join('、')
      : 'ふせてあるタイル ' + count + '枚');
    return row;
  };
})();
