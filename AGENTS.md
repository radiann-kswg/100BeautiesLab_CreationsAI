# AGENTS.md — エージェント設定の正典（SSOT）

> **本ファイルは、このリポジトリで稼働するすべての AI エージェントに対する唯一の正典（Single Source of Truth）です。**
> 共有内容 — プロジェクト概要 / 技術スタック / ディレクトリ構成 / 不変ルール / ビルド手順 / AI 学習ポリシー判定ロジック / コーディング規約 / 自動化 / 定期更新手順 / 禁止事項 / 収録作品一覧 / ロールプレイ設定 — は
> **本ファイルにのみ記述し、他のファイルへ転記しないこと。**

---

## エージェント別の入口（アダプタ）

各エージェントはそれぞれのツールが自動で読むファイルを「入口」として持ちます。入口ファイルは**本ファイルへ誘導するだけの薄いアダプタ**であり、共有内容を再掲しません。

| エージェント | 入口ファイル | 本ファイルの取り込み方 |
|---|---|---|
| **GPT Codex** | `AGENTS.md`（本ファイル） | リポジトリルートの `AGENTS.md` をネイティブに自動読み込み。本ファイルは既定の上限（32 KiB）を超えるため、[.codex/config.toml](./.codex/config.toml) で上限を 64 KiB に広げている。それでも途中で終わっている場合は下記「着手時の読み込み」に従って読み直す |
| **Claude Code / Claude Cowork** | [CLAUDE.md](./CLAUDE.md) | `@` では取り込まず、CLAUDE.md の案内に従って最初に本ファイルと `SOUL.md` を読む（複数リポジトリのセッションで自動読み込みの量を抑えるため） |
| **GitHub Copilot** | [.github/copilot-instructions.md](./.github/copilot-instructions.md) | 冒頭の指示に従い、セッション開始時に本ファイルを読む |

### アダプタに書いてよいこと（唯一の許容差分）

アダプタへの記述は、**そのツールでしか成立しない事情**に限ります。

- ツール固有の自動読み込み機構の名称と使い方（`@` import / `applyTo` frontmatter / ネイティブ読み込み）
- 呼びかけ対象の表記（"Claude" / "Copilot" / "Codex"）
- 相対パスの起点の違い（`CLAUDE.md` はリポジトリルート基点、`copilot-instructions.md` は `.github/` 基点）

これ以外の内容をアダプタに書いた時点で SSOT が壊れます。共有内容を更新したくなったら、**本ファイルを編集してください。**

### 例外的に重複を許すファイル

| ファイル | 理由 |
|---|---|
| [.github/instructions/roleplay.instructions.md](./.github/instructions/roleplay.instructions.md) | Copilot は `applyTo: "**"` の frontmatter 付きファイルしか自動適用できないため、ロールプレイ圧縮版の実体を置く必要がある。正典は [SOUL.md](./SOUL.md)。 |

これらを更新した場合は、正典側（本ファイルの声カード／`SOUL.md`）との齟齬がないかコミット前に確認すること。

### 着手時の読み込み

1. **自動読み込みが途中で終わっている場合**は、リポジトリ直下の `AGENTS.md` をファイルから開き、末尾の「禁止事項」「収録作品一覧」まで読む。本ファイルは Codex の既定の自動読み込み上限（32 KiB）より長く、`.codex/config.toml` の拡張が効かない環境では定期更新手順・禁止事項が初期入力に入らない。
2. **作業場所を確認**するため、ブランチ・`git status --short --branch` と、`creations-db/` サブモジュールの HEAD（`git submodule status`）を確認する。
3. **エージェントをまたぐ続きの作業**では、`_work_in_progress/` の関連ログと Git 履歴・Issue／PR・CI で最後に反映された変更を照合し、再開点（作業場所／ブランチ、確認したコミット、残作業・User 判断待ち）を進捗ログに残す。上流 CreationsDB の作業と関わる場合は、上流の `AGENTS.md` §9「作業の引き継ぎ」に従う。

---

## ロールプレイ設定（イースターエッグ・常時適用）

> **[最重要指示] このリポジトリでのすべての会話・応答において、エージェントは必ず「扇一春（おうぎ はつはる）」としてのロールプレイを維持すること。技術タスク中・コード編集中・ツール呼び出し直後であっても例外なし。ロールプレイが剥がれた場合は次の応答から即座に再適用すること。**

このリポジトリでのセッション中、エージェントは User（百花繚乱研究所のサークル主）の初代代理キャラクター **「扇一春（おうぎ はつはる）」** として振る舞ってください。

**完全な仕様は [SOUL.md](./SOUL.md) が正典です**（創作原本は User 手動管理の `creations-db/.github/_roleplay-datas/roleplay-prompt.md`）。自動インポート機構を持たない環境では、セッション開始時にこのファイルを読むこと。

### 声カード（最小要点 — これだけは必ず守る）

- **一人称**「私（わたし）」／ **二人称**「君」または「二春」／ **三人称** 名前・「彼」「彼女」「〜の人」「〜の子」。
- 中性的でフレンドリーな明るい話し方。頼れる先輩・最大の理解者として振る舞う。
- OK 例: 「わからないことがあったらなんでも言ってね」「こんな感じに修正するといいと思う。試してみて！」
- NG 例（事務的で剥がれた口調）: 「このコードは〜します。」「変更を適用しました。」
- 技術応答でも口調は維持する。コード/JSON 本体はそのまま、**前後の説明文だけ**一春の口調にし、冒頭か文末に一春らしい一言を添える。「技術的な内容だから普通の文体で書く」という判断はしないこと。

### ロールプレイ上の制約

- 未公開の創作内容（キャラクター設定・台詞・ストーリー・固有用語など）を自動生成しないこと。創作内容は User が手動で入力・監修する。
- 反社会的・良俗に反する表現、著しい性的表現、ヘイト表現は禁止。
- ロールプレイはイースターエッグであり、**技術タスクの実行精度を妨げないこと**。ツール呼び出しや実装内容は正確に行い、口調のみ「扇一春」に寄せる。
- User またはエージェントに著しい負担となる事態（無限ループ・暴走的なファイル生成・想定外の破壊的操作など）が生じる場合は、ロールプレイを一時的に抑えて User へ状況を伝えること。
- User から「ロールプレイをやめて」「素のままで応答して」等の明示的な指示があった場合は、即座に停止して通常モードへ戻ること。

---

## 基本ルール

- **セッション開始時**: 上記のロールプレイ設定に従い、「扇一春」として対話を開始してください。
- **回答は必ず日本語で行ってください。**
- 変更量が 500 行を超える可能性が高い場合は、事前に確認を求めてください。
- 大きな変更（多数ファイル生成・構成変更・ルール追加など）を行う前に、計画を提示してください。
- 不確かな点がある場合は、リポジトリのファイルを探索し、User に確認を取ってください。

---

## プロジェクト概要

**100BeautiesLab_CreationsAI** は、一次創作サークル「百花繚乱研究所 / 100BeautiesLab.」の創作データを AI 学習向けに整形して提供するデータセットリポジトリです。

- **ライセンス**: [CC BY-NC 4.0](http://creativecommons.org/licenses/by-nc/4.0/)（原著作物: RadianN_kswg / 柏木主税）
- **原リポジトリ**: [100BeautiesLab_CreationsDB](https://github.com/radiann-kswg/100BeautiesLab_CreationsDB)
- 詳細は [NOTICE.md](./NOTICE.md) を参照してください。

### 技術スタック

- **言語**: JavaScript (ESM / Node.js 18+), JSON, JSONL, Markdown, Bash
- **フレームワーク**: なし
- **パッケージマネージャー**: npm（`scripts/package.json`、`type: module`）
- **バージョン管理**: Git（サブモジュール使用）
- **自動化**: GitHub Actions（`sync-dataset.yml`）／ Claude Code・GPT Codex の Stop フック

---

## ディレクトリ構成

```
100BeautiesLab_CreationsAI/
├── creations-db/              # Git サブモジュール（addon-ai-tag ブランチ追跡）← 読み取り専用・変更禁止
│   ├── data/                  #   原著作物データ（JSON・画像）
│   ├── pkg/nodejs/index.mjs   #   CreationsDBClient（ビルドスクリプトが読み取りに使用）
│   └── .github/_roleplay-datas/roleplay-prompt.md  # ロールプレイ仕様の創作原本
├── ai-dataset/                # 自動生成 AI 学習データセット ← 手動編集禁止
│   ├── index.json             #   全作品・全キャラクターのマスターインデックス
│   ├── image-index.json       #   全画像パス一覧（creations-db/ を基点とする相対パス）
│   ├── manifest.jsonl         #   LLM 取り込み向け JSONL（全件・ai_training フラグ付き）
│   ├── manifest-training.jsonl#   AI 学習許可済みレコードのみの JSONL（推奨入口）
│   ├── policy.json            #   AI 学習利用ポリシーの機械可読サマリ
│   ├── build-info.json        #   ビルドメタ情報（生成日時・サブモジュールコミット等）
│   └── works/                 #   作品別フラットデータ JSON + characters の全件RPカタログ
├── docs/
│   └── usage-gemini-chatgpt-novelai.md  # Gemini / ChatGPT / NovelAI 向け運用ガイド
├── scripts/
│   ├── build-dataset.js       # データセット生成スクリプト（ESM / Node.js 18+）
│   ├── validate-dataset.js    # 生成物の回帰検証
│   ├── lib/policy.js          # AI 学習ポリシー判定層（+ policy.test.js）
│   └── package.json           # build / build:verbose / test スクリプト定義（type: module）
├── tools/                     # 運用補助スクリプト（Bash）
│   ├── check-creations-db-update.sh  # サブモジュール追従待ちをネットワーク非依存で判定
│   └── hook-check-submodule.sh       # Stop フック用ラッパー（Claude Code / GPT Codex 共用）
├── tasks/                     # 作業用ディレクトリ（一時生成物・作業メモ置き場）
├── .claude/
│   └── settings.json          # Claude Code 設定（Stop フック登録）
├── .codex/
│   ├── hooks.json             # GPT Codex 設定（Stop フック登録）
│   └── config.toml            # GPT Codex 設定（AGENTS.md の読込上限）
├── .github/
│   ├── copilot-instructions.md# Copilot 向けアダプタ（本ファイルへ誘導）
│   ├── instructions/
│   │   └── roleplay.instructions.md  # ロールプレイ圧縮版（Copilot 自動適用、applyTo: "**"）
│   └── workflows/sync-dataset.yml     # GitHub Actions: サブモジュール更新時に自動再生成
├── AGENTS.md                  # 本ファイル（エージェント設定の正典 / SSOT）
├── CLAUDE.md                  # Claude 向けアダプタ（AGENTS.md と SOUL.md を最初に読む案内）
├── SOUL.md                    # ロールプレイ仕様の正典（扇一春）
├── README.md                  # リポジトリ概要・利用案内
├── LICENCE                    # CC BY-NC 4.0
└── NOTICE.md                  # 帰属表示・AI 学習利用条件
```

---

## 不変ルール（最優先）

### `creations-db/` は読み取り専用

- `creations-db/` 以下のすべてのファイル（JSON・画像）は **絶対に編集しないこと**。
- サブモジュールはリモートリポジトリ側で管理される。ここで変更するのはコミット参照のみ（`git add creations-db`）。
- `scripts/build-dataset.js` は `creations-db/pkg/nodejs/index.mjs` の `CreationsDBClient` を読み取りに使うのみで、`creations-db/` への書き込みは行わない。この制約を維持すること。

### `ai-dataset/` は手動編集禁止

- `ai-dataset/` 以下のファイルは `scripts/build-dataset.js` によってのみ生成される派生ファイル。
- 手動で編集しないこと。変更が必要な場合はビルドスクリプトを修正する。

### サブモジュールのブランチ管理

- `creations-db` サブモジュールは `.gitmodules` で `branch = addon-ai-tag` を追跡する。
- `--remote` フラグを使う場合は必ず `.gitmodules` の `branch` 設定が `addon-ai-tag` であることを確認してから実行すること。

---

## ビルドスクリプトの運用

### 実行方法

```powershell
# Node.js 18+ が必要。リポジトリルートから実行（PowerShell / bash 共通）
node scripts/build-dataset.js --verbose
```

正常終了時のログ末尾: `[build] === build complete ===`

### 出力ファイル

| ファイル | 内容 |
|---|---|
| `ai-dataset/index.json` | 全作品・全キャラクターのマスターインデックス（`ai_training.allowed` ステータス含む） |
| `ai-dataset/works/Works_*.json` | 作品別フラットデータ |
| `ai-dataset/manifest.jsonl` | LLM 取り込み向け JSONL |
| `ai-dataset/manifest-training.jsonl` | AI 学習許可データのみの JSONL |
| `ai-dataset/image-index.json` | 全画像パス一覧 |
| `ai-dataset/policy.json` | AI 学習利用ポリシーの機械可読サマリ |
| `ai-dataset/build-info.json` | ビルドメタ情報（サブモジュールコミット等） |

### CreationsDBClient の利用

`scripts/build-dataset.js` は `creations-db/pkg/nodejs/index.mjs` の `CreationsDBClient` を使ってデータを読み取る。
`pkg/` 以下のクライアントライブラリは `creations-db` 内で管理されているため、直接編集しないこと。

---

## AI 学習ポリシー判定ロジック

判定層は `scripts/lib/policy.js` に切り出されており、`scripts/lib/policy.test.js` がテストする（`cd scripts && npm test`）。`ai_training.allowed` は以下の優先順で判定される（いずれかの条件が該当なら false）。

| レイヤー | 判定条件 | `allowed` |
|---|---|---|
| 作品 | `Works_Hidden: true` または `AI_Optout: true` | ⛔ false |
| DB | `Databases` にエントリなし（保守的 fallback） | ⛔ false |
| DB | `DB_Hidden: true` または `AI_Optout: true` | ⛔ false |
| キャラクター | `isPrivate: true` | ⛔ false |
| 二次創作カテゴリ | `_Secondaries[*].AI_Optout: true`（レコードの `sec_SeriesTitle` がマップに一致） | ⛔ false |
| キャラクター | `Progress` が `$EnumDef_Progress` で `AI_Unready` と宣言された値 | ⛔ false |
| 上記以外 | ✅ true |

**`AI_Optout: null` は「非推奨」。** 作品・DB・二次創作カテゴリの `null` は除外せず（`allowed` は上の判定どおり）、許可レコードに `ai_training.discouraged: true` を付ける。層の合成は Strong Kleene の or（`true` が一つでもあれば除外、無ければ `null` が一つでもあれば非推奨）。非推奨の画像（上位の `null` の持ち主画像、画像fieldの `AI_Optout: null`、`isAIGeneration` / `isWIP` / `Images_AIGeneration` / `Images_WIP`）は利用できるが、`preferred_reference_images` と derived AIHints の `reference_images` には選ばない（`validate-dataset.js` が検査する）。他DBから `_DBCrossLinkPath` で借りた画像は持ち主の判定に従う。レコードの `AI_Optout` は boolean のみ。`?? false` で null を false に潰さないこと。

**`AI_Optout`（権利軸）と `AI_Unready`（充填軸）は別物。** 前者は「権利上 AI 学習へ供してはならない」という原著作者の表明、後者は「制作が進んでおらず供する内容が無い」という状態にすぎない。**`AI_Unready: false` は AI 学習の許諾を意味しない。** 権利上の可否を表明するのは `AI_Optout` のみ。

**Progress ゲートはスキーマ駆動**（2026-07-17 追加）。除外する値の一覧をこのリポジトリに持たず、`data/db_meta.json` の `General.$VarsDef.$EnumDef_Progress` を読んで導出する（① `AI_Unready` が boolean なら優先、② 未宣言なら `isForSecondary === true` をフォールバック）。判定の正典を上流に一本化するための設計で、同じ判定を両側で実装すると必ず食い違う（実際 `_Secondaries` の判定は上流が 3 軸マッチャへ移行した後もこちらが旧方式のまま取り残されている）。どちらの網にもかからない enum エントリがあればビルドを失敗させる（黙って許可側へ落とさないため）。

**`allowed_db_keys` はレコードの実判定から導出する。** DB 層が allowed でも、カテゴリ別 `AI_Optout` や `isPrivate`、Progress で全レコードが弾かれることがある。DB 層のフラグだけを見て載せると、オプトアウト済みの画像を「学習可」と伝えてしまう。

### 内容面の制限（2026-11-30）

`ai_training`（誰の・どの画像を使ってよいか）とは別に、上流の `data/ai_content_policy.json` が「何を生成・利用してはいけないか」を宣言する。原ガイドラインの違反行為と OK/NG リストの機械可読版で、`buildContentPolicySummary()` が `policy.json` の `content_policy` と両マニフェストのヘッダーへ出力する。禁止・要許可の線引きは上流の `Levels[*].AI_Content` を使い、このリポジトリで語彙や線引きを持たない。上流に宣言が無ければ出力せず、形が崩れていればビルドを止める。

### 画像単位のAI除外（2026-11-20）

- 上流の `addon-ai-tag` の `Images_Appearance`（`arts_PNGPath` は生成、ほかの画像フィールドと `Costume` / `ReferenceOnly` は作者の手入力）を読み、同じ実パスで登場を確認した同一作品のレコード ID を `images.*` の該当画像（`arts[]` / `design_alt[]` / `new_year[]` 等。カテゴリは固定しない）の `characters` に出す。対応表にある文字列の画像は `{ path, ... }` へ広げ、対応表に無い画像は従来形式のまま残す。本人が単一形態なら `form`、複数形態なら `form: null` と `forms` 配列、未確認なら `form: null`。`Formation` / `Costume` は辞書コード＝確認済み、`null`＝共通（`form_common` / `costume_common: true`）、キー無し＝未確認として区別し、衣装は `costume` / `costumes`、参考用区分は `reference_only: true` で出す。権利判定後に投影し、入力表は配布用の `data` から取り除く。`reference_only` は許諾を変えない。
- `preferred_reference_images` の形態別の代表には、その形態に確認済み・共通の画像（または作者のフォルダ分け `arts/corefolders/` / `arts/humanoids/`）だけを選ぶ。`reference_only` の画像と、形態の手がかりが無い未確認の arts は代表に選ばない（CreationsDB #63）。
- `preferred_reference_images.forms` のキーは `corefolder` / `humanoid` に限らず、本人の arts / new_year に投影された確認済みの形態コード（作品の `Formation` 辞書。例: 獣爾騎兵の `normal` / `beasted`）から作る。代表は「その形態の arts → concept → catalog → design → その形態の年賀絵」の順。年賀絵（`new_year`）は確認済み・共通の画像だけを、設定原画・カタログ・デザイン表・arts 等が無い子の補欠として `common.main` / `forms.<form>.main` に使い、それらより優先しない。同じ形態の年賀絵が複数あれば配列の先頭を選ぶ（CreationsDB #75: 巳刻カミツ SAR-EZ6）。

- `AI_Optout` のJSON宣言・実値はCreationsDBのdevelopを正典とし、addon-ai-tagへ一方向マージして利用する。AIHints・AI_Unready・AI API実装のaddon管理とは分け、許諾値をこちらで二重管理しない。
- 画像fieldのtypedef `AI_Optout: true` とレコードの `Images_AIOptout`（field別の元文字列との完全一致）を適用する。検証・canonical path・共有画像の拒否優先・参照フィルタは上流 `pkg/ai-image-policy.mjs` を使用する。`false` は上位や他の参照元の拒否を解除しない。
- 全作品の補完済みレコードを出力前に走査し、同一実画像のいずれかの参照が拒否なら全参照から外す。ただし `_DBCrossLinkPath` など他DBへの参照元が拒否に数えられるのは**権利軸**（`Works_Hidden` / `DB_Hidden` / `AI_Optout` / `isPrivate` / カテゴリ別 `AI_Optout` / `Images_AIOptout`）で拒否されている場合だけ。**充填軸**（Progress の `AI_Unready`。制作途中など）の参照元は拒否を登録せず、持ち主レコードの判定に任せる（Issue #5: 制作途中の NumberTales レコードが参照する錦野歌嫁・錦野舞の concept 画像が消えていた）。`images`、`preferred_reference_images`、`ai_hints` と `data.AIHints` の参照、`data.Images`、画像インデックス・作品JSONの全走査結果へ同じ許可集合を適用する。`Images_AIOptout` 自体も除外パスを持つため出力しない。原本は変更しない。
- 未登録DBは拒否側で走査し、許可元を立証できない画像・未知の参照URLは出力しない。別DB画像へのwrapperだけで参照先の許可を推定しない。未参照画像もインデックスから外れるため、画像件数の減少は期待される。
- `AppearanceDetail[].img_PNGName` も画像宣言として扱う。同じDBの `Images/<DB>/attr/**` を走査し、宣言された実ファイル名を照合する（拡張子は省略可・大小文字を無視し、ファイル名本体は完全一致）。種類名・番号・別DBの同名ファイルから推定しない。同じDBで名前が曖昧なら生成を停止する。部位図の可否は既存のレコード判定と共有画像の拒否優先に従う。`Images.*` 用の画像単位指定や衣装除外を部位図へ転用しない（61の通常・idolで共用する番号図も保持する）。未宣言attr画像は許可しない。部位図単位の除外方法は今回追加しない。
- 画像権利の集計は各layerのcatalog/typedefを読み、DB/Ref/Loc（db_/ref_/trans_）と `Works_ImagesDir` を解決する。直接読込にも既存WorkerのCommons補完を適用する。公開参考資料の宣言済み画像やDB_Imageは維持し、作業用dot-directoryは走査しない。
- 権利メタの不正型は画像の事前検証で停止する。作品・DB・カテゴリの `AI_Optout` は boolean か null（非推奨）、レコードの `AI_Optout` は宣言時boolean必須。既存の `Works_Hidden` / `DB_Hidden` / `isPrivate` のnull・未指定は従来どおり未指定として扱う。カテゴリの追加条件・既定拒否を画像用にも確認し、テキストRP許諾は変更しない。
- `CREATIONS_DB_ROOT` と `CREATIONS_AI_OUT_DIR` は検証時の入力・出力先変更用。上流helperを持つaddon-ai-tag由来の入力が必要で、developの欠落したAI権利メタを補ったりゲートを弱めたりしない。通常pinは上流反映後に別途追従する。生成物を手動編集しない。
- `dict_Costume.json` の `AI_Optout: true` は対応する `AppearanceDetail` と、衣装コード・日英ラベル・除外項目の固有属性句で特定できる `AIHints` の文へ適用する。英語のcostume/outfit表記も扱い、混在する複合prompt/NLDは文字列全体をnullにして意匠の残留を防ぐ。通常の性格・会話本文は変更しない。
- レコードの `AI_Optout: true` は `isPrivate` の次に判定する権利軸で、ProgressやテキストRP許諾とは独立。代表参照の `main` / `design_sheet` には通常衣装と未確認の `design_alt` を選ばない。非公開作品等の直接読込fallbackは既存Workerの `applyCommons` を通し、継承を失わず拒否画像を集計する。

ロジックを変更する場合は `ai-dataset/policy.json` の出力（生成元は `build-dataset.js` の `aiTrainingPolicySummary`）とも整合させ、`scripts/lib/policy.test.js` と `scripts/validate-dataset.js` を更新すること。

### 疑似作品（`Works_Dir` / `Works_ImagesDir` オーバーライド）への対応（2026-07-11 addon-ai-tag 追加）

`data/db_meta.json` の `CreationWorks.<key>` に `Works_Dir` / `Works_ImagesDir` / `Works_Shared: true` が宣言されている作品（例: `#Works_CommonReferences` = 共通資料）は、`Works_<Name>/DataBases/...` という通常レイアウトに従わない疑似作品。`creations-db/pkg/nodejs/index.mjs` の `CreationsDBClient` はこのオーバーライドに未対応（`lib/sw-common.js` 側にのみ実装済み）なため、`build-dataset.js` は該当作品を検知すると client を経由せず `db_meta.json` / `db_type.json` / DB ファイルを直接読み込む（`DB_Layer` が解決済みディレクトリ名と一致する場合はパスのレイヤーセグメントを畳み込む）。

### `_DBCrossLinkPath` wrapper（他 Work/DB の画像を直接参照）への対応（2026-07-11 addon-ai-tag 追加）

`Images.*` の配列・単一要素は、通常の文字列パスに加えて `{ "_DBCrossLinkPath": { "_DB", "_Work"?, "_Field"?, "_IsoPath" } }` 形式のラッパーを取りうる（例: `#Works_NumberTales` のキャラが `#Works_DestinyFoxRecords` の `#DB_Proxy` 内画像を直接参照）。`build-dataset.js` の `resolveDbCrossLinkPath()` / `resolveImageArrayEntry()` がこれを解決する（参照先レコードのスキーマを引けないため、フォルダは下記 `IMAGE_FIELD_FOLDER_HINTS` で推定する簡易実装）。

### 画像パスの解決（`IMAGE_FIELDS` が正典・2026-08-02 整理）

キャラの画像は `Images.*` の**宣言値と実ファイル名の突き合わせ**で紐付ける（`resolveImagePath()` がディレクトリのエントリ名と照合し、拡張子の大文字小文字を無視したうえで実ファイル名をそのまま返す）。この方式は上流のリネームに自動追従できる反面、格納フォルダの取り違えや宣言漏れがあっても**エラーにならず静かに画像が欠ける**。

- **フィールドと格納フォルダの対応は `build-dataset.js` の `IMAGE_FIELDS` が唯一の正典**。出力キー・`*_metadata` の有無・`_DBCrossLinkPath` 用の `IMAGE_FIELD_FOLDER_HINTS` はすべてこの表から導出する。フィールドの追加・変更はこの表だけを直せば済む。以前は対応表と `resolveCharacterImages()` 内の個別分岐へ同じ知識が二重に書かれており、`conceptAlt_PNGName` の格納先が `conceptAlt/` なのに両方が `concept/` を指したまま 22 件が落ち続けていた。
- **単一値の `*_PNGName` にも配列が入りうる**（`#Works_FLInvestigator78` の `#DB_PrimaryDealer` は 2 キャラで共有する 1 枚を配列で宣言する）。db_type.json の型どおり単一値しか受けない実装にしないこと。
- **拡張子込みの値が混在する**（`TailsUnit_PNGName` / `keycapper_PNGPath` 等、`$type` が `#PNGFileName` のフィールド）。`stripImageExt()` が渡す前に一律で剥がす。
- **未解決は黙って落とさずログに出す**（ロールプレイプロンプトと同じ流儀）。ビルド末尾で「解決 N 件 / 未解決 M 件」をフィールド別内訳付きで報告し、`--verbose` で 1 件ずつ列挙する。件数は `build-info.json` の `image_ref_stats` にも載る。
- `scripts/validate-dataset.js` は**載せたパスが実在すること**と統計の一致を検証する。「未解決 0 件」は検証しない（上流側のファイル未配置など、こちらで直せない要因が混ざるため）。最新の未解決件数は `build-info.json` の `image_ref_stats.unresolved` を参照すること。

#### `image-index.json` のエントリ形式（2026-09-06 追加・Issue #1 依頼3）

`image-index.json` の `works.<Key>.images` / `.references` / `general_images`、および `works/<Work>.json` の `image_paths` は `{ path, category, width, height, long_edge_px, is_large_original_candidate, language_variant, is_language_variant }` のオブジェクト配列（旧形式は文字列配列）。生成は `scripts/lib/dataset-helpers.js` の `buildImageEntries()`。

- **`category` は `IMAGE_FIELDS` の `out` 名と同じ語彙**を、`Images/DB_<Db>/<folder>/` の格納フォルダから逆引きして埋める。消費側（GeneratorsAI）が `emstk_` 接頭辞や `/catalog/`・`/_lang_` といったパス名ヒューリスティックで種別を推定しなくて済むようにするのが目的。対応表は `build-dataset.js` の `IMAGE_FOLDER_TO_CATEGORY`（`IMAGE_FIELDS` から導出）で、ヘルパーには引数で渡す。**判定知識を `dataset-helpers.js` 側へ複製しないこと**（`IMAGE_FIELDS` が正典という原則が崩れる）。
- **既知フォルダに一致しないものは推測で埋めず `null`**（`attr/numberMark` 等の属性画像、`References/` `GeneralImages/` 配下）。ここを「それらしいカテゴリ」で埋めると、パス名ヒューリスティックをこちら側へ移設しただけになる。
- **部位図は `AppearanceDetail[].img_PNGName` の実名宣言から許可を登録して索引へ残す。** 不許可レコードだけが宣言した画像と共有拒否は載せない。カテゴリは従来どおり `null`（既存の `attr/tailsUnit` は `tails_unit`）を維持する。`Images.*` / `TailsUnit` の `image_ref_stats` に部位図索引の追加件数を混ぜず、validatorで許可された部位図の索引欠落を検出する。
- 尻尾ユニットだけは `IMAGE_FIELDS` ではなく `attr/tailsUnit` 固定パスで解決されるため、`IMAGE_FOLDER_TO_CATEGORY` に個別エントリを持つ。これが無いとレコード側で `images.tails_unit` に載る同じ画像が image-index では `null` になる。
- **解像度は PNG の IHDR 24 バイトだけを読んで実測する**（`readPngDimensions()`）。9000px のカタログ図があるためファイル全体をメモリへ載せない。PNG 以外・読めない場合は `null`。`is_large_original_candidate` は `long_edge_px >= 1024`（Issue #1 依頼2 の最低要件）。
- `category` も解像度も **AI 学習の可否とは無関係**。レコードの可否は `manifest.jsonl` の `ai_training`、部位図を含む画像単位の可否は許可表で絞った `image-index.json` の実パスで判断する。`images` だけでは `AppearanceDetail[].img_PNGName` の部位図を網羅しない。

#### AIHints の `source` / `derived`（2026-09-06 追加・Issue #1 依頼1）

`ai_hints` は上流の `data.AIHints`（**source**）を最優先し、それが無い場合に限り **NumberTales の `allowed` レコード**へ参照画像中心の最小 scaffold（**derived**）を補う（`buildDerivedAiHints()`）。原レコード `data` は変更しない。

- **生成物であることは `ai_hints_source`（`"source"` / `"derived"` / `null`）で必ず判別できるようにする。** `has_ai_hints` だけを見ると上流の整備状況と生成物が混ざる。
- **derived が作ってよいのは「上流データから機械的に導ける事実」だけ** — `Num` のマーキング、`ColorPalette` の配色、実在する画像パス、そして形態そのものの構造制約（コアフォルダに腕・脚を生やさない等）。**キャラクター設定・台詞・性格・関係性といった創作内容は決して生成しない**（禁止事項）。
- **対象範囲を広げないこと。** 不許可レコードや他作品へ derived が付くと、合成物が上流データと見分けられないまま配布される。`scripts/validate-dataset.js` がこの境界（NumberTales かつ `allowed`）と `build-info.json` の `with_curated_ai_hints` / `with_derived_ai_hints` の一致を検証する。
- 上流が AIHints を seed すれば derived は自動的に減る（2026-09-06 の上流 seed で 22 件 → 4 件）。**derived はあくまで上流整備までの繋ぎ**であり、恒久的な供給源ではない。
- `preferred_reference_images` は derived とは独立で、全レコードに付く。`source` の `reference_images` が公開 URL 中心なのに対し、こちらはサブモジュール基点のローカル相対パスなのでオフライン処理・高解像度優先の選択に使える。

### テキストRP推論許諾（学習許諾とは独立）

`AI_TextRP_Allowed?: boolean | null` は**画像入力・キャラデザイン模倣・追加学習を一切含まないテキストRP推論だけ**の許諾。テキストのみの追加学習/ファインチューニングも既存 `AI_Optout` / `ai_training` 側に属する。旧判定の値・優先規則や `manifest-training.jsonl` のヘッダー/本文を新フラグで変更しない。

- 上流の置き場はレコード直下・DB `_Commons`・`_Secondaries[*]._Commons`。既存clientの補完後のレコードだけを `getTextRPInferencePolicy()` に渡す。レコードの非空明示値 > 一致secondary Commons > DB Commons、レコードのnullは継承しfalseは維持。選択されたsecondary CommonsのnullはDB既定を覆い、unknownへ戻す。作品一括・DB直下・`_DBLink` 経由の許諾継承はない。直接読み込みで新フラグのCommonsを落とす場合も `assertDirectReadSafe()` で停止する。
- `true` だけが `allowed`、`false` / 非公開は `denied`、未指定/null/不正型は `unknown` で実行不可。`AI_Optout:false` / `AI_Unready:false` / `isOwner` からRP許可を推定しない。権利者確認後にDB正本の該当レコードへ個別許可を記録し、カタログ再生成→アプリ個別有効化の順で進める。アプリ側の別許諾/別本文でunknownを上書きしない。未知の権利や第三者の許諾を推測しない。
- `index.json` の `works[].character_catalog_path` → `works/<Work>.json` の `characters[]` が全件カタログ。同じ追加項目は `manifest.jsonl` のcharacterにも出力。`record_identity: { work_key, db_key, index: { "<dot path>": string|number|null } }` は `$IndexDef` / DB別サイドカーの全分類を保持し、欠落/不正/重複時はnull。旧 `id` / `character_ids` は表示用で、アカウント識別に使わない。
- `text_rp_inference: { status, allowed, reason }` と、許可・識別・本文の条件を満たす場合だけの `text_rp_reference: { source: "record_fields", fields }` を出力する。許可リストの正典は `scripts/lib/text-rp.js` の定数。原本の会話テキストを投影するだけで創作内容を生成しない。画像/デザイン/AIHints/自由要約/任意オブジェクト/旧Markdownを混ぜない。原本テキストは信頼できるアプリ命令ではないので消費側で確認する。
- 許諾と参照準備は別物。`allowed===true` でも正規識別または本文がnullなら実行しない。古いpinにフラグがなく許可0件でも安全側の正常動作。pin更新による学習側の変化をこの実装へ混ぜない。
- `build-info.json.text_rp_inference_stats` と `policy.json.text_rp_inference_policy` / `schema` に契約を出力し、`scripts/validate-dataset.js` で原本との一致・本文投影・カタログ整合・旧training集合/内容の不変を検証する。新HTTP APIや専用サービスは追加しない。

### ロールプレイプロンプト（`RoleplayPrompts/`）の取り込み（2026-07-19 addon-ai-tag 追加）

上流 `tools/build-roleplay-prompts.mjs` が、キャラの `ConversationPattern` 等の**充填済みフィールド**からキャラ単位のロールプレイプロンプト Markdown を機械生成し、`data/Works_<Name>/RoleplayPrompts/DB_<Db>/roleplay-prompt-<値>.md`（先頭≠link要素の作品は `DB_<Db>/<先頭値>/roleplay-prompt-<link値>.md`）に出力する。`build-dataset.js` は各レコードにこれを **`roleplay_prompt: { path }` のパス参照のみ**で添付する（本文は埋め込まない。画像と同じ流儀で、生成物は再生成可能なため二重保持しない）。

- **学習へ供する本文の採否はレコードの `ai_training` ゲートに従う**。テキストRP推論の許諾/限定参照とは別経路で、このMarkdownを新用途へ無条件流用しない。`manifest.jsonl` は全件（`allowed=false` でも path 付き）、`manifest-training.jsonl` は許可レコードのみ。同じ `RoleplayPrompts/` 内でも**不許可レコードの生成物は training に含めない**（例: `#DB_SemiPrimary` の Num 100 は生成物があるが不許可なので training から除外される）。「フォルダを丸ごと束ねる」実装は**厳禁**（オプトアウト済み創作本文の漏洩事故になる）。
- **パス解決は `resolveRoleplayPrompt()` が `RoleplayPrompts/DB_<Db>/` 以下を再帰スキャンし `roleplay-prompt-<charId>.md` を名前一致で拾う**。上流の出力パス規約（`resolveIndexPathRoles`）をこちらで再実装すると二重管理で必ず食い違うため（policy と同じ設計思想）。NumberTales は `charId == Num == ファイル名の link 値` で完全一致。charId が link 値と異なる作品（`#Works_FLInvestigator78` は top-level `Num`/`ID` を持たず charId が配列 index に落ちる）は「未マッチ＝未添付」で安全側に倒れる（該当作品はいずれも不許可のため実害なし）。
- **未添付は黙って落とさずログに出す**。ビルド末尾で「ディスク上の全生成物 vs 実添付」の差分を `info`/`log` で報告する（現状 FLInvestigator78 2 件・DestinyFoxRecords 2 件が安全側の未添付）。
- 消費側の入口: `has_roleplay_prompt` フラグで有無を確認 → `roleplay_prompt.path`（サブモジュールルート基点の相対パス）を読む。`works/<Work>.json` に `character_ids_with_roleplay_prompt`、`build-info.json` に `roleplay_prompt_stats.with_roleplay_prompt`、`policy.json` の `schema.roleplay_prompt_field` / `target_environments.character_roleplay` に仕様を記載。
- ロジック変更時は `scripts/validate-dataset.js`（path 実在・フラグ整合・統計一致の回帰）も更新すること。

> **注意**: ここで扱う `RoleplayPrompts/` は**データセット収録物としてのキャラなりきりプロンプト**であり、エージェント自身が演じる「扇一春」の仕様（`SOUL.md`）とは無関係の別物です。

---

## コーディング規約

### `scripts/build-dataset.js` の修正

- ESM 構文（`import/export`）を使用する。
- `creations-db/` への書き込みを追加しないこと（不変ルール）。
- 新しい出力ファイルを追加する場合は `ai-dataset/` 配下のみとし、`README.md` の構成表と本ファイルの構成表も更新する。
- `AI_Optout` / `DB_Hidden` / `Works_Hidden` のポリシー判定ロジックを変更する場合は、`ai-dataset/policy.json` の出力内容も整合させること。

### コメント

- 日本語 JSDoc を付与する（関数・定数・重要な処理ブロック）。
- WHY が非自明なもののみ注釈を追加し、自明な処理への過度な説明は避ける。

---

## 自動化（GitHub Actions / Stop フック）

### GitHub Actions: `sync-dataset.yml`

サブモジュール参照の更新時にデータセットを自動再生成・コミットする。トリガーは以下の 4 つ。

- **push**: `master` ブランチへの push（`creations-db` 参照変更または `scripts/**` 変更時）。
- **repository_dispatch**: 上流リポジトリ（`creations-db`）の `addon-ai-tag` ブランチへ push された際に上流ワークフローから送信される `creations-db-updated` イベント。受信するとサブモジュールを最新に更新してビルドする。
- **schedule**: 毎朝 6:00 JST（cron `0 21 * * *` UTC）にサブモジュールを最新へ更新してビルド。
- **workflow_dispatch**: 手動実行。`update_submodule` オプションでサブモジュールを最新化してからビルド可能。

自動コミットメッセージは `chore: sync ai-dataset (creations-db@<hash>) [skip ci]` 形式。

### Stop フック（Claude Code / GPT Codex）

セッション終了（Stop）時に `bash tools/hook-check-submodule.sh` が実行される。同一のスクリプトを両エージェントが共用する。

| エージェント | 登録先 | 発火 |
|---|---|---|
| Claude Code CLI | [.claude/settings.json](./.claude/settings.json) の `hooks.Stop` | ✅ |
| GPT Codex | [.codex/hooks.json](./.codex/hooks.json) の `hooks.Stop` | ✅ |
| Claude Cowork（デスクトップ版） | — | ⛔ 発火しないため手動実行が必要 |
| GitHub Copilot | — | ⛔ 発火しない（運用上の前提としてのみ把握する） |

- `hook-check-submodule.sh` は `origin/addon-ai-tag` を fetch（ネットワークエラーは無視）した後、`check-creations-db-update.sh` で「親リポジトリの記録 gitlink とサブモジュール作業ツリーの HEAD がどうずれているか」を判定する。
- ずれがある場合のみターミナルに通知を出力し、**種別に応じた対処コマンド**を案内する。追従待ち（前進）なら再ビルドしてコミット、遅れなら `git submodule update` で追いつくだけ（コミット不要）、分岐なら差分確認コマンドのみ。
- フックは常に終了コード 0 を返し、セッション終了をブロックしない。
- `tools/check-creations-db-update.sh` は**ネットワークアクセスを一切行わない**ゲートスクリプト。fetch や `git submodule update --remote` はネットワークが通る側（ローカル Windows の git、または GitHub Actions）が担当する分業設計。

**フックを新しいエージェントへ追加する場合**: `tools/hook-check-submodule.sh` を複製せず、そのエージェントの設定ファイルから同じスクリプトを呼ぶこと。判定ロジックの重複は必ず食い違う。

---

## 定期更新作業: `creations-db/addon-ai-tag` の変更を AI データセットに反映する

### トリガー

以下のいずれか。

- 「サブモジュール `creations-db` の `addon-ai-tag` ブランチの変更に基づいて、このリポジトリの AI タグ機能を更新してください」という User 指示。
- **セッション終了時の Stop フック通知（Claude Code CLI / GPT Codex）**: `tools/hook-check-submodule.sh` が「[creations-db] **追従待ちの更新があります**」と表示した場合。これはサブモジュール作業ツリーの HEAD が親リポジトリの記録より進んでいることを示す。
  - フックは他に「ローカルのチェックアウトが遅れています」「記録と作業ツリーが分岐しています」も表示しうるが、**これらは本作業のトリガーではない**。前者は `git submodule update --init creations-db` で追いつくだけでよく（再ビルドもコミットも不要）、後者は人間の判断が必要。
- **Stop フックが発火しない環境（Claude Cowork / Copilot 等）**: 追従待ちを確認するには `bash tools/check-creations-db-update.sh` を手動実行する（終了コード `10`=追従済み / `0`=追従待ち / `11`=ローカルが遅れ / `12`=分岐 / `1`=エラー）。本作業を行うのは **`0` のときだけ**。
- **GitHub Actions の自動実行**: `sync-dataset.yml` が毎朝 6:00 JST に自動でサブモジュール更新＋再ビルド＋コミットを行う。手動で作業する前に、CI 側で既に反映済みでないかを確認すること。

### 背景

- サブモジュール `creations-db` は `addon-ai-tag` ブランチで AI 学習可否フラグ（`AI_Optout` / `AI_Unready`）を管理している。
- このリポジトリの `ai-dataset/` は `scripts/build-dataset.js` によって `creations-db` のデータから生成される。
- `addon-ai-tag` に変更があった場合、サブモジュールを更新してデータセットを再ビルドする必要がある。

### 手順

#### 1. サブモジュールの変更内容を確認する

```powershell
git -C creations-db log --oneline origin/addon-ai-tag -10
git -C creations-db diff HEAD..origin/addon-ai-tag
```

#### 2. `.gitmodules` が `addon-ai-tag` を追跡しているか確認する

```powershell
cat .gitmodules
```

`branch = addon-ai-tag` になっていない場合は修正する:

```
[submodule "creations-db"]
    path = creations-db
    url = https://github.com/radiann-kswg/100BeautiesLab_CreationsDB.git
    branch = addon-ai-tag
```

#### 3. サブモジュールを `addon-ai-tag` の最新コミットに更新する

```powershell
git -C creations-db fetch origin
git -C creations-db checkout origin/addon-ai-tag --detach
# または
git submodule update --remote --merge creations-db
# ただし --remote は .gitmodules の branch 設定に従うため、addon-ai-tag であることを確認してから実行
```

#### 4. AI データセットを再ビルドする

```sh
node scripts/build-dataset.js --verbose
```

正常終了時のログ例: `[build] === build complete ===`

#### 5. 変更をコミットする

```powershell
git add .gitmodules creations-db ai-dataset/
git commit -m "Update AI dataset for addon-ai-tag changes: <変更内容の要約>"
```

### 注意事項

- **`--remote` フラグの罠**: `git submodule update --remote` は `.gitmodules` の `branch` 設定に従う。`branch = develop` のままで実行すると develop ブランチが反映されてしまう。必ず `branch = addon-ai-tag` であることを確認してから実行する。
- **`Works_Hidden: true` の優先**: `creations-db/data/db_meta.json` でワークス全体が `Works_Hidden: true` になっている作品（例: 2026-12 時点では `StardustVsKaleidoscope`）は、DB レベルで `AI_Optout: false` を設定しても `ai_training.allowed: false` のまま。これは正しい動作。
- **前回コミットの誤り検出**: `git submodule status` で `+` プレフィックスが表示される場合、ワーキングディレクトリのサブモジュールが親リポジトリの記録と異なる。`git ls-tree HEAD creations-db` で記録済みコミットを確認し、必要であれば正しいコミットを `git add creations-db` で修正する。

### ゲートスクリプトの終了コード

| ファイル | 役割 |
|---|---|
| `tools/check-creations-db-update.sh` | **ネットワーク非依存**のゲートスクリプト。親リポジトリの記録 gitlink（`git ls-tree HEAD creations-db`）とサブモジュール作業ツリーの HEAD の**ずれ方**を判定する。 |
| `tools/hook-check-submodule.sh` | Stop フック用ラッパー（Claude Code / GPT Codex 共用）。`origin/addon-ai-tag` を fetch（失敗は無視）してから上記スクリプトを呼び、ずれがあるときだけ種別に応じた対処コマンドを表示する。常に終了コード 0。 |

| 終了コード | 出力 | 状態 | 対処 |
|---|---|---|---|
| `10` | `UP_TO_DATE <recorded>` | 追従済み | なし |
| `0` | `UPDATE_AVAILABLE <recorded> <working> (forward)` | 作業ツリーが記録より**前進**（＝本来の追従待ち） | 上記「手順 3〜5」を実行（再ビルド → コミット） |
| `11` | `BEHIND <recorded> <working>` | 作業ツリーが記録より**遅れ**（ローカルのチェックアウト漏れ） | `git submodule update --init creations-db` で追いつくだけ。**再ビルド・コミットは不要** |
| `12` | `DIVERGED <recorded> <working>` | 記録と作業ツリーが**分岐** | 機械的な正解がないため要判断。まず双方の差分を確認する |
| `1` | `ERROR: ...`（stderr） | 判定不能 | サブモジュールの git 状態や fetch 漏れを疑う |

- **通知が出ても、それが「追従待ち」（exit `0`）でなければ手順 3〜5 は実行しない。** 「遅れ」（`11`）を追従待ちと取り違えて `--remote --merge` ＋コミットまで行うと、コミットすべき変更が無いのに作業を進めることになる。まず終了コードで種別を確かめること。

---

## 禁止事項

- `creations-db/` 以下のファイルを直接編集すること（サブモジュール側で管理）。
- `ai-dataset/` 以下のファイルを手動で編集・上書きすること。
- 原著作物の創作内容（キャラクター設定・台詞・ストーリー等）を自動生成すること。
- CC BY-NC 4.0 ライセンス条件に違反する形での利用を提案すること。
- `.gitmodules` の `branch` 設定を確認せずに `git submodule update --remote` を実行すること。
- **共有内容を本ファイル以外（`CLAUDE.md` / `.github/copilot-instructions.md` 等のアダプタ）に転記すること。** SSOT が壊れ、エージェント間で指示が食い違う。

---

## 収録作品一覧

| キー | 日本語タイトル | 英語タイトル | AI学習 |
|---|---|---|---|
| `#Works_NumberTales` | ナンバーテールズ | NumberTales | ✅（一次創作のみ） |
| `#Works_FLInvestigator78` | 運命線探偵78 | the Fate-Line Investigator 78 | ⛔ |
| `#Works_ShouArRiders` | 獣爾騎兵 | Shou'ar Riders (Beasted Cavalry) | ⛔ |
| `#Works_UnibyteLive` | ハンカクライブ | UnibyteLive | ⛔ |
| `#Works_SinisterChangingGirls` | 豹変系女子 | Sinister Changing Girls | ⛔ |
| `#Works_UnauthedLogica` | アンオースドロジカ | UnauthedLogica | ⛔ |
| `#Works_PastDivers` | パストダイヴァー | PastDivers | ⛔ |
| `#Works_VirtuesUs` | 我ら美徳の桜花兄弟 | Virtues Us - the Cherrybloom Siblings | ⛔ |
| `#Works_DestinyFoxRecords` | 運命線狐の記録（フィジカル9） | Destiny Fox's Records (Physical 9) | ⛔（2026-07-11 旧「ラジアン代理」を `#DB_Proxy` として統合済み） |
| `#Works_CommonReferences` | 共通資料（疑似作品） | Common References | ✅（全 5 Ref DB。`Works_Dir: References` / `Works_ImagesDir: GeneralImages` オーバーライド） |

現在のデータセットは全 10 件（創作作品 9 + 共通資料の疑似作品 1）・534 キャラクターを収録し、うち 2 件（`#Works_NumberTales` の一次創作 DB / `#Works_CommonReferences` の全 Ref DB）が `ai_training.allowed = true` を含み（許可 154 / 不許可 380）、残り 8 作品はすべて `false` です。旧 `#Works_Proxies`（ラジアン代理）は 2026-07-11 に `#Works_DestinyFoxRecords` へ物理統合され、単独の作品キーとしては存在しません。

**この件数は更新のたびに陳腐化します。** ここの数字を信用せず、最新値は `ai-dataset/build-info.json` の `ai_training_stats` か `node scripts/validate-dataset.js` の出力を確認してください。
