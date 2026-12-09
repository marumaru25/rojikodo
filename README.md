# ロジコード

数字タイルの推理ゲーム。相手（または中央）の伏せたタイルを、質問カードで絞り込んで当てよう。

▶ あそぶ: https://marumaru25.github.io/rojikodo/

▶ GRAVITY版: https://marumaru25.github.io/rojikodo/gravity.html （公開ルーム一覧からワンタップで参加）

## モード
- CPU対戦（1対1・やさしい／ふつう／つよい）
- ふたりで1台（スマホを渡しあって2人）
- オンライン対戦（4桁の部屋コードで2人、PeerJS）
- ひとり推理練習（ヒント・ベスト記録つき）

## ルール設定（はじめる前に選べる）
- 自動メモ：あり ／ なし
- オンラインは部屋を作った人が待合室で決める

## 開発
- `src/` を編集 → `node build.js` で `dist/tagiron.html`（通常版）と `dist/rojikodo-gravity.html`（GRAVITY版）が出来る → それぞれ `index.html` / `gravity.html` にコピー
- テスト: `node tests/run_all.js`
- ルール仕様: `SPEC.md`、画面の約束ごと: `UI_CONTRACT.md`
