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
