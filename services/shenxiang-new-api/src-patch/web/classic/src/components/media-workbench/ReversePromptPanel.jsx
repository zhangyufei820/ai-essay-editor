/*
Copyright (C) 2025 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextArea, Tag } from '@douyinfe/semi-ui';
import { IconEyeOpened, IconCopy, IconRefresh } from '@douyinfe/semi-icons';
import './ReversePromptPanel.css';

/**
 * 图像反推提示词面板
 * 所有逻辑和状态通过 props 传入
 */
export function ReversePromptPanel({
  file,
  onFileChange,
  reversePromptText,
  onReversePromptTextChange,
  isRunning,
  onStartReverse,
  onCopyResult,
  onApplyResult,
  message,
  disabled = false,
  modelName,
  imageWorkflow,
  fileDrop,
  modelSelector,
}) {
  const { t } = useTranslation('studio');
  return (
    <div className='mp-reverse-prompt-panel'>
      <div className='mp-reverse-header'>
        <div>
          <h3 className='mp-section-title'>
            {t('图像提示词反推')}
            <span className='mp-section-meta'>{modelName}</span>
          </h3>
        </div>
        <Tag color='cyan'>{t('识图反推')}</Tag>
      </div>

      <div className='mp-reverse-body'>
        {fileDrop ? (
          <div className='mp-reverse-upload-section'>{fileDrop}</div>
        ) : null}

        <div className='mp-reverse-output-section'>
          {modelSelector}
          <TextArea
            value={reversePromptText}
            autosize={{ minRows: 4, maxRows: 8 }}
            onChange={onReversePromptTextChange}
            disabled={imageWorkflow === 'generate'}
            placeholder={
              imageWorkflow === 'generate'
                ? t(
                    '文生图模式下此框仅展示反推结果，请在上方"画面描述"输入提示词。',
                  )
                : t('反推完成后，提示词会出现在这里，并自动写入上方画面描述。')
            }
            className='mp-reverse-textarea'
            aria-label={t('反推提示词')}
          />

          <div className='mp-reverse-actions'>
            <Button
              theme='solid'
              type='primary'
              icon={<IconEyeOpened />}
              loading={isRunning}
              disabled={!file || disabled}
              onClick={onStartReverse}
              data-xr-agent='media-reverse-prompt'
            >
              {t('开始反推')}
            </Button>
            <Button
              icon={<IconCopy />}
              disabled={!reversePromptText.trim()}
              onClick={onCopyResult}
            >
              {t('复制')}
            </Button>
            <Button
              icon={<IconRefresh />}
              disabled={!reversePromptText.trim()}
              onClick={onApplyResult}
            >
              {t('套用')}
            </Button>
          </div>

          {message && (
            <div
              className='mp-reverse-message'
              role='status'
              aria-live='polite'
            >
              {message}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
