import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCodexCatalog, buildCodexConfig } from './codexCatalog.js';

test('exports the token’s GPT and published Claude models in native Codex format', () => {
  const ids = ['claude-opus-5', 'claude-fable-5-1', 'claude-haiku-4-5-20251001', 'claude-sonnet-5-fast', 'gpt-6.2-sol', 'gpt-image-2', 'claude-sonnet-5-5', 'gpt-6.1-sol', 'gpt-6.2-sol'];
  const catalog = buildCodexCatalog(ids.map((id) => ({ id })));
  assert.deepEqual(catalog.models.map(({ slug }) => slug), ['gpt-6.1-sol', 'claude-fable-5-1', 'claude-haiku-4-5-20251001', 'claude-opus-5', 'claude-sonnet-5-5', 'gpt-6.2-sol']);
  const claude = catalog.models.find(({ slug }) => slug === 'claude-sonnet-5-5');
  assert.deepEqual(claude.input_modalities, ['text']);
  assert.equal(claude.apply_patch_tool_type, undefined);
  assert.equal(catalog.models[1].display_name, 'Claude Fable 5.1');
  assert.equal(catalog.models[2].display_name, 'Claude Haiku 4.5');
  assert.match(buildCodexConfig(catalog), /^model = "gpt-6\.1-sol"\n/);
  assert.match(buildCodexConfig(catalog), /model_catalog_json = "xingren-models\.json"/);
});

test('a missing Claude permission never creates a selectable Claude entry', () => {
  const catalog = buildCodexCatalog([{ id: 'gpt-6.2-astra' }]);
  assert.deepEqual(catalog.models.map(({ slug }) => slug), ['gpt-6.2-astra']);
  assert.match(buildCodexConfig(catalog), /^model = "gpt-6\.2-astra"\n/);
  assert.throws(() => buildCodexConfig(buildCodexCatalog([])));
});

test('enables image attachments for Opus 5.5 and existing GPT vision models', () => {
  const { models } = buildCodexCatalog([
    { id: 'claude-opus-5-5' }, { id: 'claude-opus-9' },
    { id: 'gpt-6.1-sol' }, { id: 'gpt-6.2-sol' },
  ]);
  assert.deepEqual(Object.fromEntries(models.map(({ slug, input_modalities }) => [slug, input_modalities])), {
    'gpt-6.1-sol': ['text', 'image'],
    'claude-opus-5-5': ['text', 'image'],
    'claude-opus-9': ['text'],
    'gpt-6.2-sol': ['text', 'image'],
  });
});

test('offers five effort choices and defaults to medium on supported Claude models', () => {
  const ids = [
    'claude-opus-4-6', 'claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5', 'claude-opus-5-5',
    'claude-sonnet-4-6', 'claude-sonnet-5', 'claude-sonnet-5-5',
  ];
  const catalog = buildCodexCatalog(ids.map((id) => ({ id })));
  for (const model of catalog.models) {
    assert.deepEqual(model.supported_reasoning_levels.map(({ effort }) => effort), ['low', 'medium', 'high', 'xhigh', 'max']);
    assert.equal(model.default_reasoning_level, 'medium');
    assert.equal(model.supports_reasoning_summaries, true);
  }
  assert.doesNotMatch(buildCodexConfig(catalog), /model_reasoning_effort/);
});

test('keeps unsupported Claude entries and the GPT effort menu intact', () => {
  const catalog = buildCodexCatalog([
    { id: 'claude-opus-9' }, { id: 'claude-fable-5-1' }, { id: 'gpt-6.1-sol' },
  ]);
  const [gpt, ...claude] = catalog.models;
  assert.equal(gpt.slug, 'gpt-6.1-sol');
  assert.deepEqual(gpt.supported_reasoning_levels.map(({ effort }) => effort), ['low', 'medium', 'high']);
  assert.equal(gpt.default_reasoning_level, 'medium');
  assert.equal(gpt.supports_reasoning_summaries, false);
  for (const model of claude) {
    assert.deepEqual(model.supported_reasoning_levels, []);
    assert.equal(model.default_reasoning_level, undefined);
    assert.equal(model.supports_reasoning_summaries, false);
  }
});

test('exports the legacy three-level token budget for Haiku', () => {
  const [haiku] = buildCodexCatalog([{ id: 'claude-haiku-4-5-20251001' }]).models;
  assert.deepEqual(haiku.supported_reasoning_levels.map(({ effort }) => effort), ['low', 'medium', 'high']);
  assert.equal(haiku.default_reasoning_level, 'medium');
  assert.equal(haiku.supports_reasoning_summaries, true);
});
