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
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { studioPrice } from './studioLocale';
import { Button, Toast } from '@douyinfe/semi-ui';
import { IconImage, IconRefresh, IconUpload } from '@douyinfe/semi-icons';
import { API } from '../../helpers';
import {
  allowedUpscaleFactors,
  forgetFinishedUpscaleAttempts,
  formatUpscalePrice,
  shouldPollUpscaleTask,
  UPSCALE_MAX_FILE_BYTES,
  UPSCALE_SCALES,
  upscaleStatusLabel,
  upscaleTaskStatus,
  upscaleTaskToResult,
} from './upscale-utils';
import './UpscalePanel.css';
import { startUpscaleEstimate } from './upscale-estimate';

const CREATIVE_CONTENT = [
  ['standard', '标准'],
  ['soft_portraits', '柔和肖像'],
  ['hard_portraits', '精细肖像'],
  ['art_n_illustration', '艺术与插画'],
  ['videogame_assets', '游戏素材'],
  ['nature_n_landscapes', '自然风景'],
  ['films_n_photography', '电影与摄影'],
  ['3d_renders', '三维渲染'],
  ['science_fiction_n_horror', '科幻与奇幻'],
];
const ENGINES = [
  ['automatic', '自动选择'],
  ['magnific_illusio', '插画引擎'],
  ['magnific_sharpy', '锐利写实'],
  ['magnific_sparkle', '均衡细节'],
];
const FLAVORS = [
  ['sublime', '插画与艺术图'],
  ['photo', '真实照片（仅 2 倍）'],
  ['photo_denoiser', '照片降噪（仅 2 倍）'],
];
const DEFAULT_PARAMS = {
  optimized_for: 'standard',
  prompt: '',
  creativity: 0,
  hdr: 0,
  resemblance: 0,
  fractality: 0,
  engine: 'automatic',
  flavor: 'sublime',
  sharpen: 7,
  smart_grain: 7,
  ultra_detail: 30,
  filter_nsfw: false,
};
const apiOptions = (signal) => ({
  signal,
  skipErrorHandler: true,
  disableDuplicate: true,
});
const isCancelled = (error) =>
  error?.code === 'ERR_CANCELED' ||
  error?.name === 'AbortError' ||
  error?.name === 'CanceledError';
const taskList = (data) =>
  Array.isArray(data) ? data : data?.tasks || data?.data || [];

function taskError(error, fallback) {
  return error?.response?.data?.message || fallback;
}

function SelectField({ label, value, options, onChange, hint }) {
  const { t } = useTranslation('studio');
  return (
    <label className='mp-upscale-field'>
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {t(name)}
          </option>
        ))}
      </select>
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

function RangeField({ label, value, onChange, max = 10, min = -10, hint }) {
  return (
    <label className='mp-upscale-field mp-upscale-range'>
      <span>
        {label}
        <b>{value}</b>
      </span>
      <input
        aria-label={label}
        type='range'
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

async function readOriginalFile(file, t) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw new Error(t('仅支持静态的 JPG、PNG、WebP 图片。'));
  if (file.size > UPSCALE_MAX_FILE_BYTES)
    throw new Error(t('本地原图不能超过 10MB，请改用公开的 HTTPS 图片链接。'));
  const image = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(t('图片读取失败，请重新选择。')));
    reader.readAsDataURL(file);
  });
  const dimensions = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () =>
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error(t('无法读取图片，请确认文件完整。')));
    img.src = image;
  });
  if (!allowedUpscaleFactors(dimensions.width, dimensions.height).length)
    throw new Error(
      t('图片尺寸不符合要求：单边须为 16～10000 像素，且至少可以放大 2 倍。'),
    );
  return { image, ...dimensions, name: file.name };
}

export default function UpscalePanel({
  active,
  source,
  resetKey,
  stage,
  results,
  onShowPreview,
  onJumpToPreview,
  onInspect,
  onResult,
  onQueueTask,
}) {
  const { t } = useTranslation('studio');
  const [model, setModel] = useState('精准放大');
  function modelLabel(id) {
    if (id === '精准放大') return t('精准放大');
    if (id === '创意放大') return t('创意放大');
    return id || t('高清放大');
  }
  function displayPrice(amount) {
    const price = formatUpscalePrice(amount);
    return price === '待计算' ? t('待计算') : studioPrice(price);
  }
  const [scale, setScale] = useState(2);
  const [params, setParams] = useState(DEFAULT_PARAMS);
  const [input, setInput] = useState(null);
  const [imageLink, setImageLink] = useState('');
  const [config, setConfig] = useState(null);
  const [configError, setConfigError] = useState('');
  const [estimate, setEstimate] = useState(null);
  const [estimating, setEstimating] = useState(false);
  const [estimateError, setEstimateError] = useState('');
  const [estimateVersion, setEstimateVersion] = useState(0);
  const [message, setMessage] = useState('');
  const [tasks, setTasks] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef(null);
  const mounted = useRef(false);
  const callbacks = useRef({ onResult, onQueueTask });
  const controllers = useRef(new Set());
  const submittingRef = useRef(false);
  const submissionAttempts = useRef(new Map());
  const fileVersion = useRef(0);
  const lastResetKey = useRef(resetKey);
  const creative = model === '创意放大';
  const flavor = creative ? 'sublime' : params.flavor;
  const locallyAllowed = input?.width
    ? allowedUpscaleFactors(input.width, input.height, flavor)
    : UPSCALE_SCALES.filter((x) => flavor === 'sublime' || x === 2);
  const allowed = estimate?.allowed_scale_factors || locallyAllowed;
  const activeIds = tasks
    .filter(shouldPollUpscaleTask)
    .map((t) => t.task_id)
    .filter(Boolean)
    .join('|');
  const output =
    estimate?.output ||
    (input?.width
      ? { width: input.width * scale, height: input.height * scale }
      : null);
  const payload = useMemo(
    () => ({
      model,
      image: input?.image || '',
      scale_factor: scale,
      filter_nsfw: params.filter_nsfw,
      ...(creative
        ? {
            optimized_for: params.optimized_for,
            prompt: params.prompt,
            creativity: params.creativity,
            hdr: params.hdr,
            resemblance: params.resemblance,
            fractality: params.fractality,
            engine: params.engine,
          }
        : {
            flavor: params.flavor,
            sharpen: params.sharpen,
            smart_grain: params.smart_grain,
            ultra_detail: params.ultra_detail,
          }),
    }),
    [model, input?.image, scale, creative, params],
  );
  const hasUnconfirmedTask = tasks.some(
    (t) => upscaleTaskStatus(t) === 'UNKNOWN',
  );

  useEffect(() => {
    callbacks.current = { onResult, onQueueTask };
  }, [onResult, onQueueTask]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      fileVersion.current += 1;
      controllers.current.forEach((c) => c.abort());
      controllers.current.clear();
    };
  }, []);
  useEffect(() => {
    if (resetKey === lastResetKey.current) return;
    lastResetKey.current = resetKey;
    fileVersion.current += 1;
    setInput(null);
    setImageLink('');
    setEstimate(null);
    setMessage('');
    setParams(DEFAULT_PARAMS);
    setScale(2);
  }, [resetKey]);
  useEffect(() => {
    if (!source?.image) return;
    fileVersion.current += 1;
    setInput({ image: source.image, name: source.name || t('已选作品') });
    setImageLink('');
    setMessage('');
    setEstimate(null);
  }, [source]);
  useEffect(() => {
    if (!locallyAllowed.includes(scale) && locallyAllowed.length)
      setScale(locallyAllowed[0]);
  }, [flavor, input?.width, input?.height, scale]);
  function trackedController() {
    const c = new AbortController();
    controllers.current.add(c);
    return c;
  }

  function publishTask(task) {
    if (!task?.task_id) return;
    const state = upscaleTaskStatus(task);
    callbacks.current.onQueueTask?.({
      id: `upscale-${task.task_id}`,
      title: modelLabel(task.model),
      model: task.model || '高清放大',
      kind: 'image',
      status:
        state === 'SUCCESS'
          ? 'completed'
          : state === 'FAILURE'
            ? 'failed'
            : state === 'SUBMITTED' ||
                (state === 'UNKNOWN' && !shouldPollUpscaleTask(task))
              ? 'queued'
              : 'polling',
      statusText: t(upscaleStatusLabel(task)),
      message:
        task.error ||
        (state === 'UNKNOWN'
          ? t('该任务的提交结果待核对，请勿重复提交。')
          : t('{{scale}} 倍高清放大', {
              scale: Number(task.scale_factor || 2),
            })),
      createdAt: task.created_at
        ? Number(task.created_at) *
          (Number(task.created_at) < 100000000000 ? 1000 : 1)
        : undefined,
    });
    const completed = upscaleTaskToResult(task);
    if (completed) {
      const label = modelLabel(completed.model);
      callbacks.current.onResult?.({
        ...completed,
        modelLabel: label,
        displayPrompt: `${label} · ${t('{{scale}} 倍', { scale: completed.scaleFactor })}`,
      });
    }
  }

  function mergeTasks(incoming) {
    if (!mounted.current) return;
    forgetFinishedUpscaleAttempts(submissionAttempts.current, incoming);
    incoming.forEach(publishTask);
    setTasks((current) => {
      const map = new Map(current.map((t) => [t.task_id, t]));
      incoming.forEach((t) => {
        if (t?.task_id) map.set(t.task_id, { ...map.get(t.task_id), ...t });
      });
      return [...map.values()]
        .sort(
          (a, b) =>
            Number(b.created_at || b.submit_time || 0) -
            Number(a.created_at || a.submit_time || 0),
        )
        .slice(0, 30);
    });
  }

  async function refreshTasks() {
    const c = trackedController();
    try {
      const r = await API.get('/pg/upscale/tasks', apiOptions(c.signal));
      if (r.data?.success && mounted.current) mergeTasks(taskList(r.data.data));
    } catch (error) {
      if (!isCancelled(error) && mounted.current)
        setMessage(taskError(error, t('任务列表暂时无法读取，请稍后刷新。')));
    } finally {
      controllers.current.delete(c);
    }
  }

  useEffect(() => {
    if (!active) return undefined;
    const c = trackedController();
    API.get('/pg/upscale/config', apiOptions(c.signal))
      .then((r) => {
        if (!mounted.current) return;
        if (!r.data?.success) throw new Error(t('服务暂未开放'));
        setConfig(r.data.data);
        setConfigError('');
      })
      .catch((error) => {
        if (!isCancelled(error) && mounted.current)
          setConfigError(t('高清放大服务暂时不可用，请稍后重试。'));
      })
      .finally(() => controllers.current.delete(c));
    refreshTasks();
    return () => c.abort();
  }, [active]);

  useEffect(() => {
    if (!activeIds) return undefined;
    let cancelled = false;
    let timer;
    const ownControllers = new Set();
    async function poll() {
      const ids = activeIds.split('|');
      const updates = await Promise.allSettled(
        ids.map(async (id) => {
          const c = trackedController();
          ownControllers.add(c);
          try {
            const r = await API.get(
              `/pg/upscale/tasks/${encodeURIComponent(id)}`,
              apiOptions(c.signal),
            );
            return r.data?.success ? r.data.data : null;
          } finally {
            controllers.current.delete(c);
            ownControllers.delete(c);
          }
        }),
      );
      if (cancelled || !mounted.current) return;
      mergeTasks(
        updates
          .filter((x) => x.status === 'fulfilled' && x.value)
          .map((x) => x.value),
      );
      timer = window.setTimeout(poll, 4000);
    }
    timer = window.setTimeout(poll, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ownControllers.forEach((c) => c.abort());
    };
  }, [activeIds]);

  useEffect(() => {
    setEstimate(null);
    setEstimating(false);
    setEstimateError('');
    if (!active || !input?.image || !config) return undefined;
    setEstimating(true);
    return startUpscaleEstimate({
      request: (signal) =>
        API.post('/pg/upscale/estimate', payload, {
          ...apiOptions(signal),
          timeout: 75000,
        }),
      onResult: (r) => {
        if (!mounted.current) return;
        if (!r.data?.success) {
          setEstimateError(r.data?.message || t('暂时无法计算费用。'));
          return;
        }
        setEstimate(r.data.data);
        setMessage('');
      },
      onError: (error) => {
        if (mounted.current)
          setEstimateError(
            error?.code === 'UPSCALE_ESTIMATE_TIMEOUT' ||
              error?.code === 'ECONNABORTED'
              ? t('费用计算超时，请重新计算；本次未提交放大任务，也未扣费。')
              : taskError(error, t('暂时无法校验图片或计算费用，请重新计算。')),
          );
      },
      onSettled: () => {
        if (mounted.current) setEstimating(false);
      },
    });
  }, [active, input?.image, model, scale, flavor, config, estimateVersion]);

  async function chooseFile(file) {
    if (!file || submittingRef.current) return;
    const version = ++fileVersion.current;
    onShowPreview();
    setReadingFile(true);
    try {
      const next = await readOriginalFile(file, t);
      if (mounted.current && version === fileVersion.current) {
        setInput(next);
        setImageLink('');
        setMessage('');
      }
    } catch (error) {
      if (mounted.current && version === fileVersion.current)
        setMessage(error.message);
    } finally {
      if (mounted.current && version === fileVersion.current)
        setReadingFile(false);
    }
  }

  function useLink() {
    try {
      const url = new URL(imageLink.trim());
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        imageLink.trim().length > 4096
      )
        throw new Error();
      fileVersion.current += 1;
      onShowPreview();
      setInput({ image: url.href, name: t('链接图片') });
      setMessage('');
    } catch {
      setMessage(t('请填写无需登录即可访问的 HTTPS 图片链接。'));
    }
  }

  async function submit() {
    if (submittingRef.current || !estimate || estimating || !input?.image)
      return;
    submittingRef.current = true;
    onShowPreview();
    const submittedVersion = fileVersion.current;
    setSubmitting(true);
    setMessage(t('正在提交，请勿重复点击。'));
    const c = trackedController();
    try {
      const serialized = JSON.stringify(payload);
      const digest = await window.crypto?.subtle?.digest(
        'SHA-256',
        new TextEncoder().encode(serialized),
      );
      const fingerprint = digest
        ? Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, '0'),
          ).join('')
        : serialized;
      let attempt = submissionAttempts.current.get(fingerprint);
      if (!attempt) {
        attempt = {
          key:
            window.crypto?.randomUUID?.() ||
            `upscale-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        };
        submissionAttempts.current.set(fingerprint, attempt);
      }
      const r = await API.post('/pg/upscale/tasks', payload, {
        ...apiOptions(c.signal),
        headers: {
          'Idempotency-Key': attempt.key,
          'X-Upscale-Expected-Amount': String(estimate.amount_cny),
        },
      });
      if (!mounted.current) return;
      if (!r.data?.success) {
        setMessage(r.data?.message || t('提交失败，请检查图片和参数。'));
        return;
      }
      const task = {
        ...r.data.data,
        model,
        scale_factor: scale,
        created_at: r.data.data?.created_at || Math.floor(Date.now() / 1000),
      };
      const knownAttempt = Boolean(attempt.taskId);
      attempt.taskId = task.task_id;
      setInput((current) =>
        current === input ? { ...current, taskId: task.task_id } : current,
      );
      mergeTasks([task]);
      if (
        stage?.isConnected &&
        !stage.hidden &&
        submittedVersion === fileVersion.current &&
        window.matchMedia('(max-width: 979px)').matches
      ) {
        onJumpToPreview();
      }
      setMessage(
        upscaleTaskStatus(task) === 'UNKNOWN'
          ? t('该任务的提交结果待核对，原任务仍保留在列表中。')
          : '',
      );
      if (!knownAttempt && upscaleTaskStatus(task) !== 'FAILURE')
        Toast.success(t('放大任务已提交'));
    } catch (error) {
      if (!isCancelled(error) && mounted.current) {
        setMessage(
          error?.response
            ? taskError(error, t('提交失败，请检查图片和参数。'))
            : t('提交结果尚未确认，请先刷新任务列表，勿重复提交。'),
        );
        if (
          error?.response?.status === 409 &&
          String(error.response?.data?.message || '').includes('费用')
        ) {
          setEstimate(null);
          setConfig((value) => ({ ...value }));
        }
        refreshTasks();
      }
    } finally {
      controllers.current.delete(c);
      submittingRef.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }

  return (
    <>
      <section
        className='mp-upscale-workbench'
        hidden={!active}
        aria-label={t('高清放大工作台')}
      >
        <div className='mp-upscale-heading'>
          <h2>{t('高清放大')}</h2>
          <button
            type='button'
            onClick={() => {
              onShowPreview();
              onJumpToPreview();
            }}
          >
            {t('放大结果')} ↓
          </button>
          <a href='/pg/upscale/help' target='_blank' rel='noopener noreferrer'>
            {t('使用说明 ↗')}
          </a>
        </div>
        <div className='mp-upscale-controls'>
          <div className='mp-upscale-modes' aria-label={t('放大模式')}>
            {[
              ['精准放大', t('忠实原图，适合照片和商品图')],
              ['创意放大', t('补充纹理，适合插画和创意图')],
            ].map(([id, text]) => (
              <button
                type='button'
                className={model === id ? 'is-selected' : ''}
                aria-pressed={model === id}
                key={id}
                disabled={submitting}
                onClick={() => setModel(id)}
              >
                <strong>{modelLabel(id)}</strong>
                <span>{text}</span>
              </button>
            ))}
          </div>
          <div
            className='mp-upscale-source'
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              chooseFile(e.dataTransfer.files?.[0]);
            }}
            onPaste={(e) => {
              const item = [...(e.clipboardData?.items || [])].find(
                (x) => x.kind === 'file',
              );
              if (item) {
                e.preventDefault();
                chooseFile(item.getAsFile());
              }
            }}
          >
            <input
              ref={fileRef}
              type='file'
              accept='image/png,image/jpeg,image/webp'
              hidden
              onChange={(e) => {
                chooseFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type='button'
              className={`mp-upscale-upload${dragging ? ' is-dragging' : ''}`}
              onClick={() => fileRef.current?.click()}
              disabled={submitting || readingFile}
            >
              {input?.image ? <img src={input.image} alt='' /> : <IconUpload />}
              <strong>
                {readingFile
                  ? t('正在读取原图…')
                  : input
                    ? t('更换原图')
                    : t('上传需要放大的图片')}
              </strong>
              {input ? (
                <span>{input.name}</span>
              ) : (
                <>
                  <span>
                    {t('拖入、粘贴或选择图片 · 原图直传，不自动压缩')}
                  </span>
                  <small>{t('静态 JPG、PNG、WebP，文件不超过 10MB')}</small>
                </>
              )}
            </button>
            <details className='mp-upscale-url'>
              <summary>{t('公开图片链接')}</summary>
              <div className='mp-upscale-link'>
                <label>
                  <span className='mp-upscale-sr-only'>
                    {t('公开图片链接')}
                  </span>
                  <input
                    type='url'
                    value={imageLink}
                    placeholder={t('或粘贴公开的 HTTPS 图片链接')}
                    disabled={submitting}
                    onChange={(e) => setImageLink(e.target.value)}
                  />
                </label>
                <Button
                  size='small'
                  disabled={!imageLink.trim() || submitting}
                  onClick={useLink}
                >
                  {t('使用链接')}
                </Button>
              </div>
              <small>
                {t('链接图片支持最大 75MB，地址中的图片请保持不变。')}
              </small>
            </details>
          </div>
          <div className='mp-upscale-field'>
            <span>{t('放大倍数')}</span>
            <div className='mp-upscale-scales'>
              {UPSCALE_SCALES.map((value) => (
                <button
                  key={value}
                  type='button'
                  aria-pressed={scale === value}
                  disabled={!allowed.includes(value) || submitting}
                  className={scale === value ? 'is-selected' : ''}
                  onClick={() => setScale(value)}
                >
                  {t('{{scale}} 倍', { scale: value })}
                </button>
              ))}
            </div>
            <small>
              {t('根据原图尺寸自动限制倍数；最终输出不超过 1.012 亿像素。')}
            </small>
          </div>
          {creative ? (
            <div className='mp-upscale-field-grid'>
              <SelectField
                label={t('优化方向')}
                value={params.optimized_for}
                options={CREATIVE_CONTENT}
                onChange={(v) => setParams((x) => ({ ...x, optimized_for: v }))}
              />
              <SelectField
                label={t('放大引擎')}
                value={params.engine}
                options={ENGINES}
                onChange={(v) => setParams((x) => ({ ...x, engine: v }))}
              />
            </div>
          ) : (
            <SelectField
              label={t('处理风格')}
              value={params.flavor}
              options={FLAVORS}
              onChange={(v) => setParams((x) => ({ ...x, flavor: v }))}
              hint={t(
                '真实照片与照片降噪仅支持 2 倍；更高倍数请选择插画与艺术图。',
              )}
            />
          )}
          <details className='mp-upscale-advanced'>
            <summary>{t('高级设置')}</summary>
            {creative ? (
              <>
                <RangeField
                  label={t('创意程度')}
                  value={params.creativity}
                  onChange={(v) => setParams((x) => ({ ...x, creativity: v }))}
                  hint={t('越高，补充的新细节越多。')}
                />
                <RangeField
                  label={t('明暗与层次')}
                  value={params.hdr}
                  onChange={(v) => setParams((x) => ({ ...x, hdr: v }))}
                />
                <RangeField
                  label={t('原图相似度')}
                  value={params.resemblance}
                  onChange={(v) => setParams((x) => ({ ...x, resemblance: v }))}
                />
                <RangeField
                  label={t('细节繁复度')}
                  value={params.fractality}
                  onChange={(v) => setParams((x) => ({ ...x, fractality: v }))}
                />
                <label className='mp-upscale-field'>
                  <span>{t('引导提示词（可选）')}</span>
                  <textarea
                    maxLength={2000}
                    rows={3}
                    value={params.prompt}
                    placeholder={t(
                      '描述希望强化的纹理、材质或细节；也可复用原图的生成提示词。',
                    )}
                    onChange={(e) =>
                      setParams((x) => ({ ...x, prompt: e.target.value }))
                    }
                  />
                  <small>
                    {t('{{length}} / 2000 字', {
                      length: params.prompt.length,
                    })}
                  </small>
                </label>
              </>
            ) : (
              <>
                <RangeField
                  label={t('锐化强度')}
                  min={0}
                  max={100}
                  value={params.sharpen}
                  onChange={(v) => setParams((x) => ({ ...x, sharpen: v }))}
                />
                <RangeField
                  label={t('自然颗粒')}
                  min={0}
                  max={100}
                  value={params.smart_grain}
                  onChange={(v) => setParams((x) => ({ ...x, smart_grain: v }))}
                  hint={t('适量颗粒可减少过度平滑感。')}
                />
                <RangeField
                  label={t('超精细细节')}
                  min={0}
                  max={100}
                  value={params.ultra_detail}
                  onChange={(v) =>
                    setParams((x) => ({ ...x, ultra_detail: v }))
                  }
                />
              </>
            )}
          </details>
          <label className='mp-upscale-checkbox'>
            <input
              type='checkbox'
              checked={params.filter_nsfw}
              onChange={(e) =>
                setParams((x) => ({ ...x, filter_nsfw: e.target.checked }))
              }
            />
            <span>{t('开启内容安全过滤')}</span>
          </label>
          <div className='mp-upscale-billing' aria-live='polite'>
            <div>
              <span>{t('本次费用')}</span>
              <strong>
                {estimating
                  ? t('计算中…')
                  : estimate
                    ? displayPrice(estimate.amount_cny)
                    : input?.image
                      ? t('暂未算出')
                      : t('上传后计算')}
              </strong>
            </div>
            <p>
              {estimate
                ? t('{{input}} → {{output}} 像素', {
                    input: `${estimate.input?.width || input?.width} × ${estimate.input?.height || input?.height}`,
                    output: `${output?.width} × ${output?.height}`,
                  })
                : t('上传图片后显示可选倍数、输出尺寸和人民币费用。')}
            </p>
            {estimate?.credits ? (
              <small>
                {t(
                  '本次处理需要 {{credits}} 积分，费用按原图像素和放大倍数计算。',
                  { credits: estimate.credits },
                )}
              </small>
            ) : null}
            {estimateError ? <p role='status'>{estimateError}</p> : null}
            {input?.image && !estimate && !estimating ? (
              <Button
                icon={<IconRefresh />}
                disabled={!config || Boolean(configError)}
                onClick={() => setEstimateVersion((value) => value + 1)}
              >
                {t('重新计算费用')}
              </Button>
            ) : null}
          </div>
          <p className='mp-upscale-charge-note'>
            {t(
              '任务受理后即开始计费，处理失败、超时或没有返回图片也可能不退款。请确认原图、参数和费用后再提交；完成后请及时下载保存。',
            )}
          </p>
          {configError || message ? (
            <div className='mp-upscale-message' role='status'>
              {configError || message}
            </div>
          ) : null}
          {hasUnconfirmedTask ? (
            <p className='mp-upscale-charge-note'>
              {t(
                '有任务的提交结果待核对，可在任务列表查看。其他图片或参数可以继续提交。',
              )}
            </p>
          ) : null}
          <Button
            className='mp-upscale-submit'
            block
            type='primary'
            theme='solid'
            icon={<IconImage />}
            loading={submitting}
            disabled={
              !estimate ||
              estimating ||
              submitting ||
              readingFile ||
              !config ||
              Boolean(configError)
            }
            onClick={submit}
          >
            {submitting
              ? t('正在提交')
              : `${t('开始{{mode}}', { mode: modelLabel(model) })}${estimate ? ` · ${displayPrice(estimate.amount_cny)}` : ''}`}
          </Button>
        </div>
      </section>
      {active &&
        stage &&
        createPortal(
          <UpscalePreview
            input={input}
            tasks={tasks}
            results={results}
            onInspect={onInspect}
            refreshTasks={refreshTasks}
            modelLabel={modelLabel}
            displayPrice={displayPrice}
          />,
          stage,
        )}
    </>
  );
}

function UpscalePreview({
  input,
  tasks,
  results,
  onInspect,
  refreshTasks,
  modelLabel,
  displayPrice,
}) {
  const { t, i18n } = useTranslation('studio');
  // The history contains many unrelated originals, not comparison pairs.
  const currentTask = tasks.find((task) => task.task_id === input?.taskId);
  const artworkFor = (task) =>
    task &&
    upscaleTaskStatus(task) === 'SUCCESS' &&
    results.find((item) => item.id === `upscale-${task.task_id}`);
  const result = artworkFor(currentTask);
  const time = new Intl.DateTimeFormat(i18n.language, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <div className='mp-upscale-preview-area'>
      <div className='mp-upscale-compare'>
        <figure>
          <figcaption>
            <div>
              <strong>{t('原图')}</strong>
              <span title={input?.name}>{input?.name || t('等待上传')}</span>
            </div>
            {input?.width && (
              <small>
                {input.width} × {input.height}
              </small>
            )}
          </figcaption>
          {input?.image ? (
            <img src={input.image} alt={t('待放大的原图')} />
          ) : (
            <div className='mp-upscale-empty'>
              <IconUpload />
              <strong>{t('从一张原图开始')}</strong>
            </div>
          )}
        </figure>
        <figure>
          <figcaption aria-live='polite'>
            <div>
              <strong>{t('放大结果')}</strong>
              <span>
                {result
                  ? [
                      t('{{scale}} 倍', { scale: result.scaleFactor }),
                      result.actualSize,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : currentTask
                    ? t(upscaleStatusLabel(currentTask))
                    : t('完成后在这里预览')}
              </span>
            </div>
            {result && (
              <a
                className='mp-detail-download'
                href={result.downloadUrl}
                download
              >
                {t('下载')}
              </a>
            )}
          </figcaption>
          {result ? (
            <button
              type='button'
              className='mp-upscale-open'
              onClick={(event) => onInspect(result, event.currentTarget)}
              aria-label={t('图片详情')}
            >
              <img src={result.displayUrl} alt={t('高清放大结果')} />
            </button>
          ) : (
            <div className='mp-upscale-empty'>
              <IconImage />
              <strong>
                {currentTask
                  ? t(upscaleStatusLabel(currentTask))
                  : t('让细节更清楚')}
              </strong>
              {!currentTask && (
                <p>{t('精准模式尽量保留原貌；创意模式会推断并补充细节。')}</p>
              )}
            </div>
          )}
        </figure>
      </div>
      <div className='mp-upscale-task-list'>
        <div className='mp-upscale-task-heading'>
          <h3>{t('放大任务')}</h3>
          <Button
            size='small'
            theme='borderless'
            icon={<IconRefresh />}
            onClick={refreshTasks}
          >
            {t('刷新任务')}
          </Button>
        </div>
        {tasks.length ? (
          tasks.slice(0, 8).map((task) => {
            const status = upscaleTaskStatus(task);
            const artwork = artworkFor(task);
            return (
              <div
                className={`mp-upscale-task is-${status.toLowerCase()}`}
                key={task.task_id}
              >
                <div>
                  <strong>
                    {modelLabel(task.model)} ·{' '}
                    {t('{{scale}} 倍', { scale: task.scale_factor || 2 })}
                    {artwork?.actualSize && (
                      <span> · {artwork.actualSize}</span>
                    )}
                  </strong>
                  <span>
                    {t(upscaleStatusLabel(task))}
                    {task.amount_cny !== undefined
                      ? ` · ${displayPrice(task.amount_cny)}`
                      : ''}
                    {task.created_at > 0 &&
                      ` · ${time.format(task.created_at * 1000)}`}
                  </span>
                  {task.error ? <small>{task.error}</small> : null}
                  {status === 'UNKNOWN' ? (
                    <small>{t('提交结果待核对，请勿重复提交。')}</small>
                  ) : null}
                </div>
                {artwork && (
                  <button
                    type='button'
                    onClick={(event) => onInspect(artwork, event.currentTarget)}
                  >
                    {t('图片详情')}
                  </button>
                )}
                {status === 'SUCCESS' ? (
                  <a
                    href={
                      task.download_url ||
                      `/pg/upscale/tasks/${encodeURIComponent(task.task_id)}/download`
                    }
                    download
                  >
                    {t('下载')}
                  </a>
                ) : (
                  <span className='mp-upscale-task-dot' aria-hidden='true' />
                )}
              </div>
            );
          })
        ) : (
          <p className='mp-upscale-task-empty'>
            {t('这里会保留放大任务进度，刷新或重新打开页面后仍可继续查看。')}
          </p>
        )}
      </div>
      <div className='mp-retention-note'>
        {t('临时文件保留 72 小时，请及时下载。')}
      </div>
    </div>
  );
}
