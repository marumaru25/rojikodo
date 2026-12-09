'use strict';
// node tests/e2e_gravity.js — GRAVITY 版を、ニセの AgentSDK でブラウザ2つ（同じオリジン）つないで遊ぶ
// 公開ルーム一覧 → ワンタップ参加 → 対戦 → 参加者の再読み込み → ホストの再読み込み → 最後まで
var fs = require('fs');
var path = require('path');
var { chromium } = require('playwright');

var ROOT = path.join(__dirname, '..');
var HTML = fs.readFileSync(path.join(ROOT, 'dist', 'rojikodo-gravity.html'), 'utf8');
var MOCK = fs.readFileSync(path.join(__dirname, 'gravity_mock.js'), 'utf8');
var URL = 'http://rojikodo.test/index.html';
var SHOTS = path.join(ROOT, 'review', 'shots');
var bugs = [];
function bug(t) { bugs.push(t); console.log('BUG: ' + t); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function pickChrome() {
  var c = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  for (var i = 0; i < c.length; i++) if (fs.existsSync(c[i])) return c[i];
  return undefined;
}

async function openPage(ctx, me, label) {
  var p = await ctx.newPage();
  p.on('pageerror', function (e) { bug(label + ' pageerror: ' + e.message); });
  p.on('console', function (m) { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) bug(label + ' console: ' + m.text()); });
  await p.route('**/*', function (route) {
    var u = route.request().url();
    if (u === URL) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: HTML });
    return route.abort();
  });
  await p.addInitScript(MOCK + '\nwindow.__gvInstall(' + JSON.stringify(me) + ');');
  await p.goto(URL);
  await p.waitForTimeout(600);
  return p;
}
async function screen(p) {
  return p.evaluate(function () {
    if (document.querySelector('.game')) return 'game';
    if (document.querySelector('.home-lobby')) return 'lobby';
    if (document.querySelector('.res-screen')) return 'result';
    if (document.querySelector('.home-setup')) return 'setup';
    if (document.querySelector('.home-screen')) return 'home';
    return 'other';
  });
}
async function waitFor(fn, label, ms) {
  var end = Date.now() + (ms || 15000);
  while (Date.now() < end) { if (await fn()) return true; await sleep(250); }
  bug('タイムアウト: ' + label);
  return false;
}
async function closeModals(p) {
  for (var i = 0; i < 6; i++) {
    var b = await p.$('.core-modal button');
    if (!b) return;
    await b.click().catch(function () {});
    await p.waitForTimeout(200);
  }
}
// 自分の番なら AI の手を打つ
async function playOne(p) {
  return p.evaluate(async function () {
    var s = TG.App.session; if (!s || !s.isMyTurn || !s.isMyTurn()) return false;
    var a = TG.AI.decide(s.getView(), s.viewerIdx(), 'normal');
    try { await s.act(a); return true; } catch (e) { return false; }
  });
}

(async function () {
  var browser = await chromium.launch({ executablePath: pickChrome() });
  var ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2 });
  var A = await openPage(ctx, { uid: '1001', name: 'あい' }, 'A');
  var B = await openPage(ctx, { uid: '2002', name: 'べに' }, 'B');

  // ---- A: 部屋を作る（公開）
  await A.locator('.home-mode-online').first().click(); await A.waitForTimeout(500);
  var nameA = await A.locator('.home-setup .home-input').first().inputValue();
  if (nameA !== 'あい') bug('GRAVITY の名前が入っていない: ' + nameA);
  await A.screenshot({ path: path.join(SHOTS, 'gv_setup_empty.png') });
  await A.click('.home-primary:has-text("部屋を作る")');
  await waitFor(async function () { return (await screen(A)) === 'lobby'; }, 'A lobby');
  var rid = await A.evaluate(function () { var e = document.querySelector('.home-code-long, .home-lobby-code'); return e && e.textContent.trim(); });
  console.log('room', rid);

  // ---- B: 一覧に出る → 参加ボタン1回で入る
  await B.locator('.home-mode-online').first().click(); await B.waitForTimeout(800);
  await waitFor(async function () { return !!(await B.$('.home-room-join:not([disabled])')); }, 'B 一覧に部屋');
  await B.screenshot({ path: path.join(SHOTS, 'gv_list.png') });
  await B.click('.home-room-join');
  await waitFor(async function () { return (await screen(B)) === 'lobby'; }, 'B lobby（ワンタップ参加）');
  await waitFor(async function () { return A.evaluate(function () { return document.querySelectorAll('.home-seat:not(.is-empty)').length === 2; }); }, 'A に2人');
  await A.screenshot({ path: path.join(SHOTS, 'gv_lobby.png') });

  // ---- 開始
  await A.click('.home-primary:has-text("はじめる")');
  await waitFor(async function () { return (await screen(A)) === 'game' && (await screen(B)) === 'game'; }, '両方ゲーム');
  await closeModals(A); await closeModals(B);
  for (var k = 0; k < 4; k++) { await playOne(A); await playOne(B); await sleep(400); await closeModals(A); await closeModals(B); }
  var logA = await A.evaluate(function () { return TG.App.session.getView().log.length; });
  var handB = await B.evaluate(function () { var s = TG.App.session; return TG.Tiles.handKey(s.getView().players[s.viewerIdx()].hand); });
  console.log('log before reload', logA);

  // ---- B（参加者）が再読み込み
  await B.reload(); await B.waitForTimeout(800);
  var okB = await waitFor(async function () { return (await screen(B)) === 'game'; }, 'B 再読み込み後にゲームへ戻る', 30000);
  if (!okB) console.log('B diag', await screen(B), JSON.stringify(await B.evaluate(function () {
    var o = {}; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (/rojikodo/.test(k)) o[k] = localStorage.getItem(k).slice(0, 160); }
    return { ls: o, room: sessionStorage.getItem('gv-room'), me: TG.Gravity && TG.Gravity.me, modal: (document.querySelector('.core-modal') || {}).textContent, toast: (document.querySelector('.core-toast') || {}).textContent };
  })));
  var handB2 = await B.evaluate(function () { var s = TG.App.session; return s && TG.Tiles.handKey(s.getView().players[s.viewerIdx()].hand); });
  if (handB2 !== handB) bug('B の手牌が変わった ' + handB + ' → ' + handB2);
  await B.screenshot({ path: path.join(SHOTS, 'gv_b_reloaded.png') });

  // ---- A（ホスト）が再読み込み
  await A.reload(); await A.waitForTimeout(800);
  await waitFor(async function () { return (await screen(A)) === 'game'; }, 'A（ホスト）再読み込み後にゲームへ戻る', 30000);
  var logA2 = await A.evaluate(function () { return TG.App.session && TG.App.session.getView().log.length; });
  if (!(logA2 >= logA)) bug('ホストのログが戻らない ' + logA + ' → ' + logA2);
  await waitFor(async function () { return B.evaluate(function () { return TG.App.session && TG.App.session.isConnected && TG.App.session.isConnected(); }); }, 'B がホストに再接続', 20000);

  // ---- 最後まで
  for (var i = 0; i < 80; i++) {
    await closeModals(A); await closeModals(B);
    var over = await A.evaluate(function () { var s = TG.App.session; return !s || s.getView().phase === 'over'; });
    if (over) break;
    await playOne(A); await playOne(B); await sleep(300);
  }
  await waitFor(async function () { return B.evaluate(function () { var s = TG.App.session; return !s || s.getView().phase === 'over'; }); }, 'B も終局', 15000);
  console.log('A', JSON.stringify(await A.evaluate(function () { var s = TG.App.session; return s && { ph: s.getView().phase, log: s.getView().log.length, turn: s.getView().turn, conn: s.isConnected && s.isConnected() }; })));
  console.log('B', await screen(B), JSON.stringify(await B.evaluate(function () { var s = TG.App.session; return s && { ph: s.getView().phase, log: s.getView().log.length, turn: s.getView().turn, me: s.viewerIdx(), conn: s.isConnected && s.isConnected() }; })));
  await A.screenshot({ path: path.join(SHOTS, 'gv_end.png') });
  var sh = await A.evaluate(function () { return document.scrollingElement.scrollHeight; });
  if (sh > 640) bug('ページがスクロールする ' + sh);

  // ---- GRAVITY の外（SDK なし）: オンラインは案内だけ
  var ctx2 = await browser.newContext({ viewport: { width: 360, height: 640 } });
  var C = await ctx2.newPage();
  await C.route('**/*', function (route) { return route.request().url() === URL ? route.fulfill({ status: 200, contentType: 'text/html', body: HTML }) : route.abort(); });
  await C.goto(URL); await C.waitForTimeout(500);
  await C.locator('.home-mode-online').first().click(); await C.waitForTimeout(300);
  var warn = await C.evaluate(function () { return document.body.textContent.indexOf('GRAVITY のアプリの中で') >= 0; });
  if (!warn) bug('GRAVITY の外でオンラインの案内が出ない');

  await browser.close();
  console.log(bugs.length ? ('NG ' + bugs.length + '件') : 'gravity e2e: OK');
  process.exitCode = bugs.length ? 1 : 0;
})().catch(function (e) { console.error(e); process.exitCode = 1; });
