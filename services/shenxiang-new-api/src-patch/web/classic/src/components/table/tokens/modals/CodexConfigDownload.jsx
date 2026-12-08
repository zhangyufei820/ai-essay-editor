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
        <Typography.Text strong>导入 Codex 客户端</Typography.Text>
        {catalog ? (
          <>
            <Typography.Text>可选模型：{catalog.models.map((model) => model.display_name).join('、')}</Typography.Text>
            <Space wrap>
              <Button htmlType='button' onClick={() => download('config.toml', buildCodexConfig(catalog), 'text/plain')}>
                下载 config.toml
              </Button>
              <Button htmlType='button' onClick={() => download(CODEX_CATALOG_FILENAME, JSON.stringify(catalog, null, 2), 'application/json')}>
                下载模型目录
              </Button>
            </Space>
            <Typography.Text type='secondary'>
              将两个文件放入 Codex 配置目录（macOS 或 Linux 为 ~/.codex，Windows 为 %USERPROFILE%\.codex）。已有 config.toml 时，合并下载文件中的同名配置项。将 AIPHUI_API_KEY 环境变量设为当前令牌的 Key，再重启 Codex。在模型菜单或 CLI 的 /model 中切换。
            </Typography.Text>
            <Typography.Text type='secondary'>
              已经导入过配置时，重新下载模型目录，替换 model_catalog_json 指向的文件，再重启 Codex。这样可以更新模型列表和图像输入支持。
            </Typography.Text>
          </>
        ) : (
          <Button htmlType='button' loading={loading} onClick={loadCatalog}>读取模型并生成配置</Button>
        )}
      </Space>
    </Card>
  );
}
