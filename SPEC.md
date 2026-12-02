# タギロン Web版 仕様書 v1（ルール班10人の調査を統合）

根拠: research/r01〜r10。公式PDFは画像で未照合のため、多数派の解釈を採用。ヘルプ画面に「このアプリでの解釈」を明記する。

## 1. ルール

### タイル（20枚）
- 赤 0〜4,6〜9（9枚）、青 0〜4,6〜9（9枚）、黄 5（2枚）。黄5同士は区別しない。
- 手牌は昇順。同じ数字なら赤が左、青が右（黄5同士は同じ）。

### 人数と配り方
| 人数 | 手牌 | 中央伏せ | 当てる対象 | 質問カード |
|---|---|---|---|---|
| 2人 | 5枚 | なし（残り10枚は使わない） | 相手の手牌 | 21枚 |
| 3人 | 5枚 | 5枚 | 中央の5枚 | 21枚 |
| 4人 | 4枚 | 4枚 | 中央の4枚 | 19枚（#3, #8 を除外） |

- 中央の伏せタイルも同じルールで昇順に並んでいるものとして扱う（宣言はその並びで行う）。

### 質問カード（21枚、場に6枚表向き、残りは山札）
位置は左から 1〜N（N=手牌枚数）。★＝共有情報カード。
| id | 文言 | 答え |
|---|---|---|
| 1 | 赤の数の合計は？ | 数（黄5は含まない） |
| 2 | 青の数の合計は？ | 数 |
| 3 | 中央の3枚の数の合計は？ | 数（2〜4番目）※4人戦除外 |
| 4 | 小さいほうから3枚の数の合計は？ | 数（1〜3番目） |
| 5 | 大きいほうから3枚の数の合計は？ | 数（N-2〜N番目） |
| 6 ★ | 数字タイルすべての数の合計は？ | 数 |
| 7 ★ | 数字タイルの最大の数から最小の数を引いた数は？ | 数（右端−左端） |
| 8 ★ | 中央の数字タイルは5以上？4以下？ | "5以上"/"4以下"（3番目）※4人戦除外 |
| 9 | 0はどこ？ | 位置の配列（空なら「ない」） |
| 10 | 1または2はどこ？ | 質問者が1か2を選ぶ → その数の位置配列 |
| 11 | 3または4はどこ？ | 同上（3/4） |
| 12 | 5はどこ？ | 位置配列 |
| 13 | 6または7はどこ？ | 同上（6/7） |
| 14 | 8または9はどこ？ | 同上（8/9） |
| 15 | 同じ色がとなり合っている数字タイルはどこ？ | かたまり（長さ2以上の同色の連続区間）の配列。黄同士も同色 |
| 16 | 数が連続している数字タイルはどこ？ | かたまり（隣同士が +1 で続く最大区間）の配列。同数で途切れる。例 1,2,2,3 → [[1,2],[3,4]]（位置） |
| 17 | 赤の数字タイルは何枚ある？ | 枚数 |
| 18 | 青の数字タイルは何枚ある？ | 枚数 |
| 19 | 奇数は何枚ある？ | 枚数（5は奇数） |
| 20 | 偶数は何枚ある？ | 枚数（0は偶数） |
| 21 | 同じ数字タイルのペアは何組ある？ | 組数 |

### 誰が答えるか
- 通常カード: 質問者以外の全員が自分の手牌について答える（2人戦なら相手1人）。
- ★共有カード: 質問者も含め全員が答える。
- 4人戦: 全カードが共有扱い。
- 答えは全員に公開。

### 手番
- 自分の手番に「場の1枚で質問」か「宣言」のどちらか1つ。
- 質問したカードは捨て札へ。山札から1枚補充（山札が空なら補充しない）。
- 2人戦:
  - 宣言: 相手の手牌を左から（数字＋色）で全部言う。返答は正解/不正解のみ。外れてもペナルティなし（次の手番でまた宣言可）。
  - 先攻が正解 → 後攻に1回だけ宣言の機会。後攻も正解なら引き分け、外れなら先攻の勝ち。
  - 後攻が正解 → 即勝ち。
  - 場も山札も空で、誰も正解していなければ引き分け。（場が空になった時点で、残りの手番は宣言のみ可能、一巡して誰も当てなければ引き分け）
- 3〜4人戦:
  - 宣言は1人1回、自分の手番のみ。中身は他人に見せない。外れたら脱落（以後も答える側として参加）。
  - 最初に正解した人が勝ち、ゲーム終了。
  - 全員脱落 or 場・山札とも空 → 勝者なし。
- 先攻はランダム。手番は時計回り（配列順）。

## 2. アプリ構成（1ファイルHTMLにビルド）

```
src/
  engine/tiles.js   TG.Tiles   タイル定義・ソート・配牌・表示文字列
  engine/cards.js   TG.Cards   21枚の定義と answer(hand, param)
  engine/game.js    TG.Game    純粋な状態機械（シリアライズ可能、全モード共通）
  engine/solver.js  TG.Solver  候補の全列挙と絞り込み
  engine/ai.js      TG.AI      CPU思考（やさしい/ふつう/つよい）
  ui/style.css                  見た目
  ui/*.js           TG.UI      画面
  net/online.js     TG.Net     PeerJS（CDN）でホスト権威型オンライン
  main.js                       起動・モード切替
  template.html                 ひな形（<!--CSS--> <!--JS--> を置換）
build.js  → dist/tagiron.html
tests/*.test.js  （node で実行、外部ライブラリなし）
```
すべて `window.TG = window.TG || {}` に生やす。Node テストでは `globalThis` を使えるように各ファイル冒頭で
`var TG = (typeof window!=='undefined'?window:globalThis).TG = (typeof window!=='undefined'?window:globalThis).TG || {};`

### 2.1 データ型
```js
Tile = { n: 0..9, c: 'R'|'B'|'Y' }        // 黄は n===5 のときだけ
Hand = Tile[]                              // 常にソート済み
CardDef = { id, text, shared:bool, choice:null|[a,b], removeIn4p:bool,
            kind:'sum'|'where'|'groups'|'count'|'hilo',
            answer(hand, param) -> Answer }
Answer: 数値 | 位置配列 number[] | かたまり配列 number[][] | '5以上'|'4以下'
```

### 2.2 TG.Tiles
- `ALL` : 20枚の配列
- `compare(a,b)`, `sort(hand)`, `key(tile)` -> 'R3' 'B0' 'Y5'
- `handKey(hand)` -> 'R0,B1,Y5,R7,B9'（宣言比較はこれで）
- `label(tile)` -> '赤3' など
- `shuffle(arr, rng)`, `deal(numPlayers, rng)` -> { hands: Hand[], center: Hand|null }
- `rng` は `TG.Tiles.makeRng(seed)`（mulberry32）。オンライン同期・テスト再現用。

### 2.3 TG.Cards
- `ALL` : CardDef[21]、`byId(id)`
- `deckFor(numPlayers)` -> id配列
- `formatAnswer(card, answer, param)` -> 日本語文字列（例「左から2番目と4番目」「ない」「1・2番目／4・5番目」「14」）
- `isShared(card, numPlayers)`

### 2.4 TG.Game（純粋関数＋イベントログ）
```js
state = {
  numPlayers, players:[{name, isCPU, cpuLevel, hand, eliminated:false}],
  center: Hand|null, deck:[cardId], field:[cardId], discard:[cardId],
  turn: playerIndex, firstPlayer, phase:'play'|'lastChance'|'over',
  log:[ {type:'ask', by, cardId, param, answers:{playerIdx: Answer}} |
        {type:'declare', by, correct:bool, guessKey(2人戦のみ公開)} ],
  result: null | {type:'win'|'draw'|'none', winners:[idx]},
  seed
}
TG.Game.create({numPlayers, players, seed}) -> state
TG.Game.legalActions(state, playerIdx)
TG.Game.apply(state, action) -> newState   // 不正なら throw
  action = {type:'ask', by, cardId, param?} | {type:'declare', by, guess: Hand}
TG.Game.viewFor(state, playerIdx) -> 他人の手牌・中央を隠した state（オンライン送信・CPU入力用）
```
- `apply` は元の state を変更しない（structuredClone 相当で複製）。
- 3〜4人戦の宣言ログには guess を残さない（`correct` だけ）。

### 2.5 TG.Solver
```js
TG.Solver.candidates(view, observerIdx, targetSpec) -> [{hand, weight}]
  targetSpec: 2人戦 = 相手の手牌, 3〜4人戦 = 中央
  view の log の答えと、自分の手牌（使えないタイル）から整合する候補を全列挙。
  黄5の重み: 区別できない2枚のうち1枚を含む候補は weight 2（2人戦0枚所持時の補正）。一般には組合せ数で重み付け。
  3〜4人戦は他プレイヤーの手牌も未知だが、v1 では「中央の候補」を自分の手牌と中央に関する答えだけで絞り込む
  （他人の答えは中央とは独立なので、使えるのは「自分の手牌に無い」制約のみ。共有カードの他人の答えは他人の手の制約になり、間接的に効くが v1 では省略可）。
TG.Solver.filter(cands, cardId, param, answer)
TG.Solver.expectedInfo(cands, cardId, param) -> bits
```

### 2.6 TG.AI
```js
TG.AI.decide(view, playerIdx, level) -> action  （同期、100ms以内目標）
  easy:   ランダムな質問、候補1つになったら宣言
  normal: 情報量最大の質問を70%、残りランダム。候補1つで宣言
  hard:   情報量最大。候補≤2 かつ 当たり確率≥50% なら最有力で宣言、2人戦の lastChance では必ず宣言
```

### 2.7 モード
1. CPU対戦: 人間1人 + CPU 1〜3体（人数 2〜4、難易度選択）
2. 2人対戦（同じ端末）: 手番交代時に「○○さんに渡してね」目隠し画面。2〜4人対応
3. オンライン対戦: PeerJS（https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js）。ホストが部屋コード(6桁)を発行、ホストが Game 状態を保持し `viewFor` を各クライアントに送る。2〜4人、空席はCPUで埋められる。切断時は「再接続待ち」表示。
4. 1人推理練習: CPUの手牌（5枚）を当てる。CPUは質問しない。質問回数と時間を記録、ベスト記録を localStorage（try/catch）に保存。

### 2.8 UI要件
- スマホ縦画面ファースト（360px〜）、PCでも中央寄せで見やすく。
- タイル: 赤・青・黄の角丸タイル、数字大きく。相手の手は裏向き＋位置番号。
- 場のカード6枚をタップ → 選択式なら数字選択 → 確認 → 答えアニメーション表示。
- メモ帳: 相手（または中央）の各位置ごとに 0〜9×色 の候補グリッド。手動で×を付けられる。「自動メモ」ON で Solver の結果から不可能な候補を自動グレーアウト、残り候補数を表示。
- ログ: 質問と答えの履歴（全員分）。
- 宣言画面: 各位置に数字と色を選ぶ。自動メモの結果からの候補提示（練習モードのみ／設定でON）。
- 結果画面: 全員の手牌公開、もう一戦ボタン、振り返り（ログ全体）。
- ルール説明画面（このアプリの解釈を明記）。
- 効果音は WebAudio の簡単なビープ（ON/OFF）。
