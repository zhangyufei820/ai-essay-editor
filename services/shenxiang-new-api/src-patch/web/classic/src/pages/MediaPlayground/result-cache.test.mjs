import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { SEEDREAM_MODEL } from './seedream.js';

const source = readFileSync(new URL('./index.jsx', import.meta.url), 'utf8');
const legacyKey = 'shenxiang-media-playground-results:v1';

function cache(legacy, get) {
  const contents = new Map([[legacyKey, JSON.stringify(legacy)]]);
  const localStorage = {
    getItem: (key) => contents.get(key) ?? null,
    setItem: (key, value) => contents.set(key, value),
  };
  const constants = source.slice(
    source.indexOf('const LEGACY_MEDIA_RESULT_KEY'),
    source.indexOf('const VIDEO_LONG_WAIT_MS'),
  );
  const helpers = source.slice(
    source.indexOf('function isPersistentMediaURL'),
    source.indexOf('function dataURLToBlobURL'),
  );
  const api = runInNewContext(
    `${constants}${helpers}
     ({ restoreStoredResults, restoreLegacyResults, persistResults, mergeRestoredResults, unexpiredMediaResults, MEDIA_RESULT_TTL_MS })`,
    { window: { localStorage }, API: { get }, SEEDREAM_MODEL },
  );
  return { ...api, contents };
}

const card = (taskId, kind = 'image') => ({
  id: `${kind}-${taskId}`,
  kind,
  taskId,
  url: `/files/${taskId}`,
  createdAt: Date.now(),
});
const task = (task_id, user_id = 1, platform = 'playground_image') => ({
  task_id,
  user_id,
  platform,
  status: 'SUCCESS',
});
const page = (items, total = items.length, page = 1) => ({
  data: { success: true, data: { items, total, page, page_size: 100 } },
});
const ids = (items) => Array.from(items, ({ id }) => id);

test('scoped results and deletion history never replace shared v1 or another account', () => {
  const legacy = [card('old')];
  const store = cache(legacy);
  store.persistResults(1, [card('a')], true, {});
  store.persistResults(2, [], false, { 'image-b': Date.now() });
  assert.equal(store.contents.get(legacyKey), JSON.stringify(legacy));
  assert.deepEqual(ids(store.restoreStoredResults(1).items), ['image-a']);
  const user2 = store.restoreStoredResults(2);
  assert.deepEqual(ids(user2.items), []);
  assert.equal(user2.legacyMigrated, false);
  const merged = store.mergeRestoredResults(
    [card('c')],
    [card('b'), card('c')],
    user2.removed,
  );
  assert.deepEqual(ids(merged), ['image-c']);
  assert.deepEqual(ids(store.restoreStoredResults(3).items), []);
});

test('migration verifies ownership, task identity, status and media type, including old video IDs', async () => {
  const legacy = [
    card('a'),
    card('b'),
    card('failed'),
    card('wrong-kind'),
    { ...card('mismatch'), taskId: 'a' },
    { ...card('v', 'video'), taskId: '' },
    {
      ...card('direct-1', 'video'),
      taskId: '',
      url: '/v1/videos/task_v/content',
    },
  ];
  const store = cache(legacy, (url, options) => {
    assert.equal(url, '/api/task/self');
    assert.equal(options.disableDuplicate, true);
    assert.equal(options.params.status, 'SUCCESS');
    return page([
      task('a'),
      task('b', 2),
      { ...task('failed'), status: 'FAILURE' },
      task('wrong-kind', 1, '5'),
      task('v', 1, '5'),
      task('task_v', 1, '5'),
    ]);
  });
  const result = await store.restoreLegacyResults(
    1,
    new AbortController().signal,
  );
  assert.deepEqual(ids(result), ['image-a', 'video-v', 'video-direct-1']);
});

test('an incomplete history cannot finalize a partial import and is retryable', async () => {
  let broken = true;
  const store = cache([card('a'), card('b')], (_, { params }) => {
    if (params.task_id === 'b') return broken ? page([], 1) : page([task('b')]);
    return page([task('a'), ...Array(99).fill(task('other'))], 10000);
  });
  const signal = new AbortController().signal;
  await assert.rejects(store.restoreLegacyResults(1, signal), /Incomplete/);
  assert.equal(store.restoreStoredResults(1).legacyMigrated, false);
  broken = false;
  assert.deepEqual(ids(await store.restoreLegacyResults(1, signal)), [
    'image-a',
    'image-b',
  ]);
});

test('expired, untraceable and server-restored entries require no history request', async () => {
  const store = cache(
    [
      { ...card('expired'), createdAt: Date.now() - 73 * 3600000 },
      { ...card('seedream'), model: SEEDREAM_MODEL },
      { ...card('direct-1', 'video'), taskId: '' },
    ],
    () => assert.fail('Unexpected history request'),
  );
  assert.equal(
    (await store.restoreLegacyResults(1, new AbortController().signal)).length,
    0,
  );
});

test('72-hour result window filters local storage and legacy history', async () => {
  const older = {
    ...card('older'),
    createdAt: Date.now() - 73 * 3600000,
  };
  const recent = {
    ...card('recent'),
    createdAt: Date.now() - 71 * 3600000,
  };
  const store = cache([older, recent], () => page([task('recent')]));

  store.persistResults(1, [older, recent], false, {});
  assert.deepEqual(ids(store.restoreStoredResults(1).items), ['image-recent']);
  assert.deepEqual(
    ids(await store.restoreLegacyResults(1, new AbortController().signal)),
    ['image-recent'],
  );
  assert.deepEqual(
    ids(
      store.mergeRestoredResults(
        [],
        [older, recent],
        {},
      ),
    ),
    ['image-recent'],
  );
});

test('the 72-hour result window expires at its exact boundary', () => {
  const store = cache([]);
  const now = Date.now();
  const withinWindow = { ...card('within'), createdAt: now - 71 * 3600000 };
  const atBoundary = {
    ...card('boundary'),
    createdAt: now - store.MEDIA_RESULT_TTL_MS,
  };
  const beyondWindow = {
    ...card('beyond'),
    createdAt: now - store.MEDIA_RESULT_TTL_MS - 1,
  };

  assert.deepEqual(
    ids(
      store.unexpiredMediaResults(
        [withinWindow, atBoundary, beyondWindow],
        now,
      ),
    ),
    ['image-within'],
  );
});
