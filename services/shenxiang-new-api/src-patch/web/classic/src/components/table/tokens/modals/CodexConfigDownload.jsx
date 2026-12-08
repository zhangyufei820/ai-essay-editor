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
              <Button htmlType='button' onClick={() => download('config.toml', buildCodexConfig(catalog, { useLocalCatalog: false }), 'text/plain')}>
                下载自动更新配置
              </Button>
              <Button htmlType='button' onClick={() => download('config.toml', buildCodexConfig(catalog), 'text/plain')}>
                下载兼容配置
              </Button>
              <Button htmlType='button' onClick={() => download(CODEX_CATALOG_FILENAME, JSON.stringify(catalog, null, 2), 'application/json')}>
                下载模型目录
              </Button>
            </Space>
            <Typography.Text type='secondary'>
              首次接入时，将下载的配置放入 Codex 配置目录（macOS 或 Linux 为 ~/.codex，Windows 为 %USERPROFILE%\.codex）。已有 config.toml 时，合并下载文件中的同名配置项。将 AIPHUI_API_KEY 环境变量设为当前令牌的 Key，再打开 Codex。
            </Typography.Text>
            <Typography.Text type='secondary'>
              Codex 0.174 及更新版本可自动更新。已接入 AIPHUI 的用户可继续使用原 Key，从 config.toml 移除 model_catalog_json 配置项后彻底退出并重开 Codex。
            </Typography.Text>
            <Typography.Text type='secondary'>
              旧版 Codex 首次接入时需要下载兼容配置和模型目录。已有 model_catalog_json 的用户只需下载目录，替换该配置项指向的文件，再重开 Codex。
            </Typography.Text>
          </>
        ) : (
          <Button htmlType='button' loading={loading} onClick={loadCatalog}>生成最新模型目录</Button>
        )}
      </Space>
    </Card>
  );
}
