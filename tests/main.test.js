'use strict';
// I5 main.js: Node（document 無し）で読み込みエラーが出ないこと
var path = require('path');
var A = require('./_assert');
var FILE = path.join(__dirname, '..', 'src', 'main.js');

console.log('main');
A.test('document 無しで読み込める', function () {
  delete globalThis.TG;
  delete require.cache[FILE];
  require(FILE);
  var TG = globalThis.TG;
  A.ok(TG && TG.App, 'TG.App がある');
  A.eq(typeof TG.App.start, 'function');
  A.eq(typeof TG.VERSION, 'string');
});
A.test('依存が無くても start は落ちずに null', function () {
  A.eq(globalThis.TG.App.start({ mode: 'cpu', numPlayers: 2 }), null);
});
A.test('TG.Session があれば session を作り game を表示', function () {
  var TG = globalThis.TG, shown = [];
  TG.UI = { show: function (n, p) { shown.push([n, p]); }, toast: function () {} };
  var sess = { viewerIdx: function () { return 0; }, getView: function () { return { players: [{ name: 'A' }] }; }, leave: function () {} };
  TG.Session = { cpu: function () { return sess; }, hotseat: function () { return sess; } };
  A.eq(TG.App.start({ mode: 'cpu' }), sess);
  A.eq(shown[0][0], 'game');
  TG.App.start({ mode: 'hotseat', names: ['A', 'B'] });
  A.eq(shown[1][0], 'pass'); A.eq(shown[1][1].name, 'A');
  shown[1][1].onReady();
  A.eq(shown[2][0], 'game');
});
A.summary();
