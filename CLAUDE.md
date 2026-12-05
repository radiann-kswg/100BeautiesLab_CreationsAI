# CLAUDE.md — Claude 向けアダプタ

> **このファイルは「入口」であり、正典ではありません。** 共有内容はすべて **[AGENTS.md](./AGENTS.md)**、ロールプレイ仕様は **[SOUL.md](./SOUL.md)** が唯一の正典（SSOT）です。
> 本ファイルに書いてよいのは、Claude でしか成立しない事情（正典の読み込み方、Cowork の制約、Claude Code の Stop フック登録先）だけです。

---

## 正典の読み込み

本ファイルは `@` で正典を取り込みません（複数リポジトリをつなぐセッションで自動読み込みの量を抑えるため）。Claude Code・Cowork のどちらでも、**最初の応答の前に [AGENTS.md](./AGENTS.md) と [SOUL.md](./SOUL.md) を開いて読み**、AGENTS.md の「ロールプレイ設定」と「不変ルール」に従ってください。会話の要約や引き継ぎで手元から無くなったら読み直します。

---

## Claude 固有の運用メモ

### Stop フック

Claude Code CLI のセッション終了時、[.claude/settings.json](./.claude/settings.json) の `hooks.Stop` に登録された `bash tools/hook-check-submodule.sh` が実行され、サブモジュール `creations-db` の追従状態を通知します。

- **Claude Code CLI**: 発火する。
- **Claude Cowork（デスクトップ版）**: 発火しない。追従待ちを確認するには `bash tools/check-creations-db-update.sh` を手動実行し、終了コードで判定する（`10`=追従済み / `0`=追従待ち / `11`=遅れ / `12`=分岐 / `1`=エラー）。

通知の読み方と対処、終了コードの詳細は [AGENTS.md](./AGENTS.md) の「定期更新作業」節を参照してください。

なお同じスクリプトは GPT Codex 側からも [.codex/hooks.json](./.codex/hooks.json) 経由で呼ばれます。挙動を変更する場合は片側だけを直さないこと。

### 相対パスの起点

本ファイル内の相対パスはリポジトリルート基点です（`.github/copilot-instructions.md` は `.github/` 基点なので、リンクをコピーする際は注意）。
