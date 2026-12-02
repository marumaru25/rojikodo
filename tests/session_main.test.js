'use strict';
// T4: session と main.js のつなぎ（hotseat の目隠し・画面切替の見張り・練習の rematch・オンライン退出）
var path = require('path');
var A = require('./_assert');
var test = A.test, eq = A.eq, ok = A.ok;

var TG = require('./load')({ quiet: true });
require(path.join(__dirname, '..', 'src', 'session', '00_base.js'));
require(path.join(__dirname, '..', 'src', 'session', '10_modes.js'));
require(path.join(__dirname, '..', 'src', 'main.js'));
var App = TG.App;

// 画面切替のモック（TG.UI.show / current）
var shown = [], cur = null;
TG.UI = {
  show: function (n, p) { shown.push([n, p]); cur = n; },
  current: function () { return cur; },
  toast: function () {}
};
App.guardShow();

console.log('session + main');

test('guardShow は1回だけ包む', function () {
  var f = TG.UI.show;
  App.guardShow();
  eq(TG.UI.show, f);
});

test('hotseat: 最初の目隠し → OK で ack して game、viewer は先攻', function () {
  shown = [];
  var s = App.start({ mode: 'hotseat', numPlayers: 2, names: ['あか', 'あお'], seed: 3 });
  eq(shown[0][0], 'pass');
  var first = s.getState().turn;
  eq(shown[0][1].name, first === 0 ? 'あか' : 'あお');
  eq(s.isMyTurn(), false, '目隠し中は操作できない');
  shown[0][1].onReady();
  eq(shown[1][0], 'game'); eq(shown[1][1].session, s);
  eq(s.viewerIdx(), first); ok(s.isMyTurn());
});

test('hotseat: UI が ackPass を呼ばなくても、pass 画面の OK で切り替わる', function () {
  var s = App.session;
  var t0 = s.viewerIdx();
  var a = TG.Game.legalActions(s.getState(), t0).filter(function (x) { return x.type === 'ask'; })[0];
  var passEv = null;
  s.subscribe(function (ev) { if (ev.type === 'pass') passEv = ev; });
  s.act(a); // commit は同期（Promise の executor 内）
  (function () {
    ok(passEv);
    eq(s.viewerIdx(), t0, '答え演出中は前の人のまま');
    shown = [];
    // 40_game と同じ呼び方（ackPass を呼ばない onReady）
    TG.UI.show('pass', { name: passEv.name, onReady: function () { TG.UI.show('game', { session: s }); } });
    eq(s.viewerIdx(), t0, '目隠し画面を出しただけでは切り替えない');
    shown[0][1].onReady();
    eq(s.viewerIdx(), 1 - t0); ok(s.isMyTurn());
  })();
});

test('game の二重 show は無視（オンライン開始で main と 05_home の両方が呼ぶ）', function () {
  var s = App.session;
  TG.UI.show('pass', { name: 'x', onReady: function () {} });
  shown = [];
  TG.UI.show('game', { session: s });
  TG.UI.show('game', { session: s });
  eq(shown.length, 1);
  TG.UI.show('rules', { back: 'game' });
  TG.UI.show('game', { session: s });
  eq(shown.length, 3, '別画面からなら出す');
});

test('home へ行くと App.session を片付ける（UI が session.leave だけ呼んだ場合も）', function () {
  var s = App.session;
  TG.UI.show('home');
  eq(App.session, null);
  eq(s.isMyTurn(), false, 'leave 済み');
});

test('練習: rematch の新しい session で game を開くと App.session が差し替わる', function () {
  var s = App.start({ mode: 'practice', name: 'みな', seed: 5 });
  eq(App.session, s);
  eq(s.getState().players[0].name, 'みな', 'name を渡す');
  var s2 = s.rematch();
  TG.UI.show('game', { session: s2 });
  eq(App.session, s2);
  ok(s2.isMyTurn());
  eq(s2.getState().players[0].name, 'みな');
  TG.UI.show('home');
});

test('cpu: names[0] を名前に使う', function () {
  var s = App.start({ mode: 'cpu', numPlayers: 2, names: ['ゆう'], cpuLevel: 'easy', seed: 1 });
  eq(s.getState().players[0].name, 'ゆう');
  TG.UI.show('home');
});

test('オンライン: ゲームを抜けたら TG.Net.leave も呼ぶ（次に部屋を作れるように）', function () {
  var netLeft = 0, sLeft = 0;
  TG.Net = { leave: function () { netLeft++; } };
  var s = { mode: 'online', leave: function () { sLeft++; }, viewerIdx: function () { return 0; },
    getView: function () { return { players: [] }; } };
  App.start({ mode: 'online', session: s });
  TG.UI.show('home');
  eq(sLeft, 1); eq(netLeft, 1);
  delete TG.Net;
});

A.summary();
