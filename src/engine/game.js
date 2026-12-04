/* TG.Game — タギロンの純粋な状態機械（全モード共通・シリアライズ可能）
 *
 * このアプリでの解釈（SPEC 1章の曖昧点）:
 * - 場のカードが0枚になったら「宣言のみ」の最終巡に入る（2人戦・3〜4人戦とも）。
 *   その時点で参加中の人数ぶん宣言が外れたら終了: 2人戦=引き分け、3〜4人戦=勝者なし。
 *   最終巡でも 2人戦の「先攻正解→後攻に1回」は通常どおり適用。
 * - 2人戦の宣言は guess を並びどおりに比較（並びが違えば不正解）。
 * - viewFor: 他人の hand・center を null、山札の中身を null 化（枚数だけ残す）、seed を隠す。
 *   ゲーム終了（phase==='over'）後は全員の手牌と中央を公開する。
 * - result.winners: win=[勝者]、draw/none=[]。
 */
(function () {
  var G = typeof window !== 'undefined' ? window : globalThis;
  var TG = (G.TG = G.TG || {});

  var FIELD_SIZE = 6;

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  function fail(msg) {
    throw new Error(msg);
  }

  function isTwo(state) {
    return state.numPlayers === 2;
  }

  function nextActive(state, from) {
    var n = state.numPlayers;
    for (var k = 1; k <= n; k++) {
      var i = (from + k) % n;
      if (!state.players[i].eliminated) return i;
    }
    return -1;
  }

  function activeCount(state) {
    var c = 0;
    for (var i = 0; i < state.players.length; i++) if (!state.players[i].eliminated) c++;
    return c;
  }

  function targetHand(state, by) {
    return isTwo(state) ? state.players[1 - by].hand : state.center;
  }

  function validTile(t) {
    if (!t || typeof t !== 'object') return false;
    if (typeof t.n !== 'number' || t.n % 1 !== 0 || t.n < 0 || t.n > 9) return false;
    if (t.n === 5) return t.c === 'Y';
    return t.c === 'R' || t.c === 'B';
  }

  function keyOf(hand) {
    if (TG.Tiles && TG.Tiles.handKey) return TG.Tiles.handKey(hand);
    return hand.map(function (t) { return (t.n === 5 ? 'Y' : t.c) + t.n; }).join(',');
  }

  function finish(state, type, winners) {
    state.phase = 'over';
    state.result = { type: type, winners: winners };
    state.declareOnly = false;
  }

  // ---------------------------------------------------------------- create
  var HAND_SIZE_2P = 5;
  // 自分用の20枚から5枚をランダムに選ぶ（選ぶモードで手を決めなかった人・CPU用）
  function randomHand(rng) {
    var pool = TG.Tiles.shuffle(TG.Tiles.ALL.slice(), rng);
    return TG.Tiles.sort(pool.slice(0, HAND_SIZE_2P));
  }
  // 選んだ手が正しいか確かめて、ソートして返す
  function validatePickedHand(hand) {
    if (!Array.isArray(hand) || hand.length !== HAND_SIZE_2P) fail('手は5枚えらんでください');
    var count = {};
    var out = hand.map(function (t) {
      if (!t || typeof t.n !== 'number' || t.n < 0 || t.n > 9 || Math.floor(t.n) !== t.n) fail('タイルが正しくありません');
      var c = t.n === 5 ? 'Y' : t.c;
      if (t.n === 5 && t.c !== 'Y') fail('5は黄色だけです');
      if (t.n !== 5 && c !== 'R' && c !== 'B') fail('色は赤か青です');
      var k = c + t.n;
      count[k] = (count[k] || 0) + 1;
      if (count[k] > (c === 'Y' ? 2 : 1)) fail('同じタイルは1枚まで（黄5は2枚まで）です');
      return { n: t.n, c: c };
    });
    return TG.Tiles.sort(out);
  }

  function create(opts) {
    opts = opts || {};
    var numPlayers = opts.numPlayers;
    if (numPlayers !== 2 && numPlayers !== 3 && numPlayers !== 4) fail('人数は2〜4人です');
    var seed = opts.seed;
    if (seed === undefined || seed === null) seed = Math.floor(Math.random() * 0x7fffffff);
    var rng = TG.Tiles.makeRng(seed);

    var dealt = TG.Tiles.deal(numPlayers, rng);
    // ルール設定: handMode 'random'（配る）| 'pick'（各自が自分の手を選ぶ。2人戦のみ）, autoMemo（自動メモを使えるか）
    var rules = {
      handMode: (opts.rules && opts.rules.handMode === 'pick' && numPlayers === 2) ? 'pick' : 'random',
      autoMemo: !(opts.rules && opts.rules.autoMemo === false)
    };
    if (rules.handMode === 'pick') {
      // 選ぶモードでは、2人がそれぞれ自分用の20枚から選ぶ（同じタイルを2人が持つこともある）
      var given = opts.hands || [];
      dealt = { hands: [], center: null };
      for (var hi = 0; hi < numPlayers; hi++) {
        dealt.hands.push(given[hi] ? validatePickedHand(given[hi]) : randomHand(rng));
      }
    }
    var deck = TG.Tiles.shuffle(TG.Cards.deckFor(numPlayers).slice(), rng);
    var field = deck.slice(0, FIELD_SIZE);
    deck = deck.slice(FIELD_SIZE);
    var first = Math.floor(rng() * numPlayers);

    var inPlayers = opts.players || [];
    var players = [];
    for (var i = 0; i < numPlayers; i++) {
      var p = inPlayers[i] || {};
      players.push({
        name: p.name != null ? String(p.name) : 'プレイヤー' + (i + 1),
        isCPU: !!p.isCPU,
        cpuLevel: p.cpuLevel != null ? p.cpuLevel : null,
        hand: clone(dealt.hands[i]),
        eliminated: false,
        declared: false
      });
    }

    return {
      numPlayers: numPlayers,
      rules: rules,
      players: players,
      center: numPlayers === 2 ? null : clone(dealt.center),
      deck: deck,
      field: field,
      discard: [],
      turn: first,
      firstPlayer: first,
      phase: 'play',
      declareOnly: false, // 場が空 → 宣言のみの最終巡
      finalRoundLeft: 0, // 最終巡の残り宣言数
      log: [],
      result: null,
      seed: seed
    };
  }

  // ---------------------------------------------------------- legalActions
  function legalActions(state, playerIdx) {
    if (!state || state.phase === 'over' || state.turn !== playerIdx) return [];
    var p = state.players[playerIdx];
    if (!p || p.eliminated) return [];
    var acts = [];
    if (state.phase === 'play' && !state.declareOnly) {
      state.field.forEach(function (id) {
        var card = TG.Cards.byId(id);
        if (card.choice) {
          card.choice.forEach(function (v) {
            acts.push({ type: 'ask', by: playerIdx, cardId: id, param: v });
          });
        } else {
          acts.push({ type: 'ask', by: playerIdx, cardId: id, param: null });
        }
      });
    }
    if (isTwo(state) || !p.declared) acts.push({ type: 'declare', by: playerIdx });
    return acts;
  }

  // ----------------------------------------------------------------- apply
  function apply(state, action) {
    if (!state) fail('状態がありません');
    if (state.phase === 'over') fail('ゲームは終了しています');
    if (!action || typeof action !== 'object') fail('アクションが不正です');
    var by = action.by;
    if (typeof by !== 'number' || by < 0 || by >= state.numPlayers) fail('プレイヤー番号が不正です');
    if (by !== state.turn) fail('あなたの手番ではありません');
    if (state.players[by].eliminated) fail('脱落したプレイヤーは手番を行えません');

    var s = clone(state);
    if (action.type === 'ask') doAsk(s, action);
    else if (action.type === 'declare') doDeclare(s, action);
    else fail('不明なアクションです: ' + action.type);
    return s;
  }

  function doAsk(s, action) {
    if (s.phase === 'lastChance') fail('最後の宣言のチャンスです。質問はできません');
    if (s.declareOnly) fail('場にカードがないため、宣言しかできません');
    var by = action.by;
    var cardId = action.cardId;
    var pos = s.field.indexOf(cardId);
    if (pos < 0) fail('そのカードは場にありません');
    var card = TG.Cards.byId(cardId);
    if (!card) fail('カードが存在しません');
    var param = null;
    if (card.choice) {
      param = action.param;
      if (card.choice.indexOf(param) < 0) fail('数字を ' + card.choice.join(' か ') + ' から選んでください');
    }

    var shared = TG.Cards.isShared(card, s.numPlayers);
    var answers = {};
    for (var i = 0; i < s.numPlayers; i++) {
      if (i === by && !shared) continue;
      answers[i] = card.answer(s.players[i].hand, param);
    }

    s.field.splice(pos, 1);
    s.discard.push(cardId);
    if (s.deck.length > 0) s.field.splice(pos, 0, s.deck.shift()); // 同じ位置に補充
    s.log.push({ type: 'ask', by: by, cardId: cardId, param: param, answers: clone(answers) });

    s.turn = nextActive(s, by);
    if (s.field.length === 0) {
      s.declareOnly = true;
      s.finalRoundLeft = activeCount(s);
    }
  }

  function doDeclare(s, action) {
    var by = action.by;
    var target = targetHand(s, by);
    var guess = action.guess;
    if (!Array.isArray(guess)) fail('宣言するタイルを指定してください');
    if (guess.length !== target.length) fail('宣言は ' + target.length + ' 枚ぶん指定してください');
    for (var i = 0; i < guess.length; i++) {
      if (!validTile(guess[i])) fail('宣言のタイル（' + (i + 1) + '番目）が不正です');
    }
    var two = isTwo(s);
    if (!two && s.players[by].declared) fail('宣言は1人1回までです');

    var gKey = keyOf(guess);
    var correct = gKey === keyOf(target);
    var entry = { type: 'declare', by: by, correct: correct };
    if (two) entry.guessKey = gKey;
    s.log.push(entry);

    if (two) declareTwo(s, by, correct);
    else declareMulti(s, by, correct);
  }

  function declareTwo(s, by, correct) {
    var other = 1 - by;
    if (s.phase === 'lastChance') {
      if (correct) finish(s, 'draw', []);
      else finish(s, 'win', [s.firstPlayer]);
      return;
    }
    if (correct) {
      if (by === s.firstPlayer) {
        s.phase = 'lastChance';
        s.turn = other;
      } else {
        finish(s, 'win', [by]);
      }
      return;
    }
    // 外れ: ペナルティなし
    if (s.declareOnly) {
      s.finalRoundLeft--;
      if (s.finalRoundLeft <= 0) return finish(s, 'draw', []);
    }
    s.turn = other;
  }

  function declareMulti(s, by, correct) {
    s.players[by].declared = true;
    if (correct) return finish(s, 'win', [by]);
    s.players[by].eliminated = true;
    if (activeCount(s) === 0) return finish(s, 'none', []);
    if (s.declareOnly) {
      s.finalRoundLeft--;
      if (s.finalRoundLeft <= 0) return finish(s, 'none', []);
    }
    s.turn = nextActive(s, by);
  }

  // --------------------------------------------------------------- viewFor
  function viewFor(state, playerIdx) {
    var v = clone(state);
    var over = v.phase === 'over';
    if (!over) {
      v.players.forEach(function (p, i) {
        if (i !== playerIdx) p.hand = null;
      });
      v.center = null;
    }
    v.deck = v.deck.map(function () { return null; });
    v.seed = null;
    if (!isTwo(v)) {
      v.log.forEach(function (e) {
        if (e.type === 'declare') {
          delete e.guessKey;
          delete e.guess;
        }
      });
    }
    return v;
  }

  TG.Game = {
    FIELD_SIZE: FIELD_SIZE,
    create: create,
    legalActions: legalActions,
    apply: apply,
    viewFor: viewFor,
    validatePickedHand: validatePickedHand,
    HAND_SIZE_2P: HAND_SIZE_2P
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = TG.Game;
})();
