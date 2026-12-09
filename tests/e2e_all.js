'use strict';
// E2E（全モード）: dist/tagiron.html をヘッドレスブラウザで実際に遊ぶ（T8）
// 使い方: node tests/e2e_all.js [シナリオ名...]
//   シナリオ: cpu2 cpu3 cpu4 hotseat practice online（省略時は全部）
//   環境変数: CHROME=/path/to/chrome, HEADED=1
// 出力: review/shots/e2e2_<シナリオ>_NN_*.png、review/e2e_all_result.json。バグがあれば exit 1。
var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');
var HTML = path.join(ROOT, 'dist', 'tagiron.html');
var SHOTS = path.join(ROOT, 'review', 'shots');

var chromium;
try { chromium = require('playwright').chromium; }
catch (e) { console.error('playwright がありません: npm i -D playwright'); process.exit(2); }

function pickChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  var c = ['/usr/bin/google-chrome', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'];
  for (var i = 0; i < c.length; i++) if (fs.existsSync(c[i])) return c[i];
  return undefined;
}

var ALL = ['cpu2', 'hotseat', 'practice', 'online']; // ロジコードは2人戦のみ
var report = { startedAt: new Date().toISOString(), scenarios: {} };

// ------------------------------------------------------------------ 共通ヘルパ
function makeRun(browser, name) {
  var R = { name: name, checks: [], steps: [], bugs: [], console: [], errors: [], netNotes: [], skipped: null, stats: {} };
  report.scenarios[name] = R;
  var page, ctx, shotNo = 0;
  var api = {
    R: R,
    log: function (s) { R.steps.push(s); console.log('[' + name + '] ' + s); },
    bug: function (s) { if (R.bugs.indexOf(s) < 0) { R.bugs.push(s); console.log('[' + name + '][BUG] ' + s); } },
    open: async function () {
      ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'ja-JP' });
      // PeerJS CDN はサンドボックスでは届かないので即失敗させる（待ち時間短縮）
      await ctx.route(/unpkg\.com/, function (r) { r.abort(); });
      page = await ctx.newPage();
      api.page = page;
      page.on('console', function (m) { if (m.type() === 'error') R.console.push(m.text()); });
      page.on('pageerror', function (e) { R.errors.push(String(e && e.stack || e)); });
      page.on('requestfailed', function (r) { R.netNotes.push('requestfailed: ' + r.url()); });
      await page.goto('file://' + HTML);
      await page.waitForTimeout(700);
      return page;
    },
    close: async function () { if (ctx) await ctx.close(); },
    wait: function (ms) { return page.waitForTimeout(ms); },
    vis: async function (sel) { var l = page.locator(sel); var n = await l.count(); for (var i = 0; i < n; i++) if (await l.nth(i).isVisible().catch(function () { return false; })) return l.nth(i); return null; },
    clickText: async function (sel, text) {
      var l = page.locator(sel, { hasText: text }); var n = await l.count();
      for (var i = 0; i < n; i++) { var x = l.nth(i); if (await x.isVisible().catch(function () { return false; }) && await x.isEnabled().catch(function () { return false; })) { await x.click(); return true; } }
      return false;
    },
    // スクロール禁止・user-select・はみ出しの検査＋スクショ
    check: async function (label) {
      var r = await page.evaluate(function () {
        var se = document.scrollingElement || document.documentElement;
        var cs = getComputedStyle(document.body);
        var us = cs.userSelect || cs.webkitUserSelect;
        var bad = [];
        document.querySelectorAll('button, [class*="tile-"], .card-q, .game, .core-modal, .res-head, .home-screen, .pass-screen, .decl-root, .px-hud').forEach(function (el) {
          var s = getComputedStyle(el); var v = s.userSelect || s.webkitUserSelect;
          if (v !== 'none' && bad.length < 5) bad.push((typeof el.className === 'string' ? el.className : el.tagName).slice(0, 40) + '=' + v);
        });
        var over = [];
        document.querySelectorAll('#app *, .core-modal *').forEach(function (el) {
          var b = el.getBoundingClientRect();
          if (b.width === 0 || b.height === 0) return;
          var s = getComputedStyle(el); if (s.visibility === 'hidden' || s.position === 'fixed') return;
          var p = el.parentElement, inScroll = false;
          while (p && p !== document.body) { var ps = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(ps.overflowY + ps.overflowX) && p.id !== 'app') { inScroll = true; break; } p = p.parentElement; }
          if (inScroll) return;
          if ((b.right > innerWidth + 1 || b.bottom > innerHeight + 1) && over.length < 5) over.push((typeof el.className === 'string' ? el.className : el.tagName) + ' r=' + Math.round(b.right) + ' b=' + Math.round(b.bottom));
        });
        // 実際にスクロールしてみる
        var y0 = se.scrollTop; se.scrollTop = 500; var moved = se.scrollTop !== y0; se.scrollTop = y0;
        window.scrollTo(0, 0);
        return { scrollH: se.scrollHeight, scrollW: se.scrollWidth, innerH: innerHeight, innerW: innerWidth, userSelect: us, moved: moved, badSelect: bad, overflowEls: over };
      });
      r.name = label;
      r.scrollOk = r.scrollH <= r.innerH && r.scrollW <= r.innerW && !r.moved;
      r.selectOk = r.userSelect === 'none' && r.badSelect.length === 0;
      R.checks.push(r);
      var file = 'e2e2_' + name + '_' + String(++shotNo).padStart(2, '0') + '_' + label + '.png';
      await page.screenshot({ path: path.join(SHOTS, file) });
      api.log(label + ' scroll ' + r.scrollH + '/' + r.innerH + (r.scrollOk ? ' OK' : ' NG') + ' select=' + r.userSelect + (r.badSelect.length ? ' bad=' + r.badSelect.join(',') : '') + (r.overflowEls.length ? ' overflow=' + r.overflowEls.join(';') : '') + ' -> ' + file);
      if (!r.scrollOk) api.bug('[' + label + '] ページがスクロールできる: scrollHeight=' + r.scrollH + '/' + r.innerH + ' scrollWidth=' + r.scrollW + '/' + r.innerW + (r.moved ? ' (scrollTop が動いた)' : '') + ' (' + file + ')');
      if (!r.selectOk) api.bug('[' + label + '] user-select が none でない: body=' + r.userSelect + ' ' + r.badSelect.join(', ') + ' (' + file + ')');
      if (r.overflowEls.length) api.bug('[' + label + '] 画面外にはみ出す要素: ' + r.overflowEls.join('; ') + ' (' + file + ')');
      return r;
    },
    finish: function () {
      R.errors.forEach(function (e) { api.bug('pageerror: ' + e.split('\n')[0]); });
      R.console.forEach(function (e) {
        if (/ERR_|unpkg\.com|net::|Failed to load resource/.test(e)) { R.netNotes.push('console: ' + e); return; }
        api.bug('console.error: ' + e.split('\n')[0].slice(0, 200));
      });
    }
  };
  return api;
}

// DOM 内の「表向きの手牌の並び」（.tile-row の中の .tile-face）をキー列で返す
async function faceRows(page) {
  return page.evaluate(function () {
    function key(el) {
      var c = el.classList.contains('tile-red') ? 'R' : el.classList.contains('tile-blue') ? 'B' : el.classList.contains('tile-yellow') ? 'Y' : '?';
      var n = el.querySelector('.tile-num'); return c + (n ? n.textContent.trim() : '?');
    }
    var out = [];
    document.querySelectorAll('.tile-row').forEach(function (row) {
      var ks = []; row.querySelectorAll('.tile-face').forEach(function (t) { ks.push(key(t)); });
      if (ks.length) out.push({ keys: ks.join(','), where: (row.closest('.core-modal') ? 'modal' : row.closest('.pass-screen') ? 'pass' : 'app') + ':' + (row.parentElement && typeof row.parentElement.className === 'string' ? row.parentElement.className.slice(0, 40) : '') });
    });
    return out;
  });
}
function handKey(hand) { return (hand || []).map(function (t) { return t.c + t.n; }).join(','); }

// モーダル1つを処理する（共通）。戻り値: 処理した種類
async function handleModal(A, st, opts) {
  var page = A.page;
  var title = ((await page.locator('.core-modal-title').last().textContent().catch(function () { return ''; })) || '').trim();
  if (title.indexOf('答え') >= 0) {
    if (!st.shotAns) { await A.wait(2200); await A.check('answer_modal'); st.shotAns = true; }
    if (opts && opts.onAnswer) await opts.onAnswer();
    // 2回に1回は × で閉じる（×で閉じても進行できるか）
    st.ansCount = (st.ansCount || 0) + 1;
    var x = await A.vis('.core-modal-x');
    if (st.ansCount % 2 === 0 && x) { await x.click(); st.xClosed = (st.xClosed || 0) + 1; }
    else if (!(await A.clickText('.core-modal-actions .core-btn', 'OK'))) { if (x) { await x.click(); st.xClosed = (st.xClosed || 0) + 1; } else A.bug('答えモーダルに OK も × も無い'); }
    return 'answer';
  }
  if (title.indexOf('どっちの数') >= 0) { await page.locator('.card-numbtn').first().click(); return 'choice'; }
  if (title.indexOf('このカードで質問') >= 0) { await A.clickText('.core-modal-actions .core-btn', '質問する'); st.asked++; return 'confirmAsk'; }
  if (title.indexOf('宣言しますか') >= 0) {
    if (!st.shotDeclAsk) { await A.check('declare_ask'); st.shotDeclAsk = true; }
    await A.clickText('.core-modal-actions .core-btn', '宣言する'); return 'declAsk';
  }
  if (await A.vis('.decl-root')) {
    if (await A.vis('.decl-confirm-row')) {
      if (!st.shotDeclConfirm) { await A.check('declare_confirm'); st.shotDeclConfirm = true; }
      await A.clickText('.decl-btn', '宣言する');
      st.declared++;
      await A.wait(600);
      return 'declared';
    }
    if (!st.shotDecl) { await A.check('declare_dialog'); st.shotDecl = true; }
    // 宣言画面は「メモから提案」タブで開く → 自分で入力するときはタブを切りかえる
    if (!(await A.vis('.decl-tab:has-text("メモから提案")')) && (await page.locator('.decl-tab').count())) A.bug('宣言ダイアログに「メモから提案」タブが無い');
    var inTab = await A.vis('.decl-tab:has-text("自分で入力")');
    if (inTab) { await inTab.click(); await A.wait(150); }
    var want = opts && opts.declareHand ? await opts.declareHand() : null;
    if (want) {
      for (var i = 0; i < want.length; i++) {
        var lbl = (want[i].c === 'R' ? '赤' : want[i].c === 'B' ? '青' : '黄') + want[i].n;
        var b = page.locator('.decl-pbtn[aria-label^="' + lbl + '"]:not([disabled])').first();
        if (await b.count()) await b.click(); else A.bug('宣言パレットに ' + lbl + ' のボタンが無い/押せない');
        await A.wait(60);
      }
    } else {
      var pb = page.locator('.decl-pbtn:not([disabled]):not(.is-excluded):not(.is-used)');
      var guard = 0;
      while (!(await page.locator('.decl-btn.is-primary:not([disabled])', { hasText: '確認へ' }).count()) && guard++ < 10) { await pb.first().click(); await A.wait(80); }
    }
    if (!(await A.clickText('.decl-btn', '確認へ'))) { A.bug('宣言ダイアログ: 全部選んでも「確認へ」が押せない'); await A.clickText('.decl-btn', 'やめる'); }
    return 'declInput';
  }
  // その他は primary → × の順
  var prim = await A.vis('.core-modal-actions .core-btn-primary');
  if (prim) { await prim.click(); return 'other:' + title; }
  var x2 = await A.vis('.core-modal-x'); if (x2) { await x2.click(); return 'otherX:' + title; }
  return 'none';
}

// ゲーム画面〜結果画面までのループ（CPU・オンラインのホスト・hotseat 共通）
async function playLoop(A, st, opts) {
  var page = A.page;
  opts = opts || {};
  var stuck = 0, lastSig = '', T0 = Date.now(), limit = opts.limitMs || 240000;
  for (var step = 0; step < 1500; step++) {
    if (Date.now() - T0 > limit) { A.bug(Math.round(limit / 1000) + '秒以内に結果画面に到達しなかった（質問' + st.asked + '回・宣言' + st.declared + '回）'); await A.check('timeout'); return false; }
    if (await A.vis('.res-head')) return true;
    if (await A.vis('.pass-screen')) {
      if (opts.onPass) await opts.onPass(); else { await A.wait(700); await page.locator('.pass-tap:not([disabled])').click({ timeout: 5000 }); }
      await A.wait(250); continue;
    }
    if (await A.vis('.core-modal-overlay')) { await handleModal(A, st, opts); await A.wait(200); continue; }
    var myTurn = !!(await A.vis('.game-turn-mine'));
    if (myTurn) {
      if (opts.onMyTurn) await opts.onMyTurn();
      var declBtn = page.locator('.game-declare:not([disabled])');
      var cards = page.locator('.card-field .card-tappable');
      var nCards = await cards.count();
      if (nCards && !(await cards.first().isVisible())) { await A.clickText('.game-tab', '場'); await A.wait(200); }
      var hint = (await page.locator('.game-hint').textContent().catch(function () { return ''; })) || '';
      var wantDecl = opts.shouldDeclare ? await opts.shouldDeclare(st) : (st.asked >= (opts.declareAfter != null ? opts.declareAfter : 3) && st.declared === 0);
      if (wantDecl || hint.indexOf('最後') >= 0 || (!nCards && await declBtn.count())) {
        if (await declBtn.count()) { await declBtn.first().click(); await A.wait(350); continue; }
        if (!nCards) A.bug('宣言ボタンが押せない（質問' + st.asked + '回後）');
      }
      if (nCards) { await cards.nth(step % nCards).click(); await A.wait(250); continue; }
    }
    var sig = await page.evaluate(function () { return document.querySelectorAll('.game-log-item').length + '|' + ((document.querySelector('.game-turn') || {}).textContent || '') + '|' + document.querySelectorAll('.card-field .card-tappable').length; });
    if (sig === lastSig) stuck++; else stuck = 0;
    lastSig = sig;
    if (stuck > 80) { A.bug('進行が止まった（約30秒画面が変化しない）: ' + sig); await A.check('stuck'); return false; }
    await A.wait(350);
  }
  return false;
}

async function afterResult(A, st) {
  var page = A.page;
  A.log('結果: ' + ((await page.locator('.res-head').textContent()) || '').replace(/\s+/g, ' ') + '（質問' + st.asked + '回・宣言' + st.declared + '回・×で閉じた答え' + (st.xClosed || 0) + '回）');
  await A.wait(2600); // トーストが消えるまで
  await A.check('result');
  var tabs = page.locator('.res-tab');
  if (await tabs.count() > 1) { await tabs.nth(1).click(); await A.wait(900); await A.check('result_review'); await tabs.nth(0).click(); await A.wait(200); }
}

// ------------------------------------------------------------------ (a) CPU 2/3/4人
async function scenarioCPU(browser, n) {
  var A = makeRun(browser, 'cpu' + n), page = await A.open();
  try {
    await page.evaluate(function () { try { TG.UI.settings.set('cpuSpeed', 'fast'); } catch (e) {} });
    await page.locator('.home-mode-cpu').first().click(); await A.wait(400);
    // 2人戦のみなので人数ボタンはない
    if (await page.$('.home-seg-btn >> text=3人')) A.bug('セットアップ: 3人のボタンが残っている');
    if (!(await A.clickText('.home-seg-btn', 'やさしい'))) A.bug('セットアップ: 「やさしい」が押せない');
    await A.check('setup');
    if (!(await A.clickText('.home-primary', 'はじめる'))) A.bug('セットアップ: 「はじめる！」が押せない');
    await A.wait(900);
    if (!(await A.vis('.game'))) { A.bug('ゲーム画面(.game)に遷移しない'); await A.check('no_game'); return; }
    await A.check('game_start');
    var nPl = await page.evaluate(function () { var s = TG.App && TG.App.session; return s ? s.numPlayers : null; });
    if (nPl !== n) A.bug('人数が ' + n + ' でない: ' + nPl);
    var st = { asked: 0, declared: 0 };
    var leakCheck = async function () {
      var s = await page.evaluate(function () { var s = TG.App.session; return s && s.getState ? s.getState() : null; });
      if (!s || s.phase === 'over') return;
      var rows = await faceRows(page);
      var secret = [];
      s.players.forEach(function (p, i) { if (i !== 0) secret.push(handKey(p.hand)); });
      if (s.center) secret.push(handKey(s.center));
      rows.forEach(function (r) { if (secret.indexOf(r.keys) >= 0) A.bug('ゲーム中に相手/中央の手牌が表向きでDOMにある: ' + r.keys + ' @' + r.where); });
    };
    var ok = await playLoop(A, st, { onAnswer: leakCheck, onMyTurn: leakCheck, declareAfter: n === 2 ? 3 : n === 3 ? 1 : 0, limitMs: n === 2 ? 240000 : 300000 });
    if (ok) await afterResult(A, st); else A.bug('結果画面(.res-head)に到達しなかった');
    if (!st.declared) {
      var cpuWon = await page.evaluate(function () { try { var v = TG.App.session.getView(); return !!(v.result && v.result.winners.length && v.result.winners[0] !== 0); } catch (e) { return false; } });
      if (cpuWon) A.log('（宣言する前に CPU が当てて終了。宣言の検査はこの回は無し）'); else A.bug('宣言を1回も実行できなかった');
    }
    if (ok && st.ansCount >= 2 && !st.xClosed) A.bug('答えモーダルを×で閉じる操作ができなかった');
    // もう一戦（CPU先手なら答えモーダルがすぐ出る → それを閉じて自分の番まで進めるか）
    if (ok && n === 2) {
      var rm = 0, rmOk = false;
      for (var t = 0; t < 4 && !rmOk; t++) {
        if (!(await A.clickText('.res-btn', 'もう一戦'))) { A.bug('結果画面の「もう一戦」が押せない'); break; }
        rm++;
        // 遷移と CPU の初手（答えモーダル）を待ってから判定する
        var T1 = Date.now(), sawAns = false, mine = false;
        while (Date.now() - T1 < 20000) {
          if (await A.vis('.core-modal-overlay')) {
            var tt = ((await page.locator('.core-modal-title').last().textContent().catch(function () { return ''; })) || '');
            if (tt.indexOf('答え') >= 0) { sawAns = true; await A.wait(300); var xx = await A.vis('.core-modal-x'); if (xx) await xx.click(); else await A.clickText('.core-modal-actions .core-btn', 'OK'); await A.wait(300); continue; }
          }
          if (await A.vis('.game-turn-mine')) { mine = true; break; }
          if (await A.vis('.res-head')) break;
          await A.wait(300);
        }
        if (!(await A.vis('.game'))) { A.bug('「もう一戦」でゲーム画面に戻らない'); await A.check('rematch_fail'); break; }
        if (!mine) { A.bug('「もう一戦」後、20秒たっても自分の番にならない（CPU先手の答えモーダル=' + sawAns + '）'); await A.check('rematch_stuck'); break; }
        A.log('もう一戦 #' + rm + ': ' + (sawAns ? 'CPU先手（答えモーダルを×で閉じて）' : '自分が先手') + ' → 自分の番 OK');
        if (sawAns) { rmOk = true; await A.check('rematch_cpu_first'); break; }
        // 自分が先手だった → CPU先手を確かめたいので、もう一度結果まで遊ぶ（宣言は早めに）
        var st2 = { asked: 0, declared: 0 };
        if (!(await playLoop(A, st2, { declareAfter: 0, limitMs: 180000 }))) break;
      }
      A.R.stats.rematches = rm;
    }
    A.R.stats = Object.assign(A.R.stats || {}, { asked: st.asked, declared: st.declared, answers: st.ansCount || 0, xClosed: st.xClosed || 0 });
  } catch (e) { A.bug('テスト例外: ' + (e && e.message || e).toString().split('\n')[0]); try { await A.check('exception'); } catch (e2) {} }
  finally { A.finish(); await A.close(); }
}

// ------------------------------------------------------------------ (b) みんなで1台 2人
async function scenarioHotseat(browser) {
  var A = makeRun(browser, 'hotseat'), page = await A.open();
  try {
    await page.locator('.home-mode-hotseat').first().click(); await A.wait(400);
    await A.clickText('.home-seg-btn', '2人');
    var inputs = page.locator('.home-names .home-input');
    if (await inputs.count() >= 2) { await inputs.nth(0).fill('あかね'); await inputs.nth(1).fill('みどり'); }
    else A.bug('名前入力欄が2つ無い');
    await A.check('setup');
    if (!(await A.clickText('.home-primary', 'はじめる'))) A.bug('セットアップ: 「はじめる！」が押せない');
    await A.wait(500);
    var st = { asked: 0, declared: 0, passes: 0, leaks: 0, answerChecks: 0, passChecks: 0 };
    var getState = function () { return page.evaluate(function () { var s = TG.App.session; return s && s.getState ? s.getState() : null; }); };
    var leak = async function (ctxLabel, hiddenIdxs) {
      var s = await getState(); if (!s) { A.bug('session.getState() が取れない'); return; }
      var rows = await faceRows(page);
      hiddenIdxs(s).forEach(function (i) {
        var k = handKey(s.players[i].hand);
        rows.forEach(function (r) { if (r.keys === k) { st.leaks++; A.bug('[' + ctxLabel + '] ' + s.players[i].name + ' の手牌（' + k + '）が表向きでDOMにある @' + r.where); } });
      });
    };
    var opts = {
      onPass: async function () {
        st.passes++;
        st.passChecks++;
        // pass 画面中: どちらの手牌も表向きで DOM にあってはいけない
        await leak('pass画面', function (s) { return s.players.map(function (_, i) { return i; }); });
        var nm = ((await page.locator('.pass-name').textContent().catch(function () { return ''; })) || '');
        if (st.passes <= 2) await A.check('pass_' + st.passes);
        await A.wait(700);
        await page.locator('.pass-tap:not([disabled])').click({ timeout: 5000 });
        await A.wait(300);
        if (await A.vis('.pass-screen')) { await A.wait(600); await page.locator('.pass-tap:not([disabled])').click({ timeout: 5000 }).catch(function () {}); }
        st.lastPassName = nm;
      },
      onAnswer: async function () {
        st.answerChecks++;
        // 答え表示中: 質問した人の相手（＝この画面を見ていない人）の手牌が出ていてはいけない
        await leak('答え表示中', function (s) {
          var last = null; for (var i = s.log.length - 1; i >= 0; i--) if (s.log[i].type === 'ask') { last = s.log[i]; break; }
          return last ? [1 - last.by] : [];
        });
        // 検査が空振りしていないか（自分の手牌の行は見つかるはず）
        var s0 = await getState(); var rows0 = await faceRows(page);
        var lastAsk = null; for (var j = s0.log.length - 1; j >= 0; j--) if (s0.log[j].type === 'ask') { lastAsk = s0.log[j]; break; }
        if (lastAsk && rows0.some(function (r) { return r.keys === handKey(s0.players[lastAsk.by].hand); })) st.ownSeen = (st.ownSeen || 0) + 1;
      },
      onMyTurn: async function () {
        await leak('自分の番', function (s) { return [1 - s.turn]; });
      },
      shouldDeclare: async function (st2) {
        // それぞれ2回ずつ質問したら、手番の人が相手の手牌を正しく宣言 → 早く終わらせる
        return st2.asked >= 4;
      },
      declareHand: async function () {
        var s = await getState(); return s ? s.players[1 - s.turn].hand : null;
      }
    };
    var ok = await playLoop(A, st, opts);
    if (ok) await afterResult(A, st); else A.bug('結果画面(.res-head)に到達しなかった');
    if (st.passes < 2) A.bug('pass 画面が ' + st.passes + ' 回しか出なかった（最初＋手番交代で2回以上のはず）');
    A.log('pass画面 ' + st.passes + '回 / 答え表示中の検査 ' + st.answerChecks + '回（うち質問者の手牌をDOMで確認 ' + (st.ownSeen || 0) + '回＝検査は空振りでない） / 漏れ ' + st.leaks + '件');
    A.R.stats = { asked: st.asked, declared: st.declared, passes: st.passes, answerChecks: st.answerChecks, leaks: st.leaks, xClosed: st.xClosed || 0 };
  } catch (e) { A.bug('テスト例外: ' + (e && e.message || e).toString().split('\n')[0]); try { await A.check('exception'); } catch (e2) {} }
  finally { A.finish(); await A.close(); }
}

// ------------------------------------------------------------------ (c) ひとり推理練習
async function scenarioPractice(browser) {
  var A = makeRun(browser, 'practice'), page = await A.open();
  try {
    await page.evaluate(function () { try { localStorage.removeItem('tagiron.practiceBest'); } catch (e) {} });
    await page.locator('.home-mode-practice').first().click(); await A.wait(400);
    await A.check('setup');
    if (!(await A.clickText('.home-primary', '練習をはじめる'))) A.bug('セットアップ: 「練習をはじめる！」が押せない');
    await A.wait(800);
    if (!(await A.vis('.game'))) { A.bug('ゲーム画面に遷移しない'); return; }
    await A.check('game_start');
    var st = { asked: 0, declared: 0, hints: 0, hintAsks: 0 };

    // 1) ヒント → 「この質問をする」
    var hintBtn = await A.vis('.px-hud-hint');
    if (!hintBtn) {
      A.bug('練習モード: ヒントボタン(.px-hud-hint)がゲーム画面に無い（TG.UI.practiceHud が画面に組み込まれていない）');
      // 代わりに関数を直接呼んでヒントモーダルの表示だけ確かめる
      var hasFn = await page.evaluate(function () { return typeof (TG.UI && TG.UI.practiceHint) === 'function'; });
      if (hasFn) { await page.evaluate(function () { TG.UI.practiceHint(TG.App.session); }); await A.wait(500); }
    } else { await hintBtn.click(); await A.wait(600); }
    if (await A.vis('.px-hint-modal, .core-modal-overlay')) {
      st.hints++;
      await A.check('hint_modal');
      if (await A.clickText('.core-modal-actions .core-btn', 'これを聞く') || await A.clickText('.core-modal-actions .core-btn', 'この質問をする')) { st.hintAsks++; await A.wait(400); }
      else A.bug('ヒントモーダルに「これを聞く」が無い/押せない');
    } else A.bug('ヒントモーダルが開かない');

    // 2) 候補が 1 通りになるまで質問（自動メモ候補を見る）、そのあと宣言ダイアログの「候補から選ぶ」から宣言
    var candN = async function () { return page.evaluate(function () { var c = TG.App.session.candidates(); return c ? c.length : -1; }); };
    var T0 = Date.now(), done = false, step = 0;
    while (!done && Date.now() - T0 < 180000 && step++ < 400) {
      if (await A.vis('.res-head')) break;
      if (await A.vis('.core-modal-overlay')) {
        if (await A.vis('.decl-root')) {
          if (await A.vis('.decl-confirm-row')) {
            await A.check('declare_confirm');
            await A.clickText('.decl-btn', '宣言する'); st.declared++; await A.wait(900); continue;
          }
          var tab = await A.vis('.decl-tab:has-text("メモから提案")');
          if (!tab) { A.bug('練習モードの宣言ダイアログに「メモから提案」タブが無い'); await handleModal(A, st); continue; }
          await tab.click(); await A.wait(300);
          await A.check('declare_cands');
          var top = await A.vis('.decl-cand');
          if (!top) { A.bug('「メモから提案」に候補が1つも無い'); await A.clickText('.decl-btn', 'やめる'); continue; }
          await top.click(); await A.wait(300);
          if (!(await A.vis('.decl-confirm-row'))) A.bug('候補をタップしても確認画面に進まない');
          continue;
        }
        await handleModal(A, st); await A.wait(200); continue;
      }
      if (!(await A.vis('.game-turn-mine'))) { await A.wait(300); continue; }
      var cn = await candN();
      if (cn === 1 || !(await page.locator('.card-field .card-tappable').count())) {
        var hud = await A.vis('.px-hud');
        if (cn === 1 && !st.shotMemo) {
          st.shotMemo = true;
          if (await A.clickText('.game-tab', 'メモ')) { await A.wait(400); await A.check('memo_one_left'); await A.clickText('.game-tab', '場'); await A.wait(200); }
        }
        var db = await A.vis('.game-declare:not([disabled])');
        if (db) { await db.click(); await A.wait(400); continue; }
      }
      var cards = page.locator('.card-field .card-tappable');
      var nC = await cards.count();
      if (nC && !(await cards.first().isVisible())) { await A.clickText('.game-tab', '場'); await A.wait(200); }
      if (nC) { await cards.nth(step % nC).click(); await A.wait(250); }
    }
    if (!(await A.vis('.res-head'))) { A.bug('練習: 結果画面に到達しなかった（質問' + st.asked + '回）'); await A.check('no_result'); return; }
    var headTxt = ((await page.locator('.res-head').textContent()) || '').replace(/\s+/g, ' ');
    if (headTxt.indexOf('正解') < 0) A.bug('練習: 候補から宣言したのにクリアにならない: ' + headTxt);
    await afterResult(A, st);
    // 3) ベスト記録
    var best = await page.evaluate(function () { try { return localStorage.getItem('tagiron.practiceBest'); } catch (e) { return 'ERR'; } });
    if (!best) A.bug('練習クリア後に localStorage にベスト記録(tagiron.practiceBest)が保存されていない');
    var resultTxt = await page.locator('#app').innerText().catch(function () { return ''; });
    if (!/ベスト/.test(resultTxt)) A.bug('練習の結果画面に「ベスト」記録の表示が無い（TG.UI.practiceSummary が結果画面に組み込まれていない？）');
    A.log('ベスト記録(localStorage)=' + best + ' / 結果画面に「ベスト」表示: ' + /ベスト/.test(resultTxt));
    // 4) もう一戦 → ゲーム画面の HUD にベストが出るか
    if (await A.clickText('button', 'もう一戦')) {
      await A.wait(900);
      if (await A.vis('.game')) {
        var gtxt = await page.locator('#app').innerText().catch(function () { return ''; });
        A.log('もう一戦 → ゲーム画面。ベスト表示: ' + /ベスト/.test(gtxt));
        if (!/ベスト/.test(gtxt)) A.bug('練習2回目のゲーム画面にベスト記録が表示されない');
        await A.check('rematch');
      } else { A.bug('練習: 「もう一戦」でゲーム画面に戻らない'); await A.check('rematch_fail'); }
    }
    A.R.stats = { asked: st.asked, declared: st.declared, hints: st.hints, hintAsks: st.hintAsks, best: best };
  } catch (e) { A.bug('テスト例外: ' + (e && e.message || e).toString().split('\n')[0]); try { await A.check('exception'); } catch (e2) {} }
  finally { A.finish(); await A.close(); }
}

// ------------------------------------------------------------------ (d) オンライン（メモリハブで2クライアント模擬）
async function scenarioOnline(browser) {
  var A = makeRun(browser, 'online'), page = await A.open();
  try {
    var prep = await page.evaluate(function () {
      if (!TG.Transport || typeof TG.Transport.createMemoryHub !== 'function') return 'TG.Transport.createMemoryHub が無い';
      if (!TG.Net || typeof TG.Net.create !== 'function') return 'TG.Net.create が無い';
      var hub = window.__hub = TG.Transport.createMemoryHub();
      // ネット不可の環境なので、本物の TG.Net（UI が使う）もメモリハブで通信させる
      if (typeof window.Peer !== 'function') window.Peer = function () { throw new Error('test stub'); };
      TG.Transport.create = function (o) { return hub.makeTransport(o); };
      return 'ok';
    });
    if (prep !== 'ok') { A.R.skipped = prep; A.log('スキップ: ' + prep); return; }
    // ホスト（画面で操作）
    await page.locator('.home-mode-online').first().click(); await A.wait(400);
    var warn = await A.vis('.home-card-warn');
    if (warn) { A.R.skipped = 'オンライン設定画面が「インターネット接続が必要」表示のまま（netReady が false）'; await A.check('setup_warn'); return; }
    var nameInp = page.locator('.home-setup .home-input').first();
    await nameInp.fill('ホスト');
    await A.check('setup');
    if (!(await A.clickText('.home-primary', '部屋を作る'))) A.bug('「部屋を作る」が押せない');
    await A.wait(800);
    var code = (await page.locator('.home-code-digit').allTextContents()).join('');
    if (!/^\d{4}$/.test(code)) { A.bug('ロビーに4桁の部屋コードが出ない: "' + code + '"'); await A.check('lobby_nocode'); return; }
    A.log('部屋コード ' + code);
    await A.check('lobby_alone');
    // ゲスト（同じページ内の別インスタンス。AI で自動プレイ）
    var joined = await page.evaluate(function (code) {
      var hub = window.__hub;
      var g = window.__guest = TG.Net.create({ makeTransport: function () { return hub.makeTransport(); }, cpuDelay: 0 });
      window.__guestLog = [];
      g.onStart(function (s) {
        window.__gs = s; var busy = false;
        function go() {
          if (busy || !s.isMyTurn()) return;
          busy = true;
          var v = s.getView(); var me = s.viewerIdx();
          // 情報漏れ: ゲストの view に他人の手牌が入っていないか
          v.players.forEach(function (p, i) { if (i !== me && p.hand && p.hand.length && v.phase !== 'over') window.__guestLog.push('LEAK: guest view has hand of ' + i); });
          var a = TG.AI.decide(v, me, 'normal');
          setTimeout(function () { s.act(a).then(function () { busy = false; go(); }, function (e) { busy = false; window.__guestLog.push('act error: ' + e.message); }); }, 300);
        }
        s.subscribe(function (ev) { if (ev.type === 'update') setTimeout(go, 50); });
        setTimeout(go, 50);
      });
      return g.join(code, 'ゲスト').then(function () { return 'ok'; }, function (e) { return 'join失敗: ' + e.message; });
    }, code);
    if (joined !== 'ok') { A.bug('ゲストが入室できない: ' + joined); return; }
    await A.wait(600);
    var lobbyTxt = await page.locator('#app').innerText();
    if (lobbyTxt.indexOf('ゲスト') < 0) A.bug('ホストのロビーにゲストが表示されない');
    await A.check('lobby_2');
    if (!(await A.clickText('.home-primary', 'はじめる'))) A.bug('ロビーの「はじめる！」が押せない');
    await A.wait(1000);
    if (!(await A.vis('.game'))) { A.bug('オンライン開始後にゲーム画面に遷移しない'); await A.check('no_game'); return; }
    var gs = await page.evaluate(function () { return !!window.__gs; });
    if (!gs) A.bug('ゲスト側で onStart が呼ばれない');
    await A.check('game_start');
    var st = { asked: 0, declared: 0 };
    var leakCheck = async function () {
      var g = await page.evaluate(function () { var s = window.__gs; if (!s) return null; var v = s.getView(); return { me: s.viewerIdx(), hand: v.players[s.viewerIdx()].hand, phase: v.phase }; });
      if (!g || g.phase === 'over' || !g.hand) return;
      var k = handKey(g.hand);
      (await faceRows(page)).forEach(function (r) { if (r.keys === k) A.bug('ホスト画面にゲストの手牌（' + k + '）が表向きでDOMにある @' + r.where); });
    };
    var ok = await playLoop(A, st, { onAnswer: leakCheck, onMyTurn: leakCheck, shouldDeclare: async function () { return false; } });
    if (ok) await afterResult(A, st); else A.bug('オンライン: 結果画面に到達しなかった');
    var glog = await page.evaluate(function () { return window.__guestLog; });
    glog.forEach(function (l) { A.bug('ゲスト側: ' + l); });
    var gover = await page.evaluate(function () { var s = window.__gs; return s ? s.getView().phase : null; });
    if (ok && gover !== 'over') A.bug('ホストは結果画面なのにゲスト側の phase が over でない: ' + gover);
    A.R.stats = { asked: st.asked, declared: st.declared, xClosed: st.xClosed || 0, guestPhase: gover };
  } catch (e) { A.bug('テスト例外: ' + (e && e.message || e).toString().split('\n')[0]); try { await A.check('exception'); } catch (e2) {} }
  finally { A.finish(); await A.close(); }
}

// ------------------------------------------------------------------ main
async function main() {
  if (!fs.existsSync(HTML)) { console.error('dist/tagiron.html がありません（node build.js）'); process.exit(2); }
  fs.mkdirSync(SHOTS, { recursive: true });
  var want = process.argv.slice(2).filter(function (a) { return ALL.indexOf(a) >= 0; });
  if (!want.length) want = ALL;
  report.distMtime = fs.statSync(HTML).mtime.toISOString();
  var browser = await chromium.launch({ executablePath: pickChrome(), headless: !process.env.HEADED, args: ['--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--autoplay-policy=no-user-gesture-required'] });
  for (var i = 0; i < want.length; i++) {
    var w = want[i], t0 = Date.now();
    console.log('\n===== ' + w + ' =====');
    if (w === 'cpu2') await scenarioCPU(browser, 2);
    else if (w === 'cpu3') await scenarioCPU(browser, 3);
    else if (w === 'cpu4') await scenarioCPU(browser, 4);
    else if (w === 'hotseat') await scenarioHotseat(browser);
    else if (w === 'practice') await scenarioPractice(browser);
    else if (w === 'online') await scenarioOnline(browser);
    report.scenarios[w].ms = Date.now() - t0;
  }
  await browser.close();
  var total = 0;
  console.log('\n===== まとめ =====');
  want.forEach(function (w) {
    var R = report.scenarios[w]; total += R.bugs.length;
    console.log(w + ': ' + (R.skipped ? 'SKIP（' + R.skipped + '）' : R.bugs.length ? 'NG ' + R.bugs.length + '件' : 'OK') + ' ' + JSON.stringify(R.stats) + ' ' + Math.round(R.ms / 1000) + 's');
    R.bugs.forEach(function (b) { console.log('   - ' + b); });
  });
  report.totalBugs = total;
  fs.writeFileSync(path.join(ROOT, 'review', 'e2e_all_result.json'), JSON.stringify(report, null, 2));
  process.exit(total ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(3); });
