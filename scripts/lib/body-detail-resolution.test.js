import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const datasetDir = path.join(repoRoot, 'ai-dataset');

const readJSON = (relativePath) => JSON.parse(fs.readFileSync(path.join(datasetDir, relativePath), 'utf8'));
const readJSONL = (relativePath) => fs.readFileSync(path.join(datasetDir, relativePath), 'utf8')
  .split('\n').filter(Boolean).map(line => JSON.parse(line));
const fileStem = (value) => path.basename(value).replace(/\.[^.]+$/, '');
const flattenReferenceImages = (value) => {
  if (!value || typeof value !== 'object') return [];
  const out = [];
  for (const candidate of Object.values(value)) {
    if (typeof candidate === 'string') out.push(candidate);
    else if (candidate && typeof candidate === 'object') out.push(...flattenReferenceImages(candidate));
  }
  return out;
};

function findCharacter(records, { workKey, dbKey, id }) {
  const dbSourceName = dbKey ? `${dbKey.startsWith('#Ref_') ? 'ref_' : 'db_'}${dbKey.replace(/^#(DB|Ref)_/, '')}.json` : null;
  const record = records.find(item => item._type === 'character'
    && item.work_key === workKey && item.id === id
    && (dbKey == null || item.db_key === dbKey || item.db_source?.endsWith(`/${dbSourceName}`)));
  assert.ok(record, `${workKey}/${dbKey}/${id} の character が見つかりません`);
  return record;
}

/**
 * 同一作品・同一 DB・本人レコードの宣言だけを使って、許可済み索引から部位図を解決する。
 * 画像名（img_PNGName）の一致で引くため、フォルダ名やキャラクター番号の推測に依存しない。
 */
function resolveDeclaredBodyImages(record, {
  designElement = null, formation = undefined, allowedPaths, dbPathPrefix,
}) {
  const candidates = (record.data?.AppearanceDetail ?? [])
    .filter(detail => detail && typeof detail.img_PNGName === 'string' && detail.img_PNGName)
    .filter(detail => designElement == null || detail.DesignElement === designElement)
    .filter(detail => formation === undefined || (detail.Formation ?? null) === formation);
  const resolved = [];
  for (const detail of candidates) {
    const matches = allowedPaths.filter(value =>
      value.startsWith(dbPathPrefix)
      && value.includes('/attr/')
      && fileStem(value) === detail.img_PNGName);
    assert.equal(matches.length, 1, `${record.work_key}/${record.id} の ${detail.img_PNGName} が一意に解決できません`);
    resolved.push({ detail, path: matches[0] });
  }
  return resolved;
}

test('NumberTales: manifest 宣言と image-index だけで NTS-3x11 / NTS-333 のヘイロー・尾図を解決できる', () => {
  const manifest = readJSONL('manifest.jsonl');
  const training = readJSONL('manifest-training.jsonl');
  const imageIndex = readJSON('image-index.json');
  const allowedPaths = imageIndex.works['#Works_NumberTales'].images.map(entry => entry.path);

  const key = { workKey: '#Works_NumberTales', dbKey: '#DB_SemiPrimary' };
  const trinity = findCharacter(manifest, { ...key, id: '333' });
  const tread = findCharacter(manifest, { ...key, id: '3x11' });
  const dbPathPrefix = 'data/Works_NumberTales/Images/DB_SemiPrimary/';

  const trinityHalo = resolveDeclaredBodyImages(trinity, {
    designElement: '#Element_Halo', formation: null, allowedPaths, dbPathPrefix,
  });
  const treadHalo = resolveDeclaredBodyImages(tread, {
    designElement: '#Element_Halo', formation: null, allowedPaths, dbPathPrefix,
  });
  assert.deepEqual(trinityHalo.map(item => item.path),
    ['data/Works_NumberTales/Images/DB_SemiPrimary/attr/halo/attr_haloNTS-333.png']);
  assert.deepEqual(treadHalo.map(item => item.path),
    ['data/Works_NumberTales/Images/DB_SemiPrimary/attr/halo/attr_haloNTS-3x11.png']);

  const trinityTail = 'data/Works_NumberTales/Images/DB_SemiPrimary/attr/tailsUnit/attr_tailsUnitNTS-333.png';
  assert.deepEqual(trinity.images?.tails_unit, [trinityTail]);
  assert.ok(allowedPaths.includes(trinityTail), 'NTS-333 の尾図が image-index に見つかりません');

  const trainingTrinity = findCharacter(training, { ...key, id: '333' });
  const trainingTread = findCharacter(training, { ...key, id: '3x11' });
  assert.equal(trainingTrinity.ai_training?.allowed, true);
  assert.equal(trainingTread.ai_training?.allowed, true);
  assert.deepEqual(trainingTrinity.images?.tails_unit, [trinityTail]);
  // 学習用 manifest 側の宣言からも同じ実パスへ解決できること（宣言欠落で失敗させる）
  for (const [rec, expected] of [[trainingTrinity, 'attr_haloNTS-333'], [trainingTread, 'attr_haloNTS-3x11']]) {
    const resolved = resolveDeclaredBodyImages(rec, {
      designElement: '#Element_Halo', formation: null, allowedPaths, dbPathPrefix,
    });
    assert.deepEqual(resolved.map(item => item.path),
      [`data/Works_NumberTales/Images/DB_SemiPrimary/attr/halo/${expected}.png`]);
  }

  const trinityReferences = flattenReferenceImages(trinity.preferred_reference_images);
  const treadReferences = flattenReferenceImages(tread.preferred_reference_images);
  assert.ok(!trinityReferences.includes(trinityHalo[0].path), 'ヘイロー図が自動公式参照に混入しています');
  assert.ok(!treadReferences.includes(treadHalo[0].path), 'ヘイロー図が自動公式参照に混入しています');
});

test('NumberTales: 宣言なし・不許可・形態差分の対照ケースでも誤解決しない', () => {
  const manifest = readJSONL('manifest.jsonl');
  const training = readJSONL('manifest-training.jsonl');
  const imageIndex = readJSON('image-index.json');
  const allowedPaths = imageIndex.works['#Works_NumberTales'].images.map(entry => entry.path);

  const semiPrefix = 'data/Works_NumberTales/Images/DB_SemiPrimary/';
  const trinity = findCharacter(manifest, { workKey: '#Works_NumberTales', dbKey: '#DB_SemiPrimary', id: '333' });
  const disallowed = findCharacter(manifest, { workKey: '#Works_NumberTales', dbKey: '#DB_SemiPrimary', id: '100' });
  const six = findCharacter(manifest, { workKey: '#Works_NumberTales', dbKey: '#DB_SemiPrimary', id: '666' });

  const trinityDeclaredNames = new Set((trinity.data?.AppearanceDetail ?? [])
    .filter(detail => typeof detail?.img_PNGName === 'string' && detail.img_PNGName)
    .map(detail => detail.img_PNGName));
  assert.ok(!trinityDeclaredNames.has('attr_haloNTS-444'),
    '本人の宣言がない画像を推測で採用しないことを確認したいケースです');
  assert.ok(allowedPaths.includes('data/Works_NumberTales/Images/DB_SemiPrimary/attr/halo/attr_haloNTS-444.png'),
    '対照用の別人ヘイロー画像が image-index に必要です');

  assert.equal(disallowed.ai_training?.allowed, false);
  assert.ok((disallowed.data?.AppearanceDetail ?? []).some(detail => detail?.img_PNGName === 'attr_numberMarkNTS-100'),
    '不許可レコード側の宣言が見つかりません');
  assert.ok(!allowedPaths.some(value => value.endsWith('/attr_numberMarkNTS-100.png')),
    '不許可レコード由来の部位図が image-index に混入しています');
  assert.ok(!training.some(item => item._type === 'character'
    && item.work_key === '#Works_NumberTales' && item.id === '100'
    && item.db_source?.endsWith('/db_SemiPrimary.json')),
  '不許可レコードが manifest-training に混入しています');

  const coreBrooch = resolveDeclaredBodyImages(six, {
    designElement: '#Element_CostumeItem', formation: 'corefolder', allowedPaths, dbPathPrefix: semiPrefix,
  });
  const humanoidBrooch = resolveDeclaredBodyImages(six, {
    designElement: '#Element_CostumeItem', formation: 'humanoid', allowedPaths, dbPathPrefix: semiPrefix,
  });
  // 両形態とも期待パスを直接検証する（両方が空でも一致してしまう比較だけにしない）
  const broochPath = 'data/Works_NumberTales/Images/DB_SemiPrimary/attr/costumeItem/attr_costumeItemNTS-666-brooch.png';
  assert.deepEqual(coreBrooch.map(item => item.path), [broochPath]);
  assert.deepEqual(humanoidBrooch.map(item => item.path), [broochPath]);
  const noCommonBrooch = resolveDeclaredBodyImages(six, {
    designElement: '#Element_CostumeItem', formation: null, allowedPaths, dbPathPrefix: semiPrefix,
  });
  assert.deepEqual(noCommonBrooch, []);
});
