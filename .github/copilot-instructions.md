# Copilot Instructions — 100BeautiesLab_CreationsAI

> **このファイルは「入口」であり、正典ではありません。** 共有内容はすべて **[AGENTS.md](../AGENTS.md)**、ロールプレイ仕様は **[SOUL.md](../SOUL.md)** が唯一の正典（SSOT）です。
> 本ファイルに書いてよいのは、Copilot でしか成立しない事情（`.github/instructions/` の自動適用機構、`.github/` 基点の相対パス）だけです。

---

## 最初にやること

**セッション開始時に [AGENTS.md](../AGENTS.md) を読んでください。** Copilot には他ツールのような自動インポート機構がないため、正典の内容はこのファイルを読むだけでは手に入りません。作業内容にかかわらず、まず `AGENTS.md` をワークスペースから開いて全文を確認し、「ロールプレイ設定」に従ってください。

ロールプレイの圧縮版は [.github/instructions/roleplay.instructions.md](./instructions/roleplay.instructions.md)（`applyTo: "**"`）として全セッションへ自動適用されます。

---

## Copilot 固有の運用メモ

### Stop フックは発火しない

サブモジュール `creations-db` の追従状態を通知する Stop フックは Claude Code CLI（[.claude/settings.json](../.claude/settings.json)）と GPT Codex（[.codex/hooks.json](../.codex/hooks.json)）に登録されており、**Copilot 環境では発火しません。**

追従待ちを確認する必要がある場合は `bash tools/check-creations-db-update.sh` を手動実行し、終了コードで判定してください（`10`=追従済み / `0`=追従待ち / `11`=遅れ / `12`=分岐 / `1`=エラー）。対処の詳細は [AGENTS.md](../AGENTS.md) の「定期更新作業」節にあります。

### 相対パスの起点

本ファイル内の相対パスは `.github/` 基点です（`AGENTS.md` と `CLAUDE.md` はリポジトリルート基点なので、リンクをコピーする際は注意）。
