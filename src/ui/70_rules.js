/* U8: あそびかた（'rules'）  params: {back?:画面名, backParams?, page?} */
(function () {
  'use strict';
  var G = (typeof window !== 'undefined') ? window : globalThis;
  var TG = G.TG = G.TG || {};
  TG.UI = TG.UI || {};

  function el() {
    if (TG.UI._home) return TG.UI._home.el.apply(null, arguments);
    var n = document.createElement(arguments[0]);
    for (var i = 2; i < arguments.length; i++) if (arguments[i] != null) n.append(arguments[i]);
    return n;
  }
  function tap() { try { if (TG.UI.sound && (!TG.UI.settings || TG.UI.settings.get('sound') !== false)) TG.UI.sound.play('tap'); } catch (e) {} }

  function T(c, n) { return { c: c, n: n }; }
  // タイル1枚（U3 のタイルがあれば使う）
  function tile(t, pos) {
    if (TG.UI.tile) { try { return TG.UI.tile(t, { size: 's', pos: pos }); } catch (e) {} }
    return el('span', { class: 'rules-tile rules-tile-' + t.c }, String(t.n),
      pos ? el('span', { class: 'rules-tile-pos' }, String(pos)) : null);
  }
  function row(tiles, showPos) {
    return el('div', { class: 'rules-tiles' }, tiles.map(function (t, i) { return tile(t, showPos ? i + 1 : undefined); }));
  }
  function p() { var a = [].slice.call(arguments); return el.apply(null, ['p', { class: 'rules-p' }].concat(a)); }
  function b(t) { return el('b', null, t); }
  function box(title) {
    var a = [].slice.call(arguments, 1);
    return el.apply(null, ['div', { class: 'rules-box' }, title ? el('div', { class: 'rules-box-title' }, title) : null].concat(a));
  }
  function hidden(n) {
    var a = [];
    for (var i = 0; i < n; i++) {
      var x = null;
      if (TG.UI.hiddenTile) { try { x = TG.UI.hiddenTile({ size: 's' }); } catch (e) { x = null; } }
      a.push(x || el('span', { class: 'rules-tile rules-tile-hid' }, '?'));
    }
    return el('div', { class: 'rules-tiles' }, a);
  }
  // 図：ステップの流れ（① → ② → ③）
  function flow(steps) {
    var out = [];
    steps.forEach(function (st, i) {
      if (i) out.push(el('div', { class: 'rules-flow-arrow', 'aria-hidden': 'true' }, '▼'));
      out.push(el('div', { class: 'rules-flow-step' },
        el('span', { class: 'rules-flow-no' }, String(i + 1)),
        el.apply(null, ['div', { class: 'rules-flow-body' }].concat(st))));
    });
    return el('div', { class: 'rules-flow' }, out);
  }
  function say(t) { return el('div', { class: 'rules-say' }, t); }
  function ul(items) { return el('ul', { class: 'rules-ul' }, items.map(function (x) { return el('li', null, x); })); }

  // 例の手（カード一覧の答え例で使う）
  var EX = [T('R', 1), T('B', 2), T('B', 3), T('Y', 5), T('R', 8)];
  var EX_PARAM = { 10: 1, 11: 3, 13: 6, 14: 8 };
  // 上の例の手で、なぜその答えになるか
  var WHY = {
    1: '赤1＋赤8＝9', 2: '青2＋青3＝5', 3: '2〜4番目：2＋3＋5＝10',
    4: '1〜3番目：1＋2＋3＝6', 5: '3〜5番目：3＋5＋8＝16', 6: '1＋2＋3＋5＋8＝19',
    7: 'いちばん右8 − いちばん左1 ＝ 7', 8: '真ん中（3番目）は3', 9: '0のタイルは持っていない',
    10: '「1」をえらんだ場合。1は1番目', 11: '「3」をえらんだ場合。3は3番目', 12: '黄5が4番目',
    13: '「6」をえらんだ場合。6は持っていない', 14: '「8」をえらんだ場合。8は5番目',
    15: '青2と青3が同じ色でとなり合う', 16: '1→2→3 と1ずつ増えている（5は続かない）',
    17: '赤1と赤8', 18: '青2と青3', 19: '1・3・5 が奇数', 20: '2・8 が偶数（0も偶数）',
    21: '同じ数字が2枚ある組はない'
  };

  // ---------- ページ ----------
  var PAGES = [
    { tab: 'ねらい', title: 'どんなゲーム？', build: function () {
      return [
        p('ロジコードは、', b('かくれた数字タイルを当てる'), '推理ゲームです。'),
        box('👀 たとえば2人で遊ぶと…',
          el('div', { class: 'rules-duo' },
            el('div', { class: 'rules-duo-side' }, el('div', { class: 'rules-cap' }, 'あいての手（見えない）'), hidden(5)),
            el('div', { class: 'rules-cap rules-cap-mid' }, '▲ これを当てる！'),
            el('div', { class: 'rules-duo-side' }, el('div', { class: 'rules-cap' }, 'あなたの手（自分だけ見える）'),
              row([T('B', 0), T('R', 2), T('Y', 5), T('B', 6), T('R', 9)])))),
        box('🎯 当てるもの',
          ul([[b('2人'), 'で遊ぶとき … 相手の手の5枚'],
              [b('3〜4人'), 'で遊ぶとき … 真ん中に伏せたタイル']])),
        box('🗝 どうやって？',
          p('「赤の数の合計は？」のような', b('質問カード'), 'を使って、少しずつヒントを集めます。'),
          p('わかったと思ったら', b('宣言'), '（「赤1・青2・…」と全部言う）。当たれば勝ち！')),
        p('このアプリでは、', b('メモ帳'), 'の「自動メモ」がありえない組み合わせを消してくれるので、はじめてでも大丈夫です。')
      ];
    } },
    { tab: 'タイル', title: '数字タイル（20枚）', build: function () {
      return [
        box('赤と青：0〜4、6〜9 が1枚ずつ',
          row([T('R', 0), T('R', 1), T('R', 2), T('R', 3), T('R', 4), T('R', 6), T('R', 7), T('R', 8), T('R', 9)]),
          row([T('B', 0), T('B', 1), T('B', 2), T('B', 3), T('B', 4), T('B', 6), T('B', 7), T('B', 8), T('B', 9)])),
        p('右下の小さな印（赤●・青▲・黄★）は、色が見分けにくいときの目じるしです。'),
        box('黄：5 だけが2枚', row([T('Y', 5), T('Y', 5)]), p('黄の5は2枚とも同じものとして扱います。')),
        box('🔢 手の並べ方（必ずこの順）',
          ul(['数の小さい順に左から並べる', '同じ数なら 赤が左、青が右']),
          row([T('R', 0), T('B', 0), T('B', 3), T('Y', 5), T('R', 7)], true),
          p('タイルの下の小さな数字は「左から何番目か」です。質問の答えでよく使います。'))
      ];
    } },
    { tab: '人数', title: '人数と配り方', build: function () {
      function tr(a) { return el('tr', null, a.map(function (x) { return el('td', null, x); })); }
      return [
        el('table', { class: 'rules-table' },
          el('thead', null, el('tr', null, ['人数', '手', '真ん中', '当てるもの'].map(function (x) { return el('th', null, x); }))),
          el('tbody', null,
            tr(['2人', '5枚', 'なし', '相手の手']),
            tr(['3人', '5枚', '5枚', '真ん中の5枚']),
            tr(['4人', '4枚', '4枚', '真ん中の4枚']))),
        box('📌 ポイント', ul([
          '自分の手は自分にだけ見えます',
          '真ん中の伏せタイルも、手と同じ順番で並んでいるものとして考えます',
          '2人のときは残りの10枚は使いません',
          '4人のときは手が4枚なので、質問カード #3 と #8 は使いません（19枚）'
        ]))
      ];
    } },
    { tab: '手番', title: '自分の番にすること', build: function () {
      return [
        p('自分の番には、次の', b('どちらか1つ'), 'をします。'),
        box('① 質問する',
          ul(['場に表向きの質問カード（6枚）から1枚えらぶ',
              '「1または2はどこ？」などは、どちらの数を聞くか自分で決める',
              '使ったカードは捨てて、山札から1枚補充（山札がなければ補充なし）'])),
        box('② 宣言する', p('当てたいタイルを左から順に、数と色で全部言います。'),
          row([T('R', 0), T('B', 0), T('B', 3), T('Y', 5), T('R', 7)], true),
          say('「赤0・青0・青3・黄5・赤7！」')),
        box('📝 1回の質問の流れ（例）', flow([
          [p('あなたが場から ', b('#1「赤の数の合計は？」'), ' をえらぶ')],
          [p('あいてが自分の手で計算して答える'), say('「赤の合計は 9 だよ」')],
          [p('赤の合計が9になる組み合わせだけが残る。', b('メモ帳'), 'の自動メモが、ありえない候補を消してくれる')],
          [p('候補が1つにしぼれたら ', b('宣言'), '！')]
        ])),
        box('🗣 だれが答える？',
          ul([['ふつうのカード … ', b('質問した人以外'), 'の全員が、自分の手について答える'],
              ['★マークのカード … ', b('質問した人もふくめて'), '全員が答える'],
              ['4人のとき … すべてのカードが★あつかい'],
              '答えは全員に見えます']))
      ];
    } },
    { tab: '2人戦', title: '勝ち負け（2人）', build: function () {
      return [
        box('✅ 宣言が当たったら',
          ul([[b('後に始めた人'), 'が当てた → ', el('span', { class: 'rules-nw' }, 'その場で勝ち！')],
              [b('先に始めた人'), 'が当てた → 相手に1回だけ宣言のチャンス。相手も当てたら', el('span', { class: 'rules-nw' }, '引き分け'), '、外したら', el('span', { class: 'rules-nw' }, '先の人の勝ち')]])),
        box('❌ 宣言が外れたら', p('ペナルティはありません。次の自分の番にまた質問しても、宣言してもOK。')),
        box('🤝 引き分け', p('場のカードも山札もなくなったら「最後の一巡」。次の人から順に、2人とも', b('宣言だけ'), 'を1回ずつします（質問はできません）。それでも誰も当てられなければ引き分けです。'))
      ];
    } },
    { tab: '3〜4人', title: '勝ち負け（3〜4人）', build: function () {
      return [
        box('✅ 真ん中のタイルを最初に当てた人の勝ち', p('当たった時点でゲーム終了です。')),
        box('⚠ 宣言は1人1回だけ',
          ul([[b('自分の番'), 'にだけ宣言できます（ほかの人の番に割り込んで宣言はできません）'],
              '中身はほかの人には見せません（正解か不正解だけ伝わる）',
              '外れたら脱落。そのあとも質問には答える側として参加します'])),
        box('🏁 場と山札がなくなったら', p('「最後の一巡」になります。まだ脱落していない人が順番に1回ずつ', b('宣言だけ'), 'をします（質問はできません）。')),
        box('🤝 勝者なし', p('全員が脱落するか、最後の一巡で誰も当てられなかったら、勝者なしで終了です。'))
      ];
    } },
    { tab: 'カード', title: '質問カード 21枚と答えの例', build: function () {
      var cards = (TG.Cards && TG.Cards.ALL) || [];
      var items = cards.map(function (c) {
        var param = EX_PARAM[c.id];
        var ans = '';
        try { ans = TG.Cards.formatAnswer(c, c.answer(EX, param), param); } catch (e) { ans = ''; }
        var marks = [c.shared ? el('span', { class: 'rules-mark rules-mark-star' }, '★全員') : null,
                     c.removeIn4p ? el('span', { class: 'rules-mark' }, '4人ではなし') : null];
        return el('div', { class: 'rules-card' + (c.shared ? ' is-shared' : '') },
          el('span', { class: 'rules-card-no' }, '#' + c.id),
          el('div', { class: 'rules-card-main' },
            el('div', { class: 'rules-card-q' }, c.text, marks),
            ans ? el('div', { class: 'rules-card-a' }, '答え：' + ans) : null,
            WHY[c.id] ? el('div', { class: 'rules-card-why' }, 'なぜ？ ' + WHY[c.id]) : null));
      });
      return [
        el('div', { class: 'rules-sticky' },
          p('この手を持っている人の答え：'),
          row(EX, true)),
        p('★全員のカードは、質問した人も答えます。「4人ではなし」は4人戦では使いません。'),
        el('div', { class: 'rules-cards' }, items.length ? items : p('カードを読み込めませんでした。')),
        box('💡 ことばの意味', ul([
          '「どこ？」の答えは左から何番目か。なければ「ない」',
          '「となり合っている」「連続している」は、2枚以上つながったかたまりごとに答える（例：2・3番目）',
          '連続は 1→2→3 のように1ずつ増えること。同じ数（2,2）では途切れる',
          '黄5は赤でも青でもないので、赤・青の合計や枚数には入らない',
          '5は奇数、0は偶数'
        ]))
      ];
    } },
    { tab: '解釈', title: 'このアプリでの解釈', build: function () {
      return [
        p('遊び方が分かれやすいところは、このアプリでは次のように決めています。'),
        box('🎲 全体', ul([
          '先に始める人はランダムで決まり、順番は時計回り',
          '「同じ色がとなり合っている」では、黄5同士も同じ色とします',
          '中央（真ん中）の質問は、手の3番目や2〜4番目のタイルのこと',
          '黄5が2枚あるときは区別しません',
          '宣言は自分の番にだけできます（質問か宣言のどちらか1つ）'
        ])),
        box('👥 2人戦', ul([
          '宣言が外れてもペナルティなし。何回でも宣言できます',
          '先に始めた人が当てたら、後の人に1回だけ宣言のチャンス',
          [b('場と山札が尽きたら'), '最後の一巡：次の人から2人とも宣言だけを1回ずつ。誰も当てなければ引き分け']
        ])),
        box('👨‍👩‍👧 3〜4人戦', ul([
          [b('最初に正解した1人だけが勝ち'), '。その時点でゲーム終了（2位以降の順位は決めません）'],
          [b('宣言は自分の番だけ・1人1回だけ'), '。ほかの人の番には宣言できません'],
          '外れたら脱落。そのあとも質問には答える側として参加します',
          [b('場と山札が尽きたら'), '最後の一巡：残っている人が順に宣言だけを1回ずつ。誰も当てなければ勝者なし'],
          '4人戦では、すべての質問カードに質問した人も答えます（★あつかい）'
        ])),
        p('公式ルールとちがう遊び方をしている場合もあります。友だち同士で決めたルールがあれば、それを優先してね。')
      ];
    } }
  ];

  var lastPage = 0;

  function mountRules(root, params) {
    params = params || {};
    var page = typeof params.page === 'number' ? params.page : lastPage;
    if (page < 0 || page >= PAGES.length) page = 0;

    var tabs = el('div', { class: 'rules-tabs', role: 'tablist' });
    var title = el('div', { class: 'rules-title' });
    var content = el('div', { class: 'rules-content', role: 'tabpanel' });
    var prev = el('button', { type: 'button', class: 'rules-nav rules-prev' }, '‹ 前へ');
    var next = el('button', { type: 'button', class: 'rules-nav rules-next' }, '次へ ›');
    var count = el('div', { class: 'rules-count' });
    var more = el('button', { type: 'button', class: 'rules-more', 'aria-label': '下に続きがあります' }, '▼ 下に続きがあります');
    var body = el('div', { class: 'rules-body' }, content, more);
    function updMore() {
      var rest = content.scrollHeight - content.clientHeight - content.scrollTop;
      more.classList.toggle('is-on', rest > 8 && content.scrollTop < 40);
    }
    content.addEventListener('scroll', updMore, { passive: true });
    more.addEventListener('click', function () {
      tap();
      content.scrollBy({ top: Math.round(content.clientHeight * 0.75), behavior: 'smooth' });
    });
    function onKey(e) {
      if (!document.body.contains(content)) { document.removeEventListener('keydown', onKey); return; }
      if (e.key === 'ArrowRight') go(page + 1);
      else if (e.key === 'ArrowLeft') go(page - 1);
    }
    document.addEventListener('keydown', onKey);

    var tabBtns = PAGES.map(function (pg, i) {
      return el('button', { type: 'button', class: 'rules-tab', role: 'tab', onclick: function () { go(i); } }, pg.tab);
    });
    tabBtns.forEach(function (x) { tabs.appendChild(x); });

    function back() {
      tap();
      // back は画面名（文字列）でも関数でもOK
      if (typeof params.back === 'function') { try { params.back(); return; } catch (e) {} }
      if (TG.UI.show) TG.UI.show(typeof params.back === 'string' && params.back ? params.back : 'home', params.backParams || {});
    }
    function go(i) {
      if (i < 0 || i >= PAGES.length) return;
      if (i !== page) tap();
      page = lastPage = i;
      tabBtns.forEach(function (x, k) {
        x.classList.toggle('is-on', k === i);
        x.setAttribute('aria-selected', k === i ? 'true' : 'false');
      });
      title.textContent = PAGES[i].title;
      content.textContent = '';
      var inner = el('div', { class: 'rules-anim' });
      PAGES[i].build().forEach(function (n) { if (n) inner.appendChild(n); });
      content.appendChild(inner);
      content.scrollTop = 0;
      setTimeout(updMore, 0); setTimeout(updMore, 350);
      prev.disabled = i === 0;
      next.textContent = i === PAGES.length - 1 ? 'おわり ✓' : '次へ ›';
      count.textContent = (i + 1) + ' / ' + PAGES.length;
    }
    next.addEventListener('click', function () { if (page < PAGES.length - 1) go(page + 1); else back(); });
    prev.addEventListener('click', function () { go(page - 1); });

    // 左右スワイプでもページ送り
    var sx = null, sy = 0;
    content.addEventListener('touchstart', function (e) { var t = e.touches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
    content.addEventListener('touchend', function (e) {
      if (sx == null) return;
      var t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      sx = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(page + (dx < 0 ? 1 : -1));
    }, { passive: true });

    root.appendChild(el('div', { class: 'home-screen rules-screen' },
      el('div', { class: 'home-top' },
        el('button', { type: 'button', class: 'home-back', 'aria-label': 'もどる', onclick: back }, '‹ もどる'),
        el('div', { class: 'home-top-title' }, '📖 あそびかた'),
        el('div', { class: 'home-top-pad' })),
      tabs, title, body,
      el('div', { class: 'rules-foot' }, prev, count, next)));
    go(page);
    return function () { document.removeEventListener('keydown', onKey); };
  }

  function reg() {
    if (!TG.UI.register) return false;
    TG.UI.register('rules', { mount: mountRules });
    return true;
  }
  if (!reg() && typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', reg);
})();
