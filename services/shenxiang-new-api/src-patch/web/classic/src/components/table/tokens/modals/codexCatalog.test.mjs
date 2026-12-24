import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCodexCatalog, buildCodexConfig } from './codexCatalog.js';

test('exports the token’s GPT and published Claude models in native Codex format', () => {
  const ids = ['claude-opus-5', 'claude-opus-5-6', 'claude-fable-5-1', 'claude-haiku-4-5-20251001', 'claude-sonnet-5-fast', 'gpt-6.2-sol', 'gpt-image-2', 'claude-sonnet-5-5', 'gpt-6.1-sol', 'gpt-6.2-sol'];
  const catalog = buildCodexCatalog(ids.map((id) => ({ id })));
  assert.deepEqual(catalog.models.map(({ slug }) => slug), ['gpt-6.1-sol', 'claude-fable-5-1', 'claude-haiku-4-5-20251001', 'claude-opus-5', 'claude-opus-5-6', 'claude-sonnet-5-5', 'gpt-6.2-sol']);
  const opus = catalog.models.find(({ slug }) => slug === 'claude-opus-5-6');
  assert.equal(opus.display_name, 'Claude Opus 5.6');
  assert.equal(opus.visibility, 'list');
  assert.deepEqual(opus.input_modalities, ['text']);
  assert.deepEqual(opus.supported_reasoning_levels, [
    { effort: 'low', description: 'low' },
    { effort: 'medium', description: 'medium' },
    { effort: 'high', description: 'high' },
    { effort: 'xhigh', description: 'xhigh' },
    { effort: 'max', description: 'max' },
  ]);
  assert.equal(opus.default_reasoning_level, 'medium');
  assert.equal(opus.supports_reasoning_summaries, true);
  const claude = catalog.models.find(({ slug }) => slug === 'claude-sonnet-5-5');
  assert.deepEqual(claude.input_modalities, ['text']);
  assert.equal(claude.apply_patch_tool_type, undefined);
  assert.equal(catalog.models[1].display_name, 'Claude Fable 5.1');
  assert.equal(catalog.models[2].display_name, 'Claude Haiku 4.5');
  assert.match(buildCodexConfig(catalog), /^model = "gpt-6\.1-sol"\n/);
  assert.doesNotMatch(buildCodexConfig(catalog), /model_catalog_json/);
  assert.match(buildCodexConfig(catalog), /api_key_model_discovery = true/);
  assert.match(buildCodexConfig(catalog), /model_catalog_url = "https:\/\/api\.aiphui\.top\/v1\/models"/);
  assert.doesNotMatch(buildCodexConfig(catalog), /model_catalog_json|env_key/);
  assert.match(buildCodexConfig(catalog), /\[model_providers\.aiphui\.auth\]\ncommand = "\/bin\/sh"/);
  assert.match(buildCodexConfig(catalog), /cat \\"\$HOME\/\.codex\/aiphui_api_key\\"/);
});

test('a missing Claude permission never creates a selectable Claude entry', () => {
  const catalog = buildCodexCatalog([{ id: 'gpt-6.2-astra' }]);
  assert.deepEqual(catalog.models.map(({ slug }) => slug), ['gpt-6.2-astra']);
  assert.match(buildCodexConfig(catalog), /^model = "gpt-6\.2-astra"\n/);
  assert.throws(() => buildCodexConfig(buildCodexCatalog([])));
});

test('the online configuration lets Codex fetch the catalog with the same provider and key', () => {
  const catalog = buildCodexCatalog([{ id: 'gpt-6.1-sol' }, { id: 'gemini-4-neon' }, { id: 'gpt-6.3-astra' }]);
  const config = buildCodexConfig(catalog, { platform: 'windows' });
  assert.deepEqual(catalog.models.map(({ slug }) => slug), ['gpt-6.1-sol', 'gemini-4-neon', 'gpt-6.3-astra']);
  assert.match(config, /^model = "gpt-6\.1-sol"\n/);
  assert.doesNotMatch(config, /model_catalog_json|env_key/);
  assert.match(config, /api_key_model_discovery = true/);
  assert.match(config, /model_catalog_url = "https:\/\/api\.aiphui\.top\/v1\/models"/);
  assert.match(config, /\[model_providers\.aiphui\.auth\]\ncommand = "powershell\.exe"/);
  assert.match(config, /aiphui_api_key/);
});

test('GPT-6.3 Astra includes the published extended reasoning levels', () => {
  const [model] = buildCodexCatalog([{ id: 'gpt-6.3-astra' }]).models;
  assert.deepEqual(model.supported_reasoning_levels.map(({ effort }) => effort), [
    'low', 'medium', 'high', 'xhigh', 'max',
  ]);
  assert.equal(model.default_reasoning_level, 'medium');
  assert.equal(model.multi_agent_reasoning_effort, 'max');
});

test('exports exact authorized Gemini slugs with text-only capabilities', () => {
  const expected = {
    'gemini-3.6-flash': 'Gemini 3.6 Flash',
    'gemini-3.7-flash': 'Gemini 3.7 Flash',
    'gemini-3.8-flash': 'Gemini 3.8 Flash',
    'gemini-4-argon': 'Gemini 4 Argon',
    'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
    'gemini-4-neon': 'Gemini 4 Neon',
  };
  const { models } = buildCodexCatalog([
    ...Object.keys(expected).map((id) => ({ id })),
    { id: 'gemini-3.8-flash-low' },
    { id: 'gemini-3.1-flash-image' },
    { id: 'gemini-4-carbon' },
  ]);
  assert.deepEqual(Object.fromEntries(models.map(({ slug, display_name }) => [slug, display_name])), expected);
  const defaultEfforts = {
    'gemini-3.6-flash': 'medium',
    'gemini-3.7-flash': 'medium',
    'gemini-3.8-flash': 'medium',
    'gemini-4-hydrogen': 'low',
    'gemini-4-neon': 'medium',
  };
  for (const model of models) {
    assert.deepEqual(model.input_modalities, ['text']);
    const defaultEffort = defaultEfforts[model.slug];
    assert.deepEqual(model.supported_reasoning_levels, defaultEffort
      ? ['low', 'medium', 'high'].map((effort) => ({ effort, description: effort }))
      : []);
    assert.equal(model.default_reasoning_level, defaultEffort);
    assert.equal(model.supports_reasoning_summaries, false);
    assert.equal(model.apply_patch_tool_type, undefined);
    assert.equal(model.supports_parallel_tool_calls, false);
  }
  const verifiedModels = Object.keys(expected).filter((id) => id !== 'gemini-4-argon');
  const scoped = buildCodexCatalog(verifiedModels.map((id) => ({ id })));
  assert.deepEqual(scoped.models.map(({ slug }) => slug), verifiedModels);
  assert.match(buildCodexConfig(scoped), /^model = "gemini-3\.6-flash"\n/);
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
    'claude-opus-4-6', 'claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5', 'claude-opus-5-5', 'claude-opus-5-6',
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

test('selects an approval model only when the token can list it', () => {
  const ids = ['codex-auto-review', 'gpt-5.6-sol', 'gpt-6.2-sol', 'gemini-4-neon'];
  for (const [index, expected] of [...ids.slice(0, -1), undefined].entries()) {
    const { models } = buildCodexCatalog(ids.slice(index).map((id) => ({ id })));
    assert.equal(models.length, ids.length - index);
    for (const model of models) {
      assert.equal(model.auto_review_model_override, expected);
    }
  }
});
