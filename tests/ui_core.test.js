'use strict';
// U2 コア: document が無い Node でも読み込みでエラーにならないことを確認
var path = require('path');
var A = require('./_assert');
var FILE = path.join(__dirname, '..', 'src', 'ui', '01_core.js');

function fresh(pre) {
  delete globalThis.TG;
  delete require.cache[FILE];
  if (pre) pre();
  require(FILE);
  return globalThis.TG;
}

console.log('ui_core');
A.test('document 無しで読み込める', function () {
  A.eq(typeof document, 'undefined');
  var TG = fresh();
  A.ok(TG && TG.UI, 'TG.UI がある');
  ['h', 'register', 'show', 'modal', 'toast'].forEach(function (k) { A.eq(typeof TG.UI[k], 'function', k); });
  A.eq(typeof TG.UI.settings.get, 'function');
  A.eq(typeof TG.UI.sound.play, 'function');
});
A.test('show / modal / toast は document 無しでも落ちない', function () {
  var TG = fresh();
  TG.UI.register('x', { mount: function () {} });
  TG.UI.show('x', {});
  var close = TG.UI.modal({ title: 't' });
  A.eq(typeof close, 'function'); close();
  TG.UI.toast('hi');
  TG.UI.sound.play('tap');
});
A.test('register は mount が無いとエラー', function () {
  var TG = fresh();
  A.throws(function () { TG.UI.register('bad', {}); });
});
A.test('settings: 既定値と set（localStorage 無し→メモリ）', function () {
  var TG = fresh();
  var s = TG.UI.settings;
  A.eq(s.get('sound'), true); A.eq(s.get('autoMemo'), true);
  A.eq(s.get('cpuSpeed'), 'normal'); A.eq(s.get('name'), '');
  s.set('sound', false); A.eq(s.get('sound'), false);
  s.set('name', 'みな'); A.eq(s.get('name'), 'みな');
});
A.test('settings: localStorage が例外を投げてもメモリで動く', function () {
  var TG = fresh(function () {
    globalThis.localStorage = { getItem: function () { throw new Error('x'); }, setItem: function () { throw new Error('x'); } };
  });
  TG.UI.settings.set('cpuSpeed', 'fast');
  A.eq(TG.UI.settings.get('cpuSpeed'), 'fast');
  delete globalThis.localStorage;
});
A.test('settings: localStorage があれば保存・復元', function () {
  var store = {};
  var ls = { getItem: function (k) { return store[k] === undefined ? null : store[k]; }, setItem: function (k, v) { store[k] = String(v); } };
  var TG = fresh(function () { globalThis.localStorage = ls; });
  TG.UI.settings.set('autoMemo', false);
  TG = fresh(function () { globalThis.localStorage = ls; });
  A.eq(TG.UI.settings.get('autoMemo'), false);
  delete globalThis.localStorage;
});
A.test('既存の TG.UI.sound を上書きしない', function () {
  var mine = { play: function () {} };
  var TG = fresh(function () { globalThis.TG = { UI: { sound: mine } }; });
  A.eq(TG.UI.sound, mine);
});
A.summary();
