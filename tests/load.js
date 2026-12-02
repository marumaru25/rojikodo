'use strict';
// src/engine を順に読み込んで globalThis.TG を返す
var fs = require('fs');
var path = require('path');

var ORDER = ['tiles', 'cards', 'game', 'solver', 'solver_multi', 'ai'];
var ENGINE = path.join(__dirname, '..', 'src', 'engine');

function load(opts) {
  opts = opts || {};
  if (opts.fresh) {
    delete globalThis.TG;
    ORDER.forEach(function (n) { var p = path.join(ENGINE, n + '.js'); delete require.cache[p]; });
  }
  globalThis.TG = globalThis.TG || {};
  var upto = opts.upto ? ORDER.indexOf(opts.upto) : ORDER.length - 1;
  ORDER.slice(0, upto + 1).forEach(function (n) {
    var p = path.join(ENGINE, n + '.js');
    if (!fs.existsSync(p)) { if (!opts.quiet) console.warn('[load] 警告: ' + path.relative(process.cwd(), p) + ' が無いのでスキップ'); return; }
    require(p);
  });
  return globalThis.TG;
}

module.exports = load;
module.exports.load = load;
module.exports.ORDER = ORDER;
