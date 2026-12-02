# UI 契約（UI班・実装班 共通）

SPEC.md が上位。ここは画面まわりのファイル分担とインターフェース。

## ファイル分担（他人のファイルは編集しない）
| ファイル | 担当 |
|---|---|
| src/template.html, src/ui/00_base.css | U1 アートディレクター |
| src/ui/01_core.js, src/ui/01_core.css | U2 コア |
| src/ui/10_tile.js, 10_tile.css | U3 タイル |
| src/ui/20_cards.js, 20_cards.css | U4 質問カード |
| src/ui/30_memo.js, 30_memo.css | U5 メモ帳 |
| src/ui/40_game.js, 40_game.css | U6 ゲーム画面 |
| src/ui/50_declare.js, 60_result.js, 50_declare.css | U7 宣言・結果 |
| src/ui/05_home.js, 70_rules.js, 05_home.css | U8 ホーム・設定・ルール |
| src/ui/02_sound.js, 45_pass.js, 45_pass.css | U9 音・演出・目隠し |
| tests/ui_gallery.html, review/ui.md | U10 レビュー |
| src/session/*.js, src/net/*.js, src/main.js | 実装班 |

build.js は CSS を src/ui/*.css（名前順）、JS を engine → session → net → ui（名前順）→ main.js の順で連結する。

## 絶対ルール（プロジェクト方針）
- スマホアプリ/ゲームとして作る。**Webページのスクロールは禁止**: html/body は `height:100dvh; overflow:hidden; overscroll-behavior:none`。画面は1画面に収め、どうしても入らない部分（ログ・ルール本文・メモ帳など）だけをパネル内スクロールやタブ切替にする。
- **長押しでの文字選択・コピー・コールアウト禁止**: `user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; -webkit-tap-highlight-color:transparent`、画像やタイルのドラッグ・コンテキストメニューも無効化（入力欄 input/textarea だけは選択可）。ダブルタップズーム防止に `touch-action: manipulation`。
- 使う人の立場で、迷わない・やさしい説明（初めての人向けのヒント、次に何をすればいいかを常に表示）。
- 回答・UI文言はすべて日本語。

## デザイン方針
- 雰囲気: 夜の推理ゲーム。深い紺の背景（#141a2e 付近）、カードは生成り色、タイルは赤 #e0443e / 青 #2f6fe0 / 黄 #f2c230 のツヤあり角丸、数字は太字。日本語UIはやさしい言葉（「せんげん」より「宣言する！」など普通の言葉でOK）。
- CSS変数は 00_base.css で定義（--bg, --panel, --text, --accent, --red, --blue, --yellow, --radius, --gap, --font）。他のCSSはこの変数を使う。
- クラス名は担当ごとに接頭辞: core-*, tile-*, card-*, memo-*, game-*, decl-*, res-*, home-*, rules-*, pass-*。
- 外部フォントや画像は使わない（1ファイルで完結）。絵文字は少しならOK。
- スマホ縦 360〜430px が基準。PCでは最大幅 960px、ゲーム画面は2カラム（左: 手牌・場・宣言 / 右: メモ・ログ）。
- アニメーションは控えめ・200〜400ms、prefers-reduced-motion で無効化。

## コアAPI（U2 が実装、全員が使う）
```js
TG.UI.h(tag, attrs, ...children)   // attrs: class, onclick 等, style オブジェクト可。children は文字列/Node/配列/null
TG.UI.register(name, { mount(root, params, ctx) -> optional unmount fn })
TG.UI.show(name, params)            // #app を空にして画面を切替
TG.UI.modal({title, body:Node, actions:[{label, primary?, onClick}]}) -> close()
TG.UI.toast(text, ms?)
TG.UI.settings.get(key) / set(key, val)  // localStorage を try/catch、失敗時メモリ
   keys: sound(bool,true), autoMemo(bool,true), cpuSpeed('normal'), name(string)
TG.UI.sound.play(name)              // U9 が実装（'tap','ask','answer','correct','wrong','win','lose'）。未定義なら何もしない
```

## コンポーネントAPI
```js
// U3
TG.UI.tile(tile, {size:'s'|'m'|'l', pos?:number, faded?, selected?, onClick?}) -> Node
TG.UI.hiddenTile({pos, size, label?}) -> Node
TG.UI.handRow(handOrNull, {count, size, showPos, onClickPos?}) -> Node   // null なら裏向き count 枚
// U4
TG.UI.questionCard(cardId, {disabled?, onClick?, compact?}) -> Node
TG.UI.fieldRow(fieldIds, {onPick(cardId, param)}) -> Node   // 選択式は内部で数字選択→確認 modal
TG.UI.answerText(cardId, param, answer) -> string (TG.Cards.formatAnswer を利用)
TG.UI.showAnswers(logEntry, players) -> Promise  // 答えの演出 modal、閉じたら resolve
// U5
TG.UI.memoPad({targetCount, getCands:()=>[{hand,weight}]|null, storageKey}) -> {el, refresh()}
// U7
TG.UI.declareDialog({count, cands?, onSubmit(hand)}) -> close()
```

## 画面
- 'home'（U8）: タイトル、モード4つ、ルール、設定（音・自動メモ・名前）
- 'setup'（U8）: params {mode}。cpu: 人数2〜4・難易度、hotseat: 人数と名前、practice: 難易度不要、online: 名前入力→「部屋を作る」/「コードで入る」→ロビー（TG.Net を呼ぶ。下記）
- 'lobby'（U8）: オンライン待合。参加者一覧、空席にCPU追加（ホストのみ）、開始ボタン
- 'game'（U6）: params {session}
- 'pass'（U9）: params {name, onReady}  手番の人に渡す目隠し画面
- 'result'（U7）: params {session}
- 'rules'（U8）

## Session（実装班が作る。U6/U7 はこれだけに依存）
```js
session = {
  mode: 'cpu'|'hotseat'|'online'|'practice',
  numPlayers,
  viewerIdx(),              // 今この画面を見ている人
  getView(),                // TG.Game.viewFor(state, viewerIdx())（結果確定後は全公開 state）
  isMyTurn(),               // viewer が操作してよいか
  act(action) -> Promise    // 不正なら reject(Error)。UI は message を toast
  subscribe(fn) -> unsub    // fn({type:'update'}|{type:'log', entry}|{type:'pass', toIdx, name}|{type:'over'}|{type:'status', text})
  candidates() -> [{hand,weight}]|null  // 自動メモ用（viewer 視点）
  targetCount(),            // メモ/宣言の枚数（2人戦=相手手牌、3〜4人=中央）
  targetLabel(),            // '相手の手' / '中央のタイル'
  rematch(), leave()
}
```
- 2人戦で「相手」は viewer 以外のもう1人。practice は相手=CPU（質問しない）。
- rematch() は undefined / Promise / **新しい session** を返すことがある（practice は新しい session を返し、古い方は leave 済み）。戻り値が session ならそれで game を開く。

### hotseat の目隠し（T4 追記・必須）
```js
session.pendingPass()  // {toIdx, name} | null   まだ OK されていない目隠し
session.ackPass()      // 目隠し画面の OK で呼ぶ。viewer を toIdx に切替えて 'update'。何度呼んでも安全
```
- 手番が別の人間に移っても **viewerIdx() は ackPass() まで前の人のまま**（答え演出の後ろに次の人の手牌・メモが出ない）。その間 isMyTurn() は false。
- イベント順は `log → update → pass`。UI は答え演出（showAnswers）が終わってから pass 画面を出し、onReady で `session.ackPass()` → `show('game')`。
- game 画面を mount したとき `session.pendingPass()` が残っていたら、先に pass 画面を出す（もう一戦・取りこぼし対策）。
- 保険: main.js が TG.UI.show を包んでおり、'pass' 画面の onReady では App.session.ackPass() を自動で呼ぶ。

### 練習モード（practice）の追加（T4 追記）
```js
session.practiceStats()     // {questions, misses, hints, ms, cleared, newBest}
session.practiceBest()      // {questions, ms, hints?} | null
session.onPracticeHint(n)   // ヒント使用回数（80_practice_extras が呼ぶ）
// 読み取り専用プロパティ（practiceStats と同じ値）
session.practiceStartedAt / practiceElapsedMs / practiceTimeMs / practiceIsNewBest
```

### main.js（TG.App）
- `TG.App.start({mode, numPlayers, name?, names?, cpuLevel, session?})` 失敗時は toast して null。
- `TG.App.goHome()` / `TG.App.ackPass(session?)`。`show('home')` で App.session は自動で leave（online は TG.Net.leave も）。
- 同じ session の game 画面が表示中に `show('game')` しても2回目は無視（二重 mount 防止）。

## TG.Net（実装班。U8 のロビーが使う）
```js
TG.Net.host(name) -> Promise<{code}>
TG.Net.join(code, name) -> Promise
TG.Net.onLobby(fn)  // fn({players:[{name, isCPU, connected}], isHost, code})
TG.Net.addCPU(level), TG.Net.removeSeat(idx)  // ホストのみ
TG.Net.start() -> Promise<session>           // ホストのみ。開始時は全員の onStart が呼ばれる
TG.Net.onStart(fn)  // fn(session)
TG.Net.leave()
```
