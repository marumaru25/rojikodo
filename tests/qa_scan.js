'use strict';
// QA 機械チェック: 全画面 × 6サイズで「文字切れ・重なり・12px未満・44px未満・行間・変な改行・はみ出し・スクロール」を調べる
// 使い方: node tests/qa_scan.js [シーン名の一部...]   （先に node build.js）
// 出力: review/qa_scan.md, review/qa_scan.json, 問題のある画面だけ review/shots/qa_scan_<シーン>_<サイズ>.png
// 問題（error）があれば exit 1。info（参考）は exit に影響しない。
var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');
var HTML = path.join(ROOT, 'dist', 'tagiron.html');
var SHOTS = path.join(ROOT, 'review', 'shots');
var chromium;
try { chromium = require(path.join(ROOT, 'node_modules', 'playwright')).chromium; }
catch (e) { try { chromium = require('playwright').chromium; } catch (e2) { console.error('playwright がありません'); process.exit(2); } }

var SIZES = [[360, 640], [375, 667], [390, 844], [430, 932], [768, 1024], [1280, 800]];
if (process.env.SIZES) SIZES = process.env.SIZES.split(',').map(function (z) { return z.split('x').map(Number); });
var FILTER = process.argv.slice(2);

// ------------------------------------------------------------------ ページ内の検査（文字列化して evaluate する）
function inPageScan() {
  var issues = [];
  var VW = innerWidth, VH = innerHeight;
  function desc(el) {
    if (!el || !el.tagName) return '?';
    var c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    return el.tagName.toLowerCase() + (c ? '.' + c : '');
  }
  function txt(el) { return (el.innerText || el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 24); }
  function visible(el) {
    var b = el.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) return false;
    for (var p = el; p && p.nodeType === 1; p = p.parentElement) {
      var s = getComputedStyle(p);
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return false;
    }
    if (b.right < 0 || b.bottom < 0 || b.left > VW || b.top > VH) return false;
    return true;
  }
  function add(type, el, detail, level) {
    issues.push({ type: type, level: level || 'error', sel: desc(el), path: desc(el.parentElement) + '>' + desc(el), text: txt(el), detail: detail });
  }
  // 直下に文字を持つ要素
  function ownText(el) {
    var t = '';
    for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) t += n.nodeValue;
    return t.replace(/\s+/g, '');
  }
  function textRects(el) {
    var out = [];
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
      var r = document.createRange(); r.selectNodeContents(n);
      var rs = r.getClientRects();
      for (var i = 0; i < rs.length; i++) if (rs[i].width > 0.5 && rs[i].height > 0.5) out.push(rs[i]);
    }
    return out;
  }
  function scrollBox(p) { var s = getComputedStyle(p); return /(auto|scroll)/.test(s.overflowX + ' ' + s.overflowY); }
  function clipBox(p) { var s = getComputedStyle(p); return /(hidden|clip)/.test(s.overflowX + ' ' + s.overflowY); }

  // モーダルが開いているときは一番上のモーダルだけを見る（後ろの画面は見えないので対象外）
  var ovs = document.querySelectorAll('.core-modal-overlay');
  var roots = ovs.length ? [ovs[ovs.length - 1]] : Array.prototype.slice.call(document.querySelectorAll('#app'));
  // 祖先の overflow で見えている範囲だけに切った矩形
  function clipRect(el, r) {
    var c = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (var p = el; p && p !== document.body; p = p.parentElement) {
      var s = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(s.overflowX + ' ' + s.overflowY)) {
        var b = p.getBoundingClientRect();
        c.left = Math.max(c.left, b.left); c.top = Math.max(c.top, b.top); c.right = Math.min(c.right, b.right); c.bottom = Math.min(c.bottom, b.bottom);
      }
    }
    c.right = Math.min(c.right, VW); c.bottom = Math.min(c.bottom, VH);
    return (c.right - c.left > 0.5 && c.bottom - c.top > 0.5) ? c : null;
  }
  var all = [];
  roots.forEach(function (r) { all.push(r); r.querySelectorAll('*').forEach(function (e) { all.push(e); }); });
  all = all.filter(function (e, i) { return all.indexOf(e) === i; });
  var textEls = [];

  all.forEach(function (el) {
    if (!visible(el)) return;
    if (el.closest('[aria-hidden="true"]') && !ownText(el)) return;
    var s = getComputedStyle(el);
    var own = ownText(el);
    if (own) {
      var rects = textRects(el);
      if (!rects.length) return;
      textEls.push({ el: el, rects: rects.map(function (r) { return clipRect(el, r); }).filter(Boolean) });
      var fs = parseFloat(s.fontSize);
      // 12px 未満
      var deco = !!el.closest('[aria-hidden="true"]');
      if (fs < 11.95) add('小さい文字(<12px)', el, fs.toFixed(1) + 'px' + (deco ? '（飾り/aria-hidden）' : ''), deco ? 'warn' : 'error');
      // 文字切れ（要素自身）
      var clipX = /(hidden|clip)/.test(s.overflowX), clipY = /(hidden|clip)/.test(s.overflowY);
      if (!/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && s.display !== 'inline') {
        if (s.textOverflow === 'ellipsis') add('省略表示(…)', el, 'scrollW ' + el.scrollWidth + ' > ' + el.clientWidth, 'warn');
        else if (clipX) add('文字切れ(横)', el, 'scrollW ' + el.scrollWidth + ' > ' + el.clientWidth);
        else if (el.scrollWidth > el.clientWidth + 6) add('文字が枠からはみ出す(横)', el, 'scrollW ' + el.scrollWidth + ' > ' + el.clientWidth, 'warn');
      }
      if (!/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 0 && s.display !== 'inline') {
        var clamp = s.webkitLineClamp && s.webkitLineClamp !== 'none';
        if (clipY && clamp) add('省略表示(行数制限…)', el, 'scrollH ' + el.scrollHeight + ' > ' + el.clientHeight + ' clamp=' + s.webkitLineClamp, 'warn');
        else if (clipY) add('文字切れ(縦)', el, 'scrollH ' + el.scrollHeight + ' > ' + el.clientHeight);
        else if (el.scrollHeight > el.clientHeight + 6) add('文字が枠からはみ出す(縦)', el, 'scrollH ' + el.scrollHeight + ' > ' + el.clientHeight, 'warn');
      }
      // 祖先の overflow:hidden で文字が切られている／画面外
      var tb = { l: 1e9, t: 1e9, r: -1e9, b: -1e9 };
      var selfClip = /(hidden|clip)/.test(s.overflowX + ' ' + s.overflowY);
      var eb = el.getBoundingClientRect();
      var rects2 = selfClip ? rects.map(function (r) { return { left: Math.max(r.left, eb.left), top: Math.max(r.top, eb.top), right: Math.min(r.right, eb.right), bottom: Math.min(r.bottom, eb.bottom) }; }).filter(function (r) { return r.right > r.left && r.bottom > r.top; }) : rects;
      if (!rects2.length) rects2 = rects;
      rects2.forEach(function (r) { tb.l = Math.min(tb.l, r.left); tb.t = Math.min(tb.t, r.top); tb.r = Math.max(tb.r, r.right); tb.b = Math.max(tb.b, r.bottom); });
      var inScroll = false;
      for (var p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (scrollBox(p)) { inScroll = true; break; }
        if (clipBox(p)) {
          var pb = p.getBoundingClientRect();
          if (tb.l < pb.left - 1 || tb.r > pb.right + 1 || tb.t < pb.top - 1 || tb.b > pb.bottom + 1) {
            add('文字切れ(親で切られる)', el, desc(p) + ' に対して ' + Math.round(Math.max(pb.left - tb.l, tb.r - pb.right, pb.top - tb.t, tb.b - pb.bottom)) + 'px はみ出し');
            break;
          }
        }
      }
      if (!inScroll && (tb.l < -1 || tb.t < -1 || tb.r > VW + 1 || tb.b > VH + 1)) add('画面外の文字', el, 'text rect ' + [tb.l, tb.t, tb.r, tb.b].map(Math.round).join(','));
      // 複数行
      var tops = [];
      rects.forEach(function (r) { var t = Math.round(r.top); if (!tops.some(function (x) { return Math.abs(x - t) < 3; })) tops.push(t); });
      if (tops.length > 1) {
        var lh = s.lineHeight === 'normal' ? fs * 1.2 : parseFloat(s.lineHeight);
        if (lh / fs < 1.195) add('行間がせまい(複数行で<1.2)', el, 'line-height ' + (lh / fs).toFixed(2));
        // 最後の行が1文字だけ（日本語の変な改行）
        var nodes = [];
        for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && n.nodeValue.trim()) nodes.push(n);
        var last = nodes[nodes.length - 1];
        if (last && last.nodeValue.length < 300 && el.children.length === 0) {
          var v = last.nodeValue.replace(/\s+$/, ''), lastTop = null, cnt = 0;
          for (var i = v.length - 1; i >= 0; i--) {
            var rr = document.createRange(); rr.setStart(last, i); rr.setEnd(last, i + 1);
            var cr = rr.getClientRects()[0]; if (!cr) continue;
            if (lastTop === null) lastTop = cr.top;
            if (Math.abs(cr.top - lastTop) > 3) break;
            if (!/[\s。、！？!?」）)…ー〜]/.test(v[i])) cnt++;
          }
          if (cnt <= 1) add('変な改行(最後の行が1文字)', el, '最終行の文字数 ' + cnt, 'warn');
        }
      }
    }
    // 44px 未満のタップ領域
    var tappable = el.matches('button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="radio"], [role="switch"], [onclick]') ||
      (s.cursor === 'pointer' && !(el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer'));
    if (tappable && !el.disabled) {
      var b = el.getBoundingClientRect();
      if (b.width < 43.5 || b.height < 43.5) {
        // ::before 等でタップ領域を広げているかを elementFromPoint で確かめる
        var cx = b.left + b.width / 2, cy = b.top + b.height / 2, ok = true;
        var pts = [];
        if (b.width < 43.5) pts.push([cx - 21, cy], [cx + 21, cy]);
        if (b.height < 43.5) pts.push([cx, cy - 21], [cx, cy + 21]);
        pts.forEach(function (pt) {
          var hit = document.elementFromPoint(pt[0], pt[1]);
          if (!hit || !(hit === el || el.contains(hit))) ok = false;
        });
        if (!ok) add('タップ領域が44px未満', el, Math.round(b.width) + 'x' + Math.round(b.height));
      }
    }
  });

  // 文字同士の重なり
  for (var i = 0; i < textEls.length; i++) {
    for (var j = i + 1; j < textEls.length; j++) {
      var A = textEls[i], B = textEls[j];
      if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
      var hit = false;
      A.rects.forEach(function (ra) { B.rects.forEach(function (rb) {
        var w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        var h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 2 && h > 3) hit = true;
      }); });
      if (!hit) continue;
      // 上に被さっている（スクロールで隠れる等）場合を除くため、片方が実際に見えているか
      var soft = A.el.closest('[aria-hidden="true"], .rules-more') || B.el.closest('[aria-hidden="true"], .rules-more');
      var issue = { type: soft ? '文字の重なり(飾り/意図した重ね)' : '文字の重なり', level: soft ? 'warn' : 'error', sel: desc(A.el) + ' × ' + desc(B.el), path: desc(A.el) + ' × ' + desc(B.el), text: txt(A.el) + ' / ' + txt(B.el), detail: '' };
      issues.push(issue);
    }
  }
  // ボタン同士の重なり
  var btns = all.filter(function (e) { return e.matches('button') && visible(e); });
  for (var k = 0; k < btns.length; k++) for (var m = k + 1; m < btns.length; m++) {
    if (btns[k].contains(btns[m]) || btns[m].contains(btns[k])) continue;
    var a = clipRect(btns[k], btns[k].getBoundingClientRect()), c = clipRect(btns[m], btns[m].getBoundingClientRect());
    if (!a || !c) continue;
    var ww = Math.min(a.right, c.right) - Math.max(a.left, c.left), hh = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
    if (ww > 3 && hh > 3) issues.push({ type: 'ボタンの重なり', level: 'error', sel: desc(btns[k]) + ' × ' + desc(btns[m]), path: '', text: txt(btns[k]) + ' / ' + txt(btns[m]), detail: Math.round(ww) + 'x' + Math.round(hh) });
  }
  // 既知・受け入れ済み（理由つき）→ level 'known'（exit コードに数えない）
  var KNOWN = [
    { type: 'タップ領域が44px未満', sel: /memo-mini/, why: 'メモ方眼は 10行×最大5列×2色を1画面に収めるため小さい（行のすき間もタップ可）' },
    { type: 'タップ領域が44px未満', sel: /game-title-last/, why: '低い画面の「直前」行。上はパネルの端で切れるが下方向に広げてある。同じ内容は「ログ」タブでも見られる' }
  ];
  issues.forEach(function (x) { KNOWN.forEach(function (k) { if (x.level === 'error' && x.type === k.type && k.sel.test(x.sel)) { x.level = 'known'; x.detail += ' ／既知: ' + k.why; } }); });
  // ページスクロール・user-select
  var se = document.scrollingElement || document.documentElement;
  if (se.scrollHeight > VH + 1 || se.scrollWidth > VW + 1) issues.push({ type: 'ページがスクロールできる', level: 'error', sel: 'html', path: '', text: '', detail: se.scrollWidth + 'x' + se.scrollHeight });
  var us = getComputedStyle(document.body).userSelect || getComputedStyle(document.body).webkitUserSelect;
  if (us !== 'none') issues.push({ type: 'user-select が none でない', level: 'error', sel: 'body', path: '', text: '', detail: us });
  return issues;
}

// ------------------------------------------------------------------ シーン（画面）
async function W(page, ms) { await page.waitForTimeout(ms); }
async function startGame(page, opts) {
  await page.evaluate(function (o) { try { TG.UI.settings.set('cpuSpeed', 'fast'); } catch (e) {} TG.App.start(o); }, opts);
  await W(page, 700);
}
async function waitMyTurn(page, ms) {
  var T = Date.now();
  while (Date.now() - T < (ms || 15000)) {
    var st = await page.evaluate(function () {
      var o = document.querySelector('.core-modal-overlay');
      if (o) { var x = o.querySelector('.core-modal-x') || o.querySelector('.core-modal-actions .core-btn-primary'); if (x) x.click(); return 'modal'; }
      return document.querySelector('.game-turn-mine') ? 'mine' : 'wait';
    });
    if (st === 'mine') return true;
    await W(page, 300);
  }
  return false;
}
async function clickFirst(page, sel) {
  var l = page.locator(sel); var n = await l.count();
  for (var i = 0; i < n; i++) if (await l.nth(i).isVisible().catch(function () { return false; })) {
    try { await l.nth(i).click({ timeout: 3000 }); return true; } catch (e) { return false; }
  }
  return false;
}
async function tapCardToAnswer(page) {
  // カードをタップ → (数字選択) → 「質問する」 → 答えモーダル
  await clickFirst(page, '.card-field .card-tappable'); await W(page, 400);
  for (var g = 0; g < 4; g++) {
    var t = await page.locator('.core-modal-title').last().textContent().catch(function () { return ''; }) || '';
    if (t.indexOf('答え') >= 0) return true;
    if (await page.locator('.card-numbtn').count()) { await page.locator('.card-numbtn').first().click(); await W(page, 400); continue; }
    if (t.indexOf('このカード') >= 0) { await page.locator('.core-modal-actions .core-btn', { hasText: '質問する' }).first().click({ timeout: 3000 }).catch(function () {}); await W(page, 900); continue; }
    await W(page, 400);
  }
  return false;
}
async function toResult(page, tab) {
  await startGame(page, { mode: 'cpu', numPlayers: 2, names: ['あなた'], cpuLevel: 'easy', seed: 7 });
  await waitMyTurn(page);
  await page.evaluate(function () {
    var s = TG.App.session, st = s.getState();
    return s.act({ type: 'declare', guess: st.players[1].hand });
  });
  await W(page, 3500);
  if (tab) { await clickFirst(page, '.res-tab:nth-child(2)'); await W(page, 900); }
}

var SCENES = [
  ['home', async function (p) { await W(p, 300); }],
  ['settings', async function (p) { await clickFirst(p, 'button.home-foot-btn:has-text("設定")'); await W(p, 500); }],
  ['intro', async function (p) { await p.evaluate(function () { TG.UI.show('intro'); }); await W(p, 400); }],
  ['setup_cpu', async function (p) { await p.evaluate(function () { TG.UI.show('setup', { mode: 'cpu' }); }); await W(p, 400); }],
  ['setup_hotseat', async function (p) { await p.evaluate(function () { TG.UI.show('setup', { mode: 'hotseat' }); }); await W(p, 300); await clickFirst(p, '.home-seg-btn:has-text("4人")'); await W(p, 300); }],
  ['setup_practice', async function (p) { await p.evaluate(function () { TG.UI.show('setup', { mode: 'practice' }); }); await W(p, 400); }],
  ['setup_online', async function (p) { await p.evaluate(function () { TG.UI.show('setup', { mode: 'online' }); }); await W(p, 1500); }],
  ['lobby', async function (p) { await p.evaluate(function () { TG.UI.show('lobby', { code: 'ABCD' }); }); await W(p, 600); }]
];
for (var rp = 0; rp < 8; rp++) (function (i) {
  SCENES.push(['rules_' + i, async function (p) { await p.evaluate(function (n) { TG.UI.show('rules', { page: n }); }, i); await W(p, 400); }]);
})(rp);
SCENES = SCENES.concat([
  ['game_cpu2_field', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 2, names: ['あなた'], cpuLevel: 'easy', seed: 3 }); await waitMyTurn(p); }],
  ['game_cpu2_memo', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 2, names: ['あなた'], cpuLevel: 'easy', seed: 3 }); await waitMyTurn(p); await clickFirst(p, '.game-tab:has-text("メモ")'); await W(p, 400); }],
  ['game_cpu2_log', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 2, names: ['あなた'], cpuLevel: 'easy', seed: 3 }); await waitMyTurn(p); await tapCardToAnswer(p); await waitMyTurn(p); await clickFirst(p, '.game-tab:has-text("ログ")'); await W(p, 400); }],
  ['game_cpu3_field', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 3, names: ['あなた'], cpuLevel: 'easy', seed: 5 }); await waitMyTurn(p); }],
  ['game_cpu4_field', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 4, names: ['あなた'], cpuLevel: 'easy', seed: 5 }); await waitMyTurn(p); }],
  ['game_cpu4_memo', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 4, names: ['あなた'], cpuLevel: 'easy', seed: 5 }); await waitMyTurn(p); await clickFirst(p, '.game-tab:has-text("メモ")'); await W(p, 400); }],
  ['ask_confirm', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 2, names: ['あなた'], cpuLevel: 'easy', seed: 3 }); await waitMyTurn(p); await clickFirst(p, '.card-field .card-tappable'); await W(p, 500); }],
  ['ask_confirm2', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 2, names: ['あなた'], cpuLevel: 'easy', seed: 3 }); await waitMyTurn(p); await clickFirst(p, '.card-field .card-tappable'); await W(p, 500); if (await p.locator('.card-numbtn').count()) { await p.locator('.card-numbtn').first().click(); await W(p, 500); } }],
  ['answer_modal', async function (p) { await startGame(p, { mode: 'practice', numPlayers: 2, names: ['あなた'], seed: 3 }); await tapCardToAnswer(p); await W(p, 2300); }],
  ['game_menu', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 2, names: ['あなた'], cpuLevel: 'easy', seed: 3 }); await waitMyTurn(p); await clickFirst(p, '.game-menu-btn'); await W(p, 500); }],
  ['declare_dialog', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 2, names: ['あなた'], cpuLevel: 'easy', seed: 3 }); await waitMyTurn(p); await clickFirst(p, '.game-declare'); await W(p, 400); await clickFirst(p, '.core-modal-actions .core-btn:has-text("宣言する")'); await W(p, 500); await clickFirst(p, '.decl-pbtn:not([disabled])'); await W(p, 200); }],
  ['declare_confirm', async function (p) { await startGame(p, { mode: 'cpu', numPlayers: 2, names: ['あなた'], cpuLevel: 'easy', seed: 3 }); await waitMyTurn(p); await clickFirst(p, '.game-declare'); await W(p, 400); await clickFirst(p, '.core-modal-actions .core-btn:has-text("宣言する")'); await W(p, 500);
    for (var g = 0; g < 8; g++) { if (await p.locator('.decl-btn.is-primary:not([disabled])', { hasText: '確認へ' }).count()) break; await clickFirst(p, '.decl-pbtn:not([disabled]):not(.is-excluded):not(.is-used)'); await W(p, 100); }
    await clickFirst(p, '.decl-btn:has-text("確認へ")'); await W(p, 500); }],
  ['pass_hotseat', async function (p) { await startGame(p, { mode: 'hotseat', numPlayers: 4, names: ['あかね', 'みどりちゃん', 'そら', 'ひかるくん'] }); await W(p, 300); }],
  ['game_hotseat4', async function (p) { await startGame(p, { mode: 'hotseat', numPlayers: 4, names: ['あかね', 'みどりちゃん', 'そら', 'ひかるくん'] }); await W(p, 800); await p.locator('.pass-tap:not([disabled])').click({ timeout: 5000 }).catch(function () {}); await W(p, 900); await p.locator('.pass-tap:not([disabled])').click({ timeout: 5000 }).catch(function () {}); await W(p, 600); }],
  ['practice_game', async function (p) { await startGame(p, { mode: 'practice', numPlayers: 2, names: ['あなた'], seed: 3 }); }],
  ['practice_hint', async function (p) { await startGame(p, { mode: 'practice', numPlayers: 2, names: ['あなた'], seed: 3 }); await clickFirst(p, '.px-hud-hint'); await W(p, 700); }],
  ['practice_declare_cands', async function (p) { await startGame(p, { mode: 'practice', numPlayers: 2, names: ['あなた'], seed: 3 }); await clickFirst(p, '.game-declare'); await W(p, 400); await clickFirst(p, '.core-modal-actions .core-btn:has-text("宣言する")'); await W(p, 500); await clickFirst(p, '.decl-tab:has-text("候補")'); await W(p, 500); }],
  ['result_hands', async function (p) { await toResult(p, false); }],
  ['result_review', async function (p) { await toResult(p, true); }]
]);

async function main() {
  if (!fs.existsSync(HTML)) { console.error('dist/tagiron.html がありません。先に node build.js'); process.exit(2); }
  var exe = fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined;
  var browser = await chromium.launch({ executablePath: exe });
  var scenes = SCENES.filter(function (s) { return !FILTER.length || FILTER.some(function (f) { return s[0].indexOf(f) >= 0; }); });
  var results = []; // {scene,size,issues,errors}
  await Promise.all(SIZES.map(async function (SZ) {
    var w = SZ[0], h = SZ[1], size = w + 'x' + h;
    var ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: w < 1000, hasTouch: w < 1000, locale: 'ja-JP' });
    await ctx.route('**/unpkg.com/**', function (r) { r.abort(); });
    await ctx.addInitScript(function () { try { localStorage.setItem('tagiron.settings.v1', JSON.stringify({ sound: false, cpuSpeed: 'fast', introSeen: true })); } catch (e) {} });
    var page = await ctx.newPage();
    var perr = [];
    page.on('pageerror', function (e) { perr.push(String(e && e.message || e)); });
    for (var k = 0; k < scenes.length; k++) {
      var name = scenes[k][0];
      perr.length = 0;
      var rec = { scene: name, size: size, issues: [], errors: [] };
      try {
        await page.goto('file://' + HTML); await W(page, 500);
        await scenes[k][1](page);
        await W(page, 250);
        rec.screen = await page.evaluate(function () { var t = document.querySelectorAll('.core-modal-title'); return (TG.UI.current ? TG.UI.current() : '') + (t.length ? ' / モーダル「' + t[t.length - 1].textContent.trim().slice(0, 16) + '」' : ''); });
        rec.issues = await page.evaluate(inPageScan);
      } catch (e) { rec.errors.push('シーン例外: ' + String(e && e.message || e).split('\n')[0]); }
      perr.forEach(function (e) { rec.errors.push('pageerror: ' + e); });
      var nErr = rec.issues.filter(function (x) { return x.level === 'error'; }).length + rec.errors.length;
      if (nErr || rec.issues.length || process.env.SHOTALL) {
        rec.shot = 'qa_scan_' + name + '_' + size + '.png';
        await page.screenshot({ path: path.join(SHOTS, rec.shot) }).catch(function () {});
      }
      results.push(rec);
      console.log(size + ' ' + name + ' (' + rec.screen + '): ' + rec.issues.length + '件' + (rec.errors.length ? ' 例外' + rec.errors.length : ''));
    }
    await ctx.close();
  }));
  await browser.close();

  // ---- まとめ（同じ問題はサイズをまとめて1行に）
  var groups = {};
  results.forEach(function (r) {
    r.issues.forEach(function (x) {
      var key = x.level + '|' + r.scene + '|' + x.type + '|' + x.sel;
      var g = groups[key] || (groups[key] = { level: x.level, scene: r.scene, type: x.type, sel: x.sel, path: x.path, texts: [], sizes: [], details: [], shot: r.shot });
      if (g.sizes.indexOf(r.size) < 0) g.sizes.push(r.size);
      if (g.texts.indexOf(x.text) < 0 && g.texts.length < 3) g.texts.push(x.text);
      if (x.detail && g.details.indexOf(x.detail) < 0 && g.details.length < 3) g.details.push(x.detail);
    });
  });
  var list = Object.keys(groups).map(function (k) { return groups[k]; });
  var errs = list.filter(function (g) { return g.level === 'error'; });
  var warns = list.filter(function (g) { return g.level === 'warn'; });
  var knowns = list.filter(function (g) { return g.level === 'known'; });
  var exc = results.filter(function (r) { return r.errors.length; });
  var byType = {};
  errs.forEach(function (g) { byType[g.type] = (byType[g.type] || 0) + 1; });
  var md = ['# qa_scan 結果（' + new Date().toISOString() + '）', '',
    '全 ' + scenes.length + ' 画面 × ' + SIZES.length + ' サイズ（' + SIZES.map(function (s) { return s.join('x'); }).join(', ') + '、DPR2）',
    '', '- 問題（error）: ' + errs.length + ' 種類' + (Object.keys(byType).length ? '（' + Object.keys(byType).map(function (t) { return t + ' ' + byType[t]; }).join('、') + '）' : ''),
    '- 既知・受け入れ済み: ' + knowns.length + ' 種類', '- 参考（warn, 変な改行・省略表示など）: ' + warns.length + ' 種類', '- シーン例外: ' + exc.length + ' 件', ''];
  function line(g) { return '- **' + g.scene + '** ' + g.type + ' `' + g.sel + '`「' + g.texts.join('」「') + '」 ' + g.details.join(' / ') + ' — ' + (g.sizes.length === SIZES.length ? '全サイズ' : g.sizes.join(', ')) + (g.shot ? '（shots/' + g.shot + ' 等）' : ''); }
  if (exc.length) { md.push('## シーン例外'); exc.forEach(function (r) { md.push('- ' + r.scene + ' ' + r.size + ': ' + r.errors.join(' / ')); }); md.push(''); }
  md.push('## 問題（error）'); if (!errs.length) md.push('- なし'); errs.forEach(function (g) { md.push(line(g)); });
  md.push('', '## 既知・受け入れ済み（理由つき、exit に数えない）'); if (!knowns.length) md.push('- なし'); knowns.forEach(function (g) { md.push(line(g)); });
  md.push('', '## 参考（warn）'); if (!warns.length) md.push('- なし'); warns.forEach(function (g) { md.push(line(g)); });
  md.push('', '## 画面ごとの件数', '| 画面 | ' + SIZES.map(function (s) { return s.join('x'); }).join(' | ') + ' |', '|---|' + SIZES.map(function () { return '---'; }).join('|') + '|');
  scenes.forEach(function (s) {
    md.push('| ' + s[0] + ' | ' + SIZES.map(function (z) { var r = results.find(function (x) { return x.scene === s[0] && x.size === z.join('x'); }); if (!r) return '-'; var e = r.issues.filter(function (x) { return x.level === 'error'; }).length; var w = r.issues.filter(function (x) { return x.level === 'warn'; }).length; return (r.errors.length ? '例外 ' : '') + (e ? e : '✓') + (w ? ' (w' + w + ')' : ''); }).join(' | ') + ' |');
  });
  fs.writeFileSync(path.join(ROOT, 'review', 'qa_scan.md'), md.join('\n') + '\n');
  fs.writeFileSync(path.join(ROOT, 'review', 'qa_scan.json'), JSON.stringify({ groups: list, results: results }, null, 1));
  console.log('\n問題 ' + errs.length + ' 種類 / 参考 ' + warns.length + ' / 例外 ' + exc.length + ' → review/qa_scan.md');
  process.exit(errs.length || exc.length ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(2); });
