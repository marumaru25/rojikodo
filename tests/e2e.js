'use strict';
// E2E: ヘッドレスブラウザで dist/tagiron.html を実際に遊ぶ（I7）
// 使い方: node tests/e2e.js   （環境変数 CHROME=/path/to/chrome で実行ファイル指定可、HEADED=1 で表示）
// 出力: review/shots/e2e_*.png と標準出力の JSON 要約。失敗があれば exit 1。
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
  return undefined; // playwright 同梱を使う
}

var results = { checks: [], errors: [], console: [], steps: [], bugs: [] };
function log(s) { results.steps.push(s); console.log('[e2e] ' + s); }
function bug(s) { results.bugs.push(s); console.log('[e2e][BUG] ' + s); }

async function main() {
  if (!fs.existsSync(HTML)) { console.error('dist/tagiron.html がありません（node build.js）'); process.exit(2); }
  fs.mkdirSync(SHOTS, { recursive: true });
  var browser = await chromium.launch({ executablePath: pickChrome(), headless: !process.env.HEADED, args: ['--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync'] });
  var ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP' });
  var page = await ctx.newPage();
  page.on('console', function (m) { if (m.type() === 'error' || m.type() === 'warning') results.console.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', function (e) { results.errors.push(String(e && e.stack || e)); });
  page.on('requestfailed', function (r) { results.console.push('requestfailed: ' + r.url()); });

  var shotNo = 0;
  async function check(name) {
    var r = await page.evaluate(function () {
      var se = document.scrollingElement || document.documentElement;
      var cs = getComputedStyle(document.body);
      var us = cs.userSelect || cs.webkitUserSelect;
      // 画面内の主な要素（ボタン・タイル・カード）の user-select も見る
      var bad = [];
      document.querySelectorAll('button, [class*="tile-"], .card-q, .game, .core-modal, .res-head, .home-screen').forEach(function (el) {
        var s = getComputedStyle(el); var v = s.userSelect || s.webkitUserSelect;
        if (v !== 'none' && bad.length < 5) bad.push((el.className || el.tagName) + '=' + v);
      });
      // はみ出し（画面外に出ている可視要素）
      var over = [];
      document.querySelectorAll('#app *, .core-modal *').forEach(function (el) {
        var b = el.getBoundingClientRect();
        if (b.width === 0 || b.height === 0) return;
        var s = getComputedStyle(el); if (s.visibility === 'hidden' || s.position === 'fixed') return;
        // スクロールパネル内の要素は除外
        var p = el.parentElement, inScroll = false;
        while (p && p !== document.body) { var ps = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(ps.overflowY + ps.overflowX) && p.id !== 'app') { inScroll = true; break; } p = p.parentElement; }
        if (inScroll) return;
        if ((b.right > innerWidth + 1 || b.bottom > innerHeight + 1) && over.length < 5) over.push((typeof el.className === 'string' ? el.className : el.tagName) + ' r=' + Math.round(b.right) + ' b=' + Math.round(b.bottom));
      });
      return { scrollH: se.scrollHeight, scrollW: se.scrollWidth, innerH: innerHeight, innerW: innerWidth, userSelect: us,
        touchCallout: cs.webkitTouchCallout, overflow: getComputedStyle(document.documentElement).overflow + '/' + cs.overflow, badSelect: bad, overflowEls: over };
    });
    r.name = name;
    r.scrollOk = r.scrollH <= r.innerH && r.scrollW <= r.innerW;
    r.selectOk = r.userSelect === 'none' && r.badSelect.length === 0;
    results.checks.push(r);
    var file = 'e2e_' + String(++shotNo).padStart(2, '0') + '_' + name + '.png';
    await page.screenshot({ path: path.join(SHOTS, file) });
    log(name + ' scroll ' + r.scrollH + '/' + r.innerH + (r.scrollOk ? ' OK' : ' NG') + ' select=' + r.userSelect + (r.badSelect.length ? ' bad=' + r.badSelect.join(',') : '') + (r.overflowEls.length ? ' overflow=' + r.overflowEls.join(';') : '') + ' -> ' + file);
    if (!r.scrollOk) bug('[' + name + '] ページがスクロールできる: scrollHeight=' + r.scrollH + ' > innerHeight=' + r.innerH + ' / scrollWidth=' + r.scrollW + ' (' + file + ')');
    if (!r.selectOk) bug('[' + name + '] user-select が none でない: body=' + r.userSelect + ' ' + r.badSelect.join(', ') + ' (' + file + ')');
    if (r.overflowEls.length) bug('[' + name + '] 画面外にはみ出す要素: ' + r.overflowEls.join('; ') + ' (' + file + ')');
    return r;
  }
  async function vis(sel) { var l = page.locator(sel); var n = await l.count(); for (var i = 0; i < n; i++) if (await l.nth(i).isVisible()) return l.nth(i); return null; }
  async function clickText(sel, text) {
    var l = page.locator(sel, { hasText: text });
    var n = await l.count();
    for (var i = 0; i < n; i++) { var x = l.nth(i); if (await x.isVisible() && await x.isEnabled()) { await x.click(); return true; } }
    return false;
  }
  var wait = function (ms) { return page.waitForTimeout(ms); };

  // 1. ホーム
  await page.goto('file://' + HTML);
  await wait(800);
  if (!(await vis('.home-mode-cpu'))) bug('ホーム: CPU対戦ボタン(.home-mode-cpu)が見つからない');
  await check('home');

  // 2. 設定（CPU, 2人, やさしい）
  await page.locator('.home-mode-cpu').first().click();
  await wait(500);
  await clickText('.home-seg-btn', '2人');
  await clickText('.home-seg-btn', 'やさしい');
  await check('setup_cpu');
  if (!(await clickText('.home-primary', 'はじめる'))) bug('セットアップ: 「はじめる！」が押せない');
  await wait(1200);
  var gameOk = false;
  for (var gi = 0; gi < 10 && !gameOk; gi++) { if (await vis('.game')) gameOk = true; else await wait(500); }
  await check('game_start');
  if (!gameOk) bug('ゲーム画面(.game)に遷移しない');

  // 3. ループ: 質問 → 3回後に宣言（てきとう）→ その後は結果まで質問を続ける
  var asked = 0, declared = 0, shotAns = false, shotDecl = false, stuck = 0, lastLogLen = -1;
  var T0 = Date.now();
  for (var step = 0; gameOk && step < 400; step++) {
    if (Date.now() - T0 > 240000) { bug('4分以内に結果画面に到達しなかった（質問' + asked + '回）'); break; }
    if (await vis('.res-head')) break;

    // モーダル処理
    var ovl = await vis('.core-modal-overlay');
    if (ovl) {
      var title = (await page.locator('.core-modal-title').last().textContent().catch(function () { return ''; })) || '';
      if (title.indexOf('答え') >= 0) {
        if (!shotAns) { await wait(1500); await check('answer_modal'); shotAns = true; }
        await clickText('.core-modal-actions .core-btn', 'OK');
      } else if (title.indexOf('どっちの数') >= 0) {
        await page.locator('.card-numbtn').first().click();
      } else if (title.indexOf('このカードで質問') >= 0) {
        await clickText('.core-modal-actions .core-btn', '質問する');
        asked++;
      } else if (title.indexOf('宣言') >= 0 && await vis('.decl-root')) {
        // 宣言ダイアログ
        if (await vis('.decl-confirm-row')) {
          if (!shotDecl) { await check('declare_confirm'); }
          await clickText('.decl-btn', '宣言する');
          declared++;
          shotDecl = true;
          await wait(800);
          await check('after_declare');
        } else {
          if (!shotDecl) await check('declare_dialog');
          var pb = page.locator('.decl-pbtn:not([disabled])');
          var guard = 0;
          while (!(await page.locator('.decl-btn.is-primary:not([disabled])', { hasText: '確認へ' }).count()) && guard++ < 10) {
            await pb.first().click(); await wait(100);
          }
          if (!(await clickText('.decl-btn', '確認へ'))) { bug('宣言ダイアログ: 5枚選んでも「確認へ」が押せない'); await clickText('.decl-btn', 'やめる'); }
        }
      } else {
        // その他（3人戦の宣言確認、トーストっぽいモーダルなど）は primary を押す
        var prim = await vis('.core-modal-actions .core-btn-primary');
        if (prim) await prim.click(); else { var x = await vis('.core-modal-x'); if (x) await x.click(); }
      }
      await wait(250);
      continue;
    }

    // 自分の番？
    var myTurn = !!(await vis('.game-turn-mine'));
    if (myTurn) {
      var declBtn = page.locator('.game-declare:not([disabled])');
      var cards = page.locator('.card-field .card-tappable');
      var nCards = await cards.count();
      // 場タブが表示されていなければ切り替え
      if (nCards && !(await cards.first().isVisible())) { await clickText('.game-tab', '場'); await wait(200); }
      var hint = (await page.locator('.game-hint').textContent().catch(function () { return ''; })) || '';
      if ((asked >= 3 && declared === 0) || hint.indexOf('最後') >= 0 || (!nCards && await declBtn.count())) {
        if (await declBtn.count()) { await declBtn.first().click(); await wait(400); continue; }
        else bug('宣言ボタンが押せない（質問' + asked + '回後）');
      }
      if (nCards) {
        var idx = step % nCards;
        await cards.nth(idx).click();
        await wait(300);
        continue;
      }
    }
    // 進行が止まっていないか
    var logLen = await page.evaluate(function () { return document.querySelectorAll('.game-log-item').length; });
    if (logLen === lastLogLen && !myTurn) stuck++; else stuck = 0;
    lastLogLen = logLen;
    if (stuck > 60) { bug('CPUの番で進行が止まった（約30秒変化なし）'); await check('stuck'); break; }
    await wait(500);
  }

  // 4. 結果
  if (await vis('.res-head')) {
    log('結果画面に到達（質問' + asked + '回・宣言' + declared + '回）: ' + (await page.locator('.res-head').textContent()).replace(/\s+/g, ' '));
    await check('result');
    // タブ（振り返り）があれば開く
    var tabs = page.locator('.res-tab');
    if (await tabs.count() > 1) { await tabs.nth(1).click(); await wait(800); await check('result_review'); }
  } else {
    bug('結果画面(.res-head)に到達しなかった');
    await check('final_state');
  }

  // 5. メモタブ・ログタブ（もう一戦で新しいゲーム→確認）
  if (await clickText('button', 'もう一戦')) {
    await wait(1200);
    if (await vis('.game')) {
      log('もう一戦 → ゲーム画面');
      if (await clickText('.game-tab', 'メモ')) { await wait(400); await check('rematch_memo'); }
      if (await clickText('.game-tab', 'ログ')) { await wait(400); await check('rematch_log'); }
    } else bug('「もう一戦」でゲーム画面に戻らない');
  }

  if (!declared) bug('宣言を1回も実行できなかった');
  results.asked = asked; results.declared = declared;
  await browser.close();

  results.errors.forEach(function (e) { bug('pageerror: ' + e.split('\n')[0]); });
  // CDN（PeerJS）への接続失敗はサンドボックスのネット制限なので別扱い
  results.console.forEach(function (e) {
    if (/ERR_TUNNEL|ERR_NAME|ERR_INTERNET|unpkg\.com|requestfailed/.test(e)) { results.netNotes = (results.netNotes || []).concat(e); return; }
    if (/^error/.test(e)) bug('console.' + e.split('\n')[0]);
  });
  fs.writeFileSync(path.join(ROOT, 'review', 'e2e_result.json'), JSON.stringify(results, null, 2));
  console.log('\n=== E2E: ' + (results.bugs.length ? 'NG ' + results.bugs.length + '件' : 'OK') + ' ===');
  results.bugs.forEach(function (b) { console.log(' - ' + b); });
  process.exit(results.bugs.length ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(3); });
