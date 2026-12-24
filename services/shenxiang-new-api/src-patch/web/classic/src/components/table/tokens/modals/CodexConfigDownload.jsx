import React, { useState } from 'react';
import { Button, Card, Space, Typography } from '@douyinfe/semi-ui';
import { API, showError } from '../../../../helpers';
import { buildCodexCatalog, buildCodexConfig, CODEX_CATALOG_URL } from './codexCatalog';

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CodexConfigDownload({ tokenId }) {
  const [catalog, setCatalog] = useState(null);
  const [apiKey, setApiKey] = useState('');
  const [loading, setLoading] = useState(false);
  async function loadCatalog() {
    setLoading(true);
    try {
      const { data } = await API.post(`/api/token/${tokenId}/key`);
      if (!data.success || !data.data?.key) throw new Error();
      const key = data.data.key;
      const response = await fetch('/v1/models', {
        headers: { Authorization: 'Bearer ' + (key.startsWith('sk-') ? key : 'sk-' + key) },
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error();
      const payload = await response.json();
      const next = buildCodexCatalog(payload.data);
      if (!next.models.length) throw new Error();
      setCatalog(next);
      setApiKey(key);
    } catch {
      showError('无法读取此令牌的可用模型，请确认令牌已启用后重试。');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className='mb-2 !rounded-2xl'>
      <Space vertical align='start'>
        <Typography.Text strong>导入 Codex 或更新模型目录</Typography.Text>
        <Typography.Text>
          每个已启用账户都有包含 Claude Opus 5.6 的受管令牌。请到「令牌管理 → 星人 Codex 自动令牌 → 检查可用模型并生成配置」。切换在线目录后重启 Codex，再按需从模型菜单选择 Opus 5.6。
        </Typography.Text>
        <details className='break-words'>
          <summary className='cursor-pointer'>已有 AIPHUI 配置：切换到在线目录</summary>
          <ol className='list-decimal pl-5'>
            <li>备份 ~/.codex/config.toml（Windows：%USERPROFILE%\.codex\config.toml），删除文件顶层的 <code>model_catalog_json</code> 配置行。</li>
            <li>在 <code>[features]</code> 下设置 <code>api_key_model_discovery = true</code>。</li>
            <li>在 <code>[model_providers.aiphui]</code> 下设置 <code>model_catalog_url = &quot;{CODEX_CATALOG_URL}&quot;</code>。已有配置段直接修改，不要重复添加。</li>
            <li>保留原来的认证设置和密钥文件，无需重置或重新下载密钥。保存后完全退出并重开 Codex。</li>
          </ol>
        </details>
        {catalog ? (
          <>
            {!catalog.models.some(({ slug }) => slug === 'claude-opus-5-6') && (
              <Typography.Text type='warning'>
                此令牌暂未列出 Claude Opus 5.6。旧文本或个人令牌请改用「令牌管理 → 星人 Codex 自动令牌 → 检查可用模型并生成配置」。切换在线目录只读取该令牌已有权限，不会增加权限；重启 Codex 后从模型菜单按需选择 Opus 5.6。
              </Typography.Text>
            )}
            <Typography.Text>此令牌可用模型：{catalog.models.map((model) => model.display_name).join('、')}</Typography.Text>
            <Space wrap>
              <Button type='primary' htmlType='button' onClick={() => download('config.toml', buildCodexConfig(catalog, { platform: 'windows' }), 'text/plain')}>
                下载 Windows 配置
              </Button>
              <Button htmlType='button' onClick={() => download('config.toml', buildCodexConfig(catalog, { platform: 'unix' }), 'text/plain')}>
                下载 macOS / Linux 配置
              </Button>
              <Button htmlType='button' onClick={() => download('aiphui_api_key', apiKey, 'text/plain')}>
                下载 API Key 文件
              </Button>
            </Space>
            <Typography.Text type='secondary'>
              首次接入：将对应平台的 config.toml 和 aiphui_api_key 文件放入 ~/.codex（Windows：%USERPROFILE%\.codex）。macOS / Linux 用户还需执行 chmod 600 ~/.codex/aiphui_api_key。随后完全退出并重开 Codex。若已有配置，请按上方说明合并，不要覆盖原文件。
            </Typography.Text>
          </>
        ) : (
          <Button htmlType='button' loading={loading} onClick={loadCatalog}>检查可用模型并生成配置</Button>
        )}
      </Space>
    </Card>
  );
}
