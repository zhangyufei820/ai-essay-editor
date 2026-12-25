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

import { Toast, Pagination } from '@douyinfe/semi-ui';
import { toastConstants, BILLING_PRICING_VARS, BILLING_VAR_REGEX } from '../constants';
import React from 'react';
import { toast } from 'react-toastify';
import {
  THINK_TAG_REGEX,
  MESSAGE_ROLES,
} from '../constants/playground.constants';
import { TABLE_COMPACT_MODES_KEY } from '../constants';
import { MOBILE_BREAKPOINT } from '../hooks/common/useIsMobile';
import {
  NANO_BANANA_3_MODEL,
  NANO_BANANA_3_SPECIAL_MODEL,
  NANO_BANANA_3_SPECIAL_PRICE_CNY,
  NANO_BANANA_3_OUTPUT_CNY,
} from '../constants/nanoBanana3Pricing';
import {
  FLUX_31_MODEL,
  FLUX_31_PRICE_CNY,
  HAPPYWAN_OUTPUT_CNY_PER_SECOND,
  happyWanRate,
  MAGI_2_MODEL,
  MAGI_2_CNY_PER_SECOND,
} from '../constants/tuziMediaPricing';
import {
  SPECIAL_IMAGE_CATALOG,
  SPECIAL_IMAGE_HINT,
  SPECIAL_IMAGE_PRICE,
} from '../constants/specialImagePricing';
import seedance26Prices from '../constants/seedance26_prices.json';

const PRICING_DISPLAY_OVERRIDES = {
  ...Object.fromEntries(
    Object.entries(seedance26Prices).map(([model, tiers]) => [
      model,
      {
        display_name: model.includes('-flash-') ? 'Seedance 2.6 Flash' : 'Seedance 2.6',
        guide_url: '/guides/seedance-26.md',
        fixed_group_ratio: 1,
        price_unit_label: '百万视频 tokens',
        billing_label: '按视频用量计费',
        copy_model_id: true,
        price_components: Object.entries(tiers).map(([resolution, [withoutVideo, withVideo]]) => ({
          key: resolution,
          label: resolution.toUpperCase(),
          value: `无输入视频 ¥${withoutVideo.toFixed(2)} / 有输入视频 ¥${withVideo.toFixed(2)}`,
        })),
      },
    ]),
  ),
  ...Object.fromEntries(
    SPECIAL_IMAGE_CATALOG.map(({ value, label }) => [
      value,
      {
        display_name: label,
        description: `${SPECIAL_IMAGE_HINT}、文生图和单张参考图编辑。`,
        fixed_group_ratio: 1,
        fixed_price_label: SPECIAL_IMAGE_PRICE,
        price_unit_label: '张',
        billing_label: '按张计费',
        icon: 'OpenAI',
      },
    ]),
  ),
  [NANO_BANANA_3_SPECIAL_MODEL]: {
    display_name: 'banana 3特价',
    description: '支持文生图和参考图编辑，提供 1K／2K／4K，最高 4K。',
    fixed_group_ratio: 1,
    fixed_price_label: `¥${NANO_BANANA_3_SPECIAL_PRICE_CNY}`,
    price_unit_label: '张',
    billing_label: '按张计费',
    icon: 'Gemini.Color',
  },
  [NANO_BANANA_3_MODEL]: {
    fixed_group_ratio: 1,
    price_components: [
      ...Object.entries(NANO_BANANA_3_OUTPUT_CNY).map(([size, cny]) => ({
        key: size,
        label: size,
        value: `¥${cny.toFixed(3)}`,
      })),
    ],
    price_unit_label: '',
    billing_label: '按图片张数与尺寸计费',
  },
  [FLUX_31_MODEL]: {
    fixed_group_ratio: 1,
    fixed_price_label: `¥${FLUX_31_PRICE_CNY}`,
    price_unit_label: '张',
    billing_label: '按张计费',
    description: 'FLUX 3.1 Image 文生图与单图编辑，支持方形、横向与竖向 JPEG，¥0.165/张。',
  },
  [MAGI_2_MODEL]: {
    fixed_group_ratio: 1,
    fixed_price_label: `¥${MAGI_2_CNY_PER_SECOND}`,
    price_unit_label: '秒',
    billing_label: '按秒计费',
    description: 'MAGI-2 单张参考图转视频，1080P 横屏或竖屏，4 或 6 秒，¥0.616/秒。',
  },
  ...Object.fromEntries(
    Object.entries(HAPPYWAN_OUTPUT_CNY_PER_SECOND).map(([model, price]) => [
      model,
      {
        fixed_group_ratio: 1,
        fixed_price_label: `¥${price}`,
        price_unit_label: '秒',
        billing_label: '按秒计费',
        price_components: ['480P', '720P', '1080P'].map((tier) => ({
          key: tier, label: tier, value: `¥${happyWanRate(model, tier)}`,
        })),
        description: '文生视频、图片参考和首尾帧。支持 6 种画幅和 2–45 秒，按所选分辨率及成功输出秒数计费。',
      },
    ]),
  ),
  'doubao-seedream-5-5-261028': {
    price_components: [
      { key: 'reference', label: '参考图', value: '¥0.0385' },
      { key: 'low', label: '低档出图', value: '¥0.1001' },
      { key: 'high', label: '高档出图', value: '¥0.1771' },
    ],
    price_unit_label: '',
    billing_label: '按图片张数与尺寸计费',
  },
  '精准放大': { display_name: '精准放大', fixed_price_label: '按像素与倍数计算', price_unit_label: '', billing_label: '像素计费' },
  '创意放大': { display_name: '创意放大', fixed_price_label: '按像素与倍数计算', price_unit_label: '', billing_label: '像素计费' },
  'gpt-image-2': {
    display_name: 'gpt-image-2',
    description: '高质量 OpenAI 图像模型，适合图片生成、编辑和电商商品图场景。',
    icon: 'OpenAI',
  },
  'banana-2': {
    display_name: 'gemini-3.1-flash-image-preview',
    description: '星人 Gemini 3.1 Flash Image 图像生成，支持 512/1K/2K/4K 与极端比例，人民币 ¥0.162/张。',
    fixed_price_label: '¥0.162',
    price_unit_label: '张',
    billing_label: '按张计费',
  },
  'ecommerce-banana-2': {
    display_name: '电商特价banana-2',
    description: '电商特价banana-2：仅支持 1K 输出，可编辑图像，人民币 ¥0.085/张。',
    fixed_price_label: '¥0.085',
    price_unit_label: '张',
    billing_label: '按张计费',
  },
  'image 2电商商品图快速通道(1.5K)': {
    display_name: 'image 2电商商品图快速通道(1.5K)',
    description: 'image 2电商商品图快速通道(1.5K)：电商商品图快速通道，实测约 1.5K 输出，人民币 ¥0.055/张。',
    fixed_price_label: '¥0.055',
    price_unit_label: '张',
    billing_label: '按张计费',
  },
  'gemini-3-pro-image-preview': {
    display_name: 'Gemini 3 Pro Image',
    description: 'Gemini 3 Pro Image：高阶视觉方案和高分辨率创意图，人民币 ¥0.238/张。',
    fixed_price_label: '¥0.238',
    price_unit_label: '张',
    billing_label: '按张计费',
  },
  'gemini-3.1-flash-image': {
    display_name: 'gemini-3.1-flash-image',
    description: 'Gemini 3.1 Flash Image：支持 1K/2K/4K 图像生成与编辑，人民币 ¥0.10/张。',
    fixed_price_label: '¥0.10',
    price_unit_label: '张',
    billing_label: '按张计费',
  },
  'gemini-3-pro-image': {
    display_name: 'gemini-3-pro-image',
    description: 'Gemini 3 Pro Image：支持 1K/2K/4K 图像生成与编辑，人民币 ¥0.15/张。',
    fixed_price_label: '¥0.15',
    price_unit_label: '张',
    billing_label: '按张计费',
  },
  'gpt-image-2.5-flare': {
    display_name: 'GPT Image 2.5 Flare',
    description: 'GPT Image 2.5 Flare（快速生成）：官方定位为最快的高质量日常图像生成，适合快速原型与批量创作；本站已验证 1024×1024 单张文生图与单图编辑，人民币 ¥0.34992/张。',
    fixed_price_label: '¥0.34992',
    price_unit_label: '张',
    billing_label: '按张计费',
    visible_vendor_name: '星人媒体',
    icon: 'OpenAI',
  },
  'gpt-image-2.5-sunburst': {
    display_name: 'GPT Image 2.5 Sunburst',
    description: 'GPT Image 2.5 Sunburst（精细编辑）：官方定位为重视编辑精度与细节控制的高端创作工作流；本站已验证 1024×1024 单张文生图与单图编辑，人民币 ¥0.42768/张。',
    fixed_price_label: '¥0.42768',
    price_unit_label: '张',
    billing_label: '按张计费',
    visible_vendor_name: '星人媒体',
    icon: 'OpenAI',
  },
  'gpt-image-2-4K': {
    display_name: 'gpt-image-2-4K',
    description: '星人 OpenAI 图像生成，支持 1K/2K/4K 与官方约束内自动或自定义尺寸；gpt-image-2 最大边 3840，4K 横竖图为 3840x2160 / 2160x3840。',
    fixed_price_label: '¥0.108',
    price_unit_label: '张',
    billing_label: '按张计费',
    icon: 'OpenAI',
  },
  '官转image 2稳定': {
    display_name: '官转image 2稳定',
    description: '稳定图像生成线路，支持 1K/2K/4K 与合法自定义尺寸，1K/2K/4K 均固定 ¥0.17/张。',
    fixed_price_label: '¥0.17',
    price_unit_label: '张',
    billing_label: '按张计费',
    visible_vendor_name: '星人媒体',
    icon: null,
  },
  '特价 image-2': {
    display_name: '特价 image-2',
    description: '特价 image-2：仅支持文生图；已验证 1K/2K/4K 方图，固定 high 质量与 PNG 输出。人民币 1K ¥0.06 / 2K ¥0.09 / 4K ¥0.13。',
    fixed_price_label: '1K ¥0.06 / 2K ¥0.09 / 4K ¥0.13',
    price_unit_label: '张',
    billing_label: '按张计费',
    icon: 'OpenAI',
  },
  'grok-imagine-image': {
    display_name: 'Grok Image Pro',
    description: 'Grok Image Pro：当前供应商实际仅返回约 1K，仅支持文生图，人民币 ¥0.055/张。',
    fixed_price_label: '¥0.055',
    price_unit_label: '张',
    billing_label: '按张计费',
  },
  'grok-video-super-720p': {
    display_name: 'Grok Video',
    description: '固定人民币 ¥6.50/次，支持 5/10/15 秒，按次计费。',
    fixed_price_label: '¥6.50',
    price_unit_label: '次',
    billing_label: '按次计费',
    visible_vendor_name: '星人媒体',
    icon: null,
  },
  'seedance-sd2-fast-720p': {
    display_name: 'Seedance SD Fast 720P',
    description: '人民币 ¥0.25/秒，按生成时长计费；固定 720P，支持 5/10/15 秒；支持文生视频和图生视频，可上传图片（单个本地文件最大 20MB），不支持视频或音频参考；人脸能力未承诺，不保证。',
    fixed_price_label: '¥0.25',
    price_unit_label: '秒',
    billing_label: '按秒计费',
    icon: 'Doubao',
  },
  'moon-video-2.5-480p': {
    display_name: 'Moon Video 2.5 480P',
    description: '人民币 ¥0.50/秒；480P，4-30秒；最多30图，参考图片支持2K，标注不卡真人；提示词最多15000字。原标注10音频（每段≤15秒），当前接口不支持，暂未开放。',
    fixed_price_label: '¥0.50',
    price_unit_label: '秒',
    billing_label: '按秒计费',
    visible_vendor_name: '星人媒体',
    icon: null,
  },
  'moon-video-2.5-720p': {
    display_name: 'Moon Video 2.5 720P',
    description: '人民币 ¥0.55/秒；720P，4-30秒；支持最多30张图片、10个视频、10个音频参考，满血视频生成。',
    fixed_price_label: '¥0.55',
    price_unit_label: '秒',
    billing_label: '按秒计费',
    visible_vendor_name: '星人媒体',
    icon: null,
  },
  'grok-video-1.5': {
    display_name: 'Grok Video 1.5',
    description: '固定人民币 ¥0.20/次，按次计费；固定 720P，支持 6/10 秒文生视频和图生视频；图生模式可上传 1 张图片（最大 20MB），不支持视频或音频参考；人脸能力未承诺，不保证。',
    fixed_price_label: '¥0.20',
    price_unit_label: '次',
    billing_label: '按次计费',
    icon: null,
  },
  'seedance-2.0-ld-17': {
    display_name: 'seedance-2.0-ld-17',
    description: '豆包 Seedance 2.0 LD-17：人民币 ¥6.48/次，按次计费；支持 5-15 秒，可过人脸，支持 9 图 / 3 视频 / 3 音频参考。',
    fixed_price_label: '¥6.48',
    price_unit_label: '次',
    billing_label: '按次计费',
    icon: 'Doubao',
  },
};

export function getPricingDisplayOverride(modelOrName) {
  const modelName =
    typeof modelOrName === 'string'
      ? modelOrName
      : modelOrName?.model_name;
  return PRICING_DISPLAY_OVERRIDES[modelName] || null;
}

export function applyPricingDisplayOverrides(model) {
  const override = getPricingDisplayOverride(model);
  if (!override) return model;
  return {
    ...model,
    display_name: override.display_name || model.display_name,
    description: override.description || model.description,
    icon: override.icon || model.icon,
  };
}

export function getPricingModelDisplayName(model) {
  return getPricingDisplayOverride(model)?.display_name || model?.display_name || model?.model_name || '';
}

export function getPricingModelCopyName(model) {
  return getPricingDisplayOverride(model)?.copy_model_id
    ? model.model_name
    : getPricingModelDisplayName(model);
}

export function getPricingModelDescription(model) {
  return getPricingDisplayOverride(model)?.description || model?.description || '';
}

export function getPricingModelVisibleVendorName(model) {
  return getPricingDisplayOverride(model)?.visible_vendor_name || model?.vendor_name || '';
}

export function getPricingModelVisibleTags(model) {
  const tags = String(model?.tags || '')
    .split(/[,;|]+/)
    .map((tag) => tag.trim())
    .filter(Boolean);
  const hiddenTags = new Set(
    (getPricingDisplayOverride(model)?.hidden_tags || []).map((tag) =>
      String(tag).toLowerCase(),
    ),
  );
  return tags.filter((tag) => !hiddenTags.has(tag.toLowerCase()));
}

export function getSpecializedPricingLabel(model) {
  const override = getPricingDisplayOverride(model);
  return override?.price_unit_label === '' || override?.price_unit_label === '百万视频 tokens'
    ? override.billing_label
    : '';
}

export function getPricingBillingLabel(model, t = (key) => key) {
  const override = getPricingDisplayOverride(model);
  if (override?.billing_label) return override.billing_label;
  if (model?.quota_type === 1) return t('按次计费');
  if (model?.quota_type === 0) return t('按量计费');
  return '-';
}

function pricingModelTags(model) {
  return getPricingModelVisibleTags(model).map((tag) => tag.toLowerCase());
}

export function getVisibleModelGroup(model, t = (key) => key) {
  const tags = pricingModelTags(model);
  const modelName = String(model?.model_name || '').toLowerCase();
  const hasTag = (...values) => values.some((value) => tags.includes(value));

  if (hasTag('image') || /image|banana|gpt-image|flux|midjourney/.test(modelName)) {
    return { value: 'image', label: t('图像'), color: 'cyan' };
  }
  if (hasTag('video') || /video|sora|seedance|kling|veo|grok-video/.test(modelName)) {
    return { value: 'video', label: t('视频'), color: 'purple' };
  }
  if (hasTag('audio') || /audio|tts|whisper|speech|voice/.test(modelName)) {
    return { value: 'audio', label: t('音频'), color: 'orange' };
  }
  if (hasTag('embedding') || /embedding|rerank/.test(modelName)) {
    return { value: 'embedding', label: t('向量'), color: 'green' };
  }
  if (hasTag('text') || /gpt-|claude|gemini|deepseek|qwen|moonshot|kimi/.test(modelName)) {
    return { value: 'text', label: t('文本'), color: 'blue' };
  }
  return { value: 'unknown', label: t('未知'), color: 'white' };
}

export function isModelInVisibleGroup(model, group) {
  if (!group || group === 'all') return true;
  const visibleVendorName = getPricingModelVisibleVendorName(model);
  if (group === 'unknown') return !visibleVendorName;
  if (visibleVendorName === group) return true;
  return getVisibleModelGroup(model).value === group;
}

const HTMLToastContent = ({ htmlContent }) => {
  return <div dangerouslySetInnerHTML={{ __html: htmlContent }} />;
};
export default HTMLToastContent;
export function isAdmin() {
  let user = localStorage.getItem('user');
  if (!user) return false;
  user = JSON.parse(user);
  return user.role >= 10;
}

export function isRoot() {
  let user = localStorage.getItem('user');
  if (!user) return false;
  user = JSON.parse(user);
  return user.role >= 100;
}

export function getSystemName() {
  let system_name = localStorage.getItem('system_name');
  if (!system_name) return 'New API';
  return system_name;
}

export function getLogo() {
  let logo = localStorage.getItem('logo');
  if (!logo) return '/logo.png';
  return logo;
}

export function getUserIdFromLocalStorage() {
  let user = localStorage.getItem('user');
  if (!user) return -1;
  user = JSON.parse(user);
  return user.id;
}

export function getFooterHTML() {
  return localStorage.getItem('footer_html');
}

export async function copy(text) {
  let okay = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    try {
      // 构建 textarea 执行复制命令，保留多行文本格式
      const textarea = window.document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      textarea.style.top = '-9999px';
      window.document.body.appendChild(textarea);
      textarea.select();
      window.document.execCommand('copy');
      window.document.body.removeChild(textarea);
    } catch (e) {
      okay = false;
      console.error(e);
    }
  }
  return okay;
}

// isMobile 函数已移除，请改用 useIsMobile Hook

let showErrorOptions = { autoClose: toastConstants.ERROR_TIMEOUT };
let showWarningOptions = { autoClose: toastConstants.WARNING_TIMEOUT };
let showSuccessOptions = { autoClose: toastConstants.SUCCESS_TIMEOUT };
let showInfoOptions = { autoClose: toastConstants.INFO_TIMEOUT };
let showNoticeOptions = { autoClose: false };

const isMobileScreen = window.matchMedia(
  `(max-width: ${MOBILE_BREAKPOINT - 1}px)`,
).matches;
if (isMobileScreen) {
  showErrorOptions.position = 'top-center';
  // showErrorOptions.transition = 'flip';

  showSuccessOptions.position = 'top-center';
  // showSuccessOptions.transition = 'flip';

  showInfoOptions.position = 'top-center';
  // showInfoOptions.transition = 'flip';

  showNoticeOptions.position = 'top-center';
  // showNoticeOptions.transition = 'flip';
}

export function showError(error) {
  console.error(error);
  if (error.message) {
    if (error.name === 'AxiosError') {
      switch (error.response?.status) {
        case 401:
          // 清除用户状态
          localStorage.removeItem('user');
          // toast.error('错误：未登录或登录已过期，请重新登录！', showErrorOptions);
          window.location.href = '/login?expired=true';
          break;
        case 429:
          Toast.error('错误：请求次数过多，请稍后再试！');
          break;
        case 500:
          Toast.error('错误：服务器内部错误，请联系管理员！');
          break;
        case 405:
          Toast.info('本站仅作演示之用，无服务端！');
          break;
        default:
          Toast.error('错误：' + error.message);
      }
      return;
    }
    Toast.error('错误：' + error.message);
  } else {
    Toast.error('错误：' + error);
  }
}

export function showWarning(message) {
  Toast.warning(message);
}

export function showSuccess(message) {
  Toast.success(message);
}

export function showInfo(message) {
  Toast.info(message);
}

export function showNotice(message, isHTML = false) {
  if (isHTML) {
    toast(<HTMLToastContent htmlContent={message} />, showNoticeOptions);
  } else {
    Toast.info(message);
  }
}

export function openPage(url) {
  window.open(url);
}

export function removeTrailingSlash(url) {
  if (!url) return '';
  if (url.endsWith('/')) {
    return url.slice(0, -1);
  } else {
    return url;
  }
}

export function getTodayStartTimestamp() {
  var now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.floor(now.getTime() / 1000);
}

export function timestamp2string(timestamp) {
  let date = new Date(timestamp * 1000);
  let year = date.getFullYear().toString();
  let month = (date.getMonth() + 1).toString();
  let day = date.getDate().toString();
  let hour = date.getHours().toString();
  let minute = date.getMinutes().toString();
  let second = date.getSeconds().toString();
  if (month.length === 1) {
    month = '0' + month;
  }
  if (day.length === 1) {
    day = '0' + day;
  }
  if (hour.length === 1) {
    hour = '0' + hour;
  }
  if (minute.length === 1) {
    minute = '0' + minute;
  }
  if (second.length === 1) {
    second = '0' + second;
  }
  return (
    year + '-' + month + '-' + day + ' ' + hour + ':' + minute + ':' + second
  );
}

export function timestamp2string1(
  timestamp,
  dataExportDefaultTime = 'hour',
  showYear = false,
) {
  let date = new Date(timestamp * 1000);
  let year = date.getFullYear();
  let month = (date.getMonth() + 1).toString();
  let day = date.getDate().toString();
  let hour = date.getHours().toString();
  if (month.length === 1) {
    month = '0' + month;
  }
  if (day.length === 1) {
    day = '0' + day;
  }
  if (hour.length === 1) {
    hour = '0' + hour;
  }
  // 仅在跨年时显示年份
  let str = showYear ? year + '-' + month + '-' + day : month + '-' + day;
  if (dataExportDefaultTime === 'hour') {
    str += ' ' + hour + ':00';
  } else if (dataExportDefaultTime === 'week') {
    let nextWeek = new Date(timestamp * 1000 + 6 * 24 * 60 * 60 * 1000);
    let nextWeekYear = nextWeek.getFullYear();
    let nextMonth = (nextWeek.getMonth() + 1).toString();
    let nextDay = nextWeek.getDate().toString();
    if (nextMonth.length === 1) {
      nextMonth = '0' + nextMonth;
    }
    if (nextDay.length === 1) {
      nextDay = '0' + nextDay;
    }
    // 周视图结束日期也仅在跨年时显示年份
    let nextStr = showYear
      ? nextWeekYear + '-' + nextMonth + '-' + nextDay
      : nextMonth + '-' + nextDay;
    str += ' - ' + nextStr;
  }
  return str;
}

// 检查时间戳数组是否跨年
export function isDataCrossYear(timestamps) {
  if (!timestamps || timestamps.length === 0) return false;
  const years = new Set(
    timestamps.map((ts) => new Date(ts * 1000).getFullYear()),
  );
  return years.size > 1;
}

export function downloadTextAsFile(text, filename) {
  let blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  let url = URL.createObjectURL(blob);
  let a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
}

export const verifyJSON = (str) => {
  try {
    JSON.parse(str);
  } catch (e) {
    return false;
  }
  return true;
};

export function verifyJSONPromise(value) {
  try {
    JSON.parse(value);
    return Promise.resolve();
  } catch (e) {
    return Promise.reject('不是合法的 JSON 字符串');
  }
}

export function shouldShowPrompt(id) {
  let prompt = localStorage.getItem(`prompt-${id}`);
  return !prompt;
}

export function setPromptShown(id) {
  localStorage.setItem(`prompt-${id}`, 'true');
}

/**
 * 比较两个对象的属性，找出有变化的属性，并返回包含变化属性信息的数组
 * @param {Object} oldObject - 旧对象
 * @param {Object} newObject - 新对象
 * @return {Array} 包含变化属性信息的数组，每个元素是一个对象，包含 key, oldValue 和 newValue
 */
export function compareObjects(oldObject, newObject) {
  const changedProperties = [];

  // 比较两个对象的属性
  for (const key in oldObject) {
    if (oldObject.hasOwnProperty(key) && newObject.hasOwnProperty(key)) {
      if (oldObject[key] !== newObject[key]) {
        changedProperties.push({
          key: key,
          oldValue: oldObject[key],
          newValue: newObject[key],
        });
      }
    }
  }

  return changedProperties;
}

// playground message

// 生成唯一ID
let messageId = 4;
export const generateMessageId = () => `${messageId++}`;

// 提取消息中的文本内容
export const getTextContent = (message) => {
  if (!message || !message.content) return '';

  if (Array.isArray(message.content)) {
    const textContent = message.content.find((item) => item.type === 'text');
    return textContent?.text || '';
  }
  return typeof message.content === 'string' ? message.content : '';
};

// 处理 think 标签
export const processThinkTags = (content, reasoningContent = '') => {
  if (!content || !content.includes('<think>')) {
    return { content, reasoningContent };
  }

  const thoughts = [];
  const replyParts = [];
  let lastIndex = 0;
  let match;

  THINK_TAG_REGEX.lastIndex = 0;
  while ((match = THINK_TAG_REGEX.exec(content)) !== null) {
    replyParts.push(content.substring(lastIndex, match.index));
    thoughts.push(match[1]);
    lastIndex = match.index + match[0].length;
  }
  replyParts.push(content.substring(lastIndex));

  const processedContent = replyParts
    .join('')
    .replace(/<\/?think>/g, '')
    .trim();
  const thoughtsStr = thoughts.join('\n\n---\n\n');
  const processedReasoningContent =
    reasoningContent && thoughtsStr
      ? `${reasoningContent}\n\n---\n\n${thoughtsStr}`
      : reasoningContent || thoughtsStr;

  return {
    content: processedContent,
    reasoningContent: processedReasoningContent,
  };
};

// 处理未完成的 think 标签
export const processIncompleteThinkTags = (content, reasoningContent = '') => {
  if (!content) return { content: '', reasoningContent };

  const lastOpenThinkIndex = content.lastIndexOf('<think>');
  if (lastOpenThinkIndex === -1) {
    return processThinkTags(content, reasoningContent);
  }

  const fragmentAfterLastOpen = content.substring(lastOpenThinkIndex);
  if (!fragmentAfterLastOpen.includes('</think>')) {
    const unclosedThought = fragmentAfterLastOpen
      .substring('<think>'.length)
      .trim();
    const cleanContent = content.substring(0, lastOpenThinkIndex);
    const processedReasoningContent = unclosedThought
      ? reasoningContent
        ? `${reasoningContent}\n\n---\n\n${unclosedThought}`
        : unclosedThought
      : reasoningContent;

    return processThinkTags(cleanContent, processedReasoningContent);
  }

  return processThinkTags(content, reasoningContent);
};

// 构建消息内容（包含图片）
export const buildMessageContent = (
  textContent,
  imageUrls = [],
  imageEnabled = false,
) => {
  if (!textContent && (!imageUrls || imageUrls.length === 0)) {
    return '';
  }

  const validImageUrls = imageUrls.filter((url) => url && url.trim() !== '');

  if (imageEnabled && validImageUrls.length > 0) {
    return [
      { type: 'text', text: textContent || '' },
      ...validImageUrls.map((url) => ({
        type: 'image_url',
        image_url: { url: url.trim() },
      })),
    ];
  }

  return textContent || '';
};

// 创建新消息
export const createMessage = (role, content, options = {}) => ({
  role,
  content,
  createAt: Date.now(),
  id: generateMessageId(),
  ...options,
});

// 创建加载中的助手消息
export const createLoadingAssistantMessage = () =>
  createMessage(MESSAGE_ROLES.ASSISTANT, '', {
    reasoningContent: '',
    isReasoningExpanded: true,
    isThinkingComplete: false,
    hasAutoCollapsed: false,
    status: 'loading',
  });

// 检查消息是否包含图片
export const hasImageContent = (message) => {
  return (
    message &&
    Array.isArray(message.content) &&
    message.content.some((item) => item.type === 'image_url')
  );
};

// 格式化消息用于API请求
export const formatMessageForAPI = (message) => {
  if (!message) return null;

  return {
    role: message.role,
    content: message.content,
  };
};

// 验证消息是否有效
export const isValidMessage = (message) => {
  return message && message.role && (message.content || message.content === '');
};

// 获取最后一条用户消息
export const getLastUserMessage = (messages) => {
  if (!Array.isArray(messages)) return null;

  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === MESSAGE_ROLES.USER) {
      return messages[i];
    }
  }
  return null;
};

// 获取最后一条助手消息
export const getLastAssistantMessage = (messages) => {
  if (!Array.isArray(messages)) return null;

  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === MESSAGE_ROLES.ASSISTANT) {
      return messages[i];
    }
  }
  return null;
};

// 计算相对时间（几天前、几小时前等）
export const getRelativeTime = (publishDate) => {
  if (!publishDate) return '';

  const now = new Date();
  const pubDate = new Date(publishDate);

  // 如果日期无效，返回原始字符串
  if (isNaN(pubDate.getTime())) return publishDate;

  const diffMs = now.getTime() - pubDate.getTime();
  const diffSeconds = Math.floor(diffMs / 1000);
  const diffMinutes = Math.floor(diffSeconds / 60);
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);
  const diffWeeks = Math.floor(diffDays / 7);
  const diffMonths = Math.floor(diffDays / 30);
  const diffYears = Math.floor(diffDays / 365);

  // 如果是未来时间，显示具体日期
  if (diffMs < 0) {
    return formatDateString(pubDate);
  }

  // 根据时间差返回相应的描述
  if (diffSeconds < 60) {
    return '刚刚';
  } else if (diffMinutes < 60) {
    return `${diffMinutes} 分钟前`;
  } else if (diffHours < 24) {
    return `${diffHours} 小时前`;
  } else if (diffDays < 7) {
    return `${diffDays} 天前`;
  } else if (diffWeeks < 4) {
    return `${diffWeeks} 周前`;
  } else if (diffMonths < 12) {
    return `${diffMonths} 个月前`;
  } else if (diffYears < 2) {
    return '1 年前';
  } else {
    // 超过2年显示具体日期
    return formatDateString(pubDate);
  }
};

// 格式化日期字符串
export const formatDateString = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// 格式化日期时间字符串（包含时间）
export const formatDateTimeString = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}`;
};

function readTableCompactModes() {
  try {
    const json = localStorage.getItem(TABLE_COMPACT_MODES_KEY);
    return json ? JSON.parse(json) : {};
  } catch {
    return {};
  }
}

function writeTableCompactModes(modes) {
  try {
    localStorage.setItem(TABLE_COMPACT_MODES_KEY, JSON.stringify(modes));
  } catch {
    // ignore
  }
}

export function getTableCompactMode(tableKey = 'global') {
  const modes = readTableCompactModes();
  return !!modes[tableKey];
}

export function setTableCompactMode(compact, tableKey = 'global') {
  const modes = readTableCompactModes();
  modes[tableKey] = compact;
  writeTableCompactModes(modes);
}

// -------------------------------
// Select 组件统一过滤逻辑
// 使用方式： <Select filter={selectFilter} ... />
// 统一的 Select 搜索过滤逻辑 -- 支持同时匹配 option.value 与 option.label
export const selectFilter = (input, option) => {
  if (!input) return true;

  const keyword = input.trim().toLowerCase();
  const valueText = (option?.value ?? '').toString().toLowerCase();
  const labelText = (option?.label ?? '').toString().toLowerCase();

  return valueText.includes(keyword) || labelText.includes(keyword);
};

// -------------------------------
// 模型定价计算工具函数
export const calculateModelPrice = ({
  record,
  selectedGroup,
  groupRatio,
  tokenUnit,
  displayPrice,
  currency,
  quotaDisplayType = 'USD',
  precision = 4,
}) => {
  const displayOverride = getPricingDisplayOverride(record);
  // 1. 选择实际使用的分组
  let usedGroup = selectedGroup;
  let usedGroupRatio = groupRatio[selectedGroup];

  if (selectedGroup === 'all' || usedGroupRatio === undefined) {
    // 在模型可用分组中选择倍率最小的分组，若无则使用 1
    let minRatio = Number.POSITIVE_INFINITY;
    if (
      Array.isArray(record.enable_groups) &&
      record.enable_groups.length > 0
    ) {
      record.enable_groups.forEach((g) => {
        const r = groupRatio[g];
        if (r !== undefined && r < minRatio) {
          minRatio = r;
          usedGroup = g;
          usedGroupRatio = r;
        }
      });
    }

    // 如果找不到合适分组倍率，回退为 1
    if (usedGroupRatio === undefined) {
      usedGroupRatio = 1;
    }
  }

  // These models keep the same marketplace price across routing groups.
  if ([
    'gpt-6-astra', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.2-sol', 'gpt-6.2-astra',
    'gpt-6.3-astra',
    'gemini-4-neon', 'gemini-4-argon', 'gemini-4-hydrogen',
    'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash',
  ].includes(String(record?.model_name || '').trim().toLowerCase())) {
    usedGroupRatio = 1;
  }
  if (['精准放大', '创意放大', 'doubao-seedream-5-5-261028'].includes(record?.model_name)) {
    usedGroupRatio = 1;
  }

  if (displayOverride?.price_components) {
    return {
      priceUnitLabel: displayOverride.price_unit_label,
      priceComponents:
        record.model_name === NANO_BANANA_3_MODEL &&
        record.nano_banana3_8k_enabled !== true
          ? displayOverride.price_components.map((component) =>
              component.key === '8K'
                ? { ...component, value: '预留，暂未开放', unavailable: true }
                : component,
            )
          : displayOverride.price_components,
      usedGroup,
      usedGroupRatio: displayOverride.fixed_group_ratio ?? usedGroupRatio,
    };
  }

  if (displayOverride?.fixed_price_label) {
    return {
      price: displayOverride.fixed_price_label,
      priceUnitLabel: displayOverride.price_unit_label || '次',
      hidePriceUnitSuffix: displayOverride.price_unit_label === '',
      isPerToken: false,
      isTokensDisplay: false,
      usedGroup,
      usedGroupRatio: displayOverride.fixed_group_ratio ?? usedGroupRatio,
    };
  }

  // 2. 动态计费（tiered_expr）
  if (record.billing_mode === 'tiered_expr' && record.billing_expr) {
    return {
      isDynamicPricing: true,
      billingExpr: record.billing_expr,
      usedGroup,
      usedGroupRatio,
    };
  }

  // 3. 根据计费类型计算价格
  if (record.quota_type === 0) {
    // 按量计费
    const isTokensDisplay = quotaDisplayType === 'TOKENS';
    const inputRatioPriceUSD = record.model_ratio * 2 * usedGroupRatio;
    const unitDivisor = tokenUnit === 'K' ? 1000 : 1;
    const unitLabel = tokenUnit === 'K' ? 'K' : 'M';
    const hasRatioValue = (value) =>
      value !== undefined &&
      value !== null &&
      value !== '' &&
      Number.isFinite(Number(value));

    const formatRatio = (value) =>
      hasRatioValue(value) ? Number(Number(value).toFixed(6)) : null;

    if (isTokensDisplay) {
      return {
        inputRatio: formatRatio(record.model_ratio),
        completionRatio: formatRatio(record.completion_ratio),
        cacheRatio: formatRatio(record.cache_ratio),
        createCacheRatio: formatRatio(record.create_cache_ratio),
        imageRatio: formatRatio(record.image_ratio),
        audioInputRatio: formatRatio(record.audio_ratio),
        audioOutputRatio: formatRatio(record.audio_completion_ratio),
        isPerToken: true,
        isTokensDisplay: true,
        usedGroup,
        usedGroupRatio,
      };
    }

    let symbol = '$';
    if (currency === 'CNY') {
      symbol = '¥';
    } else if (currency === 'CUSTOM') {
      try {
        const statusStr = localStorage.getItem('status');
        if (statusStr) {
          const s = JSON.parse(statusStr);
          symbol = s?.custom_currency_symbol || '¤';
        } else {
          symbol = '¤';
        }
      } catch (e) {
        symbol = '¤';
      }
    }

    const formatTokenPrice = (priceUSD) => {
      const rawDisplayPrice = displayPrice(priceUSD);
      const numericPrice =
        parseFloat(rawDisplayPrice.replace(/[^0-9.]/g, '')) / unitDivisor;
      return `${symbol}${numericPrice.toFixed(precision)}`;
    };

    const inputPrice = formatTokenPrice(inputRatioPriceUSD);
    const audioInputPrice = hasRatioValue(record.audio_ratio)
      ? formatTokenPrice(inputRatioPriceUSD * Number(record.audio_ratio))
      : null;

    return {
      inputPrice,
      completionPrice: formatTokenPrice(
        inputRatioPriceUSD * Number(record.completion_ratio),
      ),
      cachePrice: hasRatioValue(record.cache_ratio)
        ? formatTokenPrice(inputRatioPriceUSD * Number(record.cache_ratio))
        : null,
      createCachePrice: hasRatioValue(record.create_cache_ratio)
        ? formatTokenPrice(inputRatioPriceUSD * Number(record.create_cache_ratio))
        : null,
      imagePrice: hasRatioValue(record.image_ratio)
        ? formatTokenPrice(inputRatioPriceUSD * Number(record.image_ratio))
        : null,
      audioInputPrice,
      audioOutputPrice:
        audioInputPrice && hasRatioValue(record.audio_completion_ratio)
          ? formatTokenPrice(
              inputRatioPriceUSD *
                Number(record.audio_ratio) *
                Number(record.audio_completion_ratio),
            )
          : null,
      unitLabel,
      isPerToken: true,
      isTokensDisplay: false,
      usedGroup,
      usedGroupRatio,
    };
  }

  if (record.quota_type === 1) {
    // 按次计费
    const priceUSD = parseFloat(record.model_price) * usedGroupRatio;
    const displayVal = displayPrice(priceUSD);

    return {
      price: displayVal,
      isPerToken: false,
      isTokensDisplay: false,
      usedGroup,
      usedGroupRatio,
    };
  }

  // 未知计费类型，返回占位信息
  return {
    price: '-',
    isPerToken: false,
    isTokensDisplay: false,
    usedGroup,
    usedGroupRatio,
  };
};

export const getModelPriceItems = (
  priceData,
  t,
  quotaDisplayType = 'USD',
) => {
  if (priceData.priceComponents) {
    return priceData.priceComponents.map(
      ({ key, label, value, unavailable }) => ({
        key,
        label: t(label),
        value: unavailable ? t(value) : value,
        suffix: unavailable ? '' : ' / ' + t(priceData.priceUnitLabel || '张'),
        unavailable,
      }),
    );
  }
  if (priceData.isDynamicPricing) {
    return [
      {
        key: 'dynamic',
        label: t('动态计费'),
        value: '',
        suffix: '',
        isDynamic: true,
      },
    ];
  }

  if (priceData.isPerToken) {
    if (quotaDisplayType === 'TOKENS' || priceData.isTokensDisplay) {
      return [
        {
          key: 'input-ratio',
          label: t('输入倍率'),
          value: priceData.inputRatio,
          suffix: 'x',
        },
        {
          key: 'completion-ratio',
          label: t('补全倍率'),
          value: priceData.completionRatio,
          suffix: 'x',
        },
        {
          key: 'cache-ratio',
          label: t('缓存读取倍率'),
          value: priceData.cacheRatio,
          suffix: 'x',
        },
        {
          key: 'create-cache-ratio',
          label: t('缓存创建倍率'),
          value: priceData.createCacheRatio,
          suffix: 'x',
        },
        {
          key: 'image-ratio',
          label: t('图片输入倍率'),
          value: priceData.imageRatio,
          suffix: 'x',
        },
        {
          key: 'audio-input-ratio',
          label: t('音频输入倍率'),
          value: priceData.audioInputRatio,
          suffix: 'x',
        },
        {
          key: 'audio-output-ratio',
          label: t('音频补全倍率'),
          value: priceData.audioOutputRatio,
          suffix: 'x',
        },
      ].filter(
        (item) =>
          item.value !== null && item.value !== undefined && item.value !== '',
      );
    }

    const unitSuffix = ` / 1${priceData.unitLabel} Tokens`;
    return [
      {
        key: 'input',
        label: t('输入价格'),
        value: priceData.inputPrice,
        suffix: unitSuffix,
      },
      {
        key: 'completion',
        label: t('补全价格'),
        value: priceData.completionPrice,
        suffix: unitSuffix,
      },
      {
        key: 'cache',
        label: t('缓存读取价格'),
        value: priceData.cachePrice,
        suffix: unitSuffix,
      },
      {
        key: 'create-cache',
        label: t('缓存创建价格'),
        value: priceData.createCachePrice,
        suffix: unitSuffix,
      },
      {
        key: 'image',
        label: t('图片输入价格'),
        value: priceData.imagePrice,
        suffix: unitSuffix,
      },
      {
        key: 'audio-input',
        label: t('音频输入价格'),
        value: priceData.audioInputPrice,
        suffix: unitSuffix,
      },
      {
        key: 'audio-output',
        label: t('音频补全价格'),
        value: priceData.audioOutputPrice,
        suffix: unitSuffix,
      },
    ].filter((item) => item.value !== null && item.value !== undefined && item.value !== '');
  }

  return [
    {
      key: 'fixed',
      label: t('模型价格'),
      value: priceData.price,
      suffix: priceData.hidePriceUnitSuffix
        ? ''
        : ` / ${priceData.priceUnitLabel || t('次')}`,
    },
  ].filter((item) => item.value !== null && item.value !== undefined && item.value !== '');
};

// 格式化动态计费摘要（用于卡片视图，与 formatPriceInfo 风格统一）
export const formatDynamicPriceSummary = (billingExpr, t, groupRatio = 1) => {
  if (!billingExpr) return <span style={{ color: 'var(--semi-color-text-1)' }}>{t('动态计费')}</span>;

  let status = {};
  try {
    status = JSON.parse(localStorage.getItem('status') || '{}');
  } catch (e) {}

  const quotaDisplayType =
    localStorage.getItem('quota_display_type') ||
    status?.quota_display_type ||
    'CNY';
  let symbol = '$';
  let rate = 1;
  if (quotaDisplayType === 'CNY') {
    symbol = '¥';
    rate = status?.usd_exchange_rate || 7;
  } else if (quotaDisplayType === 'CUSTOM') {
    symbol = status?.custom_currency_symbol || '¤';
    rate = status?.custom_currency_exchange_rate || 1;
  }

  const gr = groupRatio || 1;
  const exprBody = billingExpr.replace(/^v\d+:/, '');
  const tierMatches = exprBody.match(/tier\(/g) || [];
  const tierCount = tierMatches.length;

  const varCoeffs = {};
  const varRe = new RegExp(BILLING_VAR_REGEX.source, 'g');
  let vm;
  while ((vm = varRe.exec(exprBody)) !== null) {
    if (!(vm[1] in varCoeffs)) varCoeffs[vm[1]] = Number(vm[2]);
  }
  const hasCoeffs = 'p' in varCoeffs || 'c' in varCoeffs;

  const varLabels = BILLING_PRICING_VARS.map((v) => [v.key, v.label]);

  const hasTimeCondition = /\b(?:hour|minute|weekday|month|day)\(/.test(exprBody);
  const hasRequestCondition = /\b(?:param|header)\(/.test(exprBody);

  const tags = [];
  if (tierCount > 1) tags.push(`${tierCount}${t('档')}`);
  if (hasTimeCondition) tags.push(t('含时间条件'));
  if (hasRequestCondition) tags.push(t('含请求条件'));

  const unitSuffix = ' / 1M Tokens';
  const lineStyle = { color: 'var(--semi-color-text-1)' };

  return (
    <>
      {hasCoeffs && (
        <>
          {varLabels.map(([key, label]) =>
            key in varCoeffs ? (
              <span key={key} style={lineStyle}>
                {`${t(label)} ${symbol}${(varCoeffs[key] * gr * rate).toFixed(4)}${unitSuffix}`}
              </span>
            ) : null,
          )}
        </>
      )}
      {(tierCount > 1 || hasTimeCondition || hasRequestCondition) && (
      <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        <span
          style={{
            display: 'inline-block',
            padding: '1px 6px',
            borderRadius: 4,
            fontSize: 11,
            background: 'var(--semi-color-warning-light-default)',
            color: 'var(--semi-color-warning)',
          }}
        >
          {t('动态计费')}
        </span>
        {tags.map((tag) => (
          <span
            key={tag}
            style={{
              display: 'inline-block',
              padding: '1px 6px',
              borderRadius: 4,
              fontSize: 11,
              background: 'var(--semi-color-fill-1)',
              color: 'var(--semi-color-text-2)',
            }}
          >
            {tag}
          </span>
        ))}
      </span>
      )}
    </>
  );
};

// 格式化价格信息（用于卡片视图）
export const formatPriceInfo = (priceData, t, quotaDisplayType = 'USD') => {
  const items = getModelPriceItems(priceData, t, quotaDisplayType);
  return (
    <>
      {items.map((item) => (
        <span
          key={item.key}
          style={{
            color: item.unavailable
              ? 'var(--semi-color-text-2)'
              : 'var(--semi-color-text-1)',
          }}
        >
          {item.label} {item.value}
          {item.suffix}
        </span>
      ))}
    </>
  );
};

// -------------------------------
// CardPro 分页配置函数
// 用于创建 CardPro 的 paginationArea 配置
export const createCardProPagination = ({
  currentPage,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  isMobile = false,
  pageSizeOpts = [10, 20, 50, 100],
  showSizeChanger = true,
  t = (key) => key,
}) => {
  if (!total || total <= 0) return null;

  const start = (currentPage - 1) * pageSize + 1;
  const end = Math.min(currentPage * pageSize, total);
  const totalText = `${t('显示第')} ${start} ${t('条 - 第')} ${end} ${t('条，共')} ${total} ${t('条')}`;

  return (
    <>
      {/* 桌面端左侧总数信息 */}
      {!isMobile && (
        <span
          className='text-sm select-none'
          style={{ color: 'var(--semi-color-text-2)' }}
        >
          {totalText}
        </span>
      )}

      {/* 右侧分页控件 */}
      <Pagination
        currentPage={currentPage}
        pageSize={pageSize}
        total={total}
        pageSizeOpts={pageSizeOpts}
        showSizeChanger={showSizeChanger}
        onPageSizeChange={onPageSizeChange}
        onPageChange={onPageChange}
        size={isMobile ? 'small' : 'default'}
        showQuickJumper={isMobile}
        showTotal
      />
    </>
  );
};

// 模型定价筛选条件默认值
const DEFAULT_PRICING_FILTERS = {
  search: '',
  showWithRecharge: false,
  currency: 'CNY',
  showRatio: false,
  viewMode: 'card',
  tokenUnit: 'M',
  filterGroup: 'all',
  filterQuotaType: 'all',
  filterEndpointType: 'all',
  filterVendor: 'all',
  filterTag: 'all',
  currentPage: 1,
};

// 重置模型定价筛选条件
export const resetPricingFilters = ({
  handleChange,
  setShowWithRecharge,
  setCurrency,
  setShowRatio,
  setViewMode,
  setFilterGroup,
  setFilterQuotaType,
  setFilterEndpointType,
  setFilterVendor,
  setFilterTag,
  setCurrentPage,
  setTokenUnit,
}) => {
  handleChange?.(DEFAULT_PRICING_FILTERS.search);
  setShowWithRecharge?.(DEFAULT_PRICING_FILTERS.showWithRecharge);
  setCurrency?.(DEFAULT_PRICING_FILTERS.currency);
  setShowRatio?.(DEFAULT_PRICING_FILTERS.showRatio);
  setViewMode?.(DEFAULT_PRICING_FILTERS.viewMode);
  setTokenUnit?.(DEFAULT_PRICING_FILTERS.tokenUnit);
  setFilterGroup?.(DEFAULT_PRICING_FILTERS.filterGroup);
  setFilterQuotaType?.(DEFAULT_PRICING_FILTERS.filterQuotaType);
  setFilterEndpointType?.(DEFAULT_PRICING_FILTERS.filterEndpointType);
  setFilterVendor?.(DEFAULT_PRICING_FILTERS.filterVendor);
  setFilterTag?.(DEFAULT_PRICING_FILTERS.filterTag);
  setCurrentPage?.(DEFAULT_PRICING_FILTERS.currentPage);
};
