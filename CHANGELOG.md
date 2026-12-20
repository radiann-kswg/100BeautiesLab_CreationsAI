# 変更履歴

## 2026-12-20 — 進捗辞書の分割に追従

- `scripts/validate-dataset.js` も生成側と同じ `CreationsDBClient.getMeta()` で `varsDefFile` を展開する。未展開の参照・空の辞書・進捗値のない行を受け取った場合は `scripts/lib/policy.js` で処理を止める。
- 上流を `addon-ai-tag` の `b9100fb1` に更新した。学習許可206件、学習対象外1,317件、原本の AIHints 131件と派生4件の内容を維持した。

## 2026-11-30 — 内容面の制限（ガイドラインの違反行為・OK/NG リスト）

- 上流の `data/ai_content_policy.json`（原ガイドラインの「違反行為」「二次創作作品の OK/NG リスト」の機械可読版）を読み、`policy.json` の `content_policy` へ出力する。作品ごとに `prohibited` / `permit_required` / `see_notes` の項目と注釈を引ける。
- `manifest.jsonl` / `manifest-training.jsonl` のヘッダーには、全作品共通の違反行為だけを `content_policy` として載せる。
- 禁止・要許可の線引きは上流の `Levels[*].AI_Content` だけを使う（`scripts/lib/policy.js` の `buildContentPolicySummary`）。上流に宣言が無い pin では出力せず、宣言の形が崩れていればビルドを止める。
- `ai_training` の判定は変えていない。上流の `addon-ai-tag` に宣言が届くまで、生成物は変わらない。

## 2026-11-26 — 年賀絵の形態を代表画像へ（CreationsDB #75）

- `Images_Appearance` の形態・衣装・参考用区分を、`arts` / `design_alt` だけでなく `images.*` のすべてのカテゴリへ投影する。`new_year` のように文字列で出していた画像は、対応表にあるものだけ `{ path, form, ..., characters }` へ広がる。対応表に無い画像の形式は変わらない。
- `preferred_reference_images.forms` は `corefolder` / `humanoid` 以外の形態キー（例: 獣爾騎兵の `normal` / `beasted`）も、本人の確認済みの形態コードから作る。
- 年賀絵は、設定原画・カタログ・デザイン表・arts 等が無い子に限って `common.main` / `forms.<form>.main` の補欠に使う。確認済み・共通の画像だけを選び、未確認と `reference_only` は選ばない。
- `validate-dataset.js` の投影検証を arts 以外のカテゴリへ広げた。現行のサブモジュール pin では、生成物（policy.json の説明文を除く）は変わらない。

## 2026-11-24 — 画像ごとの形態・衣装・参考用区分（CreationsDB #63）

- `Images_Appearance` の `arts_PNGPath` 以外の画像フィールドと、`Costume` / `ReferenceOnly` を受け付ける。辞書コード＝確認済み、`null`＝共通、キー無し＝未確認を区別し、未定義コード・不明な項目・真偽値でない `ReferenceOnly` は生成を停止する。
- `images.arts` / `images.design_alt` に `form_common` / `costume` / `costumes` / `costume_common` / `reference_only` を投影する。いずれも許諾は変えない。
- `preferred_reference_images` は参考用の画像と、形態の手がかりが無い未確認の arts を代表に選ばない（従来は concept が無いとき未確認の arts を両形態の代表へ回していた）。共通指定の画像はどの形態にも選べる。
- 上流の新しい対応表を読むため、サブモジュールは CreationsDB #63 の取り込み後のコミットへ更新する。

## 2026-11-22 — 完成絵の形態と登場人物（CreationsDB #28）

- 上流の `addon-ai-tag` が生成した登場記録を、利用許可済み画像の `form`・`characters` に反映。1枚に同じ人物の複数形態が登場する場合は `forms` に全形態を保持し、形態別の代表画像の選択にも使う。
- 検証器は画像参照を原本から再解決し、形態・登場人物と共有画像の除外を照合する。

## 2026-11-20 — 部位図の索引復元（Issue #4）

- `AppearanceDetail[].img_PNGName` を同じDBの `attr/**` の実名と照合し、既存のレコード許可・共有拒否に従って画像許可表へ登録する。部位図に `Images.*` 用の画像単位指定や衣装除外を転用せず、61の共用番号図も維持する。
- 未宣言画像・別DBの同名画像は補完しない。同じDBで名前が曖昧なら生成を停止し、symlinkを実画像として許可しない。
- 許可された部位図が索引から欠落した場合にvalidatorを失敗させる。回帰テストを拡張し、AGENTS.mdと機械可読ポリシーを同期した。
- 再生成で許可部位図119件を復元し、画像索引は481→600件（attrは11→130件）。許可187/732件、D-Vines4人と61の衣装・説明・対象画像3件の除外は維持する。

検証と未宣言10件の調査: [_work_in_progress/2026-11-20_progress_attr-image-index.md](_work_in_progress/2026-11-20_progress_attr-image-index.md)。
