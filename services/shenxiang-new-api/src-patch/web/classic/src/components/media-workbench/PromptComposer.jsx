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

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextArea, Switch, Tooltip } from '@douyinfe/semi-ui';
import { IconCopy, IconDelete, IconRefresh } from '@douyinfe/semi-icons';
import './PromptComposer.css';

/**
 * Prompt 编辑器组件
 * 所有事件通过 props 传入，保持原有逻辑
 */
export function PromptComposer({
  prompt,
  onPromptChange,
  promptMaxLength = 10000,
  supportsNegativePrompt = true,
  negativePrompt,
  onNegativePromptChange,
  negativePromptEnabled = false,
  onNegativePromptEnabledChange,
  negativePromptPreset = '',
  onCopy,
  onClear,
  promptTextareaRef,
  onPromptClick,
  onPromptKeyUp,
  onPromptKeyDown,
  onCompositionStart,
  onCompositionEnd,
  mentionMenu,
  onReverseClick,
}) {
  const { t } = useTranslation('studio');
  const promptLimit = Math.max(1, Number(promptMaxLength) || 10000);
  const promptLength = Array.from(String(prompt || '').trim()).length;
  const promptValue = String(prompt || '');
  const promptOverLimit = promptLength > promptLimit;
  const [negativeExpanded, setNegativeExpanded] = useState(false);
  const promptStructures = [
    {
      key: 'frame',
      label: t('结构骨架'),
      text: t('主体：\n场景：\n光线：\n镜头：\n风格：\n用途：'),
    },
    {
      key: 'poster',
      label: t('商业海报'),
      text: t(
        '主体：\n产品/人物：\n核心卖点：\n场景氛围：\n光线与色彩：\n构图与留白：\n用途：商业海报',
      ),
    },
    {
      key: 'product',
      label: t('产品摄影'),
      text: t(
        '主体：产品特写\n材质细节：\n背景：\n光线：柔和棚拍光\n镜头：近景，清晰边缘\n风格：高级产品摄影',
      ),
    },
    {
      key: 'video-shot',
      label: t('视频镜头'),
      text: t('主体：\n动作：\n场景：\n镜头运动：\n光线：\n节奏：\n画幅用途：'),
    },
  ];
  const promptAtoms = [
    {
      key: 'subject',
      label: t('主体'),
      hint: t('谁或什么是主角'),
      text: t('主体：'),
    },
    {
      key: 'scene',
      label: t('场景'),
      hint: t('地点、时代、环境'),
      text: t('场景：'),
    },
    {
      key: 'light',
      label: t('光线'),
      hint: t('自然光、棚拍、夜景'),
      text: t('光线：'),
    },
    {
      key: 'camera',
      label: t('镜头'),
      hint: t('角度、景别、运动'),
      text: t('镜头：'),
    },
    {
      key: 'style',
      label: t('风格'),
      hint: t('质感、艺术方向'),
      text: t('风格：'),
    },
    {
      key: 'usage',
      label: t('用途'),
      hint: t('海报、商品图、短片'),
      text: t('用途：'),
    },
  ];
  const handleNegativeSwitch = (checked) => {
    onNegativePromptEnabledChange?.(checked);
    setNegativeExpanded(Boolean(checked));
  };
  const applyPromptStructure = (text) => {
    const nextPrompt = promptValue.trim() ? `${promptValue}\n\n${text}` : text;
    onPromptChange?.(nextPrompt);
  };
  const insertPromptAtom = (text) => {
    const prefix = promptValue.trim() ? '\n' : '';
    onPromptChange?.(`${promptValue}${prefix}${text}`);
  };
  const openPromptAssistant = () => {
    window.dispatchEvent(new CustomEvent('aiphui:open-api-teacher'));
  };

  useEffect(() => {
    if (!negativePromptEnabled) {
      setNegativeExpanded(false);
    }
  }, [negativePromptEnabled]);

  return (
    <div className='mp-prompt-composer'>
      <div className='mp-prompt-header'>
        <div>
          <h3 className='mp-section-title'>{t('创作提示词')}</h3>
        </div>
        <div
          className='mp-prompt-toolbar'
          role='group'
          aria-label={t('提示词工具')}
        >
          <div className='mp-prompt-primary-tools'>
            <Tooltip content={t('打开 API 老师，协助整理提示词和页面操作')}>
              <Button
                size='small'
                theme='borderless'
                className='mp-btn-secondary'
                onClick={openPromptAssistant}
              >
                {t('提示词助手')}
              </Button>
            </Tooltip>
            {onReverseClick ? (
              <Tooltip content={t('跳转到图像反推面板')}>
                <Button
                  size='small'
                  theme='borderless'
                  icon={<IconRefresh />}
                  className='mp-btn-secondary'
                  onClick={onReverseClick}
                >
                  {t('反推填入')}
                </Button>
              </Tooltip>
            ) : null}
          </div>
        </div>
      </div>

      <div className='mp-prompt-creative-grid'>
        <div className='mp-prompt-editor-shell'>
          <div className='mp-prompt-input-container'>
            <TextArea
              aria-label={t('创作提示词')}
              ref={promptTextareaRef}
              value={prompt}
              autosize={{ minRows: 4, maxRows: 12 }}
              onChange={onPromptChange}
              onClick={onPromptClick}
              onKeyUp={onPromptKeyUp}
              onKeyDown={onPromptKeyDown}
              onCompositionStart={onCompositionStart}
              onCompositionEnd={onCompositionEnd}
              placeholder={t(
                '描述你想创作的画面，例如雨后街头的一家花店，暖色灯光映在湿润的路面上。',
              )}
              className='mp-prompt-textarea'
              data-xr-agent='media-prompt'
            />
            {mentionMenu}
          </div>
        </div>
      </div>

      <div className='mp-prompt-footer'>
        <div className='mp-prompt-utility-tools'>
          <Tooltip content={t('复制提示词')}>
            <Button
              size='small'
              theme='borderless'
              className='mp-btn-tool'
              icon={<IconCopy />}
              disabled={!promptValue.trim()}
              aria-label={t('复制提示词')}
              onClick={onCopy}
            />
          </Tooltip>
          <Tooltip content={t('清空提示词')}>
            <Button
              size='small'
              theme='borderless'
              icon={<IconDelete />}
              className='mp-btn-danger'
              disabled={!promptValue}
              aria-label={t('清空提示词')}
              onClick={onClear}
            />
          </Tooltip>
          <span
            className={
              promptOverLimit
                ? 'mp-prompt-counter is-over-limit'
                : 'mp-prompt-counter'
            }
          >
            {promptLength} / {promptLimit}
          </span>
          {promptOverLimit ? (
            <span className='mp-prompt-limit-message' role='status'>
              {t('超出当前模型上限，草稿已保留')}
            </span>
          ) : null}
        </div>
        <details className='mp-writing-tools'>
          <summary>{t('写作模板与片段')}</summary>
          <div
            className='mp-prompt-writing-rail'
            aria-label={t('提示词写作顺序')}
          >
            <div className='mp-prompt-rail-head'>
              <span>{t('写作顺序')}</span>
              <em>{t('点击任一节点插入结构片段')}</em>
            </div>
            <div className='mp-prompt-atom-rail'>
              {promptAtoms.map((item) => (
                <button
                  key={item.key}
                  type='button'
                  className='mp-prompt-atom-chip'
                  onClick={() => insertPromptAtom(item.text)}
                >
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </button>
              ))}
            </div>
          </div>

          <div
            className='mp-prompt-structure-row'
            aria-label={t('提示词结构模板')}
          >
            <span>{t('结构模板')}</span>
            <div className='mp-prompt-template-group'>
              <div className='mp-prompt-template-presets'>
                {promptStructures.map((item) => (
                  <button
                    key={item.key}
                    type='button'
                    className='mp-prompt-structure-chip'
                    onClick={() => applyPromptStructure(item.text)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </details>
      </div>

      {supportsNegativePrompt ? (
        <div
          className={
            negativeExpanded
              ? 'mp-negative-prompt-field is-expanded'
              : 'mp-negative-prompt-field'
          }
        >
          <div className='mp-negative-toggle'>
            <button
              type='button'
              className='mp-negative-toggle-main'
              onClick={() =>
                negativePromptEnabled
                  ? setNegativeExpanded((value) => !value)
                  : handleNegativeSwitch(true)
              }
              aria-expanded={negativeExpanded}
            >
              <span>{t('负面提示词')}</span>
              <strong>{negativePromptEnabled ? t('已开启') : t('关闭')}</strong>
            </button>
            <Switch
              size='small'
              checked={negativePromptEnabled}
              onChange={handleNegativeSwitch}
              aria-label={t('启用负面提示词')}
            />
          </div>
          {negativePromptEnabled && negativeExpanded ? (
            <TextArea
              aria-label={t('负面提示词')}
              value={negativePrompt}
              onChange={onNegativePromptChange}
              autosize={{ minRows: 2, maxRows: 5 }}
              placeholder={
                negativePromptPreset ||
                t('打开后自动填入通用图像/视频负面提示词，可继续编辑。')
              }
              className='mp-negative-prompt-input'
              data-xr-agent='media-negative-prompt'
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
