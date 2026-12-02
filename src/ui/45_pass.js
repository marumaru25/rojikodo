/* U9: 'pass' 画面 — 手番交代の目隠し */
(function () {
  'use strict';
  var root = (typeof window !== 'undefined') ? window : this;
  var TG = root.TG = root.TG || {};
  var UI = TG.UI = TG.UI || {};
  if (typeof UI.register !== 'function') return;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  UI.register('pass', {
    mount: function (rootEl, params) {
      params = params || {};
      var name = (params.name && String(params.name)) || '次の人';
      var done = false;
      var ready = false;

      // 開いている modal / toast も覆い隠す全画面幕（幕そのものはタップしても進まない＝誤タップ防止）
      var scr = el('div', 'pass-screen');
      scr.setAttribute('role', 'dialog');
      scr.setAttribute('aria-label', name + 'さんの番です');

      var inner = el('div', 'pass-inner');
      inner.appendChild(el('div', 'pass-icon', '🔒'));
      inner.appendChild(el('div', 'pass-sub', params.first ? 'ゲームスタート！ 最初の番は…' : '前の人の画面は隠しました'));
      var title = el('div', 'pass-title');
      title.appendChild(el('span', 'pass-name', name));
      title.appendChild(el('span', 'pass-san', 'さんの番です'));
      inner.appendChild(title);

      var shortName = name.length <= 8;
      var steps = el('ol', 'pass-steps');
      var s1 = el('li', 'pass-step');
      s1.appendChild(el('span', 'pass-step-no', '1'));
      s1.appendChild(el('span', 'pass-step-txt', shortName ? '端末を ' + name + ' さんに渡す' : '端末を上の人に渡す'));
      var s2 = el('li', 'pass-step');
      s2.appendChild(el('span', 'pass-step-no', '2'));
      s2.appendChild(el('span', 'pass-step-txt', shortName ? name + ' さんが下のボタンを押す' : '本人が下のボタンを押す'));
      steps.appendChild(s1); steps.appendChild(s2);
      inner.appendChild(steps);

      var btn = el('button', 'pass-tap', 'ちょっと待ってね…');
      btn.type = 'button';
      btn.disabled = true;
      inner.appendChild(btn);
      inner.appendChild(el('div', 'pass-hint', 'ほかの人は画面を見ないでね 🙈'));
      scr.appendChild(inner);
      rootEl.appendChild(scr);

      try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
      try { if (UI.sound) UI.sound.play('turn'); } catch (e) {}

      // 前の人の連打で即スキップされないよう少し待つ
      var t = setTimeout(function () {
        ready = true; btn.disabled = false;
        btn.textContent = '準備OK！ 画面をひらく';
        scr.classList.add('pass-ready');
      }, 800);

      function go(ev) {
        if (ev) { try { ev.preventDefault(); ev.stopPropagation(); } catch (e) {} }
        if (!ready || done) return;
        done = true;
        btn.disabled = true;
        try { if (UI.sound) { UI.sound.unlock(); UI.sound.play('tap'); } } catch (e) {}
        try { if (typeof params.onReady === 'function') params.onReady(); } catch (e) {
          try { if (root.console) console.error(e); } catch (e2) {}
        }
      }
      // 幕のほかの場所をタップしたら、ボタンを軽くゆらして「ここを押してね」と知らせる
      var nt = null;
      function nudge(ev) {
        if (ev.target === btn) return;
        try { ev.preventDefault(); } catch (e) {}
        btn.classList.remove('pass-nudge'); void btn.offsetWidth; btn.classList.add('pass-nudge');
        clearTimeout(nt); nt = setTimeout(function () { btn.classList.remove('pass-nudge'); }, 500);
      }
      btn.addEventListener('click', go);
      scr.addEventListener('click', nudge);
      scr.addEventListener('contextmenu', function (e) { e.preventDefault(); });

      return function () {
        clearTimeout(t); clearTimeout(nt);
        btn.removeEventListener('click', go);
        scr.removeEventListener('click', nudge);
        if (scr.parentNode) scr.parentNode.removeChild(scr);
      };
    }
  });
})();
