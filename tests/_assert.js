'use strict';
// 最小テストヘルパー（外部ライブラリなし）
var util = require('util');
var results = { pass: 0, fail: 0, failures: [] };

function fmt(v) { return util.inspect(v, { depth: 6, breakLength: 120 }); }

function test(name, fn) {
  try {
    fn();
    results.pass++;
    console.log('  ok   ' + name);
  } catch (e) {
    results.fail++;
    results.failures.push({ name: name, error: e });
    console.log('  FAIL ' + name + '\n       ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n       ') : e));
  }
}

function eq(actual, expected, msg) {
  if (!Object.is(actual, expected)) {
    throw new Error((msg ? msg + ': ' : '') + 'expected ' + fmt(expected) + ' but got ' + fmt(actual));
  }
}

function deepEq(actual, expected, msg) {
  if (!util.isDeepStrictEqual(actual, expected)) {
    throw new Error((msg ? msg + ': ' : '') + 'not deep-equal\n  expected: ' + fmt(expected) + '\n  actual:   ' + fmt(actual));
  }
}

function ok(value, msg) {
  if (!value) throw new Error(msg || ('expected truthy but got ' + fmt(value)));
}

// matcher: 省略可 / RegExp（メッセージ照合）/ 文字列（メッセージに含む）/ 関数（エラーを受け true を返す）
function throws(fn, matcher, msg) {
  var threw = false, err;
  try { fn(); } catch (e) { threw = true; err = e; }
  if (!threw) throw new Error(msg || 'expected function to throw');
  var m = err && err.message !== undefined ? String(err.message) : String(err);
  if (matcher instanceof RegExp && !matcher.test(m)) throw new Error((msg ? msg + ': ' : '') + 'error message ' + fmt(m) + ' does not match ' + matcher);
  if (typeof matcher === 'string' && m.indexOf(matcher) < 0) throw new Error((msg ? msg + ': ' : '') + 'error message ' + fmt(m) + ' does not include ' + fmt(matcher));
  if (typeof matcher === 'function' && !matcher(err)) throw new Error(msg || 'thrown error did not satisfy predicate');
  return err;
}

function summary() {
  var total = results.pass + results.fail;
  console.log('\n' + results.pass + '/' + total + ' passed' + (results.fail ? ', ' + results.fail + ' FAILED' : ''));
  if (results.fail) process.exitCode = 1;
  return { pass: results.pass, fail: results.fail, total: total };
}

module.exports = { test: test, eq: eq, deepEq: deepEq, ok: ok, throws: throws, summary: summary, results: results };
