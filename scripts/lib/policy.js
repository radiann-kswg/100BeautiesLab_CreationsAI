/**
 * AI 学習利用ポリシーの判定層。
 *
 * 以下フラグを参照し、粗度に応じた別々のレイヤーで AI 学習・生成への利用可否を判定する。
 *
 *  「作品」レイヤー——トップレベル data/db_meta.json 内の CreationWorks["#Works_X"]
 *    Works_Hidden: true  → 作品全体が非公開 → allowed: false
 *
 *  「DB」レイヤー——作品の DataBases/db_meta.json 内の Databases["#DB_X"]
 *    DB_Hidden:  true  → DB 全体が非公開 → allowed: false
 *    AI_Optout:  true  → AI 学習・生成を抑止 → allowed: false
 *    AI_Optout:  null  → 非推奨。利用は許可し、discouraged: true を付ける（代表参照の自動選定から外す）
 *    エントリなし  → 保守的フォールバック → allowed: false
 *
 *  「二次創作カテゴリ」レイヤー——Databases["#DB_X"]._Secondaries[*]
 *    AI_Optout:  true  → 該当カテゴリのレコードを抑止 → allowed: false
 *    AI_Optout:  null  → 該当カテゴリのレコードを非推奨にする（discouraged: true）
 *
 *  層の合成は Strong Kleene の or（true＝除外 ＞ null＝非推奨 ＞ false＝通常）。
 *
 *  「キャラクター」レイヤー——個別キャラクターレコード直下
 *    isPrivate:  true  → レコード単位で非公開 → allowed: false
 *    Progress    → $EnumDef_Progress で AI_Unready と宣言された値なら allowed: false
 *
 * **AI_Optout（権利軸）と AI_Unready（充填軸）は別物**。前者は「権利上 AI 学習へ供してはならない」
 * という表明で、後者は「制作が進んでおらず AI 学習へ供する内容が無い」という状態にすぎない。
 * AI_Unready: false は AI 学習の許諾を意味しない。権利上の可否を表明するのは AI_Optout のみ。
 *
 * 判定の正典は上流 creations-db 側にある。本モジュールは db_meta.json の宣言を読むだけで、
 * Progress の語彙リスト等をここに持たない（上流とうちで二重実装すると必ず食い違うため）。
 *
 * 詳細は上流リポジトリ docs/api-sw-spec.md §5.5 を参照。
 */

export const AI_TRAINING_DISALLOWED_WORKS_HIDDEN =
  'Works_Hidden: true is set in db_meta.json for this work. The entire work is non-public and opted out of AI training/generation use.';
export const AI_TRAINING_DISALLOWED_DB_HIDDEN =
  'DB_Hidden: true is set in db_meta.json for this DB. This DB is non-public and opted out of AI training/generation use.';
export const AI_TRAINING_DISALLOWED_REASON =
  'AI_Optout: true is set in db_meta.json for this DB. This DB is opted out of AI training/generation use.';
export const AI_TRAINING_DISALLOWED_NO_META_REASON =
  'No Databases entry found in db_meta.json for this DB key. Treating as opted out (conservative fallback).';
export const AI_TRAINING_DISALLOWED_IS_PRIVATE =
  'isPrivate: true is set on this character record. This record is non-public and opted out of AI training/generation use.';
export const AI_TRAINING_DISALLOWED_SECONDARY_CATEGORY =
  'AI_Optout: true is set in _Secondaries category for this record\'s sec_SeriesTitle. This record is opted out of AI training/generation use.';
export const AI_TRAINING_DISCOURAGED_REASON =
  'AI_Optout: null (non-recommended) is set for this work, DB or _Secondaries category. Usable for AI training/generation, '
  + 'but excluded from automatic official-design reference selection (preferred_reference_images).';
export const AI_TRAINING_ALLOWED_REASON =
  'AI_Optout / DB_Hidden / Works_Hidden are not set for this DB. This DB is opted in for AI training/generation use.';

/**
 * Progress による除外理由。AI_Optout（権利軸）と読み違えられないよう、
 * 権利上の opt-out ではないことを理由文自体に明記する。
 */
export function aiTrainingDisallowedProgressUnready(progress) {
  return `Progress: ${JSON.stringify(progress)} is declared AI_Unready in $EnumDef_Progress `
    + '(creation not advanced enough to provide content, or a secondary-work progress state). '
    + 'This is NOT a rights-based opt-out: rights are expressed only by AI_Optout.';
}

/** Strong Kleene の or。true（除外）が最優先、次に null（非推奨）、どちらも無ければ false。 */
const orOptout = (left, right) => (left === true || right === true ? true : left === null || right === null ? null : false);

/** 許可済みのポリシーを非推奨へ寄せる。不許可・既に非推奨ならそのまま返す。 */
export const discourage = policy => (policy.allowed && !policy.discouraged
  ? { allowed: true, discouraged: true, reason: AI_TRAINING_DISCOURAGED_REASON } : policy);

/** 直接読み込みで継承を落とすと許諾判定が変わるフィールド */
const COMMONS_SUPPLIED_POLICY_FIELDS = ['Progress', 'isPrivate', 'AI_TextRP_Allowed', 'AI_Optout', 'Images_AIOptout'];

/**
 * _Secondaries の各カテゴリが持つ AI_Optout を集約して返す。
 * sec_SeriesTitle → true（除外）/ null（非推奨）のマップと、null タイトルのデフォルト値を返す。
 * 同じタイトルに複数のカテゴリがあれば orOptout で合成する（除外が勝つ）。
 *
 * 注: 上流は b2fd210 でこの判定を sec_SeriesTitle 単独キーから 3 軸マッチャ
 * (sec_SeriesTitle / sec_Category / sec_DesignedBy) へ作り替えている。本実装は旧方式のままで、
 * 「AI_Optout: true のカテゴリ」と「sec_SeriesTitle: null だが sec_Category を持つ opt-in カテゴリ」が
 * 同一 DB に共存すると誤判定する。現行データでは共存しないため出力は上流と一致する。
 * 移植する場合の参照元: creations-db/tools/patch-aihints.mjs の findSecondaryDef()。
 *
 * null（非推奨）は除外と違って安全側に広げる理由が無いので、タイトル以外の条件を持つカテゴリの null は
 * ここで集約しない。その一致は getImageRecordPolicy() の 3 軸マッチャだけが判定する。
 * ponytail: テキスト側の ai_training.discouraged には条件付きカテゴリの null が載らない（画像の代表参照からは外れる）。
 * 必要になったらテキスト側も 3 軸マッチャへ移す。
 *
 * @param {object|null} dbEntry  DataBases/db_meta.json の Databases["#DB_X"] エントリ
 * @returns {{ map: Map<string,true|null>, defaultOptout: boolean|null }}
 */
const OTHER_SECONDARY_CONDITIONS = ['SecondarySeriesTitle', 'SecondarySeriesTitle_EN', 'sec_Category', 'SecondaryCategory', 'sec_DesignedBy', 'SecondaryDesignedBy'];

export function buildSecondaryOptoutMap(dbEntry) {
  const map = new Map();
  let defaultOptout = false;
  for (const sec of (dbEntry?._Secondaries ?? [])) {
    if (sec.AI_Optout !== true && sec.AI_Optout !== null) continue;
    if (sec.AI_Optout === null && OTHER_SECONDARY_CONDITIONS.some(key => [sec[key] ?? []].flat().length)) continue;
    if (sec.sec_SeriesTitle != null) {
      map.set(sec.sec_SeriesTitle, orOptout(map.get(sec.sec_SeriesTitle), sec.AI_Optout));
    } else {
      defaultOptout = orOptout(defaultOptout, sec.AI_Optout);
    }
  }
  return { map, defaultOptout };
}

/**
 * $EnumDef_Progress から「AI 学習へ供する内容が無い」Progress 値の集合を導出する。
 *
 * 解決順は上流 (creations-db) の設計に従う:
 *   ① AI_Unready が boolean で宣言されていればそれを使う
 *   ② 未宣言なら isForSecondary === true をフォールバックとして使う
 * isForSecondary は true / false / null の 3 値を取るため、厳密に === true で判定する。
 *
 * どちらの網にもかからないエントリがあれば **例外を投げる**。黙って許可側へ落ちるのは
 * 同意に関わる判定として最悪の失敗であり、上流も 455cc8b 以前に #Progress_Archived で
 * 同じ穴を踏んでいる。新しい進捗段階が増えたら、宣言するまでビルドを止める。
 *
 * @param {object} globalMeta  トップレベル data/db_meta.json の内容
 * @returns {{ values: Set<string>, explicit: number, fallback: number }}
 */
export function buildProgressUnreadySet(globalMeta) {
  const enumDef = globalMeta?.General?.$VarsDef?.$EnumDef_Progress;
  if (!enumDef || typeof enumDef !== 'object') {
    throw new Error(
      'AI 学習ポリシー: data/db_meta.json の General.$VarsDef.$EnumDef_Progress を読めませんでした。'
      + ' Progress ゲートを評価できないため中断します（読めないまま許可するのは危険なため）。'
    );
  }

  const values = new Set();
  const uncovered = [];
  let explicit = 0;
  let fallback = 0;

  for (const [key, entry] of Object.entries(enumDef)) {
    if (!entry || typeof entry !== 'object') continue;

    let unready;
    if (typeof entry.AI_Unready === 'boolean') {
      unready = entry.AI_Unready;
      explicit++;
    } else if (entry.isForSecondary === true) {
      unready = true;
      fallback++;
    } else {
      uncovered.push(key);
      continue;
    }

    if (unready && entry.Progress != null) values.add(entry.Progress);
  }

  if (uncovered.length > 0) {
    throw new Error(
      `AI 学習ポリシー: $EnumDef_Progress の ${uncovered.join(', ')} が AI_Unready を boolean で宣言しておらず、`
      + ' isForSecondary === true でもありません。どちらの網にもかからない値は黙って許可側へ落ちるため中断します。'
      + ' 上流の data/db_meta.json で AI_Unready を宣言してください。'
    );
  }

  return { values, explicit, fallback };
}

/**
 * 直接読み込みパス（_Commons 継承が適用されない）で処理してよい DB かを検証する。
 *
 * client.getRecords({ applyCommons: true }) を経由しない経路では _Commons が展開されないため、
 * _Commons が Progress や isPrivate を供給している DB を直接読むと、継承前の値でポリシーを
 * 判定してしまい誤って許可しうる。該当したら例外を投げる。
 *
 * @param {object|null} dbEntry  Databases["#DB_X"] エントリ
 * @param {string}      context  エラーメッセージに含める識別子（"作品 / DB" 等）
 */
export function assertDirectReadSafe(dbEntry, context) {
  const pools = [['_Commons', dbEntry?._Commons]];
  for (const [i, sec] of (dbEntry?._Secondaries ?? []).entries()) {
    pools.push([`_Secondaries[${i}]._Commons`, sec?._Commons]);
  }
  for (const [where, commons] of pools) {
    if (!commons || typeof commons !== 'object') continue;
    for (const field of COMMONS_SUPPLIED_POLICY_FIELDS) {
      if (commons[field] !== undefined) {
        throw new Error(
          `AI 学習ポリシー: ${context} は直接読み込みパスで処理されますが、${where}.${field} が宣言されています。`
          + ' このパスでは _Commons 継承が適用されないため、継承前の値で判定して誤って許可する恐れがあります。'
        );
      }
    }
  }
}

/**
 * DB 層のポリシーを返す。Works_Hidden → エントリなし → DB_Hidden → AI_Optout の順に判定。
 *
 * @param {boolean}     worksHidden  トップレベル db_meta.json の Works_Hidden 値
 * @param {object|null} dbEntry      DataBases/db_meta.json の Databases["#DB_X"] エントリ
 * @returns {{ allowed: boolean, reason: string }}
 */
export function getAITrainingPolicy(worksHidden, dbEntry) {
  // 1. 作品全体が非公開
  if (worksHidden) {
    return { allowed: false, reason: AI_TRAINING_DISALLOWED_WORKS_HIDDEN };
  }

  // 2. db_meta にエントリがない場合は保守的に disallowed 扱い
  if (!dbEntry || typeof dbEntry !== 'object') {
    return { allowed: false, reason: AI_TRAINING_DISALLOWED_NO_META_REASON };
  }

  // 3. DB 単位の非公開フラグ
  if (dbEntry.DB_Hidden === true) {
    return { allowed: false, reason: AI_TRAINING_DISALLOWED_DB_HIDDEN };
  }

  // 4. AI 学習オプトアウトフラグ
  if (dbEntry.AI_Optout === true) {
    return { allowed: false, reason: AI_TRAINING_DISALLOWED_REASON };
  }

  // 5. 非推奨（null）は利用を許可し、代表参照の自動選定から外す印だけを付ける
  if (dbEntry.AI_Optout === null) {
    return { allowed: true, discouraged: true, reason: AI_TRAINING_DISCOURAGED_REASON };
  }

  return { allowed: true, reason: AI_TRAINING_ALLOWED_REASON };
}

/**
 * キャラクターレコード層のポリシーを返す。
 * isPrivate → _Secondaries カテゴリ別 AI_Optout → Progress の AI_Unready の順に適用する。
 *
 * charData は **_Commons 継承済み**である必要がある。Progress も isPrivate も _Commons から
 * 供給されうるため（例: #DB_Primary._Commons.Progress = "notProceeded"、#DB_Secondary の
 * 31 件が _Secondaries[*]._Commons から archived を継承）、継承前のレコードを渡すと取りこぼす。
 *
 * @param {{ allowed: boolean, reason: string }} dbPolicy  DB 層ポリシー
 * @param {object}  charData  キャラクターレコード（_Commons 継承済み）
 * @param {{ map: Map<string,true|null>, defaultOptout: boolean|null }|null} secondaryOptout
 * @param {Set<string>|null} progressUnready  buildProgressUnreadySet().values
 * @returns {{ allowed: boolean, discouraged?: true, reason: string }}
 */
export function getCharacterAIPolicy(dbPolicy, charData, secondaryOptout = null, progressUnready = null) {
  if (charData && charData.isPrivate === true) {
    return { allowed: false, reason: AI_TRAINING_DISALLOWED_IS_PRIVATE };
  }
  if (charData?.AI_Optout === true) {
    return { allowed: false, reason: 'AI_Optout: true is set on this character record.' };
  }
  let categoryOptout = false;
  if (dbPolicy.allowed && secondaryOptout) {
    const { map, defaultOptout } = secondaryOptout;
    const seriesTitle = charData?.sec_SeriesTitle ?? null;
    categoryOptout = seriesTitle == null ? defaultOptout : map.has(seriesTitle) ? map.get(seriesTitle) : false;
    if (categoryOptout === true) {
      return { allowed: false, reason: AI_TRAINING_DISALLOWED_SECONDARY_CATEGORY };
    }
  }
  if (dbPolicy.allowed && progressUnready) {
    // Progress を持たないレコード（共通資料の語彙・種族等）にはゲートを適用しない
    const progress = charData?.Progress;
    if (progress != null && progressUnready.has(progress)) {
      return { allowed: false, reason: aiTrainingDisallowedProgressUnready(progress) };
    }
  }
  return categoryOptout === null ? discourage(dbPolicy) : dbPolicy;
}

/** 画像は壊れた権利メタを許可せず、カテゴリの追加条件・既定拒否も確認する。 */
export function getImageRecordPolicy(top, dbEntry, record, progressUnready) {
  const secondary = dbEntry?._Secondaries;
  if (secondary != null && !Array.isArray(secondary)) throw new Error('_Secondaries は配列が必要です');
  for (const target of [top, dbEntry, record, ...(secondary ?? [])]) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) throw new Error('画像権利メタが不正です');
    for (const field of ['Works_Hidden', 'DB_Hidden', 'isPrivate', 'AI_Optout']) {
      // AI_Optout の null（非推奨）は作品・DB・カテゴリだけに許す。レコードは boolean のみ
      const specified = field === 'AI_Optout'
        ? Object.hasOwn(target, field) && (target === record || target[field] !== null) : target[field] != null;
      if (specified && typeof target[field] !== 'boolean') throw new Error(`${field} は boolean が必要です`);
    }
  }
  let result = getCharacterAIPolicy(getAITrainingPolicy(top.Works_Hidden === true || top.AI_Optout === true, dbEntry),
    record, buildSecondaryOptoutMap(dbEntry), progressUnready);
  if (top.AI_Optout === null) result = discourage(result);
  if (!result.allowed || !secondary?.length) return result;
  const axes = [['sec_SeriesTitle', 'SecondarySeriesTitle', 'SecondarySeriesTitle_EN'],
    ['sec_Category', 'SecondaryCategory'], ['sec_DesignedBy', 'SecondaryDesignedBy']];
  const value = (entry, keys) => keys.map(key => entry[key]).find(v => v != null);
  const list = v => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String).filter(Boolean);
  const conditions = def => axes.map(keys => list(def[keys.find(key => Object.hasOwn(def, key))]));
  const specific = secondary.filter(def => conditions(def).some(values => values.length));
  const matches = specific.filter(def => {
    const criteria = conditions(def);
    return criteria.every((expected, i) => {
      const actual = list(value(record, axes[i].slice(0, 2)));
      return !expected.length || (i > 0 && criteria[0].length && !actual.length)
        || expected.every(item => actual.includes(item));
    });
  });
  const selected = matches.length ? matches : secondary.filter(def => conditions(def).every(values => !values.length));
  const categoryOptout = selected.reduce((value, def) => orOptout(value, def.AI_Optout), false);
  if (categoryOptout === true) return { allowed: false, reason: AI_TRAINING_DISALLOWED_SECONDARY_CATEGORY };
  return categoryOptout === null ? discourage(result) : result;
}

/**
 * 画像入力・デザイン模倣・追加学習を含まないテキスト RP 推論の許諾。
 * charData は既存 client の _Commons / _Secondaries 補完後の値を渡す。
 * AI_Optout / AI_Unready / isOwner から別用途の許可を推定しない。
 */
export function getTextRPInferencePolicy(worksHidden, dbEntry, charData) {
  const result = (status, reason) => ({ status, allowed: status === 'allowed', reason });
  if (worksHidden === true || dbEntry?.DB_Hidden === true || charData?.isPrivate === true) {
    return result('denied', 'Non-public work, DB or record; text RP inference is disabled.');
  }
  if (!dbEntry || typeof dbEntry !== 'object' || Array.isArray(dbEntry)) {
    return result('unknown', 'No DB metadata; text RP inference permission cannot be established.');
  }
  const permission = charData?.AI_TextRP_Allowed;
  if (permission === true) {
    return result('allowed', 'AI_TextRP_Allowed: true after Commons inheritance; text-only RP inference, not training.');
  }
  if (permission === false) {
    return result('denied', 'AI_TextRP_Allowed: false after Commons inheritance.');
  }
  return result('unknown', permission == null
    ? 'AI_TextRP_Allowed is unspecified; confirmation and an explicit per-record permission are required.'
    : 'AI_TextRP_Allowed has an invalid type; text RP inference is disabled.');
}

/**
 * 上流の内容ポリシー（creations-db/data/ai_content_policy.json。ガイドラインの違反行為・OK/NG リストの
 * 機械可読ミラー）を、利用側向けの注記と作品別の引き当てを添えて返す。
 *
 * 段階の解釈（禁止 / 要許可）は上流の Levels[*].AI_Content だけを使い、ここでは線引きを持たない。
 * 上流に宣言が無い（宣言を持たない古い addon-ai-tag を pin している）ときは null。
 * 宣言があるのに形が崩れているとき（未知の段階・AI_Content、列数の不一致、存在しない列を指す作品）は、
 * 禁止を黙って落とさないよう例外にする。
 */
const CONTENT_CLASSES = new Set(['notRestricted', 'permitRequired', 'prohibited']);

export function buildContentPolicySummary(upstream, sourceCommit) {
  if (upstream == null) return null;
  const { Levels, ViolationIntro, Violations, Groups, Items, Notes, Works, Source } = upstream;
  if (![Violations, Groups, Items, Notes].every(Array.isArray) || !Levels || !Works) {
    throw new Error('ai_content_policy.json has an unexpected shape; refusing to drop content restrictions silently.');
  }
  const fail = why => { throw new Error(`ai_content_policy.json ${why}; refusing to drop content restrictions silently.`); };
  // 全セルを先に分類する。未知の段階や AI_Content は、一覧から黙って落とさず例外にする
  const classes = Items.map(item => {
    if (!Array.isArray(item?.Levels) || item.Levels.length !== Groups.length) {
      fail(`item "${item?.Label_JP}" has Levels that do not match Groups`);
    }
    return item.Levels.map(level => {
      if (level === null) return 'seeNotes';
      const content = Object.hasOwn(Levels, level) ? Levels[level]?.AI_Content : undefined;
      if (!CONTENT_CLASSES.has(content)) fail(`item "${item.Label_JP}" uses level "${level}" without a known AI_Content`);
      return content;
    });
  });
  for (const [workKey, group] of Object.entries(Works)) {
    if (!Groups[group]) fail(`work ${workKey} points to a missing group ${group}`);
  }
  const normalizeRef = ref => ref.replace(/[′’]$/, "'");
  const refs = new Set(Notes.map(note => normalizeRef(note.Ref)));
  // 古い固定データには注釈参照の配列が無いので、当時の原文から番号だけを復元する。
  const noteRefs = (declared, raw = '') => {
    const found = declared ?? (raw ?? '').match(/※\d+['′’]?/g) ?? [];
    if (!Array.isArray(found) || found.some(ref => typeof ref !== 'string' || !refs.has(normalizeRef(ref)))) {
      fail('contains an invalid or missing note reference');
    }
    return [...new Set(found.map(normalizeRef))];
  };
  const details = ({ Detail_JP, Detail_EN }) => {
    if (Boolean(Detail_JP) !== Boolean(Detail_EN)) fail('contains a detail with no translation');
    return Detail_JP ? { detail_ja: Detail_JP, detail_en: Detail_EN } : {};
  };
  const labels = (group, wanted) => Items
    .filter((_, i) => classes[i][group] === wanted)
    .map(item => ({ label_ja: item.Label_JP, label_en: item.Label_EN, raw: item.Raw?.[group] ?? null }));
  const groups = Groups.map((group, index) => ({
    group_ja: group.Label_JP,
    group_en: group.Label_EN,
    group_note_refs: noteRefs(group.NoteRefs, group.Label_JP),
    prohibited: labels(index, 'prohibited'),
    permit_required: labels(index, 'permitRequired'),
    see_notes: labels(index, 'seeNotes'),
    items: Items.map((item, i) => {
      const raw = item.Raw?.[index] ?? null;
      const rating = raw?.match(/(R\d+)以内|≦(R\d+)/);
      return {
        label_ja: item.Label_JP, label_en: item.Label_EN,
        level: item.Levels[index], ai_content: classes[i][index],
        raw, raw_ja: item.Raw_JP?.[index] ?? null, raw_en: item.Raw_EN?.[index] ?? null,
        note_refs: noteRefs(item.NoteRefs?.[index], raw),
        ...(rating && { max_rating: rating[1] ?? rating[2] }),
        ...details(item),
      };
    }),
  }));
  const otherWorks = groups.find(group => group.group_ja?.startsWith('その他'));
  return {
    note: '内容面の制限（原著作者のガイドライン「違反行為」「二次創作作品の OK/NG リスト」の機械可読版）。'
      + ' AI 学習・生成そのものの可否は ai_training_policy（AI_Optout 系）で別に判定します。',
    source: { file: 'creations-db/data/ai_content_policy.json', guideline: Source ?? null, ...(sourceCommit && { commit: sourceCommit }) },
    consumer_guidance: [
      'violations は全作品共通の禁止です。該当する内容を AI で生成・利用しないでください。',
      'by_work[<work_key>].prohibited の項目は、その作品のキャラクターについて AI で生成・利用しないでください。',
      'by_work[<work_key>].permit_required の項目は、原著作者の許可を得た場合に限ります。許可を確認できないときは禁止と同じに扱ってください。',
      'by_work[<work_key>].see_notes の項目は段階の記載が無く、raw の注釈（notes）で条件が決まります。判断できないときは許可として扱わないでください。',
      'items は元の段階と個別の条件です。note_refs と group_note_refs を notes で引き、condition は適用条件、guidance は説明・推奨として読んでください。kind が null の注釈は原文で判断してください。',
      'by_work に無い作品は other_works（原ガイドラインの「その他」列）の条件に従います。',
    ],
    ...(ViolationIntro && { violation_intro: { text_ja: ViolationIntro.Text_JP, text_en: ViolationIntro.Text_EN } }),
    violations: Violations.map(v => ({ no: v.No, text_ja: v.Text_JP, text_en: v.Text_EN, ...details(v) })),
    by_work: Object.fromEntries(Object.entries(Works).map(([workKey, group]) => [workKey, groups[group]])),
    ...(otherWorks && { other_works: otherWorks }),
    notes: Notes.map(n => ({
      ref: normalizeRef(n.Ref), text_ja: n.Text_JP, text_en: n.Text_EN,
      kind: n.Kind ?? null, note_refs: noteRefs(n.NoteRefs, n.Text_JP),
    })),
  };
}
