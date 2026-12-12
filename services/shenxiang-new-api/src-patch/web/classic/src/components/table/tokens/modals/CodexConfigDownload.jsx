import React, { useState } from 'react';
import { Button, Card, Space, Typography } from '@douyinfe/semi-ui';
import { API, showError } from '../../../../helpers';
import { buildCodexCatalog, buildCodexConfig } from './codexCatalog';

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
        {catalog ? (
          <>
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
              将对应平台的 config.toml 和 aiphui_api_key 文件放入 Codex 配置目录。macOS / Linux 路径是 ~/.codex，Windows 路径是 %USERPROFILE%\.codex。macOS / Linux 用户还需执行 chmod 600 ~/.codex/aiphui_api_key。已有 config.toml 时，备份后合并 [features] 与 [model_providers.aiphui] 设置，确保保留 auth 子段并删除旧的 model_catalog_json 配置。随后完全退出并重开 Codex。
            </Typography.Text>
            <Typography.Text type='secondary'>
              配置通过本地认证命令读取 API Key，并从服务端在线获取可用模型。以后上架的新模型会进入模型列表，无需再次下载静态目录。
            </Typography.Text>
          </>
        ) : (
          <Button htmlType='button' loading={loading} onClick={loadCatalog}>生成最新模型目录</Button>
        )}
      </Space>
    </Card>
  );
}
