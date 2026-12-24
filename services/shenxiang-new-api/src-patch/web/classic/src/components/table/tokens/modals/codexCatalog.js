// A custom provider needs a Codex-native catalog. Derive its entries from the
// authenticated model list so account permissions also govern the picker.
const CLAUDE_MODEL = /^claude-(opus|sonnet|haiku|fable)-(\d+(?:-\d{1,2})?)(?:-\d{8})?$/;
export const CODEX_CATALOG_URL = 'https://api.aiphui.top/v1/models';
const CLAUDE_VISION_MODELS = new Set(['claude-opus-5-5']);
const GEMINI_MODELS = new Map([
  ['gemini-4-neon', 'Gemini 4 Neon'],
  ['gemini-4-argon', 'Gemini 4 Argon'],
  ['gemini-4-hydrogen', 'Gemini 4 Hydrogen'],
  ['gemini-3.8-flash', 'Gemini 3.8 Flash'],
  ['gemini-3.7-flash', 'Gemini 3.7 Flash'],
  ['gemini-3.6-flash', 'Gemini 3.6 Flash'],
]);
const GEMINI_REASONING_MODELS = new Set([
  'gemini-4-neon',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
]);
const PREFERRED_MODEL = 'gpt-6.1-sol';
const GPT_EXTENDED_REASONING_MODELS = new Set(['gpt-6.3-astra']);
const REVIEWER_PRIORITY = ['codex-auto-review', 'gpt-5.6-sol', 'gpt-6.2-sol'];
const STANDARD_EFFORTS = ['low', 'medium', 'high'];
const ADAPTIVE_EFFORTS = [...STANDARD_EFFORTS, 'xhigh', 'max'];
const CLAUDE_EFFORTS = {
  'claude-opus-4-6': ADAPTIVE_EFFORTS,
  'claude-opus-4-7': ADAPTIVE_EFFORTS,
  'claude-opus-4-8': ADAPTIVE_EFFORTS,
  'claude-opus-5': ADAPTIVE_EFFORTS,
  'claude-opus-5-5': ADAPTIVE_EFFORTS,
  'claude-opus-5-6': ADAPTIVE_EFFORTS,
  'claude-sonnet-4-6': ADAPTIVE_EFFORTS,
  'claude-sonnet-5': ADAPTIVE_EFFORTS,
  'claude-sonnet-5-5': ADAPTIVE_EFFORTS,
  'claude-haiku-4-5-20251001': STANDARD_EFFORTS,
};
export function buildCodexCatalog(rows) {
  const ids = new Set(
    rows.map(({ id }) => id).filter((id) =>
      /^gpt-\d[\w.-]*$/.test(id) || CLAUDE_MODEL.test(id) || GEMINI_MODELS.has(id) || id === 'codex-auto-review',
    ),
  );
  const ordered = [...ids].sort((a, b) => a.localeCompare(b));
  const reviewer = REVIEWER_PRIORITY.find((id) => ids.has(id));
  if (ids.has(PREFERRED_MODEL)) {
    ordered.splice(ordered.indexOf(PREFERRED_MODEL), 1);
    ordered.unshift(PREFERRED_MODEL);
  }
  return {
    models: ordered.map((id, priority) => {
      const claude = CLAUDE_MODEL.exec(id);
      const family = claude && claude[1];
      const version = claude && claude[2].replaceAll('-', '.');
      const geminiName = GEMINI_MODELS.get(id);
      const openai = !claude && !geminiName;
      const displayName = claude
        ? `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version}`
        : geminiName ?? id;
      const efforts = GPT_EXTENDED_REASONING_MODELS.has(id)
        ? [...STANDARD_EFFORTS, 'xhigh', 'max']
        : openai || GEMINI_REASONING_MODELS.has(id)
          ? STANDARD_EFFORTS
          : (CLAUDE_EFFORTS[id] ?? []);
      return {
        slug: id,
        display_name: displayName,
        description: displayName,
        visibility: 'list',
        supported_in_api: true,
        priority,
        shell_type: 'shell_command',
        base_instructions: 'You are Codex, a coding assistant. Use the available tools to carry out the user’s request and verify your work.',
        supported_reasoning_levels: efforts.map((effort) => ({ effort, description: effort })),
        ...(id === 'gpt-6.3-astra' ? { multi_agent_reasoning_effort: 'max' } : {}),
        ...(reviewer ? { auto_review_model_override: reviewer } : {}),
        ...(efforts.length ? { default_reasoning_level: id === 'gemini-4-hydrogen' ? 'low' : 'medium' } : {}),
        ...(openai ? { apply_patch_tool_type: 'freeform' } : {}),
        supports_reasoning_summaries: Boolean(claude && efforts.length),
        support_verbosity: false,
        supports_parallel_tool_calls: openai,
        supports_search_tool: false,
        truncation_policy: { mode: 'tokens', limit: 10000 },
        experimental_supported_tools: [],
        input_modalities: openai || CLAUDE_VISION_MODELS.has(id) ? ['text', 'image'] : ['text'],
        context_window: geminiName ? 32000 : claude ? 128000 : 272000,
      };
    }),
  };
}

export function buildCodexConfig(catalog, { platform = 'unix' } = {}) {
  const model = catalog.models[0]?.slug;
  if (!model) throw new Error('此令牌当前没有可导入的 Codex 模型。');
  const windowsAuthCommand = [
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      "[Console]::Write((Get-Content -Raw (Join-Path $HOME '.codex/aiphui_api_key')).Trim())",
    ],
  ];
  const unixAuthCommand = [
    '/bin/sh',
    ['-c', 'cat "$HOME/.codex/aiphui_api_key"'],
  ];
  const [authCommand, authArgs] =
    platform === 'windows' ? windowsAuthCommand : unixAuthCommand;
  return [
    'model = ' + JSON.stringify(model),
    'model_provider = "aiphui"',
    '',
    '[features]',
    'api_key_model_discovery = true',
    '',
    '[model_providers.aiphui]',
    'name = "AIPHUI"',
    'base_url = "https://api.aiphui.top/v1"',
    'model_catalog_url = ' + JSON.stringify(CODEX_CATALOG_URL),
    'wire_api = "responses"',
    '',
    '[model_providers.aiphui.auth]',
    'command = ' + JSON.stringify(authCommand),
    'args = ' + JSON.stringify(authArgs),
    'timeout_ms = 5000',
    'refresh_interval_ms = 0',
    '',
  ].join('\n');
}
