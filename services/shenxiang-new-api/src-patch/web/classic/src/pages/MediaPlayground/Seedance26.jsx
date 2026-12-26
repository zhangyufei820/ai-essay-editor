import React from 'react';
import { BookOpen, ChevronDown, ArrowUpRight } from 'lucide-react';
import { studioText as t } from './studioLocale';
import rates from '../../constants/seedance26_prices.json';
import dimensions from '../../constants/seedance26_dimensions.json';
import './Seedance26.css';

export const seedanceModes = {
  text: {
    name: '文生视频',
    help: '写明主体、动作、环境和镜头。首次尝试可选 4 秒、16:9，再按成片调整。',
    example:
      '清晨的海边，一只白色纸船随小浪缓缓漂向岸边。低机位跟拍，柔和逆光，保留海浪声。',
  },
  'first-last': {
    name: '首尾帧',
    help: '先上传一张首帧图，可再加一张尾帧图。描述从开头到结尾的运动，画幅自动匹配。',
    example:
      '从首帧开始缓慢推进镜头，保留主体轮廓和颜色，自然过渡到尾帧，最后停留半秒。',
  },
  image: {
    name: '多模态参考',
    help: '上传图片、视频或音频，至少选一份。点击素材插入 @ 标记，说明要参考的外观、动作或声音。',
    example:
      '保留参考素材的主体特征，让镜头从左侧缓慢环绕到正面，背景光线从暖色过渡到冷色。',
  },
  edit: {
    name: '视频编辑',
    help: '先上传一段 4–30 秒的原视频，再说明修改和保留的部分。画幅与时长由模型自动匹配。',
    example:
      '把原视频里的蓝色杯子改成白色陶瓷杯，保留杯子的位置、光影、背景和镜头运动。',
  },
  extend: {
    name: '视频延长',
    help: '上传要延长的视频，描述接下来发生的动作和镜头方向。画幅自动匹配，时长可选。',
    example:
      '从最后一帧继续向前跟拍，纸船漂到岸边停下，镜头缓慢抬起，保持原来的色调。',
  },
  auto: {
    name: '自动识别',
    help: '上传参考素材，在提示词中说明生成、编辑或延长的意图。使用自动画幅和时长以便模型判断。',
    example:
      '继续向后延长这段视频，让场景里的灯依次亮起，保持原有镜头速度和声音。',
  },
};

export const seedanceModels = Object.entries(rates).map(([value, tiers]) => {
  const flash = value.includes('-flash-');
  const image = flash ? 10 : 30;
  const av = flash ? 5 : 10;
  return {
    value,
    seedance26: true,
    label: flash ? 'Seedance 2.6 Flash' : 'Seedance 2.6',
    vendor: '豆包',
    badge: flash ? '最高 1080P' : '最高 4K',
    sizes: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'],
    durations: Array.from({ length: 27 }, (_, i) => i + 4),
    defaultDuration: 4,
    defaultFps: 24,
    defaultSize: '16:9',
    defaultResolution: flash ? '480P' : '720P',
    resolutions: Object.keys(tiers).map((r) => r.toUpperCase()),
    workflows: Object.keys(seedanceModes),
    workflowLabels: Object.fromEntries(
      Object.entries(seedanceModes).map(([k, v]) => [k, v.name]),
    ),
    referenceLimits: { image, video: av, audio: av },
    referenceMaxFiles: image + av * 2,
    supportsAdvancedVideoParams: false,
    formats: ['MP4'],
    billingLabel: '按视频用量计费',
    priceLabel: '按百万视频 tokens 计费',
    hint: flash
      ? '适合用 480P 试镜和快速迭代。支持图生视频、音视频参考、编辑和延长，可选 4–30 秒或自动时长。'
      : '适合多素材创作与 4K 输出。支持图生视频、音视频参考、编辑和延长，可选 4–30 秒或自动时长。',
  };
});

export function seedanceSettings(workflow, size, duration) {
  const lockRatio = !['text', 'image'].includes(workflow);
  const lockDuration = ['edit', 'auto'].includes(workflow);
  return {
    lockRatio,
    lockDuration,
    ratio: lockRatio ? 'adaptive' : size,
    seconds: lockDuration ? -1 : duration,
  };
}

// Match the server's reservation, including the unmeasured input allowance.
export function seedanceQuote(model, resolution, { ratio, seconds }, hasVideo) {
  const key = resolution.toLowerCase();
  const rate = rates[model]?.[key]?.[hasVideo ? 1 : 0];
  const sizes = dimensions[key];
  if (!rate || !sizes || (!sizes[ratio] && ratio !== 'adaptive')) return null;
  const area = ([w, h]) => w * h;
  const pixels =
    ratio === 'adaptive'
      ? Math.max(...Object.values(sizes).map(area))
      : area(sizes[ratio]);
  const tokens = Math.ceil(
    (((seconds === -1 ? 30 : seconds) + (hasVideo ? 30 : 0)) * pixels * 24) /
      1024,
  );
  return { rate, hasVideo, amount: ((tokens * rate) / 1e6).toFixed(4) };
}

export function SeedanceGuide({ model, workflow, onSample }) {
  const mode = seedanceModes[workflow] || seedanceModes.text;
  const limits = model.referenceLimits;
  return (
    <section className='mp-seedance26' aria-label={t('模型说明与操作指引')}>
      <div className='sd26-step' aria-live='polite'>
        <span>{t(mode.help)}</span>
        <button type='button' onClick={() => onSample(t(mode.example))}>
          {t('插入示例')}
        </button>
      </div>
      <details>
        <summary>
          <BookOpen size={16} aria-hidden />
          {model.label} · {t('模型说明与操作指引')}
          <ChevronDown size={16} aria-hidden />
        </summary>
        <div className='sd26-body'>
          <p>{t(model.hint)}</p>
          <ol>
            <li>
              {t(
                '选生成方式，再写提示词。首帧图决定开场，尾帧图决定结尾。只想参考风格或人物时，选多模态参考。',
              )}
            </li>
            <li>
              {t(
                '按当前方式上传素材。多模态参考最多可用 {{image}} 张图、{{video}} 段视频、{{audio}} 段音频，音频也能单独参考。',
                limits,
              )}
              {t(
                '视频与音频分别合计不超过 30 秒。单个文件最多 20 MB，素材合计最多 60 MB。优先使用 JPG、PNG、MP4、MP3 或 WAV。',
              )}
            </li>
            <li>
              {t(
                '选清晰度、画幅和时长。横屏选 16:9，竖屏选 9:16。输出为带音轨的 MP4，可选水印，暂不支持静音、MOV 或单独导出尾帧。',
              )}
            </li>
            <li>
              {t(
                '确认预扣额后点「立即生成视频」。可在作品区看进度，完成后预览并下载。生成中请勿重复提交。高清文件若无法播放，请下载后使用支持 HEVC 的播放器。',
              )}
            </li>
          </ol>
          <table>
            <caption>{t('人民币价格（元 / 百万视频 tokens）')}</caption>
            <thead>
              <tr>
                <th>{t('清晰度')}</th>
                <th>{t('无参考视频')}</th>
                <th>{t('有参考视频')}</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(rates[model.value]).map(
                ([tier, [base, video]]) => (
                  <tr key={tier}>
                    <th scope='row'>{tier.toUpperCase()}</th>
                    <td>¥{base.toFixed(2)}</td>
                    <td>¥{video.toFixed(2)}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
          <p>
            {t(
              '图片和音频不计为视频输入。参考视频单价较低，但输入时长也计入用量。自动时长和参考视频各按 30 秒预扣，完成后按实际用量结算。',
            )}
          </p>
          <a
            href='/guides/seedance-26.md'
            target='_blank'
            rel='noopener noreferrer'
          >
            {t('查看 API 参数与请求示例')}
            <ArrowUpRight size={14} aria-hidden />
          </a>
        </div>
      </details>
    </section>
  );
}

export function SeedanceCost({ quote, seconds, watermark, onWatermark }) {
  if (!quote) return null;
  return (
    <div className='mp-seedance26 sd26-cost'>
      <label>
        <input
          type='checkbox'
          checked={watermark}
          onChange={(event) => onWatermark(event.target.checked)}
        />
        {t('显示水印')}
      </label>
      <span>{t('原生音轨')} · MP4</span>
      <div aria-live='polite'>
        <strong>
          {t('预计预扣')} ¥{quote.amount}
        </strong>{' '}
        · {quote.hasVideo ? t('有参考视频') : t('无参考视频')} ¥
        {quote.rate.toFixed(2)} / {t('百万视频 tokens')}
        <p>
          {seconds === -1 && t('自动时长按 30 秒预扣。')}
          {quote.hasVideo && t('参考视频另按 30 秒预扣。')}
          {t('从钱包预扣，完成后按实际用量结算。')}
        </p>
      </div>
    </div>
  );
}

// Keep the visible upload order. Only signed references, never file bytes,
// enter the video-generation request.
export function seedanceRequest(
  { model, prompt, resolution, ratio, seconds, watermark, workflow },
  references,
) {
  const content = [];
  const aliases = new Map();
  const counters = { image: 0, video: 0, audio: 0 };
  for (const { mediaType, role, url, alias } of references) {
    const type = mediaType + '_url';
    content.push({ type, role, [type]: { url } });
    const n = ++counters[mediaType];
    const label = { image: '图片', video: '视频', audio: '音频' }[mediaType];
    if (alias) aliases.set(alias, label + n);
  }
  const text = prompt.trim().replace(/@(图片|视频|音频)\d+/gu, (name) => {
    const next = aliases.get(name.slice(1));
    return next ? '@' + next : name;
  });
  if (text) content.unshift({ type: 'text', text });
  const payload = {
    model,
    content,
    ratio,
    duration: seconds,
    resolution: resolution.toLowerCase(),
    watermark,
    generate_audio: true,
  };
  if (workflow === 'image') payload.omni_reference_task_type = 'reference';
  else if (['edit', 'extend', 'auto'].includes(workflow))
    payload.omni_reference_task_type = workflow;
  return payload;
}

function readDuration(file, kind) {
  return new Promise((resolve, reject) => {
    const element = document.createElement(kind);
    const url = URL.createObjectURL(file);
    const timer = setTimeout(() => finish(), 8000);
    function finish(duration) {
      clearTimeout(timer);
      element.onloadedmetadata = element.onerror = null;
      element.removeAttribute('src');
      URL.revokeObjectURL(url);
      if (Number.isFinite(duration) && duration > 0) resolve(duration);
      else
        reject(
          new Error(t('无法读取素材时长，请改用 MP4 视频、MP3 或 WAV 音频。')),
        );
    }
    element.preload = 'metadata';
    element.onloadedmetadata = () => finish(element.duration);
    element.onerror = () => finish();
    element.src = url;
  });
}

export async function checkSeedanceDurations(items, workflow) {
  const total = { video: 0, audio: 0 };
  for (const { mediaType, file } of items) {
    if (mediaType === 'image') continue;
    const seconds = await readDuration(file, mediaType);
    if (
      workflow === 'edit' &&
      mediaType === 'video' &&
      !total.video &&
      seconds < 4
    )
      throw new Error(t('待编辑视频至少需要 4 秒。'));
    total[mediaType] += seconds;
    if (total[mediaType] > 30)
      throw new Error(
        t(
          mediaType === 'video'
            ? '参考视频总时长不能超过 30 秒。'
            : '参考音频总时长不能超过 30 秒。',
        ),
      );
  }
}
