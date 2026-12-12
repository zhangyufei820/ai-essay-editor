import React, { useState } from 'react';
import { Button, Card, Space, Typography } from '@douyinfe/semi-ui';
import { API, showError } from '../../../../helpers';
import {
  buildCodexCatalog,
  buildCodexConfig,
  CODEX_CATALOG_FILENAME,
} from './codexCatalog';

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
              <Button type='primary' htmlType='button' onClick={() => download('config.toml', buildCodexConfig(catalog), 'text/plain')}>
                下载推荐配置（在线更新模型）
              </Button>
              <Button htmlType='button' onClick={() => download('config.toml', buildCodexConfig(catalog, { useLocalCatalog: true }), 'text/plain')}>
                下载旧版静态目录配置
              </Button>
              <Button htmlType='button' onClick={() => download(CODEX_CATALOG_FILENAME, JSON.stringify(catalog, null, 2), 'application/json')}>
                下载模型目录
              </Button>
            </Space>
            <Typography.Text type='secondary'>
              首次接入时，将下载的配置放入 Codex 配置目录（macOS 或 Linux 为 ~/.codex，Windows 为 %USERPROFILE%\.codex）。已有 config.toml 时，把 [features] 与 [model_providers.aiphui] 中的设置合并到现有段落，避免重复 TOML 表。将 AIPHUI_API_KEY 环境变量设为当前令牌的 Key，再打开 Codex。
            </Typography.Text>
            <Typography.Text type='secondary'>
              推荐近期 Codex 使用在线模型发现。配置开启 api_key_model_discovery 并通过 model_catalog_url 请求服务端目录，新增模型会自动进入 Codex 的模型列表。
            </Typography.Text>
            <Typography.Text type='secondary'>
              已使用本地静态目录的用户需一次性迁移：备份 config.toml，移除 model_catalog_json 配置项，导入推荐配置并彻底退出、重开 Codex。只要配置仍包含此项，Codex 就会优先读取本地目录，服务端新增模型不会自动出现。
            </Typography.Text>
          </>
        ) : (
          <Button htmlType='button' loading={loading} onClick={loadCatalog}>生成最新模型目录</Button>
        )}
      </Space>
    </Card>
  );
}
