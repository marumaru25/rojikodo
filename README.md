# ロジコード

数字タイルの推理ゲーム。相手（または中央）の伏せたタイルを、質問カードで絞り込んで当てよう。

▶ あそぶ: https://marumaru25.github.io/rojikodo/

## モード
- CPU対戦（2〜4人・やさしい／ふつう／つよい）
- みんなで1台（スマホを回して2〜4人）
- オンライン対戦（6桁の部屋コード・2〜4人、PeerJS）
- ひとり推理練習（ヒント・ベスト記録つき）

## 開発
- `src/` を編集 → `node build.js` で `dist/tagiron.html` が出来る → それを `index.html` にコピー
- テスト: `node tests/run_all.js`
- ルール仕様: `SPEC.md`、画面の約束ごと: `UI_CONTRACT.md`
