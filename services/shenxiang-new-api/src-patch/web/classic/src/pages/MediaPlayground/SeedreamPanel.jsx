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

import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { studioPrice } from './studioLocale';
import {
  defaultSeedreamForm,
  SEEDREAM_INPUT_FORMATS,
  SEEDREAM_RATIOS,
  seedreamDimensions,
  seedreamQuote,
  validateSeedream,
  validateSeedreamImage,
} from './seedream.js';
import { ImagePlus, Sparkles } from 'lucide-react';
import StudioFraming, { useStudioFrame } from './StudioFraming';
import './SeedreamPanel.css';

const MODES = {
  text: {
    label: '文字生图',
    promptLabel: '你想画什么？',
    promptHint: '描述主体、场景和风格，用引号标出画面中的文字。',
    example: '一只橘猫坐在蓝色窗台上，午后阳光照在脸上，柔和的水彩插画风格。',
  },
  edit: {
    label: '参考图改图',
    promptLabel: '要改哪里，保留什么？',
    promptHint:
      '按上传顺序引用图片，例如“保留第 1 张的产品，参考第 2 张的配色”。',
    example:
      '保留第 1 张照片中的杯子和标志，把桌面换成浅色木纹，背景改为浅灰色。',
  },
  split: {
    label: '图层拆分',
    promptLabel: '想单独取出哪些元素？（选填）',
    promptHint: '留空时自动拆分，也可以指定人物、文字或图案。',
    example: '把海报的主标题、产品和背景分别拆开，保留各元素在原图中的位置。',
  },
};

const MB = 1024 * 1024;

function limitsFor(mode, policy = {}) {
  const configured = (value, fallback) =>
    Number.isFinite(value) && value > 0 ? value : fallback;
  return {
    perFile: Math.min(30 * MB, configured(policy?.max_image_bytes, 30 * MB)),
    total: Math.min(
      configured(policy?.max_total_bytes, 60 * MB),
      configured(policy?.global_total_bytes, 60 * MB),
    ),
    count:
      mode === 'split' ? 1 : Math.min(10, configured(policy?.max_images, 10)),
  };
}

function mb(bytes) {
  return Number((bytes / MB).toFixed(2));
}

function money(units) {
  return studioPrice(
    '¥' +
      (units / 10000).toLocaleString('zh-CN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
        useGrouping: false,
      }),
  );
}

async function inspectFile(file, mode, t) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () =>
        reject(new Error(t('图片无法读取，请重新导出为 JPG 或 PNG。')));
      image.src = url;
    });
    const info = {
      name: file.name,
      type: file.type,
      size: file.size,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
    const error = validateSeedreamImage(mode, info);
    if (error) throw new Error(t(error));
    return { ...info, file };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// The file stays in the browser until the user submits the generation request.
function useLocalImage(file) {
  const [image, setImage] = useState(null);
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setImage({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return file && image?.file === file ? image.url : undefined;
}

function ReferenceThumbnail({ source, index, selected, onSelect }) {
  const { t } = useTranslation('studio');
  const url = useLocalImage(source.file);
  return (
    <button
      type='button'
      className='sd-thumb'
      aria-label={t('预览第 {{number}} 张：{{name}}', {
        number: index + 1,
        name: source.name,
      })}
      aria-pressed={selected}
      onClick={onSelect}
    >
      {url && <img src={url} alt='' />}
    </button>
  );
}

function OutputChoices({
  label,
  name,
  options,
  selected,
  onSelect,
  renderAspect,
}) {
  const { t } = useTranslation('studio');
  return (
    <fieldset className='sd-choices'>
      <legend>{label}</legend>
      <div className='sd-options'>
        {options.map((value) => (
          <label key={value}>
            <input
              type='radio'
              name={name}
              value={value}
              checked={value === selected}
              onChange={() => onSelect(value)}
            />
            <span className={renderAspect ? 'mp-aspect-option' : undefined}>
              {renderAspect?.(value)}
              {value === 'auto'
                ? t('自动')
                : value === 'custom'
                  ? t('自定义')
                  : value}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function OutputSettings({ form, children }) {
  const { t } = useTranslation('studio');
  if (form.mode === 'split') return children;
  const background = {
    auto: '自动',
    transparent: '透明背景',
    opaque: '普通背景',
  };
  return (
    <details className='sd-output-settings'>
      <summary>
        {t('高级设置')}
        <span>
          {t(background[form.background])} · {form.format.toUpperCase()}
        </span>
      </summary>
      {children}
    </details>
  );
}

export default function SeedreamPanel({
  uploadPolicy,
  editSourceRef,
  renderAspect,
  onSubmit,
  submitting,
  taskMessage,
}) {
  const { t } = useTranslation('studio');
  const [mode, setMode] = useState('text');
  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(
      Object.keys(MODES).map((key) => [key, defaultSeedreamForm(key)]),
    ),
  );
  const [sources, setSources] = useState({ edit: [], split: [] });
  const [selectedReference, setSelectedReference] = useState(null);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const pending = useRef(false);
  const operation = useRef(0);
  const promptInput = useRef(null);
  useEffect(
    () => () => {
      operation.current += 1;
    },
    [],
  );

  const form = drafts[mode];
  const content = MODES[mode];
  const isSplit = mode === 'split';
  const inputFormats = SEEDREAM_INPUT_FORMATS[mode];
  const files = sources[mode] || [];
  const limits = limitsFor(mode, uploadPolicy);
  const fileCount = files.length;
  const sourceIndex = isSplit
    ? 0
    : Math.max(
        0,
        files.findIndex((item) => item.file === selectedReference),
      );
  // A split always takes one original, so its ceiling is knowable before file selection.
  const quoteInputCount = isSplit ? 1 : fileCount;
  const quote = seedreamQuote(form, quoteInputCount);
  const source = files[sourceIndex];
  const studioFrame = useStudioFrame(source?.file);
  const pixels = seedreamDimensions(form);
  const frame = isSplit ? source : pixels;
  const previewSize = frame ? `${frame.width}×${frame.height}` : '';
  const transparent = !isSplit && form.background === 'transparent';
  const invalid = validateSeedream(form, fileCount);
  const showInvalid = invalid && (mode !== 'text' || form.prompt.trim());
  function update(values) {
    setDrafts((previous) => ({
      ...previous,
      [mode]: { ...previous[mode], ...values },
    }));
    setSubmitError('');
  }

  function applySample(text) {
    update({
      prompt: [form.prompt.trimEnd(), text].filter(Boolean).join('\n'),
    });
    promptInput.current?.focus();
  }

  function changeMode(next) {
    operation.current += 1;
    setReading(false);
    setFileError('');
    setSubmitError('');
    setMode(next);
  }

  function selectFiles(event) {
    const picked = Array.from(event.target.files || []);
    event.target.value = '';
    if (!picked.length) return;
    return importFiles(picked, mode, isSplit ? [] : files, uploadPolicy);
  }

  useImperativeHandle(editSourceRef, () => (file, action, policy) => {
    changeMode('edit');
    const base = action === 'edit' ? [] : sources.edit;
    return importFiles([file], 'edit', base, policy, file);
  });

  async function importFiles(picked, targetMode, base, policy, selectedFile) {
    const limits = limitsFor(targetMode, policy);
    const inputFormats = SEEDREAM_INPUT_FORMATS[targetMode];
    const ticket = ++operation.current;
    setReading(true);
    setSubmitError('');
    setFileError('');
    try {
      if (base.length + picked.length > limits.count)
        throw new Error(
          t('本次最多选择 {{limit}} 张图片，请减少张数。', {
            limit: limits.count,
          }),
        );
      if (picked.some((file) => !Object.hasOwn(inputFormats, file.type)))
        throw new Error(
          t('请选择 {{formats}} 图片。', {
            formats: Object.values(inputFormats).join(' / '),
          }),
        );
      if (picked.some((file) => file.size > limits.perFile))
        throw new Error(
          t('单张图片超过 {{limit}} MB，请缩小图片后重选。', {
            limit: mb(limits.perFile),
          }),
        );
      if (
        [...base, ...picked].reduce((sum, file) => sum + file.size, 0) >
        limits.total
      )
        throw new Error(
          t('图片合计超过 {{limit}} MB，请减少张数或缩小图片。', {
            limit: mb(limits.total),
          }),
        );
      const checked = [];
      for (const file of picked) {
        if (ticket !== operation.current) return;
        try {
          checked.push(await inspectFile(file, targetMode, t));
        } catch (error) {
          throw new Error(
            t('{{name}}：{{reason}}', {
              name: file.name,
              reason: error.message,
            }),
          );
        }
      }
      if (ticket === operation.current) {
        setSources((previous) => ({
          ...previous,
          [targetMode]: [...base, ...checked],
        }));
        if (selectedFile) setSelectedReference(selectedFile);
      }
    } catch (error) {
      if (ticket === operation.current) setFileError(error.message);
    } finally {
      if (ticket === operation.current) setReading(false);
    }
  }

  function removeFile(index) {
    if (files[index]?.file === selectedReference) setSelectedReference(null);
    setSources((previous) => ({
      ...previous,
      [mode]: previous[mode].filter((_, i) => i !== index),
    }));
    setFileError('');
    setSubmitError('');
  }

  async function generate() {
    if (pending.current || submitting || invalid || reading) return;
    pending.current = true;
    setSubmitError('');
    try {
      await onSubmit(
        form,
        files.map((source) => source.file),
      );
    } catch (error) {
      setSubmitError(error.message);
    } finally {
      pending.current = false;
    }
  }

  return (
    <section
      className='mp-seedream'
      aria-label={t('豆包 Seedream 5.5 创作设置')}
    >
      <div className='sd-layout'>
        <div className='sd-main'>
          <div className='sd-modes' role='group' aria-label={t('创作方式')}>
            {Object.entries(MODES).map(([key, item]) => (
              <label key={key}>
                <input
                  type='radio'
                  name='seedream-mode'
                  value={key}
                  checked={mode === key}
                  onChange={() => changeMode(key)}
                />
                <span>{t(item.label)}</span>
              </label>
            ))}
          </div>
          {mode !== 'text' && (
            <section
              className='sd-uploads'
              aria-label={isSplit ? t('原始设计稿') : t('参考图片')}
            >
              <label className='sd-file'>
                <ImagePlus size={18} aria-hidden />
                {isSplit
                  ? source
                    ? t('更换原图')
                    : t('选择原图')
                  : t('选择参考图 · {{number}}/{{limit}}', {
                      number: fileCount,
                      limit: limits.count,
                    })}
                <input
                  type='file'
                  accept={Object.keys(inputFormats).join(',')}
                  multiple={!isSplit}
                  disabled={reading}
                  aria-describedby='sd-file-hint'
                  onChange={selectFiles}
                />
              </label>
              <details className='sd-guidance' id='sd-file-hint'>
                <summary>
                  {Object.values(inputFormats).join(' / ')} ·{' '}
                  {t('单张 ≤ {{limit}} MB', { limit: mb(limits.perFile) })}
                </summary>
                <p>
                  {isSplit
                    ? t('原图至少 262,144 像素。')
                    : t('每张宽高至少 15 像素。')}{' '}
                  {t(
                    '单张最多 3600 万像素，宽高比 1:16 至 16:1，合计最多 {{limit}} MB。',
                    { limit: mb(limits.total) },
                  )}
                </p>
              </details>
              {reading && <p role='status'>{t('正在检查图片尺寸…')}</p>}
              {fileError && (
                <p className='sd-error' role='alert'>
                  {fileError}
                </p>
              )}
              {!!fileCount && (
                <ol className='sd-files'>
                  {files.map((file, i) => (
                    <li key={i}>
                      <ReferenceThumbnail
                        source={file}
                        index={i}
                        selected={i === sourceIndex}
                        onSelect={() => setSelectedReference(file.file)}
                      />
                      <span>
                        {i + 1}. {file.name}
                        <small>
                          {t('{{width}} × {{height}} 像素', {
                            width: file.width,
                            height: file.height,
                          })}{' '}
                          · {mb(file.size)} MB
                        </small>
                      </span>
                      <button
                        type='button'
                        className='sd-link'
                        disabled={reading}
                        aria-label={t('移除第 {{number}} 张图片', {
                          number: i + 1,
                        })}
                        onClick={() => removeFile(i)}
                      >
                        {t('移除')}
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
          <div className='sd-prompt'>
            <div className='sd-title'>
              <label htmlFor='sd-prompt'>{t(content.promptLabel)}</label>
              <button
                type='button'
                className='sd-link'
                disabled={!!form.prompt.trim()}
                onClick={() => update({ prompt: t(content.example) })}
              >
                {t('填入示例')}
              </button>
            </div>
            <textarea
              ref={promptInput}
              id='sd-prompt'
              rows='3'
              value={form.prompt}
              required={!isSplit}
              placeholder={t(content.promptHint)}
              onChange={(e) => update({ prompt: e.target.value })}
            />
          </div>
          <OutputChoices
            label={t('输出尺寸')}
            name='seedream-size'
            options={['1K', '1.5K', '2K', isSplit ? 'auto' : 'custom']}
            selected={form.size}
            onSelect={(size) => update({ size })}
          />
          {!isSplit &&
            (form.size === 'custom' ? (
              <div className='sd-custom'>
                <div className='sd-grid'>
                  {['width', 'height'].map((key) => (
                    <label key={key} className='sd-field'>
                      {key === 'width' ? t('宽度（像素）') : t('高度（像素）')}
                      <input
                        type='number'
                        min='1'
                        step='1'
                        value={form[key]}
                        aria-describedby='sd-custom-hint'
                        onChange={(e) => update({ [key]: e.target.value })}
                      />
                    </label>
                  ))}
                </div>
                <small id='sd-custom-hint'>
                  {t(
                    '总像素 921,600 至 8,294,400，宽高比 1:16 至 16:1。超过 261 万像素按高档计费。',
                  )}
                </small>
              </div>
            ) : (
              <OutputChoices
                label={t('画幅比例')}
                name='seedream-aspect-ratio'
                options={SEEDREAM_RATIOS}
                renderAspect={renderAspect}
                selected={form.aspectRatio}
                onSelect={(aspectRatio) => update({ aspectRatio })}
              />
            ))}
          <OutputSettings form={form}>
            <div className='sd-grid'>
              {isSplit ? (
                <label className='sd-field'>
                  {t('最多张数（含底图）')}
                  <input
                    type='number'
                    min='2'
                    max='100'
                    step='1'
                    value={form.maxImages}
                    onChange={(e) => update({ maxImages: e.target.value })}
                  />
                  <small>{t('2–100 张，按实际返回结算。')}</small>
                </label>
              ) : (
                <label className='sd-field'>
                  {t('背景')}
                  <select
                    value={form.background}
                    onChange={(e) =>
                      update(
                        e.target.value === 'transparent'
                          ? { background: 'transparent', format: 'png' }
                          : { background: e.target.value },
                      )
                    }
                  >
                    <option value='auto'>{t('自动')}</option>
                    <option value='opaque'>{t('普通背景')}</option>
                    <option value='transparent'>{t('透明背景')}</option>
                  </select>
                </label>
              )}
              <label className='sd-field'>
                {isSplit ? t('底图文件格式') : t('图片文件格式')}
                <select
                  value={form.format}
                  disabled={transparent}
                  onChange={(e) => update({ format: e.target.value })}
                >
                  <option value='png'>PNG</option>
                  <option value='jpeg'>JPEG</option>
                </select>
                {isSplit && <small>{t('其余图层为透明 PNG。')}</small>}
                {transparent && <small>{t('透明背景使用 PNG。')}</small>}
              </label>
            </div>
          </OutputSettings>
          <div className='sd-toggles'>
            <label className='sd-watermark-toggle'>
              <input
                type='checkbox'
                checked={form.watermark}
                onChange={(e) => update({ watermark: e.target.checked })}
              />
              <span>
                <strong>{t('显示 AI 生成水印')}</strong>
                <small>{t('关闭后会请求供应商的无水印输出')}</small>
              </span>
            </label>
            {isSplit && (
              <label>
                <input
                  type='checkbox'
                  checked={form.ocr}
                  onChange={(e) => update({ ocr: e.target.checked })}
                />
                {t('提取图层里的文字（OCR）')}
              </label>
            )}
          </div>
          <div className='sd-submit'>
            {showInvalid && <p id='sd-invalid'>{t(invalid)}</p>}
            <button
              type='button'
              className='sd-copy'
              disabled={!!invalid || reading || submitting}
              aria-describedby={showInvalid ? 'sd-invalid' : undefined}
              onClick={generate}
            >
              <Sparkles size={17} aria-hidden />
              <span aria-live='polite'>
                {submitting
                  ? t('处理中…')
                  : isSplit
                    ? t('开始拆图')
                    : t('生成图片')}
                {!submitting && quote && (
                  <span className='mp-cost'>
                    {isSplit
                      ? t('最高 {{price}}', { price: money(quote.totalUnits) })
                      : money(quote.totalUnits)}
                  </span>
                )}
              </span>
            </button>
            {submitting && (
              <p role='status'>{taskMessage || t('正在准备任务…')}</p>
            )}
            {submitError && (
              <p className='sd-error' role='alert'>
                {submitError}
              </p>
            )}
            {quote && (
              <details className='sd-guidance'>
                <summary>{t('费用明细')}</summary>
                {quoteInputCount > 0 && (
                  <p>
                    {t('输入 {{number}} 张', { number: quoteInputCount })} ×{' '}
                    {money(quote.unitInputUnits)} = {money(quote.inputUnits)}
                  </p>
                )}
                <p>
                  {isSplit
                    ? t('最多输出 {{number}} 张', { number: quote.outputCount })
                    : t('输出 {{number}} 张', {
                        number: quote.outputCount,
                      })}{' '}
                  × {money(quote.unitOutputUnits)} = {money(quote.outputUnits)}
                </p>
                <p>
                  {isSplit && (
                    <>{t('底图计入张数，按实际输出退回预扣差额。')} </>
                  )}
                  {t('整单无成功输出时，费用为 ¥0。')}
                </p>
              </details>
            )}
          </div>
        </div>
        <div className='sd-framing'>
          {form.size === 'custom' && !pixels ? (
            <p className='sd-blank-frame'>{t('填写有效宽高后显示画幅预览')}</p>
          ) : (
            <StudioFraming
              value={previewSize}
              frame={studioFrame}
              onApply={mode === 'text' ? applySample : undefined}
            />
          )}
          {source && (
            <small>
              {t('第 {{number}} 张', { number: sourceIndex + 1 })} ·{' '}
              {source.name} · {source.width} × {source.height}
              {isSplit && ` · ${t('沿用原图画幅')}`}
            </small>
          )}
        </div>
      </div>
    </section>
  );
}
