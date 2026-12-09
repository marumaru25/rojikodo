/* U8: ホーム・設定・オンライン準備・ロビー（'home' / 'setup' / 'lobby'） */
(function () {
  'use strict';
  var G = (typeof window !== 'undefined') ? window : globalThis;
  var TG = G.TG = G.TG || {};
  TG.UI = TG.UI || {};

  // ---------- 小さな道具 ----------
  // DOM を作る（TG.UI.h と同じ呼び方。input の value/disabled を確実に反映するため自前）
  function el(tag, attrs) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'style' && typeof v === 'object') Object.keys(v).forEach(function (s) { node.style[s] = v[s]; });
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else if (k === 'value') node.value = v;
      else if (k === 'disabled') node.disabled = true;
      else node.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) add(node, arguments[i]);
    return node;
  }
  function add(node, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(node, x); }); return; }
    node.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }

  var memSettings = { sound: true, autoMemo: true, cpuSpeed: 'normal', name: '' };
  function getS(key) {
    try { if (TG.UI.settings) { var v = TG.UI.settings.get(key); if (v !== undefined && v !== null) return v; } } catch (e) {}
    return memSettings[key];
  }
  function setS(key, val) {
    memSettings[key] = val;
    try { if (TG.UI.settings) TG.UI.settings.set(key, val); } catch (e) {}
  }
  function tap(name) { try { if (TG.UI.sound && getS('sound') !== false) TG.UI.sound.play(name || 'tap'); } catch (e) {} }
  function toast(t, ms) {
    if (TG.UI.toast) TG.UI.toast(t, ms);
    else if (typeof console !== 'undefined') console.log('[toast] ' + t);
  }
  function show(name, params) { if (TG.UI.show) TG.UI.show(name, params || {}); }
  function cleanName(s) { return String(s || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 8); }
  function myName() { return cleanName(getS('name')); }
  function errText(e) { return (e && e.message) ? e.message : String(e || 'エラーが起きました'); }

  // 選択ボタンの列（人数・難易度など）
  function segmented(options, current, onChange) {
    var wrap = el('div', { class: 'home-seg', role: 'radiogroup' });
    var btns = options.map(function (o) {
      var b = el('button', {
        type: 'button', class: 'home-seg-btn' + (o.value === current ? ' is-on' : ''),
        role: 'radio', 'aria-checked': o.value === current ? 'true' : 'false',
        onclick: function () {
          tap();
          btns.forEach(function (x) { x.classList.remove('is-on'); x.setAttribute('aria-checked', 'false'); });
          b.classList.add('is-on'); b.setAttribute('aria-checked', 'true');
          onChange(o.value);
        }
      }, el('span', { class: 'home-seg-main' }, o.label), o.sub ? el('span', { class: 'home-seg-sub' }, o.sub) : null);
      return b;
    });
    add(wrap, btns);
    return wrap;
  }

  // ON/OFF スイッチ
  function switchRow(label, sub, key) {
    var on = getS(key) !== false;
    var btn = el('button', { type: 'button', class: 'home-switch' + (on ? ' is-on' : ''), role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': label },
      el('span', { class: 'home-switch-knob' }));
    btn.addEventListener('click', function () {
      on = !on;
      setS(key, on);
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      if (on) tap();
    });
    // 文字の部分を押しても切りかわる（スイッチだけだと小さくて押しにくい）
    return el('div', { class: 'home-set-row home-set-tap', onclick: function (e) { if (e.target !== btn && !btn.contains(e.target)) btn.click(); } },
      el('div', { class: 'home-set-text' }, el('div', { class: 'home-set-label' }, label), el('div', { class: 'home-set-sub' }, sub)),
      btn);
  }

  // 名前入力欄（Enter でキーボードを閉じる）
  function nameInput(value, placeholder, onInput) {
    var inp = el('input', {
      type: 'text', class: 'home-input', maxlength: '8', value: value || '', placeholder: placeholder || 'なまえ（8文字まで）',
      autocomplete: 'off', enterkeyhint: 'done', spellcheck: 'false',
      oninput: function () { onInput(inp.value); },
      onkeydown: function (e) { if (e.key === 'Enter') inp.blur(); }
    });
    return inp;
  }

  // 画面の上の帯（戻る＋タイトル）
  function topBar(title, onBack) {
    return el('div', { class: 'home-top' },
      el('button', { type: 'button', class: 'home-back', 'aria-label': 'もどる', onclick: function () { tap(); onBack(); } }, '‹ もどる'),
      el('div', { class: 'home-top-title' }, title),
      el('div', { class: 'home-top-pad' }));
  }

  // ---------- 設定 ----------
  function openSettings(onClose) {
    var body = el('div', { class: 'home-settings' },
      switchRow('効果音', 'タップや正解の音を鳴らします', 'sound'),
      el('div', { class: 'home-set-row home-set-col' },
        el('div', { class: 'home-set-label' }, 'あなたの名前'),
        nameInput(getS('name'), 'なまえ（8文字まで）', function (v) { setS('name', cleanName(v)); }),
        el('div', { class: 'home-set-sub' }, 'オンライン対戦やCPU対戦で表示されます')));
    if (TG.UI.modal) {
      var close = TG.UI.modal({ title: '⚙ 設定', body: body, actions: [{ label: 'とじる', primary: true, onClick: function () { tap(); if (close) close(); if (onClose) onClose(); } }] });
    }
  }

  // ---------- ゲーム開始 ----------
  function startGame(opts, btn) {
    tap();
    if (!TG.App || typeof TG.App.start !== 'function') { toast('ゲームの準備がまだできていません。少し待ってからもう一度押してね'); return; }
    if (btn) btn.disabled = true;
    if (opts && opts.names && !opts.name) opts.name = opts.names[0]; // session は name（単数）を読む
    try {
      Promise.resolve(TG.App.start(opts)).then(function (s) {
        // main は失敗時 toast して null を返す（reject しない）→ ボタンを戻す
        if (!s && btn) btn.disabled = false;
      }, function (e) {
        if (btn) btn.disabled = false;
        toast('はじめられませんでした：' + errText(e));
      });
    } catch (e) {
      if (btn) btn.disabled = false;
      toast('はじめられませんでした：' + errText(e));
    }
  }

  // ---------- 'home' ----------
  var MODES = [
    { mode: 'cpu', icon: '🤖', title: 'CPU対戦', desc: 'コンピューターと1対1で勝負' },
    { mode: 'hotseat', icon: '📱', title: 'ふたりで1台', desc: 'スマホを渡しあって2人で対戦' },
    { mode: 'online', icon: '🌐', title: 'オンライン対戦', desc: G.TG_FLAVOR === 'gravity' ? '公開ルームからワンタップで参加' : '部屋コードで離れた人と遊ぶ' },
    { mode: 'practice', icon: '🔍', title: 'ひとり推理練習', desc: 'CPUの5枚をじっくり当てる' }
  ];

  function logo() {
    var t = [['ロ', 'R'], ['ジ', 'B'], ['コ', 'Y'], ['ー', 'B'], ['ド', 'R']];
    return el('div', { class: 'home-logo', role: 'img', 'aria-label': 'ロジコード' },
      t.map(function (x, i) { return el('span', { class: 'home-logo-tile home-logo-' + x[1], style: { animationDelay: (i * 80) + 'ms' } }, x[0]); }));
  }

  function mountHome(root) {
    var greet = el('div', { class: 'home-greet' });
    function refreshGreet() {
      var n = myName();
      greet.textContent = n ? 'ようこそ、' + n + 'さん' : '数字タイルの推理ゲーム';
    }
    refreshGreet();

    var modes = el('div', { class: 'home-modes' }, MODES.map(function (m) {
      return el('button', { type: 'button', class: 'home-mode home-mode-' + m.mode, onclick: function () { tap(); show('setup', { mode: m.mode }); } },
        el('span', { class: 'home-mode-icon', 'aria-hidden': 'true' }, m.icon),
        el('span', { class: 'home-mode-text' },
          el('span', { class: 'home-mode-title' }, m.title),
          el('span', { class: 'home-mode-desc' }, m.desc)),
        el('span', { class: 'home-mode-arrow', 'aria-hidden': 'true' }, '›'));
    }));

    var screen = el('div', { class: 'home-screen home-home' },
      el('div', { class: 'home-hero' }, logo(), greet),
      el('button', { type: 'button', class: 'home-intro-btn' + (getS('introSeen') ? '' : ' is-new'), onclick: function () { tap(); show('intro'); } },
        el('span', { class: 'home-intro-ico', 'aria-hidden': 'true' }, '🔰'),
        el('span', null, 'はじめての方へ（30秒でわかる）'),
        el('span', { class: 'home-intro-arrow', 'aria-hidden': 'true' }, '›')),
      modes,
      el('div', { class: 'home-foot' },
        el('button', { type: 'button', class: 'home-foot-btn home-foot-rules', onclick: function () { tap(); show('rules', {}); } }, '📖 あそびかた'),
        el('button', { type: 'button', class: 'home-foot-btn', onclick: function () { tap(); openSettings(refreshGreet); } }, '⚙ 設定')));
    root.appendChild(screen);
  }

  // ---------- 'intro'（はじめての方へ：3ステップの図解、1画面） ----------
  function miniTile(c, n) {
    return el('span', { class: 'home-mt home-mt-' + c, 'aria-hidden': 'true' }, n == null ? '?' : String(n));
  }
  function mountIntro(root, params) {
    setS('introSeen', true);
    var back = function () { show((params && params.back) || 'home'); };
    var steps = [
      { no: 1, title: 'かくれた5枚を当てるゲーム',
        fig: el('div', { class: 'home-fig' },
          el('div', { class: 'home-fig-col' },
            el('div', { class: 'home-fig-cap' }, '相手の手'),
            el('div', { class: 'home-mts' }, [miniTile('H'), miniTile('H'), miniTile('H'), miniTile('H'), miniTile('H')]))),
        text: '相手の5枚の数字タイルは、小さい順に並んでいます' },
      { no: 2, title: '質問カードでヒントを集める',
        fig: el('div', { class: 'home-fig' },
          el('span', { class: 'home-fig-card' }, '赤の数の', el('br'), '合計は？'),
          el('span', { class: 'home-fig-arrow', 'aria-hidden': 'true' }, '→'),
          el('span', { class: 'home-fig-ans' }, '「9」')),
        text: '自分の番に1枚えらぶと、相手が答えます。メモ帳が自動で候補をしぼってくれます' },
      { no: 3, title: 'わかったら「宣言する！」',
        fig: el('div', { class: 'home-fig' },
          el('div', { class: 'home-mts' }, [miniTile('R', 1), miniTile('B', 2), miniTile('B', 3), miniTile('Y', 5), miniTile('R', 8)]),
          el('span', { class: 'home-fig-ok' }, '正解で勝ち！')),
        text: '左から順に全部当てたら勝ち。黄色の5だけ2枚あります。外れても次の番にまた宣言できます' }
    ];
    var list = el('ol', { class: 'home-steps' }, steps.map(function (st) {
      return el('li', { class: 'home-step' },
        el('span', { class: 'home-step-no', 'aria-hidden': 'true' }, String(st.no)),
        el('div', { class: 'home-step-main' },
          el('div', { class: 'home-step-title' }, st.title),
          st.fig,
          el('div', { class: 'home-step-text' }, st.text)));
    }));
    var tryBtn = el('button', { type: 'button', class: 'home-primary', onclick: function () { tap(); show('setup', { mode: 'practice' }); } }, '🔍 練習モードでためす');
    root.appendChild(el('div', { class: 'home-screen home-intro' },
      topBar('はじめての方へ', back),
      el('div', { class: 'home-body home-intro-body' }, list),
      el('div', { class: 'home-actions home-intro-actions' },
        tryBtn,
        el('button', { type: 'button', class: 'home-ghost', onclick: function () { tap(); show('rules', { back: 'intro' }); } }, '📖 くわしいルールを読む'))));
  }

  // ---------- ルール設定（ゲームを始める前に決める） ----------
  var MEMO_OPTS = [
    { value: true, label: 'あり', sub: '自動で消す' },
    { value: false, label: 'なし', sub: '自分で考える' }
  ];
  function currentRules() {
    return { autoMemo: getS('autoMemo') !== false };
  }
  // opts: { onChange(rules), rules（初期値） }
  function rulesBlock(opts) {
    opts = opts || {};
    var r = opts.rules || currentRules();
    function changed() { if (opts.onChange) opts.onChange({ autoMemo: r.autoMemo }); }
    return el('div', { class: 'home-rules' },
      el('div', { class: 'home-label' }, '📋 ルール設定'),
      el('div', { class: 'home-rule-row' },
        el('div', { class: 'home-rule-name' }, '自動メモ'),
        segmented(MEMO_OPTS, r.autoMemo, function (v) {
          r.autoMemo = v;
          if (!opts.noSave) setS('autoMemo', v);
          changed();
        })),
      el('div', { class: 'home-note home-rule-note' }, '自動メモ＝ありえない候補をメモ帳で自動的に消してくれる機能'));
  }

  // ---------- 'setup' ----------
  var LEVELS = [
    { value: 'easy', label: 'やさしい', sub: 'のんびり' },
    { value: 'normal', label: 'ふつう', sub: 'ほどよく' },
    { value: 'hard', label: 'つよい', sub: '本気' }
  ];
  function playersNote(n) {
    return 'あなたと相手の1対1。相手の手（5枚）を先に当てたら勝ち！';
  }
  var lastCpu = { numPlayers: 2, level: 'normal' };
  var lastHot = { numPlayers: 2, names: ['', '', '', ''] };

  function setupCpu(body, foot) {
    var note = el('div', { class: 'home-note' }, playersNote(lastCpu.numPlayers));
    add(body, [
      note,
      el('div', { class: 'home-label' }, 'CPUの強さ'),
      segmented(LEVELS, lastCpu.level, function (v) { lastCpu.level = v; }),
      el('div', { class: 'home-note' }, '迷ったら「ふつう」がおすすめ'),
      rulesBlock()
    ]);
    var btn = el('button', { type: 'button', class: 'home-primary', onclick: function () {
      var n = lastCpu.numPlayers, names = [myName() || 'あなた'];
      for (var i = 1; i < n; i++) names.push(n === 2 ? 'CPU' : 'CPU ' + i);
      startGame({ mode: 'cpu', numPlayers: n, names: names, cpuLevel: lastCpu.level, rules: currentRules() }, btn);
    } }, 'はじめる！');
    add(foot, btn);
  }

  function setupHotseat(body, foot) {
    if (!lastHot.names[0]) lastHot.names[0] = myName();
    var list = el('div', { class: 'home-names' });
    var note = el('div', { class: 'home-note' }, playersNote(lastHot.numPlayers));
    function drawNames() {
      list.textContent = '';
      for (var i = 0; i < lastHot.numPlayers; i++) {
        (function (i) {
          add(list, el('label', { class: 'home-name-row' },
            el('span', { class: 'home-name-no home-no-' + (i % 4) }, String(i + 1)),
            nameInput(lastHot.names[i], 'プレイヤー' + (i + 1), function (v) { lastHot.names[i] = v; })));
        })(i);
      }
    }
    drawNames();
    add(body, [
      note,
      el('div', { class: 'home-label' }, '名前（空なら「プレイヤー1」など）'),
      list,
      el('div', { class: 'home-note' }, '自分の番が終わったら、相手にスマホを渡してね（画面は自動でかくれます）'),
      rulesBlock()
    ]);
    var btn = el('button', { type: 'button', class: 'home-primary', onclick: function () {
      var n = lastHot.numPlayers, names = [];
      for (var i = 0; i < n; i++) names.push(cleanName(lastHot.names[i]) || 'プレイヤー' + (i + 1));
      startGame({ mode: 'hotseat', numPlayers: n, names: names, rules: currentRules() }, btn);
    } }, 'はじめる！');
    add(foot, btn);
  }

  function setupPractice(body, foot) {
    add(body, [
      el('div', { class: 'home-card' },
        el('div', { class: 'home-card-title' }, '🔍 ひとり推理練習とは？'),
        el('ul', { class: 'home-list' },
          el('li', null, 'CPUが持っている5枚のタイルを当てます'),
          el('li', null, 'CPUは質問してこないので、自分のペースで考えられます'),
          el('li', null, '質問した回数とかかった時間が記録されます'),
          el('li', null, '少ない質問で当てるほど上手！ベスト記録をめざそう'))),
      rulesBlock()
    ]);
    var btn = el('button', { type: 'button', class: 'home-primary', onclick: function () {
      startGame({ mode: 'practice', numPlayers: 2, names: [myName() || 'あなた', 'CPU'], cpuLevel: 'normal', rules: currentRules() }, btn);
    } }, '練習をはじめる！');
    add(foot, btn);
  }

  // --- オンライン: TG.Net のイベントは1回だけつなぎ、今の画面へ配る ---
  // 開始時のゲーム画面表示は main.js（TG.Net.onStart → TG.App.start）が担当。ここでは購読しない（二重 mount 防止）
  var net = { hooked: false, lobby: null, lobbyFn: null, startedFor: null };
  var PEER_WAIT_MS = 8000;
  var bootAt = Date.now();
  // 'ready' | 'loading'（PeerJS 読み込み中）| 'off'
  function isGravity() { return G.TG_FLAVOR === 'gravity'; }
  function netState() {
    if (!TG.Net || typeof TG.Net.host !== 'function') return 'off';
    if (isGravity()) return TG.Gravity && TG.Gravity.available() ? 'ready' : 'nogravity';
    var ok = TG.Transport ? !!TG.Transport.available : typeof G.Peer === 'function';
    if (ok) return 'ready';
    if (G.TG_PEER_FAILED) return 'off';
    return (Date.now() - bootAt < PEER_WAIT_MS) ? 'loading' : 'off';
  }
  function hookNet() {
    if (net.hooked || !TG.Net) return;
    net.hooked = true;
    if (typeof TG.Net.onLobby === 'function') TG.Net.onLobby(function (info) {
      net.lobby = info;
      if (net.lobbyFn) net.lobbyFn(info);
    });
  }
  function goGame(session) {
    if (!session || net.startedFor === session) return;
    net.startedFor = session;
    if (TG.App && typeof TG.App.start === 'function') {
      // main の onStart がすでに表示していれば何もしない
      if (TG.App.session === session) return;
      TG.App.start({ mode: 'online', session: session });
    } else show('game', { session: session });
  }
  // 前の部屋が残っていると「すでに部屋に入っています」になるので、作る/入る前に片付ける
  function resetNet() {
    net.lobby = null; net.myName = '';
    try { if (TG.Net && typeof TG.Net.leave === 'function') TG.Net.leave(); } catch (e) {}
  }

  function setupOnline(body, foot, root, cleanup) {
    var st = netState();
    if (isGravity()) { setupGravity(body, foot, root, cleanup, st); return; }
    if (st === 'loading') {
      // PeerJS を非同期で読み込み中 → 少し待って描き直す
      add(body, el('div', { class: 'home-card' },
        el('div', { class: 'home-card-title' }, el('span', { class: 'home-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), ' 通信の準備をしています…'),
        el('div', { class: 'home-card-text' }, '数秒で終わります。このまま待ってね。')));
      var redraw = function () { if (TG.UI.current && TG.UI.current() !== 'setup') return; show('setup', { mode: 'online' }); };
      var t = setTimeout(redraw, 700);
      var onPeer = function () { clearTimeout(t); redraw(); };
      try { G.addEventListener('tg-peer', onPeer); } catch (e) {}
      cleanup.push(function () { clearTimeout(t); try { G.removeEventListener('tg-peer', onPeer); } catch (e) {} });
      return;
    }
    if (st === 'off') {
      add(body, el('div', { class: 'home-card home-card-warn' },
        el('div', { class: 'home-card-title' }, '📡 オンラインはインターネット接続が必要です'),
        el('div', { class: 'home-card-text' }, 'Wi-Fi やモバイル通信がつながっているか確認して、「もう一度ためす」を押してね。'),
        el('div', { class: 'home-card-text' }, '通信なしで遊ぶなら「ふたりで1台」か「CPU対戦」がおすすめです。')));
      add(foot, el('button', { type: 'button', class: 'home-primary', onclick: function () {
        tap();
        if (netState() === 'ready') { show('setup', { mode: 'online' }); return; }
        toast('まだつながりません。通信を確かめてね（だめならアプリを開き直してください）');
      } }, '🔄 もう一度ためす'));
      add(foot, el('button', { type: 'button', class: 'home-ghost', onclick: function () { tap(); show('home'); } }, 'ホームにもどる'));
      return;
    }
    hookNet();
    var busy = false;
    var name = myName();
    var nameInp = nameInput(name, 'あなたの名前（8文字まで）', function (v) { name = v; setS('name', cleanName(v)); });
    var codeInp = el('input', {
      type: 'text', class: 'home-input home-code-input', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '4',
      placeholder: '1234', autocomplete: 'off', enterkeyhint: 'go', 'aria-label': '部屋コード（4桁の数字）'
    });
    var status = el('div', { class: 'home-status', 'aria-live': 'polite' }, '');
    var hostBtn = el('button', { type: 'button', class: 'home-primary', onclick: function () { doHost(); } }, '🏠 部屋を作る');
    var joinBtn = el('button', { type: 'button', class: 'home-secondary', disabled: true, onclick: function () { doJoin(); } }, '入る');
    codeInp.addEventListener('input', function () {
      var v = codeInp.value.replace(/[０-９]/g, function (d) { return String.fromCharCode(d.charCodeAt(0) - 0xFEE0); }).replace(/\D/g, '').slice(0, 4);
      if (v !== codeInp.value) codeInp.value = v;
      joinBtn.disabled = busy || v.length !== 4;
    });
    codeInp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { codeInp.blur(); if (codeInp.value.length === 4) doJoin(); } });

    function needName() {
      var n = cleanName(name);
      if (!n) { toast('先に名前を入れてね'); nameInp.focus(); return null; }
      return n;
    }
    function setBusy(b, text) {
      busy = b;
      hostBtn.disabled = b;
      joinBtn.disabled = b || codeInp.value.length !== 4;
      nameInp.disabled = b; codeInp.disabled = b;
      status.textContent = text || '';
    }
    function fail(e, what) {
      setBusy(false, '');
      var msg = errText(e);
      if (TG.UI.modal) {
        var c = TG.UI.modal({ title: what + 'できませんでした', body: el('div', { class: 'home-card-text' }, msg, el('br'), 'コードや通信を確かめて、もう一度ためしてね。'),
          actions: [{ label: 'OK', primary: true, onClick: function () { if (c) c(); } }] });
      } else toast(what + 'できませんでした：' + msg);
    }
    function doHost() {
      tap();
      var n = needName(); if (!n || busy) return;
      resetNet(); net.myName = n;
      setBusy(true, '部屋を準備しています…');
      try {
        Promise.resolve(TG.Net.host(n)).then(function (r) {
          setBusy(false, '');
          show('lobby', { code: r && r.code });
        }, function (e) { fail(e, '部屋を作'); });
      } catch (e) { fail(e, '部屋を作'); }
    }
    function doJoin() {
      tap();
      var n = needName(); if (!n || busy) return;
      var code = codeInp.value;
      if (code.length !== 4) { toast('4桁の数字を入れてね'); return; }
      resetNet(); net.myName = n;
      setBusy(true, '部屋をさがしています…');
      try {
        Promise.resolve(TG.Net.join(code, n)).then(function () {
          setBusy(false, '');
          show('lobby', { code: code });
        }, function (e) { fail(e, '部屋に入'); });
      } catch (e) { fail(e, '部屋に入'); }
    }

    add(body, [
      el('div', { class: 'home-label' }, 'あなたの名前'),
      nameInp,
      el('div', { class: 'home-card home-online-box' },
        el('div', { class: 'home-card-title' }, '自分が部屋を作る'),
        el('div', { class: 'home-card-text' }, '4桁のコードが出るので、友だちに教えてね'),
        hostBtn),
      el('div', { class: 'home-or' }, 'または'),
      el('div', { class: 'home-card home-online-box' },
        el('div', { class: 'home-card-title' }, '友だちの部屋に入る'),
        el('div', { class: 'home-code-row' }, codeInp, joinBtn)),
      status
    ]);
  }

  // ---------- GRAVITY 版のオンライン: 公開ルーム一覧からワンタップで参加・部屋を作る ----------
  function setupGravity(body, foot, root, cleanup, st) {
    if (st !== 'ready') {
      add(body, el('div', { class: 'home-card home-card-warn' },
        el('div', { class: 'home-card-title' }, '📱 オンライン対戦は GRAVITY のアプリの中で遊べます'),
        el('div', { class: 'home-card-text' }, 'ここでは「CPU対戦」「ふたりで1台」「ひとり推理練習」で遊べるよ。')));
      add(foot, el('button', { type: 'button', class: 'home-ghost', onclick: function () { tap(); show('home'); } }, 'ホームにもどる'));
      return;
    }
    hookNet();
    var busy = false, alive = true;
    cleanup.push(function () { alive = false; });
    var name = myName() || (TG.Gravity.me && TG.Gravity.me.name) || '';
    var nameInp = nameInput(name, 'あなたの名前（8文字まで）', function (v) { name = v; setS('name', cleanName(v)); });
    var pub = getS('roomPublic') !== false;
    var status = el('div', { class: 'home-status', 'aria-live': 'polite' }, '');
    var list = el('div', { class: 'home-rooms', role: 'list', 'aria-label': '公開ルーム' });
    var refreshBtn = el('button', { type: 'button', class: 'home-rooms-ref', 'aria-label': '一覧を更新', onclick: function () { tap(); load(); } }, '↻ 更新');
    var hostBtn = el('button', { type: 'button', class: 'home-primary', onclick: function () { doHost(); } }, '🏠 部屋を作る');
    var idInp = el('input', { type: 'text', class: 'home-input home-id-input', placeholder: 'ルームID', autocomplete: 'off', enterkeyhint: 'go', 'aria-label': 'ルームID' });
    var idBtn = el('button', { type: 'button', class: 'home-secondary', disabled: true, onclick: function () { doJoin(idInp.value.trim()); } }, '入る');
    idInp.addEventListener('input', function () { idBtn.disabled = busy || !/^[\w-]{1,40}$/.test(idInp.value.trim()); });

    function needName() {
      var n = cleanName(name);
      if (!n) { toast('先に名前を入れてね'); nameInp.focus(); return null; }
      return n;
    }
    function setBusy(b, text) {
      busy = b;
      hostBtn.disabled = b; nameInp.disabled = b; refreshBtn.disabled = b;
      idBtn.disabled = b || !/^[\w-]{1,40}$/.test(idInp.value.trim());
      Array.prototype.forEach.call(list.querySelectorAll('button'), function (x) { x.disabled = b || x.getAttribute('data-full') === '1'; });
      status.textContent = text || '';
    }
    function fail(e, what) {
      setBusy(false, '');
      var msg = errText(e);
      if (TG.UI.modal) {
        var c = TG.UI.modal({ title: what + 'できませんでした', body: el('div', { class: 'home-card-text' }, msg),
          actions: [{ label: 'OK', primary: true, onClick: function () { if (c) c(); } }] });
      } else toast(what + 'できませんでした：' + msg);
      load();
    }
    function doHost() {
      tap();
      var n = needName(); if (!n || busy) return;
      resetNet(); net.myName = n;
      if (TG.Net.setPublic) TG.Net.setPublic(pub);
      setBusy(true, '部屋を準備しています…');
      Promise.resolve(TG.Net.host(n)).then(function (r) {
        setBusy(false, '');
        show('lobby', { code: r && r.code });
      }, function (e) { fail(e, '部屋を作'); });
    }
    function doJoin(id) {
      tap();
      var n = needName(); if (!n || busy || !id) return;
      resetNet(); net.myName = n;
      setBusy(true, '部屋に入っています…');
      Promise.resolve(TG.Net.join(id, n)).then(function () {
        setBusy(false, '');
        show('lobby', { code: id });
      }, function (e) { fail(e, '部屋に入'); });
    }
    function load() {
      list.textContent = '';
      add(list, el('div', { class: 'home-rooms-empty' }, '読み込み中…'));
      TG.Gravity.listRooms().then(function (rooms) {
        if (!alive) return;
        list.textContent = '';
        if (!rooms.length) {
          add(list, el('div', { class: 'home-rooms-empty' }, 'いま入れる公開ルームはありません。', el('br'), '自分で部屋を作ってみよう！'));
          return;
        }
        rooms.forEach(function (r) {
          add(list, el('div', { class: 'home-room', role: 'listitem' },
            el('div', { class: 'home-room-info' },
              el('div', { class: 'home-room-name' }, 'ルーム ' + r.id),
              el('div', { class: 'home-room-meta' }, (r.full ? '満員 ' : '待っています ') + r.count + '/' + r.max + '人')),
            el('button', { type: 'button', class: 'home-room-join', 'data-full': r.full ? '1' : '0', disabled: r.full || busy ? true : null,
              onclick: function () { doJoin(r.id); } }, r.full ? '満員' : '参加')));
        });
      }, function () {
        if (!alive) return;
        list.textContent = '';
        add(list, el('div', { class: 'home-rooms-empty' }, '一覧を読み込めませんでした。「↻ 更新」を押してね'));
      });
    }
    var timer = setInterval(function () { if (alive && !busy) load(); }, 8000);
    cleanup.push(function () { clearInterval(timer); });

    add(body, [
      el('div', { class: 'home-label' }, 'あなたの名前'),
      nameInp,
      el('div', { class: 'home-rooms-head' }, el('div', { class: 'home-label' }, '🌐 公開ルーム（タップで参加）'), refreshBtn),
      list,
      el('div', { class: 'home-card home-online-box home-gv-host' },
        el('div', { class: 'home-rule-row' },
          el('div', { class: 'home-rule-name' }, '部屋の公開'),
          segmented([{ value: true, label: '公開', sub: '一覧に出る' }, { value: false, label: '非公開', sub: 'IDで招待' }], pub,
            function (v) { pub = v; setS('roomPublic', v); })),
        hostBtn),
      el('details', { class: 'home-gv-id' },
        el('summary', null, 'ルームIDで入る'),
        el('div', { class: 'home-code-row' }, idInp, idBtn)),
      status
    ]);
    load();
  }

  function mountSetup(root, params) {
    var mode = (params && params.mode) || 'cpu';
    var titles = { cpu: '🤖 CPU対戦', hotseat: '📱 ふたりで1台', online: '🌐 オンライン対戦', practice: '🔍 ひとり推理練習' };
    var cleanup = [];
    var body = el('div', { class: 'home-body' });
    var foot = el('div', { class: 'home-actions' });
    var screen = el('div', { class: 'home-screen home-setup home-setup-' + mode },
      topBar(titles[mode] || '準備', function () { show('home'); }), body, foot);
    if (mode === 'hotseat') setupHotseat(body, foot);
    else if (mode === 'practice') setupPractice(body, foot);
    else if (mode === 'online') setupOnline(body, foot, root, cleanup);
    else setupCpu(body, foot);
    if (!foot.firstChild) foot.remove();
    root.appendChild(screen);
    return function () { cleanup.forEach(function (f) { try { f(); } catch (e) {} }); };
  }

  // ---------- 'lobby' ----------
  function mountLobby(root, params) {
    hookNet();
    var info = net.lobby || { players: [], isHost: false, code: (params && params.code) || '' };
    var codeBox = el('div', { class: 'home-lobby-code', 'aria-label': '部屋コード' });
    var copyBtn = el('button', { type: 'button', class: 'home-copy', onclick: copyCode }, '📋 コピー');
    var list = el('div', { class: 'home-seats' });
    var hint = el('div', { class: 'home-note home-lobby-hint' });
    var startBtn = el('button', { type: 'button', class: 'home-primary', onclick: doStart }, 'はじめる！');
    var waitMsg = el('div', { class: 'home-wait' }, el('span', { class: 'home-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), ' ホストが始めるのを待っています');
    var foot = el('div', { class: 'home-actions' });
    var rulesWrap = el('div', { class: 'home-lobby-rules' });
    var starting = false;
    var rulesKey = '', appliedSaved = false;

    function code() { return String(info.code || (params && params.code) || ''); }
    function copyCode() {
      tap();
      var c = code();
      if (!c) return;
      var ok = function () { toast('コードをコピーしました：' + c); };
      var ng = function () { toast('コピーできませんでした。コード ' + c + ' を伝えてね'); };
      try {
        if (G.navigator && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(c).then(ok, ng);
        else ng();
      } catch (e) { ng(); }
    }
    // TG.Net.addCPU / removeSeat は失敗を Promise.reject で返す（throw しない）
    function netCall(fn) {
      try { Promise.resolve(fn()).catch(function (e) { toast(errText(e)); }); } catch (e) { toast(errText(e)); }
    }
    function addCpu() {
      tap();
      if (!TG.UI.modal) { netCall(function () { return TG.Net.addCPU('normal'); }); return; }
      var close;
      var body = el('div', { class: 'home-cpu-pick' },
        el('div', { class: 'home-card-text' }, '空いている席にCPUを入れます。強さを選んでね'),
        LEVELS.map(function (l) {
          return el('button', { type: 'button', class: 'home-secondary home-cpu-lv', onclick: function () {
            tap();
            netCall(function () { return TG.Net.addCPU(l.value); });
            if (close) close();
          } }, l.label + '（' + l.sub + '）');
        }));
      close = TG.UI.modal({ title: '🤖 CPUを入れる', body: body, actions: [{ label: 'やめる', onClick: function () { if (close) close(); } }] });
    }
    function removeSeat(idx, p) {
      tap();
      var doIt = function () { netCall(function () { return TG.Net.removeSeat(idx); }); };
      if (p.isCPU || !TG.UI.modal) { doIt(); return; }
      var close = TG.UI.modal({ title: '席を外しますか？', body: el('div', { class: 'home-card-text' }, (p.name || '参加者') + 'さんを部屋から外します。'),
        actions: [{ label: 'やめる', onClick: function () { close(); } }, { label: '外す', primary: true, onClick: function () { close(); doIt(); } }] });
    }
    function doStart() {
      tap();
      if (starting) return;
      starting = true; startBtn.disabled = true; startBtn.textContent = 'はじめています…';
      try {
        Promise.resolve(TG.Net.start()).then(function (session) { goGame(session); }, function (e) {
          starting = false; render();
          toast('はじめられませんでした：' + errText(e));
        });
      } catch (e) { starting = false; render(); toast('はじめられませんでした：' + errText(e)); }
    }
    function leave() {
      tap();
      var go = function () { net.lobbyFn = null; net.lobby = null; try { TG.Net.leave(); } catch (e) {} show('home'); };
      if (!TG.UI.modal) { go(); return; }
      var close = TG.UI.modal({ title: '部屋から出ますか？', body: el('div', { class: 'home-card-text' }, info.isHost ? 'あなたはホストなので、部屋がなくなります。' : 'もう一度入るにはコードが必要です。'),
        actions: [{ label: 'のこる', onClick: function () { close(); } }, { label: '出る', primary: true, onClick: function () { close(); go(); } }] });
    }

    function render() {
      var c = code();
      codeBox.textContent = '';
      add(codeBox, !c ? el('span', { class: 'home-code-wait' }, '準備中…')
        : /^\d{4}$/.test(c) ? c.split('').map(function (d) { return el('span', { class: 'home-code-digit' }, d); })
        : el('span', { class: 'home-code-long' }, c));
      copyBtn.disabled = !c;

      var players = info.players || [];
      // 自分の席（ホストは1番。ゲストは入った名前で探す。同名が複数なら付けない）
      var me = typeof info.me === 'number' ? info.me : (info.isHost ? 0 : -1);
      if (me < 0 && net.myName) {
        var hits = [];
        players.forEach(function (p, k) { if (!p.isCPU && p.name === net.myName) hits.push(k); });
        if (hits.length === 1) me = hits[0];
      }
      list.textContent = '';
      for (var i = 0; i < 2; i++) {
        (function (i) {
          var p = players[i];
          if (p) {
            var tag = p.isCPU ? (/^CPU/.test(p.name || '') ? null : el('span', { class: 'home-tag home-tag-cpu' }, 'CPU'))
              : (p.connected === false ? el('span', { class: 'home-tag home-tag-off' }, '通信待ち') : (i === 0 ? el('span', { class: 'home-tag home-tag-host' }, 'ホスト') : null));
            add(list, el('div', { class: 'home-seat' + (p.connected === false ? ' is-off' : '') + (i === me ? ' is-me' : '') },
              el('span', { class: 'home-name-no home-no-' + i }, String(i + 1)),
              el('span', { class: 'home-seat-name' }, p.name || ('プレイヤー' + (i + 1))),
              i === me ? el('span', { class: 'home-tag home-tag-me' }, 'あなた') : null,
              tag,
              (info.isHost && i > 0) ? el('button', { type: 'button', class: 'home-seat-x', 'aria-label': '席を外す', onclick: function () { removeSeat(i, p); } }, '×') : null));
          } else {
            add(list, el('div', { class: 'home-seat is-empty' },
              el('span', { class: 'home-name-no' }, String(i + 1)),
              el('span', { class: 'home-seat-name' }, 'あき席'),
              info.isHost ? el('button', { type: 'button', class: 'home-seat-add', onclick: addCpu }, '＋CPU') : null));
          }
        })(i);
      }

      // ルール設定: ホストが決める（ゲストは見るだけ）
      var rr = { autoMemo: !(info.rules && info.rules.autoMemo === false) };
      if (info.isHost && !appliedSaved && TG.Net && TG.Net.setRules) {
        // 前回えらんだルールを、この部屋の初期値にする
        appliedSaved = true;
        var saved = currentRules();
        if (saved.autoMemo !== rr.autoMemo) netCall(function () { return TG.Net.setRules(saved); });
      }
      var rk = (info.isHost ? 'h' : 'g') + rr.autoMemo;
      if (rk !== rulesKey) {
        rulesKey = rk;
        rulesWrap.textContent = '';
        if (info.isHost) {
          add(rulesWrap, rulesBlock({ rules: { autoMemo: rr.autoMemo }, onChange: function (r) {
            netCall(function () { return TG.Net.setRules(r); });
          } }));
        } else {
          add(rulesWrap, el('div', { class: 'home-rules home-rules-ro' },
            el('div', { class: 'home-label' }, '📋 ルール（ホストが決めます）'),
            el('div', { class: 'home-rule-chips' },
              el('span', { class: 'home-rule-chip' }, '自動メモ：' + (rr.autoMemo ? 'あり' : 'なし')))));
        }
      }

      var n = players.length;
      foot.textContent = '';
      if (info.isHost) {
        hint.textContent = n < 2 ? '友だちにコードを伝えてね。入ると名前が出ます（CPUでもOK）'
          : 'そろったよ！「はじめる！」で開始します';
        startBtn.disabled = starting || n < 2;
        startBtn.textContent = starting ? 'はじめています…' : (n < 2 ? 'あと1人必要です' : 'はじめる！');
        add(foot, startBtn);
      } else {
        hint.textContent = 'ホストがゲームを始めるのを待ってね';
        add(foot, waitMsg);
      }
    }

    var gone = false;
    net.lobbyFn = function (i) {
      if (gone) return;
      if (i && i.closed) {
        // ホストが部屋を閉じた / 席を外された / 接続が切れた
        gone = true;
        net.lobbyFn = null; net.lobby = null;
        try { TG.Net.leave(); } catch (e) {}
        show('home');
        var msg = i.reason || '部屋が閉じました';
        if (TG.UI.modal) {
          var c = TG.UI.modal({ title: '部屋から出ました', body: el('div', { class: 'home-card-text' }, msg),
            actions: [{ label: 'OK', primary: true, onClick: function () { if (c) c(); } }] });
        } else toast(msg);
        return;
      }
      info = i || info; render();
    };
    render();

    root.appendChild(el('div', { class: 'home-screen home-lobby' },
      topBar('🌐 待合室', leave),
      el('div', { class: 'home-body' },
        el('div', { class: 'home-card home-lobby-codecard' },
          el('div', { class: 'home-label' }, isGravity() ? 'ルームID' : '部屋コード'),
          el('div', { class: 'home-lobby-coderow' }, codeBox, copyBtn)),
        el('div', { class: 'home-label' }, '参加者（2人）'),
        list, hint, rulesWrap),
      foot));

    return function () { if (net.lobbyFn) net.lobbyFn = null; };
  }

  // ---------- 登録 ----------
  function reg() {
    if (!TG.UI.register) return false;
    TG.UI.register('home', { mount: mountHome });
    TG.UI.register('setup', { mount: mountSetup });
    TG.UI.register('lobby', { mount: mountLobby });
    TG.UI.register('intro', { mount: mountIntro });
    return true;
  }
  if (!reg() && typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', reg);

  TG.UI._home = { el: el, segmented: segmented, openSettings: openSettings }; // 70_rules.js からも使う
})();
