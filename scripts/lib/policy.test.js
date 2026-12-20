/**
 * AI 学習利用ポリシー判定のテスト。
 *
 * 何を守るためのテストか:
 * 2026-07-17 に、上流のデータ変更で AI 学習許可レコードが 211 → 307 へ増えたことが
 * 誰にも気づかれずに CI で自動コミットされた。ポリシー判定のテストが 1 件も無く、
 * CI の検証も title_ja の非空しか見ていなかったため。同意に関わる判定が黙って変わる状態を
 * 二度と作らないよう、各レイヤーの発火条件と優先順位をここで固定する。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AI_TRAINING_ALLOWED_REASON,
  AI_TRAINING_DISALLOWED_DB_HIDDEN,
  AI_TRAINING_DISALLOWED_IS_PRIVATE,
  AI_TRAINING_DISALLOWED_NO_META_REASON,
  AI_TRAINING_DISALLOWED_REASON,
  AI_TRAINING_DISALLOWED_SECONDARY_CATEGORY,
  AI_TRAINING_DISALLOWED_WORKS_HIDDEN,
  assertDirectReadSafe,
  buildContentPolicySummary,
  buildProgressUnreadySet,
  buildSecondaryOptoutMap,
  getAITrainingPolicy,
  getCharacterAIPolicy,
  getImageRecordPolicy,
} from './policy.js';

/** $EnumDef_Progress を組み立てるヘルパ */
const metaWithProgressEnum = (entries) => ({ General: { $VarsDef: { $EnumDef_Progress: entries } } });

// ---------------------------------------------------------------------------
// DB 層
// ---------------------------------------------------------------------------

test('DB 層: Works_Hidden が最優先で false になる', () => {
  // AI_Optout が未設定でも作品全体が非公開なら許可しない
  const p = getAITrainingPolicy(true, { AI_Optout: false });
  assert.equal(p.allowed, false);
  assert.equal(p.reason, AI_TRAINING_DISALLOWED_WORKS_HIDDEN);
});

test('DB 層: db_meta にエントリが無ければ保守的に false', () => {
  for (const entry of [null, undefined, 'not-an-object']) {
    const p = getAITrainingPolicy(false, entry);
    assert.equal(p.allowed, false, `entry=${JSON.stringify(entry)}`);
    assert.equal(p.reason, AI_TRAINING_DISALLOWED_NO_META_REASON);
  }
});

test('DB 層: DB_Hidden / AI_Optout がそれぞれ false にする', () => {
  assert.equal(getAITrainingPolicy(false, { DB_Hidden: true }).reason, AI_TRAINING_DISALLOWED_DB_HIDDEN);
  assert.equal(getAITrainingPolicy(false, { AI_Optout: true }).reason, AI_TRAINING_DISALLOWED_REASON);
});

test('DB 層: フラグが無い / false なら許可', () => {
  assert.equal(getAITrainingPolicy(false, {}).allowed, true);
  assert.equal(getAITrainingPolicy(false, { AI_Optout: false, DB_Hidden: false }).allowed, true);
  assert.equal(getAITrainingPolicy(false, {}).reason, AI_TRAINING_ALLOWED_REASON);
});

test('DB 層: フラグは厳密に true のときだけ発火する（truthy では発火しない）', () => {
  // "true" や 1 のような truthy 値をオプトアウトとして扱うと、データの型崩れで
  // 意図せず全件不許可になる。逆に緩めると意図せず許可になる。=== true で固定する。
  assert.equal(getAITrainingPolicy(false, { AI_Optout: 'true' }).allowed, true);
  assert.equal(getAITrainingPolicy(false, { DB_Hidden: 1 }).allowed, true);
});

// ---------------------------------------------------------------------------
// _Secondaries 層
// ---------------------------------------------------------------------------

test('_Secondaries: AI_Optout: true のカテゴリだけがマップに載る', () => {
  const { map, defaultOptout } = buildSecondaryOptoutMap({
    _Secondaries: [
      { sec_SeriesTitle: 'A', AI_Optout: true },
      { sec_SeriesTitle: 'B', AI_Optout: false },
      { sec_SeriesTitle: 'C' },
    ],
  });
  assert.deepEqual([...map.keys()], ['A']);
  assert.equal(defaultOptout, false);
});

test('_Secondaries: sec_SeriesTitle: null の AI_Optout はデフォルト適用になる', () => {
  const { map, defaultOptout } = buildSecondaryOptoutMap({
    _Secondaries: [{ sec_SeriesTitle: null, AI_Optout: true }],
  });
  assert.equal(map.size, 0);
  assert.equal(defaultOptout, true);
});

test('_Secondaries: _Secondaries が無い DB でも安全に空を返す', () => {
  const { map, defaultOptout } = buildSecondaryOptoutMap({});
  assert.equal(map.size, 0);
  assert.equal(defaultOptout, false);
});

test('キャラ層: sec_SeriesTitle がマップに一致すると不許可', () => {
  const dbPolicy = { allowed: true, reason: AI_TRAINING_ALLOWED_REASON };
  const optout = buildSecondaryOptoutMap({ _Secondaries: [{ sec_SeriesTitle: 'A', AI_Optout: true }] });
  assert.equal(getCharacterAIPolicy(dbPolicy, { sec_SeriesTitle: 'A' }, optout).allowed, false);
  assert.equal(getCharacterAIPolicy(dbPolicy, { sec_SeriesTitle: 'A' }, optout).reason, AI_TRAINING_DISALLOWED_SECONDARY_CATEGORY);
  assert.equal(getCharacterAIPolicy(dbPolicy, { sec_SeriesTitle: 'B' }, optout).allowed, true);
});

test('キャラ層: DB 層が既に不許可なら _Secondaries は判定を覆さない', () => {
  const dbPolicy = { allowed: false, reason: AI_TRAINING_DISALLOWED_REASON };
  const optout = buildSecondaryOptoutMap({ _Secondaries: [{ sec_SeriesTitle: 'A', AI_Optout: true }] });
  assert.equal(getCharacterAIPolicy(dbPolicy, { sec_SeriesTitle: 'X' }, optout).allowed, false);
});

// ---------------------------------------------------------------------------
// isPrivate 層
// ---------------------------------------------------------------------------

test('キャラ層: isPrivate: true は他のどのレイヤーより先に不許可にする', () => {
  const dbPolicy = { allowed: true, reason: AI_TRAINING_ALLOWED_REASON };
  const p = getCharacterAIPolicy(dbPolicy, { isPrivate: true, Progress: 'released' }, null, new Set(['notProceeded']));
  assert.equal(p.allowed, false);
  assert.equal(p.reason, AI_TRAINING_DISALLOWED_IS_PRIVATE);
});

// ---------------------------------------------------------------------------
// Progress ゲート（$EnumDef_Progress からのスキーマ駆動）
// ---------------------------------------------------------------------------

test('Progress: AI_Unready の明示が isForSecondary より優先される', () => {
  // isForSecondary: true でも AI_Unready: false が明示されていれば許可側
  const { values } = buildProgressUnreadySet(metaWithProgressEnum({
    '#A': { Progress: 'a', AI_Unready: false, isForSecondary: true },
    '#B': { Progress: 'b', AI_Unready: true, isForSecondary: false },
  }));
  assert.deepEqual([...values], ['b']);
});

test('Progress: AI_Unready 未宣言なら isForSecondary === true をフォールバックに使う', () => {
  const { values, explicit, fallback } = buildProgressUnreadySet(metaWithProgressEnum({
    '#A': { Progress: 'a', isForSecondary: true },
    '#B': { Progress: 'b', AI_Unready: false, isForSecondary: false },
  }));
  assert.deepEqual([...values], ['a']);
  assert.equal(explicit, 1);
  assert.equal(fallback, 1);
});

test('Progress: どちらの網にもかからないエントリがあれば例外を投げる', () => {
  // 上流が 455cc8b 以前に #Progress_Archived で踏んだ失敗モード。
  // isForSecondary: null は「フォールバックにも該当しない」ため、黙って許可側へ落としてはいけない。
  assert.throws(
    () => buildProgressUnreadySet(metaWithProgressEnum({
      '#Archived': { Progress: 'archived', isForSecondary: null },
    })),
    /#Archived/,
  );
});

test('Progress: 未展開の辞書参照や空の定義で除外対象が消えるのを防ぐ', () => {
  for (const invalid of [{ varsDefFile: 'enum_Progress.json' }, {}, [], { '#A': null }, { '#A': { AI_Unready: true } }]) {
    assert.throws(() => buildProgressUnreadySet(metaWithProgressEnum(invalid)), /\$EnumDef_Progress/);
  }
});

test('Progress: $EnumDef_Progress が読めなければ例外を投げる', () => {
  // 読めないまま許可するのは同意に関わる判定として最悪の失敗なので、必ず止める。
  assert.throws(() => buildProgressUnreadySet({}), /\$EnumDef_Progress/);
  assert.throws(() => buildProgressUnreadySet({ General: { $VarsDef: {} } }), /\$EnumDef_Progress/);
});

test('Progress: 除外対象の値を持つレコードが不許可になり、理由が値を名指しする', () => {
  const dbPolicy = { allowed: true, reason: AI_TRAINING_ALLOWED_REASON };
  const p = getCharacterAIPolicy(dbPolicy, { Progress: 'notProceeded' }, null, new Set(['notProceeded']));
  assert.equal(p.allowed, false);
  assert.match(p.reason, /notProceeded/);
});

test('Progress: 除外理由は権利上の opt-out ではないと明示する', () => {
  // AI_Unready を AI_Optout と読み違えられると、権利表明を歪めて伝えることになる。
  const dbPolicy = { allowed: true, reason: AI_TRAINING_ALLOWED_REASON };
  const p = getCharacterAIPolicy(dbPolicy, { Progress: 'notProceeded' }, null, new Set(['notProceeded']));
  assert.match(p.reason, /NOT a rights-based opt-out/);
});

test('Progress: 改行を含む値も完全一致で扱える', () => {
  const dbPolicy = { allowed: true, reason: AI_TRAINING_ALLOWED_REASON };
  const gate = new Set(['accepted\nnowRemaking']);
  assert.equal(getCharacterAIPolicy(dbPolicy, { Progress: 'accepted\nnowRemaking' }, null, gate).allowed, false);
  // 前半だけ一致する値を巻き込まない
  assert.equal(getCharacterAIPolicy(dbPolicy, { Progress: 'accepted' }, null, gate).allowed, true);
});

test('Progress: Progress を持たないレコードにはゲートを適用しない', () => {
  // 共通資料の語彙・種族などは制作進捗の概念を持たない
  const dbPolicy = { allowed: true, reason: AI_TRAINING_ALLOWED_REASON };
  const gate = new Set(['notProceeded']);
  assert.equal(getCharacterAIPolicy(dbPolicy, { Term_JP: '管理主' }, null, gate).allowed, true);
  assert.equal(getCharacterAIPolicy(dbPolicy, { Progress: null }, null, gate).allowed, true);
});

test('Progress: 許可対象の値はそのまま通る', () => {
  const dbPolicy = { allowed: true, reason: AI_TRAINING_ALLOWED_REASON };
  const gate = new Set(['notProceeded']);
  assert.equal(getCharacterAIPolicy(dbPolicy, { Progress: 'released' }, null, gate).allowed, true);
});

// ---------------------------------------------------------------------------
// 直接読み込みパスのガード
// ---------------------------------------------------------------------------

test('直接読み込み: _Commons がポリシー値を供給していなければ通す', () => {
  assert.doesNotThrow(() => assertDirectReadSafe({ _Commons: { Belonging: ['X'] } }, 'ctx'));
  assert.doesNotThrow(() => assertDirectReadSafe({}, 'ctx'));
  assert.doesNotThrow(() => assertDirectReadSafe(null, 'ctx'));
});

test('直接読み込み: _Commons.Progress / isPrivate があれば例外を投げる', () => {
  // このパスでは _Commons 継承が適用されないため、継承前の値で判定すると誤って許可しうる
  assert.throws(() => assertDirectReadSafe({ _Commons: { Progress: 'notProceeded' } }, 'W / DB'), /_Commons\.Progress/);
  assert.throws(() => assertDirectReadSafe({ _Commons: { isPrivate: true } }, 'W / DB'), /_Commons\.isPrivate/);
});

test('直接読み込み: _Secondaries[*]._Commons のポリシー値も検出する', () => {
  assert.throws(
    () => assertDirectReadSafe({ _Secondaries: [{ _Commons: { Progress: 'archived' } }] }, 'W / DB'),
    /_Secondaries\[0\]\._Commons\.Progress/,
  );
});

test('レコードのAI除外と直接読込の画像除外継承を守る', () => {
  assert.equal(getCharacterAIPolicy({ allowed: true }, { AI_Optout: true }).allowed, false);
  assert.throws(() => assertDirectReadSafe({ _Commons: { Images_AIOptout: {} } }, 'W/DB'), /Images_AIOptout/);
});

test('画像: 不正型の上位メタを拒否し、カテゴリ既定と3軸条件を取りこぼさない', () => {
  for (const [top, db, record] of [[{ Works_Hidden: 'false' }, {}, {}], [{}, { AI_Optout: 'false' }, {}],
    [{}, {}, { isPrivate: 'false' }], [{}, { _Secondaries: [{ AI_Optout: 'false' }] }, {}]]) {
    assert.throws(() => getImageRecordPolicy(top, db, record), /boolean/);
  }
  assert.equal(getImageRecordPolicy({}, { _Secondaries: [{ AI_Optout: true }] }, { sec_SeriesTitle: 'other' }).allowed, false);
  assert.equal(getImageRecordPolicy({}, { _Secondaries: [{ sec_SeriesTitle: null, SecondarySeriesTitle: 'legacy', AI_Optout: true }] }, { sec_SeriesTitle: 'other' }).allowed, false);
  const db = { _Secondaries: [{ sec_Category: 'fan', sec_DesignedBy: 'guest', AI_Optout: true }] };
  assert.equal(getImageRecordPolicy({}, db, { sec_Category: 'fan', sec_DesignedBy: 'guest', sec_SeriesTitle: 'other' }).allowed, false);
  assert.doesNotThrow(() => getImageRecordPolicy({ Works_Hidden: null }, { DB_Hidden: null }, { isPrivate: null }));
});

test('非推奨: 作品・DB・カテゴリの AI_Optout: null は許可のまま discouraged を付け、true が勝つ（Kleene or）', () => {
  const db = getAITrainingPolicy(false, { AI_Optout: null });
  assert.deepEqual([db.allowed, db.discouraged], [true, true]);
  // カテゴリの null はタイトル単独マップに集約せず、3 軸マッチャ（画像側）だけで決める
  const secondary = buildSecondaryOptoutMap({ _Secondaries: [{ sec_SeriesTitle: 'A', AI_Optout: null }, { AI_Optout: null }] });
  assert.deepEqual([secondary.map.size, secondary.defaultOptout], [0, false]);
  const byTitle = { _Secondaries: [{ sec_SeriesTitle: 'A', AI_Optout: null }, { sec_SeriesTitle: 'A', AI_Optout: true }, { sec_SeriesTitle: 'B', AI_Optout: null }] };
  assert.equal(getImageRecordPolicy({}, byTitle, { sec_SeriesTitle: 'A' }).allowed, false);
  assert.equal(getImageRecordPolicy({}, byTitle, { sec_SeriesTitle: 'B' }).discouraged, true);
  assert.equal(getImageRecordPolicy({}, byTitle, { sec_SeriesTitle: 'C' }).discouraged, undefined);
  // 非推奨でも isPrivate・レコードの true・Progress の AI_Unready は除外する
  assert.equal(getCharacterAIPolicy(db, { isPrivate: true }).allowed, false);
  assert.equal(getCharacterAIPolicy(db, { AI_Optout: true }).allowed, false);
  assert.equal(getCharacterAIPolicy(db, { Progress: 'x' }, null, new Set(['x'])).allowed, false);
  // 画像: 上位の null は許可＋非推奨、上位の true は除外、レコードの null は型エラー
  for (const [top, dbEntry] of [[{ AI_Optout: null }, {}], [{}, { AI_Optout: null }], [{}, { _Secondaries: [{ AI_Optout: null }] }]]) {
    const result = getImageRecordPolicy(top, dbEntry, {});
    assert.deepEqual([result.allowed, result.discouraged], [true, true]);
  }
  assert.equal(getImageRecordPolicy({ AI_Optout: null }, { AI_Optout: true }, {}).allowed, false);
  assert.equal(getImageRecordPolicy({}, { _Secondaries: [{ AI_Optout: null }, { AI_Optout: true }] }, {}).allowed, false);
  assert.throws(() => getImageRecordPolicy({}, {}, { AI_Optout: null }), /boolean/);
  // 条件付きカテゴリの null は 3 軸で一致したレコードだけを非推奨にする（PR #12 Codex 指摘）
  const byCategory = { _Secondaries: [{ sec_Category: 'fan', AI_Optout: null }, { sec_Category: 'original', AI_Optout: false }] };
  assert.equal(getImageRecordPolicy({}, byCategory, { sec_Category: 'original' }).discouraged, undefined);
  assert.equal(getImageRecordPolicy({}, byCategory, { sec_Category: 'fan' }).discouraged, true);
  const byTitleAndCategory = { _Secondaries: [{ sec_SeriesTitle: 'S', sec_Category: 'fan', AI_Optout: null }] };
  assert.equal(getImageRecordPolicy({}, byTitleAndCategory, { sec_SeriesTitle: 'S', sec_Category: 'other' }).discouraged, undefined);
  assert.equal(getImageRecordPolicy({}, byTitleAndCategory, { sec_SeriesTitle: 'S', sec_Category: 'fan' }).discouraged, true);
  // 明示カテゴリに一致したら既定カテゴリの null は適用しない
  const withDefault = { _Secondaries: [{ AI_Optout: null }, { sec_Category: 'original', AI_Optout: false }] };
  assert.equal(getImageRecordPolicy({}, withDefault, { sec_Category: 'original' }).discouraged, undefined);
  assert.equal(getImageRecordPolicy({}, withDefault, { sec_Category: 'other' }).discouraged, true);
});

// 内容ポリシー: 禁止を黙って落とす・勝手に線引きを変える、のどちらも起こさないことを固定する
test('内容ポリシー: 上流の AI_Content だけで禁止・要許可・注釈参照を作品別に振り分ける', () => {
  const upstream = {
    Levels: {
      OK: { AI_Content: 'notRestricted' },
      PermitRequired: { AI_Content: 'permitRequired' },
      NG: { AI_Content: 'prohibited' },
    },
    Violations: [{ No: 1, Text_JP: '違反', Text_EN: 'violation' }],
    Groups: [{ Label_JP: 'A列', Label_EN: 'A' }, { Label_JP: 'その他', Label_EN: 'Others' }],
    Items: [
      { Label_JP: '項目1', Label_EN: 'item1', Levels: ['NG', 'OK'], Raw: ['NG（※1）', 'OK'] },
      { Label_JP: '項目2', Label_EN: 'item2', Levels: ['PermitRequired', null], Raw: ['許可が必要', '※1'] },
    ],
    Notes: [{ Ref: '※1', Text_JP: '注', Text_EN: 'note' }],
    Works: { '#Works_A': 0, '#Works_B': 1 },
  };
  const summary = buildContentPolicySummary(upstream);
  assert.deepEqual(summary.violations, [{ no: 1, text_ja: '違反', text_en: 'violation' }]);
  assert.deepEqual(summary.by_work['#Works_A'].prohibited.map(x => x.label_ja), ['項目1']);
  assert.deepEqual(summary.by_work['#Works_A'].permit_required.map(x => x.label_ja), ['項目2']);
  assert.deepEqual(summary.by_work['#Works_A'].see_notes, []);
  assert.deepEqual(summary.by_work['#Works_B'].prohibited, []);
  assert.deepEqual(summary.by_work['#Works_B'].see_notes.map(x => x.raw), ['※1']);
  assert.equal(summary.by_work['#Works_B'].group_ja, 'その他');
});

test('内容ポリシー: 上流に宣言が無ければ null、形が崩れていれば例外', () => {
  assert.equal(buildContentPolicySummary(null), null);
  assert.equal(buildContentPolicySummary(undefined), null);
  assert.throws(() => buildContentPolicySummary({ Items: [] }), /unexpected shape/);
});

test('内容ポリシー: 条件付きの黙認・OK、説明だけの注釈、年齢上限を配布形式に保持する', () => {
  const works = ['PastDivers', 'NumberTales', 'UnibyteLive'];
  const row = (Label_JP, Label_EN, Levels, NoteRefs, extra = {}) => ({ Label_JP, Label_EN, Levels, NoteRefs, ...extra });
  const upstream = {
    Source: { JP: 'guideline.md', EN: 'guideline.en.md', Updated: '2026.12.05' },
    Levels: Object.fromEntries(['OK', 'Tolerated', 'PermitRequired'].map(level => [level, { AI_Content: level === 'PermitRequired' ? 'permitRequired' : 'notRestricted' }])),
    Violations: [{ No: 5, Text_JP: '設定との差', Text_EN: 'Deviations', Detail_JP: '軽微な差は黙認。', Detail_EN: 'Minor deviations are tolerated.' }],
    Groups: [...works.map(Label_JP => ({ Label_JP })), { Label_JP: 'その他', NoteRefs: ['※9'] }],
    Items: [
      row('重度の傷物表現', 'Heavy Damaging', ['Tolerated', 'Tolerated', 'PermitRequired', null], [['※7'], [], [], ['※9']]),
      row('思想／政治／宗教への関与', 'Involvement', [null, 'PermitRequired', 'PermitRequired', null], [['※8'], [], [], ['※9']]),
      row('反社会的な表現運用', 'Malicious Use', ['PermitRequired', 'PermitRequired', 'PermitRequired', null], [[], [], [], ['※9']]),
      row('二次創作キャラの制作', 'Creating New Fan Characters', ['Tolerated', 'OK', 'OK', null], [[], ['※4'], ['※10'], ['※9']]),
      row('状態変化／形状変化', 'Shape Change', ['OK', 'OK', 'OK', 'OK'], [[], [], ['※11'], ['※9']]),
      row('性器・精液に関わる表現', 'Content Involving Genitals or Semen', ['Tolerated', 'PermitRequired', 'PermitRequired', null], [[], [], [], ['※9']], {
        Raw: ['黙認（R15以内）'], Raw_JP: ['黙認（R15以内）'], Raw_EN: ['Tacit Accepts (≦R15)'],
        Detail_JP: '和文の説明。', Detail_EN: 'English detail.',
      }),
    ],
    Notes: [
      { Ref: '※4', Text_JP: '番号・種別条件。', Kind: 'condition', NoteRefs: ["※4'"] },
      { Ref: "※4'", Text_JP: '設定と推奨。', Kind: 'guidance' },
      { Ref: '※7', Text_JP: 'バトルアクションの範囲外は要許可。', Text_EN: 'A permit is required outside the battle-action scope.', Kind: 'condition' },
      { Ref: '※8', Text_JP: '作中社会描写に限り黙認。', Kind: 'condition' },
      { Ref: '※9', Text_JP: '登場タイトルの条件を適用。', Kind: 'condition' },
      { Ref: '※10', Kind: 'guidance' }, { Ref: '※11', Kind: 'guidance' },
    ],
    Works: Object.fromEntries(works.map((work, i) => [`#Works_${work}`, i])),
  };
  const summary = buildContentPolicySummary(upstream, 'source-pin');
  const [past, tales, live] = works.map(work => summary.by_work[`#Works_${work}`]);
  assert.deepEqual(past.items.slice(0, 3).map(x => [x.level, x.note_refs]), [['Tolerated', ['※7']], [null, ['※8']], ['PermitRequired', []]]);
  assert.deepEqual(past.permit_required.map(x => x.label_en), ['Malicious Use']);
  assert.deepEqual(past.items[5].max_rating, 'R15');
  assert.equal(past.items[5].raw_en, 'Tacit Accepts (≦R15)');
  assert.equal(past.items[5].detail_en, 'English detail.');
  assert.deepEqual(tales.items[3].note_refs, ['※4']);
  assert.deepEqual(live.items.slice(3, 5).map(x => x.note_refs), [['※10'], ['※11']]);
  assert.deepEqual(summary.notes.map(x => x.kind), ['condition', 'guidance', 'condition', 'condition', 'condition', 'guidance', 'guidance']);
  assert.deepEqual(summary.notes[0].note_refs, ["※4'"]);
  assert.deepEqual(summary.other_works.group_note_refs, ['※9']);
  assert.equal(summary.violations[0].detail_en, 'Minor deviations are tolerated.');
  assert.equal(summary.source.commit, 'source-pin');
  assert.deepEqual(summary.source.guideline, upstream.Source);
});

test('内容ポリシー: 解釈できないセルや列は禁止を落とさず例外にする', () => {
  const base = () => ({
    Levels: { NG: { AI_Content: 'prohibited' } },
    Violations: [],
    Groups: [{ Label_JP: 'A列' }],
    Items: [{ Label_JP: '項目', Levels: ['NG'], Raw: ['NG'] }],
    Notes: [],
    Works: { '#Works_A': 0 },
  });
  const broken = mutate => { const u = base(); mutate(u); return u; };
  assert.deepEqual(buildContentPolicySummary(base()).by_work['#Works_A'].prohibited.map(x => x.raw), ['NG']);
  // AI_Content の欠落・未知の値・未定義の段階参照（Object.prototype のキーを含む）
  for (const u of [
    broken(u => { u.Levels.NG = {}; }),
    broken(u => { u.Levels.NG.AI_Content = 'forbidden'; }),
    broken(u => { u.Items[0].Levels = ['Unknown']; }),
    broken(u => { u.Items[0].Levels = ['toString']; }),
    broken(u => { u.Items[0].Levels = []; }),
    broken(u => { u.Works['#Works_A'] = 3; }),
  ]) {
    assert.throws(() => buildContentPolicySummary(u), /refusing to drop content restrictions silently/);
  }
});
