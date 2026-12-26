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

import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Input } from '@douyinfe/semi-ui';
import { IconSearch } from '@douyinfe/semi-icons';
import { Check, ChevronDown, Layers } from 'lucide-react';
import './ModelSelector.css';

function modelOptionDisplayLabel(model, t) {
  return String(model?.label || t('未命名模型')).trim();
}

function modelCapabilityDetails(model, mode, t) {
  const workflowLabels = {
    text: mode === 'image' ? t('文生图') : t('文生视频'),
    image: mode === 'image' ? t('参考图编辑') : t('图生视频'),
    'first-last': t('首尾帧'),
  };
  const workflows =
    mode === 'image'
      ? ['text', ...(model.edit ? ['image'] : [])]
      : model.workflows || ['text', 'image', 'first-last'];
  const details = [
    t('工坊支持：{{workflows}}', {
      workflows: workflows
        .map((workflow) =>
          model.workflowLabels?.[workflow]
            ? t(model.workflowLabels[workflow])
            : workflowLabels[workflow] || workflow,
        )
        .join(' / '),
    }),
  ];
  const labels = {
    adaptive: t('自适应'),
    custom: t('自定义'),
    auto: t('自动'),
    跟随参考图: t('跟随参考图'),
  };
  if (model.resolutions?.length) {
    const resolutions = model.resolutions.map(
      (value) => labels[value] || String(value).toUpperCase(),
    );
    details.push(
      t('清晰度：{{resolutions}}', { resolutions: resolutions.join(' / ') }),
    );
  }
  const sizes = model.sizes || [];
  const pixelSize = (value) => /^\d+\s*[x×]\s*\d+$/i.test(value);
  const dimensions = sizes.filter(pixelSize);
  const aspectRatios =
    model.aspectRatios || sizes.filter((value) => !pixelSize(value));
  if (aspectRatios.length) {
    details.push(
      t('画幅：{{ratios}}', {
        ratios: aspectRatios.map((value) => labels[value] || value).join(' / '),
      }),
    );
  }
  if (dimensions.length) {
    details.push(
      t('尺寸：{{sizes}} 像素', {
        sizes: dimensions.map((size) => size.replace(/x/i, '×')).join(' / '),
      }),
    );
  }
  const deliveryMethods = { url: 'URL', b64_json: 'Base64' };
  const formats = model.formats || [];
  const fileTypes = formats.filter((format) => !deliveryMethods[format]);
  const delivery = formats
    .map((format) => deliveryMethods[format])
    .filter(Boolean);
  if (fileTypes.length) {
    details.push(
      t('格式：{{formats}}', {
        formats: fileTypes.map((format) => format.toUpperCase()).join(' / '),
      }),
    );
  }
  if (delivery.length) {
    details.push(t('交付方式：{{methods}}', { methods: delivery.join(' / ') }));
  }
  const durations = model.durations || [];
  if (durations.length) {
    const continuous = durations.every(
      (duration, index) => duration === durations[0] + index,
    );
    const seconds =
      continuous && durations.length > 1
        ? `${durations[0]}–${durations[durations.length - 1]}`
        : durations.join(' / ');
    details.push(t('时长：{{seconds}} 秒', { seconds }));
  }
  if (model.referenceLimits) {
    const media = { image: t('图片'), video: t('视频'), audio: t('音频') };
    const inputs = Object.entries(model.referenceLimits)
      .filter(([, count]) => count > 0)
      .map(([type, count]) =>
        t('{{kind}} {{amount}} 个', {
          kind: media[type] || type,
          amount: count,
        }),
      );
    if (inputs.length)
      details.push(t('参考素材：{{inputs}}', { inputs: inputs.join(' / ') }));
  }
  if (model.maxReferenceImages) {
    details.push(
      t('参考图片：最多 {{max}} 张', { max: model.maxReferenceImages }),
    );
  }
  if (model.maxCount) {
    details.push(t('单次输出：最多 {{max}} 张', { max: model.maxCount }));
  }
  if (model.supportsFace === true) details.push(t('人脸素材：支持'));
  if (model.supportsFace === false) details.push(t('人脸素材：不支持'));

  return details;
}

function modelSearchText(model, mode, t) {
  return [
    modelOptionDisplayLabel(model, t),
    model.seedance26 ? model.value : '',
    model.vendor,
    model.badge,
    model.statusLabel,
    model.priceLabel,
    model.hint,
    ...modelCapabilityDetails(model, mode, t),
  ]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase();
}

export function ModelSelector({
  models = [],
  selectedModel,
  onSelectModel,
  mode = 'image',
}) {
  const { t } = useTranslation('studio');
  const detailsIdPrefix = useId();
  const triggerRef = useRef(null);
  const listRef = useRef(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedModel, setExpandedModel] = useState('');

  const currentModel =
    models.find((m) => m.value === selectedModel) || models[0];
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
  const filteredModels = normalizedQuery
    ? models.filter((model) =>
        modelSearchText(model, mode, t).includes(normalizedQuery),
      )
    : models;

  const closeModal = () => {
    setIsModalOpen(false);
    setSearchQuery('');
    setExpandedModel('');
  };

  const handleSelectModel = (modelValue) => {
    onSelectModel(modelValue);
    closeModal();
  };

  const handleSearchKey = (event) => {
    if (event.nativeEvent.isComposing || !filteredModels.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      listRef.current?.querySelector('.mp-model-option-select')?.focus();
    } else if (
      event.key === 'Enter' &&
      normalizedQuery &&
      filteredModels.length === 1
    ) {
      event.preventDefault();
      handleSelectModel(filteredModels[0].value);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type='button'
        className='mp-model-line'
        aria-haspopup='dialog'
        aria-expanded={isModalOpen}
        disabled={!currentModel}
        onClick={() => setIsModalOpen(true)}
      >
        <Layers size={18} aria-hidden='true' />
        <strong>
          {currentModel
            ? modelOptionDisplayLabel(currentModel, t)
            : t('暂无可用模型')}
        </strong>
        <small>{t('更换模型')}</small>
        <ChevronDown size={16} aria-hidden='true' />
      </button>

      <Modal
        title={mode === 'image' ? t('选择图像模型') : t('选择视频模型')}
        visible={isModalOpen}
        getPopupContainer={() =>
          triggerRef.current?.closest('.mp-page') || document.body
        }
        maskFixed
        centered
        onCancel={closeModal}
        footer={null}
        width='min(720px, calc(100vw - 24px))'
        className='mp-model-selector-modal'
      >
        <Input
          prefix={<IconSearch aria-hidden='true' />}
          aria-label={t('搜索模型名称、价格或能力')}
          placeholder={t('搜索模型名称、价格或能力')}
          autoFocus={
            isModalOpen && window.matchMedia('(pointer: fine)').matches
          }
          value={searchQuery}
          onKeyDown={handleSearchKey}
          onChange={(value) => {
            setSearchQuery(value);
            setExpandedModel('');
            listRef.current?.scrollTo(0, 0);
          }}
          className='mp-model-search'
        />

        <div className='mp-model-list' ref={listRef}>
          {filteredModels.map((model, index) => {
            const isSelected = currentModel?.value === model.value;
            const isExpanded = expandedModel === model.value;
            const detailsId = `${detailsIdPrefix}-details-${index}`;
            const details = modelCapabilityDetails(model, mode, t);

            return (
              <article
                key={model.value}
                className={`mp-model-option ${isSelected ? 'active' : ''}`}
              >
                <button
                  type='button'
                  className='mp-model-option-select'
                  aria-pressed={isSelected}
                  aria-label={[
                    modelOptionDisplayLabel(model, t),
                    model.priceLabel,
                    model.statusLabel,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  onClick={() => handleSelectModel(model.value)}
                >
                  <span className='mp-model-option-main'>
                    <span className='mp-model-option-header'>
                      <span className='mp-model-option-identity'>
                        <span className='mp-model-option-name'>
                          {modelOptionDisplayLabel(model, t)}
                        </span>
                        {model.vendor && (
                          <span className='mp-model-option-vendor'>
                            {model.vendor}
                          </span>
                        )}
                      </span>
                      {model.badge && (
                        <span className='mp-model-option-badge'>
                          {model.badge}
                        </span>
                      )}
                      {isSelected && (
                        <span className='mp-model-selected'>
                          <Check size={15} aria-hidden='true' />
                          {t('当前使用')}
                        </span>
                      )}
                    </span>

                    {(model.statusLabel || model.priceLabel) && (
                      <span className='mp-model-option-meta'>
                        {model.priceLabel && (
                          <span className='mp-model-option-price'>
                            {model.priceLabel.split(' / ').map((price) => (
                              <span key={price}>{price}</span>
                            ))}
                          </span>
                        )}
                        {model.statusLabel && (
                          <span className='mp-model-option-status-label'>
                            {model.statusLabel}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                </button>

                {(model.hint || details.length > 0) && (
                  <>
                    <button
                      type='button'
                      className='mp-model-option-details-toggle'
                      aria-expanded={isExpanded}
                      aria-controls={detailsId}
                      aria-label={
                        isExpanded
                          ? t('收起能力说明，{{model}}', {
                              model: modelOptionDisplayLabel(model, t),
                            })
                          : t('查看能力说明，{{model}}', {
                              model: modelOptionDisplayLabel(model, t),
                            })
                      }
                      onClick={() =>
                        setExpandedModel(isExpanded ? '' : model.value)
                      }
                    >
                      <span>
                        {isExpanded ? t('收起能力说明') : t('查看能力说明')}
                      </span>
                      <ChevronDown size={17} aria-hidden='true' />
                    </button>
                    <div
                      id={detailsId}
                      className='mp-model-option-details'
                      hidden={!isExpanded}
                    >
                      {details.length > 0 && (
                        <ul className='mp-model-option-capabilities'>
                          {details.map((detail, detailIndex) => (
                            <li key={`${detailIndex}-${detail}`}>{detail}</li>
                          ))}
                        </ul>
                      )}
                      {model.hint && (
                        <p className='mp-model-option-hint'>{model.hint}</p>
                      )}
                    </div>
                  </>
                )}
              </article>
            );
          })}
          {filteredModels.length === 0 && (
            <div className='mp-model-empty' role='status'>
              {t('没有找到匹配的模型')}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
