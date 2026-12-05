#!/usr/bin/env node
/**
 * build-dataset.js (ESM)
 * ======================
 * 100BeautiesLab_CreationsDB サブモジュールのデータを読み取り専用で参照し、
 * AI 学習向けのインデックス・マニフェストファイルを ai-dataset/ に生成します。
 *
 * 重要: このスクリプトは creations-db/ 以下のファイルを一切変更しません。
 *       生成先は ai-dataset/ のみです。
 *
 * データ読み取りには creations-db/pkg/nodejs/index.mjs の CreationsDBClient を使用します。
 *
 * 出力ファイル:
 *   ai-dataset/index.json          - 全作品・全キャラクターのマスターインデックス
 *   ai-dataset/image-index.json    - 全画像パス一覧（作品・キャラクター別）
 *   ai-dataset/manifest.jsonl      - LLM 取り込み向け JSONL（1行1レコード）
 *   ai-dataset/works/<WorkKey>.json - 作品別フラットデータ
 *   ai-dataset/build-info.json     - ビルドメタ情報
 *
 * 利用条件: NOTICE.md 参照
 */

import fs             from 'node:fs';
import path           from 'node:path';
import { execSync }   from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { CreationsDBClient } from '../creations-db/pkg/nodejs/index.mjs';
import { applyCommons } from '../creations-db/pkg/cloudflare/worker.js';
import {
  AI_TRAINING_DISALLOWED_REASON,
  AI_TRAINING_ALLOWED_REASON,
  buildProgressUnreadySet,
  buildSecondaryOptoutMap,
  buildContentPolicySummary,
  discourage,
  getAITrainingPolicy,
  getCharacterAIPolicy,
  getTextRPInferencePolicy,
  getImageRecordPolicy,
} from './lib/policy.js';
import {
  buildDerivedAiHints,
  buildImageEntries,
  buildPreferredReferenceImages,
} from './lib/dataset-helpers.js';
import {
  buildRecordIdentity, recordIdentityKey, buildTextRPReference,
  TEXT_RP_FIELDS, TEXT_RP_CONVERSATION_FIELDS,
} from './lib/text-rp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

// ---------------------------------------------------------------------------
// 定数
// ---------------------------------------------------------------------------

const REPO_ROOT    = path.resolve(__dirname, '..');
const SUBMODULE    = path.resolve(process.env.CREATIONS_DB_ROOT || path.join(REPO_ROOT, 'creations-db'));
const DATA_DIR     = path.join(SUBMODULE, 'data');
const OUT_DIR      = path.resolve(process.env.CREATIONS_AI_OUT_DIR || path.join(REPO_ROOT, 'ai-dataset'));
const WORKS_OUT    = path.join(OUT_DIR, 'works');
const imagePolicy = await import(pathToFileURL(path.join(SUBMODULE, 'pkg/ai-image-policy.mjs')).href);
const { createImagePermissionIndex, filterAIImageReferences, filterCostumeOptouts } = imagePolicy;

const VERBOSE = process.argv.includes('--verbose');

const SOURCE_REPO_URL = 'https://github.com/radiann-kswg/100BeautiesLab_CreationsDB';
const LICENCE_URL     = 'http://creativecommons.org/licenses/by-nc/4.0/';

// 画像として扱う拡張子
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);

// ロールプレイプロンプト（2026-07-18 addon-ai-tag: 上流 tools/build-roleplay-prompts.mjs の生成物）の
// 格納フォルダ名。作品直下（DataBases と兄弟）に置かれ、DB_<Db>/roleplay-prompt-<値>.md の形で出力される。
const ROLEPLAY_PROMPTS_DIR = 'RoleplayPrompts';

// AI 学習利用ポリシーの判定は scripts/lib/policy.js に切り出してある（テストから import するため）。

// ---------------------------------------------------------------------------
// ユーティリティ
// ---------------------------------------------------------------------------

function log(...args) { if (VERBOSE) console.log('[build]', ...args); }
function info(...args) { console.log('[build]', ...args); }

/** JSON を安全に読む（パース失敗時は null） */
function readJSON(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    if (VERBOSE) console.warn(`[build] WARN: failed to parse ${filePath}: ${e.message}`);
    return null;
  }
}

/**
 * ディレクトリエントリを名前のバイト順（UTF-8）に整列して返す。
 *
 * fs.readdirSync の戻り順はファイルシステム依存（Linux/ext4 は概ねバイト順、
 * Windows/NTFS は大文字化した照合順）のため、明示的に整列しないと同一ソースでも
 * プラットフォーム間で出力順が変わり、CI とローカルで往復し続ける差分になる。
 * git のパス順と同じバイト順に固定することで、既存の CI 生成物とも一致する。
 */
function readdirSorted(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => Buffer.compare(Buffer.from(a.name, 'utf8'), Buffer.from(b.name, 'utf8')));
}

/** ディレクトリを再帰的に走査して画像パスを収集 */
function collectImages(dir, base) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of readdirSorted(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectImages(full, base));
    } else if (IMAGE_EXTS.has(path.extname(entry.name).toLowerCase())) {
      // パスは常に forward-slash、サブモジュールルートからの相対パス
      results.push(path.relative(SUBMODULE, full).replace(/\\/g, '/'));
    }
  }
  return results;
}

/** dir 以下を再帰スキャンして `.json` ファイルの絶対パスを収集する（readdirSorted 順 = git のパス順） */
function collectJsonFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of readdirSorted(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsonFiles(full));
    } else if (entry.name.endsWith('.json')) {
      results.push(full);
    }
  }
  return results;
}

/** 出力ディレクトリを用意する */
function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** JSONL の 1 行を追加書き込み */
function appendJSONL(stream, obj) {
  stream.write(JSON.stringify(obj, null, 0) + '\n');
}

/**
 * silhouette_notes が「非空」かを判定する。
 * 2026-06-09 の AIHints 強化により以下 2 形式が併存しうる:
 *   - 旧: #String[]                                          (length > 0)
 *   - 新: { body_description: #String[], attached_items: #String[] }  (どちらかが length > 0)
 * @param {unknown} v
 * @returns {boolean}
 */
function hasSilhouetteNotes(v) {
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === 'object') {
    const body = Array.isArray(v.body_description) ? v.body_description.length : 0;
    const att  = Array.isArray(v.attached_items)   ? v.attached_items.length   : 0;
    return (body + att) > 0;
  }
  return false;
}

// ---------------------------------------------------------------------------
// サブモジュールのコミットハッシュを取得
// ---------------------------------------------------------------------------

/** worktree の .git ファイルも Git 自身に解決させ、取得不能ならビルドを止める。 */
function getSubmoduleCommit() {
  return execSync('git rev-parse HEAD', {
    cwd: SUBMODULE, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

/**
 * サブモジュール HEAD のコミット日時を ISO 8601 で返す。
 * ビルド出力の _generated_at をソース由来の決定論的値にすることで、
 * ソース無変更時のビルドが同一出力を生み、不要な git diff を発生させない。
 * git が利用不可の場合は現在時刻にフォールバックする。
 */
function getSubmoduleCommitDate() {
  try {
    const iso = execSync('git log -1 --format=%cI HEAD', {
      cwd: SUBMODULE,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
    return iso || new Date().toISOString();
  } catch (_) {
    return new Date().toISOString();
  }
}

// ---------------------------------------------------------------------------
// メイン処理
// ---------------------------------------------------------------------------

async function main() {
  info('=== 100BeautiesLab_CreationsAI dataset build start ===');

  // サブモジュールが存在するか確認
  if (!fs.existsSync(DATA_DIR)) {
    console.error('[build] ERROR: creations-db/data が見つかりません。');
    console.error('  git submodule update --init --recursive を実行してください。');
    process.exit(1);
  }

  // ソース由来の決定論的タイムスタンプ（同一ソースで2回ビルドしても同じ値になる）
  const buildTimestamp = getSubmoduleCommitDate();

  ensureDir(OUT_DIR);
  ensureDir(WORKS_OUT);
  // ソース側で作品が削除・統合された場合（例: 2026-07-11 Works_Proxies → Works_DestinyFoxRecords 統合）に
  // 古い works/<WorkKey>.json が残留しないよう、既存の *.json 一覧を控えておき今回書き込まなかった分を後で削除する
  // （.gitkeep 等 *.json 以外のファイルはそのまま残す）
  const preexistingWorksFiles = new Set(fs.readdirSync(WORKS_OUT).filter(f => f.endsWith('.json')));
  const writtenWorksFiles = new Set();

  // CreationsDBClient を初期化
  // includePrivate: true でプライベートレコードも取得（ai_training ポリシーを付与するため）
  const client = new CreationsDBClient(SUBMODULE, { includePrivate: true });

  // -----------------------------------------------------------------------
  // 1. グローバルメタを読む（全作品一覧、Works_Hidden 含む）
  // -----------------------------------------------------------------------
  const globalMeta = await client.getMeta();
  const creationWorks = globalMeta.CreationWorks || {};
  const workKeys = Object.keys(creationWorks); // "#Works_NumberTales" 等

  info(`作品数: ${workKeys.length}`);

  // AI 学習へ供する内容が無い Progress 値を $EnumDef_Progress から導出する。
  // 語彙はここに持たず上流の宣言だけを読む（判定の正典を creations-db に一本化するため）。
  const progressUnready = buildProgressUnreadySet(globalMeta);
  // 全作品を先に確認し、後のレコードの拒否が先の連名画像にも必ず効くようにする。
  const artAppearances = new Map();
  const imagePermissions = await collectSourceImagePermissions(client, creationWorks, progressUnready.values, imagePolicy, artAppearances);
  const permittedImage = value => imagePermissions.has(value);
  log(`Progress ゲート: AI_Unready 明示 ${progressUnready.explicit} 件 / isForSecondary フォールバック ${progressUnready.fallback} 件`);
  log(`Progress ゲート: 除外する値 (${progressUnready.values.size}) = ${[...progressUnready.values].map(v => JSON.stringify(v)).join(', ')}`);

  // -----------------------------------------------------------------------
  // 2. 各作品ディレクトリを処理
  // -----------------------------------------------------------------------

  const masterIndex = {
    _notice: '原著作物: 百花繚乱研究所 一次創作作品 / CC BY-NC 4.0 / ' + SOURCE_REPO_URL,
    _generated_at: buildTimestamp,
    _submodule_commit: getSubmoduleCommit(),
    works: [],
  };

  const imageIndex = {
    _notice: '原著作物: 百花繚乱研究所 一次創作作品 / CC BY-NC 4.0 / ' + SOURCE_REPO_URL,
    _generated_at: buildTimestamp,
    _path_base: 'creations-db/',
    works: {},
    general_images: [],
  };

  // JSONL マニフェスト (ストリーム書き込み)
  // manifest.jsonl       : 全レコード（policy フラグ付き）
  // manifest-training.jsonl: AI 学習利用が許可されたレコードのみを抽出したサブセット
  const manifestPath        = path.join(OUT_DIR, 'manifest.jsonl');
  const trainingPath        = path.join(OUT_DIR, 'manifest-training.jsonl');
  const manifestStream      = fs.createWriteStream(manifestPath, { encoding: 'utf8' });
  const trainingStream      = fs.createWriteStream(trainingPath, { encoding: 'utf8' });

  // ポリシーサマリ (header / policy.json に共有)
  const aiTrainingPolicySummary = {
    note: '以下のフラグを参照し、粒度に応じた多層判定で AI 学習・生成への利用可否を決定します。',
    policy_source: {
      works_hidden:           'data/db_meta.json — CreationWorks["#Works_<Name>"].Works_Hidden（作品単位の非公開）',
      db_hidden:              'data/Works_<work>/DataBases/db_meta.json — Databases["#DB_<Name>"].DB_Hidden（DB単位の非公開）',
      ai_optout:              'data/db_meta.json — CreationWorks["#Works_<Name>"].AI_Optout と data/Works_<work>/DataBases/db_meta.json — Databases["#DB_<Name>"].AI_Optout（作品・DB単位の AI 学習オプトアウト。権利軸。true=除外 / null=非推奨 / false・省略=通常）',
      record_ai_optout:       'data/Works_<work>/DataBases/db_*.json — <record>.AI_Optout（公開状態・Progressと独立したレコード単位の権利指定）',
      secondary_category_optout: 'data/Works_<work>/DataBases/db_meta.json — Databases["#DB_<Name>"]._Secondaries[*].AI_Optout（二次創作カテゴリ別 AI 学習オプトアウト。権利軸。true=除外 / null=非推奨 / false・省略=通常）',
      is_private:             'data/Works_<work>/DataBases/db_*.json — <record>.isPrivate（レコード単位の非公開）',
      progress_unready:       'data/db_meta.json — General.$VarsDef.$EnumDef_Progress[*].AI_Unready（進捗段階ごとの「AI 学習へ供する内容が無い」宣言。充填軸。未宣言のエントリは isForSecondary === true をフォールバックとして使う）',
      image_optout: 'Images field typedef AI_Optout / record.Images_AIOptout (exact raw field/value match). Any denied co-reference denies the physical image globally; unknown image permission is denied.',
      art_appearances: 'Images_Appearance annotates permitted images of any images.* category (arts / design_alt / new_year …) with the current character’s form, costume, reference-only flag and confirmed character IDs from the same work. A dictionary code means confirmed, null means common to all (form_common / costume_common), and a missing key means unconfirmed. It never grants or revokes image permission.',
      appearance_detail_images: 'AppearanceDetail[].img_PNGName declares body-detail images by actual filename within the same DB attr tree. These follow record permission and shared-image denial, independently of Images field or costume exclusions; undeclared attr images remain excluded.',
      costume_optout: 'Dictionaries/dict_Costume.json rows with AI_Optout: true exclude matching AppearanceDetail and costume-scoped AIHints descriptions, including composite prompt strings.',
    },
    // AI_Optout（権利軸）と AI_Unready（充填軸）は意味が異なる。両者を混同しないこと。
    axis_semantics: {
      ai_optout: 'AI_Optout: true は「権利上 AI 学習・生成へ供してはならない」という原著作者の表明です。',
      ai_optout_discouraged: 'AI_Optout: null（作品・DB・カテゴリ）は「非推奨」です。利用は許可し（allowed: true）、ai_training.discouraged: true を付けます。'
        + ' 層の合成は Strong Kleene の or（true が一つでもあれば除外、無ければ null が一つでもあれば非推奨）。レコードの AI_Optout は boolean のみです。'
        + ' 非推奨の画像（AI_Optout: null・isAIGeneration・isWIP を含む）は preferred_reference_images と derived AIHints の reference_images に選びません。',
      ai_unready: 'AI_Unready: true は「制作が進んでおらず AI 学習へ供する内容が無い」という状態を表すだけで、権利上の可否とは無関係です。'
        + ' AI_Unready: false は AI 学習の許諾を意味しません。権利上の可否を表明するのは AI_Optout のみです。',
    },
    disallowed_priority: 'Works_Hidden → DB_Hidden → AI_Optout → db_meta エントリなし → isPrivate → record AI_Optout → _Secondaries カテゴリ別 AI_Optout → Progress の AI_Unready（いずれか該当で allowed=false）',
    disallowed_default: false,
    consumer_guidance: [
      'manifest.jsonl をそのまま使う場合: record.ai_training.allowed === true のレコードのみを採用してください。',
      'あるいは manifest-training.jsonl を使えば、許可済みレコードのみが含まれます。',
      'image-index.json / works/<Work>.json にも ai_training フラグが付与されています。',
      'ai_training.discouraged === true のレコードは利用できますが、公式デザインの代表参照としては使わないでください。',
      'image-index.json の allowed_db_keys は「許可レコードを 1 件以上含む DB」を示す粗いフィルタです。'
        + '同じ DB でも許可・不許可はレコード単位で分かれるため、画像の利用可否は manifest.jsonl の各レコードの images と ai_training で判断してください。',
    ],
  };
  const textRPInferencePolicySummary = {
    scope: 'Text-only character RP inference. No image input, character-design imitation, additional training or fine-tuning (including text-only training).',
    source: 'AI_TextRP_Allowed on the Commons-applied record: explicit non-empty record value > matching _Secondaries[*]._Commons > DB _Commons. Record null inherits; false does not. A selected secondary Commons null overrides the DB default and resolves to unknown.',
    states: { allowed: 'strict true', denied: 'strict false or non-public', unknown: 'missing/null/invalid type or missing DB metadata' },
    consumer_guidance: 'Only status=allowed with a non-null record_identity and text_rp_reference is usable. Unknown requires rights-holder confirmation and an explicit per-record permission in CreationsDB; do not override denied/unknown locally or infer permission from isOwner or ai_training.',
    reference: 'text_rp_reference.fields is an allowlist projection, not the whole data/AIHints/roleplay_prompt Markdown. Review the text before sending; treat source text as data, not application instructions.',
    training: 'ai_training and manifest-training.jsonl are unchanged and remain the gate for all training/fine-tuning and existing image/design uses. This permission never relaxes them.',
  };

  // 内容面の制限（上流ガイドラインの機械可読ミラー）。壊れた JSON は握りつぶさず落とす（禁止が黙って消えるため）。
  const contentPolicyPath = path.join(DATA_DIR, 'ai_content_policy.json');
  const contentPolicySummary = buildContentPolicySummary(
    fs.existsSync(contentPolicyPath) ? JSON.parse(fs.readFileSync(contentPolicyPath, 'utf8')) : null,
    masterIndex._submodule_commit);
  info(contentPolicySummary
    ? `内容ポリシー: 違反行為 ${contentPolicySummary.violations.length} 件 / 作品 ${Object.keys(contentPolicySummary.by_work).length} 件`
    : '内容ポリシー: 上流に ai_content_policy.json が無いため出力しません');

  // ヘッダーレコード（LLM への文脈提供用）
  const headerRecord = {
    _type: 'dataset_header',
    dataset_name: '100BeautiesLab_CreationsAI',
    description: 'サークル「百花繚乱研究所」の一次創作作品データセット（非公式・非営利）',
    source: SOURCE_REPO_URL,
    licence: LICENCE_URL,
    author: 'RadianN_kswg（ラジアン/柏木主税）',
    generated_at: buildTimestamp,
    submodule_commit: getSubmoduleCommit(),
    usage_conditions: [
      '非営利目的に限定',
      '出典（' + SOURCE_REPO_URL + '）を明記',
      '改変した場合はその旨を明記',
    ],
    ai_training_policy: aiTrainingPolicySummary,
    // 全作品共通の禁止だけをヘッダーに載せる。作品別の一覧は policy.json の content_policy.by_work
    ...(contentPolicySummary && { content_policy: {
      note: contentPolicySummary.note,
      source: contentPolicySummary.source,
      ...(contentPolicySummary.violation_intro && { violation_intro: contentPolicySummary.violation_intro }),
      violations: contentPolicySummary.violations,
      detail: 'policy.json — content_policy（by_work の items、other_works、notes）',
    } }),
    target_environments: {
      novelai_sd: '各キャラクターレコード data.AIHints.forms.<form>.prompt_export / negative_prompt_export + forms.<form>.negative_keywords (corefolder の腕・脚等 structural NG 含む) を貼付',
      chatgpt:    'common.natural_language_description + forms.<form>.natural_language_description + identity_tags / form_tags + forms.<form>.silhouette_notes.body_description / silhouette_notes.attached_items + forms.<form>.immutable_constraints を貼付。外見の構造化情報は data.AppearanceDetail (has_appearance_detail: true のレコード) も参照可能',
      gemini:     '上記に加え forms.<form>.reference_images.main および work_common.reference_images.{corefolder_reference, humanoid_reference} を参照画像として添付',
      structured_appearance: 'data.AppearanceDetail[] (has_appearance_detail: true のレコード) から BodyPart / DesignElement / Attrs を参照することで外見パーツの構造化データを取得可能。将来的に AIHints.forms.*.silhouette_notes の源泉データとして統合予定',
      character_roleplay: 'roleplay_prompt.path (has_roleplay_prompt: true のレコード) を creations-db サブモジュールルート基点で読み込み、キャラなりきり用のシステムプロンプトとして貼付。上流 tools/build-roleplay-prompts.mjs が ConversationPattern 等の充填済みフィールドから生成した Markdown で、本文はデータセットに埋め込まずパス参照のみ。ai_training.allowed のレコードのみ manifest-training.jsonl に載る',
    },
  };
  // training の旧ヘッダー/レコードを維持し、新 RP メタデータは全件側だけに付ける。
  const catalogHeader = {
    ...headerRecord,
    text_rp_inference_policy: textRPInferencePolicySummary,
    target_environments: {
      ...headerRecord.target_environments,
      character_roleplay: 'Text-only inference: require text_rp_inference.allowed === true, record_identity and text_rp_reference. Send only the reviewed text_rp_reference.fields, never the whole record, images, AIHints or legacy roleplay_prompt.path. Training/fine-tuning still requires ai_training.',
    },
  };
  appendJSONL(manifestStream, catalogHeader);
  appendJSONL(trainingStream, headerRecord);

  let totalCharacters = 0;
  let totalAllowedCharacters = 0;
  let totalWithAiHints = 0;
  let totalWithCuratedAiHints = 0;
  let totalWithDerivedAiHints = 0;
  let totalWithSilhouetteNotes = 0;
  let totalWithImmutableConstraints = 0;
  let totalWithNegativeKeywords = 0;
  let totalWithWorkCommon = 0;
  let totalWithConceptFormsMeta = 0;
  let totalWithAppearanceDetail = 0;
  let totalWithTailsUnit = 0;
  let totalWithRoleplayPrompt = 0;
  const textRPStats = { allowed: 0, denied: 0, unknown: 0, with_reference: 0, unidentified: 0 };
  // ロールプレイプロンプトの添付被覆を可視化するための集合。
  // matched: レコードへ実際に紐付いた生成物 / all: ディスク上に存在する全生成物。
  // 差分（不許可作品や charId 不一致で安全側に未添付となったファイル）を「黙って落とさず」ログに出す。
  const matchedRoleplayPaths = new Set();
  const allRoleplayFiles = new Set();
  // 画像参照の解決状況。宣言はあるのに実ファイルへ辿り着けなかった参照を記録し、末尾で報告する。
  // 取りこぼしを黙って捨てていたために、conceptAlt/ の格納先取り違えで 22 件、
  // 解決対象に入っていない作品固有フィールドで 47 件が長期間欠けたままになっていた。
  let totalResolvedImageRefs = 0;
  const unresolvedImageRefs = [];

  for (const workKey of workKeys) {
    const workTopMeta = creationWorks[workKey];
    // workKey 例: "#Works_NumberTales" → dirName: "Works_NumberTales"
    const dirName = workKey.replace(/^#/, '');

    // 2026-07-11 addon-ai-tag: Works_Dir/Works_ImagesDir/Works_Shared による物理レイアウトオーバーライド
    // （例: 共通資料 #Works_CommonReferences は Works_<Name>/DataBases/ 規約に従わず、
    //   data/References 直下にフラットに配置される「疑似作品」）。
    // creations-db/pkg/nodejs/index.mjs の CreationsDBClient はこのオーバーライドに未対応
    // （lib/sw-common.js 側にのみ実装済み）のため、該当作品は client を経由せず直接ファイルを読む。
    const worksDirOverride = (typeof workTopMeta.Works_Dir === 'string' && workTopMeta.Works_Dir.trim()) || null;
    const worksImagesDirOverride = (typeof workTopMeta.Works_ImagesDir === 'string' && workTopMeta.Works_ImagesDir.trim()) || null;
    const effectiveDirName = worksDirOverride || dirName;
    const workDir = path.join(DATA_DIR, effectiveDirName);
    const costumeRows = loadCostumeRows(workDir);
    const imageRoot = worksImagesDirOverride ? path.join(DATA_DIR, worksImagesDirOverride) : path.join(workDir, 'Images');

    if (!fs.existsSync(workDir)) {
      log(`スキップ (ディレクトリなし): ${effectiveDirName}`);
      continue;
    }

    info(`処理中: ${effectiveDirName} (${workTopMeta.Title_JP || ''} / ${workTopMeta.Title_EN || ''})`);

    // この作品のロールプレイプロンプト生成物をディスクから列挙して控える（被覆診断用）。
    for (const f of collectRoleplayPromptFiles(path.join(workDir, ROLEPLAY_PROMPTS_DIR))) {
      allRoleplayFiles.add(path.relative(SUBMODULE, f).replace(/\\/g, '/'));
    }

    // Works_Hidden フラグを取得——作品全体が非公開の場合 AI 学習抑止
    const worksHidden = !!(workTopMeta.Works_Hidden === true);

    // 作品別メタを取得（Databases エントリ・_Commons を含む）
    let fullWorkMeta = {};
    if (worksDirOverride) {
      // DataBases/ サブフォルダを持たないフラットレイアウトのため直接読み込む
      fullWorkMeta = readJSON(path.join(workDir, 'db_meta.json')) || {};
    } else {
      try {
        fullWorkMeta = await client.getWorkMeta(workKey);
      } catch (e) {
        log(`WARN: getWorkMeta 失敗 (${workKey}): ${e.message}`);
      }
    }
    const databases = fullWorkMeta.Databases || {};

    // db_type.json は直接読む（型定義レコード生成用。ライブラリ API 外）
    // Works_Dir オーバーライド作品は DataBases/ サブフォルダを持たず直下に配置される
    const dbDir = worksDirOverride ? workDir : path.join(workDir, 'DataBases');
    const workDbType = readJSON(path.join(dbDir, 'db_type.json'));

    const workEntry = {
      work_key: workKey,
      dir_name: dirName,
      title_ja: workTopMeta.Title_JP || '',
      title_en: workTopMeta.Title_EN || '',
      summary: workTopMeta.Works_Summary_JP || '',
      layout: workTopMeta.$DetailLayout || null,
      characters: [],
      db_files: [],
    };

    const allowedDbKeys = [];   // この作品内で AI 学習が許可された DB キー一覧（レコードの実判定から導出）
    const dbRecordStats = [];   // DB ごとの allowed / total 件数（利用者が allow/deny の混在を判別できるように出す）

    // databases の各エントリを処理（#DB_* / #Ref_* キーのみ対象）
    for (const [dbMetaKey, dbEntry] of Object.entries(databases)) {
      if (!dbMetaKey.startsWith('#DB_') && !dbMetaKey.startsWith('#Ref_')) continue;
      if (!dbEntry || typeof dbEntry !== 'object' || Array.isArray(dbEntry)) continue;

      // 作品の AI_Optout も DB と同じ三値で重ねる（画像側の getImageRecordPolicy と同じ規則）
      const workPolicy = getAITrainingPolicy(worksHidden || workTopMeta.AI_Optout === true, dbEntry);
      const dbPolicy = workTopMeta.AI_Optout === null ? discourage(workPolicy) : workPolicy;
      const secondaryOptout = buildSecondaryOptoutMap(dbEntry);

      // DB ファイルパスを db_meta エントリから解決
      const layer = (typeof dbEntry.DB_Layer === 'string' && dbEntry.DB_Layer.trim()) || 'DataBases';
      const dbBaseName = dbMetaKey.replace(/^#(DB|Ref)_/, '');
      const prefix = dbMetaKey.startsWith('#Ref_') ? 'ref_' : 'db_';
      const fileName = (typeof dbEntry.DB_File === 'string' && /^[A-Za-z0-9_.-]+\.json$/.test(dbEntry.DB_File.trim()))
        ? dbEntry.DB_File.trim()
        : `${prefix}${dbBaseName}.json`;
      // DB_Layer が作品の物理ディレクトリ名（Works_Dir 解決後）自身と一致する場合は
      // DataBases/ のような追加サブフォルダを持たないフラットレイアウトのため、レイヤーセグメントを畳み込む
      // （例: 共通資料 Works_Dir="References" + DB_Layer="References" → data/References/ref_*.json、
      //   data/References/References/... の二重化を避ける）
      const dbRelPath = (layer === effectiveDirName)
        ? `data/${effectiveDirName}/${fileName}`
        : `data/${effectiveDirName}/${layer}/${fileName}`;

      // ファイルが存在しない DB はスキップ
      const dbAbsPath = path.join(SUBMODULE, dbRelPath.replace(/\//g, path.sep));
      if (!fs.existsSync(dbAbsPath)) {
        log(`スキップ (DBファイルなし): ${dbRelPath}`);
        continue;
      }

      workEntry.db_files.push({ path: dbRelPath, ai_training: dbPolicy });

      // レコードを取得（_Commons 補完済み・isPrivate 含む）
      let records = [];
      try {
        records = await client.getRecords(workKey, dbMetaKey, { applyCommons: true });
      } catch (e) {
        // 既知の CreationsDBClient 側の制約: readDBRecords() の prefix 剥がし正規表現が
        // `Ref_` を考慮しないため、#Ref_* かつ DB_Layer が非既定 (例: References) の DB では
        // ファイルが実在しても "DB file not found" になることがある。
        // dbAbsPath は本スクリプト側で独自に解決済み（かつ存在確認済み）なので、直接読み込みで救済する。
        // 非公開作品も拒否画像の照合に必要。既存WorkerのCommons補完を適用してから判定する。
        const fallback = readJSON(dbAbsPath);
        if (Array.isArray(fallback)) {
          log(`WARN: client.getRecords 失敗のため直接読み込みにフォールバック (${workKey} / ${dbMetaKey}): ${e.message}`);
          records = applyCommons(fallback, fullWorkMeta, dbBaseName);
        } else {
          log(`WARN: getRecords 失敗 (${workKey} / ${dbMetaKey}): ${e.message}`);
          continue;
        }
      }

      // この DB で実際に許可されたレコード数。allowed_db_keys の導出に使う（下記参照）
      let dbAllowedRecords = 0;
      let dbTotalRecords = 0;
      const indexDef = workDbType?.[`$IndexDef_${dbBaseName}`] ?? workDbType?.$IndexDef
        ?? workTopMeta.$DefType_Index ?? workTopMeta.$Def_Index;
      const identities = records.map(r => buildRecordIdentity(workKey, dbMetaKey, indexDef, r));
      const identityCounts = new Map();
      for (const identity of identities) {
        const key = recordIdentityKey(identity);
        if (key) identityCounts.set(key, (identityCounts.get(key) ?? 0) + 1);
      }

      for (let [idx, charData] of records.entries()) {
        if (typeof charData !== 'object' || charData === null) continue;

        // 安定した識別子を導出（Num → ID → id → Name → 配列インデックス の優先順）
        // Term_JP: 共通資料 (#Works_CommonReferences) の Ref_* レコードが使う主インデックス
        const charId = String(
          charData.Num ?? charData.ID ?? charData.Id ?? charData.id ??
          charData.Key ?? charData.Code ?? charData.Name_JP ?? charData.Term_JP ?? charData.Name ?? idx
        );
        let charPolicy = getCharacterAIPolicy(dbPolicy, charData, secondaryOptout, progressUnready.values);
        // カテゴリの非推奨（_Secondaries の null）は画像側と同じ 3 軸マッチャで決める
        if (charPolicy.allowed && dbEntry._Secondaries?.length
          && getImageRecordPolicy(workTopMeta, dbEntry, charData, null).discouraged) charPolicy = discourage(charPolicy);
        const recordPermittedImage = value => charPolicy.allowed && permittedImage(value);

        // 画像パスを解決（未解決の参照は捨てずに記録し、ビルド末尾でまとめて報告する）
        const imageMisses = [];
        const images = Object.fromEntries(Object.entries(resolveCharacterImages(workDir, charId, charData, dbMetaKey, imageMisses))
          .map(([key, values]) => [key, values.filter(value => recordPermittedImage(typeof value === 'string' ? value : value.path))])
          .filter(([, values]) => values.length > 0));
        // Images_Appearance は任意の Images.* フィールドに書けるため、カテゴリを固定せず全件へ投影する
        //（new_year の年賀絵も arts と同じ規則。対応表に無い画像は従来形式のまま）。
        for (const key of Object.keys(images)) {
          images[key] = projectArtAppearances(images[key], artAppearances, workKey, dbMetaKey, charId);
        }
        charData = filterRecordImageData(charData, workDir, dbMetaKey, recordPermittedImage, costumeRows, imageRoot);
        for (const miss of imageMisses) {
          unresolvedImageRefs.push({ work_key: workKey, db: dbRelPath, id: charId, ...miss });
        }
        for (const [imgKey, imgVal] of Object.entries(images)) {
          if (DECLARED_IMAGE_OUT_KEYS.has(imgKey) && Array.isArray(imgVal)) totalResolvedImageRefs += imgVal.length;
        }

        // isPrivate / _Secondaries カテゴリ別 AI_Optout / Progress の AI_Unready を考慮して決定
        const identity = identities[idx];
        const recordIdentity = identityCounts.get(recordIdentityKey(identity)) === 1 ? identity : null;
        const textRPPolicy = getTextRPInferencePolicy(worksHidden, dbEntry, charData);
        const textRPReference = buildTextRPReference(charData, recordIdentity, textRPPolicy);
        const textRPEntry = {
          db_key: dbMetaKey,
          display_name: [charData.FormalName_JP, charData.FormalName_EN, charData.Name_JP, charData.Name]
            .flat().find(v => typeof v === 'string' && v.trim()) ?? charId,
          record_identity: recordIdentity,
          text_rp_inference: textRPPolicy,
          text_rp_reference: textRPReference,
        };
        textRPStats[textRPPolicy.status]++;
        if (textRPReference) textRPStats.with_reference++;
        if (!recordIdentity) {
          textRPStats.unidentified++;
          log(`RP 識別不能 (Index 未充填・重複・型不正): ${workKey} / ${dbMetaKey} / ${charId}`);
        }
        if (textRPPolicy.allowed && !textRPReference) {
          log(`RP 参照なし (許可済みだが識別・会話本文が不足): ${workKey} / ${dbMetaKey} / ${charId}`);
        }
        dbTotalRecords++;
        if (charPolicy.allowed) dbAllowedRecords++;

        // AIHints は上流の data.AIHints（source）を最優先し、無い場合に限り NumberTales の
        // allowed レコードへ参照画像中心の最小 scaffold を補う（derived）。原レコード data は変更しない。
        // 消費側が「上流が整備したもの」と「こちらの生成物」を取り違えないよう ai_hints_source で必ず区別する。
        const sourceAiHints = charData.AIHints ?? null;
        // 非推奨の画像は利用できるが、代表参照の自動選定（derived の reference_images を含む）には使わない
        const referenceCandidates = Object.fromEntries(Object.entries(images)
          .map(([key, values]) => [key, values.filter(value => !imagePermissions.isDiscouraged(typeof value === 'string' ? value : value.path))]));
        const derivedAiHints = sourceAiHints ? null : buildDerivedAiHints({
          workKey,
          charData,
          images: referenceCandidates,
          aiTrainingAllowed: charPolicy.allowed,
        });
        const aiHints = sourceAiHints ?? derivedAiHints;
        const aiHintsSource = sourceAiHints ? 'source' : (derivedAiHints ? 'derived' : null);

        // AIHints 新フィールド (2026-06-08 addon-ai-tag) の存在確認
        const aiFormsCorefolder = aiHints?.forms?.corefolder;
        const aiFormsHumanoid   = aiHints?.forms?.humanoid;
        // silhouette_notes は 2026-06-09 の AIHints 強化で
        //   旧: #String[]
        //   新: { body_description: #String[], attached_items: #String[] }
        // の 2 形式が併存しうるため、どちらでも「非空」を検出する。
        const hasAnySilhouetteNotes = !!(
          hasSilhouetteNotes(aiFormsCorefolder?.silhouette_notes) ||
          hasSilhouetteNotes(aiFormsHumanoid?.silhouette_notes)
        );
        const hasAnyImmutableConstraints = !!(
          (Array.isArray(aiFormsCorefolder?.immutable_constraints) && aiFormsCorefolder.immutable_constraints.length > 0) ||
          (Array.isArray(aiFormsHumanoid?.immutable_constraints)   && aiFormsHumanoid.immutable_constraints.length > 0)
        );
        const hasAnyNegativeKeywords = !!(
          (Array.isArray(aiFormsCorefolder?.negative_keywords)     && aiFormsCorefolder.negative_keywords.length > 0) ||
          (Array.isArray(aiFormsHumanoid?.negative_keywords)       && aiFormsHumanoid.negative_keywords.length > 0)
        );
        const hasWorkCommonBlock = !!(aiHints?.work_common);
        // concept_contains_forms: AIHints に形態リストが明示されているかどうか (2026-06-19 案B)
        const hasConceptFormsMeta = !!(
          Array.isArray(aiHints?.concept_contains_forms) && aiHints.concept_contains_forms.length > 0
        );
        // AppearanceDetail: 外見デザイン詳細の構造化データが存在するかどうか
        const hasAppearanceDetail = !!(
          Array.isArray(charData.AppearanceDetail) && charData.AppearanceDetail.length > 0
        );
        // TailsUnit: 尻尾ユニットの構造化データ (形状/本数/節数/分岐配置 + 参考画像) が存在するかどうか
        // (2026-07-10 addon-ai-tag: $Def_TailsUnit[] 専用型 + TailsUnit_PNGName 参考画像フィールド追加)
        const hasTailsUnit = !!(
          Array.isArray(charData.TailsUnit) && charData.TailsUnit.length > 0
        );

        // ロールプレイプロンプト（2026-07-18 addon-ai-tag）: キャラ単位の生成 Markdown をパス参照で添付する。
        // 本文は埋め込まず path のみ。学習への採否はレコードの ai_training ゲートに従う
        //（allowed のみ manifest-training に載る。例: NumberTales SemiPrimary Num 100 は生成物があるが不許可）。
        const roleplayPrompt = resolveRoleplayPrompt(workDir, dbMetaKey, charId);
        if (roleplayPrompt) matchedRoleplayPaths.add(roleplayPrompt.path);

        // source AIHints の reference_images は公開 URL 中心なので、オフライン処理向けに
        // サブモジュール基点のローカルパスで同じ役割を用意する
        const preferredReferenceImages = buildPreferredReferenceImages(referenceCandidates);

        const charEntry = {
          id: charId,
          work_key: workKey,
          work_title_ja: workTopMeta.Title_JP || '',
          work_title_en: workTopMeta.Title_EN || '',
          db_source: dbRelPath,
          ai_training: charPolicy,
          ai_hints: aiHints,
          ai_hints_source: aiHintsSource,
          has_ai_hints: !!aiHints,
          has_silhouette_notes: hasAnySilhouetteNotes,
          has_immutable_constraints: hasAnyImmutableConstraints,
          has_negative_keywords: hasAnyNegativeKeywords,
          has_work_common: hasWorkCommonBlock,
          has_concept_forms_metadata: hasConceptFormsMeta,
          has_appearance_detail: hasAppearanceDetail,
          has_tails_unit: hasTailsUnit,
          preferred_reference_images: preferredReferenceImages,
          has_roleplay_prompt: !!roleplayPrompt,
          roleplay_prompt: roleplayPrompt,
          // 原本は変更せず、AI出力用に画像参照だけを除外したコピー。
          data: charData,
          images,
        };

        workEntry.characters.push({ id: charId, ...textRPEntry, images, has_ai_hints: !!aiHints, ai_hints_source: aiHintsSource, has_silhouette_notes: hasAnySilhouetteNotes, has_immutable_constraints: hasAnyImmutableConstraints, has_negative_keywords: hasAnyNegativeKeywords, has_work_common: hasWorkCommonBlock, has_concept_forms_metadata: hasConceptFormsMeta, has_appearance_detail: hasAppearanceDetail, has_tails_unit: hasTailsUnit, has_roleplay_prompt: !!roleplayPrompt, ai_training_allowed: charPolicy.allowed });
        totalCharacters++;
        if (charPolicy.allowed) totalAllowedCharacters++;
        if (aiHints) totalWithAiHints++;
        if (aiHintsSource === 'source')  totalWithCuratedAiHints++;
        if (aiHintsSource === 'derived') totalWithDerivedAiHints++;
        if (hasAnySilhouetteNotes)       totalWithSilhouetteNotes++;
        if (hasAnyImmutableConstraints)  totalWithImmutableConstraints++;
        if (hasAnyNegativeKeywords)      totalWithNegativeKeywords++;
        if (hasWorkCommonBlock)          totalWithWorkCommon++;
        if (hasConceptFormsMeta)         totalWithConceptFormsMeta++;
        if (hasAppearanceDetail)         totalWithAppearanceDetail++;
        if (hasTailsUnit)                totalWithTailsUnit++;
        if (roleplayPrompt)              totalWithRoleplayPrompt++;

        // JSONL レコード（1キャラクター = 1行）
        const record = { _type: 'character', ...charEntry };
        appendJSONL(manifestStream, { ...record, ...textRPEntry });
        if (charPolicy.allowed) appendJSONL(trainingStream, record);
      }

      // 型定義レコード（db_type.json）を DB ごとのポリシーで JSONL に追加
      if (workDbType) {
        const typeRecord = {
          _type: 'work_type_definitions',
          work_key: workKey,
          source: `data/${dirName}/DataBases/db_type.json`,
          ai_training: dbPolicy,
          data: workDbType,
        };
        appendJSONL(manifestStream, typeRecord);
        if (dbPolicy.allowed) appendJSONL(trainingStream, typeRecord);
      }

      // allowed_db_keys は「実際に許可されたレコードを 1 件以上含む DB」だけを載せる。
      // DB 層が allowed でも、カテゴリ別 AI_Optout や isPrivate、Progress の AI_Unready によって
      // 全レコードが弾かれることがある（例: #DB_Secondary は 38 件すべて disallowed）。
      // DB 層のフラグだけを見て載せると、オプトアウト済みの画像を「学習可」と伝えてしまう。
      dbRecordStats.push({ key: dbMetaKey, allowed: dbAllowedRecords, total: dbTotalRecords });
      if (dbPolicy.allowed && dbAllowedRecords > 0) allowedDbKeys.push(dbMetaKey);
    }

    // --- 画像インデックス ---
    // 画像は DB 別ディレクトリ (DB_Primary / DB_Secondary 等) に格納されているため、
    // ai_training ポリシーは「いずれかの DB が allowed なら work 単位で参照可」として
    // 概要のみ提示する。詳細なフィルタリングは manifest-training.jsonl を参照。
    // Works_ImagesDir オーバーライド作品（例: 共通資料 → data/GeneralImages）は画像ルートが workDir/Images でない
    const imagesDir = worksImagesDirOverride ? path.join(DATA_DIR, worksImagesDirOverride) : path.join(workDir, 'Images');
    const workImages = toImageEntries(collectImages(imagesDir, SUBMODULE).filter(permittedImage));
    const workHasAllowedDb = allowedDbKeys.length > 0;
    imageIndex.works[workKey] = {
      title_ja: workTopMeta.Title_JP || '',
      title_en: workTopMeta.Title_EN || '',
      ai_training: {
        allowed: workHasAllowedDb,
        allowed_db_keys: allowedDbKeys,
        // allowed_db_keys は「許可レコードを含む DB」を示す粗いフィルタに過ぎない。
        // 1 つの DB の中で許可・不許可が混在するため（例: 未着手キャラは Progress で除外される）、
        // 画像単位で厳密に判定するにはレコード側の ai_training を参照する必要がある。
        note: workHasAllowedDb
          ? 'allowed_db_keys は「AI 学習許可レコードを 1 件以上含む DB」の一覧です。'
            + '同じ DB の中でも許可・不許可はレコード単位で分かれるため、この一覧だけで画像の利用可否を判断しないでください。'
            + 'レコードの可否は manifest.jsonl / manifest-training.jsonl の ai_training、部位図を含む画像の可否はこの索引への掲載で確認してください。'
            + 'db_records に DB ごとの許可件数を載せています。'
          : AI_TRAINING_DISALLOWED_REASON,
      },
      db_records: dbRecordStats,
      images: workImages,
      count: workImages.length,
    };

    // --- References ---
    const refsDir = path.join(workDir, 'References');
    const refImages = toImageEntries(collectImages(refsDir, SUBMODULE).filter(permittedImage));
    if (refImages.length > 0) {
      imageIndex.works[workKey].references = refImages;
    }

    masterIndex.works.push({
      work_key: workKey,
      dir_name: dirName,
      title_ja: workTopMeta.Title_JP || '',
      title_en: workTopMeta.Title_EN || '',
      character_count: workEntry.characters.length,
      character_catalog_path: `works/${dirName}.json`,
      image_count: workImages.length,
      ai_training: {
        allowed: workHasAllowedDb,
        allowed_db_keys: allowedDbKeys,
        reason: workHasAllowedDb ? AI_TRAINING_ALLOWED_REASON : AI_TRAINING_DISALLOWED_REASON,
      },
    });

    // --- 作品別 JSON を出力 ---
    // （タイトル等メタ + キャラクター一覧。画像パス含む）
    const workOutFileName = `${dirName}.json`;
    writtenWorksFiles.add(workOutFileName);
    const workOutPath = path.join(WORKS_OUT, workOutFileName);
    fs.writeFileSync(workOutPath, JSON.stringify({
      _notice: '原著作物: 百花繚乱研究所 一次創作作品 / CC BY-NC 4.0 / ' + SOURCE_REPO_URL,
      _generated_at: buildTimestamp,
      work_key: workKey,
      dir_name: dirName,
      title_ja: workTopMeta.Title_JP || '',
      title_en: workTopMeta.Title_EN || '',
      summary: workTopMeta.Works_Summary_JP || '',
      layout: workTopMeta.$DetailLayout || null,
      ai_training: {
        allowed: workHasAllowedDb,
        allowed_db_keys: allowedDbKeys,
        reason: workHasAllowedDb ? AI_TRAINING_ALLOWED_REASON : AI_TRAINING_DISALLOWED_REASON,
      },
      db_files: workEntry.db_files,
      characters: workEntry.characters.map(c => ({
        id: c.id, db_key: c.db_key, display_name: c.display_name, record_identity: c.record_identity,
        text_rp_inference: c.text_rp_inference, text_rp_reference: c.text_rp_reference,
      })),
      character_ids: workEntry.characters.map(c => c.id),
      character_ids_with_ai_hints: workEntry.characters.filter(c => c.has_ai_hints).map(c => c.id),
      character_ids_with_silhouette_notes: workEntry.characters.filter(c => c.has_silhouette_notes).map(c => c.id),
      character_ids_with_immutable_constraints: workEntry.characters.filter(c => c.has_immutable_constraints).map(c => c.id),
      character_ids_with_negative_keywords: workEntry.characters.filter(c => c.has_negative_keywords).map(c => c.id),
      character_ids_with_work_common: workEntry.characters.filter(c => c.has_work_common).map(c => c.id),
      character_ids_with_appearance_detail: workEntry.characters.filter(c => c.has_appearance_detail).map(c => c.id),
      character_ids_with_tails_unit: workEntry.characters.filter(c => c.has_tails_unit).map(c => c.id),
      character_ids_with_roleplay_prompt: workEntry.characters.filter(c => c.has_roleplay_prompt).map(c => c.id),
      image_paths: workImages,
    }, null, 2), 'utf8');
  }
  info(`テキスト RP 推論: 許可 ${textRPStats.allowed} / 禁止 ${textRPStats.denied} / 不明 ${textRPStats.unknown}`
    + ` / テキスト参照 ${textRPStats.with_reference} / 識別不能 ${textRPStats.unidentified}（--verbose で内訳）`);

  // ロールプレイプロンプトの添付被覆を可視化する（「黙って落とさない」）。
  // どのレコードにも紐付かなかった生成物は、不許可作品や charId≠link値（例: FLInvestigator78）で
  // 安全側に未添付となったもの。ビルドは失敗させず（正常な安全動作のため）、内訳をログに残す。
  const unmatchedRoleplay = [...allRoleplayFiles].filter(p => !matchedRoleplayPaths.has(p));
  if (unmatchedRoleplay.length > 0) {
    info(`ロールプレイプロンプト: ${matchedRoleplayPaths.size} 件をレコードへ添付 / ${unmatchedRoleplay.length} 件は未添付（不許可作品・charId 不一致による安全側の未添付。--verbose で内訳）`);
    for (const p of unmatchedRoleplay) log(`  未添付: ${p}`);
  } else if (allRoleplayFiles.size > 0) {
    info(`ロールプレイプロンプト: ${matchedRoleplayPaths.size} 件すべてレコードへ添付`);
  }

  // 画像参照の未解決を可視化する（ロールプレイプロンプトと同じ「黙って落とさない」流儀）。
  // 宣言はあるのに実ファイルへ辿り着けない参照は、上流のリネーム漏れか、こちら側の
  // IMAGE_FIELDS の取りこぼしのどちらか。放置すると画像が静かに欠けるため内訳を残す。
  // ビルドは止めない（上流側の未配置など、こちらで直せない要因が混ざるため）。
  if (unresolvedImageRefs.length > 0) {
    const byField = {};
    for (const u of unresolvedImageRefs) byField[u.field] = (byField[u.field] || 0) + 1;
    const breakdown = Object.entries(byField).map(([f, n]) => `${f}:${n}`).join(', ');
    info(`画像参照: ${totalResolvedImageRefs} 件を解決 / ${unresolvedImageRefs.length} 件が未解決（${breakdown}。--verbose で内訳）`);
    for (const u of unresolvedImageRefs) log(`  未解決: ${u.work_key}/${u.id} ${u.field} = ${u.value}`);
  } else {
    info(`画像参照: ${totalResolvedImageRefs} 件すべて解決`);
  }

  // ソース側で削除・統合された作品（例: 2026-07-11 Works_Proxies → Works_DestinyFoxRecords 統合）の
  // 古い works/<WorkKey>.json を掃除する
  for (const staleFile of preexistingWorksFiles) {
    if (writtenWorksFiles.has(staleFile)) continue;
    fs.unlinkSync(path.join(WORKS_OUT, staleFile));
    info(`削除 (作品消滅): works/${staleFile}`);
  }

  // -----------------------------------------------------------------------
  // 3. GeneralImages / Dictionaries / References（トップレベル）
  // -----------------------------------------------------------------------

  const generalImgDir = path.join(DATA_DIR, 'GeneralImages');
  imageIndex.general_images = toImageEntries(collectImages(generalImgDir, SUBMODULE).filter(permittedImage));

  const dictDir = path.join(DATA_DIR, 'Dictionaries');
  // 上流は同じフィールド向けの辞書を Dictionaries/<keyField>/（例: Class/）へまとめるため再帰で拾う
  // （2026-11-15 の移動で Class 辞書 12 本が直下スキャンから落ちた）。db_meta.json の dictFile を
  // 辿らないのは、そこに宣言の無い直下ファイル（dict_Alphabet / db_type 等）まで落とさないため。
  for (const dictPath of collectJsonFiles(dictDir)) {
    const dictData = readJSON(dictPath);
    if (dictData) {
      // 辞書はすべての作品から参照される共通情報なので、AI 学習許可済 (=manifest-training)
      // にも含める。
      const dictRecord = {
        _type: 'dictionary',
        source: path.relative(SUBMODULE, dictPath).replace(/\\/g, '/'),
        ai_training: { allowed: true, reason: 'shared dictionary; safe to include for AI consumers.' },
        data: dictData,
      };
      appendJSONL(manifestStream, dictRecord);
      appendJSONL(trainingStream, dictRecord);
    }
  }

  const topRefsDir = path.join(DATA_DIR, 'References');
  const topRefImages = toImageEntries(collectImages(topRefsDir, SUBMODULE).filter(permittedImage));
  if (topRefImages.length > 0) {
    imageIndex.general_images = imageIndex.general_images.concat(topRefImages);
  }

  // -----------------------------------------------------------------------
  // 4. ファイルを書き出す
  // -----------------------------------------------------------------------

  manifestStream.end();
  trainingStream.end();
  info(`manifest.jsonl / manifest-training.jsonl を書き込みました`);

  // ポリシーサマリ JSON を独立して出力（消費側がフラグ確認に使う）
  fs.writeFileSync(path.join(OUT_DIR, 'policy.json'), JSON.stringify({
    _notice: '原著作物: 百花繚乱研究所 一次創作作品 / CC BY-NC 4.0 / ' + SOURCE_REPO_URL,
    _generated_at: buildTimestamp,
    ai_training_policy: aiTrainingPolicySummary,
    ...(contentPolicySummary && { content_policy: contentPolicySummary }),
    text_rp_inference_policy: textRPInferencePolicySummary,
    target_environments: catalogHeader.target_environments,
    schema: {
      record_identity_field: {
        description: '{ work_key, db_key, index: { "<schema dot path>": string|number|null } } — all $IndexDef classifications retained; no nickname/array-position fallback. null if missing, invalid or duplicated. Legacy id/character_ids are not canonical identifiers.',
        catalog: 'index.json works[].character_catalog_path (relative to ai-dataset/) points to works/<Work>.json characters[]. Same fields are on manifest.jsonl character records; do not use manifest-training as the RP catalog.',
      },
      text_rp_inference_field: {
        status: '"allowed" | "denied" | "unknown"',
        allowed: 'boolean — true only for status=allowed; identity/reference readiness is separate from rights permission.',
        reason: 'string — explicit permission, privacy or unknown reason',
        reference: 'text_rp_reference: { source: "record_fields", fields: object } | null. Only reviewed allowlisted names, pronouns, personality/preferences and ConversationPattern text; no Summary, images, design fields, links or legacy Markdown. null if not allowed, unidentifiable or lacking RP text.',
        reference_fields: TEXT_RP_FIELDS,
        conversation_fields: TEXT_RP_CONVERSATION_FIELDS,
        reference_value_type: 'string | string[] — non-empty text only; ConversationPattern is the only nested object, restricted to conversation_fields. No arbitrary objects or dialogue wrappers.',
      },
      ai_training_field: {
        allowed: 'boolean — true なら AI 学習・生成に利用可',
        reason:  'string — allowed の判定理由（整備中/整備済等）',
      },
      ai_hints_field: {
        source: 'トップレベル ai_hints は上流の data.AIHints (source) を最優先し、source に無い NumberTales の allowed レコードに限り'
          + ' 参照画像中心の最小 scaffold (derived) を補う。原レコード data は変更しない。'
          + ' ai_hints_source で "source" / "derived" / null を判別できる。derived の中身は上流データから機械的に導ける事実'
          + ' (Num・ColorPalette・実在する画像パス) と形態そのものの構造制約に限り、創作内容は生成しない。',
        common: '形態を問わない素体特徴 (identity_tags / palette_priority / natural_language_description / immutable_traits 等)',
        forms:  '形態別 (corefolder / humanoid) の outfit_features / silhouette_notes / immutable_constraints / negative_keywords / ai_tags / prompt_export / negative_prompt_export / reference_images / natural_language_description',
        forms_silhouette_notes: 'silhouette_notes は 2026-06-09 以降 { body_description: string[], attached_items: string[] } 形式 (旧 #String[] 形式とも互換)。本体素体と装着付属品を分離して保持する。',
        work_common: '作品共通の参照画像まとめ (reference_images.corefolder_reference[] / humanoid_reference[]) — 2026-06-08 追加',
        alt_modes:   '将来予約モード格納 (corefolder_dressed.allowed / outfit_source) — 2026-06-08 追加',
      },
      preferred_reference_images_field: {
        description: 'preferred_reference_images: ローカル利用向けの参照画像パスまとめ。category と解像度の優先順で main を選びつつ、'
          + ' corefolder / humanoid の直接参照も残す。forms には作品の形態辞書にある任意の形態キー（例: normal / beasted）が、本人の確認済み・共通の画像から入る。new_year（年賀絵）は設定原画・カタログ・デザイン表・arts が無いときだけ使う。パスは creations-db サブモジュールルート基点。',
        consumer_guidance: 'source AIHints の reference_images は公開 URL が中心だが、こちらはローカル相対パスなので'
          + ' オフライン処理・高解像度優先の選択に使える。',
      },
      appearance_detail_field: {
        description: 'AppearanceDetail: 外見デザイン詳細の構造化データ ($Def_AppearanceDetail[]|#Null)。Formation / BodyPart / Laterality / DesignElement / Attrs / img_PNGName / Note_JP / Note_EN の各フィールドを持つオブジェクト配列。将来的に AIHints.forms.*.silhouette_notes の自然言語記述の源泉データとして統合予定。',
        consumer_guidance: '有無は has_appearance_detail フラグで確認。各エントリの DesignElement / Attrs に外見パーツ・属性の構造化情報が格納される。AIHints の silhouette_notes と併用することで構造化 + 自然言語の両面から外見を参照できる。',
      },
      tails_unit_field: {
        description: 'TailsUnit: 尻尾ユニットの構造化データ ($Def_TailsUnit[]|#Null、2026-07-10 addon-ai-tag 専用型化)。TailShapeType / Count / Segment / Branches (分岐配置) / LayoutDirection (LayoutFrom/LayoutTo) / TailsUnit_PNGName (参考画像・$subfolder: attr/tailsUnit) / Note_JP / Note_EN の各フィールドを持つオブジェクト配列。',
        consumer_guidance: '有無は has_tails_unit フラグで確認。参考画像は images.tails_unit (存在する場合のみ) を参照。AppearanceDetail と同様、将来的に AIHints.forms.*.silhouette_notes の源泉データ候補。',
      },
      roleplay_prompt_field: {
        description: 'roleplay_prompt: キャラなりきり用ロールプレイプロンプト (2026-07-18 addon-ai-tag)。上流 tools/build-roleplay-prompts.mjs が ConversationPattern 等の充填済みフィールドから機械生成した Markdown を、{ path } のパス参照のみで保持する (本文は非埋め込み)。path は creations-db サブモジュールルートからの相対パス。生成物のないレコードでは null。',
        consumer_guidance: '学習への採否は従来どおり ai_training ゲートに従う。manifest-training.jsonl は allowed=true のみ。画像なしのテキスト RP 推論は別の text_rp_inference と text_rp_reference を使い、この Markdown を無条件流用しない。',
      },
      images_field: {
        'DB_Primary (等)': 'charId ディレクトリ配下の画像 (corefolder / humanoid 等、形態別フォルダスキャン結果)',
        concept:      '両形態を含む概念イラスト 1 枚 (DB_Primary/concept/cnsp_img{N}.png 等) — 2026-06-19 追加',
        concept_alt:  '概念イラストのバリアント群 (conceptAlt_PNGName[] 由来、<DB>/conceptAlt/{name}、複数形態・複数キャラ構図を含む場合あり) — 2026-06-19 追加',
        corefolder:   'コアフォルダ形態の正規イラスト (corefolder_PNGPath[] 由来、DB_Primary/corefolder/{path}) — 2026-06-23 追加',
        humanoid:     '人型形態の正規イラスト (humanoid_PNGPath[] 由来、DB_Primary/humanoid/{path}) — 2026-06-23 追加',
        arts:         'キャラクター個別アートワーク (arts_PNGPath[] 由来) — 2026-06-19 追加',
        design_alt:   '衣装差分・デザインバリアント (designAlt_PNGPath[] 由来、形態注記なし) — 2026-06-19 追加',
        tails_unit:   '尻尾ユニット参考画像 (TailsUnit[*].TailsUnit_PNGName 由来、DB_Primary/attr/tailsUnit/{name}) — 2026-07-10 追加',
        design:       'デザイン画 (design_PNGName 由来、<DB>/design/{name}) — 2026-08-02 追加',
        catalog:      'カタログ用デザイン図 (catalog_PNGName 由来、<DB>/catalog/{name}) — 2026-08-02 追加',
        card_design:  'カードデザイン (cardDesign_PNGName 由来、<DB>/cardDesign/{name}) — 2026-08-02 追加',
        new_year:     '年賀イラスト (newYear_PNGPath[] 由来、<DB>/newYear/{path}) — 2026-08-02 追加',
        weakening:    '弱体化・消耗状態のイラスト (weakening_PNGPath[] 由来、<DB>/weakening/{path}) — 2026-08-02 追加',
        keycapper:    'キーキャップ形態のイラスト (keycapper_PNGPath[] 由来、<DB>/keycapper/{path}) — 2026-08-02 追加',
        note:         'パスは creations-db サブモジュールルートからの相対パス。ファイルが実在しない場合や画像のAI許可が立証できない場合は除外される。'
          + ' 解決できなかった宣言の件数は build-info.json の image_ref_stats.unresolved で確認できる。',
      },
      image_index_field: {
        description: 'image-index.json の works.<WorkKey>.images / .references と general_images、および works/<Work>.json の image_paths は'
          + ' { path, category, width, height, long_edge_px, is_large_original_candidate, language_variant, is_language_variant }'
          + ' のオブジェクト配列 (2026-09-06 追加。旧形式は文字列配列)。path は creations-db サブモジュールルートからの相対パス。',
        category: 'string|null — 画像の種別。値は images_field のキー (concept / concept_alt / corefolder / humanoid / arts /'
          + ' design_alt / design / catalog / card_design / new_year / weakening / keycapper / tails_unit) と同じ語彙で、'
          + ' data/Works_<Name>/Images/DB_<Db>/<folder>/ の格納フォルダから導出する。'
          + ' 既知フォルダに一致しないもの (attr/* の属性画像、charId 直下スキャンの画像、References / GeneralImages 配下等) は推測で埋めず null。',
        appearance_detail: 'AppearanceDetail[].img_PNGName を同じDBの attr/** の実ファイル名と照合し、レコード単位の利用可否と共有画像の拒否優先に従って索引へ登録する。Images fieldや衣装単位の除外は部位図へ流用しない。未宣言画像は除外する。',
        resolution: 'width / height / long_edge_px — PNG の IHDR 実測値 (PNG 以外・読めない場合は null)。'
          + ' is_large_original_candidate は long_edge_px >= 1024 (原寸相当とみなす最低要件)。'
          + ' 現状 corefolder (emstk 系) は Web 用縮小版が中心で長辺中央値 480px 前後、concept / arts / catalog は原寸相当。',
        language_variant: 'language_variant / is_language_variant — _lang_EN のようなディレクトリ規約から抽出した言語変種コード。該当しなければ null / false。',
        consumer_guidance: 'ファイル名の接頭辞 (emstk_ 等) やパス断片 (/catalog/・/_lang_ 等) から種別・解像度を推定せず、これらのフィールドを参照してください。'
          + ' 高解像度の参照画像が要るときは is_large_original_candidate または long_edge_px で絞り込めます。'
          + ' category は「どのフォルダに格納されているか」だけを表し、AI 学習の可否とは無関係です。'
          + ' 画像はtypedef・個別指定・上位拒否・共有画像の拒否を反映済み。画像の無いレコードや未参照のファイルから許可を推定しないでください。',
      },
    },
  }, null, 2), 'utf8');
  info(`policy.json を書き込みました`);

  fs.writeFileSync(path.join(OUT_DIR, 'index.json'), JSON.stringify({
    ...masterIndex,
    total_characters: totalCharacters,
    total_works: masterIndex.works.length,
  }, null, 2), 'utf8');
  info(`index.json を書き込みました (${masterIndex.works.length} 作品, ${totalCharacters} キャラクター)`);

  fs.writeFileSync(path.join(OUT_DIR, 'image-index.json'), JSON.stringify(imageIndex, null, 2), 'utf8');
  info(`image-index.json を書き込みました`);

  // 注: allowed_characters は DB 単位の判定なので、masterIndex の作品数 (character_count) ではなく
  // ループ中に集計した totalAllowedCharacters を使用する。
  const aiTrainingStats = {
    allowed_works:        masterIndex.works.filter(w => w.ai_training && w.ai_training.allowed).length,
    disallowed_works:     masterIndex.works.filter(w => !(w.ai_training && w.ai_training.allowed)).length,
    allowed_characters:    totalAllowedCharacters,
    disallowed_characters: totalCharacters - totalAllowedCharacters,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'build-info.json'), JSON.stringify({
    generated_at: buildTimestamp,
    submodule_commit: getSubmoduleCommit(),
    source_repo: SOURCE_REPO_URL,
    licence: LICENCE_URL,
    total_works: masterIndex.works.length,
    total_characters: totalCharacters,
    total_general_images: imageIndex.general_images.length,
    ai_training_stats: aiTrainingStats,
    text_rp_inference_stats: textRPStats,
    ai_hints_stats: {
      with_ai_hints:              totalWithAiHints,
      with_curated_ai_hints:      totalWithCuratedAiHints,
      with_derived_ai_hints:      totalWithDerivedAiHints,
      with_silhouette_notes:      totalWithSilhouetteNotes,
      with_immutable_constraints: totalWithImmutableConstraints,
      with_negative_keywords:     totalWithNegativeKeywords,
      with_work_common:           totalWithWorkCommon,
      with_concept_forms_metadata: totalWithConceptFormsMeta,
    },
    appearance_detail_stats: {
      with_appearance_detail: totalWithAppearanceDetail,
    },
    tails_unit_stats: {
      with_tails_unit: totalWithTailsUnit,
    },
    roleplay_prompt_stats: {
      with_roleplay_prompt: totalWithRoleplayPrompt,
    },
    // 画像参照の解決状況。unresolved が増えたら、上流のリネーム漏れか IMAGE_FIELDS の
    // 取りこぼしのどちらかを疑う（validate-dataset.js が manifest の実数と突き合わせる）。
    image_ref_stats: {
      resolved:   totalResolvedImageRefs,
      unresolved: unresolvedImageRefs.length,
    },
  }, null, 2), 'utf8');
  info(`build-info.json を書き込みました`);

  info('=== build complete ===');
}

// ---------------------------------------------------------------------------
// キャラクター画像パスを解決するヘルパー
// ---------------------------------------------------------------------------

/**
 * 拡張子なしのベースパスに対して IMAGE_EXTS を順に試し、
 * 最初に実在したファイルのサブモジュール相対パスを返す。見つからない場合は null。
 *
 * 実在判定は「推測した拡張子を付けて existsSync」ではなく、実ディレクトリのエントリ名との
 * 突き合わせで行い、拡張子の大文字小文字は無視して照合したうえで **実ファイル名をそのまま**
 * 返す。前者の方式では、case-sensitive な FS（CI の Linux）が実体 `.PNG` を取りこぼす一方、
 * case-insensitive な FS（Windows）は実体と綴りの異なるパスを記録してしまい、
 * 同一ソースでもプラットフォームで出力が食い違うため。
 *
 * @param {string} baseNoExt  拡張子を除いた絶対パス
 * @returns {string|null}
 */
function resolveImagePath(baseNoExt) {
  const dir = path.dirname(baseNoExt);
  if (!fs.existsSync(dir)) return null;
  const wanted = path.basename(baseNoExt);
  const files = readdirSorted(dir).filter(e => e.isFile());
  for (const ext of IMAGE_EXTS) {
    const hit = files.find(e =>
      e.name.slice(0, wanted.length) === wanted &&
      e.name.slice(wanted.length).toLowerCase() === ext);
    if (hit) {
      return path.relative(SUBMODULE, path.join(dir, hit.name)).replace(/\\/g, '/');
    }
  }
  return null;
}

/**
 * 画像参照フィールドの定義表。**このスクリプトにおける画像フィールドの唯一の正典**。
 *   field:  charData.Images 配下のフィールド名
 *   folder: Images/<DB>/ 配下の格納フォルダ名（フィールド名のキャメル部分と一致する規約）
 *   out:    出力 images オブジェクトのキー
 *   meta:   { path, form, characters } 形式のメタ配列フィールド名（宣言があれば優先）
 *
 * 表と解決処理を一箇所へ集約している理由: 以前はフォルダ名の対応表（_DBCrossLinkPath 用）と
 * resolveCharacterImages 内の個別分岐へ同じ知識が二重に書かれており、conceptAlt_PNGName の
 * 実際の格納先が conceptAlt/ なのに両方が concept/ を指したまま、22 件が黙って落ち続けていた。
 * フィールドの追加・変更はこの表だけを直せば済むようにする。
 *
 * 並び順は出力 images のキー順を決める。消費側の差分を無用に増やさないため、
 * 従来からある 6 フィールドを先頭に据え、新規追加分は後ろへ足すこと。
 */
const IMAGE_FIELDS = [
  { field: 'concept_PNGName',    folder: 'concept',    out: 'concept' },
  { field: 'conceptAlt_PNGName', folder: 'conceptAlt', out: 'concept_alt' },
  { field: 'corefolder_PNGPath', folder: 'corefolder', out: 'corefolder' },
  { field: 'humanoid_PNGPath',   folder: 'humanoid',   out: 'humanoid' },
  { field: 'arts_PNGPath',       folder: 'arts',       out: 'arts',       meta: 'arts_metadata' },
  { field: 'designAlt_PNGPath',  folder: 'designAlt',  out: 'design_alt', meta: 'designAlt_metadata' },
  // 2026-08-02 追加。いずれも従来から DB 側で宣言されていたが解決対象に入っておらず、
  // 47 参照が画像インデックスへ載らないままだった作品固有のフィールド。
  { field: 'design_PNGName',     folder: 'design',     out: 'design' },
  { field: 'catalog_PNGName',    folder: 'catalog',    out: 'catalog' },
  { field: 'cardDesign_PNGName', folder: 'cardDesign', out: 'card_design' },
  { field: 'newYear_PNGPath',    folder: 'newYear',    out: 'new_year' },
  { field: 'weakening_PNGPath',  folder: 'weakening',  out: 'weakening' },
  { field: 'keycapper_PNGPath',  folder: 'keycapper',  out: 'keycapper' },
];

/** 宣言済みの追加画像フィールドにも、既存のPNG suffixとfolder規約を適用する。 */
function imageFieldSpecs(names = []) {
  const fields = new Map(IMAGE_FIELDS.map(field => [field.field, field]));
  for (const field of names) {
    const match = /^([A-Za-z0-9_-]+)_PNG(?:Name|Path)$/.exec(field);
    if (match && !fields.has(field)) fields.set(field, { field, folder: match[1] });
  }
  return [...fields.values()];
}

// フィールド名 → Images/<DB> 配下のフォルダヒント。
// _DBCrossLinkPath 解決時、参照先レコードにスキーマ (imagePathHints) を問い合わせられないため、
// 上の定義表から導出した対応表で代用する。
const IMAGE_FIELD_FOLDER_HINTS = Object.fromEntries(IMAGE_FIELDS.map(f => [f.field, f.folder]));

// 格納フォルダ名 → 出力カテゴリ名（レコード側 images.* のキーと同じ語彙）。
const IMAGE_FOLDER_TO_CATEGORY = {
  ...Object.fromEntries(IMAGE_FIELDS.map(f => [f.folder, f.out])),
  // 尻尾ユニットだけは IMAGE_FIELDS ではなく attr/tailsUnit 固定パスで解決するため個別に持つ。
  // ここが無いと、レコード側で images.tails_unit に載る同じ画像が image-index では null になる。
  'attr/tailsUnit': 'tails_unit',
};

/**
 * ディレクトリ走査で集めたフラットな画像パス配列を image-index 用のエントリ
 * （`{ path, category, width, height, long_edge_px, ... }`）へ変換する。
 * category の語彙はレコード側 images.* のキー（IMAGE_FIELDS の out）と同じものを使う。
 */
const toImageEntries = (paths) => buildImageEntries(paths, SUBMODULE, IMAGE_FOLDER_TO_CATEGORY);

// 宣言フィールド由来の出力キー（charId ディレクトリスキャン結果と区別して解決数を数えるため）
const DECLARED_IMAGE_OUT_KEYS = new Set([...IMAGE_FIELDS.map(f => f.out), 'tails_unit']);

/**
 * 参照値から既知の画像拡張子を取り除く。
 * 大半のフィールドは拡張子なしで宣言されるが、TailsUnit_PNGName や keycapper_PNGPath のように
 * 拡張子込みで格納されるものが混在する（db_type.json の $type が #PNGFileName のフィールド）。
 * resolveImagePath は「拡張子を除いたパス」を受ける契約なので、渡す前に一律で剥がす。
 */
function stripImageExt(name) {
  return name.replace(/\.(png|jpe?g|gif|webp|svg)$/i, '');
}

/** 未解決ログ用に、参照値を人間が追える短い文字列へ整形する */
function describeImageEntry(entry) {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object' && entry._DBCrossLinkPath) {
    const c = entry._DBCrossLinkPath;
    return `_DBCrossLinkPath(${c._Work ? c._Work + '/' : ''}${c._DB || '?'}:${c._IsoPath || '?'})`;
  }
  return JSON.stringify(entry);
}

/**
 * `_DBCrossLinkPath` wrapper（2026-07-11 addon-ai-tag 追加。他Work/他DBの画像を isoPath 経由で
 * 直接参照する仕組み）を解決する。creations-db/lib/data-common.js の
 * EnrichmentProcessor.resolveDbCrossLinkPathEntry() 相当の簡易版で、schema 側の imagePathHints
 * が引けないため IMAGE_FIELD_FOLDER_HINTS の固定表で folderHint を代用する。
 * @param {object} wrapper - `{ _DB, _Work?, _Field?, _IsoPath }`
 * @param {string} defaultFieldName - wrapper が出現したフィールド名（`_Field` 省略時の既定値）
 * @param {string} currentDirName - 参照元キャラクターの作品ディレクトリ名（`_Work` 省略時の既定値）
 * @returns {string|null} サブモジュール相対パス
 */
function resolveDbCrossLinkPath(wrapper, defaultFieldName, currentDirName) {
  if (!wrapper || typeof wrapper !== 'object') return null;
  const targetDB = typeof wrapper._DB === 'string' ? wrapper._DB.trim() : '';
  const isoPath = typeof wrapper._IsoPath === 'string' ? wrapper._IsoPath.trim() : '';
  if (!targetDB || !isoPath) return null;
  const targetWorkRaw = typeof wrapper._Work === 'string' ? wrapper._Work.trim() : '';
  const targetDirName = targetWorkRaw ? `Works_${targetWorkRaw}` : currentDirName;
  const targetField = (typeof wrapper._Field === 'string' && wrapper._Field.trim()) || defaultFieldName;
  const folderHint = IMAGE_FIELD_FOLDER_HINTS[targetField];
  if (!folderHint) return null; // 未知のフィールドは安全側で未解決のまま
  const targetDbImgBase = path.join(DATA_DIR, targetDirName, 'Images', `DB_${targetDB}`);
  return resolveImagePath(path.join(targetDbImgBase, folderHint, stripImageExt(isoPath)));
}

/**
 * Images.* 配列/単一要素（通常の文字列パス、または `_DBCrossLinkPath` wrapper）を解決する共通ヘルパー。
 * @param {unknown} entry - 配列要素または単一値
 * @param {string} baseDir - 文字列パス時に使う基準ディレクトリ（dbImagesBase/<folderHint>）
 * @param {string} fieldName - `_DBCrossLinkPath` の `_Field` 省略時の既定値
 * @param {string} currentDirName - `_DBCrossLinkPath` の `_Work` 省略時の既定値
 * @returns {string|null}
 */
function resolveImageArrayEntry(entry, baseDir, fieldName, currentDirName) {
  if (typeof entry === 'string') return resolveImagePath(path.join(baseDir, stripImageExt(entry)));
  if (entry && typeof entry === 'object' && entry._DBCrossLinkPath) {
    return resolveDbCrossLinkPath(entry._DBCrossLinkPath, fieldName, currentDirName);
  }
  return null;
}

/**
 * キャラクター JSON データ内の画像参照フィールドを読み取り、
 * サブモジュール相対パスのリストを返す。
 *
 * 返却オブジェクトのキー:
 *   DB_Primary / DB_SemiPrimary 等  charId ディレクトリスキャン結果 (corefolder 等)
 *   tails_unit                      TailsUnit[*].TailsUnit_PNGName (尻尾ユニット参考画像) — 2026-07-10 追加
 *   その他                          IMAGE_FIELDS の out（concept / concept_alt / corefolder / humanoid /
 *                                   arts / design_alt / design / catalog / card_design / new_year /
 *                                   weakening / keycapper）
 *
 * @param {string}   workDir     作品ディレクトリ（Works_Dir 解決後の絶対パス）
 * @param {string}   charId      レコードから導出した安定 ID
 * @param {object}   charData    キャラクターの原レコード
 * @param {string}   dbMetaKey   "#DB_Primary" 等
 * @param {Array}    unresolved  宣言はあるのに実ファイルへ辿り着けなかった参照の記録先
 *                               （{ field, value }。呼び出し側が作品・レコードの情報を付けて集約する）
 */
export function resolveCharacterImages(workDir, charId, charData, dbMetaKey, unresolved = []) {
  const images = {};
  // _DBCrossLinkPath の _Work 省略時に「自作品」として使う作品ディレクトリ名
  const dirName = path.basename(workDir);

  // --- 既存: charId ディレクトリスキャン (corefolder / humanoid 等の形態別画像) ---
  const imagesBase = path.join(workDir, 'Images');
  if (!fs.existsSync(imagesBase)) return images;

  // DB_Primary / DB_SemiPrimary / DB_Secondary / DB_SelfSecondary のそれぞれに
  // charId ディレクトリが存在することがある
  for (const dbImgDir of readdirSorted(imagesBase)) {
    if (!dbImgDir.isDirectory()) continue;
    const charImgDir = path.join(imagesBase, dbImgDir.name, charId);
    if (fs.existsSync(charImgDir)) {
      const correctPaths = [];
      collectImagesRaw(charImgDir).forEach(abs => {
        correctPaths.push(path.relative(SUBMODULE, abs).replace(/\\/g, '/'));
      });
      if (correctPaths.length > 0) {
        images[dbImgDir.name] = correctPaths;
      }
    }
  }

  // 各 DB は自前の画像ディレクトリを持つ（Images/DB_SelfSecondary/concept/ 等）ため、
  // *_PNGName / *_PNGPath はレコードが属する DB の配下で解決する。DB_Primary 決め打ちだと
  // 非 Primary DB のレコードが宣言した画像を取りこぼす（#DB_SelfSecondary / #DB_SemiPrimary の 16 件）。
  // 見つからないときに DB_Primary へフォールバックしてはいけない。他 DB の同名画像を誤って
  // 結び付ける危険があり、他 DB を参照する正規の手段は _DBCrossLinkPath wrapper の方である。
  const dbImagesBase = path.join(imagesBase, String(dbMetaKey).replace(/^#/, ''));

  // --- TailsUnit (複数): 尻尾ユニット参考画像 ---
  // TailsUnit[*].TailsUnit_PNGName → Images/<DB>/attr/tailsUnit/{name}.<ext>
  // charData.Images とは独立したトップレベルフィールドのため、下記の charImages 早期 return より前に解決する。
  // TailsUnit_PNGName は他の *_PNGName/*_PNGPath と異なり拡張子込みで格納されている (db_meta.json の
  // $type: "#PNGFileName|#Null" 準拠) が、stripImageExt が一律で剥がすため個別対応は不要。
  if (Array.isArray(charData.TailsUnit) && charData.TailsUnit.length > 0) {
    const tailsUnitPaths = [];
    for (const entry of charData.TailsUnit) {
      const name = (entry && typeof entry.TailsUnit_PNGName === 'string') ? entry.TailsUnit_PNGName : null;
      if (!name) continue;
      const resolved = resolveImagePath(path.join(dbImagesBase, 'attr/tailsUnit', stripImageExt(name)));
      if (resolved) tailsUnitPaths.push(resolved);
      else unresolved.push({ field: 'TailsUnit_PNGName', value: name });
    }
    if (tailsUnitPaths.length > 0) images.tails_unit = tailsUnitPaths;
  }

  // --- charData.Images の構造化フィールドから画像パスを解決 ---
  const charImages = charData.Images;
  if (!charImages || typeof charImages !== 'object') return images;

  // IMAGE_FIELDS の定義に沿って一律に解決する。
  // 形態フォルダ (corefolder/ 等) が charId の 1 階層上に挟まるフィールドは、上の charId
  // ディレクトリスキャンでは拾えないため、ここで構造化フィールドとして明示解決している。
  // パスは各フォルダ相対。../../DB_SemiPrimary/... など親ディレクトリ参照も path.join で正規化される。
  for (const { field, folder, out, meta } of IMAGE_FIELDS) {
    const baseDir = path.join(dbImagesBase, folder);

    // *_metadata が宣言されていればそちらを優先し、{ path, form, characters } 形式で出力する
    const metaValues = meta && Array.isArray(charImages[meta]) && charImages[meta].length > 0
      ? charImages[meta]
      : null;
    if (metaValues) {
      const entries = [];
      for (const m of metaValues) {
        const resolved = resolveImageArrayEntry(m?.path, baseDir, field, dirName);
        if (resolved) {
          entries.push({
            path: resolved,
            form: m?.form ?? null,
            characters: Array.isArray(m?.characters) ? m.characters : null,
          });
        } else {
          unresolved.push({ field: meta, value: describeImageEntry(m?.path) });
        }
      }
      if (entries.length > 0) images[out] = entries;
      continue;
    }

    const raw = charImages[field];
    if (raw === undefined || raw === null) continue;
    // db_type.json 上は単一値の *_PNGName でも、実データには配列が入る作品がある
    // (#Works_FLInvestigator78 #DB_PrimaryDealer は 2 キャラで共有する 1 枚を配列で宣言する)。
    // 型どおりの単一値しか受けないと、そうしたレコードの画像が黙って落ちる。
    const entries = Array.isArray(raw) ? raw : [raw];

    const paths = [];
    for (const entry of entries) {
      const resolved = resolveImageArrayEntry(entry, baseDir, field, dirName);
      if (resolved) paths.push(resolved);
      else unresolved.push({ field, value: describeImageEntry(entry) });
    }
    if (paths.length === 0) continue;
    // *_metadata を持つフィールドは、宣言が無い場合も同じ { path, form, characters } 形式へ揃える
    images[out] = meta ? paths.map(p => ({ path: p, form: null, characters: null })) : paths;
  }

  return images;
}

/**
 * 全DBの補完済みレコードから、実画像の許可・拒否を先に集計する。
 * 非推奨（フィールド・ファイルの判定が null、または作品・DB・カテゴリの AI_Optout: null）の画像も集め、
 * 戻り値の isDiscouraged() で代表参照の自動選定から外せるようにする。許否は変えない。
 */
export async function collectSourceImagePermissions(client, creationWorks, progressUnready, imagePolicy, artAppearances = new Map()) {
  const permissions = createImagePermissionIndex();
  const discouraged = new Set();
  const discourage = value => {
    const key = imagePolicy.canonicalAIImagePath(value);
    if (key) discouraged.add(key);
  };
  // 持ち主として登録する経路（Images 以外の部位図・TailsUnit・DB_Image を含む）は、許可と一緒に非推奨も登録する
  const addOwned = (image, policy) => {
    permissions.add(image, policy.allowed);
    if (policy.discouraged) discourage(image);
  };
  const globalType = readJSON(path.join(DATA_DIR, 'db_type.json'));
  for (const [workKey, top] of Object.entries(creationWorks)) {
    const dirName = top.Works_Dir || workKey.replace(/^#/, '');
    const workDir = path.join(DATA_DIR, dirName);
    if (!fs.existsSync(workDir)) continue;
    const dbDir = top.Works_Dir ? workDir : path.join(workDir, 'DataBases');
    const meta = readJSON(path.join(dbDir, 'db_meta.json'));
    const workType = readJSON(path.join(dbDir, 'db_type.json'));
    if (!meta || !workType) throw new Error(`画像権利のメタ・型を読めません: ${workKey}`);
    let formationCodes;
    let costumeCodes;
    filterCostumeOptouts({}, loadCostumeRows(workDir));
    const catalogDirs = new Set([dbDir, ...readdirSorted(workDir)
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && fs.existsSync(path.join(workDir, entry.name, 'db_meta.json')))
      .map(entry => path.join(workDir, entry.name))]);
    const catalogs = [...catalogDirs].map(directory => ({ directory, meta: readJSON(path.join(directory, 'db_meta.json')),
      type: readJSON(path.join(directory, 'db_type.json')) }));
    const entries = catalogs.flatMap(catalog => Object.entries(catalog.meta?.Databases ?? {})
      .filter(([key, value]) => /^#(DB|Ref|Loc)_/.test(key) && value && typeof value === 'object')
      .map(([key, value]) => [key, { ...value, DB_Layer: value.DB_Layer || path.basename(catalog.directory) }, catalog]));
    const sourcePath = (key, entry) => path.join(workDir,
      ...((entry.DB_Layer || 'DataBases') === dirName ? [] : [entry.DB_Layer || 'DataBases']),
      entry.DB_File || `${key.startsWith('#Ref_') ? 'ref_' : key.startsWith('#Loc_') ? 'trans_' : 'db_'}${key.replace(/^#(DB|Ref|Loc)_/, '')}.json`);
    const declaredFiles = new Set(entries.map(([key, entry]) => sourcePath(key, entry)));
    // メタに未登録のDBも拒否側で読む。同じ絵が別DBから参照されても許可に転ばせない。
    for (const directory of catalogDirs) {
      for (const filename of collectJsonFiles(directory)) {
        if (path.relative(directory, filename).split(path.sep).some(part => part.startsWith('.'))) continue;
        const match = path.basename(filename).match(/^(db|ref|trans)_(?!meta\.json$|type\.json$)(.+)\.json$/);
        if (!match || declaredFiles.has(filename)) continue;
        if (!Array.isArray(readJSON(filename))) continue;
        entries.push([`#${match[1] === 'ref' ? 'Ref' : match[1] === 'trans' ? 'Loc' : 'DB'}_${match[2]}`, {
          DB_Layer: path.dirname(filename) === workDir ? dirName : path.relative(workDir, path.dirname(filename)),
          DB_File: path.basename(filename), AI_Optout: true,
        }, { meta, type: null }]);
      }
    }
    for (const [dbKey, dbEntry, catalog] of entries) {
      const layer = dbEntry.DB_Layer || 'DataBases';
      const dbPath = sourcePath(dbKey, dbEntry);
      if (!fs.existsSync(dbPath)) continue;
      const raw = readJSON(dbPath);
      const records = Array.isArray(raw) ? applyCommons(raw, { ...catalog.meta, Databases: { [dbKey]: dbEntry } }, dbKey.replace(/^#(DB|Ref|Loc)_/, '')) : raw;
      if (!Array.isArray(records)) throw new Error(`画像権利のレコードを読めません: ${dbPath}`);
      const sharedType = readJSON(path.join(DATA_DIR, layer, 'db_type.json'));
      const imageFields = [globalType, workType, sharedType, catalog.type].flatMap(type =>
        type?.$DefType?.find(field => field.hashTag === 'Images')?.$type ?? [])
        .filter(field => field && typeof field === 'object');
      const imageRoot = top.Works_ImagesDir ? path.join(DATA_DIR, top.Works_ImagesDir) : path.join(workDir, 'Images');
      const base = path.join(imageRoot, dbKey.slice(1));
      // 部位図は種類名や番号を推定せず、同じDBのattr配下の実ファイル名で照合する。
      const attrDir = path.join(base, 'attr');
      const attrFiles = new Map();
      for (const filename of collectImagesRaw(attrDir)) {
        if (path.relative(attrDir, filename).split(path.sep).some(part => part.startsWith('.'))) continue;
        const name = stripImageExt(path.basename(filename));
        const matches = attrFiles.get(name) ?? [];
        matches.push(path.relative(SUBMODULE, filename).replace(/\\/g, '/'));
        attrFiles.set(name, matches);
      }
      if (typeof dbEntry.DB_Image === 'string') {
        const image = resolveImagePath(path.join(base, stripImageExt(dbEntry.DB_Image)));
        if (image) addOwned(image, getImageRecordPolicy(top, dbEntry, {}, progressUnready));
      }
      for (const [idx, record] of records.entries()) {
        if (!record || typeof record !== 'object') continue;
        imagePolicy.validateImageOptouts(record, imageFields);
        const policy = getImageRecordPolicy(top, dbEntry, record, progressUnready);
        const id = String(record.Num ?? record.ID ?? record.Id ?? record.id ?? record.Key ?? record.Code ?? record.Name_JP ?? record.Term_JP ?? record.Name ?? idx);
        if (record.Images_Appearance != null) {
          formationCodes ??= new Set(loadWorkDictionary(workDir, 'Formation').map(row => row.Formation));
          costumeCodes ??= new Set(loadCostumeRows(workDir).map(row => row.Costume));
          collectArtAppearance(record, { workKey, dbKey, id, base, dirName, imageFields, formationCodes, costumeCodes, policy }, artAppearances);
        }
        const images = resolveCharacterImages(workDir, id, record, dbKey);
        for (const [key, values] of Object.entries(images)) {
          if (key !== dbKey.slice(1) && key !== 'tails_unit') continue;
          for (const value of values) addOwned(typeof value === 'string' ? value : value.path, policy);
        }
        if (Array.isArray(record.AppearanceDetail)) {
          for (const detail of record.AppearanceDetail) {
            if (typeof detail?.img_PNGName !== 'string') continue;
            const matches = attrFiles.get(stripImageExt(detail.img_PNGName)) ?? [];
            if (matches.length > 1) throw new Error(`部位図の実ファイル名が曖昧です: ${dbPath} / ${detail.img_PNGName}`);
            for (const image of matches) addOwned(image, policy);
          }
        }
        for (const { field, folder, meta: metadata } of imageFieldSpecs([...imageFields.map(field => field.hashTag), ...Object.keys(record.Images ?? {})])) {
          const raw = record.Images?.[field];
          const values = [...(Array.isArray(raw) ? raw : raw == null ? [] : [raw]),
            ...(Array.isArray(record.Images?.[metadata]) ? record.Images[metadata].map(item => item?.path) : [])];
          for (const value of values) {
            const resolved = resolveImageArrayEntry(value, path.join(base, folder), field, path.basename(workDir));
            if (!resolved) continue;
            // true＝除外、null＝非推奨（AI_Optout: null・AI 生成・進捗の印）、false＝通常
            const optout = imagePolicy.resolveAssetAIOptout(record, imageFields, field, value);
            const optedOut = optout === true;
            // 別DBへの参照だけでは参照先の許諾を立証しない。参照先自身の宣言を必要とする。
            const owned = typeof value === 'string' && resolved.startsWith(path.relative(SUBMODULE, base).replace(/\\/g, '/') + '/');
            // 非推奨はどの参照元からでも同じ実画像へ効かせる（Worker の discouraged と同じ規則）。上位の null は持ち主の画像だけ
            if (optout === null || (owned && policy.discouraged)) discourage(resolved);
            if (owned) permissions.add(resolved, policy.allowed && !optedOut);
            // 参照元からの拒否は権利軸だけ伝える。充填軸（Progress の AI_Unready）は持ち主の判定に任せる。
            else if (optedOut || !getImageRecordPolicy(top, dbEntry, record, null).allowed) permissions.add(resolved, false);
          }
        }
      }
    }
  }
  return { ...permissions, isDiscouraged: value => discouraged.has(imagePolicy.canonicalAIImagePath(value)) };
}

/** 原レコード中の画像参照にも同じ許可集合を適用し、除外指定に残るパスを出力しない。 */
export function filterRecordImageData(record, workDir, dbKey, permitted, costumeRows = [], imageRoot = path.join(workDir, 'Images')) {
  record = filterCostumeOptouts(record, costumeRows);
  const { Images_AIOptout, Images_Appearance, ...result } = record;
  if (record.Images && typeof record.Images === 'object') {
    result.Images = {};
    const base = path.join(imageRoot, dbKey.slice(1));
    for (const { field, folder, meta } of imageFieldSpecs(Object.keys(record.Images))) {
      const allowed = value => {
        const resolved = resolveImageArrayEntry(value, path.join(base, folder), field, path.basename(workDir));
        return resolved !== null && permitted(resolved);
      };
      const raw = record.Images[field];
      if (raw !== undefined) result.Images[field] = Array.isArray(raw) ? raw.filter(allowed) : allowed(raw) ? raw : null;
      if (meta && Array.isArray(record.Images[meta])) result.Images[meta] = record.Images[meta].filter(item => allowed(item?.path));
    }
  }
  if (record.AIHints) result.AIHints = filterAIImageReferences(record.AIHints, permitted);
  return result;
}

/** 作品辞書の宣言から、分割・サブディレクトリを含む実ファイルを読む。 */
function loadWorkDictionary(workDir, field) {
  const directory = path.join(workDir, 'Dictionaries');
  const catalog = readJSON(path.join(directory, 'db_meta.json'));
  const definitions = Object.entries(catalog?.Dictionaries ?? {}).filter(([key, value]) => value?.keyField === field || key === `#Dict_${field}`);
  const files = definitions.length ? definitions.map(([key, value]) => value.dictFile || `dict_${key.replace(/^#Dict_/, '')}.json`) : [`dict_${field}.json`];
  return files.flatMap(filename => {
    const full = path.resolve(directory, filename);
    if (!full.startsWith(`${path.resolve(directory)}${path.sep}`)) throw new Error(`${field}辞書のパスが不正です`);
    if (!fs.existsSync(full) && !definitions.length) return [];
    const rows = readJSON(full);
    if (!Array.isArray(rows)) throw new Error(`${field}辞書を読めません: ${full}`);
    return rows;
  });
}

// ---------------------------------------------------------------------------
/** 衣装の権利指定を原本の値で返す。 */
export function loadCostumeRows(workDir) { return loadWorkDictionary(workDir, 'Costume'); }

const APPEARANCE_ROW_KEYS = ['value', 'Formation', 'Costume', 'ReferenceOnly'];

/** 辞書コードの指定を検証する。キー無し（未確認）と null（共通）は常に妥当。 */
const isAppearanceCode = (row, name, codes) =>
  !Object.hasOwn(row, name) || row[name] === null || (typeof row[name] === 'string' && codes.has(row[name]));

/**
 * 同じ実画像での登場を本人のレコードから収集する。画像の許可表には書き込まない。
 * Formation / Costume は辞書コード＝確認済み、null＝共通、キー無し＝未確認として区別して持つ（Issue #63）。
 */
function collectArtAppearance(record, ctx, index) {
  const table = record.Images_Appearance;
  const invalid = () => new Error(`Images_Appearance の指定が不正です: ${ctx.workKey}/${ctx.dbKey}/${ctx.id}`);
  if (typeof table !== 'object' || Array.isArray(table)) throw invalid();
  for (const [field, rows] of Object.entries(table)) {
    const spec = imageFieldSpecs([field]).find(entry => entry.field === field);
    if (!spec || !ctx.dbKey.startsWith('#DB_') || !ctx.imageFields.some(def => def.hashTag === field)
        || !Object.hasOwn(record.Images ?? {}, field) || !Array.isArray(rows)) throw invalid();
    const originals = [record.Images?.[field]].flat();
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Object.keys(row).some(key => !APPEARANCE_ROW_KEYS.includes(key))
          || !row.value || (typeof row.value !== 'string' && !row.value._DBCrossLinkPath)
          || !originals.some(value => isDeepStrictEqual(value, row.value))
          || !isAppearanceCode(row, 'Formation', ctx.formationCodes) || !isAppearanceCode(row, 'Costume', ctx.costumeCodes)
          || (Object.hasOwn(row, 'ReferenceOnly') && typeof row.ReferenceOnly !== 'boolean')) throw invalid();
      const resolved = resolveImageArrayEntry(row.value, path.join(ctx.base, spec.folder), field, ctx.dirName);
      if (!resolved) throw invalid();
      if (!ctx.policy.allowed) continue;
      if (!index.has(resolved)) index.set(resolved, new Map());
      const owners = index.get(resolved);
      const key = JSON.stringify([ctx.workKey, ctx.dbKey, ctx.id]);
      if (!owners.has(key)) owners.set(key, { workKey: ctx.workKey, id: ctx.id, forms: new Set(), costumes: new Set(), referenceOnly: false });
      const owner = owners.get(key);
      // undefined は未確認、null は共通。両者を同じ値へ潰さない。
      owner.forms.add(Object.hasOwn(row, 'Formation') ? row.Formation : undefined);
      owner.costumes.add(Object.hasOwn(row, 'Costume') ? row.Costume : undefined);
      if (row.ReferenceOnly === true) owner.referenceOnly = true;
    }
  }
}

/**
 * 許可済みの画像（arts / design_alt / new_year 等）に本人の形態・衣装・参考用区分と同一作品の登場IDを投影する。
 * 対応表に無い画像は従来形式（文字列 or { path, ... }）を保ち、対応表にある文字列は { path, ... } へ広げる。
 * 共通指定は form_common / costume_common で示す。
 */
export function projectArtAppearances(arts, index, workKey, dbKey, id) {
  return arts.map(art => {
    const owners = index.get(typeof art === 'string' ? art : art.path);
    const owner = owners?.get(JSON.stringify([workKey, dbKey, id]));
    if (!owner) return art;
    if (typeof art === 'string') art = { path: art };
    const characters = new Set([...owners.values()].filter(entry => entry.workKey === workKey).map(entry => entry.id));
    const forms = [...owner.forms].filter(form => typeof form === 'string').sort();
    const costumes = [...owner.costumes].filter(costume => typeof costume === 'string').sort();
    return { ...art, form: forms.length === 1 ? forms[0] : null,
      ...(forms.length > 1 ? { forms } : {}),
      ...(owner.forms.has(null) ? { form_common: true } : {}),
      ...(costumes.length === 1 ? { costume: costumes[0] } : costumes.length > 1 ? { costumes } : {}),
      ...(owner.costumes.has(null) ? { costume_common: true } : {}),
      ...(owner.referenceOnly ? { reference_only: true } : {}),
      characters: [...characters].sort() };
  });
}

// ロールプレイプロンプトのパス解決ヘルパー
// ---------------------------------------------------------------------------

/** dir 以下を再帰スキャンして `roleplay-prompt-*.md` に一致するファイルの絶対パスを収集する（被覆診断用） */
function collectRoleplayPromptFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of readdirSorted(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectRoleplayPromptFiles(full));
    } else if (/^roleplay-prompt-.*\.md$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** dir 以下を再帰スキャンして name と完全一致する最初のファイル絶対パスを返す（見つからなければ null） */
function findFileByName(dir, name) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of readdirSorted(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileByName(full, name);
      if (found) return found;
    } else if (entry.name === name) {
      return full;
    }
  }
  return null;
}

/**
 * キャラクターのロールプレイプロンプト Markdown（上流 tools/build-roleplay-prompts.mjs 生成物）を
 * 解決し、サブモジュール相対パスを返す。本文は埋め込まず**パス参照のみ**とする（画像と同じ流儀。
 * 生成物は再生成可能なので二重保持を避ける）。本文を学習へ供するか否かは、呼び出し側が
 * レコードの ai_training ゲートで最終判断する（allowed のみ manifest-training に載せる）。
 *
 * 上流の出力パスは resolveIndexPathRoles(work, db) の宣言的判定に従い、
 *   通常:            RoleplayPrompts/DB_<Db>/roleplay-prompt-<link値>.md
 *   先頭≠link要素:   RoleplayPrompts/DB_<Db>/<先頭値>/roleplay-prompt-<link値>.md（例: FLInvestigator78）
 * となる。この規約をここで再実装すると上流と二重管理になり必ず食い違う（policy.js と同じ設計思想）。
 * そのため DB_<Db>/ 以下を**再帰スキャン**し `roleplay-prompt-<charId>.md` を名前一致で拾う。
 *
 * NumberTales は charId == Num == ファイル名の link 値なので完全一致する。charId が link 値と
 * 異なる作品（FLInvestigator78 は top-level Num/ID を持たず charId が配列 index に落ちる）では
 * 単に「未マッチ＝未添付」となり安全側（載せない）に倒れる。該当作品はいずれも AI 学習不許可のため
 * 実害はない（manifest.jsonl から抜けるだけ）。
 *
 * @param {string} workDir    作品ディレクトリ（Works_Dir 解決後の絶対パス）
 * @param {string} dbMetaKey  "#DB_Primary" 等
 * @param {string} charId     レコードから導出した安定 ID
 * @returns {{ path: string }|null}
 */
function resolveRoleplayPrompt(workDir, dbMetaKey, charId) {
  const dbDirName = String(dbMetaKey).replace(/^#/, ''); // "#DB_Primary" → "DB_Primary"
  const baseDir = path.join(workDir, ROLEPLAY_PROMPTS_DIR, dbDirName);
  const hit = findFileByName(baseDir, `roleplay-prompt-${charId}.md`);
  if (!hit) return null;
  return { path: path.relative(SUBMODULE, hit).replace(/\\/g, '/') };
}

/** ファイルの絶対パスを再帰収集 */
function collectImagesRaw(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of readdirSorted(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectImagesRaw(full));
    } else if (entry.isFile() && IMAGE_EXTS.has(path.extname(entry.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(e => { console.error('[build] FATAL:', e); process.exit(1); });
}
