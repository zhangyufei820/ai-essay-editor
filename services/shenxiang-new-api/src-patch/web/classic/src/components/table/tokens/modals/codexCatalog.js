// A custom provider needs a Codex-native catalog. Derive its entries from the
// authenticated model list so account permissions also govern the picker.
const CLAUDE_MODEL = /^claude-(opus|sonnet|haiku|fable)-(\d+(?:-\d{1,2})?)(?:-\d{8})?$/;
const PREFERRED_MODEL = 'gpt-6.1-sol';
export const CODEX_CATALOG_FILENAME = 'xingren-models.json';

export function buildCodexCatalog(rows) {
  const ids = new Set(
    rows.map(({ id }) => id).filter((id) =>
      /^gpt-\d[\w.-]*$/.test(id) || CLAUDE_MODEL.test(id) || id === 'codex-auto-review',
    ),
  );
  const ordered = [...ids].sort((a, b) => a.localeCompare(b));
  if (ids.has(PREFERRED_MODEL)) {
    ordered.splice(ordered.indexOf(PREFERRED_MODEL), 1);
    ordered.unshift(PREFERRED_MODEL);
  }
  return {
    models: ordered.map((id, priority) => {
      const claude = CLAUDE_MODEL.exec(id);
      const family = claude && claude[1];
      const version = claude && claude[2].replaceAll('-', '.');
      const displayName = claude ? `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version}` : id;
      return {
        slug: id,
        display_name: displayName,
        description: displayName,
        visibility: 'list',
        supported_in_api: true,
        priority,
        shell_type: 'shell_command',
        base_instructions: 'You are Codex, a coding assistant. Use the available tools to carry out the user’s request and verify your work.',
        supported_reasoning_levels: claude ? [] : ['low', 'medium', 'high'].map((effort) => ({ effort, description: effort })),
        ...(claude ? {} : { default_reasoning_level: 'medium', apply_patch_tool_type: 'freeform' }),
        supports_reasoning_summaries: false,
        support_verbosity: false,
        supports_parallel_tool_calls: !claude,
        supports_search_tool: false,
        truncation_policy: { mode: 'tokens', limit: 10000 },
        experimental_supported_tools: [],
        input_modalities: claude ? ['text'] : ['text', 'image'],
        context_window: claude ? 128000 : 272000,
      };
    }),
  };
}

export function buildCodexConfig(catalog) {
  const model = catalog.models[0]?.slug;
  if (!model) throw new Error('此令牌当前没有可导入的 Codex 模型。');
  return [
    'model = ' + JSON.stringify(model),
    'model_provider = "aiphui"',
    'model_catalog_json = "' + CODEX_CATALOG_FILENAME + '"',
    '',
    '[model_providers.aiphui]',
    'name = "AIPHUI"',
    'base_url = "https://api.aiphui.top/v1"',
    'env_key = "AIPHUI_API_KEY"',
    'wire_api = "responses"',
    '',
  ].join('\n');
}
