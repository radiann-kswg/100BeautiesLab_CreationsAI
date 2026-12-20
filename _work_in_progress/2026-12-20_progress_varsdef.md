# 2026-12-20　分割された進捗辞書でデータセットを検証する

## 目的と原因

CreationsDB の本体で `develop` を `addon-ai-tag` へマージした [b9100fb1](https://github.com/radiann-kswg/100BeautiesLab_CreationsDB/commit/b9100fb1d4e84848343eb2388d7ad720cc059b19) を CreationsAI の `master`（`c20f142`）へ同期する。[自動更新の失敗](https://github.com/radiann-kswg/100BeautiesLab_CreationsAI/actions/runs/50582628813) はローカルでも再現した。生成処理は8種類の進捗を除外していた。検証側が未展開のファイル参照を読み、除外対象を0件としたため、画像の除外・登場情報で2件、部位図で3件の不一致が出た。

## 変更と確認

- `scripts/validate-dataset.js` を生成側と同じ `client.getMeta()` にそろえた。`scripts/lib/policy.js` と `scripts/lib/policy.test.js` で未展開の参照、空の辞書、無効な行を拒否する。画像の許諾や進捗段階の値は変更していない。
- `creations-db` の参照を `fb0566d1` から `b9100fb1` へ更新し、`scripts/build-dataset.js` で `ai-dataset/` を再生成。17ファイルは生成日時と参照コミットをそろえると旧版と同一。許可206件、不許可1,317件。AIHints は原本131件と派生4件。
- 単体テスト51件とデータセット検証が成功。画像参照544件はすべて実在し、画像索引622件と辞書22本を確認。
- CreationsDB の `sub1` にも同じ2親の競合が残っていた。自動マージ時点から編集がないことを確認し、重複したマージを終了して公開済みの `b9100fb1` へ早送りした。本体と `sub1` のテストは各117ファイル成功。両環境の作業用 JSON が作る許可0件の項目を除くと、許可表はサブモジュールと一致した。本体のドライランでは270ファイル、Git 管理下だけの R2 投入対象は262ファイル。

## 残作業（コミット時点）

[master の同期](https://github.com/radiann-kswg/100BeautiesLab_CreationsAI/actions/workflows/sync-dataset.yml) と [上流の公開](https://github.com/radiann-kswg/100BeautiesLab_CreationsDB/actions/runs/50582602633) の完了を確認する。
