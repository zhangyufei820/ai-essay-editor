const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

global.window = {};

const {
  validateCodexTokenPayload,
  configLinesForOS,
  windowsAiphuiConfigCommand,
  macAiphuiConfigCommand,
  windowsManualAiphuiConfigCommand,
  macManualAiphuiConfigCommand,
  aiphuiConfigTemplate,
  localAiphuiErrorType,
} = require('./xingren-api-onboarding-assistant.js');

const validPayload = {
  success: true,
  key: 'sk-test-key-abcdefghijklmnopqrstuvwxyz',
  masked_key: 'sk-t**********wxyz',
  token_id: 717,
  token_type: 'monthly_card',
  token_owner_id: 107,
  account_id: 107,
  billing_mode: 'subscription_only',
};

test('accepts a complete payload owned by the current account', () => {
  assert.equal(validateCodexTokenPayload(validPayload, '107'), validPayload);
});

test('rejects failure or cross-account payloads before configuration', () => {
  const invalidPayloads = [
    {},
    { ...validPayload, success: false },
    { ...validPayload, token_owner_id: 15 },
    { ...validPayload, account_id: 15 },
    { ...validPayload, token_id: 0 },
    { ...validPayload, billing_mode: 'account_preference' },
    { ...validPayload, masked_key: '' },
  ];

  for (const payload of invalidPayloads) {
    assert.throws(() => validateCodexTokenPayload(payload, '107'));
  }
});

test('generated Codex configurations use the online model catalog', () => {
  const expectedCatalog = 'model_catalog_url = "https://api.aiphui.top/v1/models"';
  const windowsConfiguration = configLinesForOS('gpt-6.3-astra', 'windows').join('\n');
  const macConfiguration = configLinesForOS('gpt-6.3-astra', 'mac').join('\n');
  const configurations = [
    windowsConfiguration,
    macConfiguration,
    aiphuiConfigTemplate('gpt-6.3-astra'),
  ];

  for (const configuration of configurations) {
    assert.match(configuration, /api_key_model_discovery = true/);
    assert.ok(configuration.includes(expectedCatalog));
    assert.doesNotMatch(configuration, /model_catalog_json|env_key/);
  }
  assert.match(windowsConfiguration, /command = "powershell\.exe"/);
  assert.match(windowsConfiguration, /aiphui_api_key/);
  assert.match(macConfiguration, /command = "\/bin\/sh"/);
  assert.match(macConfiguration, /cat \\"\$HOME\/\.codex\/aiphui_api_key\\"/);
});

test('Windows and macOS setup commands install online discovery and store credentials locally', () => {
  const apiKey = 'sk-test-key-that-must-not-be-embedded';
  const commands = [
    windowsAiphuiConfigCommand('gpt-6.3-astra'),
    macAiphuiConfigCommand('gpt-6.3-astra'),
  ];

  for (const command of commands) {
    assert.match(command, /api_key_model_discovery/);
    assert.match(command, /model_catalog_url/);
    assert.match(command, /aiphui_api_key/);
    assert.doesNotMatch(command, /model_catalog_json\s*=/);
    assert.doesNotMatch(command, /env_key\s*=/);
    assert.doesNotMatch(command, new RegExp(apiKey));
    assert.doesNotMatch(command, /Get-Content -Path \$configPath/);
  }

  assert.match(commands[0], /currentSection -eq ""/);
  assert.match(commands[0], /currentSection -eq "model_providers\.aiphui"/);
  assert.match(commands[0], /RemoveAt\(\$i\)/);
  assert.match(commands[0], /\\s\*\(\?:#\.\*\)\?\$/);
  assert.match(commands[0], /Set-Acl -Path \$keyTemp -AclObject \$acl -ErrorAction Stop/);
  assert.match(commands[0], /AreAccessRulesProtected/);
  assert.match(commands[0], /当前用户没有凭据文件的完全控制权限/);
  assert.match(commands[1], /section == "" && key == "model_catalog_json"/);
  assert.match(commands[1], /section == "model_providers\.aiphui" && key == "env_key"/);
});

test('TLS catalog errors identify the canonical host without disabling verification', () => {
  assert.equal(
    localAiphuiErrorType('TLS certificate verification failed for https://api.aihui.top/v1/models'),
    'err-tls',
  );
});

test('macOS setup migrates a static catalog while preserving other user configuration', {
  skip: process.platform === 'win32',
}, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-online-catalog-'));
  const codexDirectory = path.join(home, '.codex');
  const configPath = path.join(codexDirectory, 'config.toml');
  const apiKey = 'sk-test-key-that-must-not-be-printed';
  fs.mkdirSync(codexDirectory, { recursive: true });
  fs.writeFileSync(configPath, [
    'model = "gpt-6.1-sol"',
    'model_provider = "aiphui"',
    'model_catalog_json = "xingren-models.json"',
    'approval_policy = "on-request"',
    'sandbox_mode = "workspace-write"',
    '',
    '[features]',
    'api_key_model_discovery = false',
    'experimental_feature = true',
    '',
    '[model_providers.aiphui]',
    'name = "AIPHUI"',
    'base_url = "https://api.aiphui.top/v1"',
    'env_key = "AIPHUI_API_KEY"',
    'wire_api = "responses"',
    '',
    '[model_providers.other]',
    'name = "Other provider"',
    'base_url = "https://example.test/v1"',
    'env_key = "OTHER_API_KEY"',
    '',
    '[mcp_servers.sample]',
    'command = "node"',
    'args = ["server.js"]',
    'env = { TOKEN = "mcp-secret-marker" }',
    '',
    '[projects."/tmp/codex-work"]',
    'trust_level = "trusted"',
    '',
  ].join('\n'));

  try {
    const output = execFileSync('/bin/bash', ['-c', macAiphuiConfigCommand('gpt-6.3-astra')], {
      env: { ...process.env, HOME: home },
      input: apiKey + '\n',
      encoding: 'utf8',
    });
    const mergedConfig = fs.readFileSync(configPath, 'utf8');
    const storedKey = fs.readFileSync(path.join(codexDirectory, 'aiphui_api_key'), 'utf8');
    const mode = fs.statSync(path.join(codexDirectory, 'aiphui_api_key')).mode & 0o777;

    assert.doesNotMatch(mergedConfig, /^model_catalog_json\s*=/m);
    assert.doesNotMatch(mergedConfig, /^\s*env_key\s*=\s*"AIPHUI_API_KEY"/m);
    assert.match(mergedConfig, /^api_key_model_discovery = true$/m);
    assert.match(mergedConfig, /^model_catalog_url = "https:\/\/api\.aiphui\.top\/v1\/models"$/m);
    assert.match(mergedConfig, /^experimental_feature = true$/m);
    assert.match(mergedConfig, /^name = "Other provider"$/m);
    assert.match(mergedConfig, /^env_key = "OTHER_API_KEY"$/m);
    assert.match(mergedConfig, /mcp-secret-marker/);
    assert.match(mergedConfig, /trust_level = "trusted"/);
    assert.ok(fs.readdirSync(codexDirectory).some((name) => name.startsWith('config.toml.bak.')));
    execFileSync('python3', [
      '-c',
      'import pathlib, sys, tomllib; tomllib.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))',
      configPath,
    ]);
    assert.equal(storedKey, apiKey);
    assert.equal(mode, 0o600);
    assert.doesNotMatch(output, new RegExp(apiKey));
    assert.doesNotMatch(output, /mcp-secret-marker/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('manual setup commands prompt for a key without printing it', () => {
  const windowsCommand = windowsManualAiphuiConfigCommand('gpt-6.3-astra');
  const macCommand = macManualAiphuiConfigCommand('gpt-6.3-astra');

  assert.match(windowsCommand, /Read-Host/);
  assert.match(macCommand, /IFS= read -rs AIPHUI_API_KEY/);
  assert.match(windowsCommand + macCommand, /aiphui_api_key/);
  assert.doesNotMatch(windowsCommand + macCommand, /AIPHUI_API_KEY = \$env:AIPHUI_API_KEY|AIPHUI_API_KEY = \$AIPHUI_API_KEY/);
});

test('initializes in a browser even when a CommonJS global exists', () => {
  const documentEvents = [];
  const windowEvents = [];
  const context = {
    module: { exports: {} },
    document: {
      readyState: 'loading',
      addEventListener: (name) => documentEvents.push(name),
    },
    window: {
      addEventListener: (name) => windowEvents.push(name),
    },
  };

  vm.runInNewContext(fs.readFileSync(__filename.replace(/\.test\.cjs$/, '.js'), 'utf8'), context);

  assert.equal(typeof context.module.exports.validateCodexTokenPayload, 'function');
  assert.ok(documentEvents.includes('keydown'));
  assert.ok(documentEvents.includes('DOMContentLoaded'));
  assert.ok(windowEvents.includes('resize'));
  assert.ok(windowEvents.includes('aiphui:open-api-teacher'));
});
