// U2 コア: TG.UI.h / register / show / modal / toast / settings / sound(スタブ)
// document が無い環境（Node テスト）でも読み込みだけはエラーにならないようにする。
var G = (typeof window !== 'undefined' ? window : globalThis); var TG = G.TG = G.TG || {};
(function () {
  'use strict';
  var UI = TG.UI = TG.UI || {};
  var hasDoc = typeof document !== 'undefined' && !!document.createElement;

  // ---------------------------------------------------------------- h()
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var SVG_TAGS = { svg: 1, g: 1, path: 1, circle: 1, ellipse: 1, rect: 1, line: 1, polyline: 1, polygon: 1, text: 1, tspan: 1, defs: 1, linearGradient: 1, radialGradient: 1, stop: 1, use: 1, clipPath: 1 };
  // DOM プロパティで入れた方がよいもの
  var PROP_KEYS = { value: 1, checked: 1, selected: 1, indeterminate: 1, textContent: 1 };

  function isNode(x) { return x && typeof x === 'object' && typeof x.nodeType === 'number'; }

  function appendChildren(el, kids) {
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i];
      if (c === null || c === undefined || c === false || c === true) continue;
      if (Array.isArray(c)) { appendChildren(el, c); continue; }
      if (isNode(c)) { el.appendChild(c); continue; }
      el.appendChild(document.createTextNode(String(c)));
    }
  }

  function classString(v) {
    if (v === null || v === undefined || v === false) return '';
    if (Array.isArray(v)) {
      var out = [];
      (function walk(a) { a.forEach(function (x) { if (Array.isArray(x)) walk(x); else if (x) out.push(String(x)); }); })(v);
      return out.join(' ');
    }
    if (typeof v === 'object') return Object.keys(v).filter(function (k) { return v[k]; }).join(' ');
    return String(v);
  }

  function h(tag, attrs) {
    if (!hasDoc) throw new Error('TG.UI.h: document がありません');
    var kids = Array.prototype.slice.call(arguments, 2);
    // attrs 省略（h('div', 'text') / h('div', node) / h('div', [..])）に対応
    if (attrs !== null && attrs !== undefined && (typeof attrs !== 'object' || isNode(attrs) || Array.isArray(attrs))) {
      kids.unshift(attrs); attrs = null;
    }
    var svg = SVG_TAGS[tag] === 1;
    var el = svg ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (k === 'class' || k === 'className') {
          var cs = classString(v);
          if (cs) { if (svg) el.setAttribute('class', cs); else el.className = el.className ? el.className + ' ' + cs : cs; }
        } else if (k === 'style') {
          if (v && typeof v === 'object') {
            Object.keys(v).forEach(function (sk) {
              var sv = v[sk];
              if (sv === null || sv === undefined || sv === false) return;
              if (sk.indexOf('--') === 0 || sk.indexOf('-') > 0) el.style.setProperty(sk, String(sv));
              else el.style[sk] = (typeof sv === 'number' && !/^(opacity|zIndex|flex|flexGrow|flexShrink|order|fontWeight|lineHeight|zoom)$/.test(sk)) ? sv + 'px' : String(sv);
            });
          } else if (v) el.setAttribute('style', String(v));
        } else if (k === 'dataset') {
          if (v) Object.keys(v).forEach(function (dk) { if (v[dk] !== null && v[dk] !== undefined) el.dataset[dk] = String(v[dk]); });
        } else if (k.length > 2 && k[0] === 'o' && k[1] === 'n' && typeof v === 'function') {
          el.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (k === 'ref') {
          if (typeof v === 'function') v(el);
        } else if (k === 'html') {
          // 意図的に未対応（安全のため）。文字列は children で渡す
        } else if (PROP_KEYS[k] === 1 && !svg) {
          if (v !== null && v !== undefined) el[k] = v;
        } else if (v === true) {
          el.setAttribute(k, '');
          if (!svg && k in el && typeof el[k] === 'boolean') el[k] = true;
        } else if (v === false || v === null || v === undefined) {
          // 付けない
        } else {
          el.setAttribute(k, String(v));
        }
      });
    }
    appendChildren(el, kids);
    return el;
  }
  UI.h = h;

  // ---------------------------------------------------------------- settings
  var SETTINGS_KEY = 'tagiron.settings.v1';
  var DEFAULTS = { sound: true, autoMemo: true, cpuSpeed: 'normal', name: '' };
  // いまの対局で自動メモが使えるか（ルール設定が優先。なければ端末の設定）
  function autoMemoOn(session) {
    try {
      var ss = session || (TG.App && TG.App.session);
      if (ss && typeof ss.rules === 'function') {
        var r = ss.rules();
        if (r && typeof r.autoMemo === 'boolean') return r.autoMemo;
      }
    } catch (e) { /* 下へ */ }
    try { return TG.UI.settings.get('autoMemo') !== false; } catch (e) { return true; }
  }
  var mem = null;
  var listeners = [];
  function loadSettings() {
    if (mem) return mem;
    mem = {};
    try {
      var raw = G.localStorage && G.localStorage.getItem(SETTINGS_KEY);
      if (raw) { var o = JSON.parse(raw); if (o && typeof o === 'object') mem = o; }
    } catch (e) { /* 使えない環境はメモリだけ */ }
    return mem;
  }
  function saveSettings() {
    try { if (G.localStorage) G.localStorage.setItem(SETTINGS_KEY, JSON.stringify(mem)); } catch (e) { /* メモリだけ */ }
  }
  UI.autoMemoOn = autoMemoOn;
  UI.settings = {
    defaults: DEFAULTS,
    get: function (key) {
      var s = loadSettings();
      if (Object.prototype.hasOwnProperty.call(s, key)) return s[key];
      return DEFAULTS[key];
    },
    set: function (key, val) {
      var s = loadSettings();
      var old = UI.settings.get(key);
      s[key] = val;
      saveSettings();
      if (old !== val) listeners.slice().forEach(function (fn) { try { fn(key, val, old); } catch (e) { if (G.console) console.error(e); } });
      return val;
    },
    all: function () { var o = {}, s = loadSettings(); Object.keys(DEFAULTS).concat(Object.keys(s)).forEach(function (k) { o[k] = UI.settings.get(k); }); return o; },
    onChange: function (fn) { listeners.push(fn); return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }
  };

  // ---------------------------------------------------------------- sound（スタブ。U9 が本実装）
  if (!UI.sound) UI.sound = { play: function () {}, stub: true };

  // 音を鳴らす安全なヘルパー（sound が無くても・失敗しても何もしない）
  UI.playSound = function (name) {
    try { if (UI.settings.get('sound') && UI.sound && typeof UI.sound.play === 'function') UI.sound.play(name); } catch (e) { /* 無視 */ }
  };

  // ---------------------------------------------------------------- 画面切替
  var screens = {};
  var cur = { name: null, params: null, unmount: null, el: null, cleanups: [] };

  UI.register = function (name, def) {
    if (!name || !def || typeof def.mount !== 'function') throw new Error('TG.UI.register: mount が必要です (' + name + ')');
    screens[name] = def;
  };
  UI.hasScreen = function (name) { return !!screens[name]; };
  UI.current = function () { return cur.name; };

  function appRoot() {
    var app = document.getElementById('app');
    if (!app) { app = document.createElement('div'); app.id = 'app'; document.body.appendChild(app); }
    return app;
  }

  function runUnmount() {
    var fns = cur.cleanups.slice();
    if (typeof cur.unmount === 'function') fns.unshift(cur.unmount);
    cur.unmount = null; cur.cleanups = [];
    fns.forEach(function (fn) { try { fn(); } catch (e) { if (G.console) console.error('[TG.UI] unmount エラー', e); } });
  }

  UI.show = function (name, params) {
    if (!hasDoc) return;
    var def = screens[name];
    if (!def) { if (G.console) console.error('[TG.UI] 画面がありません: ' + name); UI.toast('画面を開けませんでした'); return; }
    runUnmount();
    closeAllModals();
    // 前の画面のトースト（少し前に出したもの）は新しい画面の見出しに重ならないよう消す。
    // 直前（300ms 以内）に出したもの＝「〜しました」→画面切替 の案内は残す
    clearToasts(300);
    var app = appRoot();
    while (app.firstChild) app.removeChild(app.firstChild);
    var root = h('div', { class: 'core-screen core-screen-' + String(name).replace(/[^a-zA-Z0-9_-]/g, ''), dataset: { screen: name } });
    app.appendChild(root);
    cur.name = name; cur.params = params || {}; cur.el = root;
    var myCleanups = cur.cleanups;
    var ctx = {
      name: name,
      params: cur.params,
      show: UI.show,
      isActive: function () { return cur.el === root; },
      onCleanup: function (fn) { if (typeof fn === 'function') myCleanups.push(fn); }
    };
    try {
      var un = def.mount(root, cur.params, ctx);
      if (cur.el === root && typeof un === 'function') cur.unmount = un;
    } catch (e) {
      if (G.console) console.error('[TG.UI] 画面 ' + name + ' の表示でエラー', e);
      if (cur.el === root) {
        while (root.firstChild) root.removeChild(root.firstChild);
        root.appendChild(h('div', { class: 'core-error' },
          h('div', { class: 'core-error-title' }, 'うまく表示できませんでした'),
          h('div', { class: 'core-error-text' }, 'ごめんなさい。ホームに戻ってもう一度ためしてね。'),
          name !== 'home' && screens.home ? h('button', { class: 'core-btn core-btn-primary', type: 'button', onclick: function () { UI.show('home'); } }, 'ホームへ戻る') : null));
      }
    }
  };

  // ---------------------------------------------------------------- modal
  var modalStack = [];
  var FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

  function focusables(box) {
    return Array.prototype.filter.call(box.querySelectorAll(FOCUSABLE), function (el) {
      return !el.hidden && el.getAttribute('aria-hidden') !== 'true' && (el.offsetParent !== null || el === document.activeElement || el.getClientRects().length > 0);
    });
  }

  function closeAllModals() { modalStack.slice().reverse().forEach(function (m) { m.close('screen'); }); }
  UI.closeAllModals = closeAllModals;

  var modalSeq = 0;
  // opts: {title, body, actions:[{label, primary?, danger?, disabled?, className?, onClick(close) -> false で閉じない}],
  //        closable?(既定 true: ×と Esc で閉じられる), showX?, noDefaultAction?, size?, className?, alert?,
  //        onClose(reason)}  … reason は 'action' | 'x' | 'escape' | 'screen'（画面切替）| 'api'（返り値の close()）。
  // onClose は「どう閉じても」必ず1回だけ呼ばれる。Promise で待つ側は onClose で resolve すること。
  UI.modal = function (opts) {
    opts = opts || {};
    if (!hasDoc) {
      // document が無い環境: 表示はできないが、待っている側が止まらないよう onClose だけは呼ぶ
      var done0 = false;
      return function () { if (done0) return; done0 = true; if (typeof opts.onClose === 'function') { try { opts.onClose('api'); } catch (e) { /* 無視 */ } } };
    }
    var closable = opts.closable !== false;
    var prevFocus = document.activeElement;
    var closed = false;
    var titleId = 'core-modal-title-' + (++modalSeq);

    function close(reason) {
      if (closed) return;
      closed = true;
      if (typeof reason !== 'string') reason = 'api';
      document.removeEventListener('keydown', onKey, true);
      if (G.removeEventListener) G.removeEventListener('resize', fitActions);
      var i = modalStack.indexOf(entry); if (i >= 0) modalStack.splice(i, 1);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) { try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* 無視 */ } }
      if (typeof opts.onClose === 'function') { try { opts.onClose(reason); } catch (e) { if (G.console) console.error(e); } }
    }

    // actions を省略（または空）すると「とじる」を自動で付ける。noDefaultAction:true なら付けない
    var actions = (opts.actions && opts.actions.length) ? opts.actions : (closable && !opts.noDefaultAction ? [{ label: 'とじる', primary: true }] : []);
    var actionBtns = actions.map(function (a) {
      return h('button', {
        type: 'button',
        class: ['core-btn', a.primary ? 'core-btn-primary' : null, a.danger ? 'core-btn-danger' : null, a.className || null],
        disabled: !!a.disabled,
        onclick: function () {
          if (closed) return;
          UI.playSound('tap');
          var r;
          try { r = typeof a.onClick === 'function' ? a.onClick(close) : undefined; } catch (e) { if (G.console) console.error(e); }
          if (r !== false) close('action');   // onClick が false を返したら閉じない（エラー時は閉じて先へ進める）
        }
      }, a.label);
    });

    var bodyNode = opts.body;
    if (typeof bodyNode === 'string') bodyNode = h('p', { class: 'core-modal-text' }, bodyNode);

    var box = h('div', {
      class: ['core-modal', opts.className || null, opts.size ? 'core-modal-' + opts.size : null],
      role: opts.alert ? 'alertdialog' : 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': opts.title ? titleId : null,
      'aria-label': opts.title ? null : (opts.ariaLabel || 'お知らせ'),
      tabindex: '-1'
    },
      opts.title ? h('div', { class: 'core-modal-head' },
        h('h2', { class: 'core-modal-title', id: titleId }, opts.title),
        closable && opts.showX !== false ? h('button', { type: 'button', class: 'core-modal-x', 'aria-label': 'とじる', onclick: function () { close('x'); } }, '×') : null) : null,
      bodyNode ? h('div', { class: 'core-modal-body' }, bodyNode) : null,
      actionBtns.length ? h('div', { class: 'core-modal-actions', dataset: { count: actionBtns.length } }, actionBtns) : null);

    // 背景タップでは閉じない（誤タップ防止）。背景のタッチがページに伝わらないよう止めるだけ
    var overlay = h('div', { class: 'core-modal-overlay', onclick: function (e) { if (e.target === overlay) { box.classList.remove('core-modal-nudge'); void box.offsetWidth; box.classList.add('core-modal-nudge'); } } }, box);

    function onKey(e) {
      if (modalStack[modalStack.length - 1] !== entry) return;   // 一番上のモーダルだけ
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault(); e.stopPropagation();
        if (closable) close('escape');
        return;
      }
      if (e.key === 'Tab') {
        var f = focusables(box);
        if (!f.length) { e.preventDefault(); box.focus(); return; }
        var first = f[0], last = f[f.length - 1], act = document.activeElement;
        if (e.shiftKey && (act === first || !box.contains(act))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (act === last || !box.contains(act))) { e.preventDefault(); first.focus(); }
      }
    }

    function fitActions() {
      var bar = box.querySelector('.core-modal-actions');
      if (!bar || closed) return;
      bar.classList.remove('core-modal-actions-stack');
      bar.classList.add('core-modal-actions-measure');
      var over = false;
      for (var j = 0; j < actionBtns.length; j++) {
        // ボタンは中央寄せなので scrollWidth ではあふれが分からない。文字の幅を Range で測る
        var btn = actionBtns[j], cs = G.getComputedStyle(btn);
        var inner = btn.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        var rg = document.createRange(); rg.selectNodeContents(btn);
        // 出てくるアニメ（scale）の途中でも正しく測れるよう、見た目の倍率で割り戻す
        var k = btn.offsetWidth ? btn.getBoundingClientRect().width / btn.offsetWidth : 1;
        if (rg.getBoundingClientRect().width / (k || 1) > inner + 0.5) { over = true; break; }
      }
      bar.classList.remove('core-modal-actions-measure');
      if (over) bar.classList.add('core-modal-actions-stack');
    }

    var entry = { close: close, el: overlay };
    modalStack.push(entry);
    document.body.appendChild(overlay);
    document.addEventListener('keydown', onKey, true);
    // ボタンの文字が1行に入らない（「キャンセルす/る」のように折れる）なら、ボタンを縦に1列で並べる
    fitActions();
    if (G.addEventListener) G.addEventListener('resize', fitActions);
    // フォーカス: primary ボタン → 最初のボタン → 箱
    var target = box.querySelector('[autofocus]') || box.querySelector('.core-modal-actions .core-btn-primary') || focusables(box)[0] || box;
    try { target.focus({ preventScroll: true }); } catch (e) { /* 無視 */ }
    return close;
  };

  // 確認用の小さなヘルパー（Promise<boolean>）
  UI.confirm = function (text, okLabel, cancelLabel) {
    return new Promise(function (resolve) {
      var done = false;
      UI.modal({
        title: '確認', body: text,
        actions: [{ label: cancelLabel || 'やめる', onClick: function () { done = true; resolve(false); } },
                  { label: okLabel || 'OK', primary: true, onClick: function () { done = true; resolve(true); } }],
        onClose: function () { if (!done) resolve(false); }
      });
    });
  };

  // ---------------------------------------------------------------- toast
  var toastWrap = null;
  UI.toast = function (text, ms) {
    if (!hasDoc) return;
    if (!toastWrap || !toastWrap.parentNode) {
      toastWrap = h('div', { class: 'core-toast-wrap', role: 'status', 'aria-live': 'polite' });
      document.body.appendChild(toastWrap);
    }
    // 同時に出すのは3つまで
    while (toastWrap.children.length >= 3) toastWrap.removeChild(toastWrap.firstChild);
    // トーストは画面上部に出し、タップを下のボタンへ素通しする（pointer-events:none）
    var t = h('div', { class: 'core-toast' }, String(text));
    t._tgAt = Date.now();
    toastWrap.appendChild(t);
    var gone = false;
    function hide() {
      if (gone) return; gone = true;
      t.classList.add('core-toast-out');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 250);
    }
    setTimeout(hide, typeof ms === 'number' && ms > 0 ? ms : 2200);
    return hide;
  };
  // 出ているトーストをすべて消す（画面切替の直後などに使う）
  // olderThanMs を渡すと、それより前に出したものだけ消す
  function clearToasts(olderThanMs) {
    if (!toastWrap) return;
    var now = Date.now();
    Array.prototype.slice.call(toastWrap.children).forEach(function (t) {
      if (typeof olderThanMs === 'number' && t._tgAt && now - t._tgAt < olderThanMs) return;
      if (t.parentNode) t.parentNode.removeChild(t);
    });
  }
  UI.clearToasts = function () { clearToasts(); };

  // ---------------------------------------------------------------- アプリらしさ（長押しメニュー・ドラッグ・ピンチ防止）
  if (hasDoc && typeof document.addEventListener === 'function') {
    var isEditable = function (t) {
      return t && t.closest && !!t.closest('input,textarea,[contenteditable="true"]');
    };
    document.addEventListener('contextmenu', function (e) { if (!isEditable(e.target)) e.preventDefault(); });
    document.addEventListener('dragstart', function (e) { if (!isEditable(e.target)) e.preventDefault(); });
    document.addEventListener('selectstart', function (e) { if (!isEditable(e.target)) e.preventDefault(); });
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
  }
})();
