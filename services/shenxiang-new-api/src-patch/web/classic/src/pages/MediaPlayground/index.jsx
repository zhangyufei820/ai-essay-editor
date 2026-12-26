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

import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Banner,
  Button,
  Input,
  Modal,
  Select,
  Slider,
  Space,
  Switch,
  Tag,
  Toast,
  Typography,
} from '@douyinfe/semi-ui';
import {
  IconCopy,
  IconDelete,
  IconDownload,
  IconExternalOpen,
  IconEyeOpened,
  IconImage,
  IconPlay,
  IconRefresh,
  IconUpload,
} from '@douyinfe/semi-icons';
import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
import {
  studioText as t,
  studioPrice,
  ensureStudioLocale,
} from './studioLocale';
import { useNavigate } from 'react-router-dom';
import { API, copy, getUserIdFromLocalStorage } from '../../helpers';
import { StatusContext } from '../../context/Status';
import { UserContext } from '../../context/User';
import { useThemePreference } from '../../context/Theme';
import './MediaPlayground.css';
import './MediaPlayground-design.css';
import './StudioGallery.css';
import '../../styles/media-tokens.css';
import {
  PromptComposer,
  ReversePromptPanel,
  ModelSelector,
} from '../../components/media-workbench';
import { closestSupportedImageAspectRatio } from './image-aspect-ratio';
import { webBuildEntryFromHtml } from './web-build-entry';
import { planImageUploadTargets } from './image-upload-budget';
import {
  BANANA_3_MODEL,
  BANANA_3_SPECIAL_MODEL,
  BANANA_3_SPECIAL_PRICE,
  BANANA_3_SPECIAL_RESOLUTIONS,
  isBanana3Model,
  BANANA_3_REFERENCE_LIMIT,
  banana3ModelCardDetails,
  banana3CustomSize,
  banana3ImageConfig,
  banana3TierPrice,
} from './banana3.js';
import {
  FLUX_31_MODEL,
  FLUX_31_PRICE_CNY,
  HAPPYWAN_OUTPUT_CNY_PER_SECOND,
  happyWanRate,
  MAGI_2_MODEL,
  MAGI_2_CNY_PER_SECOND,
} from '../../constants/tuziMediaPricing.js';
import {
  SeedanceCost,
  SeedanceGuide,
  seedanceModels,
  seedanceModes,
  seedanceQuote,
  seedanceRequest,
  seedanceSettings,
  checkSeedanceDurations,
} from './Seedance26';
import { generationQuote } from './generation-quote.js';
import {
  isSpecialImageModel,
  SPECIAL_IMAGE_MODELS,
  specialImageRequest,
} from './special-image.js';
import StudioFraming, { useStudioFrame } from './StudioFraming';
import studioBrand from './studio-brand.webp';
import {
  ArrowLeft,
  Image as ImageIcon,
  Images,
  Film,
  Aperture,
  ImageUpscale,
  ScanText,
  WandSparkles,
  Plus,
  FolderOpen,
  History,
  SlidersHorizontal,
  Sparkles,
  Bot,
  ChevronDown,
  LayoutGrid,
  List,
  Download,
  Trash2,
  ArrowDownUp,
  Play,
  Sun,
  Moon,
} from 'lucide-react';
import UpscalePanel from './UpscalePanel';
import SeedreamPanel from './SeedreamPanel';
import {
  buildSeedreamRequest,
  SEEDREAM_MODEL,
  seedreamLayers,
  seedreamLayerText,
} from './seedream.js';

const { Text, Title, Paragraph } = Typography;

const FLUX_31_SIZES = {
  '1:1': '1024x1024',
  '3:2': '1536x1024',
  '2:3': '1024x1536',
};

const OPENAI_IMAGE_ASPECT_RATIOS = [
  '1:1',
  '1:3',
  '3:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '9:21',
  '21:9',
];

const GPT_IMAGE_2_RESOLUTIONS = ['auto', '1K', '2K', '4K', 'custom'];
const GPT_IMAGE_25_ASPECT_RATIOS = [
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '5:4',
  '4:5',
  '21:9',
  '9:21',
  '2:1',
  '1:2',
];
const DISCOUNT_IMAGE_2_RESOLUTIONS = ['1K', '2K', '4K'];

const GOOGLE_GEMINI_31_FLASH_IMAGE_ASPECT_RATIOS = [
  '1:1',
  '1:4',
  '1:8',
  '2:3',
  '3:2',
  '3:4',
  '4:1',
  '4:3',
  '4:5',
  '5:4',
  '8:1',
  '9:16',
  '16:9',
  '21:9',
];

const GOOGLE_GEMINI_31_FLASH_IMAGE_RESOLUTIONS = ['512', '1K', '2K', '4K'];

const GOOGLE_GEMINI_PRO_IMAGE_ASPECT_RATIOS = [
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
];

const XAI_GROK_IMAGE_ASPECT_RATIOS = ['1:1', '9:16', '16:9', '2:3'];

const XAI_GROK_46_IMAGE_ASPECT_RATIOS = [
  'auto',
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '2:1',
  '1:2',
  '19.5:9',
  '9:19.5',
  '20:9',
  '9:20',
];

const XAI_GROK_IMAGE_REQUEST_SIZE_BY_ASPECT_RATIO = {
  '1:1': '1024x1024',
  '9:16': '720x1280',
  '16:9': '1280x720',
  '2:3': '768x1152',
};

const XAI_GROK_IMAGE_OUTPUT_SIZE_BY_ASPECT_RATIO = {
  '1:1': '960x960',
  '9:16': '720x1280',
  '16:9': '1280x720',
  '2:3': '768x1152',
};

const openMediaUrl = (url) => {
  if (!url) return;
  window.open(url, '_blank', 'noopener,noreferrer');
};

const agentSelectorValue = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';

const IMAGE_MODELS = [
  {
    value: 'gpt-image-2-4K',
    label: 'GPT Image 2',
    badge: '4K',
    vendor: '星人图像',
    sizes: OPENAI_IMAGE_ASPECT_RATIOS,
    aspectRatios: OPENAI_IMAGE_ASPECT_RATIOS,
    resolutions: GPT_IMAGE_2_RESOLUTIONS,
    qualities: ['auto', 'low', 'medium', 'high'],
    formats: ['png', 'jpeg', 'webp'],
    defaultSize: '1:1',
    defaultResolution: '1K',
    defaultQuality: 'high',
    maxCount: 1,
    countParam: 'n',
    sizeParam: 'size',
    backgroundOptions: ['auto', 'opaque'],
    edit: true,
    priceLabel: '¥0.108/张',
    billingLabel: '按张计费',
    hint: '适合高质量海报、产品图和商品素材。官方最大边 3840，4K 横竖图使用 3840x2160 / 2160x3840，可自定义合法 WxH。',
  },
  {
    value: '官转image 2稳定',
    label: '官转image 2稳定',
    badge: '4K',
    sizes: OPENAI_IMAGE_ASPECT_RATIOS,
    aspectRatios: OPENAI_IMAGE_ASPECT_RATIOS,
    resolutions: GPT_IMAGE_2_RESOLUTIONS,
    qualities: ['auto', 'low', 'medium', 'high'],
    formats: ['png', 'jpeg', 'webp'],
    defaultSize: '1:1',
    defaultResolution: '1K',
    defaultQuality: 'high',
    maxCount: 1,
    countParam: 'n',
    sizeParam: 'size',
    backgroundOptions: ['auto', 'opaque'],
    edit: true,
    statusLabel: '稳定',
    priceLabel: '¥0.17/张',
    billingLabel: '按张计费',
    hint: '稳定图像生成与编辑线路，支持 1K / 2K / 4K 和合法自定义 WxH；1K / 2K / 4K 均固定 ¥0.17/张。',
  },
  {
    value: '特价 image-2',
    label: '特价 image-2',
    badge: '4K',
    vendor: '星人图像',
    sizes: OPENAI_IMAGE_ASPECT_RATIOS,
    aspectRatios: OPENAI_IMAGE_ASPECT_RATIOS,
    resolutions: DISCOUNT_IMAGE_2_RESOLUTIONS,
    qualities: ['high'],
    formats: ['png'],
    defaultSize: '1:1',
    defaultResolution: '1K',
    defaultQuality: 'high',
    maxCount: 1,
    countParam: 'n',
    sizeParam: 'size',
    backgroundOptions: [],
    edit: false,
    statusLabel: '稳定',
    priceLabel: '1K ¥0.06 / 2K ¥0.09 / 4K ¥0.13',
    billingLabel: '按张计费',
    hint: '仅支持文生图；支持与 Image 2 一致的画面比例及 1K / 2K / 4K，固定 high 质量与 PNG 输出。费用：1K ¥0.06，2K ¥0.09，4K ¥0.13。',
  },
  {
    value: 'banana-2',
    label: 'Banana 2',
    badge: '4K',
    vendor: '星人图像',
    sizes: GOOGLE_GEMINI_31_FLASH_IMAGE_ASPECT_RATIOS,
    aspectRatios: GOOGLE_GEMINI_31_FLASH_IMAGE_ASPECT_RATIOS,
    resolutions: GOOGLE_GEMINI_31_FLASH_IMAGE_RESOLUTIONS,
    qualities: ['auto'],
    formats: ['url'],
    defaultSize: '16:9',
    defaultAspectRatio: '16:9',
    defaultResolution: '2K',
    defaultQuality: 'auto',
    maxCount: 1,
    countParam: 'none',
    sizeParam: 'responseFormat',
    edit: true,
    priceLabel: '¥0.162/张',
    billingLabel: '按张计费',
    hint: '适合快速高分辨率创意图、场景草图和视觉方案探索。支持 512 / 1K / 2K / 4K 和极端比例。',
  },
  {
    value: BANANA_3_MODEL,
    label: 'Nano Banana 3',
    badge: '4K',
    vendor: 'Google',
    sizes: GOOGLE_GEMINI_31_FLASH_IMAGE_ASPECT_RATIOS,
    aspectRatios: GOOGLE_GEMINI_31_FLASH_IMAGE_ASPECT_RATIOS,
    resolutions: ['1K', '2K', '4K', 'custom'],
    qualities: ['MINIMAL', 'MEDIUM', 'HIGH'],
    formats: ['png', 'jpeg'],
    defaultSize: '1:1',
    defaultAspectRatio: '1:1',
    defaultResolution: '1K',
    defaultQuality: 'MEDIUM',
    maxCount: 1,
    maxReferenceImages: BANANA_3_REFERENCE_LIMIT,
    countParam: 'none',
    sizeParam: 'responseFormat',
    backgroundOptions: ['auto', 'transparent'],
    edit: true,
    priceLabel: '1K ¥0.132 / 2K ¥0.176 / 4K ¥0.231',
    billingLabel: '按张计费',
    hint: '支持文生图、参考图编辑、透明 PNG、自定义尺寸、14 种画幅及最多 14 张参考图。精准遮罩、原生放大、图层拆分和 SVG 待验证。',
  },
  {
    value: BANANA_3_SPECIAL_MODEL,
    label: 'banana 3特价',
    badge: '4K',
    vendor: 'Google',
    sizes: ['1:1'],
    aspectRatios: ['1:1'],
    resolutions: BANANA_3_SPECIAL_RESOLUTIONS,
    qualities: ['MINIMAL', 'MEDIUM', 'HIGH'],
    formats: ['jpeg', 'png'],
    defaultSize: '1:1',
    defaultAspectRatio: '1:1',
    defaultResolution: '1K',
    defaultQuality: 'MEDIUM',
    maxCount: 1,
    maxReferenceImages: BANANA_3_REFERENCE_LIMIT,
    countParam: 'none',
    sizeParam: 'responseFormat',
    edit: true,
    priceLabel: `¥${BANANA_3_SPECIAL_PRICE}/张`,
    billingLabel: '按张计费',
    hint: '支持文生图、参考图编辑和 1K／2K／4K 输出，最高 4K。',
  },
  {
    value: FLUX_31_MODEL,
    label: 'FLUX 3.1 Image',
    vendor: 'Black Forest Labs',
    sizes: Object.values(FLUX_31_SIZES),
    aspectRatios: Object.keys(FLUX_31_SIZES),
    defaultAspectRatio: '1:1',
    formats: ['jpeg'],
    defaultSize: '1024x1024',
    maxCount: 1,
    edit: true,
    priceLabel: `¥${FLUX_31_PRICE_CNY}/张`,
    billingLabel: '按张计费',
    hint: '文生图或单张参考图编辑，可选方形、横向与竖向 JPEG。',
  },
  {
    value: 'gemini-3-pro-image-preview',
    label: 'Gemini 3 Pro Image',
    badge: '4K',
    vendor: '星人图像',
    sizes: GOOGLE_GEMINI_PRO_IMAGE_ASPECT_RATIOS,
    aspectRatios: GOOGLE_GEMINI_PRO_IMAGE_ASPECT_RATIOS,
    resolutions: ['1K', '2K', '4K'],
    qualities: ['auto'],
    formats: ['url'],
    defaultSize: '16:9',
    defaultAspectRatio: '16:9',
    defaultResolution: '4K',
    defaultQuality: 'auto',
    maxCount: 1,
    countParam: 'none',
    sizeParam: 'responseFormat',
    edit: true,
    priceLabel: '¥0.238/张',
    billingLabel: '按张计费',
    hint: '适合高阶视觉方案、复杂场景草图和高分辨率创意图。4K 会按 Gemini 官方比例表输出，如 16:9 为 5504x3072。',
  },
  {
    value: 'gemini-3.1-flash-image',
    label: 'gemini-3.1-flash-image',
    badge: '4K',
    vendor: '星人图像',
    sizes: GOOGLE_GEMINI_31_FLASH_IMAGE_ASPECT_RATIOS,
    aspectRatios: GOOGLE_GEMINI_31_FLASH_IMAGE_ASPECT_RATIOS,
    resolutions: ['1K', '2K', '4K'],
    qualities: ['auto'],
    formats: ['url'],
    defaultSize: '16:9',
    defaultAspectRatio: '16:9',
    defaultResolution: '2K',
    defaultQuality: 'auto',
    maxCount: 1,
    countParam: 'none',
    sizeParam: 'responseFormat',
    edit: true,
    priceLabel: '¥0.10/张',
    billingLabel: '按张计费',
    hint: '快速 Gemini 图像生成与编辑线路，支持 1K / 2K / 4K 和多种画面比例，人民币固定 ¥0.10/张。',
  },
  {
    value: 'gemini-3-pro-image',
    label: 'gemini-3-pro-image',
    badge: '4K',
    vendor: '星人图像',
    sizes: GOOGLE_GEMINI_PRO_IMAGE_ASPECT_RATIOS,
    aspectRatios: GOOGLE_GEMINI_PRO_IMAGE_ASPECT_RATIOS,
    resolutions: ['1K', '2K', '4K'],
    qualities: ['auto'],
    formats: ['url'],
    defaultSize: '16:9',
    defaultAspectRatio: '16:9',
    defaultResolution: '4K',
    defaultQuality: 'auto',
    maxCount: 1,
    countParam: 'none',
    sizeParam: 'responseFormat',
    edit: true,
    priceLabel: '¥0.15/张',
    billingLabel: '按张计费',
    hint: '高阶 Gemini 图像生成与编辑线路，支持 1K / 2K / 4K 和多种画面比例，人民币固定 ¥0.15/张。',
  },
  {
    value: 'gpt-image-2.5-flare',
    label: 'GPT Image 2.5 Flare',
    badge: '快速生成',
    vendor: '星人图像',
    sizes: GPT_IMAGE_25_ASPECT_RATIOS,
    aspectRatios: GPT_IMAGE_25_ASPECT_RATIOS,
    resolutions: GPT_IMAGE_2_RESOLUTIONS,
    qualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    formats: ['png', 'jpeg', 'webp'],
    defaultSize: '1:1',
    defaultAspectRatio: '1:1',
    defaultResolution: '1K',
    defaultQuality: 'auto',
    maxCount: 1,
    countParam: 'n',
    sizeParam: 'size',
    backgroundOptions: ['auto', 'opaque', 'transparent'],
    supportsInputFidelity: true,
    supportsOutputCompression: true,
    edit: true,
    priceLabel: '¥0.34992/张',
    billingLabel: '按张计费',
    hint: '官方定位为最快的高质量日常图像生成；支持文生图与参考图编辑，支持 1K / 2K / 4K、合法自定义 WxH、参考图保真度、六档清晰度与 PNG / JPEG / WebP，人民币固定 ¥0.34992/张。',
  },
  {
    value: 'gpt-image-2.5-sunburst',
    label: 'GPT Image 2.5 Sunburst',
    badge: '精细编辑',
    vendor: '星人图像',
    sizes: GPT_IMAGE_25_ASPECT_RATIOS,
    aspectRatios: GPT_IMAGE_25_ASPECT_RATIOS,
    resolutions: GPT_IMAGE_2_RESOLUTIONS,
    qualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
    formats: ['png', 'jpeg', 'webp'],
    defaultSize: '1:1',
    defaultAspectRatio: '1:1',
    defaultResolution: '1K',
    defaultQuality: 'auto',
    maxCount: 1,
    countParam: 'n',
    sizeParam: 'size',
    backgroundOptions: ['auto', 'opaque', 'transparent'],
    supportsInputFidelity: true,
    supportsOutputCompression: true,
    edit: true,
    priceLabel: '¥0.42768/张',
    billingLabel: '按张计费',
    hint: '官方定位为最强图像生成与编辑模型，适合重视编辑精度与细节控制的工作流；支持文生图与参考图编辑，支持 1K / 2K / 4K、合法自定义 WxH、参考图保真度、六档清晰度与 PNG / JPEG / WebP，人民币固定 ¥0.42768/张。',
  },
  ...SPECIAL_IMAGE_MODELS.map((model) => ({
    ...model,
    sizes: OPENAI_IMAGE_ASPECT_RATIOS,
    aspectRatios: OPENAI_IMAGE_ASPECT_RATIOS,
    resolutions: GPT_IMAGE_2_RESOLUTIONS,
  })),
  {
    value: 'image 2电商商品图快速通道(1.5K)',
    label: 'image 2电商商品图快速通道(1.5K)',
    badge: '1.5K',
    vendor: '星人图像',
    sizes: OPENAI_IMAGE_ASPECT_RATIOS,
    aspectRatios: OPENAI_IMAGE_ASPECT_RATIOS,
    resolutions: ['auto'],
    qualities: ['auto', 'low', 'medium', 'high'],
    formats: ['png', 'jpeg', 'webp'],
    defaultSize: '1:1',
    defaultResolution: 'auto',
    defaultQuality: 'high',
    maxCount: 4,
    countParam: 'n',
    sizeParam: 'size',
    backgroundOptions: ['auto', 'opaque'],
    supportsInputFidelity: true,
    supportsOutputCompression: true,
    edit: true,
    priceLabel: '¥0.055/张',
    billingLabel: '按张计费',
    hint: '电商商品图快速通道，实测约 1.5K 输出，单次调用 ¥0.055/张。',
  },
  {
    value: 'ecommerce-banana-2',
    label: '电商特价banana-2',
    badge: '1K',
    vendor: '星人图像',
    sizes: GOOGLE_GEMINI_31_FLASH_IMAGE_ASPECT_RATIOS,
    aspectRatios: GOOGLE_GEMINI_31_FLASH_IMAGE_ASPECT_RATIOS,
    resolutions: ['1K'],
    qualities: ['auto'],
    formats: ['url'],
    defaultSize: '1:1',
    defaultAspectRatio: '1:1',
    defaultResolution: '1K',
    defaultQuality: 'auto',
    maxCount: 1,
    countParam: 'none',
    sizeParam: 'responseFormat',
    edit: true,
    priceLabel: '¥0.085/张',
    billingLabel: '按张计费',
    hint: '电商特价 Banana 2，仅支持 1K 输出，可编辑图像，按 0.085/张计费。',
  },
  {
    value: 'grok-imagine-image',
    label: 'Grok Image Pro',
    badge: 'Pro',
    vendor: '星人图像',
    sizes: XAI_GROK_IMAGE_ASPECT_RATIOS,
    aspectRatios: XAI_GROK_IMAGE_ASPECT_RATIOS,
    resolutions: ['1k'],
    qualities: ['low', 'medium', 'high'],
    formats: ['url', 'b64_json'],
    defaultSize: '1:1',
    defaultAspectRatio: '1:1',
    defaultResolution: '1k',
    defaultQuality: 'high',
    maxCount: 10,
    countParam: 'n',
    sizeParam: 'aspect_ratio',
    edit: false,
    priceLabel: '¥0.055/张',
    billingLabel: '按张计费',
    hint: '仅支持文生图，当前供应商实际仅返回约 1K；已验证 1:1、9:16、16:9、2:3，人民币 ¥0.055/张。',
  },
  {
    value: 'grok 4.6图片',
    label: 'grok 4.6图片',
    badge: '2K',
    vendor: '星人图像',
    sizes: XAI_GROK_46_IMAGE_ASPECT_RATIOS,
    aspectRatios: XAI_GROK_46_IMAGE_ASPECT_RATIOS,
    resolutions: ['1k', '2k'],
    qualities: ['low', 'medium'],
    formats: ['url', 'b64_json'],
    defaultSize: '1:1',
    defaultAspectRatio: '1:1',
    defaultResolution: '1k',
    defaultQuality: 'medium',
    maxCount: 10,
    countParam: 'n',
    sizeParam: 'aspect_ratio',
    edit: false,
    priceLabel: '¥0.10/张',
    billingLabel: '按张计费',
    hint: '仅支持文生图；支持官方 1K / 2K、low / medium 质量与多种画面比例，人民币 ¥0.10/张。',
  },
];

function modelOptionDisplayLabel(model) {
  return model.statusLabel
    ? `${model.label} · ${model.statusLabel}`
    : model.label;
}

function toModelSelectOptions(models) {
  return models.map((item) => ({
    label: modelOptionDisplayLabel(item),
    value: item.value,
  }));
}

function imageModelSupportsWorkflow(modelConfig, workflow) {
  return workflow !== 'edit' || Boolean(modelConfig?.edit);
}

const SIZE_TO_ASPECT_RATIO = {
  '854x480': '16:9',
  '480x854': '9:16',
  '960x960': '1:1',
  '720x1280': '9:16',
  '1280x720': '16:9',
  '1168x784': '3:2',
  '784x1168': '2:3',
  '1024x1024': '1:1',
  '1024x1536': '2:3',
  '1536x1024': '3:2',
  '2048x2048': '1:1',
  '2048x1152': '16:9',
  '3840x2160': '16:9',
  '2160x3840': '9:16',
};

const GPT_IMAGE_2_SIZE_BY_RESOLUTION = {
  '1K': {
    '1:1': '1024x1024',
    '1:3': '512x1536',
    '3:1': '1536x512',
    '2:3': '1024x1536',
    '3:2': '1536x1024',
    '3:4': '1008x1344',
    '4:3': '1344x1008',
    '4:5': '1024x1280',
    '5:4': '1280x1024',
    '16:9': '1536x864',
    '9:16': '864x1536',
    '9:21': '672x1568',
    '21:9': '1568x672',
  },
  '2K': {
    '1:1': '2048x2048',
    '1:3': '688x2064',
    '3:1': '2064x688',
    '2:3': '1376x2064',
    '3:2': '2064x1376',
    '3:4': '1536x2048',
    '4:3': '2048x1536',
    '4:5': '1664x2080',
    '5:4': '2080x1664',
    '16:9': '2048x1152',
    '9:16': '1152x2048',
    '9:21': '912x2128',
    '21:9': '2128x912',
  },
  '4K': {
    '1:1': '2880x2880',
    '1:3': '1280x3840',
    '3:1': '3840x1280',
    '2:3': '2176x3264',
    '3:2': '3264x2176',
    '3:4': '2160x2880',
    '4:3': '2880x2160',
    '4:5': '2304x2880',
    '5:4': '2880x2304',
    '16:9': '3840x2160',
    '9:16': '2160x3840',
    '9:21': '1632x3808',
    '21:9': '3808x1632',
  },
};

// Translate UI resolution tiers to upstream pixel values. The supplier rejects
// 2048x2048 for 2K square requests, while 1920x1920 is verified working.
// Extreme 1:3 / 3:1 sizes remain available through the custom WxH input.
const GPT_IMAGE_25_SIZE_BY_RESOLUTION = {
  '1K': {
    '1:1': '1024x1024',
    '16:9': '1280x720',
    '9:16': '720x1280',
    '4:3': '1152x864',
    '3:4': '864x1152',
    '3:2': '1536x1024',
    '2:3': '1024x1536',
    '5:4': '1120x896',
    '4:5': '896x1120',
    '21:9': '1456x624',
    '9:21': '624x1456',
    '2:1': '1536x768',
    '1:2': '768x1536',
  },
  '2K': {
    '1:1': '1920x1920',
    '16:9': '2048x1152',
    '9:16': '1152x2048',
    '4:3': '2304x1728',
    '3:4': '1728x2304',
    '3:2': '2048x1360',
    '2:3': '1360x2048',
    '5:4': '2240x1792',
    '4:5': '1792x2240',
    '21:9': '2912x1248',
    '9:21': '1248x2912',
    '2:1': '3072x1536',
    '1:2': '1536x3072',
  },
  '4K': {
    '1:1': '2880x2880',
    '16:9': '3840x2160',
    '9:16': '2160x3840',
    '4:3': '3264x2448',
    '3:4': '2448x3264',
    '3:2': '3240x2160',
    '2:3': '2160x3240',
    '5:4': '3200x2560',
    '4:5': '2560x3200',
    '21:9': '3840x1648',
    '9:21': '1648x3840',
    '2:1': '3840x1920',
    '1:2': '1920x3840',
  },
};

const GPT_IMAGE_2_MIN_PIXELS = 655360;
const GPT_IMAGE_2_MAX_PIXELS = 8294400;
const GPT_IMAGE_2_MAX_SIDE = 3840;
const GPT_IMAGE_2_MIN_SIDE = 16;
const GPT_IMAGE_2_MAX_RATIO = 3;

const GOOGLE_GEMINI_PRO_IMAGE_SIZE_BY_RESOLUTION = {
  '1K': {
    '1:1': '1024x1024',
    '2:3': '848x1264',
    '3:2': '1264x848',
    '3:4': '896x1200',
    '4:3': '1200x896',
    '4:5': '928x1152',
    '5:4': '1152x928',
    '9:16': '768x1376',
    '16:9': '1376x768',
    '21:9': '1584x672',
  },
  '2K': {
    '1:1': '2048x2048',
    '2:3': '1696x2528',
    '3:2': '2528x1696',
    '3:4': '1792x2400',
    '4:3': '2400x1792',
    '4:5': '1856x2304',
    '5:4': '2304x1856',
    '9:16': '1536x2752',
    '16:9': '2752x1536',
    '21:9': '3168x1344',
  },
  '4K': {
    '1:1': '4096x4096',
    '2:3': '3392x5056',
    '3:2': '5056x3392',
    '3:4': '3584x4800',
    '4:3': '4800x3584',
    '4:5': '3712x4608',
    '5:4': '4608x3712',
    '9:16': '3072x5504',
    '16:9': '5504x3072',
    '21:9': '6336x2688',
  },
};

const GOOGLE_IMAGE_EDIT_SIZE_BY_RESOLUTION = {
  '1K': {
    square: '1024x1024',
    portrait: '1024x1024',
    landscape: '1024x1024',
  },
  '2K': {
    square: '2048x2048',
    portrait: '2048x2048',
    landscape: '2048x2048',
  },
  '4K': {
    square: '2048x2048',
    portrait: '2048x4096',
    landscape: '4096x2048',
  },
};

const IMAGE_GENERATION_GROUP = {
  value: 'default',
  label: '图像生成分组',
};

const IMAGE_EDIT_REFERENCE_LIMIT = 10;
const VIDEO_REFERENCE_LIMIT = 5;
const REFERENCE_MEDIA_MAX_BYTES = 20 * 1024 * 1024;
const REFERENCE_MEDIA_TOTAL_MAX_BYTES = 60 * 1024 * 1024;
const DEFAULT_MEDIA_UPLOAD_POLICY = {
  max_image_bytes: REFERENCE_MEDIA_MAX_BYTES,
  max_file_bytes: REFERENCE_MEDIA_MAX_BYTES,
  max_total_bytes: REFERENCE_MEDIA_TOTAL_MAX_BYTES,
  global_total_bytes: REFERENCE_MEDIA_TOTAL_MAX_BYTES,
  max_images: IMAGE_EDIT_REFERENCE_LIMIT,
  auto_compress: true,
  upload_transport: 'stored_url',
  provider_limit_note: '按当前模型供应商限制执行。',
};
const VIDEO_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const VIDEO_VIDEO_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
];
const VIDEO_AUDIO_TYPES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mp4',
  'audio/aac',
];
const VIDEO_REFERENCE_ACCEPT = [
  ...VIDEO_IMAGE_TYPES,
  ...VIDEO_VIDEO_TYPES,
  ...VIDEO_AUDIO_TYPES,
].join(',');
const GROK_VIDEO_PRICE_PER_CALL = 6.5;
const SEEDANCE_SD2_FAST_PRICE_PER_SECOND = 0.25;
const GROK_VIDEO_15_PRICE_PER_CALL = 0.2;
const GROK_VIDEO_15_1080_PRICE_PER_CALL = 0.4;
const GROK_46_VIDEO_PRICE_PER_SECOND = 0.1;
const MOON25_B720_PRICE_PER_SECOND = 0.55;
const SEEDANCE_LD17_PRICE_PER_CALL = 6.48;
const LEGACY_MEDIA_RESULT_KEY = 'shenxiang-media-playground-results:v1';
const mediaResultKey = (userId) =>
  `shenxiang-media-playground-results:v2:${userId}`;
const MEDIA_RESULT_TTL_MS = 72 * 60 * 60 * 1000;
const VIDEO_LONG_WAIT_MS = 70 * 1000;
const VIDEO_BACKGROUND_WAIT_MS = 10 * 60 * 1000;
const VIDEO_MAX_PAGE_POLL_MS = 45 * 60 * 1000;
const VIDEO_POLL_INTERVAL_MS = 5000;
const VIDEO_BACKGROUND_POLL_INTERVAL_MS = 15000;

function isGrokImageModel(model) {
  return model === 'grok-imagine-image' || model === 'grok 4.6图片';
}

function isGrok46ImageModel(model) {
  return model === 'grok 4.6图片';
}

function isGeminiImageModel(model) {
  return (
    isBanana3Model(model) ||
    model === 'banana-2' ||
    model === 'gemini-3-pro-image-preview' ||
    model === 'gemini-3.1-flash-image' ||
    model === 'gemini-3-pro-image' ||
    model === 'ecommerce-banana-2'
  );
}

function isGoogleImageEditModel(model) {
  return isGeminiImageModel(model);
}

function isGptImage2Model(model) {
  return (
    model === 'gpt-image-2-4K' ||
    model === '官转image 2稳定' ||
    model === '特价 image-2' ||
    model === 'image 2电商商品图快速通道(1.5K)'
  );
}

function isGptImage25Model(model) {
  return model === 'gpt-image-2.5-flare' || model === 'gpt-image-2.5-sunburst';
}

function isFlexibleGptImageSizeModel(model) {
  return isGptImage2Model(model) || isGptImage25Model(model) || isSpecialImageModel(model);
}

function imageModelConfig(modelValue) {
  return IMAGE_MODELS.find((item) => item.value === modelValue) || null;
}

function imageReferenceLimitFor(model) {
  if (model === FLUX_31_MODEL) return 1;
  return (
    imageModelConfig(model)?.maxReferenceImages || IMAGE_EDIT_REFERENCE_LIMIT
  );
}

function imageMaskSupported(model) {
  return (
    !isBanana3Model(model) && model !== FLUX_31_MODEL &&
    !isSpecialImageModel(model)
  );
}

function videoModelConfig(modelValue) {
  return VIDEO_MODELS.find((item) => item.value === modelValue) || null;
}

function resultImageModelValue(result) {
  const raw = String(
    result?.model ||
      result?.modelValue ||
      result?.modelLabel ||
      result?.metadata?.model ||
      result?.data?.model ||
      '',
  ).trim();
  if (!raw) return '';
  if (raw === '豆包绘图 5.5' || raw === t('豆包绘图 5.5'))
    return SEEDREAM_MODEL;
  if (imageModelConfig(raw)) return raw;
  const byLabel = IMAGE_MODELS.find((item) => item.label === raw);
  return byLabel?.value || raw;
}

function resultVideoModelValue(result) {
  const raw = String(
    result?.model ||
      result?.modelValue ||
      result?.modelLabel ||
      result?.metadata?.model ||
      result?.data?.model ||
      '',
  ).trim();
  if (!raw) return '';
  if (videoModelConfig(raw)) return raw;
  const byLabel = VIDEO_MODELS.find((item) => item.label === raw);
  return byLabel?.value || raw;
}

function resultModelLabel(result, fallbackImageModel, fallbackVideoModel) {
  if (result?.kind === 'image') {
    const modelValue = resultImageModelValue(result);
    return (
      result?.modelLabel ||
      imageModelConfig(modelValue)?.label ||
      modelValue ||
      fallbackImageModel?.label ||
      t('图片模型')
    );
  }
  const modelValue = resultVideoModelValue(result);
  return (
    result?.modelLabel ||
    videoModelConfig(modelValue)?.label ||
    modelValue ||
    fallbackVideoModel?.label ||
    t('视频模型')
  );
}

function clampCount(value, model) {
  const max = Math.max(1, model.maxCount || 1);
  return Math.min(Math.max(1, Number(value) || 1), max);
}

function imageAspectRatioFor(size, aspectRatio) {
  return aspectRatio && aspectRatio !== 'auto'
    ? aspectRatio
    : SIZE_TO_ASPECT_RATIO[size] || size;
}

function imageResponseFormat(aspectRatio, imageSize) {
  return {
    image: {
      aspectRatio,
      ...(imageSize && imageSize !== 'auto' ? { imageSize } : {}),
    },
  };
}

function geminiImageConfig(aspectRatio, imageSize) {
  const imageConfig = {};
  if (aspectRatio && aspectRatio !== 'auto') {
    imageConfig.aspectRatio = aspectRatio;
  }
  if (imageSize && imageSize !== 'auto') {
    imageConfig.imageSize = String(imageSize).toUpperCase();
  }
  return imageConfig;
}

function geminiExtraBodyImageConfig(aspectRatio, imageSize) {
  const imageConfig = {};
  if (aspectRatio && aspectRatio !== 'auto') {
    imageConfig.aspect_ratio = aspectRatio;
  }
  if (imageSize && imageSize !== 'auto') {
    imageConfig.image_size = String(imageSize).toUpperCase();
  }
  return {
    google: {
      image_config: imageConfig,
    },
  };
}

function gcd(left, right) {
  let a = Math.abs(Number(left) || 0);
  let b = Math.abs(Number(right) || 0);
  while (b) {
    const next = a % b;
    a = b;
    b = next;
  }
  return a || 1;
}

function parsePixelSize(value) {
  const match = String(value || '')
    .trim()
    .match(/^(\d{2,5})\s*x\s*(\d{2,5})$/i);
  if (!match) return null;
  return {
    width: Number(match[1]),
    height: Number(match[2]),
  };
}

function normalizePixelSize(value) {
  const parsed = parsePixelSize(value);
  return parsed ? `${parsed.width}x${parsed.height}` : '';
}

function aspectRatioLabelForPixelSize(value) {
  const parsed = parsePixelSize(value);
  if (!parsed) return '';
  const divisor = gcd(parsed.width, parsed.height);
  return `${parsed.width / divisor}:${parsed.height / divisor}`;
}

function imageAspectRatioFromDimensions(width, height) {
  const normalizedWidth = Math.floor(Number(width) || 0);
  const normalizedHeight = Math.floor(Number(height) || 0);
  if (normalizedWidth <= 0 || normalizedHeight <= 0) return '';
  const divisor = gcd(normalizedWidth, normalizedHeight);
  return `${normalizedWidth / divisor}:${normalizedHeight / divisor}`;
}

async function imageAspectRatioFromFile(file) {
  if (!file || !String(file.type || '').startsWith('image/')) return '';
  if (typeof window.createImageBitmap === 'function') {
    const bitmap = await window.createImageBitmap(file);
    try {
      return imageAspectRatioFromDimensions(bitmap.width, bitmap.height);
    } finally {
      bitmap.close();
    }
  }
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const ratio = imageAspectRatioFromDimensions(
        image.naturalWidth,
        image.naturalHeight,
      );
      URL.revokeObjectURL(objectUrl);
      resolve(ratio);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve('');
    };
    image.src = objectUrl;
  });
}

function gptImage2CustomSizeError(value) {
  const parsed = parsePixelSize(value);
  if (!parsed) return t('请输入有效尺寸，例如 3840x2160。');
  const { width, height } = parsed;
  const pixels = width * height;
  if (width < GPT_IMAGE_2_MIN_SIDE || height < GPT_IMAGE_2_MIN_SIDE) {
    return t('尺寸边长不能小于 16px。');
  }
  if (width > GPT_IMAGE_2_MAX_SIDE || height > GPT_IMAGE_2_MAX_SIDE) {
    return t('GPT Image 最大边不能超过 3840px。');
  }
  if (width % 16 !== 0 || height % 16 !== 0) {
    return t('GPT Image 的宽高都必须是 16px 的倍数。');
  }
  if (
    Math.max(width, height) / Math.min(width, height) >
    GPT_IMAGE_2_MAX_RATIO
  ) {
    return t('GPT Image 的长短边比例不能超过 3:1。');
  }
  if (pixels < GPT_IMAGE_2_MIN_PIXELS || pixels > GPT_IMAGE_2_MAX_PIXELS) {
    return t('GPT Image 总像素必须在 655,360 到 8,294,400 之间。');
  }
  return '';
}

function gptImage2CustomSizeFor(value) {
  return gptImage2CustomSizeError(value) ? '' : normalizePixelSize(value);
}

function gptImage2SizeFor(aspectRatio, imageSize, customSize = '') {
  if (imageSize === 'custom') {
    return gptImage2CustomSizeFor(customSize);
  }
  if (imageSize === 'auto') {
    return 'auto';
  }
  const normalizedResolution =
    imageSize && imageSize !== 'auto' ? imageSize : '1K';
  return (
    GPT_IMAGE_2_SIZE_BY_RESOLUTION[normalizedResolution]?.[aspectRatio] ||
    GPT_IMAGE_2_SIZE_BY_RESOLUTION[normalizedResolution]?.['1:1'] ||
    '1024x1024'
  );
}

function gptImage25SizeFor(aspectRatio, imageSize, customSize = '') {
  if (imageSize === 'custom') return gptImage2CustomSizeFor(customSize);
  if (imageSize === 'auto') return 'auto';
  const normalizedResolution = imageSize || '1K';
  return (
    GPT_IMAGE_25_SIZE_BY_RESOLUTION[normalizedResolution]?.[aspectRatio] ||
    GPT_IMAGE_25_SIZE_BY_RESOLUTION[normalizedResolution]?.['1:1'] ||
    '1024x1024'
  );
}

function flexibleGptImageSizeFor(
  modelValue,
  aspectRatio,
  imageSize,
  customSize = '',
) {
  return isGptImage25Model(modelValue)
    ? gptImage25SizeFor(aspectRatio, imageSize, customSize)
    : gptImage2SizeFor(aspectRatio, imageSize, customSize);
}

function geminiProImageSizeFor(aspectRatio, imageSize) {
  const normalizedResolution =
    imageSize && imageSize !== 'auto' ? imageSize : '1K';
  return (
    GOOGLE_GEMINI_PRO_IMAGE_SIZE_BY_RESOLUTION[normalizedResolution]?.[
      aspectRatio
    ] || ''
  );
}

function grokImageRequestSizeFor(aspectRatio) {
  return XAI_GROK_IMAGE_REQUEST_SIZE_BY_ASPECT_RATIO[aspectRatio] || '';
}

function grokImageOutputSizeFor(aspectRatio) {
  return XAI_GROK_IMAGE_OUTPUT_SIZE_BY_ASPECT_RATIO[aspectRatio] || '';
}

function imagePixelSizeForModel(
  modelValue,
  aspectRatio,
  imageSize,
  customSize = '',
) {
  if (modelValue === BANANA_3_MODEL && imageSize === '8K') {
    return (
      {
        '1:1': '8192×8192',
        '16:9': '10880×6120',
        '3:2': '9984×6656',
        '8:1': '22528×2816',
      }[aspectRatio] || ''
    );
  }
  if (modelValue === BANANA_3_MODEL && imageSize === 'custom') {
    return banana3CustomSize(customSize) || t('自定义尺寸待输入');
  }
  if (isFlexibleGptImageSizeModel(modelValue)) {
    const pixelSize = flexibleGptImageSizeFor(
      modelValue,
      aspectRatio,
      imageSize,
      customSize,
    );
    if (pixelSize === 'auto') return '';
    return pixelSize || t('自定义尺寸待输入');
  }
  if (
    modelValue === 'gemini-3-pro-image-preview' ||
    modelValue === 'gemini-3-pro-image'
  ) {
    return geminiProImageSizeFor(aspectRatio, imageSize);
  }
  if (isGrokImageModel(modelValue)) {
    if (isGrok46ImageModel(modelValue)) {
      return imageSize ? String(imageSize).toUpperCase() : '';
    }
    return grokImageOutputSizeFor(aspectRatio);
  }
  return '';
}

function aspectOrientation(aspectRatio) {
  const [rawWidth, rawHeight] = String(aspectRatio || '').split(':');
  const width = Number(rawWidth);
  const height = Number(rawHeight);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return 'square';
  }
  if (width === height) return 'square';
  return width > height ? 'landscape' : 'portrait';
}

function googleImageEditSizeFor(aspectRatio, imageSize, modelValue) {
  if (
    modelValue === 'gemini-3-pro-image-preview' ||
    modelValue === 'gemini-3-pro-image'
  ) {
    const officialSize = geminiProImageSizeFor(aspectRatio, imageSize);
    if (officialSize) return officialSize;
  }
  const normalizedResolution =
    imageSize && imageSize !== 'auto' ? String(imageSize).toUpperCase() : '1K';
  const sizeMap =
    GOOGLE_IMAGE_EDIT_SIZE_BY_RESOLUTION[normalizedResolution] ||
    GOOGLE_IMAGE_EDIT_SIZE_BY_RESOLUTION['1K'];
  return (
    sizeMap[aspectOrientation(aspectRatio)] || sizeMap.square || '1024x1024'
  );
}

const VIDEO_MODELS = [
  {
    value: 'moon-video-2.5-720p',
    label: 'Moon Video 2.5 720P',
    badge: '720P · 全模态',
    sizes: ['1280x720', '720x1280'],
    durations: Array.from({ length: 27 }, (_, index) => index + 4),
    defaultSize: '1280x720',
    defaultDuration: 4,
    defaultFps: 24,
    resolutions: ['720P'],
    defaultResolution: '720P',
    workflows: ['text', 'image'],
    referenceLimits: { image: 30, video: 10, audio: 10 },
    referenceMaxFiles: 50,
    officialSeedanceReferences: true,
    supportsAdvancedVideoParams: false,
    promptMaxLength: 15000,
    billingLabel: '按秒计费',
    priceLabel: `¥${MOON25_B720_PRICE_PER_SECOND.toFixed(2)}/秒`,
    upstreamMarkers: ['default', '按秒', 'openai-video'],
    hint: '¥0.55/秒；720P，4-30秒；支持最多 30 张图片、10 个视频、10 个音频参考，满血视频生成。',
  },
  {
    value: 'moon-video-2.5-480p',
    label: 'Moon Video 2.5 480P',
    badge: '30图 · 真人',
    sizes: ['854x480', '480x854'],
    durations: Array.from({ length: 27 }, (_, index) => index + 4),
    defaultSize: '854x480',
    defaultDuration: 4,
    defaultFps: 24,
    resolutions: ['480P'],
    defaultResolution: '480P',
    workflows: ['text', 'image'],
    referenceLimits: { image: 30, video: 0, audio: 0 },
    referenceMaxFiles: 30,
    officialSeedanceReferences: true,
    supportsAdvancedVideoParams: false,
    promptMaxLength: 15000,
    supportsFace: true,
    billingLabel: '按秒计费',
    priceLabel: '¥0.50/秒',
    hint: '¥0.50/秒；480P，4-30秒；最多30图，参考图片支持2K，标注不卡真人；提示词最多15000字。原标注10音频（每段≤15秒），当前接口不支持，暂未开放。',
  },
  ...[
    { value: 'happywan', label: 'HappyWan' },
    { value: 'happywan-prime', label: 'HappyWan Prime' },
  ].map((model) => ({
    ...model,
    vendor: '阿里云百炼',
    sizes: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    durations: Array.from({ length: 44 }, (_, index) => index + 2),
    defaultDuration: 2,
    resolutions: ['480P', '720P', '1080P'],
    workflows: ['text', 'image', 'first-last'],
    referenceLimits: { image: 50, video: 0, audio: 0 },
    promptMaxLength: 25000,
    supportsAdvancedVideoParams: false,
    billingLabel: '按秒计费',
    priceLabel: ['480P', '720P', '1080P']
      .map((tier) => `${tier} ¥${happyWanRate(model.value, tier)}/秒`)
      .join(' / '),
    hint: '支持文生视频、参考图和首尾帧，2–45 秒。',
  })),
  ...seedanceModels,
  {
    value: MAGI_2_MODEL,
    label: 'MAGI-2',
    vendor: 'Sand.ai',
    promptMaxLength: 15000,
    sizes: ['16:9', '9:16'],
    durations: [4, 6],
    defaultDuration: 4,
    resolutions: ['1080p'],
    workflows: ['image'],
    referenceLimits: { image: 1, video: 0, audio: 0 },
    supportsAdvancedVideoParams: false,
    billingLabel: '按秒计费',
    priceLabel: `¥${MAGI_2_CNY_PER_SECOND}/秒`,
    hint: '上传一张参考图，生成 4 秒或 6 秒的 1080P 横屏或竖屏视频。',
  },
  {
    value: 'grok-video-super-720p',
    label: 'Grok Video',
    badge: '720P',
    sizes: ['1280x720', '720x1280'],
    durations: [5, 10, 15],
    defaultSize: '1280x720',
    defaultDuration: 15,
    defaultFps: 24,
    billingLabel: '按次计费',
    priceLabel: `¥${GROK_VIDEO_PRICE_PER_CALL.toFixed(2)}/次`,
    hint: '固定 ¥6.50/次；支持 5/10/15 秒，建议生成 15 秒。',
  },
  {
    value: 'seedance-sd2-fast-720p',
    label: 'Seedance SD Fast 720P',
    badge: 'Fast',
    sizes: ['1280x720', '720x1280'],
    durations: [5, 10, 15],
    defaultSize: '1280x720',
    defaultDuration: 10,
    defaultFps: 24,
    referenceLimits: { image: 10, video: 0, audio: 0 },
    billingLabel: '按秒计费',
    priceLabel: `¥${SEEDANCE_SD2_FAST_PRICE_PER_SECOND.toFixed(2)}/秒`,
    hint: '¥0.25/秒；固定 720P，支持 5/10/15 秒；可文生视频或上传图片，不支持视频/音频参考；人脸能力未承诺。',
  },
  {
    value: 'grok-video-1.5',
    label: 'Grok Video 1.5',
    badge: '1.5',
    sizes: ['1280x720', '720x1280'],
    durations: [6, 10],
    defaultSize: '1280x720',
    defaultDuration: 6,
    defaultFps: 24,
    referenceLimits: { image: 1, video: 0, audio: 0 },
    workflows: ['text', 'image'],
    billingLabel: '按次计费',
    priceLabel: `¥${GROK_VIDEO_15_PRICE_PER_CALL.toFixed(2)}/次`,
    hint: '固定 ¥0.20/次；固定 720P，支持 6/10 秒文生视频和图生视频；图生模式可上传 1 张图片，不支持视频/音频参考；人脸能力未承诺。',
  },
  {
    value: 'grok-video-1.5-1080p',
    label: 'Grok Video 1.5 1080P',
    badge: '1080P',
    sizes: ['跟随参考图'],
    durations: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultSize: '跟随参考图',
    defaultDuration: 6,
    defaultFps: 24,
    fpsOptions: [24],
    resolutions: ['1080p'],
    defaultResolution: '1080p',
    referenceLimits: { image: 1, video: 0, audio: 0 },
    workflows: ['image'],
    supportsAdvancedVideoParams: false,
    billingLabel: '按次计费',
    priceLabel: `¥${GROK_VIDEO_15_1080_PRICE_PER_CALL.toFixed(2)}/次`,
    hint: '固定 ¥0.40/次；仅支持图生视频，固定 1080P；官网 duration 开放 1–15 秒整数；必须上传 1 张图片，不支持视频/音频参考。',
  },
  {
    value: 'grok4.6视频',
    label: 'grok4.6视频',
    badge: '720P',
    sizes: ['1280x720', '720x1280'],
    durations: [6, 10, 15],
    defaultSize: '1280x720',
    defaultDuration: 6,
    defaultFps: 24,
    fpsOptions: [24],
    resolutions: ['720p'],
    defaultResolution: '720p',
    workflows: ['text'],
    supportsAdvancedVideoParams: false,
    billingLabel: '按秒计费',
    priceLabel: `¥${GROK_46_VIDEO_PRICE_PER_SECOND.toFixed(2)}/秒`,
    hint: '固定 720P，仅支持 6 / 10 / 15 秒文生视频，人民币 ¥0.10/秒。',
  },
  {
    value: 'seedance-2.0-ld-17',
    label: 'Seedance 2.0 LD-17',
    badge: '全能',
    sizes: ['1280x720', '720x1280', '1024x1024'],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultSize: '1280x720',
    defaultDuration: 8,
    defaultFps: 24,
    referenceLimits: { image: 9, video: 3, audio: 3 },
    referenceMaxFiles: 12,
    workflows: ['image'],
    supportsFace: true,
    billingLabel: '按次计费',
    priceLabel: `¥${SEEDANCE_LD17_PRICE_PER_CALL.toFixed(2)}/次`,
    hint: '固定 ¥6.48/次；支持 4-15 秒和真人素材；需上传图片或视频，可附加音频；最多 9 图 / 3 视频 / 3 音频，总素材不超过 12 个。',
  },
  {
    value: 'seedance-nsfw',
    label: 'Seedance 私测视频',
    badge: '私测',
    vendor: '星人视频',
    private: true,
    sizes: ['1280x720', '720x1280', '1024x1024'],
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultSize: '1280x720',
    defaultDuration: 4,
    defaultFps: 24,
    hint: '仅供管理员验证私测视频模型连通性，支持 4-15 秒整数。',
  },
];

const MEDIA_PROMPT_MAX_LENGTH = 10000;
const DEFAULT_PROMPT = '';
const DEFAULT_IMAGE_NEGATIVE_PROMPT = [
  'low quality',
  'worst quality',
  'low resolution',
  'blurry',
  'out of focus',
  'soft focus',
  'pixelated',
  'jpeg artifacts',
  'compression artifacts',
  'noise',
  'grainy',
  'overexposed',
  'underexposed',
  'washed out',
  'flat lighting',
  'harsh flash',
  'color banding',
  'posterization',
  'oversaturated',
  'undersaturated',
  'bad contrast',
  'muddy colors',
  'wrong white balance',
  'chromatic aberration',
  'lens dirt',
  'watermark',
  'logo',
  'signature',
  'caption',
  'subtitle',
  'text',
  'random letters',
  'misspelled text',
  'ui elements',
  'frame border',
  'duplicate subject',
  'extra person',
  'cropped head',
  'cropped face',
  'cut off limbs',
  'bad anatomy',
  'deformed anatomy',
  'disfigured face',
  'asymmetrical face',
  'cross eye',
  'bad eyes',
  'dead eyes',
  'bad teeth',
  'distorted mouth',
  'deformed hands',
  'bad hands',
  'extra fingers',
  'missing fingers',
  'fused fingers',
  'long fingers',
  'broken fingers',
  'extra arms',
  'extra legs',
  'missing arms',
  'missing legs',
  'twisted limbs',
  'floating limbs',
  'unnatural pose',
  'stiff pose',
  'plastic skin',
  'waxy skin',
  'over-smoothed skin',
  'uncanny face',
  'doll-like face',
  'ai generated look',
  'over-sharpened',
  'heavy retouching',
  'bad hair',
  'melted hair',
  'broken jewelry',
  'floating object',
  'warped object',
  'melted object',
  'incorrect perspective',
  'distorted perspective',
  'tilted horizon',
  'bad composition',
  'messy background',
  'background smear',
  'background blobs',
  'depth error',
  'shadow error',
  'reflection error',
  'object intersection',
  'duplicated pattern',
  'texture stretching',
  'unnatural material',
  'cartoon',
  'anime',
  '3d render',
  'cgi',
  'illustration',
  'painting',
  'sketch',
].join(', ');
const DEFAULT_VIDEO_NEGATIVE_PROMPT = [
  DEFAULT_IMAGE_NEGATIVE_PROMPT,
  'flicker',
  'temporal flicker',
  'frame flicker',
  'brightness flicker',
  'color flicker',
  'exposure pumping',
  'strobing',
  'jitter',
  'camera jitter',
  'shaky frame',
  'warped motion',
  'morphing subject',
  'identity drift',
  'face drift',
  'body drift',
  'shape drift',
  'texture crawling',
  'boiling texture',
  'pulsing edges',
  'wobbling edges',
  'rubber limbs',
  'melting objects',
  'object popping',
  'object teleporting',
  'inconsistent lighting',
  'inconsistent shadows',
  'inconsistent reflections',
  'background swimming',
  'background sliding',
  'camera path jump',
  'bad motion blur',
  'excessive motion blur',
  'ghosting',
  'double exposure',
  'frame blending artifacts',
  'low frame rate',
  'choppy motion',
  'loop seam',
  'frozen subject',
  'unnatural physics',
  'floating feet',
  'foot sliding',
  'hand deformation over time',
  'mouth deformation over time',
  'rolling shutter artifacts',
  'video compression artifacts',
  'subtitle overlay',
  'timestamp',
].join(', ');
const BUILTIN_NEGATIVE_PROMPTS = [
  DEFAULT_IMAGE_NEGATIVE_PROMPT,
  DEFAULT_VIDEO_NEGATIVE_PROMPT,
];

function defaultNegativePromptForMode(mode) {
  return mode === 'video'
    ? DEFAULT_VIDEO_NEGATIVE_PROMPT
    : DEFAULT_IMAGE_NEGATIVE_PROMPT;
}

function isBuiltinNegativePrompt(value) {
  const normalized = String(value || '').trim();
  return BUILTIN_NEGATIVE_PROMPTS.some((item) => item === normalized);
}

function toCountSelectOptions(maxCount = 1) {
  return Array.from(
    { length: Math.max(1, Number(maxCount) || 1) },
    (_, index) => {
      const value = index + 1;
      return { value, label: t('{{value}} 张', { value }) };
    },
  );
}
const IMAGE_REQUEST_TIMEOUT_MS = 240000;
const IMAGE_POLL_REQUEST_TIMEOUT_MS = 30000;
const IMAGE_WAIT_MESSAGE =
  '图像任务已提交，后台会持久化结果，可用任务 ID 查询。';
const IMAGE_LONG_WAIT_MS = 70 * 1000;
const IMAGE_LONG_WAIT_MESSAGE =
  '图像任务仍在生成中，耗时接近 70 秒。请不要重复提交，可继续等待或稍后用任务 ID 查询结果。';
const IMAGE_VERY_LONG_WAIT_MS = 180 * 1000;
const IMAGE_VERY_LONG_WAIT_MESSAGE =
  '图像任务已进入长尾等待，系统仍会继续轮询并保留任务结果。请保持当前页面或稍后用任务 ID 查询。';
const REVERSE_PROMPT_MODEL = 'gpt-6.1-sol';
const REVERSE_PROMPT_REFERENCE_PREFIX = '我需要按参考图生成图片：';
const REVERSE_PROMPT_INSTRUCTION_BASE =
  '请根据上传图片反推出可用于图像生成的详细提示词，并按最终输出规则返回。请用中文写作，目标是让后续图像生成尽可能接近参考图，而不是生成同题材的新图。必须优先锁定以下可复现因素：1. 画幅比例、裁切边界、主体在画面中的大小、头顶/脚底/左右留白、相机高度、拍摄距离和镜头焦段感；2. 主体姿态、朝向、步态、手臂位置、腿部交叉关系、手持物位置、表情、视线、发型走向和头发遮挡；3. 服装版型、颜色、材质、纹理、褶皱、领口、腰线、裙摆形状、鞋包首饰等具体细节；4. 背景真实元素的位置关系，包括街道/斑马线/路沿/店招/广告牌/桌椅/遮阳伞/植物/墙柱/路人，说明哪些元素必须保留、在哪一侧、虚化程度如何；5. 光线方向、阴影强弱、肤色质感、清晰度、景深、色温、对比度、真实街拍感或商业精修感。请避免泛化成“美女街拍、咖啡店背景”这类宽泛描述，不要擅自替换背景、删除路人、改变裁切、改变衣服结构或把画面过度棚拍化。不要解释过程，不要输出 Markdown。';
const REVERSE_PROMPT_INSTRUCTION_EXTENSION =
  '在以上基础上继续整合以下反推规则：必须把“保持不变的视觉不变量”和“禁止漂移项”写进最终提示词，优先使用“严格保持参考图的同一构图、同一主体比例、同一相机距离、同一拍摄角度、同一透视关系、同一背景物体位置、同一光线方向和同一服装结构”这类硬约束。若参考图是近距离手机自拍、低机位、广角或手臂伸向镜头，必须明确写出前景手臂/袖口占画面比例、近大远小透视畸变、脸部在画面上半部的位置、头顶到画面边缘距离、胸肩腰在画面中的裁切边界，禁止把它改成端正半身写真、棚拍写真或更远的全身构图。若参考图是超长竖图或非标准 9:16 画幅，必须写出近似原图的纵横比或“保持原图超长竖向裁切”，并说明不允许为了适配常规尺寸而向下补全身体、扩大背景或改变主体占比。必须按相对位置描述关键物体：例如头发/发饰/耳饰/领口/腰带/袖口/刺绣/门框/天花板/灯源/高光/阴影分别位于画面哪一侧、上下百分比区间、是否被裁切、是否被前景遮挡。人物类图片必须锁定脸部朝向、下巴角度、眼睛视线、嘴唇开合、耳朵露出程度、碎发贴脸和遮挡位置、皮肤真实纹理与修图强度；服装类图片必须锁定交叠衣襟方向、透明薄纱层、刺绣图案的位置密度、腰带宽度和配饰数量，禁止凭空增加更华丽的流苏、耳坠、腰饰或改变衣服层级。光线类图片必须保留原图中的过曝点、背光轮廓光、发丝高光、镜头眩光、硬阴影或低对比灰墙质感，不要自动优化成均匀柔光、干净影棚或电影海报色调。最终提示词要同时包含正向复现描述和负向约束：不要改变裁切，不要改变视角，不要居中重构，不要拉远镜头，不要标准化五官姿态，不要增加不存在的配饰，不要把真实自拍感改成精修商业写真。';
const REVERSE_PROMPT_MATERIAL_CARD_EXTENSION =
  '同时把“JSON素材卡模板”的字段作为内部拆解框架使用，但最终只输出指定 JSON 对象，不输出字段外标题或分析过程。内部必须按以下维度检查后再写最终提示词：baseInfo 图像类型、竖横方向、近似比例、景别和真实感来源；mainSubject 主体类型、成年人物属性、脸部识别感、五官轮廓、脸型比例、神态气质、整体体态、发型状态、服装层次、妆容配饰、动作表情和画面位置；composition 构图方式、主体位置、前景/中景/背景、边缘残留和必须遵守的构图约束；cameraSetup 手机镜头类型、低/平/俯仰角度、拍摄距离、广角畸变、自拍或他拍逻辑、观者视角；lightShadow 光源位置、光线性质、高光、阴影、曝光和动态范围；colorTone 主色、辅色、饱和度、对比度和整体冷暖；textureMaterial 服装、皮肤、头发、环境、道具材质和细节真实感；sceneSpace 地点类型、可见物体、真实场景证据、纵深关系和生活现场感；spatialLogic 前中后景层级、遮挡顺序、人物与物体接触关系、肢体前后拓扑和容易生成错误的风险点；imageQuality 清晰度、噪点、手机压缩感、自动锐化、轻微低动态范围、后期程度和AI感风险；negativePrompt 避免的风格、构图漂移、身体错误、道具漂浮、塑料皮肤、背景糊成色块、人物贴图感和低俗凝视。只描述图片中真实可见的内容，不脑补不存在的物体、动作、关系和情绪，不写“高级、漂亮、氛围感强”这类没有生成指导价值的空话。人物图片必须自然加入参考图人物一致性要求：以上传图片中的成年人物为人物原型，保留脸部识别感、五官轮廓、脸型比例、神态气质和整体人物辨识度；但不要把胸部、臀部、腿部等身体局部作为提示词焦点。默认写成真实手机生活照、手机抓拍照或生活随拍照的可生成提示词，强调自然、不摆拍、不影棚、不广告、不精修，清晰但不过锐，皮肤保留真实纹理，边缘保留真实环境残留。';
const REVERSE_PROMPT_FINAL_OUTPUT_GUARD =
  '最终必须同时输出两套提示词，并且只输出一个 JSON 对象，不要 Markdown、不要解释、不要字段外文本。JSON 结构固定为 {"reference_prompt":"...","text_prompt":"..."}。reference_prompt 用于“带参考图生成”，必须以“我需要按参考图生成图片：”开头，允许使用“参考图”作为生成锚点，必须写清严格保持参考图的同一构图、同一主体比例、同一相机距离、同一拍摄角度、同一透视关系、同一背景物体位置、同一光线方向、同一服装结构和同一人物识别特征。text_prompt 用于“纯文生图”，不得出现“上传图片、上传图、输入图、源图、参考图、原图、这张图”等元描述，必须把源图关系改写成可独立生成的视觉属性描述，例如把“保留原图构图”改写为“保持同一超长竖向近距离自拍构图”，把“参考图人物”改写为“同一成年人物识别特征”，把“上传图片中的服装”改写为“深红交叠衣襟、透明薄纱袖、刺绣位置和腰带宽度”。';
const REVERSE_PROMPT_INSTRUCTION = `${REVERSE_PROMPT_INSTRUCTION_BASE}${REVERSE_PROMPT_INSTRUCTION_EXTENSION}${REVERSE_PROMPT_MATERIAL_CARD_EXTENSION}${REVERSE_PROMPT_FINAL_OUTPUT_GUARD}`;

const REVERSE_PROMPT_SOURCE_PHRASE_REPLACEMENTS = [
  [
    /以上传图片中的成年女性为人物原型[，,、\s]*/g,
    '以同一成年女性人物识别特征为基础，',
  ],
  [
    /以上传图片中的成年男性为人物原型[，,、\s]*/g,
    '以同一成年男性人物识别特征为基础，',
  ],
  [
    /以上传图片中的成年人物为人物原型[，,、\s]*/g,
    '以同一成年人物识别特征为基础，',
  ],
  [/以上传图片中的人物为人物原型[，,、\s]*/g, '以同一人物识别特征为基础，'],
  [
    /以输入图中的成年女性为人物原型[，,、\s]*/g,
    '以同一成年女性人物识别特征为基础，',
  ],
  [
    /以输入图中的成年男性为人物原型[，,、\s]*/g,
    '以同一成年男性人物识别特征为基础，',
  ],
  [
    /以输入图中的成年人物为人物原型[，,、\s]*/g,
    '以同一成年人物识别特征为基础，',
  ],
  [/以输入图中的人物为人物原型[，,、\s]*/g, '以同一人物识别特征为基础，'],
  [
    /以上传图中的成年女性为人物原型[，,、\s]*/g,
    '以同一成年女性人物识别特征为基础，',
  ],
  [
    /以上传图中的成年男性为人物原型[，,、\s]*/g,
    '以同一成年男性人物识别特征为基础，',
  ],
  [
    /以上传图中的成年人物为人物原型[，,、\s]*/g,
    '以同一成年人物识别特征为基础，',
  ],
  [/以上传图中的人物为人物原型[，,、\s]*/g, '以同一人物识别特征为基础，'],
  [
    /以参考图中的成年女性为人物原型[，,、\s]*/g,
    '以同一成年女性人物识别特征为基础，',
  ],
  [
    /以参考图中的成年男性为人物原型[，,、\s]*/g,
    '以同一成年男性人物识别特征为基础，',
  ],
  [
    /以参考图中的成年人物为人物原型[，,、\s]*/g,
    '以同一成年人物识别特征为基础，',
  ],
  [/以参考图中的人物为人物原型[，,、\s]*/g, '以同一人物识别特征为基础，'],
  [/保持原图超长竖向裁切/g, '保持同一超长竖向裁切'],
  [/保留原图超长竖向裁切/g, '保留同一超长竖向裁切'],
  [/严格保持参考图的/g, '严格保持同一'],
  [/严格保留参考图的/g, '严格保留同一'],
  [/保持参考图的/g, '保持同一'],
  [/保留参考图的/g, '保留同一'],
  [/保持原图的/g, '保持同一'],
  [/保留原图的/g, '保留同一'],
  [/保持这张图的/g, '保持同一'],
  [/保留这张图的/g, '保留同一'],
  [/保持上传图片的/g, '保持同一'],
  [/保留上传图片的/g, '保留同一'],
  [/保持上传图的/g, '保持同一'],
  [/保留上传图的/g, '保留同一'],
  [/保持输入图的/g, '保持同一'],
  [/保留输入图的/g, '保留同一'],
  [/保持源图的/g, '保持同一'],
  [/保留源图的/g, '保留同一'],
  [/与原图一致/g, '与上述视觉特征一致'],
  [/和原图一致/g, '与上述视觉特征一致'],
  [/与参考图一致/g, '与上述视觉特征一致'],
  [/和参考图一致/g, '与上述视觉特征一致'],
  [/与上传图片一致/g, '与上述视觉特征一致'],
  [/和上传图片一致/g, '与上述视觉特征一致'],
  [/与上传图一致/g, '与上述视觉特征一致'],
  [/和上传图一致/g, '与上述视觉特征一致'],
  [/与输入图一致/g, '与上述视觉特征一致'],
  [/和输入图一致/g, '与上述视觉特征一致'],
  [/与源图一致/g, '与上述视觉特征一致'],
  [/和源图一致/g, '与上述视觉特征一致'],
  [/接近原图/g, '接近上述视觉特征'],
  [/接近参考图/g, '接近上述视觉特征'],
  [/接近上传图片/g, '接近上述视觉特征'],
  [/接近上传图/g, '接近上述视觉特征'],
  [/接近输入图/g, '接近上述视觉特征'],
  [/接近源图/g, '接近上述视觉特征'],
  [/还原原图/g, '还原上述视觉特征'],
  [/复刻原图/g, '复刻上述视觉特征'],
  [/还原参考图/g, '还原上述视觉特征'],
  [/复刻参考图/g, '复刻上述视觉特征'],
  [/还原上传图片/g, '还原上述视觉特征'],
  [/复刻上传图片/g, '复刻上述视觉特征'],
  [/还原上传图/g, '还原上述视觉特征'],
  [/复刻上传图/g, '复刻上述视觉特征'],
  [/还原输入图/g, '还原上述视觉特征'],
  [/复刻输入图/g, '复刻上述视觉特征'],
  [/还原源图/g, '还原上述视觉特征'],
  [/复刻源图/g, '复刻上述视觉特征'],
  [/上传图片中的/g, '画面中的'],
  [/上传图中的/g, '画面中的'],
  [/输入图中的/g, '画面中的'],
  [/源图中的/g, '画面中的'],
  [/参考图中的/g, '画面中的'],
  [/原图中的/g, '画面中的'],
  [/这张图中的/g, '画面中的'],
  [/上传图片里/g, '画面里'],
  [/上传图里/g, '画面里'],
  [/输入图里/g, '画面里'],
  [/源图里/g, '画面里'],
  [/参考图里/g, '画面里'],
  [/原图里/g, '画面里'],
  [/这张图里/g, '画面里'],
  [/上传图片/g, '画面'],
  [/上传图/g, '画面'],
  [/输入图/g, '画面'],
  [/源图/g, '画面'],
  [/参考图/g, '画面'],
  [/原图/g, '画面'],
  [/这张图/g, '画面'],
];

const REVERSE_PROMPT_REFERENCE_PHRASE_REPLACEMENTS = [
  [/上传图片/g, '参考图'],
  [/上传图/g, '参考图'],
  [/输入图/g, '参考图'],
  [/源图/g, '参考图'],
  [/原图/g, '参考图'],
  [/这张图/g, '参考图'],
  [/参考图参考图/g, '参考图'],
];

const PARAMETER_LABELS = {
  auto: '自动',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最高',
  MINIMAL: '轻量思考',
  MEDIUM: '适度思考',
  HIGH: '深度思考',
  transparent: '透明',
  opaque: '不透明',
  png: 'PNG',
  jpeg: 'JPEG',
  webp: 'WebP',
  url: 'URL',
};

function parameterLabel(value) {
  return Object.hasOwn(PARAMETER_LABELS, value)
    ? t(PARAMETER_LABELS[value])
    : String(value);
}

function toSelectOptions(values) {
  return values.map((value) => ({ value, label: parameterLabel(value) }));
}

function aspectRatioPreview(value) {
  const normalized = String(value || '').trim();
  if (normalized === 'auto') {
    return <span className='mp-aspect-preview is-auto' aria-hidden='true' />;
  }
  const [rawWidth, rawHeight] = normalized.split(':');
  const ratio = Number(rawWidth) / Number(rawHeight);
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  const maxEdge = 22;
  const width = ratio >= 1 ? maxEdge : Math.max(5, Math.round(maxEdge * ratio));
  const height =
    ratio >= 1 ? Math.max(5, Math.round(maxEdge / ratio)) : maxEdge;
  return (
    <span
      className='mp-aspect-preview'
      aria-hidden='true'
      style={{ width: `${width}px`, height: `${height}px` }}
    />
  );
}

function toAspectRatioSelectOptions(values) {
  return values.map((value) => ({
    value,
    label: (
      <span className='mp-aspect-option'>
        <span>{value === 'auto' ? t('自动') : String(value)}</span>
        {aspectRatioPreview(value)}
      </span>
    ),
  }));
}

function toResolutionSelectOptions(values, banana3EightKEnabled) {
  const options = values.map((value) => ({
    value,
    label:
      value === 'auto'
        ? t('默认')
        : value === 'custom'
          ? t('自定义')
          : String(value),
  }));
  if (banana3EightKEnabled !== undefined) {
    const customIndex = values.indexOf('custom');
    options.splice(customIndex < 0 ? options.length : customIndex, 0, {
      value: '8K',
      label: banana3EightKEnabled ? t('8K 超高清') : t('8K · 待开放'),
      disabled: !banana3EightKEnabled,
    });
  }
  return options;
}

function sizeOptionLabel(value, model) {
  if (model.sizeParam === 'size' || model.sizeParam === 'aspect_ratio') {
    return SIZE_TO_ASPECT_RATIO[value] || String(value);
  }
  return String(value);
}

function toSizeSelectOptions(values, model) {
  return values.map((value) => ({
    value,
    label: sizeOptionLabel(value, model),
  }));
}

function userFacingGenerationError(error) {
  const message =
    typeof error === 'string'
      ? error || t('生成失败')
      : error?.message || t('生成失败');
  const lower = String(message).toLowerCase();
  const code =
    typeof error === 'string' ? '' : String(error?.code || '').toLowerCase();
  if (
    lower.includes('413') ||
    lower.includes('payload too large') ||
    lower.includes('content too large') ||
    lower.includes('request entity too large')
  ) {
    return t(
      '请求内容过大。请压缩或移除重复图片、视频和文件后重新提交；不要原样重试。',
    );
  }
  if (
    lower.includes('prompt_blocked') ||
    lower.includes('content_policy_violation') ||
    lower.includes('content moderation') ||
    lower.includes('output audio may contain sensitive information') ||
    lower.includes('rejected by the safety system') ||
    lower.includes('safety_violations=')
  ) {
    return t('提示词或参考图被安全策略拒绝，请调整内容后重试。');
  }
  if (lower.includes('current status: failure')) {
    return t(
      '视频任务已失败，没有返回可下载视频；请调整提示词或参考图后重试。',
    );
  }
  if (
    code === 'econnaborted' ||
    lower.includes('timeout') ||
    lower.includes('network error')
  ) {
    return t(
      '本次生成等待时间过长，请稍后刷新媒体工坊查看结果；如果没有结果，再降低分辨率或重试。',
    );
  }
  if (
    lower.includes('no access to model') ||
    lower.includes('has no access to model') ||
    lower.includes('token has no access')
  ) {
    return t('当前账号暂未开通该模型，请联系管理员或切换模型。');
  }
  if (
    lower.includes('upstream') ||
    lower.includes('provider') ||
    lower.includes('supplier') ||
    lower.includes('channel') ||
    String(message).includes('上游') ||
    String(message).includes('供应商') ||
    String(message).includes('渠道')
  ) {
    return t('模型服务暂时不可用，请稍后重试。');
  }
  return message;
}

function userFacingReversePromptError(error) {
  const message = generationErrorMessage(error);
  const lower = String(message || '').toLowerCase();
  if (
    lower.includes('no access to model') ||
    lower.includes('has no access to model') ||
    lower.includes('token has no access') ||
    lower.includes('access denied') ||
    lower.includes('forbidden')
  ) {
    return t('当前用户分组暂未开放图像反推模型。');
  }
  if (
    lower.includes('context length') ||
    lower.includes('too large') ||
    lower.includes('payload') ||
    lower.includes('413')
  ) {
    return t(
      '参考图超过当前识别模型限制，系统已尝试自动压缩；请降低图片尺寸后重试。',
    );
  }
  if (
    lower.includes('content policy') ||
    lower.includes('safety') ||
    lower.includes('blocked') ||
    lower.includes('moderation')
  ) {
    return t('参考图可能触发安全审核，请更换图片后再试。');
  }
  if (lower.includes('timeout') || lower.includes('network')) {
    return t('图像反推连接超时，请稍后重试。');
  }
  return message || t('图像反推失败，请稍后重试。');
}

function isPersistentMediaURL(url) {
  if (typeof url !== 'string') return false;
  return url.startsWith('/') || /^https?:\/\//i.test(url);
}

function unexpiredMediaResults(items, now = Date.now()) {
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item) =>
      Number.isFinite(item?.createdAt) &&
      now - item.createdAt < MEDIA_RESULT_TTL_MS,
  );
}

function recentMediaResults(items, now = Date.now()) {
  if (!Array.isArray(items)) return [];
  return unexpiredMediaResults(items, now).filter(
    (item) =>
      typeof item.id === 'string' &&
      item.id &&
      item.model !== SEEDREAM_MODEL &&
      ['image', 'video'].includes(item.kind) &&
      isPersistentMediaURL(item.cachedUrl || item.url),
  );
}

function restoreStoredResults(userId) {
  try {
    const saved = JSON.parse(
      window.localStorage.getItem(mediaResultKey(userId)),
    );
    const cutoff = Date.now() - MEDIA_RESULT_TTL_MS;
    return {
      items: recentMediaResults(saved?.items),
      legacyMigrated: saved?.legacyMigrated === true,
      removed: Object.fromEntries(
        Object.entries(saved?.removed || {}).filter(
          ([, time]) => time > cutoff,
        ),
      ),
    };
  } catch {
    return { items: [], legacyMigrated: false, removed: {} };
  }
}

function legacyMediaTaskId(item) {
  // Direct video responses sometimes carried the public ID only in the card ID or proxy URL.
  const video = item.kind === 'video';
  const prefix = video
    ? 'video-'
    : item.workflow === 'upscale'
      ? 'upscale-'
      : 'image-';
  if (!item.id.startsWith(prefix)) return '';
  const cardId = item.id.slice(prefix.length);
  const proxyId =
    video && item.url?.match?.(/\/v1\/videos\/([^/?#]+)\/content\b/)?.[1];
  const taskId = item.taskId || proxyId || cardId;
  if (
    typeof taskId !== 'string' ||
    (proxyId && proxyId !== taskId) ||
    (cardId !== taskId && !(video && cardId.startsWith('direct-')))
  )
    return '';
  return taskId.startsWith('direct-') ? '' : taskId;
}

async function restoreLegacyResults(userId, signal) {
  // v1 was shared by all accounts on this browser. Never adopt it on first login.
  const raw = window.localStorage.getItem(LEGACY_MEDIA_RESULT_KEY);
  if (!raw) return [];
  const candidates = new Map();
  for (const item of recentMediaResults(JSON.parse(raw))) {
    const taskId = legacyMediaTaskId(item);
    if (taskId) candidates.set(taskId, item);
  }
  const confirmed = [];
  const now = Date.now();
  const pageSize = 100;
  let pagesLeft = Infinity;
  let pageNumber = 1;
  while (candidates.size && pagesLeft > 0 && !signal.aborted) {
    // On busy accounts look up individual IDs instead of paging through thousands of jobs.
    const lookupId =
      candidates.size === 1 || (pageNumber > 1 && pagesLeft >= candidates.size)
        ? candidates.keys().next().value
        : '';
    const params = lookupId
      ? { p: 1, task_id: lookupId }
      : {
          p: pageNumber,
          // Include jobs submitted before the 72-hour result window.
          start_timestamp: Math.floor((now - 2 * MEDIA_RESULT_TTL_MS) / 1000),
          end_timestamp: Math.floor(now / 1000),
        };
    const response = await API.get('/api/task/self', {
      params: { ...params, status: 'SUCCESS', page_size: pageSize },
      signal,
      disableDuplicate: true,
      skipErrorHandler: true,
    });
    const page = response.data?.data;
    if (
      !response.data?.success ||
      !Array.isArray(page?.items) ||
      page.page !== params.p ||
      !Number.isSafeInteger(page.total) ||
      page.page_size !== pageSize ||
      page.items.length !==
        Math.min(pageSize, page.total - (page.page - 1) * pageSize)
    ) {
      throw new Error('Incomplete media history');
    }
    for (const task of page.items) {
      const item = candidates.get(task.task_id);
      if (!item || task.user_id !== userId || task.status !== 'SUCCESS')
        continue;
      const image = ['playground_image', 'playground_upscale'].includes(
        task.platform,
      );
      if (image !== (item.kind === 'image')) continue;
      confirmed.push(item);
      candidates.delete(task.task_id);
    }
    if (lookupId) {
      candidates.delete(lookupId);
    } else {
      pagesLeft = Math.ceil(page.total / pageSize) - pageNumber;
      pageNumber += 1;
    }
  }
  return confirmed;
}

function mergeRestoredResults(current, previous, removed) {
  const recentCurrent = unexpiredMediaResults(current);
  const recentPrevious = unexpiredMediaResults(previous);
  const ids = new Set(recentCurrent.map((item) => item.id));
  return [
    ...recentCurrent,
    ...recentPrevious.filter(
      (item) => !ids.has(item.id) && !removed[item.id],
    ),
  ];
}

function persistResults(userId, results, legacyMigrated, removed) {
  try {
    const storable = recentMediaResults(results)
      .slice(0, 60)
      .map((item) => {
        const durableUrl = item.cachedUrl || item.url;
        return {
          ...item,
          url: isPersistentMediaURL(item.url) ? item.url : durableUrl,
          displayUrl: isPersistentMediaURL(item.displayUrl)
            ? item.displayUrl
            : durableUrl,
        };
      });
    window.localStorage.setItem(
      mediaResultKey(userId),
      JSON.stringify({ items: storable, legacyMigrated, removed }),
    );
  } catch (error) {
    // Local persistence is a convenience; generation should not fail if it is unavailable.
  }
}

function dataURLToBlobURL(dataURL) {
  try {
    const [meta, base64] = dataURL.split(',');
    const mime = meta.match(/data:(.*?);base64/)?.[1] || 'image/png';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  } catch (error) {
    return dataURL;
  }
}

function validateReversePromptImage(file) {
  if (!file) return t('请先上传一张参考图。');
  const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowedTypes.includes(file.type)) {
    return t('仅支持 PNG / JPG / WebP 图片。');
  }
  return '';
}

function normalizeMediaUploadPolicy(raw, model = '', workflow = '') {
  const data = raw?.data || raw || {};
  const positiveNumber = (value, fallback) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  return {
    ...DEFAULT_MEDIA_UPLOAD_POLICY,
    ...data,
    model: data.model || model,
    workflow: data.workflow || workflow,
    max_image_bytes: positiveNumber(
      data.max_image_bytes,
      DEFAULT_MEDIA_UPLOAD_POLICY.max_image_bytes,
    ),
    max_file_bytes: positiveNumber(
      data.max_file_bytes,
      DEFAULT_MEDIA_UPLOAD_POLICY.max_file_bytes,
    ),
    max_total_bytes: positiveNumber(
      data.max_total_bytes,
      DEFAULT_MEDIA_UPLOAD_POLICY.max_total_bytes,
    ),
    global_total_bytes: positiveNumber(
      data.global_total_bytes,
      DEFAULT_MEDIA_UPLOAD_POLICY.global_total_bytes,
    ),
    max_images: positiveNumber(
      data.max_images,
      DEFAULT_MEDIA_UPLOAD_POLICY.max_images,
    ),
  };
}

async function loadMediaUploadPolicy(model, workflow) {
  try {
    const res = await API.get('/pg/media/policy', {
      params: { model, workflow },
      skipErrorHandler: true,
      disableDuplicate: true,
    });
    if (res.data?.success && res.data?.data) {
      return normalizeMediaUploadPolicy(res.data.data, model, workflow);
    }
  } catch {
    // The backend enforces the same conservative fallback if policy discovery fails.
  }
  return normalizeMediaUploadPolicy({}, model, workflow);
}

function mediaBytesLabel(bytes) {
  const mb = Number(bytes || 0) / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)}MB`;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(t('图片压缩失败')))),
      type,
      quality,
    );
  });
}

async function compressImageForPolicy(file, targetBytes, options = {}) {
  if (!file || file.size <= targetBytes) {
    return { file, compressed: false, originalBytes: Number(file?.size || 0) };
  }
  if (!String(file.type || '').startsWith('image/')) {
    throw new Error(
      t('{{name}} 不是可压缩图片。', { name: file.name || t('素材') }),
    );
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(
      t('{{name}} 无法在浏览器中解码，请转换为标准 PNG / JPG / WebP 后重试。', {
        name: file.name || t('图片'),
      }),
    );
  }
  try {
    let width = bitmap.width;
    let height = bitmap.height;
    const maxCanvasEdge = 8192;
    const edgeScale = Math.min(1, maxCanvasEdge / Math.max(width, height));
    width = Math.max(1, Math.round(width * edgeScale));
    height = Math.max(1, Math.round(height * edgeScale));
    const preservePng = Boolean(options.preservePng);
    let outputType = preservePng
      ? 'image/png'
      : ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
        ? file.type
        : 'image/webp';
    const baseName =
      String(file.name || 'image').replace(/\.[^.]+$/, '') || 'image';
    let quality = preservePng || outputType === 'image/png' ? undefined : 0.98;
    let lastBlob = null;

    for (let attempt = 0; attempt < 16; attempt += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { alpha: true });
      if (!context) throw new Error(t('浏览器无法创建图片压缩画布。'));
      context.drawImage(bitmap, 0, 0, width, height);
      lastBlob = await canvasToBlob(canvas, outputType, quality);
      canvas.width = 1;
      canvas.height = 1;
      if (lastBlob.size <= targetBytes) {
        const extension =
          outputType === 'image/jpeg' ? 'jpg' : outputType.split('/')[1];
        return {
          file: new File([lastBlob], `${baseName}.${extension}`, {
            type: outputType,
            lastModified: Date.now(),
          }),
          compressed: true,
          originalBytes: file.size,
        };
      }

      if (preservePng) {
        const ratio = Math.sqrt(targetBytes / Math.max(lastBlob.size, 1));
        const scale = Math.max(0.55, Math.min(0.86, ratio * 0.94));
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
        continue;
      }
      if (outputType === 'image/png') {
        outputType = 'image/webp';
        quality = 0.98;
        continue;
      }
      if (quality > 0.78) {
        quality = Math.max(0.78, Number((quality - 0.04).toFixed(2)));
        continue;
      }
      const ratio = Math.sqrt(targetBytes / Math.max(lastBlob.size, 1));
      const scale = Math.max(0.55, Math.min(0.86, ratio * 0.94));
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
      quality = 0.94;
    }
    throw new Error(
      t('{{name}} 自动压缩后仍超过 {{before}}，请降低图片尺寸后重试。', {
        name: file.name || t('图片'),
        before: mediaBytesLabel(targetBytes),
      }),
    );
  } finally {
    bitmap.close?.();
  }
}

async function prepareImagesForUpload(files, policy, maskIndex = -1) {
  const sourceFiles = Array.from(files || []).filter(Boolean);
  if (sourceFiles.length === 0) return { files: [], compressed: [] };
  const targets = planImageUploadTargets(
    sourceFiles.map((file) => file.size),
    policy,
    maskIndex,
  );
  const effectiveTotal = Math.min(
    Number(policy.max_total_bytes),
    Number(policy.global_total_bytes),
  );
  const prepared = [];
  const compressed = [];
  for (let index = 0; index < sourceFiles.length; index += 1) {
    const result = await compressImageForPolicy(
      sourceFiles[index],
      targets[index],
      {
        preservePng: index === maskIndex,
      },
    );
    prepared.push(result.file);
    if (result.compressed) compressed.push(result);
  }
  const totalBytes = prepared.reduce(
    (sum, file) => sum + Number(file.size || 0),
    0,
  );
  if (totalBytes > effectiveTotal) {
    throw new Error(
      t('自动压缩后图片总量仍超过当前模型 {{name}} 限制，请减少参考图。', {
        name: mediaBytesLabel(effectiveTotal),
      }),
    );
  }
  return { files: prepared, compressed };
}

async function uploadMediaFile(sessionAPI, file, options = {}) {
  const form = new FormData();
  form.set('file', file);
  form.set('role', options.role || 'reference');
  form.set('metadata', JSON.stringify(options.metadata || {}));
  const res = await sessionAPI.post('/pg/media/upload', form, {
    params: {
      kind: options.kind || fileMediaType(file),
      model: options.model || '',
      workflow: options.workflow || '',
    },
    skipErrorHandler: true,
    timeout: IMAGE_REQUEST_TIMEOUT_MS,
  });
  if (!res.data?.success || !res.data?.data?.url) {
    throw new Error(res.data?.message || t('参考素材上传失败。'));
  }
  return res.data.data;
}

function extractReversePromptText(payload) {
  const choices = Array.isArray(payload?.choices) ? payload.choices : [];
  const firstChoice = choices[0] || {};
  const content = firstChoice?.message?.content ?? firstChoice?.delta?.content;
  let text = '';
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    text = content
      .map((item) => {
        if (typeof item === 'string') return item;
        return item?.text || item?.content || '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return String(text || '')
    .replace(/^```(?:text|markdown|json)?/i, '')
    .replace(/```$/i, '')
    .trim();
}

function sanitizeReversePromptOutput(value) {
  let text = String(value || '').trim();
  for (const [
    pattern,
    replacement,
  ] of REVERSE_PROMPT_SOURCE_PHRASE_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }
  return text
    .replace(/保持画面超长竖向裁切/g, '保持同一超长竖向裁切')
    .replace(/保留画面超长竖向裁切/g, '保留同一超长竖向裁切')
    .replace(/保持画面的/g, '保持同一')
    .replace(/保留画面的/g, '保留同一')
    .replace(/严格保持画面的/g, '严格保持同一')
    .replace(/严格保留画面的/g, '严格保留同一')
    .replace(/同一同一/g, '同一')
    .replace(/画面人物/g, '人物')
    .replace(/画面画面/g, '画面')
    .replace(/，{2,}/g, '，')
    .replace(/、{2,}/g, '、')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeReferenceReversePrompt(value) {
  let text = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [
    pattern,
    replacement,
  ] of REVERSE_PROMPT_REFERENCE_PHRASE_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }
  if (!text) return '';
  return text.startsWith(REVERSE_PROMPT_REFERENCE_PREFIX)
    ? text
    : `${REVERSE_PROMPT_REFERENCE_PREFIX}${text}`;
}

function parseReversePromptResult(payload) {
  const rawText = extractReversePromptText(payload);
  if (!rawText) return { referencePrompt: '', textPrompt: '' };

  const candidates = [rawText];
  const objectMatch = rawText.match(/\{[\s\S]*\}/);
  if (objectMatch && objectMatch[0] !== rawText)
    candidates.push(objectMatch[0]);

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      const referencePrompt =
        parsed?.reference_prompt ||
        parsed?.referencePrompt ||
        parsed?.reference ||
        '';
      const textPrompt =
        parsed?.text_prompt ||
        parsed?.textPrompt ||
        parsed?.prompt ||
        parsed?.text ||
        '';
      if (referencePrompt || textPrompt) {
        return {
          referencePrompt: normalizeReferenceReversePrompt(
            referencePrompt || textPrompt,
          ),
          textPrompt: sanitizeReversePromptOutput(
            textPrompt || referencePrompt,
          ),
        };
      }
    } catch (error) {
      // Some providers wrap JSON in prose despite the instruction; fall back below.
    }
  }

  return {
    referencePrompt: normalizeReferenceReversePrompt(rawText),
    textPrompt: sanitizeReversePromptOutput(rawText),
  };
}

function askReversePromptReferenceMode() {
  return new Promise((resolve) => {
    Modal.confirm({
      title: t('是否把这张图作为生成参考图？'),
      content: t(
        '选择“是”会把反推图自动加入下方参考图，并生成“按参考图生成图片”的提示词；选择“否”则只生成纯文生图提示词。',
      ),
      okText: t('是，作为参考图'),
      cancelText: t('否，仅文生图'),
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}

function promptWithReferenceImages(value, count) {
  const prompt = String(value || '');
  if (count <= 0) return prompt;
  const markers = Array.from(
    { length: count },
    (_, index) => `@image${index + 1}`,
  );
  const missing = markers.filter((marker) => !prompt.includes(marker));
  if (missing.length === 0) return prompt;
  return `${missing.join(' ')} ${prompt}`.trim();
}

function promptWithReferenceAliases(value, aliases) {
  const prompt = String(value || '');
  const markers = aliases
    .map((alias) => String(alias || '').trim())
    .filter(Boolean)
    .map((alias) => `@${alias}`);
  const missing = markers.filter((marker) => !prompt.includes(marker));
  if (missing.length === 0) return prompt;
  return `${missing.join(' ')} ${prompt}`.trim();
}

function promptCharacterCount(value) {
  return Array.from(String(value || '').trim()).length;
}

function promptLengthError(limit) {
  return t('当前模型最多支持 {{limit}} 个字符，请精简提示词后再生成。', {
    limit: limit.toLocaleString(),
  });
}

function normalizeURL(url) {
  if (!url) return '';
  if (url.startsWith('/')) return url;
  return url;
}

function toAbsoluteMediaURL(url) {
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/') && typeof window !== 'undefined') {
    return `${window.location.origin}${url}`;
  }
  return url;
}

function toDownloadMediaURL(url) {
  const absoluteUrl = toAbsoluteMediaURL(normalizeURL(url));
  if (
    !absoluteUrl ||
    typeof window === 'undefined' ||
    !window.location?.origin
  ) {
    return absoluteUrl;
  }
  try {
    const parsed = new URL(absoluteUrl, window.location.origin);
    if (
      parsed.origin === window.location.origin &&
      /^\/pg\/media\/files\//i.test(parsed.pathname)
    ) {
      parsed.searchParams.set('download', '1');
      return parsed.href;
    }
    return parsed.href;
  } catch {
    return absoluteUrl;
  }
}

function fileMediaType(file) {
  const mime = String(file?.type || '').toLowerCase();
  const name = String(file?.name || '').toLowerCase();
  if (VIDEO_IMAGE_TYPES.includes(mime) || /\.(png|jpe?g|webp)$/.test(name)) {
    return 'image';
  }
  if (VIDEO_VIDEO_TYPES.includes(mime) || /\.(mp4|webm|mov|m4v)$/.test(name)) {
    return 'video';
  }
  if (VIDEO_AUDIO_TYPES.includes(mime) || /\.(mp3|m4a|aac|wav)$/.test(name)) {
    return 'audio';
  }
  return 'unknown';
}

function referenceFileOf(item) {
  return item?.file || item;
}

function referenceUploadBudgetError(
  items,
  policy = DEFAULT_MEDIA_UPLOAD_POLICY,
) {
  const files = Array.from(items || [])
    .map(referenceFileOf)
    .filter(Boolean);
  for (const file of files) {
    const mediaType = fileMediaType(file);
    if (mediaType === 'image') continue;
    const maxBytes = Number(policy.max_file_bytes || REFERENCE_MEDIA_MAX_BYTES);
    if (Number(file?.size || 0) > maxBytes) {
      const limitMb = Math.floor(maxBytes / (1024 * 1024));
      return t('{{name}} 超过 {{limitMb}}MB，请压缩后再上传。', {
        name: file?.name || t('参考素材'),
        limitMb,
      });
    }
  }
  const nonImageBytes = files
    .filter((file) => fileMediaType(file) !== 'image')
    .reduce((sum, file) => sum + Number(file?.size || 0), 0);
  const maxTotalBytes = Math.min(
    Number(policy.max_total_bytes || REFERENCE_MEDIA_TOTAL_MAX_BYTES),
    Number(policy.global_total_bytes || REFERENCE_MEDIA_TOTAL_MAX_BYTES),
  );
  if (nonImageBytes > maxTotalBytes) {
    return t('非图片参考素材总量不能超过 {{name}}；图片会在提交前自动压缩。', {
      name: mediaBytesLabel(maxTotalBytes),
    });
  }
  return '';
}

function referenceMediaTypeOf(item) {
  return item?.mediaType || fileMediaType(referenceFileOf(item));
}

function referenceAliasPrefix(mediaType) {
  return (
    {
      image: '图片',
      video: '视频',
      audio: '音频',
    }[mediaType] || '素材'
  );
}

function createReferenceItem(file, counters = {}) {
  const mediaType = fileMediaType(file);
  const nextIndex = (counters[mediaType] || 0) + 1;
  counters[mediaType] = nextIndex;
  return {
    id: `${mediaType}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    file,
    mediaType,
    alias: `${referenceAliasPrefix(mediaType)}${nextIndex}`,
  };
}

function nextReferenceCounters(items) {
  return items.reduce(
    (counts, item) => {
      const mediaType = referenceMediaTypeOf(item);
      const alias = String(item?.alias || '');
      const match = alias.match(/(\d+)$/);
      const aliasIndex = match ? Number(match[1]) : 0;
      counts[mediaType] = Math.max(counts[mediaType] || 0, aliasIndex);
      return counts;
    },
    { image: 0, video: 0, audio: 0 },
  );
}

function referenceMentionMarker(alias) {
  return `@${String(alias || '').trim()}`;
}

function referenceMentionPattern(alias) {
  const marker = referenceMentionMarker(alias).replace(
    /[.*+?^${}()|[\]\\]/g,
    '\\$&',
  );
  return new RegExp(`(^|\\s)${marker}(?=\\s|$)`, 'u');
}

function sortedReferenceMentions(promptValue, references) {
  const text = String(promptValue || '');
  return references
    .map((item, index) => ({
      item,
      index,
      marker: referenceMentionMarker(item.alias),
      position: text.search(referenceMentionPattern(item.alias)),
    }))
    .filter((entry) => entry.position >= 0)
    .sort(
      (left, right) =>
        left.position - right.position || left.index - right.index,
    )
    .map((entry) => entry.item);
}

function orderedReferencesForPrompt(promptValue, references) {
  const mentioned = sortedReferenceMentions(promptValue, references);
  const mentionedIds = new Set(mentioned.map((item) => item.id));
  return [
    ...mentioned,
    ...references.filter((item) => !mentionedIds.has(item.id)),
  ];
}

function mentionQueryAtCursor(value, cursor) {
  const beforeCursor = String(value || '').slice(0, cursor);
  const match = beforeCursor.match(/(^|\s)@([^\s@]*)$/u);
  if (!match) return null;
  const token = match[0];
  return {
    query: match[2] || '',
    start: cursor - token.length + (match[1] ? match[1].length : 0),
    end: cursor,
  };
}

function isOfficialSeedanceReferenceModel(modelValue) {
  return (
    Boolean(
      VIDEO_MODELS.find((item) => item.value === modelValue)
        ?.officialSeedanceReferences,
    ) || modelValue === 'seedance-2.0-ld-17'
  );
}

function isExtendedSeedanceVideoModel(modelValue) {
  return Boolean(
    VIDEO_MODELS.find((item) => item.value === modelValue)?.extendedSeedance,
  );
}

function reservedLastFrameImageSlots(modelValue, workflow) {
  return (isOfficialSeedanceReferenceModel(modelValue) ||
    isExtendedSeedanceVideoModel(modelValue)) &&
    workflow === 'first-last'
    ? 1
    : 0;
}

function videoReferencePolicy(model, options = {}) {
  const baseLimits = options.firstFrameOnly
    ? { image: 1, video: 0, audio: 0 }
    : model?.referenceLimits || {
        image: VIDEO_REFERENCE_LIMIT,
        video: 0,
        audio: 0,
      };
  const reservedImageSlots = Math.max(
    0,
    Number(options.reservedImageSlots) || 0,
  );
  const limits = {
    ...baseLimits,
    image: Math.max(0, (Number(baseLimits.image) || 0) - reservedImageSlots),
  };
  const allowedTypes = Object.entries(limits)
    .filter(([, limit]) => Number(limit) > 0)
    .map(([type]) => type);
  const typeLimitTotal = allowedTypes.reduce(
    (sum, type) => sum + Math.max(0, Number(limits[type]) || 0),
    0,
  );
  const configuredMaxFiles = Math.max(0, Number(model?.referenceMaxFiles) || 0);
  const maxFiles = configuredMaxFiles
    ? Math.min(typeLimitTotal, configuredMaxFiles)
    : typeLimitTotal;
  const typeLabel = {
    image: t('图片'),
    video: t('视频'),
    audio: t('音频'),
  };
  const limitLabel = allowedTypes
    .map((type) => `${limits[type]} ${typeLabel[type]}`)
    .join(' / ');
  const reservedHint =
    reservedImageSlots > 0
      ? t('；尾帧会占用 {{reservedImageSlots}} 张图片额度', {
          reservedImageSlots,
        })
      : '';
  const accept = [
    ...(limits.image ? VIDEO_IMAGE_TYPES : []),
    ...(limits.video ? VIDEO_VIDEO_TYPES : []),
    ...(limits.audio ? VIDEO_AUDIO_TYPES : []),
  ].join(',');
  return {
    limits,
    allowedTypes,
    maxFiles: maxFiles || VIDEO_REFERENCE_LIMIT,
    limitLabel:
      limitLabel ||
      t('{{VIDEO_REFERENCE_LIMIT}} 图片', { VIDEO_REFERENCE_LIMIT }),
    accept: accept || VIDEO_REFERENCE_ACCEPT,
    hint: model?.seedance26
      ? options.firstFrameOnly
        ? t('上传一张首帧图，尾帧可选。')
        : t('最多 {{limitLabel}}。视频和音频分别合计不超过 30 秒。', {
            limitLabel,
          })
      : allowedTypes.includes('audio')
      ? t(
          '已选素材，支持 {{limitLabel}}{{reservedHint}}；音频必须搭配图片或视频。',
          { limitLabel, reservedHint },
        )
      : t('已选素材，支持 {{limitLabel}}{{reservedHint}}。', {
          limitLabel,
          reservedHint,
        }),
  };
}

function videoReferenceCounts(files) {
  return files.reduce(
    (counts, file) => {
      const type = referenceMediaTypeOf(file);
      if (counts[type] !== undefined) counts[type] += 1;
      return counts;
    },
    { image: 0, video: 0, audio: 0 },
  );
}

function filterReferenceItemsByPolicy(items, policy) {
  const counts = { image: 0, video: 0, audio: 0 };
  let total = 0;
  return items.filter((item) => {
    const type = referenceMediaTypeOf(item);
    if (!policy.allowedTypes.includes(type)) return false;
    if (counts[type] >= (policy.limits[type] || 0)) return false;
    if (total >= policy.maxFiles) return false;
    counts[type] += 1;
    total += 1;
    return true;
  });
}

function isBrowserPreviewableURL(url) {
  if (!url) return false;
  return (
    url.startsWith('data:') ||
    url.startsWith('blob:') ||
    url.startsWith('/') ||
    /^https?:\/\//i.test(url)
  );
}

function pickPreviewURL(result) {
  const urls = getPreviewURLs(result);
  return urls[0] || '';
}

function getPreviewURLs(result) {
  const urls = [result.cachedUrl, result.displayUrl, result.url]
    .map(normalizeURL)
    .filter(Boolean)
    .filter(isBrowserPreviewableURL);
  return Array.from(new Set(urls));
}

function resultFileFormat(result) {
  for (const value of [
    result.downloadUrl,
    result.cachedUrl,
    result.url,
    result.displayUrl,
  ]) {
    if (typeof value !== 'string' || !value) continue;
    const mime =
      /^data:(?:image|video)\/(jpeg|png|webp|gif|avif|mp4|webm)(?=[;,])/i.exec(
        value,
      );
    const extension =
      mime ||
      /\.(jpe?g|png|webp|gif|avif|mp4|webm|mov)$/i.exec(
        value.split(/[?#]/, 1)[0],
      );
    if (extension) {
      const format = extension[1].toUpperCase();
      return format === 'JPG' ? 'JPEG' : format;
    }
  }
  return result.kind === 'image' ? t('图像') : t('视频');
}

function resultDownloadName(result) {
  const format = resultFileFormat(result).toLowerCase();
  const ext = /^(jpeg|png|webp|gif|avif|mp4|webm|mov)$/.test(format)
    ? `.${format}`
    : '';
  return `xingren-${result.kind}${ext}`;
}

async function resultMediaFile(result, purpose = 'reference') {
  const sourceUrl =
    getPreviewURLs(result)[0] || normalizeURL(result?.url || '');
  if (!sourceUrl) throw new Error(t('这个结果没有可复用的媒体链接。'));
  const absoluteUrl = toAbsoluteMediaURL(sourceUrl);
  const response = await fetch(absoluteUrl, { credentials: 'include' });
  if (!response.ok) {
    throw new Error(t('结果文件暂时无法读取，请下载后手动上传。'));
  }
  const blob = await response.blob();
  if (!blob.size) throw new Error(t('结果文件为空，请下载后手动上传。'));
  const fallbackType = result?.kind === 'video' ? 'video/mp4' : 'image/png';
  const mime = blob.type || fallbackType;
  const ext = mime.includes('webp')
    ? 'webp'
    : mime.includes('jpeg') || mime.includes('jpg')
      ? 'jpg'
      : mime.includes('mp4')
        ? 'mp4'
        : mime.includes('webm')
          ? 'webm'
          : result?.kind === 'video'
            ? 'mp4'
            : 'png';
  const prefix = result?.kind === 'video' ? 'video-result' : purpose;
  return new File([blob], `${prefix}-${Date.now()}.${ext}`, { type: mime });
}

function firstPromptText(...values) {
  for (const value of values) {
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

function extractImageResults(
  response,
  fallbackPrompt = '',
  fallbackModel = '',
  fallbackModelLabel = '',
) {
  const data = response?.data || [];
  return data
    .map((item, index) => {
      const url =
        item.url ||
        (item.b64_json ? `data:image/png;base64,${item.b64_json}` : '');
      if (!url) return null;
      const originalPrompt = firstPromptText(item.prompt, fallbackPrompt);
      const revisedPrompt = firstPromptText(item.revised_prompt);
      const modelValue = String(item.model || fallbackModel || '').trim();
      return {
        id: `image-${Date.now()}-${index}`,
        kind: 'image',
        url,
        displayUrl: url.startsWith('data:') ? dataURLToBlobURL(url) : url,
        model: modelValue,
        modelLabel: firstPromptText(
          item.modelLabel,
          item.model_label,
          imageModelConfig(modelValue)?.label,
          fallbackModelLabel,
          modelValue,
        ),
        prompt: originalPrompt,
        revisedPrompt,
        displayPrompt: firstPromptText(revisedPrompt, originalPrompt),
        status: 'ready',
        createdAt: Date.now(),
      };
    })
    .filter(Boolean);
}

function getImageTaskId(response) {
  return response?.data?.task_id || response?.task_id || '';
}

function getImageTaskStatus(response) {
  const status = String(
    response?.data?.status || response?.status || '',
  ).toLowerCase();
  if (['success', 'completed', 'succeeded'].includes(status))
    return 'completed';
  if (['failure', 'failed', 'error'].includes(status)) return 'failed';
  if (['in_progress', 'processing', 'running'].includes(status))
    return 'processing';
  return status || 'queued';
}

function getImageTaskProgress(response) {
  const raw = response?.data?.progress || response?.progress || '';
  const match = String(raw).match(/\d+/);
  return match ? Number(match[0]) : 0;
}

function imageTaskToResult(
  task,
  fallbackPrompt = '',
  fallbackModel = '',
  fallbackModelLabel = '',
) {
  if (!task) return null;
  const item = task.item || task.data?.item || {};
  const url =
    item.cachedUrl ||
    item.displayUrl ||
    item.url ||
    task.result_url ||
    task.data?.cached_url ||
    '';
  if (!url) return null;
  const originalPrompt = firstPromptText(
    item.prompt,
    task.prompt,
    task.data?.prompt,
    fallbackPrompt,
  );
  const revisedPrompt = firstPromptText(
    item.revisedPrompt,
    item.revised_prompt,
  );
  const modelValue = String(
    item.model ||
      task.model ||
      task.data?.model ||
      task.request?.model ||
      task.data?.request?.model ||
      fallbackModel ||
      '',
  ).trim();
  const metadata = item.metadata || item.Metadata || {};
  const actualSize = firstPromptText(metadata.actual_size);
  const requestedSize = firstPromptText(
    metadata.effective_size,
    metadata.requested_size,
  );
  return {
    id: `image-${task.task_id}`,
    kind: 'image',
    url,
    displayUrl: item.displayUrl || item.cachedUrl || url,
    cachedUrl: item.cachedUrl || url,
    model: modelValue,
    modelLabel: firstPromptText(
      item.modelLabel,
      item.model_label,
      task.modelLabel,
      task.model_label,
      task.data?.modelLabel,
      task.data?.model_label,
      imageModelConfig(modelValue)?.label,
      fallbackModelLabel,
      modelValue,
    ),
    prompt: originalPrompt,
    revisedPrompt,
    displayPrompt: firstPromptText(revisedPrompt, originalPrompt),
    taskId: task.task_id,
    layers: seedreamLayers(task),
    workflow: task.data?.workflow,
    actualSize,
    requestedSize,
    sizeMismatch: Boolean(
      actualSize && requestedSize && actualSize !== requestedSize,
    ),
    status: 'ready',
    cacheStatus: 'ready',
    createdAt: task.finish_time ? Number(task.finish_time) * 1000 : Date.now(),
  };
}

function getVideoTaskId(response) {
  return (
    response?.id ||
    response?.task_id ||
    response?.taskId ||
    response?.data?.id ||
    response?.data?.task_id ||
    response?.data?.taskId ||
    ''
  );
}

function normalizeStatus(status) {
  const value = String(status || '').toLowerCase();
  if (['completed', 'succeeded', 'success'].includes(value)) return 'completed';
  if (['failed', 'failure', 'error'].includes(value)) return 'failed';
  if (['in_progress', 'processing', 'running'].includes(value))
    return 'processing';
  return value || 'queued';
}

function getVideoStatus(response) {
  return normalizeStatus(
    response?.status ||
      response?.task_status ||
      response?.taskStatus ||
      response?.data?.status ||
      response?.data?.task_status ||
      response?.data?.taskStatus ||
      response?.metadata?.status,
  );
}

function getVideoProgress(response) {
  return (
    response?.progress ||
    response?.data?.progress ||
    response?.metadata?.progress ||
    0
  );
}

function videoErrorMessage(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value !== 'object') return '';
  return (
    String(value.message || '').trim() ||
    String(value.error || '').trim() ||
    String(value.fail_reason || '').trim() ||
    String(value.failReason || '').trim()
  );
}

function extractVideoFailureReason(response) {
  return (
    videoErrorMessage(response?.error) ||
    String(response?.fail_reason || '').trim() ||
    String(response?.failReason || '').trim() ||
    String(response?.message || '').trim() ||
    videoErrorMessage(response?.data?.error) ||
    String(response?.data?.fail_reason || '').trim() ||
    String(response?.data?.failReason || '').trim() ||
    String(response?.data?.message || '').trim() ||
    videoErrorMessage(response?.metadata?.error) ||
    String(response?.metadata?.fail_reason || '').trim() ||
    String(response?.metadata?.failReason || '').trim() ||
    String(response?.metadata?.message || '').trim()
  );
}

function videoPollErrorStatus(error) {
  const status = error?.response?.status || error?.status;
  const numericStatus = Number(status);
  return Number.isFinite(numericStatus) ? numericStatus : 0;
}

function isTransientVideoPollError(error) {
  const status = videoPollErrorStatus(error);
  if ([408, 425, 429, 500, 502, 503, 504].includes(status)) return true;
  if (status >= 500) return true;

  const code = String(error?.code || '').toLowerCase();
  if (
    [
      'econnaborted',
      'err_network',
      'err_connection_reset',
      'etimedout',
      'econnreset',
    ].includes(code)
  ) {
    return true;
  }

  const message = generationErrorMessage(error).toLowerCase();
  if (
    message.includes('timeout') ||
    message.includes('network error') ||
    message.includes('failed to fetch') ||
    message.includes('load failed') ||
    message.includes('bad gateway') ||
    message.includes('gateway time') ||
    message.includes('service unavailable') ||
    message.includes('temporarily unavailable') ||
    message.includes('too many requests') ||
    message.includes('socket hang up') ||
    message.includes('connection reset') ||
    message.includes('查询超时')
  ) {
    return true;
  }

  return !error?.response && Boolean(error?.request);
}

function videoPollErrorMessage(error) {
  const status = videoPollErrorStatus(error);
  const message = generationErrorMessage(error);
  if (message) return message;
  return status ? `HTTP ${status}` : t('查询请求暂时失败');
}

function isTransientImagePollError(error) {
  return isTransientVideoPollError(error);
}

function imagePollErrorMessage(error) {
  return videoPollErrorMessage(error);
}

function createTerminalImageTaskError(message) {
  const error = new Error(message || t('图像任务失败。'));
  error.imageTaskTerminal = true;
  return error;
}

function generationErrorMessage(error) {
  return (
    videoErrorMessage(error?.response?.data?.error) ||
    String(error?.response?.data?.message || '').trim() ||
    videoErrorMessage(error?.response?.data?.data?.error) ||
    String(error?.response?.data?.data?.message || '').trim() ||
    String(error?.message || '').trim() ||
    String(error || '').trim()
  );
}

function isUsableMediaURL(url) {
  return isBrowserPreviewableURL(String(url || '').trim());
}

function pickVideoURL(value, depth = 0) {
  if (!value || depth > 6) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return isUsableMediaURL(trimmed) ? trimmed : '';
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = pickVideoURL(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  if (typeof value !== 'object') return '';

  const directKeys = [
    'url',
    'video',
    'video_url',
    'videoUrl',
    'output_url',
    'outputUrl',
    'result_url',
    'resultUrl',
    'download_url',
    'downloadUrl',
    'file_url',
    'fileUrl',
    'signed_url',
    'signedUrl',
    'uri',
    'link',
    'href',
    'fail_reason',
    'failReason',
  ];
  for (const key of directKeys) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      const found = pickVideoURL(value[key], depth + 1);
      if (found) return found;
    }
  }

  const containerKeys = [
    'metadata',
    'data',
    'result',
    'response',
    'output',
    'outputs',
    'content',
    'items',
    'videos',
    'files',
    'artifact',
    'artifacts',
  ];
  for (const key of containerKeys) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      const found = pickVideoURL(value[key], depth + 1);
      if (found) return found;
    }
  }
  return '';
}

function extractVideoURL(response) {
  return pickVideoURL(response);
}

function createVideoResult(
  response,
  url,
  taskId = '',
  fallbackModel = '',
  fallbackModelLabel = '',
  outputSpec = '',
) {
  const id = taskId || getVideoTaskId(response) || `direct-${Date.now()}`;
  const modelValue = String(
    response?.model ||
      response?.data?.model ||
      response?.metadata?.model ||
      fallbackModel ||
      '',
  ).trim();
  return {
    id: `video-${id}`,
    kind: 'video',
    url,
    displayUrl: url,
    model: modelValue,
    modelLabel: firstPromptText(
      response?.modelLabel,
      response?.model_label,
      response?.data?.modelLabel,
      response?.data?.model_label,
      videoModelConfig(modelValue)?.label,
      fallbackModelLabel,
      modelValue,
    ),
    taskId,
    outputSpec,
    status: 'completed',
    createdAt: Date.now(),
  };
}

function downloadURL(url, filename) {
  const link = document.createElement('a');
  link.href = toDownloadMediaURL(url);
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function formatResultTime(createdAt) {
  if (!createdAt) return t('刚刚');
  const elapsed = Math.max(0, Date.now() - Number(createdAt));
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return t('刚刚');
  const relative = new Intl.RelativeTimeFormat(i18n.language, {
    style: 'short',
  });
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative.format(-hours, 'hour');
  return relative.format(-Math.floor(hours / 24), 'day');
}

function parseProgressPercent(message) {
  const match = String(message || '').match(/(\d{1,3})\s*%/);
  if (!match) return undefined;
  return Math.min(100, Math.max(0, Number(match[1])));
}

function SectionTitle({ children, meta }) {
  return (
    <div className='mp-section-title'>
      <span>{children}</span>
      {meta ? <em>{meta}</em> : null}
    </div>
  );
}

function NativeSelect({
  label,
  value,
  options,
  onChange,
  disabled = false,
  agentKey,
  className = '',
}) {
  return (
    <label
      className={className ? `mp-field ${className}` : 'mp-field'}
      data-xr-agent={agentKey || undefined}
    >
      <span>{label}</span>
      <Select
        value={value}
        optionList={options}
        onChange={onChange}
        disabled={disabled}
        getPopupContainer={() =>
          document.querySelector('.mp-page') || document.body
        }
        dropdownClassName='mp-select-dropdown'
        style={{ width: '100%' }}
      />
    </label>
  );
}

function OptionChips({
  label,
  value,
  options,
  onChange,
  compact = false,
  preferredValues,
  disabled = false,
  agentKey,
  className = '',
}) {
  const [expanded, setExpanded] = useState(false);
  const visibleOptions =
    preferredValues && !expanded
      ? options.filter(
          (option) =>
            preferredValues.includes(option.value) || option.value === value,
        )
      : options;
  const classes = ['mp-chip-field', compact ? 'is-compact' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes} data-xr-agent={agentKey || undefined}>
      <span>{label}</span>
      <div className='mp-chip-row' role='group' aria-label={label}>
        {visibleOptions.map((option) => {
          const optionValue = option.value ?? option;
          const optionLabel = option.label ?? option;
          const active = String(value) === String(optionValue);
          return (
            <button
              key={String(optionValue)}
              type='button'
              disabled={disabled || option.disabled}
              title={option.title}
              aria-pressed={active}
              className={active ? 'mp-param-chip active' : 'mp-param-chip'}
              data-xr-agent={
                agentKey
                  ? `${agentKey}-${agentSelectorValue(optionValue)}`
                  : undefined
              }
              onClick={() => onChange(optionValue)}
            >
              {optionLabel}
            </button>
          );
        })}
        {preferredValues &&
          (expanded || visibleOptions.length < options.length) && (
            <button
              className='mp-ratio-more'
              type='button'
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? t('收起比例') : t('更多比例')}
            </button>
          )}
      </div>
    </div>
  );
}

function FileDrop({ label, file, onFile, compact = false }) {
  const [previewUrl, setPreviewUrl] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return undefined;
    }
    const nextUrl = URL.createObjectURL(file);
    setPreviewUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [file]);

  const handleDrop = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    const nextFile = event.dataTransfer.files?.[0];
    if (nextFile) onFile(nextFile);
  };

  return (
    <div className={compact ? 'mp-upload mp-upload-compact' : 'mp-upload'}>
      <label
        className={isDragging ? 'mp-upload-card is-dragging' : 'mp-upload-card'}
        onDragEnter={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
      >
        {previewUrl ? (
          <div className='mp-upload-preview'>
            <img src={previewUrl} alt={t('{{label}}预览', { label })} />
          </div>
        ) : (
          <div className='mp-upload-placeholder'>
            <IconUpload size='extra-large' />
          </div>
        )}
        <span className='mp-upload-title'>{label}</span>
        <span className='mp-upload-hint'>
          {file ? file.name : t('拖入图片，或点击上传 PNG / JPG / WebP')}
        </span>
        <input
          type='file'
          accept='image/png,image/jpeg,image/webp'
          className='mp-upload-input'
          onChange={(event) => onFile(event.target.files?.[0] || null)}
        />
      </label>
    </div>
  );
}

function ReferenceThumbCard({ item, index, onInsertMention, onRemove }) {
  const file = referenceFileOf(item);
  const mediaType = referenceMediaTypeOf(item);
  const alias = item?.alias || `${index + 1}`;
  const [previewUrl, setPreviewUrl] = useState('');

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return undefined;
    }
    const nextUrl = URL.createObjectURL(file);
    setPreviewUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [file]);

  const renderMedia = () => {
    if (mediaType === 'image' && previewUrl) {
      return (
        <img
          src={previewUrl}
          alt={file?.name || t('{{alias}} 参考图', { alias })}
        />
      );
    }
    if (mediaType === 'video' && previewUrl) {
      return <video src={previewUrl} muted playsInline preload='metadata' />;
    }
    if (mediaType === 'audio') {
      return (
        <div className='mp-upload-audio-card'>
          <div className='mp-upload-audio-icon'>
            <IconPlay />
          </div>
          <div className='mp-upload-audio-bars' aria-hidden='true'>
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
          <strong>{t('音频素材')}</strong>
        </div>
      );
    }
    return (
      <div className='mp-upload-generic-card'>
        <IconUpload />
        <strong>{t('素材文件')}</strong>
      </div>
    );
  };

  return (
    <div className='mp-upload-thumb-card'>
      <div className={`mp-upload-thumb-media is-${mediaType}`}>
        {renderMedia()}
      </div>
      <div className='mp-upload-thumb-meta'>
        <div className='mp-upload-thumb-head'>
          <strong className={`mp-reference-alias is-${mediaType}`}>
            {alias}
          </strong>
          <span className='mp-upload-thumb-type'>
            {referenceAliasPrefix(mediaType)}
          </span>
        </div>
        <span className='mp-upload-thumb-name' title={file?.name || ''}>
          {file?.name || t('未命名文件')}
        </span>
      </div>
      <div className='mp-upload-thumb-actions'>
        {onInsertMention ? (
          <Button
            size='small'
            theme='borderless'
            onClick={() => onInsertMention(item)}
          >
            {t('@引用')}
          </Button>
        ) : null}
        <Button
          size='small'
          theme='borderless'
          onClick={() => onRemove(item?.id || index)}
        >
          {t('移除')}
        </Button>
      </div>
    </div>
  );
}

function MultiFileDrop({
  label,
  files,
  maxFiles,
  onFiles,
  onRemove,
  onInsertMention,
  accept = 'image/png,image/jpeg,image/webp',
  hint,
}) {
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (fileList) => {
    onFiles(fileList);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    handleFiles(event.dataTransfer.files);
  };

  return (
    <div className='mp-upload'>
      <label
        className={isDragging ? 'mp-upload-card is-dragging' : 'mp-upload-card'}
        onDragEnter={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
      >
        {files.length > 0 ? (
          <div className='mp-upload-selection-state'>
            <div className='mp-upload-placeholder'>
              <IconUpload size='extra-large' />
            </div>
            <strong>
              {t('已选 {{amount}} 个素材', { amount: files.length })}
            </strong>
          </div>
        ) : (
          <div className='mp-upload-placeholder'>
            <IconUpload size='extra-large' />
          </div>
        )}
        <span className='mp-upload-title'>{label}</span>
        <span className='mp-upload-hint'>
          {hint ||
            t(
              '已选 {{amount}} / {{maxFiles}} 张，拖入或点击上传 PNG / JPG / WebP',
              { amount: files.length, maxFiles },
            )}
        </span>
        <input
          type='file'
          multiple
          accept={accept}
          className='mp-upload-input'
          onChange={(event) => {
            handleFiles(event.target.files);
            event.target.value = '';
          }}
        />
      </label>
      {files.length > 0 ? (
        <div className='mp-upload-thumb-grid'>
          {files.map((item, index) => {
            const file = referenceFileOf(item);
            return (
              <ReferenceThumbCard
                key={item?.id || `${file.name}-${file.lastModified}-${index}`}
                item={item}
                index={index}
                onInsertMention={onInsertMention}
                onRemove={onRemove}
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function MentionMenu({ visible, items, activeIndex, query, onPick, onClose }) {
  if (!visible) return null;
  return (
    <div
      className='mp-mention-menu'
      role='listbox'
      aria-label={t('可能@的内容')}
    >
      <div className='mp-mention-title'>
        <span>{t('可能@的内容')}</span>
        {query ? <em>{query}</em> : null}
      </div>
      {items.length > 0 ? (
        <div className='mp-mention-options'>
          {items.map((item, index) => (
            <button
              key={item.id}
              type='button'
              role='option'
              aria-selected={activeIndex === index}
              className={
                activeIndex === index
                  ? 'mp-mention-option active'
                  : 'mp-mention-option'
              }
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(item);
              }}
            >
              <span className={`mp-mention-icon is-${item.mediaType}`}>
                {item.mediaType === 'audio'
                  ? t('音')
                  : item.mediaType === 'video'
                    ? t('视')
                    : t('图')}
              </span>
              <span>
                <strong>{item.alias}</strong>
                <em>{referenceFileOf(item).name}</em>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className='mp-mention-empty'>{t('当前没有可引用素材')}</div>
      )}
      <button
        type='button'
        className='mp-mention-close'
        onMouseDown={(event) => {
          event.preventDefault();
          onClose();
        }}
      >
        {t('关闭菜单')}
      </button>
    </div>
  );
}

function ResultLayers({ result }) {
  if (
    !result.layers?.length ||
    (result.workflow !== '图层拆分' && result.layers.length === 1)
  )
    return null;
  return (
    <details className='mp-seedream-layers'>
      <summary>
        {t('查看和下载全部 {{amount}} 张（含底图）', {
          amount: result.layers.length,
        })}
      </summary>
      <p>{t('底图位于最下方。将各图层按层序从小到大叠放，可以还原设计稿。')}</p>
      <ol>
        {result.layers.map((layer) => (
          <li key={layer.index}>
            <img loading='lazy' src={layer.url} alt={layer.label} />
            <div>
              <strong>{layer.label}</strong>
              {layer.description && <p>{layer.description}</p>}
              {Number.isInteger(layer.z_index) && (
                <p>
                  {t('层序')} {layer.z_index}
                </p>
              )}
              {Array.isArray(layer.bounding_box?.absolute) && (
                <p>
                  {t('在底图上的位置（左、上、右、下，像素）')}{' '}
                  {layer.bounding_box.absolute.join('，')}
                </p>
              )}
              {seedreamLayerText(layer.text_recognition) && (
                <p>
                  {t('识别文字：')}
                  {seedreamLayerText(layer.text_recognition)}
                </p>
              )}
              {layer.text_recognition && (
                <details>
                  <summary>{t('文字位置与样式数据')}</summary>
                  <pre>{JSON.stringify(layer.text_recognition, null, 2)}</pre>
                </details>
              )}
              <button
                type='button'
                className='mp-btn-tool'
                onClick={() =>
                  downloadURL(layer.url, layer.filename || 'layer.png')
                }
              >
                {t('下载')}
                {layer.label}
              </button>
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}

function LazyVideoPreview({
  src,
  controls = false,
  muted = true,
  onPlay,
  onLoadedData,
  onError,
  ariaLabel,
  ariaHidden,
}) {
  const videoRef = useRef(null);
  const [shouldLoadMetadata, setShouldLoadMetadata] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setShouldLoadMetadata(true);
      return undefined;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShouldLoadMetadata(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(video);
    return () => observer.disconnect();
  }, [src]);

  return (
    <video
      ref={videoRef}
      src={src}
      controls={controls}
      muted={muted}
      playsInline
      preload={shouldLoadMetadata ? 'metadata' : 'none'}
      onPlay={onPlay}
      onLoadedData={onLoadedData}
      onError={onError}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden}
    />
  );
}

function DetailPreview({ result }) {
  const [index, setIndex] = useState(0);
  const url = getPreviewURLs(result)[index];
  const onError = () => setIndex((current) => current + 1);
  return (
    <div className='mp-result-inspector-preview'>
      {!url ? (
        <div className='mp-preview-failure' role='status'>
          <IconEyeOpened />
          <strong>{t('预览暂不可用')}</strong>
          <button type='button' onClick={() => setIndex(0)}>
            {t('重试预览')}
          </button>
          {normalizeURL(result.url) && (
            <button
              type='button'
              onClick={() => openMediaUrl(normalizeURL(result.url))}
            >
              {t('打开原始链接')}
            </button>
          )}
        </div>
      ) : result.kind === 'image' ? (
        <button
          type='button'
          aria-label={t('查看原图')}
          onClick={() => openMediaUrl(normalizeURL(result.url) || url)}
        >
          <img key={url} src={url} alt={t('结果详情预览')} onError={onError} />
        </button>
      ) : (
        <video
          key={url}
          src={url}
          controls
          playsInline
          preload='metadata'
          onError={onError}
          aria-label={t('播放视频作品')}
        />
      )}
    </div>
  );
}

function ResultCard({
  result,
  onContinueEdit,
  onUseAsReference,
  onUpscale,
  onInspect,
  compact,
  selected = false,
  onToggleSelect,
}) {
  const previewUrls = getPreviewURLs(result);
  const [activeUrlIndex, setActiveUrlIndex] = useState(0);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [videoPreviewOpen, setVideoPreviewOpen] = useState(false);
  const displayUrl = previewUrls[activeUrlIndex] || '';
  const originalUrl = normalizeURL(result.url);
  const cacheFailed = result.cacheStatus === 'failed';
  const previewUnavailable = previewFailed || !displayUrl;
  const usedFallbackPreview = activeUrlIndex > 0;
  const openUrl = originalUrl || displayUrl;
  const displayPrompt = firstPromptText(
    result.displayPrompt,
    result.revisedPrompt,
    result.prompt,
  );
  const statusText = cacheFailed
    ? t('临时缓存不可用，作品已生成，请用原始链接保存。')
    : t('浏览器暂时无法直接预览，请打开原始链接保存。');
  const kindLabel =
    result.workflow === 'upscale'
      ? t('{{factor}} 倍高清放大', { factor: result.scaleFactor || 2 })
      : result.kind === 'image'
        ? t('图片作品')
        : t('视频作品');
  const fileLabel = resultFileFormat(result);
  const createdLabel = formatResultTime(result.createdAt);
  const taskLabel = result.taskId
    ? t('任务 {{taskId}}', { taskId: result.taskId })
    : t('即时结果');
  const promptFoldable = displayPrompt.length > 86;

  useEffect(() => {
    setActiveUrlIndex(0);
    setPreviewFailed(false);
    setPromptExpanded(false);
    setVideoPreviewOpen(false);
  }, [result.id, result.cachedUrl, result.displayUrl, result.url]);

  const handlePreviewError = () => {
    if (activeUrlIndex + 1 < previewUrls.length) {
      setActiveUrlIndex(activeUrlIndex + 1);
      return;
    }
    setPreviewFailed(true);
  };

  if (compact) {
    const specification = result.actualSize || result.outputSpec || fileLabel;
    const label = [kindLabel, result.modelLabel, specification, createdLabel]
      .filter(Boolean)
      .join(' · ');
    const download =
      result.downloadUrl ||
      (previewUnavailable ? originalUrl : displayUrl) ||
      displayUrl;
    return (
      <article className='mp-artwork' data-selected={selected}>
        <button
          type='button'
          className='mp-artwork-open'
          aria-label={t('查看{{label}}', { label })}
          onClick={(event) => onInspect(result, event.currentTarget)}
        >
          {previewUnavailable ? (
            <span className='mp-artwork-failed'>
              <IconEyeOpened />
              {t('预览暂不可用')}
            </span>
          ) : result.kind === 'image' ? (
            <img
              key={displayUrl}
              loading='lazy'
              decoding='async'
              src={displayUrl}
              alt=''
              onError={handlePreviewError}
            />
          ) : (
            <LazyVideoPreview
              key={displayUrl}
              src={displayUrl}
              onError={handlePreviewError}
              ariaHidden='true'
            />
          )}
          <span className='mp-artwork-caption'>
            {result.kind === 'video' && (
              <Play size={14} fill='currentColor' aria-hidden />
            )}
            <span>{specification}</span>
            <span>{createdLabel}</span>
          </span>
        </button>
        <label className='mp-artwork-check'>
          <input
            type='checkbox'
            checked={selected}
            onChange={() => onToggleSelect(result.id)}
            aria-label={t('选择作品 · {{label}}', { label })}
          />
        </label>
        {download && (
          <button
            type='button'
            className='mp-artwork-save'
            title={t('下载')}
            aria-label={t('下载{{label}}', { label })}
            onClick={() => downloadURL(download, resultDownloadName(result))}
          >
            <Download size={17} aria-hidden />
          </button>
        )}
      </article>
    );
  }

  return (
    <div className={selected ? 'mp-result-card is-selected' : 'mp-result-card'}>
      <div className='mp-result-card-head'>
        <label className='mp-result-select'>
          <input
            type='checkbox'
            checked={selected}
            onChange={() => onToggleSelect?.(result.id)}
            aria-label={t('选择作品')}
          />
          <span />
        </label>
        <div>
          <strong>{kindLabel}</strong>
          <span>{taskLabel}</span>
        </div>
        <Tag color={cacheFailed ? 'orange' : 'green'}>
          {cacheFailed ? t('原始链接') : t('已完成')}
        </Tag>
      </div>
      <div className='mp-result-frame'>
        {displayUrl && result.kind === 'image' ? (
          <button
            type='button'
            className='mp-result-open-media'
            onClick={() => openMediaUrl(openUrl)}
            aria-label={t('查看原图')}
          >
            <img
              loading='lazy'
              decoding='async'
              key={displayUrl}
              src={displayUrl}
              alt={t('生成结果')}
              onLoad={() => setPreviewFailed(false)}
              onError={handlePreviewError}
            />
          </button>
        ) : displayUrl ? (
          <LazyVideoPreview
            key={displayUrl}
            src={displayUrl}
            controls
            muted={false}
            ariaLabel={t('视频作品，点击播放后放大')}
            onPlay={(event) => {
              event.currentTarget.pause();
              setVideoPreviewOpen(true);
            }}
            onLoadedData={() => setPreviewFailed(false)}
            onError={handlePreviewError}
          />
        ) : null}
        {previewUnavailable ? (
          <div className='mp-media-error'>
            <IconEyeOpened />
            <strong>{t('作品已生成，预览暂不可用')}</strong>
            <span>{statusText}</span>
            <Space spacing={8}>
              {originalUrl ? (
                <Button
                  size='small'
                  icon={<IconExternalOpen />}
                  onClick={() => openMediaUrl(originalUrl)}
                >
                  {t('打开原始链接')}
                </Button>
              ) : null}
              <Button
                size='small'
                icon={<IconCopy />}
                onClick={async () => {
                  const ok = await copy(originalUrl || displayUrl);
                  if (ok) Toast.success(t('链接已复制'));
                }}
              >
                {t('复制链接')}
              </Button>
            </Space>
          </div>
        ) : null}
      </div>
      {(cacheFailed || usedFallbackPreview) && !previewUnavailable ? (
        <div className='mp-media-notice' role='status'>
          {t('已使用原始链接预览，请尽快下载保存。')}
        </div>
      ) : null}
      <div className='mp-result-meta'>
        <span>{fileLabel}</span>
        <span>{createdLabel}</span>
        <span>{t('72 小时内有效')}</span>
      </div>
      {displayPrompt ? (
        <div
          className={
            promptExpanded ? 'mp-result-prompt is-expanded' : 'mp-result-prompt'
          }
        >
          <div className='mp-result-prompt-head'>
            <span>{t('提示词摘要')}</span>
            {promptFoldable ? (
              <button
                type='button'
                onClick={() => setPromptExpanded((value) => !value)}
              >
                {promptExpanded ? t('收起') : t('展开')}
              </button>
            ) : null}
          </div>
          <p>{displayPrompt}</p>
        </div>
      ) : null}
      <ResultLayers result={result} />
      <div className='mp-result-action-stack'>
        <div className='mp-result-next-actions' aria-label={t('下一步创作')}>
          {result.kind === 'image' ? (
            <>
              <Button
                size='small'
                className='mp-btn-secondary'
                onClick={() => onUpscale?.(result)}
              >
                {t('高清放大')}
              </Button>
              <Button
                size='small'
                className='mp-btn-secondary is-strong'
                onClick={() => onContinueEdit?.(result)}
              >
                {t('继续编辑')}
              </Button>
              <Button
                size='small'
                className='mp-btn-secondary'
                onClick={() => onUseAsReference?.(result)}
              >
                {t('作为参考图')}
              </Button>
            </>
          ) : (
            <Button
              size='small'
              className='mp-btn-secondary'
              onClick={() => onUseAsReference?.(result)}
            >
              {t('作为视频参考')}
            </Button>
          )}
        </div>
        <div className='mp-result-tool-actions' aria-label={t('作品工具')}>
          <Button
            size='small'
            theme='borderless'
            className='mp-btn-tool'
            icon={<IconDownload />}
            onClick={() =>
              downloadURL(
                result.downloadUrl || displayUrl || originalUrl,
                resultDownloadName(result),
              )
            }
          >
            {t('下载')}
          </Button>
          <Button
            size='small'
            theme='borderless'
            className='mp-btn-ghost'
            icon={<IconExternalOpen />}
            onClick={(event) => onInspect(result, event.currentTarget)}
          >
            {t('更多')}
          </Button>
        </div>
      </div>
      {result.kind === 'video' && displayUrl ? (
        <Modal
          title={t('放大播放视频')}
          visible={videoPreviewOpen}
          onCancel={() => setVideoPreviewOpen(false)}
          footer={null}
          width={960}
          className='mp-video-preview-modal'
          keepDOM={false}
        >
          <video
            key={`${displayUrl}-expanded`}
            src={displayUrl}
            controls
            autoPlay
            playsInline
            aria-label={t('放大播放视频作品')}
          />
        </Modal>
      ) : null}
    </div>
  );
}

function useGroupModels(group) {
  const [loaded, setLoaded] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!group) return;
    let cancelled = false;
    API.get('/api/user/models', {
      params: { group },
      disableDuplicate: true,
      skipErrorHandler: true,
    })
      .then(({ data }) => {
        if (data?.success === false || !Array.isArray(data?.data))
          throw new Error();
        if (!cancelled) setLoaded({ group, models: data.data });
      })
      .catch(() => {
        if (cancelled) return;
        setLoaded({ group, models: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [group, attempt]);
  const current = loaded?.group === group ? loaded : null;
  return {
    models: current?.models,
    failed: current?.failed,
    retry() {
      setLoaded(null);
      setAttempt((value) => value + 1);
    },
  };
}

const MediaPlayground = () => {
  const [userState] = useContext(UserContext);
  const identity = userState?.user?.id;
  const userId = typeof identity === 'string' ? Number(identity) : identity;
  const [accountChanged, setAccountChanged] = useState(false);
  useEffect(() => {
    if (!userId) return;
    function checkAccount(event) {
      if (
        event.type === 'storage' &&
        event.key !== 'user' &&
        event.key !== null
      )
        return;
      if (Number(getUserIdFromLocalStorage()) !== userId)
        setAccountChanged(true);
    }
    window.addEventListener('storage', checkAccount);
    window.addEventListener('pageshow', checkAccount);
    return () => {
      window.removeEventListener('storage', checkAccount);
      window.removeEventListener('pageshow', checkAccount);
    };
  }, [userId]);
  useEffect(() => {
    // Remount the application with the new account and its request headers.
    if (accountChanged) window.location.reload();
  }, [accountChanged]);
  if (accountChanged || !Number.isSafeInteger(userId) || userId <= 0)
    return null;
  return (
    <MediaPlaygroundSession
      key={userId}
      userId={userId}
      userGroup={userState.user.group}
    />
  );
};

const MediaPlaygroundSession = ({ userId, userGroup }) => {
  useTranslation('studio');
  const language = i18n.language;
  ensureStudioLocale(language);
  const [isDark, setIsDark] = useThemePreference();
  const navigate = useNavigate();
  const [statusState] = useContext(StatusContext);
  const [mode, setMode] = useState('image');
  const [creativeTask, setCreativeTask] = useState('image-generate');
  const isSeedream = creativeTask === 'seedream';
  const isUpscale = creativeTask === 'upscale';
  const usesStandardForm = !isSeedream && !isUpscale;
  const [seedreamDraftKey, setSeedreamDraftKey] = useState(0);
  const seedreamEditSourceRef = useRef(null);
  const reuseSequence = useRef(0);
  const [imageWorkflow, setImageWorkflow] = useState('generate');
  const [videoWorkflow, setVideoWorkflow] = useState('text');
  const [imageModel, setImageModel] = useState(IMAGE_MODELS[0].value);
  const [videoModel, setVideoModel] = useState(VIDEO_MODELS[0].value);
  const defaultGroup = IMAGE_GENERATION_GROUP.value;
  // Video dispatch uses the account group. Legacy groups share the default
  // public video catalog and cannot be queried as public pricing groups.
  const group = ['standard', 'pro', 'code', 'internal'].includes(userGroup)
    ? defaultGroup
    : userGroup || defaultGroup;
  const imageCatalog = useGroupModels(defaultGroup);
  const videoCatalog = useGroupModels(group === defaultGroup ? '' : group);
  const imageModels = imageCatalog.models;
  const catalog =
    mode === 'image' || group === defaultGroup ? imageCatalog : videoCatalog;
  const models = catalog.models;
  const seedreamAllowed = imageModels?.includes(SEEDREAM_MODEL);
  const reverseAllowed = imageModels?.includes(REVERSE_PROMPT_MODEL) === true;
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const promptTextareaRef = useRef(null);
  const pollingCancelledRef = useRef(false);
  // Login can replace the shared client while a reference is being prepared.
  const sessionClient = useRef(API).current;
  const sessionAPI = {
    post(url, data, options) {
      if (
        pollingCancelledRef.current ||
        Number(getUserIdFromLocalStorage()) !== userId
      )
        throw new DOMException('Session ended', 'AbortError');
      return sessionClient.post(url, data, options);
    },
  };
  const imageEditModelLockRef = useRef('');
  const [mentionState, setMentionState] = useState({
    visible: false,
    start: 0,
    end: 0,
    query: '',
    activeIndex: 0,
  });
  const [promptComposing, setPromptComposing] = useState(false);
  const [negativePromptEnabled, setNegativePromptEnabled] = useState(false);
  const [negativePrompt, setNegativePrompt] = useState('');
  const [size, setSize] = useState(IMAGE_MODELS[0].defaultSize);
  const [quality, setQuality] = useState(IMAGE_MODELS[0].defaultQuality);
  const [format, setFormat] = useState('png');
  const [aspectRatio, setAspectRatio] = useState(
    IMAGE_MODELS[0].defaultAspectRatio || 'auto',
  );
  const [resolution, setResolution] = useState(
    IMAGE_MODELS[0].defaultResolution || 'auto',
  );
  const [customImageSize, setCustomImageSize] = useState('3840x2160');
  const [background, setBackground] = useState('auto');
  const [inputFidelity, setInputFidelity] = useState('auto');
  const [compression, setCompression] = useState(100);
  const [count, setCount] = useState(1);
  const [duration, setDuration] = useState(VIDEO_MODELS[0].defaultDuration);
  const [fps, setFps] = useState(VIDEO_MODELS[0].defaultFps);
  const [seed, setSeed] = useState('');
  const [enhancePrompt, setEnhancePrompt] = useState(true);
  const [watermark, setWatermark] = useState(false);
  const [happyWanAudio, setHappyWanAudio] = useState(true);
  const [referenceFiles, setReferenceFiles] = useState([]);
  const [referenceImageAspectRatio, setReferenceImageAspectRatio] =
    useState('');
  const [reversePromptFile, setReversePromptFile] = useState(null);
  const [reversePromptText, setReversePromptText] = useState('');
  const [reversePromptRunning, setReversePromptRunning] = useState(false);
  const [reversePromptMessage, setReversePromptMessage] = useState('');
  const [lastFrameFile, setLastFrameFile] = useState(null);
  const [maskFile, setMaskFile] = useState(null);
  const [mediaUploadPolicy, setMediaUploadPolicy] = useState(
    DEFAULT_MEDIA_UPLOAD_POLICY,
  );
  const [initialCache] = useState(() => restoreStoredResults(userId));
  const [results, setResults] = useState(initialCache.items);
  const [legacyMigrated, setLegacyMigrated] = useState(
    initialCache.legacyMigrated,
  );
  const removedResults = useRef(initialCache.removed);
  const [selectedResultIds, setSelectedResultIds] = useState([]);
  const [inspectedResultId, setInspectedResultId] = useState(null);
  const galleryTrigger = useRef(null);
  const galleryRef = useRef(null);
  const detailBackRef = useRef(null);
  const [resultViewMode, setResultViewMode] = useState('grid');
  const [resultSort, setResultSort] = useState('newest');
  const [resultFilter, setResultFilter] = useState('all');
  const [showPreview, setShowPreview] = useState(null);
  const [upscaleSource, setUpscaleSource] = useState(null);
  const [upscaleResetKey, setUpscaleResetKey] = useState(0);
  const [upscaleStage, setUpscaleStage] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [staleBuild, setStaleBuild] = useState(false);
  const [videoPolling, setVideoPolling] = useState(false);
  const [activeVideoTask, setActiveVideoTask] = useState(null);
  const [liveQueueTasks, setLiveQueueTasks] = useState([]);
  const [taskMessage, setTaskMessage] = useState('');
  const [imageTaskLookup, setImageTaskLookup] = useState('');
  const [submitStartedAt, setSubmitStartedAt] = useState(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [showAdvancedParams, setShowAdvancedParams] = useState(false);

  function upsertLiveQueueTask(task) {
    if (!task?.id) return;
    setLiveQueueTasks((current) => {
      const existing = current.find((item) => item.id === task.id);
      const nextTask = {
        ...(existing || {}),
        ...task,
        createdAt: task.createdAt || existing?.createdAt || Date.now(),
      };
      return [nextTask, ...current.filter((item) => item.id !== task.id)].slice(
        0,
        12,
      );
    });
  }

  function removeLiveQueueTask(id) {
    if (!id) return;
    setLiveQueueTasks((current) => current.filter((item) => item.id !== id));
  }

  useEffect(() => {
    document.body.classList.add('mp-route-active');
    return () => document.body.classList.remove('mp-route-active');
  }, []);

  useEffect(() => {
    if (!negativePromptEnabled) return;
    setNegativePrompt((current) => {
      if (!current.trim() || isBuiltinNegativePrompt(current)) {
        return defaultNegativePromptForMode(mode);
      }
      return current;
    });
  }, [mode, negativePromptEnabled]);

  const activeImageModel = useMemo(
    () =>
      IMAGE_MODELS.find((item) => item.value === imageModel) || IMAGE_MODELS[0],
    [imageModel],
  );
  const activeVideoModel = useMemo(
    () =>
      VIDEO_MODELS.find((item) => item.value === videoModel) || VIDEO_MODELS[0],
    [videoModel],
  );
  const isImageModelAllowed = (value) => imageModels?.includes(value) === true;
  const activeModel = mode === 'image' ? activeImageModel : activeVideoModel;
  const flux31Selected = mode === 'image' && imageModel === FLUX_31_MODEL;
  const specialImageSelected =
    mode === 'image' && isSpecialImageModel(imageModel);
  const happyWanSelected =
    mode === 'video' &&
    Object.hasOwn(HAPPYWAN_OUTPUT_CNY_PER_SECOND, videoModel);
  const magi2Selected = mode === 'video' && videoModel === MAGI_2_MODEL;
  const seedanceSelected = mode === 'video' && activeVideoModel.seedance26;
  const seedanceConfig = seedanceSettings(videoWorkflow, size, duration);
  const fixedMediaParameters =
    seedanceSelected ||
    flux31Selected ||
    specialImageSelected ||
    happyWanSelected ||
    magi2Selected;
  const currentModelId = mode === 'image' ? imageModel : videoModel;
  const modelAllowed =
    models?.includes(currentModelId) === true &&
    (mode !== 'image' ||
      imageModelSupportsWorkflow(activeImageModel, imageWorkflow));
  const effectiveGroup =
    mode === 'image' ? IMAGE_GENERATION_GROUP.value : group;
  const reversePromptGroup = IMAGE_GENERATION_GROUP.value;
  const defaultNegativePrompt = defaultNegativePromptForMode(mode);
  const supportsNegativePrompt =
    !fixedMediaParameters &&
    (mode === 'image'
      ? !isBanana3Model(imageModel) &&
        !isGrokImageModel(imageModel) &&
        !isGptImage25Model(imageModel)
      : !videoModel.startsWith('moon-video-2.5-') &&
        !videoModel.startsWith('grok-video-1.5'));
  const activeNegativePrompt =
    negativePromptEnabled && supportsNegativePrompt
      ? negativePrompt.trim()
      : '';
  const visibleResults = useMemo(() => {
    const filtered = results.filter((item) => {
      if (resultFilter === 'upscale') return item.workflow === 'upscale';
      if (resultFilter === 'image') {
        return item.kind === 'image' && item.workflow !== 'upscale';
      }
      if (resultFilter === 'video') return item.kind === 'video';
      return true;
    });
    return filtered.sort((left, right) => {
      const leftTime = Number(left.createdAt || 0);
      const rightTime = Number(right.createdAt || 0);
      return resultSort === 'oldest'
        ? leftTime - rightTime
        : rightTime - leftTime;
    });
  }, [results, resultFilter, resultSort]);
  const resultFilterOptions = useMemo(
    () => [
      { key: 'all', label: t('全部'), count: results.length },
      {
        key: 'image',
        label: t('图像'),
        count: results.filter(
          (item) => item.kind === 'image' && item.workflow !== 'upscale',
        ).length,
      },
      {
        key: 'video',
        label: t('视频'),
        count: results.filter((item) => item.kind === 'video').length,
      },
      {
        key: 'upscale',
        label: t('高清放大'),
        count: results.filter((item) => item.workflow === 'upscale').length,
      },
    ],
    [results, language],
  );
  const inspectorResult = results.find((item) => item.id === inspectedResultId);

  useEffect(() => {
    if (!inspectorResult) return;
    detailBackRef.current?.focus({ preventScroll: true });
    scrollWorkbenchTo('mp-result-detail');
  }, [inspectorResult?.id]);

  const availableModels = useMemo(() => {
    if (!models) return [];
    const candidates = mode === 'image' ? IMAGE_MODELS : VIDEO_MODELS;
    return candidates.filter(
      (item) =>
        models.includes(item.value) &&
        (mode !== 'image' || imageModelSupportsWorkflow(item, imageWorkflow)),
    );
  }, [models, mode, imageWorkflow]);

  useEffect(() => {
    if (!usesStandardForm || !availableModels.length || modelAllowed) return;
    const next = availableModels[0];
    if (mode === 'image') {
      imageEditModelLockRef.current = '';
      setImageModel(next.value);
    } else {
      setVideoModel(next.value);
    }
  }, [availableModels, mode, modelAllowed, usesStandardForm]);

  const reservedVideoImageSlots = seedanceSelected
    ? 0
    : reservedLastFrameImageSlots(videoModel, videoWorkflow);
  const videoRefPolicy = useMemo(
    () =>
      videoReferencePolicy(activeVideoModel, {
        reservedImageSlots: reservedVideoImageSlots,
        firstFrameOnly:
          (happyWanSelected || seedanceSelected) &&
          videoWorkflow === 'first-last',
      }),
    [
      activeVideoModel,
      reservedVideoImageSlots,
      seedanceSelected,
      language,
      happyWanSelected,
      videoWorkflow,
    ],
  );
  const banana3Selected = mode === 'image' && isBanana3Model(imageModel);
  const banana3SpecialSelected =
    mode === 'image' && imageModel === BANANA_3_SPECIAL_MODEL;
  const imageReferenceLimit = imageReferenceLimitFor(imageModel);
  const referenceFileLimit =
    mode === 'image'
      ? imageReferenceLimit
      : videoWorkflow === 'first-last'
        ? 1
        : videoRefPolicy.maxFiles;
  const visibleReferenceFiles = useMemo(() => {
    if (mode === 'image') {
      if (imageWorkflow !== 'edit') return [];
      return referenceFiles
        .filter((item) => referenceMediaTypeOf(item) === 'image')
        .slice(0, imageReferenceLimit);
    }
    if (creativeTask !== 'video' || videoWorkflow === 'text') return [];
    const imageOnlyWorkflow =
      videoWorkflow === 'first-last' ||
      magi2Selected ||
      videoModel === 'seedance-sd2-fast-720p';
    const candidates = imageOnlyWorkflow
      ? referenceFiles.filter((item) => referenceMediaTypeOf(item) === 'image')
      : referenceFiles;
    const allowed = filterReferenceItemsByPolicy(candidates, videoRefPolicy);
    return videoWorkflow === 'first-last' || magi2Selected
      ? allowed.slice(0, 1)
      : allowed;
  }, [
    creativeTask,
    imageReferenceLimit,
    imageWorkflow,
    magi2Selected,
    mode,
    referenceFiles,
    videoModel,
    videoRefPolicy,
    videoWorkflow,
  ]);
  const visibleMaskFile =
    mode === 'image' &&
    creativeTask === 'image-edit' &&
    imageWorkflow === 'edit' &&
    imageMaskSupported(imageModel) &&
    fileMediaType(maskFile) === 'image'
      ? maskFile
      : null;
  const visibleLastFrameFile =
    mode === 'video' &&
    creativeTask === 'video' &&
    videoWorkflow === 'first-last' &&
    fileMediaType(lastFrameFile) === 'image'
      ? lastFrameFile
      : null;
  const mentionCandidates = useMemo(
    () =>
      visibleReferenceFiles.map((item) => ({
        ...item,
        mediaType: referenceMediaTypeOf(item),
      })),
    [visibleReferenceFiles],
  );
  const mentionMenuItems = useMemo(() => {
    const query = mentionState.query.trim().toLowerCase();
    if (!query) return mentionCandidates;
    return mentionCandidates.filter((item) => {
      const file = referenceFileOf(item);
      return (
        String(item.alias || '')
          .toLowerCase()
          .includes(query) ||
        String(file?.name || '')
          .toLowerCase()
          .includes(query)
      );
    });
  }, [mentionCandidates, mentionState.query]);
  const banana3EightKStatus = statusState?.status?.nano_banana3_8k_enabled;
  const banana3EightKEnabled =
    banana3EightKStatus === true ||
    (banana3EightKStatus === false && userId === 1);

  const banana3EightKSelected = banana3Selected && resolution === '8K';
  const banana3Price =
    banana3SpecialSelected
      ? BANANA_3_SPECIAL_RESOLUTIONS.includes(resolution)
        ? BANANA_3_SPECIAL_PRICE
        : ''
      : banana3Selected && (!banana3EightKSelected || banana3EightKEnabled)
        ? banana3TierPrice(resolution, customImageSize)
        : '';
  const effectiveBanana3Format = background === 'transparent' ? 'png' : format;
  const banana3EightKSubmitError =
    banana3EightKSelected && !banana3EightKEnabled ? t('8K 尚未开放。') : '';
  const imageRatioOptions = activeImageModel.aspectRatios?.length
    ? activeImageModel.aspectRatios
    : activeImageModel.sizes || [];
  const canUseAutoEditAspectRatio =
    mode === 'image' &&
    imageWorkflow === 'edit' &&
    !flux31Selected &&
    !banana3SpecialSelected;
  const imageRatioSelectOptions =
    canUseAutoEditAspectRatio && !imageRatioOptions.includes('auto')
      ? ['auto', ...imageRatioOptions]
      : imageRatioOptions;
  const imageRatioValue =
    activeImageModel.aspectRatios?.length ? aspectRatio : size;
  const imagePixelLabel =
    mode === 'image'
      ? imagePixelSizeForModel(
          imageModel,
          imageRatioValue,
          resolution,
          customImageSize,
        )
      : '';
  const inspectorImagePixelLabel =
    inspectorResult?.actualSize || inspectorResult?.requestedSize || '—';
  const imageDisplayRatio =
    mode === 'image' &&
    (banana3Selected || isFlexibleGptImageSizeModel(imageModel)) &&
    resolution === 'custom' &&
    imagePixelLabel &&
    imagePixelLabel !== t('自定义尺寸待输入')
      ? aspectRatioLabelForPixelSize(imagePixelLabel)
      : imageRatioValue;
  const showImageRatioOptions =
    mode === 'image' &&
    imageRatioSelectOptions.length > 0 &&
    !(
      (banana3Selected || isFlexibleGptImageSizeModel(imageModel)) &&
      resolution === 'custom'
    );
  const showImageCustomSize =
    mode === 'image' &&
    (banana3Selected || isFlexibleGptImageSizeModel(imageModel)) &&
    resolution === 'custom';

  const customSizeError = showImageCustomSize
    ? banana3Selected
      ? banana3CustomSize(customImageSize)
        ? ''
        : t(
            '请填写宽 × 高，宽高比须在 1:8 到 8:1 之间，总像素为 262144–1048576。',
          )
      : gptImage2CustomSizeError(customImageSize)
    : '';

  function promptTextarea() {
    const current = promptTextareaRef.current;
    if (!current) return null;
    if (current.tagName === 'TEXTAREA') return current;
    if (current.textAreaRef?.current) return current.textAreaRef.current;
    if (current.textAreaRef) return current.textAreaRef;
    if (current.input) return current.input;
    if (typeof current.querySelector === 'function')
      return current.querySelector('textarea');
    return null;
  }

  function closeMentionMenu() {
    setMentionState((current) => ({
      ...current,
      visible: false,
      activeIndex: 0,
    }));
  }

  function syncMentionAtCursor(nextPrompt = prompt) {
    if (promptComposing || mode !== 'video' || videoWorkflow === 'text') {
      closeMentionMenu();
      return;
    }
    const textarea = promptTextarea();
    const cursor = textarea?.selectionStart ?? String(nextPrompt || '').length;
    const mention = mentionQueryAtCursor(nextPrompt, cursor);
    if (!mention) {
      closeMentionMenu();
      return;
    }
    setMentionState({
      visible: true,
      start: mention.start,
      end: mention.end,
      query: mention.query,
      activeIndex: 0,
    });
  }

  function insertPromptText(text, range = null) {
    const textarea = promptTextarea();
    const start = range?.start ?? textarea?.selectionStart ?? prompt.length;
    const end = range?.end ?? textarea?.selectionEnd ?? start;
    const before = prompt.slice(0, start);
    const after = prompt.slice(end);
    const needsLeadingSpace = before && !/\s$/.test(before);
    const needsTrailingSpace = after && !/^\s/.test(after);
    const insertion = `${needsLeadingSpace ? ' ' : ''}${text}${needsTrailingSpace ? ' ' : ''}`;
    const nextPrompt = `${before}${insertion}${after}`;
    const nextCursor = Math.min(
      before.length + insertion.length,
      nextPrompt.length,
    );
    setPrompt(nextPrompt);
    closeMentionMenu();
    window.requestAnimationFrame(() => {
      const nextTextarea = promptTextarea();
      if (!nextTextarea) return;
      nextTextarea.focus();
      nextTextarea.setSelectionRange(nextCursor, nextCursor);
    });
  }

  function insertReferenceMention(item, range = null) {
    if (!item?.alias) return;
    insertPromptText(
      referenceMentionMarker(item.alias),
      range || (mentionState.visible ? mentionState : null),
    );
  }

  function handlePromptChange(value) {
    setPrompt(value);
    window.requestAnimationFrame(() => syncMentionAtCursor(value));
  }

  function handleNegativePromptEnabledChange(checked) {
    setNegativePromptEnabled(checked);
    if (checked) {
      setNegativePrompt(
        (current) => current.trim() || defaultNegativePromptForMode(mode),
      );
    }
  }

  function handlePromptKeyDown(event) {
    if (!mentionState.visible) return;
    if (event.nativeEvent?.isComposing || promptComposing) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setMentionState((current) => ({
        ...current,
        activeIndex: mentionMenuItems.length
          ? (current.activeIndex + 1) % mentionMenuItems.length
          : 0,
      }));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setMentionState((current) => ({
        ...current,
        activeIndex: mentionMenuItems.length
          ? (current.activeIndex - 1 + mentionMenuItems.length) %
            mentionMenuItems.length
          : 0,
      }));
      return;
    }
    if (
      (event.key === 'Enter' || event.key === 'Tab') &&
      mentionMenuItems.length > 0
    ) {
      event.preventDefault();
      insertReferenceMention(
        mentionMenuItems[mentionState.activeIndex] || mentionMenuItems[0],
        mentionState,
      );
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMentionMenu();
    }
  }

  function handleImageRatioChange(value) {
    if (activeImageModel.aspectRatios?.length) {
      setAspectRatio(value);
      if (activeImageModel.sizes?.includes(value)) setSize(value);
      return;
    }
    setSize(value);
    setAspectRatio(value);
  }

  useEffect(() => {
    const loadedEntry = webBuildEntryFromHtml(
      document.documentElement.outerHTML,
    );
    if (!loadedEntry) return undefined;
    let cancelled = false;
    let checking = false;
    const checkBuild = async () => {
      if (checking || document.visibilityState === 'hidden') return;
      checking = true;
      try {
        const response = await fetch(
          `/console/media-playground?sx_build_check=${Date.now()}`,
          { cache: 'no-store', credentials: 'same-origin' },
        );
        if (!response.ok) return;
        const latestEntry = webBuildEntryFromHtml(await response.text());
        if (!cancelled && latestEntry && latestEntry !== loadedEntry) {
          setStaleBuild(true);
        }
      } catch {
        // A transient network error must not interrupt an in-progress task.
      } finally {
        checking = false;
      }
    };
    const onResume = () => {
      if (document.visibilityState !== 'hidden') void checkBuild();
    };
    void checkBuild();
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    const timer = window.setInterval(onResume, 60000);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const model = isSeedream
      ? SEEDREAM_MODEL
      : mode === 'image'
        ? imageModel
        : videoModel;
    const workflow = isSeedream
      ? 'image_edit'
      : mode === 'image'
        ? imageWorkflow === 'edit'
          ? 'image_edit'
          : 'image_generate'
        : `video_${videoWorkflow}`;
    loadMediaUploadPolicy(model, workflow).then((policy) => {
      if (!cancelled) setMediaUploadPolicy(policy);
    });
    return () => {
      cancelled = true;
    };
  }, [imageModel, imageWorkflow, isSeedream, mode, videoModel, videoWorkflow]);

  useEffect(() => {
    setSize(activeModel.defaultSize || activeModel.sizes?.[0] || '1024x1024');
    if (mode === 'image') {
      setQuality(
        activeImageModel.defaultQuality ||
          activeImageModel.qualities?.[0] ||
          'auto',
      );
      setFormat(activeImageModel.formats?.[0] || 'png');
      setAspectRatio(
        activeImageModel.defaultAspectRatio ||
          activeImageModel.aspectRatios?.[0] ||
          SIZE_TO_ASPECT_RATIO[activeModel.defaultSize] ||
          'auto',
      );
      setResolution(
        activeImageModel.defaultResolution ||
          activeImageModel.resolutions?.[0] ||
          'auto',
      );
      if (isBanana3Model(activeImageModel.value)) {
        setCustomImageSize('768x512');
        setBackground('auto');
      } else if (isFlexibleGptImageSizeModel(activeImageModel.value)) {
        setCustomImageSize('3840x2160');
      }
    } else {
      setDuration(
        activeVideoModel.defaultDuration ||
          activeVideoModel.durations?.[0] ||
          5,
      );
      setFps(activeVideoModel.defaultFps || 24);
      setResolution(
        activeVideoModel.defaultResolution ||
          activeVideoModel.resolutions?.[0] ||
          'auto',
      );
    }
  }, [activeModel, activeImageModel, activeVideoModel, mode]);

  useEffect(() => {
    let cancelled = false;
    const imageReference = visibleReferenceFiles[0];
    if (mode !== 'image' || imageWorkflow !== 'edit' || !imageReference) {
      setReferenceImageAspectRatio('');
      return () => {
        cancelled = true;
      };
    }
    imageAspectRatioFromFile(referenceFileOf(imageReference))
      .then((ratio) => {
        if (!cancelled) setReferenceImageAspectRatio(ratio);
      })
      .catch(() => {
        if (!cancelled) setReferenceImageAspectRatio('');
      });
    return () => {
      cancelled = true;
    };
  }, [imageWorkflow, mode, visibleReferenceFiles]);

  useEffect(() => {
    if (!mentionState.visible) return;
    if (mentionMenuItems.length === 0) {
      setMentionState((current) => ({ ...current, activeIndex: 0 }));
      return;
    }
    if (mentionState.activeIndex >= mentionMenuItems.length) {
      setMentionState((current) => ({
        ...current,
        activeIndex: mentionMenuItems.length - 1,
      }));
    }
  }, [mentionMenuItems.length, mentionState.activeIndex, mentionState.visible]);

  useEffect(() => {
    closeMentionMenu();
  }, [mode, videoWorkflow, videoModel]);

  useEffect(() => {
    if (mode !== 'video' || !activeVideoModel.workflows?.length) return;
    if (!activeVideoModel.workflows.includes(videoWorkflow)) {
      setVideoWorkflow(activeVideoModel.workflows[0]);
    }
  }, [activeVideoModel, mode, videoWorkflow]);

  useEffect(() => {
    if (legacyMigrated) return undefined;
    const controller = new AbortController();
    restoreLegacyResults(userId, controller.signal)
      .then((previous) => {
        if (controller.signal.aborted) return;
        if (previous.length) {
          setResults((current) =>
            mergeRestoredResults(current, previous, removedResults.current),
          );
        }
        setLegacyMigrated(true);
      })
      .catch(() => {
        // Keep v1 untouched and retry on the next visit after a failed lookup.
      });
    return () => controller.abort();
  }, [userId, legacyMigrated]);

  useEffect(() => {
    if (!seedreamAllowed) return undefined;
    let cancelled = false;
    API.get('/pg/images/tasks', {
      skipErrorHandler: true,
      disableDuplicate: true,
    })
      .then((response) => {
        const items = response.data?.data?.items;
        if (cancelled || !Array.isArray(items)) return;
        const previous = items
          .filter(
            (task) =>
              task.model === SEEDREAM_MODEL &&
              getImageTaskStatus(task) === 'completed',
          )
          .map((task) =>
            imageTaskToResult(task, '', SEEDREAM_MODEL, t('豆包绘图 5.5')),
          )
          .filter(Boolean);
        if (previous.length)
          setResults((current) =>
            mergeRestoredResults(current, previous, removedResults.current),
          );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [seedreamAllowed]);

  useEffect(() => {
    pollingCancelledRef.current = false;
    return () => {
      pollingCancelledRef.current = true;
    };
  }, []);

  useEffect(() => {
    persistResults(userId, results, legacyMigrated, removedResults.current);
  }, [userId, results, legacyMigrated]);

  useEffect(() => {
    if (!results.length) return undefined;
    const now = Date.now();
    const nextExpiry = Math.min(
      ...results.map((item) =>
        Number.isFinite(item?.createdAt)
          ? item.createdAt + MEDIA_RESULT_TTL_MS
          : now,
      ),
    );
    const timer = window.setTimeout(() => {
      setResults((current) => unexpiredMediaResults(current));
    }, Math.max(0, nextExpiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [results]);

  useEffect(() => {
    if ((!submitting && !videoPolling) || !submitStartedAt) {
      setElapsedSeconds(0);
      return undefined;
    }
    const updateElapsed = () =>
      setElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - submitStartedAt) / 1000)),
      );
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [submitting, videoPolling, submitStartedAt]);

  function addReferenceFiles(fileList) {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    if (
      mode === 'video' &&
      creativeTask === 'video' &&
      videoWorkflow !== 'text'
    ) {
      const imageOnlyWorkflow =
        videoWorkflow === 'first-last' ||
        magi2Selected ||
        videoModel === 'seedance-sd2-fast-720p';
      const counts = videoReferenceCounts(visibleReferenceFiles);
      let total = visibleReferenceFiles.length;
      const accepted = [];
      let rejected = 0;
      const counters = nextReferenceCounters(referenceFiles);
      incoming.forEach((file) => {
        const type = fileMediaType(file);
        if (
          !videoRefPolicy.allowedTypes.includes(type) ||
          (imageOnlyWorkflow && type !== 'image')
        ) {
          rejected += 1;
          return;
        }
        if (counts[type] >= (videoRefPolicy.limits[type] || 0)) {
          rejected += 1;
          return;
        }
        if (total >= referenceFileLimit) {
          rejected += 1;
          return;
        }
        counts[type] += 1;
        total += 1;
        accepted.push(createReferenceItem(file, counters));
      });
      if (accepted.length === 0) {
        Toast.warning(
          t('当前模型最多支持 {{limit}}。', {
            limit: videoRefPolicy.limitLabel,
          }),
        );
        return;
      }
      const budgetError = referenceUploadBudgetError(
        [...visibleReferenceFiles, ...accepted, visibleLastFrameFile],
        mediaUploadPolicy,
      );
      if (budgetError) {
        Toast.error(budgetError);
        return;
      }
      setReferenceFiles((current) => [...current, ...accepted]);
      if (rejected > 0) {
        Toast.warning(
          t('已按模型限制保留素材：{{limit}}。', {
            limit: videoRefPolicy.limitLabel,
          }),
        );
      }
      return;
    }

    if (mode !== 'image' || imageWorkflow !== 'edit') return;
    const imageFiles = incoming.filter(
      (file) => fileMediaType(file) === 'image',
    );
    if (imageFiles.length !== incoming.length) {
      Toast.warning(t('图片编辑只支持图片参考素材。'));
    }
    const available = imageReferenceLimit - visibleReferenceFiles.length;
    if (available <= 0) {
      Toast.warning(
        t('最多支持上传 {{imageReferenceLimit}} 张参考图。', {
          imageReferenceLimit,
        }),
      );
      return;
    }
    const counters = nextReferenceCounters(referenceFiles);
    const accepted = imageFiles
      .slice(0, available)
      .map((file) => createReferenceItem(file, counters));
    if (accepted.length === 0) return;
    const budgetError = referenceUploadBudgetError(
      [...visibleReferenceFiles, ...accepted, visibleMaskFile],
      mediaUploadPolicy,
    );
    if (budgetError) {
      Toast.error(budgetError);
      return;
    }
    setReferenceFiles((current) => [...current, ...accepted]);
    if (imageFiles.length > accepted.length) {
      Toast.warning(
        t('已保留前 {{imageReferenceLimit}} 张参考图，已达模型上限。', {
          imageReferenceLimit,
        }),
      );
    }
    const incomingBytes = accepted.reduce(
      (sum, item) => sum + Number(referenceFileOf(item)?.size || 0),
      0,
    );
    if (
      accepted.some(
        (item) =>
          Number(referenceFileOf(item)?.size || 0) >
          mediaUploadPolicy.max_image_bytes,
      ) ||
      incomingBytes > mediaUploadPolicy.max_total_bytes
    ) {
      Toast.info(t('图片已加入，提交前会按当前模型限制自动压缩。'));
    }
  }

  function removeReferenceFile(idOrIndex) {
    setReferenceFiles((files) =>
      files.filter(
        (item, itemIndex) => item.id !== idOrIndex && itemIndex !== idOrIndex,
      ),
    );
  }

  function addReversePromptFileAsReference(file) {
    if (!file || fileMediaType(file) !== 'image') return;
    const imageReferences = referenceFiles.filter(
      (item) => referenceMediaTypeOf(item) === 'image',
    );
    if (imageReferences.some((item) => referenceFileOf(item) === file)) return;
    if (imageReferences.length >= imageReferenceLimit) {
      Toast.warning(
        t('最多支持上传 {{imageReferenceLimit}} 张参考图。', {
          imageReferenceLimit,
        }),
      );
      return;
    }
    setReferenceFiles((current) => {
      const currentImages = current.filter(
        (item) => referenceMediaTypeOf(item) === 'image',
      );
      if (currentImages.some((item) => referenceFileOf(item) === file))
        return current;
      if (currentImages.length >= imageReferenceLimit) return current;
      const counters = nextReferenceCounters(current);
      return [...current, createReferenceItem(file, counters)];
    });
  }

  const requestPayload = useMemo(() => {
    if (mode === 'image') {
      const effectiveCount = clampCount(count, activeImageModel);
      const effectiveAspectRatio =
        aspectRatio === 'auto' && imageWorkflow === 'edit'
          ? closestSupportedImageAspectRatio(
              referenceImageAspectRatio,
              imageRatioOptions,
            ) || imageAspectRatioFor(size, aspectRatio)
          : imageAspectRatioFor(size, aspectRatio);
      const payload = {
        model: imageModel,
        group: effectiveGroup,
        prompt,
      };
      if (isSpecialImageModel(imageModel)) {
        return specialImageRequest(
          payload,
          gptImage2SizeFor(effectiveAspectRatio, resolution, customImageSize),
        );
      }
      if (imageModel === FLUX_31_MODEL) {
        return {
          ...payload,
          n: 1,
          size: FLUX_31_SIZES[aspectRatio] || activeImageModel.defaultSize,
          response_format: 'b64_json',
        };
      }
      if (isGrokImageModel(imageModel)) {
        payload.n = effectiveCount;
        if (effectiveAspectRatio) payload.aspect_ratio = effectiveAspectRatio;
        if (!isGrok46ImageModel(imageModel)) {
          payload.size = grokImageRequestSizeFor(effectiveAspectRatio);
        }
        if (resolution && resolution !== 'auto')
          payload.resolution = resolution;
        if (isGrok46ImageModel(imageModel) && quality)
          payload.quality = quality;
        if (format && format !== 'url') payload.response_format = format;
        return payload;
      }
      if (isBanana3Model(imageModel)) {
        return {
          ...payload,
          ...banana3ImageConfig({
            aspectRatio: banana3SpecialSelected
              ? '1:1'
              : aspectRatio === 'auto'
                ? ''
                : effectiveAspectRatio,
            resolution,
            customSize: customImageSize,
            background: banana3SpecialSelected ? 'auto' : background,
            format,
            quality,
            compression,
          }),
        };
      }
      if (isGeminiImageModel(imageModel)) {
        if (imageWorkflow === 'edit' && isGoogleImageEditModel(imageModel)) {
          if (effectiveAspectRatio) payload.aspect_ratio = effectiveAspectRatio;
          if (resolution && resolution !== 'auto') {
            payload.resolution = String(resolution).toUpperCase();
            payload.image_size = String(resolution).toUpperCase();
          }
          payload.size = googleImageEditSizeFor(
            effectiveAspectRatio,
            resolution,
            imageModel,
          );
          if (quality) payload.quality = quality;
          if (activeNegativePrompt)
            payload.extra_fields = { negative_prompt: activeNegativePrompt };
          return payload;
        }
        const responseFormat = imageResponseFormat(
          effectiveAspectRatio,
          resolution,
        );
        const imageConfig = geminiImageConfig(effectiveAspectRatio, resolution);
        if (effectiveAspectRatio) payload.aspect_ratio = effectiveAspectRatio;
        if (resolution && resolution !== 'auto') {
          payload.resolution = resolution;
          payload.image_size = String(resolution).toUpperCase();
        }
        payload.responseFormat = responseFormat;
        payload.generationConfig = {
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig,
          responseFormat,
        };
        payload.extra_body = geminiExtraBodyImageConfig(
          effectiveAspectRatio,
          resolution,
        );
        if (activeNegativePrompt)
          payload.extra_fields = { negative_prompt: activeNegativePrompt };
        return payload;
      }
      const isFlexibleGptImageSize = isFlexibleGptImageSizeModel(imageModel);
      payload.n = effectiveCount;
      payload.size = isFlexibleGptImageSize
        ? flexibleGptImageSizeFor(
            imageModel,
            effectiveAspectRatio,
            resolution,
            customImageSize,
          )
        : size;
      // `resolution` is a Media Workshop tier label, not an OpenAI Image API
      // parameter. Image 2 provider routes still require it; Image 2.5 must
      // receive only the concrete `size` selected above.
      if (
        isGptImage2Model(imageModel) &&
        resolution &&
        resolution !== 'auto' &&
        resolution !== 'custom'
      )
        payload.resolution = resolution;
      if (quality) payload.quality = quality;
      if (format && format !== 'url') payload.output_format = format;
      if (
        activeImageModel.sizeParam === 'size' &&
        format !== 'png' &&
        format !== 'url'
      )
        payload.output_compression = compression;
      if (
        activeImageModel.backgroundOptions?.includes(background) &&
        background !== 'auto'
      )
        payload.background = background;
      if (
        imageWorkflow === 'edit' &&
        activeImageModel.supportsInputFidelity &&
        inputFidelity !== 'auto'
      )
        payload.input_fidelity = inputFidelity;
      if (activeNegativePrompt && !isGptImage25Model(imageModel))
        payload.extra_fields = { negative_prompt: activeNegativePrompt };
      return payload;
    }

    if (seedanceSelected) {
      return {
        model: videoModel,
        prompt,
        resolution,
        watermark,
        workflow: videoWorkflow,
        ...seedanceSettings(videoWorkflow, size, duration),
      };
    }
    if (happyWanSelected) {
      return {
        model: videoModel,
        prompt: prompt.trim(),
        duration,
        resolution,
        ratio: size,
        audio: happyWanAudio,
        watermark,
      };
    }
    if (magi2Selected) {
      return {
        model: videoModel,
        prompt: prompt.trim(),
        duration,
        resolution: '1080p',
        aspect_ratio: size,
      };
    }
    if (
      videoModel === 'moon-video-2.5-720p' ||
      videoModel === 'moon-video-2.5-480p'
    ) {
      return {
        model: videoModel,
        group: effectiveGroup,
        prompt,
        duration,
        resolution: videoModel === 'moon-video-2.5-720p' ? '720P' : '480P',
        ratio: SIZE_TO_ASPECT_RATIO[size],
      };
    }
    const [width, height] = size.split('x').map((value) => Number(value));
    const payload = {
      model: videoModel,
      group: effectiveGroup,
      prompt,
      duration,
      seconds: String(duration),
      size,
      width,
      height,
      fps,
      response_format: 'url',
      enhance_prompt: enhancePrompt,
      watermark,
      ratio: SIZE_TO_ASPECT_RATIO[size] || undefined,
      resolution:
        activeVideoModel.value === 'seedance-sd2-fast-720p'
          ? '720P'
          : activeVideoModel.resolutions?.includes(resolution)
            ? resolution
            : undefined,
      metadata: {},
    };
    if (seed.trim()) payload.seed = Number(seed);
    if (activeNegativePrompt)
      payload.metadata.negative_prompt = activeNegativePrompt;
    if (
      activeVideoModel.value === 'seedance-2.0-ld-17' ||
      activeVideoModel.officialSeedanceReferences ||
      activeVideoModel.extendedSeedance
    ) {
      if (videoWorkflow !== 'text') {
        payload.references = ['上传的参考素材会在提交时自动填入'];
      }
    } else if (videoWorkflow === 'image') {
      payload.image = '上传的第一张参考图会在提交时自动填入';
      payload.images = ['最多 5 张参考图会在提交时自动填入'];
    } else if (videoWorkflow === 'first-last') {
      payload.image = '上传的第一张首帧 / 参考图会在提交时自动填入';
      payload.images = [
        '最多 5 张首帧 / 参考图会在提交时自动填入',
        '上传的尾帧图片会在提交时自动填入',
      ];
      payload.metadata = {
        ...(payload.metadata || {}),
        last_frame_image: '上传的尾帧图片会在提交时自动填入',
        frames: [
          {
            role: 'first_frame',
            image: '上传的第一张首帧图片会在提交时自动填入',
          },
          { role: 'last_frame', image: '上传的尾帧图片会在提交时自动填入' },
        ],
      };
    }
    return payload;
  }, [
    background,
    compression,
    count,
    customImageSize,
    duration,
    effectiveGroup,
    enhancePrompt,
    format,
    fps,
    happyWanSelected,
    happyWanAudio,
    imageModel,
    imageWorkflow,
    inputFidelity,
    magi2Selected,
    seedanceSelected,
    banana3SpecialSelected,
    mode,
    activeNegativePrompt,
    referenceImageAspectRatio,
    prompt,
    quality,
    aspectRatio,
    resolution,
    seed,
    size,
    videoModel,
    videoWorkflow,
    watermark,
    activeImageModel,
    activeVideoModel,
    imageRatioOptions,
  ]);

  async function cacheMedia(result) {
    if (!result.url) return result;
    if (
      result.kind === 'video' &&
      videoModelConfig(result.model)?.seedance26 &&
      result.url.startsWith('/pg/media/files/u-' + userId + '/')
    ) {
      return { ...result, cachedUrl: result.url, cacheStatus: 'ready' };
    }
    try {
      const res = await sessionAPI.post(
        '/pg/media/cache',
        { url: result.url, kind: result.kind },
        { skipErrorHandler: true },
      );
      if (res.data?.success && res.data?.data?.url) {
        return {
          ...result,
          cachedUrl: res.data.data.url,
          displayUrl: res.data.data.url,
          cacheStatus: 'ready',
        };
      }
      return {
        ...result,
        cacheStatus: 'failed',
        cacheMessage: res.data?.message || t('临时下载缓存失败。'),
      };
    } catch (error) {
      return {
        ...result,
        cacheStatus: 'failed',
        cacheMessage:
          error?.response?.data?.message ||
          error.message ||
          t('临时下载缓存失败。'),
      };
    }
  }

  async function cacheReferenceMedia(reference, mediaType, role, index) {
    let file = referenceFileOf(reference);
    if (mediaType === 'image') {
      const policy = await loadMediaUploadPolicy(
        videoModel,
        `video_${videoWorkflow}`,
      );
      const prepared = await prepareImagesForUpload([file], policy);
      file = prepared.files[0];
      if (prepared.compressed.length > 0) {
        Toast.info(
          t('{{name}} 已从 {{before}} 自动压缩到 {{after}}。', {
            name: referenceFileOf(reference).name || t('参考图'),
            before: mediaBytesLabel(referenceFileOf(reference).size),
            after: mediaBytesLabel(file.size),
          }),
        );
      }
    }
    const uploaded = await uploadMediaFile(sessionAPI, file, {
      kind: mediaType,
      model: videoModel,
      workflow: `video_${videoWorkflow}`,
      role,
      metadata: {
        media_type: mediaType,
        reference_role: role,
        reference_index: index + 1,
        reference_alias: reference?.alias || '',
        source: 'video_input',
      },
    });
    return toAbsoluteMediaURL(
      uploaded.upstream_url || uploaded.public_url || uploaded.url,
    );
  }

  async function cacheReversePromptImage(file) {
    const policy = await loadMediaUploadPolicy(
      REVERSE_PROMPT_MODEL,
      'reverse_prompt',
    );
    const prepared = await prepareImagesForUpload([file], policy);
    const uploadFile = prepared.files[0];
    if (prepared.compressed.length > 0) {
      Toast.info(
        t('超大参考图已从 {{name}} 自动压缩到 {{before}}，正在上传媒体存储。', {
          name: mediaBytesLabel(file.size),
          before: mediaBytesLabel(uploadFile.size),
        }),
      );
    }
    const uploaded = await uploadMediaFile(sessionAPI, uploadFile, {
      kind: 'image',
      model: REVERSE_PROMPT_MODEL,
      workflow: 'reverse_prompt',
      role: 'reverse_prompt',
      metadata: {
        reference_role: 'reverse_prompt',
        public_reference_reason: 'reverse_prompt_upstream_url',
        source: 'reverse_prompt',
        target_model: imageModel,
      },
    });
    return toAbsoluteMediaURL(
      uploaded.upstream_url || uploaded.public_url || uploaded.url,
    );
  }

  async function reverseImagePrompt() {
    if (!reverseAllowed)
      return Toast.error(t('当前用户分组暂未开放图像反推模型。'));
    const validationError = validateReversePromptImage(reversePromptFile);
    if (validationError) {
      Toast.error(validationError);
      return;
    }

    let useReferenceImage = await askReversePromptReferenceMode();
    if (useReferenceImage && !activeImageModel.edit) {
      Toast.warning(t('当前模型不支持参考图输入，已按文生图提示词处理。'));
      useReferenceImage = false;
    }

    setMode('image');
    setImageWorkflow(useReferenceImage ? 'edit' : 'generate');
    if (useReferenceImage) addReversePromptFileAsReference(reversePromptFile);
    setReversePromptRunning(true);
    setReversePromptMessage(t('正在上传图片并调用图像识别模型...'));
    try {
      const imageUrl = await cacheReversePromptImage(reversePromptFile);
      setReversePromptMessage(t('图片已上传，正在反推两套可生成提示词...'));
      const res = await sessionAPI.post(
        '/pg/chat/completions',
        {
          model: REVERSE_PROMPT_MODEL,
          group: reversePromptGroup,
          stream: false,
          temperature: 0.2,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `${REVERSE_PROMPT_INSTRUCTION}\n\n目标生成模型：${activeImageModel.label || imageModel}。`,
                },
                {
                  type: 'image_url',
                  image_url: { url: imageUrl },
                },
              ],
            },
          ],
        },
        { skipErrorHandler: true, timeout: 180000 },
      );
      if (res.data?.error?.message) throw new Error(res.data.error.message);
      const parsedPrompt = parseReversePromptResult(res.data);
      const nextPrompt = useReferenceImage
        ? parsedPrompt.referencePrompt
        : parsedPrompt.textPrompt;
      if (!nextPrompt) throw new Error(t('反推结果为空，请换一张图片重试。'));
      setReversePromptText(nextPrompt);
      handlePromptChange(nextPrompt);
      setReversePromptMessage(
        useReferenceImage
          ? t('已生成参考图模式提示词，并自动加入下方参考图。')
          : t('已生成文生图模式提示词，并写入画面描述。'),
      );
      Toast.success(t('图像提示词已反推'));
    } catch (error) {
      const message = userFacingReversePromptError(error);
      setReversePromptMessage(message);
      Toast.error(message);
    } finally {
      setReversePromptRunning(false);
    }
  }

  function applyReversePrompt() {
    const nextPrompt = reversePromptText.trim();
    if (!nextPrompt) {
      Toast.warning(t('暂无可套用的反推提示词。'));
      return;
    }
    setMode('image');
    handlePromptChange(nextPrompt);
    Toast.success(t('已套用反推提示词'));
  }

  async function buildSeedancePayload(options) {
    const items = visibleReferenceFiles.map((item) => ({
      file: referenceFileOf(item),
      alias: item.alias,
      mediaType: referenceMediaTypeOf(item),
      role:
        videoWorkflow === 'first-last'
          ? 'first_frame'
          : 'reference_' + referenceMediaTypeOf(item),
    }));
    if (visibleLastFrameFile)
      items.push({
        file: visibleLastFrameFile,
        mediaType: 'image',
        role: 'last_frame',
      });
    if (!items.length) return seedanceRequest(options, []);
    await checkSeedanceDurations(items, videoWorkflow);
    const workflow = 'video_' + videoWorkflow;
    const policy = await loadMediaUploadPolicy(videoModel, workflow);
    const remaining =
      Math.min(policy.max_total_bytes, policy.global_total_bytes) -
      items.reduce(
        (bytes, item) =>
          bytes + (item.mediaType === 'image' ? 0 : item.file.size),
        0,
      );
    const images = items.filter((item) => item.mediaType === 'image');
    if (remaining < 0 || (!remaining && images.length))
      throw new Error(t('素材总量超限，请减少参考素材。'));
    const prepared = await prepareImagesForUpload(
      images.map((i) => i.file),
      { ...policy, max_total_bytes: remaining },
    );
    images.forEach((item, i) => {
      item.file = prepared.files[i];
    });
    if (prepared.compressed.length)
      Toast.info(
        t('已按上传限制压缩 {{amount}} 张参考图。', {
          amount: prepared.compressed.length,
        }),
      );
    // Limit simultaneous uploads while retaining the order shown in the composer.
    for (let offset = 0; offset < items.length; offset += 3) {
      await Promise.all(
        items.slice(offset, offset + 3).map(async (item, i) => {
          const media = await uploadMediaFile(sessionAPI, item.file, {
            kind: item.mediaType,
            model: videoModel,
            workflow,
            role: item.role,
            metadata: {
              reference_index: offset + i + 1,
              reference_role: item.role,
              media_type: item.mediaType,
            },
          });
          item.url = toAbsoluteMediaURL(
            media.upstream_url || media.public_url || '',
          );
          if (!item.url.startsWith('https://'))
            throw new Error(t('未取得可用的素材链接，请重新上传。'));
        }),
      );
    }
    return seedanceRequest(options, items);
  }

  async function applyVideoReferences(payload) {
    if (magi2Selected) {
      const reference = visibleReferenceFiles.find(
        (item) => referenceMediaTypeOf(item) === 'image',
      );
      if (!reference) throw new Error(t('MAGI-2 需要上传一张参考图。'));
      const url = await cacheReferenceMedia(
        reference,
        'image',
        'reference_image',
        0,
      );
      return { ...payload, ref: [{ type: 'image', url }] };
    }
    if (videoWorkflow !== 'image' && videoWorkflow !== 'first-last')
      return payload;

    const isOfficialReferencesModel =
      isOfficialSeedanceReferenceModel(videoModel) ||
      isExtendedSeedanceVideoModel(videoModel);
    const imageReferenceItems = visibleReferenceFiles.filter(
      (item) => referenceMediaTypeOf(item) === 'image',
    );
    const referenceItemsForModel =
      videoWorkflow === 'first-last'
        ? imageReferenceItems.slice(0, 1)
        : videoModel === 'seedance-sd2-fast-720p'
          ? imageReferenceItems
          : visibleReferenceFiles;
    const limitedReferenceItems = isOfficialReferencesModel
      ? filterReferenceItemsByPolicy(referenceItemsForModel, videoRefPolicy)
      : referenceItemsForModel;
    const orderedReferenceItems = isOfficialReferencesModel
      ? orderedReferencesForPrompt(payload.prompt || '', limitedReferenceItems)
      : limitedReferenceItems;

    const references = await Promise.all(
      orderedReferenceItems.map(async (item, index) => {
        const mediaType = isOfficialReferencesModel
          ? referenceMediaTypeOf(item)
          : 'image';
        const role =
          mediaType === 'video'
            ? 'reference_video'
            : mediaType === 'audio'
              ? 'reference_audio'
              : videoWorkflow === 'first-last' && index === 0
                ? 'first_frame'
                : 'reference_image';
        return {
          mediaType,
          role,
          alias: item.alias || `${referenceAliasPrefix(mediaType)}${index + 1}`,
          url: await cacheReferenceMedia(item, mediaType, role, index),
        };
      }),
    );
    if (videoWorkflow === 'first-last' && visibleLastFrameFile) {
      references.push({
        mediaType: 'image',
        role: 'last_frame',
        alias: `尾帧${references.length + 1}`,
        url: await cacheReferenceMedia(
          visibleLastFrameFile,
          'image',
          'last_frame',
          references.length,
        ),
      });
    }
    if (references.length === 0) return payload;
    if (happyWanSelected) {
      if (videoWorkflow === 'first-last') {
        const frames = Object.fromEntries(
          references.map(({ role, url }) => [role, url]),
        );
        return { ...payload, ...frames };
      }
      return {
        ...payload,
        reference_images: references.map((item) => item.url),
      };
    }

    if (isOfficialReferencesModel) {
      const shouldForwardReferenceAliases = !activeVideoModel.extendedSeedance;
      const officialReferences = references
        .filter((item) => ['image', 'video', 'audio'].includes(item.mediaType))
        .map((item) => ({
          media_type: item.mediaType,
          role: item.role,
          url: item.url,
          ...(shouldForwardReferenceAliases ? { alias: item.alias } : {}),
        }));
      const referenceAliases = shouldForwardReferenceAliases
        ? officialReferences.map((item) => item.alias).filter(Boolean)
        : [];
      return {
        ...payload,
        references: officialReferences,
        prompt:
          videoModel === 'moon-video-2.5-720p' ||
          videoModel === 'moon-video-2.5-480p'
            ? payload.prompt || ''
            : shouldForwardReferenceAliases
              ? promptWithReferenceAliases(
                  payload.prompt || '',
                  referenceAliases,
                )
              : payload.prompt || '',
        metadata: {
          ...(payload.metadata || {}),
          ...(shouldForwardReferenceAliases
            ? {
                reference_aliases: referenceAliases,
                reference_mentions: sortedReferenceMentions(
                  payload.prompt || '',
                  orderedReferenceItems,
                ).map((item) => item.alias),
              }
            : {}),
        },
      };
    }

    const metadata = {
      ...(payload.metadata || {}),
      content: references.map((item) => ({
        type: 'image_url',
        image_url: { url: item.url },
        role: item.role,
      })),
      frames: references.map((item) => ({
        role: item.role,
        image: item.url,
      })),
      image_reference_count: references.length,
    };
    if (videoWorkflow === 'first-last') {
      metadata.last_frame_image = references[references.length - 1]?.url;
    }

    return {
      ...payload,
      prompt: promptWithReferenceImages(
        payload.prompt || '',
        references.length,
      ),
      image: references[0].url,
      images: references.map((item) => item.url),
      metadata,
    };
  }

  async function submitImage() {
    let response;
    const lockedEditModel =
      imageWorkflow === 'edit' ? imageEditModelLockRef.current : '';
    if (lockedEditModel && !isImageModelAllowed(lockedEditModel)) {
      imageEditModelLockRef.current = '';
      throw new Error(t('原结果模型当前不可用，请先手动选择可用模型。'));
    }
    const submittedModel =
      lockedEditModel || requestPayload.model || imageModel;
    let automaticEditAspectRatio = '';
    if (
      imageWorkflow === 'edit' &&
      aspectRatio === 'auto' &&
      !banana3Selected &&
      !flux31Selected &&
      resolution !== 'custom'
    ) {
      const imageReference = visibleReferenceFiles[0];
      let detectedRatio = '';
      if (imageReference) {
        try {
          detectedRatio = await imageAspectRatioFromFile(
            referenceFileOf(imageReference),
          );
        } catch {
          detectedRatio = '';
        }
      }
      const supportedRatios = activeImageModel.aspectRatios?.length
        ? activeImageModel.aspectRatios
        : activeImageModel.sizes || [];
      automaticEditAspectRatio = closestSupportedImageAspectRatio(
        detectedRatio,
        supportedRatios,
      );
      if (!automaticEditAspectRatio) {
        throw new Error(t('无法识别参考图比例，请重新上传图片后再试。'));
      }
    }
    const effectiveRequestPayload = (() => {
      const basePayload =
        lockedEditModel && lockedEditModel !== requestPayload.model
          ? { ...requestPayload, model: lockedEditModel }
          : requestPayload;
      if (isSpecialImageModel(submittedModel)) {
        return specialImageRequest(
          basePayload,
          gptImage2SizeFor(
            automaticEditAspectRatio || aspectRatio,
            resolution,
            customImageSize,
          ),
        );
      }
      if (!automaticEditAspectRatio) return basePayload;

      const payload = { ...basePayload };
      if (isFlexibleGptImageSizeModel(payload.model)) {
        payload.size = flexibleGptImageSizeFor(
          payload.model,
          automaticEditAspectRatio,
          resolution,
          customImageSize,
        );
      } else if (
        isGeminiImageModel(payload.model) &&
        isGoogleImageEditModel(payload.model)
      ) {
        payload.aspect_ratio = automaticEditAspectRatio;
        payload.size = googleImageEditSizeFor(
          automaticEditAspectRatio,
          resolution,
          payload.model,
        );
      } else {
        payload.aspect_ratio = automaticEditAspectRatio;
      }
      return payload;
    })();
    const submittedPrompt = firstPromptText(
      effectiveRequestPayload.prompt,
      prompt,
    );
    const submittedModelLabel =
      imageModelConfig(submittedModel)?.label ||
      activeImageModel.label ||
      submittedModel;
    if (
      promptCharacterCount(effectiveRequestPayload.prompt) >
      MEDIA_PROMPT_MAX_LENGTH
    ) {
      throw new Error(promptLengthError(MEDIA_PROMPT_MAX_LENGTH));
    }
    if (imageWorkflow === 'edit') {
      const policy = await loadMediaUploadPolicy(submittedModel, 'image_edit');
      const sourceFiles = visibleReferenceFiles.map(referenceFileOf);
      const activeMask = imageMaskSupported(submittedModel)
        ? visibleMaskFile
        : null;
      const filesWithMask = activeMask
        ? [...sourceFiles, activeMask]
        : sourceFiles;
      setTaskMessage(
        t(
          '正在按 {{submittedModelLabel}} 的供应商限制检查图片；超大图片会自动压缩后上传。',
          { submittedModelLabel },
        ),
      );
      const prepared = await prepareImagesForUpload(
        filesWithMask,
        policy,
        activeMask ? filesWithMask.length - 1 : -1,
      );
      if (prepared.compressed.length > 0) {
        const before = prepared.compressed.reduce(
          (sum, item) => sum + Number(item.originalBytes || 0),
          0,
        );
        const after = prepared.compressed.reduce(
          (sum, item) => sum + Number(item.file?.size || 0),
          0,
        );
        Toast.info(
          t(
            '已按模型限制自动压缩 {{amount}} 张图片：{{before}} → {{after}}。',
            {
              amount: prepared.compressed.length,
              before: mediaBytesLabel(before),
              after: mediaBytesLabel(after),
            },
          ),
        );
      }
      setTaskMessage(t('图片正在上传媒体存储；生成请求只会提交 URL。'));
      const preparedReferences = prepared.files.slice(0, sourceFiles.length);
      const uploadedReferences = await Promise.all(
        preparedReferences.map((file, index) =>
          uploadMediaFile(sessionAPI, file, {
            kind: 'image',
            model: submittedModel,
            workflow: 'image_edit',
            role: 'edit_source',
            metadata: {
              reference_role: 'edit_source',
              reference_index: index + 1,
              source: 'image_edit',
            },
          }),
        ),
      );
      let uploadedMask = null;
      if (activeMask) {
        uploadedMask = await uploadMediaFile(
          sessionAPI,
          prepared.files[prepared.files.length - 1],
          {
            kind: 'image',
            model: submittedModel,
            workflow: 'image_edit',
            role: 'mask',
            metadata: { reference_role: 'mask', source: 'image_edit' },
          },
        );
      }
      const storedRequest = {
        ...effectiveRequestPayload,
        image_urls: uploadedReferences.map((item) => item.url),
        ...(uploadedMask?.url ? { mask_url: uploadedMask.url } : {}),
      };
      response = await sessionAPI.post(
        '/pg/images/tasks/edits',
        storedRequest,
        {
          skipErrorHandler: true,
          timeout: IMAGE_REQUEST_TIMEOUT_MS,
        },
      );
    } else {
      response = await sessionAPI.post(
        '/pg/images/tasks/generations',
        effectiveRequestPayload,
        {
          skipErrorHandler: true,
          timeout: IMAGE_REQUEST_TIMEOUT_MS,
        },
      );
    }
    await finishImageSubmission(
      response,
      submittedPrompt,
      submittedModel,
      submittedModelLabel,
    );
  }

  async function submitSeedream(form, files) {
    if (!seedreamAllowed) throw new Error(t('当前账号暂未开通此模型。'));
    if (staleBuild) throw new Error(t('工坊已更新，请刷新页面后再提交。'));
    setSubmitting(true);
    setSubmitStartedAt(Date.now());
    setTaskMessage(files.length ? t('正在上传参考图片…') : t('正在提交任务…'));
    try {
      const urls = [];
      for (const [index, file] of files.entries()) {
        const upload = await uploadMediaFile(sessionAPI, file, {
          kind: 'image',
          model: SEEDREAM_MODEL,
          workflow: 'image_edit',
          role: 'edit_source',
          metadata: { reference_index: index + 1 },
        });
        const publicURL = upload.upstream_url || upload.public_url;
        if (!publicURL)
          throw new Error(t('这张参考图暂时无法供模型读取，请稍后重试。'));
        urls.push(toAbsoluteMediaURL(publicURL));
      }
      const body = { ...buildSeedreamRequest(form, urls), group: defaultGroup };
      const response = await sessionAPI.post(
        '/pg/images/tasks/generations',
        body,
        {
          skipErrorHandler: true,
          timeout: IMAGE_REQUEST_TIMEOUT_MS,
        },
      );
      await finishImageSubmission(
        response,
        body.prompt || '',
        SEEDREAM_MODEL,
        t('豆包绘图 5.5'),
      );
    } catch (error) {
      throw new Error(userFacingGenerationError(generationErrorMessage(error)));
    } finally {
      setSubmitting(false);
      setSubmitStartedAt(null);
      setTaskMessage('');
    }
  }

  async function finishImageSubmission(
    response,
    submittedPrompt,
    submittedModel,
    submittedModelLabel,
  ) {
    const payload = response.data;
    if (payload?.error?.message) throw new Error(payload.error.message);
    if (!payload?.success)
      throw new Error(payload?.message || t('图像任务提交失败。'));
    const taskId = getImageTaskId(payload);
    if (!taskId) throw new Error(t('图像任务提交成功但没有返回任务 ID。'));
    setImageTaskLookup(taskId);
    setTaskMessage(
      t('图像任务已提交：{{taskId}}，正在等待持久化结果...', { taskId }),
    );
    upsertLiveQueueTask({
      id: taskId,
      title: t('图片生成中'),
      kind: 'image',
      model: submittedModelLabel,
      status: 'running',
      statusText: t('生成中'),
      progress: 3,
      createdAt: Date.now(),
      message: t('图像任务已提交：{{taskId}}', { taskId }),
    });
    let result;
    try {
      result = await pollImageTask(
        taskId,
        submittedPrompt,
        submittedModel,
        submittedModelLabel,
      );
    } catch (error) {
      upsertLiveQueueTask({
        id: taskId,
        title: t('图片生成失败'),
        kind: 'image',
        model: submittedModelLabel,
        status: 'failed',
        statusText: t('失败'),
        progress: 100,
        message: generationErrorMessage(error),
      });
      throw error;
    }
    if (!result) return;
    removeLiveQueueTask(taskId);
    setResults((prev) => [result, ...prev]);
    inspectResult(result);
    Toast.success(t('图像已生成，请立即下载保存。'));
  }

  async function pollImageTask(
    taskId,
    submittedPrompt = '',
    submittedModel = '',
    submittedModelLabel = '',
  ) {
    const startedAt = Date.now();
    const deadline = Date.now() + 30 * 60 * 1000;
    let longWaitNotified = false;
    let veryLongWaitNotified = false;
    while (Date.now() < deadline) {
      if (pollingCancelledRef.current) return null;
      const elapsedMs = Date.now() - startedAt;
      try {
        const res = await API.get(
          `/pg/images/tasks/${encodeURIComponent(taskId)}`,
          {
            skipErrorHandler: true,
            disableDuplicate: true,
            timeout: IMAGE_POLL_REQUEST_TIMEOUT_MS,
          },
        );
        if (res.data?.error?.message) throw new Error(res.data.error.message);
        if (!res.data?.success || !res.data?.data) {
          throw new Error(res.data?.message || t('图像任务查询失败。'));
        }
        const status = getImageTaskStatus(res.data);
        const progress = getImageTaskProgress(res.data);
        if (!longWaitNotified && elapsedMs >= IMAGE_LONG_WAIT_MS) {
          longWaitNotified = true;
          Toast.info(t(IMAGE_LONG_WAIT_MESSAGE));
        }
        if (!veryLongWaitNotified && elapsedMs >= IMAGE_VERY_LONG_WAIT_MS) {
          veryLongWaitNotified = true;
          Toast.info(t(IMAGE_VERY_LONG_WAIT_MESSAGE));
        }
        let waitSuffix = '';
        if (elapsedMs >= IMAGE_VERY_LONG_WAIT_MS) {
          waitSuffix = t('，已进入长尾等待，后台仍会继续保留结果');
        } else if (elapsedMs >= IMAGE_LONG_WAIT_MS) {
          waitSuffix = t('，生成耗时较长，请继续等待或稍后用任务 ID 查询');
        }
        const nextMessage = t(
          '图像任务 {{taskId}}：{{status}}，进度 {{progress}}%{{waitSuffix}}',
          { taskId: res.data.data.task_id, status, progress, waitSuffix },
        );
        setTaskMessage(nextMessage);
        upsertLiveQueueTask({
          id: taskId,
          title: t('图片生成中'),
          kind: 'image',
          status: status === 'completed' ? 'running' : status || 'running',
          statusText:
            status === 'completed' ? t('回收结果') : status || t('生成中'),
          progress,
          message: nextMessage,
        });
        if (status === 'unknown') {
          const message =
            res.data.data.public_message ||
            t('受理结果待确认，请保留任务 ID。');
          upsertLiveQueueTask({
            id: taskId,
            title: t('图像任务待确认'),
            kind: 'image',
            status: 'processing',
            statusText: t('待确认'),
            progress,
            message,
          });
          Toast.info(message);
          return null;
        }
        if (status === 'completed') {
          const result = imageTaskToResult(
            res.data.data,
            submittedPrompt,
            submittedModel,
            submittedModelLabel,
          );
          if (result) return result;
          throw new Error(t('图像任务完成但没有返回持久化图片。'));
        }
        if (status === 'failed') {
          upsertLiveQueueTask({
            id: taskId,
            title: t('图片生成失败'),
            kind: 'image',
            status: 'failed',
            statusText: t('失败'),
            progress: 100,
            message:
              res.data.data.fail_reason ||
              res.data.data.data?.error ||
              t('图像任务失败。'),
          });
          throw createTerminalImageTaskError(
            res.data.data.fail_reason ||
              res.data.data.data?.error ||
              t('图像任务失败。'),
          );
        }
      } catch (error) {
        if (error?.imageTaskTerminal) throw error;
        if (!isTransientImagePollError(error)) throw error;
        let waitSuffix = t('，页面会继续查询，不会中断后台生成任务');
        if (!longWaitNotified && elapsedMs >= IMAGE_LONG_WAIT_MS) {
          longWaitNotified = true;
          Toast.info(t(IMAGE_LONG_WAIT_MESSAGE));
        }
        if (elapsedMs >= IMAGE_VERY_LONG_WAIT_MS) {
          waitSuffix = t('，后台仍会保留结果，可稍后用任务 ID 查询');
          if (!veryLongWaitNotified) {
            veryLongWaitNotified = true;
            Toast.info(t(IMAGE_VERY_LONG_WAIT_MESSAGE));
          }
        }
        const nextMessage = t(
          '图像任务 {{taskId}} 查询暂时失败：{{reason}}{{waitSuffix}}',
          { taskId, reason: imagePollErrorMessage(error), waitSuffix },
        );
        setTaskMessage(nextMessage);
        upsertLiveQueueTask({
          id: taskId,
          title: t('图片生成中'),
          kind: 'image',
          status: 'running',
          statusText: t('轮询中'),
          progress: parseProgressPercent(nextMessage),
          message: nextMessage,
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    throw new Error(t('图像生成等待超时，请稍后用任务 ID 查询结果。'));
  }

  async function lookupImageTask() {
    const taskId = imageTaskLookup.trim();
    if (!taskId) {
      Toast.error(t('请输入任务 ID。'));
      return;
    }
    setSubmitting(true);
    setTaskMessage(t('正在查询图像任务：{{taskId}}', { taskId }));
    try {
      const res = await API.get(
        `/pg/images/tasks/${encodeURIComponent(taskId)}`,
        {
          skipErrorHandler: true,
          disableDuplicate: true,
        },
      );
      if (res.data?.error?.message) throw new Error(res.data.error.message);
      if (!res.data?.success || !res.data?.data) {
        throw new Error(res.data?.message || t('图像任务查询失败。'));
      }
      const status = getImageTaskStatus(res.data);
      if (status === 'completed') {
        const result = imageTaskToResult(res.data.data);
        if (!result) throw new Error(t('图像任务完成但没有返回持久化图片。'));
        delete removedResults.current[result.id];
        setResults((prev) => [
          result,
          ...prev.filter((item) => item.id !== result.id),
        ]);
        inspectResult(result);
        Toast.success(t('已找到图像任务结果。'));
        return;
      }
      if (status === 'failed') {
        throw new Error(
          res.data.data.fail_reason ||
            res.data.data.data?.error ||
            t('图像任务失败。'),
        );
      }
      Toast.info(t('图像任务仍在处理中：{{status}}', { status }));
    } catch (error) {
      Toast.error(userFacingGenerationError(generationErrorMessage(error)));
    } finally {
      setSubmitting(false);
      setTaskMessage('');
    }
  }

  async function pollVideo(taskId, submittedOutputSpec) {
    const startedAt = Date.now();
    const deadline = startedAt + VIDEO_MAX_PAGE_POLL_MS;
    let longWaitNotified = false;
    let backgroundNotified = false;
    setVideoPolling(true);
    while (Date.now() < deadline) {
      if (pollingCancelledRef.current) return null;
      try {
        const res = await API.get(`/pg/videos/${encodeURIComponent(taskId)}`, {
          skipErrorHandler: true,
          disableDuplicate: true,
        });
        const status = getVideoStatus(res.data);
        const progress = getVideoProgress(res.data);
        const url = extractVideoURL(res.data);
        const elapsedMs = Date.now() - startedAt;
        let waitSuffix = '';
        if (!longWaitNotified && elapsedMs >= VIDEO_LONG_WAIT_MS) {
          Toast.info(
            t(
              '视频任务仍在生成中，请不要重复提交，完成后会自动回写日志和媒体工坊。',
            ),
          );
          longWaitNotified = true;
        }
        if (elapsedMs >= VIDEO_BACKGROUND_WAIT_MS) {
          waitSuffix = t(
            '，已转入长时间后台轮询，生成完成后会回写日志和媒体工坊',
          );
          if (!backgroundNotified) {
            Toast.info(
              t(
                '视频任务耗时较长，页面将低频轮询；请稍后在日志或媒体工坊查看结果。',
              ),
            );
            backgroundNotified = true;
          }
        }
        const nextMessage = t(
          '视频任务 {{status}}，进度 {{progress}}%{{waitSuffix}}',
          { status, progress, waitSuffix },
        );
        setTaskMessage(nextMessage);
        upsertLiveQueueTask({
          id: taskId,
          title: t('视频生成中'),
          kind: 'video',
          model: activeVideoModel.label,
          status: status === 'completed' ? 'polling' : status || 'polling',
          statusText:
            status === 'completed' ? t('回收结果') : status || t('轮询中'),
          progress,
          message: nextMessage,
        });
        if (url)
          return createVideoResult(
            res.data,
            url,
            taskId,
            videoModel,
            activeVideoModel.label,
            submittedOutputSpec,
          );
        if (status === 'failed') {
          upsertLiveQueueTask({
            id: taskId,
            title: t('视频生成失败'),
            kind: 'video',
            model: activeVideoModel.label,
            status: 'failed',
            statusText: t('失败'),
            progress: 100,
            message: extractVideoFailureReason(res.data) || t('视频任务失败。'),
          });
          throw new Error(
            extractVideoFailureReason(res.data) || t('视频任务失败。'),
          );
        }
        if (status === 'completed') {
          throw new Error(t('视频完成但没有返回视频地址。'));
        }
      } catch (error) {
        if (!isTransientVideoPollError(error)) throw error;
        const elapsedMs = Date.now() - startedAt;
        let waitSuffix = t('，页面会继续轮询，不会中断生成任务');
        if (!longWaitNotified && elapsedMs >= VIDEO_LONG_WAIT_MS) {
          Toast.info(
            t(
              '视频任务仍在生成中，请不要重复提交，完成后会自动回写日志和媒体工坊。',
            ),
          );
          longWaitNotified = true;
        }
        if (elapsedMs >= VIDEO_BACKGROUND_WAIT_MS) {
          waitSuffix = t(
            '，已转入长时间后台轮询，生成完成后会回写日志和媒体工坊',
          );
          if (!backgroundNotified) {
            Toast.info(
              t(
                '视频任务耗时较长，页面将低频轮询；请稍后在日志或媒体工坊查看结果。',
              ),
            );
            backgroundNotified = true;
          }
        }
        const nextMessage = t(
          '视频任务查询暂时失败：{{reason}}{{waitSuffix}}',
          { reason: videoPollErrorMessage(error), waitSuffix },
        );
        setTaskMessage(nextMessage);
        upsertLiveQueueTask({
          id: taskId,
          title: t('视频生成中'),
          kind: 'video',
          model: activeVideoModel.label,
          status: 'polling',
          statusText: t('轮询中'),
          progress: parseProgressPercent(nextMessage),
          message: nextMessage,
        });
      }
      const elapsedMs = Date.now() - startedAt;
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          elapsedMs >= VIDEO_BACKGROUND_WAIT_MS
            ? VIDEO_BACKGROUND_POLL_INTERVAL_MS
            : VIDEO_POLL_INTERVAL_MS,
        ),
      );
    }
    return null;
  }

  async function submitVideo() {
    let payload;
    if (seedanceSelected) {
      payload = await buildSeedancePayload(requestPayload);
    } else if (videoModel === 'grok-video-1.5-1080p') {
      const reference = visibleReferenceFiles.find(
        (item) => referenceMediaTypeOf(item) === 'image',
      );
      const file = referenceFileOf(reference);
      if (!file) throw new Error(t('图生视频需要上传一张参考图片。'));
      const imageUrl = await cacheReferenceMedia(
        reference,
        'image',
        'reference_image',
        0,
      );
      payload = {
        model: videoModel,
        prompt: prompt.trim(),
        image: { url: imageUrl },
        resolution: '1080p',
        duration,
      };
    } else if (videoModel === 'grok-video-1.5') {
      payload = new FormData();
      payload.set('model', videoModel);
      payload.set('prompt', prompt.trim());
      payload.set('seconds', String(duration));
      payload.set('size', size);
      if (videoWorkflow === 'image') {
        const reference = visibleReferenceFiles.find(
          (item) => referenceMediaTypeOf(item) === 'image',
        );
        const file = referenceFileOf(reference);
        if (!file) throw new Error(t('图生视频需要上传一张参考图片。'));
        payload.set('input_reference', file);
      }
    } else {
      payload = await applyVideoReferences({ ...requestPayload });
    }
    const submittedPrompt =
      payload instanceof FormData
        ? payload.get('prompt')
        : seedanceSelected
          ? prompt
          : payload.prompt;
    const promptLimit =
      activeVideoModel.promptMaxLength || MEDIA_PROMPT_MAX_LENGTH;
    if (promptCharacterCount(submittedPrompt) > promptLimit) {
      throw new Error(promptLengthError(promptLimit));
    }
    const res = await sessionAPI.post('/pg/videos', payload, {
      skipErrorHandler: true,
    });
    if (res.data?.error?.message) throw new Error(res.data.error.message);
    const directUrl = seedanceSelected ? null : extractVideoURL(res.data);
    if (directUrl) {
      const result = createVideoResult(
        res.data,
        directUrl,
        '',
        videoModel,
        activeVideoModel.label,
        outputSpec,
      );
      const cached = await cacheMedia(result);
      setResults((prev) => [cached, ...prev]);
      inspectResult(cached);
      Toast.success(t('视频已生成，请立即下载保存。'));
      return;
    }
    const taskId = getVideoTaskId(res.data);
    if (!taskId) throw new Error(t('视频任务提交成功但没有返回任务 ID。'));
    setActiveVideoTask({
      taskId,
      model: activeVideoModel.label,
      workflow: workflowLabel,
      spec: outputSpec,
    });
    setVideoPolling(true);
    setTaskMessage(
      t('视频任务已提交：{{taskId}}，页面保持打开时会后台自动轮询结果。', {
        taskId,
      }),
    );
    upsertLiveQueueTask({
      id: taskId,
      title: t('视频生成中'),
      kind: 'video',
      model: activeVideoModel.label,
      status: 'polling',
      statusText: t('轮询中'),
      progress: 3,
      createdAt: Date.now(),
      message: t('视频任务已提交：{{taskId}}', { taskId }),
    });
    Toast.info(
      seedanceSelected
        ? {
            id: 'mp-seedance26-status',
            content: t('视频已提交，可在作品区查看进度。'),
            duration: 2,
          }
        : t('视频任务已进入后台轮询，可以继续修改提示词或参数。'),
    );
    window.setTimeout(async () => {
      let keepTaskMessage = false;
      try {
        const result = await pollVideo(taskId, outputSpec);
        if (!result) {
          Toast.info(
            t(
              '页面轮询已暂停，任务仍在后台继续生成，完成后会写入日志和媒体工坊。',
            ),
          );
          setTaskMessage(
            t(
              '视频任务 {{taskId}} 已转入后台生成，完成后可在任务日志和媒体工坊查看。',
              { taskId },
            ),
          );
          keepTaskMessage = true;
          return;
        }
        const cached = await cacheMedia(result);
        removeLiveQueueTask(taskId);
        setResults((prev) => [cached, ...prev]);
        inspectResult(cached);
        const message = t('视频已生成，请立即下载保存。');
        Toast.success(
          seedanceSelected
            ? { id: 'mp-seedance26-status', content: message, duration: 2 }
            : message,
        );
      } catch (error) {
        upsertLiveQueueTask({
          id: taskId,
          title: t('视频生成失败'),
          kind: 'video',
          model: activeVideoModel.label,
          status: 'failed',
          statusText: t('失败'),
          progress: 100,
          message: generationErrorMessage(error),
        });
        Toast.error(userFacingGenerationError(generationErrorMessage(error)));
        setTaskMessage(
          t('视频任务 {{taskId}} 后台轮询结束：{{reason}}', {
            taskId,
            reason: generationErrorMessage(error),
          }),
        );
        keepTaskMessage = true;
      } finally {
        setVideoPolling(false);
        setActiveVideoTask(null);
        if (!keepTaskMessage) {
          setTaskMessage('');
        }
        setSubmitStartedAt(null);
      }
    }, 0);
  }

  async function handleSubmit() {
    if (staleBuild)
      return Toast.warning(t('媒体工坊已更新，请刷新页面后再生成。'));
    if (submitting) return;
    if (!modelAllowed) return Toast.error(t('当前用户分组暂未开放这个模型。'));
    if (
      mode === 'image' &&
      !imageModelSupportsWorkflow(activeImageModel, imageWorkflow)
    ) {
      return Toast.warning(
        t('当前模型仅支持文生图，请切换到文生图或更换支持图片编辑的模型。'),
      );
    }
    if (banana3EightKSubmitError) return Toast.error(banana3EightKSubmitError);
    if (
      !prompt.trim() &&
      !(
        seedanceSelected &&
        ['image', 'first-last', 'auto'].includes(videoWorkflow)
      )
    )
      return Toast.error(t('请先写一句你想生成什么。'));
    if (seedanceSelected && !seedanceCost)
      return Toast.error(t('请重新选择画幅和清晰度。'));
    if (promptOverLimit) return Toast.error(promptLengthError(promptLimit));
    if (customSizeError) return Toast.error(customSizeError);
    if (banana3Selected && !banana3Price)
      return Toast.error(t('当前分辨率尚未开放。'));
    if (
      mode === 'image' &&
      !banana3Selected &&
      activeImageModel.backgroundOptions?.includes('transparent') &&
      background === 'transparent' &&
      format !== 'png' &&
      format !== 'webp'
    ) {
      return Toast.error(t('透明背景仅支持 PNG 或 WebP 输出格式。'));
    }
    if (
      mode === 'image' &&
      imageWorkflow === 'edit' &&
      visibleReferenceFiles.length === 0
    )
      return Toast.error(t('图像修改需要先上传参考图。'));
    if (mode === 'video' && videoWorkflow !== 'text') {
      const counts = videoReferenceCounts(visibleReferenceFiles);
      if (
        seedanceSelected &&
        ['edit', 'extend'].includes(videoWorkflow) &&
        !counts.video
      )
        return Toast.error(t('编辑或延长需要先上传一段参考视频。'));
      if (videoWorkflow === 'first-last') {
        if (seedanceSelected) {
          if (!counts.image) return Toast.error(t('请先上传首帧图片。'));
        } else if (happyWanSelected) {
          if (!counts.image && !visibleLastFrameFile)
            return Toast.error(t('请上传首帧或尾帧图片。'));
        } else if (!counts.image || !visibleLastFrameFile) {
          return Toast.error(t('首尾帧视频需要同时上传首帧和尾帧。'));
        }
      } else if (visibleReferenceFiles.length === 0) {
        return Toast.error(
          t(
            seedanceSelected
              ? '请先上传图片、视频或音频参考素材。'
              : '图生视频需要先上传首帧或参考素材。',
          ),
        );
      }
      if (videoModel === 'seedance-sd2-fast-720p' && counts.image === 0) {
        return Toast.error(
          t('Seedance SD Fast 只支持图片参考，请先上传图片素材。'),
        );
      }
      if (videoModel === 'grok-video-1.5' && counts.image !== 1) {
        return Toast.error(
          t('Grok Video 1.5 图生模式必须且只能上传一张图片。'),
        );
      }
      if (videoModel === 'grok-video-1.5-1080p' && counts.image !== 1) {
        return Toast.error(t('Grok Video 1.5 1080P 必须且只能上传一张图片。'));
      }
      if (
        videoModel === 'seedance-2.0-ld-17' &&
        counts.image + counts.video === 0
      ) {
        return Toast.error(
          t('Seedance LD-17 需要至少上传一张图片或一个视频素材。'),
        );
      }
    }
    const budgetError = referenceUploadBudgetError(
      [...visibleReferenceFiles, visibleLastFrameFile, visibleMaskFile],
      mediaUploadPolicy,
    );
    if (budgetError) return Toast.error(budgetError);

    setSubmitting(true);
    setSubmitStartedAt(Date.now());
    setTaskMessage(
      mode === 'video' ? t('正在提交视频任务...') : t(IMAGE_WAIT_MESSAGE),
    );
    try {
      if (mode === 'image') await submitImage();
      else await submitVideo();
    } catch (error) {
      Toast.error(userFacingGenerationError(generationErrorMessage(error)));
    } finally {
      setSubmitting(false);
      if (mode === 'image') {
        setTaskMessage('');
        setSubmitStartedAt(null);
      }
    }
  }

  function removeResults(ids) {
    const now = Date.now();
    for (const id of ids) removedResults.current[id] = now;
    setResults((current) => current.filter((item) => !ids.includes(item.id)));
    setSelectedResultIds((current) =>
      current.filter((id) => !ids.includes(id)),
    );
  }
  const handleRemoveResult = (id) => {
    returnToGallery();
    removeResults([id]);
  };
  const inspectorResultPreview = inspectorResult
    ? getPreviewURLs(inspectorResult)[0] || ''
    : '';
  const inspectorResultPrompt =
    inspectorResult && inspectorResult.workflow !== 'upscale'
      ? firstPromptText(
          inspectorResult.displayPrompt,
          inspectorResult.revisedPrompt,
          inspectorResult.prompt,
        )
      : '';
  const allVisibleResultsSelected =
    visibleResults.length > 0 &&
    visibleResults.every((item) => selectedResultIds.includes(item.id));
  const selectedVisibleIds = visibleResults
    .filter((item) => selectedResultIds.includes(item.id))
    .map((item) => item.id);
  function confirmRemoveResults() {
    const selected = selectedVisibleIds.length > 0;
    const ids = selected ? selectedVisibleIds : results.map((item) => item.id);
    Modal.confirm({
      title: selected
        ? t('移除已选的 {{amount}} 件作品？', { amount: ids.length })
        : t('清空全部作品？'),
      content: t('移除后将无法从本机列表中找回这些作品，请先下载保存。'),
      okText: selected ? t('移除') : t('清空'),
      cancelText: t('取消'),
      okType: 'danger',
      onOk: () => removeResults(ids),
    });
  }
  const toggleResultSelection = (id) => {
    setSelectedResultIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };
  const toggleAllVisibleResults = () => {
    setSelectedResultIds((prev) => {
      const visibleIds = visibleResults.map((item) => item.id);
      if (visibleIds.every((id) => prev.includes(id))) {
        return prev.filter((id) => !visibleIds.includes(id));
      }
      return Array.from(new Set([...prev, ...visibleIds]));
    });
  };

  function getWorkbenchScrollBehavior() {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? 'auto'
      : 'smooth';
  }

  function scrollWorkbenchTo(id) {
    window.requestAnimationFrame(() => {
      const target = document.getElementById(id);
      const error = target
        ?.closest('#mp-editor')
        ?.querySelector('.mp-catalog-error');
      (error || target)?.scrollIntoView({
        behavior: getWorkbenchScrollBehavior(),
        block: 'start',
      });
    });
  }

  function inspectResult(item, trigger = null, fromUpscale = false) {
    galleryTrigger.current = trigger;
    setInspectedResultId(item.id);
    setShowPreview(fromUpscale);
  }

  function returnToGallery() {
    setInspectedResultId(null);
    window.requestAnimationFrame(() => {
      const target = galleryTrigger.current?.isConnected
        ? galleryTrigger.current
        : galleryRef.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
      galleryTrigger.current = null;
    });
  }

  function selectCreativeTask(task, nextWorkflow) {
    imageEditModelLockRef.current = '';
    if (task === 'image-edit' && !activeImageModel.edit) {
      Toast.warning(t('当前模型不支持图片编辑，请先更换模型。'));
      return;
    }
    setInspectedResultId(null);
    setShowPreview(true);
    setCreativeTask(task);
    scrollWorkbenchTo('mp-editor');
    if (task === 'upscale' || task === 'seedream') {
      setMode('image');
      return;
    }
    if (task === 'video') {
      setMode('video');
      if (nextWorkflow) setVideoWorkflow(nextWorkflow);
      return;
    }
    setMode('image');
    if (task === 'image-edit') {
      setImageWorkflow('edit');
      return;
    }
    if (task === 'reverse') {
      setImageWorkflow('generate');
      scrollWorkbenchTo('mp-reverse-workbench');
      return;
    }
    setImageWorkflow('generate');
  }

  function upscaleResultMedia(result) {
    const image = result.cachedUrl || result.url || result.displayUrl;
    if (!image || result.kind !== 'image') return;
    setUpscaleSource({
      image,
      name: result.modelLabel || t('已选作品'),
      selection: Date.now(),
    });
    selectCreativeTask('upscale');
    scrollWorkbenchTo('mp-task-workbench');
  }

  function applyImageResultFile(file, targetModel, action) {
    if (fileMediaType(file) !== 'image') {
      Toast.warning(t('当前区域只支持图片素材。'));
      return false;
    }
    const replace = action === 'edit';
    const currentImages = referenceFiles.filter(
      (item) => referenceMediaTypeOf(item) === 'image',
    );
    const limit = imageReferenceLimitFor(targetModel);
    if (!replace && currentImages.length >= limit) {
      Toast.warning(
        t('最多支持上传 {{imageReferenceLimit}} 张参考图。', {
          imageReferenceLimit: limit,
        }),
      );
      return false;
    }
    const base = replace
      ? referenceFiles.filter((item) => referenceMediaTypeOf(item) !== 'image')
      : referenceFiles;
    setReferenceFiles([
      ...base,
      createReferenceItem(file, nextReferenceCounters(base)),
    ]);
    if (replace || targetModel !== imageModel) setMaskFile(null);
    return true;
  }

  async function appendVideoReferenceFile(result, ticket) {
    // The inspector can be open in any workflow, including an image-only draft.
    const targetCatalog = group === defaultGroup ? imageCatalog : videoCatalog;
    if (!targetCatalog.models) {
      if (targetCatalog.failed) {
        targetCatalog.retry();
        Toast.warning(t('模型列表加载失败'));
      } else {
        Toast.info(t('处理中…'));
      }
      return;
    }
    const acceptsReferences = (model) =>
      !model.workflows || model.workflows.includes('image');
    const target = targetCatalog.models.includes(videoModel)
      ? activeVideoModel
      : VIDEO_MODELS.find(
          (model) =>
            targetCatalog.models.includes(model.value) &&
            acceptsReferences(model) &&
            videoReferencePolicy(model).allowedTypes.includes(result.kind),
        );
    if (!target) {
      Toast.warning(t('当前用户分组暂未开放这个模型。'));
      return;
    }
    const policy = videoReferencePolicy(target);
    if (
      !acceptsReferences(target) ||
      !policy.allowedTypes.includes(result.kind)
    ) {
      Toast.warning(
        t('当前视频模型支持 {{limit}}。', {
          limit: acceptsReferences(target) ? policy.limitLabel : t('文生视频'),
        }),
      );
      return;
    }

    const replaceImage = result.kind === 'image' && policy.maxFiles === 1;
    const base = replaceImage
      ? referenceFiles.filter((item) => referenceMediaTypeOf(item) !== 'image')
      : referenceFiles;
    const references = filterReferenceItemsByPolicy(base, policy);
    const counts = videoReferenceCounts(references);
    if (
      references.length >= policy.maxFiles ||
      counts[result.kind] >= policy.limits[result.kind]
    ) {
      Toast.warning(
        t('当前视频模型最多支持 {{limit}}。', {
          limit: policy.limitLabel,
        }),
      );
      return;
    }

    const file = await resultMediaFile(result, 'video');
    if (ticket !== reuseSequence.current) return;
    if (fileMediaType(file) !== result.kind)
      throw new Error(t('结果文件暂时无法读取，请下载后手动上传。'));
    const uploadPolicy =
      mediaUploadPolicy.model === target.value &&
      mediaUploadPolicy.workflow === 'video_image'
        ? mediaUploadPolicy
        : await loadMediaUploadPolicy(target.value, 'video_image');
    if (ticket !== reuseSequence.current) return;
    const budgetError = referenceUploadBudgetError(
      [...references, file],
      uploadPolicy,
    );
    if (budgetError) return Toast.error(budgetError);
    setReferenceFiles([
      ...base,
      createReferenceItem(file, nextReferenceCounters(base)),
    ]);
    if (replaceImage) setMaskFile(null);
    setVideoModel(target.value);
    selectCreativeTask('video', 'image');
    Toast.success(t('已加入视频参考素材。'));
    scrollWorkbenchTo('mp-assets-workbench');
  }

  async function loadResultImageModelValue(result) {
    const sourceModelValue = resultImageModelValue(result);
    if (sourceModelValue) return sourceModelValue;
    if (!result?.taskId) return '';
    try {
      const res = await API.get(
        `/pg/images/tasks/${encodeURIComponent(result.taskId)}`,
        {
          skipErrorHandler: true,
          disableDuplicate: true,
        },
      );
      const task = res.data?.data || {};
      const item = task.item || task.data?.item || {};
      const modelValue = String(
        item.model ||
          task.model ||
          task.data?.model ||
          task.request?.model ||
          task.data?.request?.model ||
          '',
      ).trim();
      if (!modelValue) return '';
      const modelLabel = imageModelConfig(modelValue)?.label || modelValue;
      setResults((current) =>
        current.map((item) =>
          item.id === result.id
            ? { ...item, model: modelValue, modelLabel }
            : item,
        ),
      );
      return modelValue;
    } catch (error) {
      return '';
    }
  }

  function activateImageEditWorkflow() {
    setInspectedResultId(null);
    setShowPreview(true);
    setCreativeTask('image-edit');
    setMode('image');
    setImageWorkflow('edit');
  }

  // A slow download must not replace a newer draft, selection or permission set.
  useEffect(
    () => () => {
      reuseSequence.current += 1;
    },
    [
      creativeTask,
      inspectedResultId,
      resultFilter,
      resultViewMode,
      imageModel,
      imageModels,
      videoModel,
      videoWorkflow,
      group,
      videoCatalog.models,
      referenceFiles,
      lastFrameFile,
      maskFile,
      reversePromptFile,
      seedreamDraftKey,
    ],
  );

  async function reuseResultMedia(result, action) {
    const ticket = ++reuseSequence.current;
    try {
      if (action === 'video') {
        await appendVideoReferenceFile(result, ticket);
        return;
      }
      const reuseImage = action === 'edit' || action === 'reference';
      const sourceModelValue = resultImageModelValue(result);
      const hydratedSourceModelValue =
        sourceModelValue ||
        (reuseImage ? await loadResultImageModelValue(result) : '');
      if (ticket !== reuseSequence.current) return;
      const sourceModel = imageModelConfig(hydratedSourceModelValue);
      const seedreamSource = hydratedSourceModelValue === SEEDREAM_MODEL;
      if (reuseImage) {
        if (!hydratedSourceModelValue) {
          Toast.warning(
            t(
              '结果缺少原模型标记，请先用任务 ID 查询或重新选择原模型后再提交。',
            ),
          );
          return;
        }
        if (
          !isImageModelAllowed(hydratedSourceModelValue) ||
          (!seedreamSource && !sourceModel)
        ) {
          Toast.warning(t('原结果模型当前不可用，请先手动选择可用模型。'));
          return;
        }
        if (!seedreamSource && !sourceModel.edit) {
          Toast.warning(t('当前模型不支持图片编辑，请先更换模型。'));
          return;
        }
      }
      const file = await resultMediaFile(result, action);
      if (ticket !== reuseSequence.current) return;
      if (reuseImage && seedreamSource) {
        const policy = await loadMediaUploadPolicy(
          SEEDREAM_MODEL,
          'image_edit',
        );
        if (ticket !== reuseSequence.current || !seedreamEditSourceRef.current)
          return;
        selectCreativeTask('seedream');
        await seedreamEditSourceRef.current(file, action, policy);
        return;
      }
      if (reuseImage) {
        if (!applyImageResultFile(file, hydratedSourceModelValue, action))
          return;
        imageEditModelLockRef.current = hydratedSourceModelValue;
        if (imageModel !== hydratedSourceModelValue) {
          setImageModel(hydratedSourceModelValue);
          Toast.info(
            t('已切回原结果模型：{{model}}', { model: sourceModel.label }),
          );
        }
        activateImageEditWorkflow();
        Toast.success(
          action === 'edit'
            ? t('已放入编辑源图。')
            : t('已作为图生图参考放入编辑源图。'),
        );
        scrollWorkbenchTo('mp-assets-workbench');
        return;
      }
      if (action === 'reverse') {
        if (fileMediaType(file) !== 'image') {
          Toast.warning(t('图像反推只支持图片结果。'));
          return;
        }
        selectCreativeTask('reverse');
        setReversePromptFile(file);
        scrollWorkbenchTo('mp-reverse-workbench');
        Toast.success(t('已放入反推图。'));
      }
    } catch (error) {
      if (ticket !== reuseSequence.current) return;
      Toast.error(
        generationErrorMessage(error) || t('结果复用失败，请下载后手动上传。'),
      );
    }
  }

  const modelOptions = useMemo(
    () =>
      availableModels.map((entry) => {
        const model =
          entry.value === BANANA_3_MODEL
            ? { ...entry, ...banana3ModelCardDetails(banana3EightKEnabled) }
            : entry;
        return {
          ...model,
          label: t(model.label),
          hint: model.hint && t(model.hint),
          vendor: model.vendor && t(model.vendor),
          badge: model.badge && t(model.badge),
          statusLabel: model.statusLabel && t(model.statusLabel),
          priceLabel: studioPrice(model.priceLabel),
        };
      }),
    [availableModels, banana3EightKEnabled, language],
  );
  const workflowSelectValue = mode === 'video' ? videoWorkflow : imageWorkflow;
  const workflowSelectOptions = seedanceSelected
    ? Object.entries(seedanceModes).map(([value, { name }]) => ({
        value,
        label: t(name),
      }))
    : mode === 'video'
      ? [
          { value: 'text', label: t('文生视频') },
          { value: 'image', label: t('图生视频') },
          { value: 'first-last', label: t('首尾帧') },
        ].filter(
          (item) =>
            !activeVideoModel.workflows ||
            activeVideoModel.workflows.includes(item.value),
        )
      : creativeTask === 'image-edit'
        ? [{ value: 'edit', label: t('图像修改') }]
        : [
            { value: 'generate', label: t('文生图') },
            {
              value: 'edit',
              label: activeImageModel.edit ? t('图生图') : t('图生图不可用'),
              disabled: !activeImageModel.edit,
            },
          ];
  const handleWorkflowSelect = (value) => {
    if (mode === 'video') {
      setVideoWorkflow(value);
      return;
    }
    if (value === 'edit') {
      selectCreativeTask('image-edit');
      return;
    }
    imageEditModelLockRef.current = '';
    setImageWorkflow('generate');
    setCreativeTask('image-generate');
    setMode('image');
  };
  const workflowLabel = seedanceSelected
    ? t(seedanceModes[videoWorkflow]?.name || '文生视频')
    : creativeTask === 'upscale'
      ? t('高清放大')
      : mode === 'image'
        ? imageWorkflow === 'edit'
          ? t('图像修改')
          : t('文生图')
        : videoWorkflow === 'first-last'
          ? t('首尾帧')
          : videoWorkflow === 'image'
            ? t('图生视频')
            : t('文生视频');
  const sizeLabel =
    mode === 'image'
      ? resolution && resolution !== 'auto'
        ? resolution === 'custom'
          ? t('自定义')
          : resolution
        : size
      : size;
  const ratioLabel =
    mode === 'image'
      ? imageDisplayRatio || t('默认')
      : String(size || '').replace('x', ' × ');
  const qualityLabel =
    mode === 'image'
      ? quality
        ? parameterLabel(quality)
        : t('默认')
      : t('{{duration}} 秒 · {{fps}} fps', { duration, fps });
  const selectedFrames = [
    visibleReferenceFiles.length > 0 && t('首帧'),
    visibleLastFrameFile && t('尾帧'),
  ].filter(Boolean);
  const videoReferenceText =
    videoWorkflow === 'first-last'
      ? selectedFrames.join(' + ') ||
        (seedanceSelected
          ? t('请上传首帧')
          : happyWanSelected
            ? t('至少上传一帧')
            : t('请上传首尾帧'))
      : t('{{amount}} / {{referenceFileLimit}} 素材', {
          amount: visibleReferenceFiles.length,
          referenceFileLimit,
        });
  const formatLabel =
    mode === 'image' ? String(format || 'url').toUpperCase() : 'URL / MP4';
  const runningQueueItems = liveQueueTasks.filter(
    (item) => item.status !== 'failed',
  );
  const activeQueueItem =
    runningQueueItems[0] ||
    (submitting || videoPolling
      ? {
          id:
            activeVideoTask?.taskId || imageTaskLookup || 'current-generation',
          title: workflowLabel,
          kind: mode,
          model: activeModel.label,
          status: videoPolling ? 'polling' : 'running',
          statusText: videoPolling ? t('轮询中') : t('生成中'),
          progress: parseProgressPercent(taskMessage),
          createdAt: submitStartedAt || Date.now(),
          message: taskMessage || t('任务已提交，等待生成结果。'),
        }
      : null);
  useEffect(() => {
    if (
      (!submitting && !videoPolling) ||
      !window.matchMedia?.('(max-width: 860px)').matches
    ) {
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => {
      document
        .querySelector(
          '.mp-inspector[data-busy="true"] .mp-queue-card.is-current',
        )
        ?.scrollIntoView({
          block: 'center',
          behavior: getWorkbenchScrollBehavior(),
        });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [submitting, videoPolling]);
  const queueItems = liveQueueTasks.filter(
    (item) => item.id !== activeQueueItem?.id,
  );
  const activeQueueElapsedSeconds = activeQueueItem?.createdAt
    ? Math.max(0, Math.floor((Date.now() - activeQueueItem.createdAt) / 1000))
    : elapsedSeconds;
  const referenceLabel =
    mode === 'image'
      ? imageWorkflow === 'edit'
        ? t('{{amount}} / {{referenceFileLimit}} 张', {
            amount: visibleReferenceFiles.length,
            referenceFileLimit,
          })
        : t('不需要')
      : videoWorkflow === 'text'
        ? t('不需要')
        : videoReferenceText;
  const showMaterialUploads =
    creativeTask === 'image-edit' ||
    creativeTask === 'reverse' ||
    (creativeTask === 'video' && videoWorkflow !== 'text');
  const outputSpec = seedanceSelected
    ? [
        seedanceConfig.ratio === 'adaptive'
          ? t('自适应画幅')
          : seedanceConfig.ratio,
        resolution,
        seedanceConfig.seconds === -1
          ? t('自动时长')
          : t('{{seconds}} 秒', { seconds: seedanceConfig.seconds }),
      ].join(' · ')
    : creativeTask === 'upscale'
      ? t('原图直传 · 最高 16 倍')
      : flux31Selected
        ? `${(FLUX_31_SIZES[aspectRatio] || activeImageModel.defaultSize).replace('x', ' × ')} · JPEG`
        : happyWanSelected
          ? t('{{size}} · {{resolution}} · {{duration}} 秒', {
              size,
              resolution,
              duration,
            })
          : magi2Selected
            ? t('{{size}} · 1080P · {{duration}} 秒', { size, duration })
            : mode === 'image'
              ? [ratioLabel, sizeLabel, imagePixelLabel, qualityLabel]
                  .filter(Boolean)
                  .join(' · ')
              : `${ratioLabel} · ${qualityLabel}`;
  const frameSource =
    creativeTask === 'reverse'
      ? reversePromptFile
      : showMaterialUploads
        ? referenceFileOf(visibleReferenceFiles[0]) || visibleLastFrameFile
        : null;
  const previewVisible =
    !isSeedream && !inspectorResult && (showPreview ?? !results.length);
  function showUpscalePreview() {
    setInspectedResultId(null);
    setShowPreview(true);
  }
  const studioFrame = useStudioFrame(frameSource);
  const frameRef = useRef(null);
  function openFramePreview() {
    setInspectedResultId(null);
    setShowPreview(true);
    window.requestAnimationFrame(() => {
      frameRef.current?.focus({ preventScroll: true });
      frameRef.current?.scrollIntoView({
        block: 'center',
        behavior: getWorkbenchScrollBehavior(),
      });
    });
  }
  const modes = [
    {
      key: 'image-generate',
      label: t('图片生成'),
      shortLabel: t('生图'),
      icon: ImageIcon,
    },
    { key: 'video', label: t('视频生成'), shortLabel: t('视频'), icon: Film },
    {
      key: 'image-edit',
      label: t('图片编辑'),
      shortLabel: t('编辑'),
      icon: WandSparkles,
      disabled: !activeImageModel.edit,
    },
    ...(seedreamAllowed
      ? [
          {
            key: 'seedream',
            label: t('豆包绘图 5.5'),
            shortLabel: t('豆包'),
            icon: Aperture,
          },
        ]
      : []),
    {
      key: 'upscale',
      label: t('高清放大'),
      shortLabel: t('放大'),
      icon: ImageUpscale,
    },
    {
      key: 'reverse',
      label: t('反推提示词'),
      shortLabel: t('反推'),
      icon: ScanText,
    },
  ];
  const DurationField =
    mode === 'video' && activeVideoModel.durations.length <= 5
      ? OptionChips
      : NativeSelect;
  function applySample(text) {
    const combined = [prompt.trimEnd(), text].filter(Boolean).join('\n');
    if (promptCharacterCount(combined) > promptLimit)
      return Toast.warning(t('加入示例后将超出提示词长度限制。'));
    handlePromptChange(combined);
    promptTextarea()?.focus();
    scrollWorkbenchTo('mp-prompt-workbench');
  }

  const creativeNavItems = [
    {
      key: 'history',
      label: t('我的作品'),
      icon: History,
      onClick: () => {
        setInspectedResultId(null);
        setShowPreview(false);
        scrollWorkbenchTo('mp-results-workbench');
      },
    },
    {
      key: 'library',
      label: t('上传素材'),
      icon: FolderOpen,
      onClick: () => {
        if (!showMaterialUploads) {
          selectCreativeTask(activeImageModel.edit ? 'image-edit' : 'reverse');
        }
        scrollWorkbenchTo('mp-assets-workbench');
      },
    },
  ];
  const seedanceCost = seedanceSelected
    ? seedanceQuote(
        videoModel,
        resolution,
        seedanceConfig,
        videoReferenceCounts(visibleReferenceFiles).video > 0,
      )
    : null;
  const quote = seedanceSelected
    ? ''
    : generationQuote({
        priceLabel: happyWanSelected
          ? `¥${happyWanRate(videoModel, resolution)}/秒`
          : activeModel.priceLabel,
        resolution,
        count: clampCount(count, activeImageModel),
        duration,
        bananaPrice: banana3Selected ? banana3Price : undefined,
      });
  const promptLimit =
    mode === 'video'
      ? activeVideoModel.promptMaxLength || MEDIA_PROMPT_MAX_LENGTH
      : MEDIA_PROMPT_MAX_LENGTH;
  const promptOverLimit = promptCharacterCount(prompt) > promptLimit;

  return (
    <div className='mp-page classic-page-fill' lang={language}>
      <div className='mp-shell'>
        {staleBuild ? (
          <Banner
            type='warning'
            closeIcon={null}
            description={
              <span>
                {t(
                  '媒体工坊已更新。为避免继续使用旧上传限制，请刷新页面后再生成。刷新会清空当前未提交的输入。',
                )}
                <Button size='small' onClick={() => window.location.reload()}>
                  {t('刷新页面')}
                </Button>
              </span>
            }
          />
        ) : null}
        <header
          className='mp-workbench-topbar'
          aria-label={t('媒体创作工作台顶部栏')}
        >
          <Button
            theme='borderless'
            type='tertiary'
            className='mp-home-back'
            aria-label={t('返回主页')}
            title={t('返回主页')}
            onClick={() => navigate('/')}
          >
            <ArrowLeft size={19} aria-hidden />
          </Button>
          <div className='mp-topbar-title-block'>
            <img className='mp-site-logo' src={studioBrand} alt={t('星人')} />
            <div>
              <strong>{t('媒体工坊')}</strong>
            </div>
          </div>
          <nav className='mp-studio-tools' aria-label={t('工作区工具')}>
            <Button
              type='tertiary'
              theme='borderless'
              icon={<Plus size={16} />}
              className='mp-studio-action'
              aria-label={t('新建创作')}
              title={t('新建创作')}
              onClick={() => {
                handlePromptChange(DEFAULT_PROMPT);
                setNegativePromptEnabled(false);
                setNegativePrompt('');
                setReferenceFiles([]);
                setReversePromptFile(null);
                setReversePromptText('');
                setReversePromptMessage('');
                setLastFrameFile(null);
                setMaskFile(null);
                setImageTaskLookup('');
                setTaskMessage('');
                setSubmitStartedAt(null);
                setElapsedSeconds(0);
                setSelectedResultIds([]);
                setInspectedResultId(null);
                setShowPreview(true);
                scrollWorkbenchTo('mp-editor');
                setSeedreamDraftKey((value) => value + 1);
                setUpscaleSource(null);
                setUpscaleResetKey((value) => value + 1);
              }}
            >
              {t('新建创作')}
            </Button>

            {creativeNavItems.map((item) => (
              <button key={item.key} type='button' onClick={item.onClick}>
                <item.icon size={16} aria-hidden />
                {item.label}
              </button>
            ))}
          </nav>
          <div className='mp-topbar-summary'>
            <button
              type='button'
              className='mp-theme-toggle'
              aria-label={t('切换明暗模式')}
              title={isDark ? t('白天模式') : t('暗黑模式')}
              onClick={() => setIsDark((value) => !value)}
            >
              {isDark ? (
                <Sun size={17} aria-hidden />
              ) : (
                <Moon size={17} aria-hidden />
              )}
            </button>
            <button
              type='button'
              className='mp-teacher-button'
              aria-label={t('API 老师')}
              aria-haspopup='dialog'
              onClick={(event) =>
                window.dispatchEvent(
                  new CustomEvent('aiphui:open-api-teacher', {
                    detail: { trigger: event.currentTarget },
                  }),
                )
              }
            >
              <Bot size={17} aria-hidden />
              <span>{t('API 老师')}</span>
            </button>
          </div>
        </header>
        <section
          className={`mp-workbench${usesStandardForm ? '' : ' is-specialty'}${isSeedream ? ' is-seedream' : ''}${isUpscale ? ' is-upscale' : ''}`}
          data-has-results={results.length > 0 ? 'true' : 'false'}
        >
          <main className='mp-canvas-panel' id='mp-editor'>
            <nav
              id='mp-task-workbench'
              className='mp-mode-panel'
              aria-label={t('创作类型')}
            >
              <div className='mp-task-type-tabs'>
                {modes.map(
                  ({ key, icon: Icon, label, shortLabel, disabled }) => (
                    <button
                      key={key}
                      type='button'
                      aria-disabled={Boolean(disabled)}
                      aria-label={
                        disabled
                          ? t('{{label}}，请先选择支持编辑的图像模型', {
                              label,
                            })
                          : label
                      }
                      title={disabled ? t('请先选择支持编辑的图像模型') : label}
                      aria-pressed={creativeTask === key}
                      className={creativeTask === key ? 'active' : ''}
                      onClick={() => selectCreativeTask(key)}
                    >
                      <Icon size={19} strokeWidth={1.75} aria-hidden />
                      <span>{shortLabel}</span>
                    </button>
                  ),
                )}
              </div>
            </nav>
            {usesStandardForm && catalog.failed && (
              <div className='mp-catalog-error' role='alert'>
                {t('模型列表加载失败')}
                <button type='button' onClick={catalog.retry}>
                  <IconRefresh aria-hidden />
                  {t('重试')}
                </button>
              </div>
            )}
            {usesStandardForm && creativeTask !== 'reverse' ? (
              <div
                className='mp-studio-model'
                data-xr-agent='media-mobile-model'
              >
                <ModelSelector
                  models={modelOptions}
                  selectedModel={currentModelId}
                  onSelectModel={(value) => {
                    imageEditModelLockRef.current = '';
                    mode === 'image'
                      ? setImageModel(value)
                      : setVideoModel(value);
                  }}
                  mode={mode}
                />
                <button
                  type='button'
                  className='mp-frame-shortcut'
                  aria-label={t('画幅预览')}
                  onClick={openFramePreview}
                >
                  <img
                    src={studioFrame.sourceUrl || studioFrame.example.thumbnail}
                    srcSet={
                      studioFrame.sourceUrl
                        ? undefined
                        : `${studioFrame.example.thumbnail} 272w, ${studioFrame.example.medium} ${studioFrame.example.mediumWidth}w, ${studioFrame.example.retina} ${studioFrame.example.retinaWidth}w, ${studioFrame.example.image} 1440w`
                    }
                    sizes='30px'
                    alt=''
                  />
                  <span>
                    {studioFrame.sourceUrl ? t('参考图') : t('示例图')}
                  </span>
                  <ScanText size={17} aria-hidden />
                </button>
              </div>
            ) : null}

            <UpscalePanel
              active={isUpscale}
              source={upscaleSource}
              resetKey={upscaleResetKey}
              stage={upscaleStage}
              results={results}
              onShowPreview={showUpscalePreview}
              onJumpToPreview={() => scrollWorkbenchTo('mp-context-panel')}
              onInspect={(item, trigger) => inspectResult(item, trigger, true)}
              onResult={(result) => {
                if (removedResults.current[result.id]) return;
                setResults((current) => [
                  result,
                  ...current.filter((item) => item.id !== result.id),
                ]);
              }}
              onQueueTask={(task) =>
                task.status === 'completed'
                  ? removeLiveQueueTask(task.id)
                  : upsertLiveQueueTask(task)
              }
            />
            <div hidden={!isSeedream}>
              {seedreamAllowed && (
                <SeedreamPanel
                  key={seedreamDraftKey}
                  renderAspect={aspectRatioPreview}
                  editSourceRef={seedreamEditSourceRef}
                  uploadPolicy={mediaUploadPolicy}
                  onSubmit={submitSeedream}
                  submitting={submitting}
                  taskMessage={taskMessage}
                />
              )}
            </div>
            {usesStandardForm ? (
              <>
                <div className='mp-creation-sheet'>
                  {seedanceSelected && modelAllowed && (
                    <>
                      <div className='mp-control-grid'>
                        <OptionChips
                          label={t('生成方式')}
                          value={videoWorkflow}
                          options={workflowSelectOptions}
                          onChange={handleWorkflowSelect}
                          agentKey='media-workflow-select'
                          className='mp-param-control is-workflow'
                        />
                      </div>
                      <SeedanceGuide
                        model={activeVideoModel}
                        workflow={videoWorkflow}
                        onSample={applySample}
                      />
                    </>
                  )}
                  <div
                    id='mp-prompt-workbench'
                    className={
                      creativeTask === 'reverse'
                        ? 'mp-prompt-zone is-muted'
                        : 'mp-prompt-zone'
                    }
                  >
                    <PromptComposer
                      prompt={prompt}
                      onPromptChange={handlePromptChange}
                      supportsNegativePrompt={supportsNegativePrompt}
                      promptMaxLength={promptLimit}
                      negativePrompt={negativePrompt}
                      onNegativePromptChange={setNegativePrompt}
                      negativePromptEnabled={negativePromptEnabled}
                      onNegativePromptEnabledChange={
                        handleNegativePromptEnabledChange
                      }
                      negativePromptPreset={defaultNegativePrompt}
                      onCopy={async () => {
                        const ok = await copy(prompt);
                        if (ok) Toast.success(t('提示词已复制'));
                      }}
                      onClear={() => handlePromptChange('')}
                      promptTextareaRef={promptTextareaRef}
                      onPromptClick={() => syncMentionAtCursor()}
                      onPromptKeyUp={() => syncMentionAtCursor()}
                      onPromptKeyDown={handlePromptKeyDown}
                      onCompositionStart={() => setPromptComposing(true)}
                      onCompositionEnd={() => {
                        setPromptComposing(false);
                        window.requestAnimationFrame(() =>
                          syncMentionAtCursor(),
                        );
                      }}
                      mentionMenu={
                        <MentionMenu
                          visible={mentionState.visible}
                          items={mentionMenuItems}
                          activeIndex={mentionState.activeIndex}
                          query={mentionState.query}
                          onPick={(item) =>
                            insertReferenceMention(item, mentionState)
                          }
                          onClose={closeMentionMenu}
                        />
                      }
                      onReverseClick={() => selectCreativeTask('reverse')}
                    />
                  </div>
                  {showMaterialUploads ? (
                    <section
                      id='mp-assets-workbench'
                      className='mp-assets-section'
                    >
                      <div className='mp-section-head'>
                        <SectionTitle>{t('参考素材')}</SectionTitle>
                        <span>
                          {workflowLabel} · {referenceLabel}
                        </span>
                      </div>
                      <div className='mp-material-grid is-upload-only'>
                        {creativeTask === 'image-edit' ? (
                          <div className='mp-material-zone is-primary is-edit-source'>
                            <div className='mp-material-zone-head'>
                              <strong>{t('编辑源图')}</strong>
                            </div>
                            <div className='mp-field-grid is-material'>
                              <MultiFileDrop
                                label={t('上传编辑源图')}
                                files={visibleReferenceFiles}
                                maxFiles={referenceFileLimit}
                                accept='image/png,image/jpeg,image/webp'
                                onFiles={addReferenceFiles}
                                onRemove={removeReferenceFile}
                                hint={t(
                                  'JPG、PNG 或 WebP，最多 {{limit}} 张，单张上限 {{single}}，上传总量上限 {{total}}。超大图片会自动压缩。',
                                  {
                                    limit: referenceFileLimit,
                                    single: mediaBytesLabel(
                                      mediaUploadPolicy.max_image_bytes,
                                    ),
                                    total: mediaBytesLabel(
                                      Math.min(
                                        mediaUploadPolicy.max_total_bytes,
                                        mediaUploadPolicy.global_total_bytes,
                                      ),
                                    ),
                                  },
                                )}
                              />
                              {imageMaskSupported(imageModel) && (
                                <FileDrop
                                  label={t('遮罩图，可选')}
                                  file={visibleMaskFile}
                                  onFile={setMaskFile}
                                  compact
                                />
                              )}
                            </div>
                          </div>
                        ) : null}

                        {creativeTask === 'reverse' ? (
                          <div className='mp-material-zone is-primary is-reverse-source'>
                            <div className='mp-material-zone-head'>
                              <strong>{t('反推图片')}</strong>
                            </div>
                            <FileDrop
                              label={t('上传反推图片')}
                              file={reversePromptFile}
                              onFile={setReversePromptFile}
                              compact
                            />
                          </div>
                        ) : null}

                        {creativeTask === 'video' &&
                        videoWorkflow !== 'text' ? (
                          <div className='mp-material-zone is-primary is-video-source'>
                            <div className='mp-material-zone-head'>
                              <strong>
                                {videoWorkflow === 'first-last'
                                  ? seedanceSelected
                                    ? t('首帧必填，尾帧可选')
                                    : happyWanSelected
                                    ? t('首帧或尾帧（至少一张）')
                                    : t('首尾帧素材')
                                  : t('视频参考素材')}
                              </strong>
                            </div>
                            <div className='mp-field-grid is-material'>
                              <MultiFileDrop
                                label={
                                  videoWorkflow === 'first-last'
                                    ? t('上传首帧图片')
                                    : t('上传视频参考素材')
                                }
                                files={visibleReferenceFiles}
                                maxFiles={referenceFileLimit}
                                accept={videoRefPolicy.accept}
                                onFiles={addReferenceFiles}
                                onRemove={removeReferenceFile}
                                onInsertMention={insertReferenceMention}
                                hint={videoRefPolicy.hint}
                              />
                              {videoWorkflow === 'first-last' ? (
                                <FileDrop
                                  label={t(
                                    seedanceSelected
                                      ? '上传尾帧图片（可选）'
                                      : '上传尾帧图片',
                                  )}
                                  file={visibleLastFrameFile}
                                  onFile={setLastFrameFile}
                                />
                              ) : null}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </section>
                  ) : null}

                  {creativeTask === 'reverse' ? (
                    <section
                      id='mp-reverse-workbench'
                      className='mp-reverse-workbench'
                    >
                      <ReversePromptPanel
                        file={reversePromptFile}
                        onFileChange={setReversePromptFile}
                        reversePromptText={reversePromptText}
                        onReversePromptTextChange={setReversePromptText}
                        isRunning={reversePromptRunning}
                        disabled={!reverseAllowed}
                        onStartReverse={reverseImagePrompt}
                        onCopyResult={async () => {
                          const ok = await copy(reversePromptText);
                          if (ok) Toast.success(t('反推提示词已复制'));
                        }}
                        onApplyResult={applyReversePrompt}
                        message={reversePromptMessage}
                        modelName={REVERSE_PROMPT_MODEL}
                        imageWorkflow={imageWorkflow}
                        fileDrop={null}
                        modelSelector={
                          <NativeSelect
                            label={t('生成模型')}
                            value={imageModel}
                            options={toModelSelectOptions(modelOptions)}
                            onChange={(value) => {
                              imageEditModelLockRef.current = '';
                              setImageModel(value);
                            }}
                            agentKey='media-reverse-target-model'
                          />
                        }
                      />
                    </section>
                  ) : null}

                  <div
                    id='mp-parameter-workbench'
                    className='mp-parameter-panel'
                  >
                    <div
                      className='mp-control-bar'
                      role='group'
                      aria-label={t('生成参数')}
                    >
                      <div className='mp-control-bar-title'>
                        <span>
                          <strong>{workflowLabel}</strong> · {outputSpec}
                        </span>
                        {(!fixedMediaParameters || happyWanSelected) && (
                          <Button
                            theme='borderless'
                            type='tertiary'
                            className='mp-advanced-toggle mp-btn-ghost'
                            aria-expanded={showAdvancedParams}
                            onClick={() =>
                              setShowAdvancedParams((value) => !value)
                            }
                          >
                            <SlidersHorizontal size={15} aria-hidden />
                            {showAdvancedParams ? t('收起高级') : t('高级设置')}
                            <ChevronDown size={14} aria-hidden />
                          </Button>
                        )}
                      </div>
                      <div className='mp-control-grid'>
                        {mode === 'video' &&
                        !seedanceSelected &&
                        workflowSelectOptions.length > 1 ? (
                          <OptionChips
                            label={t('生成方式')}
                            value={workflowSelectValue}
                            options={workflowSelectOptions}
                            onChange={handleWorkflowSelect}
                            agentKey='media-workflow-select'
                            className='mp-param-control is-workflow'
                          />
                        ) : null}
                        {mode === 'image' &&
                        activeImageModel.resolutions?.length ? (
                          <OptionChips
                            label={t('尺寸')}
                            value={resolution}
                            options={toResolutionSelectOptions(
                              activeImageModel.resolutions,
                              banana3Selected && !banana3SpecialSelected
                                ? banana3EightKEnabled
                                : undefined,
                            )}
                            onChange={setResolution}
                            agentKey='media-resolution'
                            className='mp-param-control'
                          />
                        ) : mode === 'video' && activeModel.sizes.length > 1 ? (
                          <OptionChips
                            label={t(seedanceSelected ? '画幅' : '视频尺寸')}
                            value={
                              seedanceSelected ? seedanceConfig.ratio : size
                            }
                            options={
                              seedanceSelected
                                ? (seedanceConfig.lockRatio
                                    ? ['adaptive']
                                    : activeModel.sizes
                                  ).map((value) => ({
                                    value,
                                    label:
                                      value === 'adaptive'
                                        ? t('自适应')
                                        : value,
                                  }))
                                : toSizeSelectOptions(
                                    activeModel.sizes,
                                    activeModel,
                                  )
                            }
                            onChange={setSize}
                            disabled={
                              seedanceSelected && seedanceConfig.lockRatio
                            }
                            agentKey='media-size'
                            className='mp-param-control'
                          />
                        ) : null}
                        {mode === 'image' && showImageRatioOptions ? (
                          <OptionChips
                            preferredValues={
                              imageRatioSelectOptions.length > 6
                                ? ['auto', '1:1', '16:9', '9:16', '4:3', '3:4']
                                : undefined
                            }
                            label={t('比例')}
                            value={imageRatioValue}
                            options={toAspectRatioSelectOptions(
                              imageRatioSelectOptions,
                            )}
                            onChange={handleImageRatioChange}
                            agentKey='media-aspect-ratio'
                            className='mp-param-control is-ratio'
                          />
                        ) : null}
                        {mode === 'video' ? (
                          <DurationField
                            label={t('时长')}
                            value={
                              seedanceSelected
                                ? seedanceConfig.seconds
                                : duration
                            }
                            disabled={
                              seedanceSelected && seedanceConfig.lockDuration
                            }
                            options={(seedanceSelected
                              ? [-1, ...activeVideoModel.durations]
                              : activeVideoModel.durations
                            ).map((value) => ({
                              value,
                              label:
                                value === -1
                                  ? t('自动时长')
                                  : t('{{seconds}} 秒', { seconds: value }),
                            }))}
                            onChange={(value) => setDuration(Number(value))}
                            className='mp-param-control'
                            agentKey='media-duration'
                          />
                        ) : null}
                        {mode !== 'video' || fixedMediaParameters ? null : (
                          <NativeSelect
                            label={t('帧率')}
                            value={fps}
                            options={(
                              activeVideoModel.fpsOptions || [24, 30]
                            ).map((value) => ({
                              value,
                              label: `${value} fps`,
                            }))}
                            onChange={setFps}
                            agentKey='media-fps'
                            className='mp-param-control'
                          />
                        )}
                        {mode !== 'video' ? null : activeVideoModel.resolutions
                            ?.length ? (
                          <OptionChips
                            label={t('清晰度')}
                            value={resolution}
                            options={toSelectOptions(
                              activeVideoModel.resolutions,
                            )}
                            onChange={setResolution}
                            agentKey='media-video-resolution'
                            className='mp-param-control'
                          />
                        ) : (
                          <div className='mp-static-param'>
                            <span>{t('格式')}</span>
                            <strong>{formatLabel}</strong>
                          </div>
                        )}
                      </div>
                    </div>
                    {((!fixedMediaParameters || happyWanSelected) &&
                      showAdvancedParams) ||
                    showImageCustomSize ? (
                      <div className='mp-advanced-params mp-advanced-params-drawer'>
                        {showAdvancedParams && mode === 'image' && (
                          <>
                            <NativeSelect
                              label={t('数量')}
                              value={clampCount(count, activeImageModel)}
                              options={toCountSelectOptions(
                                activeImageModel.maxCount || 1,
                              )}
                              onChange={(value) =>
                                setCount(
                                  clampCount(Number(value), activeImageModel),
                                )
                              }
                              className='mp-param-control'
                              agentKey='media-count'
                            />
                            <NativeSelect
                              label={
                                banana3Selected ? t('思考档位') : t('清晰度')
                              }
                              value={quality}
                              options={toSelectOptions(
                                activeImageModel.qualities,
                              )}
                              onChange={setQuality}
                              agentKey='media-quality'
                              className='mp-param-control'
                            />
                            <NativeSelect
                              label={t('格式')}
                              value={
                                banana3Selected
                                  ? effectiveBanana3Format
                                  : format
                              }
                              disabled={
                                banana3Selected && background === 'transparent'
                              }
                              options={toSelectOptions(
                                activeImageModel.formats,
                              )}
                              onChange={setFormat}
                              agentKey='media-format'
                              className='mp-param-control'
                            />
                          </>
                        )}
                        {showImageCustomSize ? (
                          <label
                            className='mp-field'
                            data-xr-agent='media-custom-size'
                          >
                            <span>{t('自定义尺寸')}</span>
                            <Input
                              aria-label={t('自定义尺寸')}
                              aria-invalid={Boolean(customSizeError)}
                              aria-describedby='mp-custom-size-hint'
                              value={customImageSize}
                              onChange={setCustomImageSize}
                              placeholder={
                                banana3Selected ? '768x512' : '3840x2160'
                              }
                            />
                            <small id='mp-custom-size-hint' role='status'>
                              {customSizeError ||
                                (banana3Selected
                                  ? t('按 1K 计费，宽 × 高，最多 1048576 像素')
                                  : t('宽 × 高，单位为像素'))}
                            </small>
                          </label>
                        ) : null}
                        {mode === 'image' &&
                        imageWorkflow === 'edit' &&
                        activeImageModel.supportsInputFidelity ? (
                          <OptionChips
                            label={t('参考图保真度')}
                            value={inputFidelity}
                            options={toSelectOptions(['auto', 'low', 'high'])}
                            onChange={setInputFidelity}
                            compact
                            agentKey='media-input-fidelity'
                          />
                        ) : null}
                        {mode === 'image' &&
                        activeImageModel.backgroundOptions?.length ? (
                          <OptionChips
                            label={t('背景')}
                            value={background}
                            options={toSelectOptions(
                              activeImageModel.backgroundOptions,
                            )}
                            onChange={setBackground}
                            compact
                            agentKey='media-background'
                          />
                        ) : null}
                        {mode === 'image' &&
                        (banana3Selected
                          ? effectiveBanana3Format === 'jpeg'
                          : format !== 'png' && format !== 'url') ? (
                          <div className='mp-slider-field'>
                            <div>
                              <span>{t('压缩质量')}</span>
                              <b>{compression}</b>
                            </div>
                            <Slider
                              min={0}
                              max={100}
                              value={compression}
                              data-xr-agent='media-compression'
                              onChange={setCompression}
                            />
                          </div>
                        ) : null}
                        {happyWanSelected && (
                          <>
                            <label className='mp-switch-line'>
                              <strong>{t('生成音频')}</strong>
                              <Switch
                                aria-label={t('生成音频')}
                                checked={happyWanAudio}
                                onChange={setHappyWanAudio}
                              />
                            </label>
                            <label className='mp-switch-line'>
                              <strong>{t('显示水印')}</strong>
                              <Switch
                                aria-label={t('显示水印')}
                                checked={watermark}
                                onChange={setWatermark}
                              />
                            </label>
                          </>
                        )}
                        {mode === 'video' && !fixedMediaParameters ? (
                          <>
                            <label className='mp-field'>
                              <span>Seed</span>
                              <Input
                                value={seed}
                                onChange={setSeed}
                                placeholder={t('留空随机')}
                              />
                            </label>
                            <div className='mp-switch-line'>
                              <div>
                                <strong>{t('智能润色提示词')}</strong>
                                <span>{t('适合小白用户，默认开启')}</span>
                              </div>
                              <Switch
                                checked={enhancePrompt}
                                onChange={setEnhancePrompt}
                              />
                            </div>
                            <div className='mp-switch-line'>
                              <div>
                                <strong>{t('添加水印')}</strong>
                                <span>{t('默认关闭，方便直接保存成品')}</span>
                              </div>
                              <Switch
                                checked={watermark}
                                onChange={setWatermark}
                              />
                            </div>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                    {seedanceSelected && modelAllowed && (
                      <SeedanceCost
                        quote={seedanceCost}
                        seconds={seedanceConfig.seconds}
                        watermark={watermark}
                        onWatermark={setWatermark}
                      />
                    )}
                    <div className='mp-control-submit'>
                      <Button
                        type='primary'
                        icon={<Sparkles size={18} aria-hidden />}
                        loading={
                          creativeTask === 'reverse'
                            ? reversePromptRunning
                            : false
                        }
                        disabled={
                          creativeTask === 'reverse'
                            ? !reverseAllowed ||
                              reversePromptRunning ||
                              !reversePromptFile
                            : !modelAllowed ||
                              submitting ||
                              Boolean(
                                customSizeError || banana3EightKSubmitError,
                              ) ||
                              promptOverLimit
                        }
                        aria-label={
                          creativeTask === 'reverse'
                            ? t('开始反推')
                            : `${t(
                                mode === 'video'
                                  ? '立即生成视频'
                                  : '立即生成图片',
                              )}${
                                modelAllowed && quote
                                  ? ` — ${t('预计 {{price}}', {
                                      price: studioPrice(quote),
                                    })}`
                                  : ''
                              }`
                        }
                        className='mp-generate-main-button mp-btn-primary'
                        onClick={
                          creativeTask === 'reverse'
                            ? reverseImagePrompt
                            : handleSubmit
                        }
                      >
                        {creativeTask === 'reverse'
                          ? t('开始反推')
                          : mode === 'video'
                            ? t('立即生成视频')
                            : t('立即生成图片')}
                        {creativeTask !== 'reverse' &&
                          modelAllowed &&
                          quote && (
                            <span className='mp-cost' aria-live='polite'>
                              {studioPrice(quote)}
                            </span>
                          )}
                      </Button>
                    </div>
                  </div>
                </div>
                {mode === 'image' ? (
                  <details className='mp-task-search'>
                    <summary>{t('按任务编号查询')}</summary>
                    <div className='mp-task-lookup'>
                      <Input
                        value={imageTaskLookup}
                        aria-label={t('任务编号')}
                        placeholder={t('输入任务编号')}
                        onChange={setImageTaskLookup}
                      />
                      <Button
                        theme='borderless'
                        type='tertiary'
                        icon={<IconRefresh />}
                        disabled={submitting}
                        onClick={lookupImageTask}
                      >
                        {t('查询')}
                      </Button>
                    </div>
                  </details>
                ) : null}
                {models && creativeTask === 'reverse' && !reverseAllowed ? (
                  <Banner
                    type='warning'
                    closeIcon={null}
                    description={t('当前用户分组暂未开放图像反推模型。')}
                  />
                ) : models && !modelAllowed ? (
                  <Banner
                    type='danger'
                    closeIcon={null}
                    description={t('当前用户分组暂未开放这个模型。')}
                  />
                ) : null}
              </>
            ) : null}
          </main>

          <aside
            id='mp-context-panel'
            className={
              inspectorResult
                ? 'mp-inspector mp-queue-panel is-result-context'
                : 'mp-inspector mp-queue-panel is-queue-context'
            }
            aria-label={t('作品与生成进度')}
            data-busy={activeQueueItem ? 'true' : 'false'}
          >
            {(usesStandardForm || isUpscale) &&
              (isUpscale || results.length > 0 || !previewVisible) &&
              !inspectorResult && (
                <div
                  className='mp-stage-switch'
                  role='group'
                  aria-label={t('工作区视图')}
                >
                  <button
                    type='button'
                    aria-pressed={!previewVisible}
                    onClick={() => setShowPreview(false)}
                  >
                    <Images size={16} aria-hidden />
                    {t('我的作品')}
                  </button>
                  <button
                    type='button'
                    aria-pressed={previewVisible}
                    onClick={() => setShowPreview(true)}
                  >
                    {isUpscale ? (
                      <ImageUpscale size={16} aria-hidden />
                    ) : (
                      <ScanText size={16} aria-hidden />
                    )}
                    {isUpscale ? t('放大结果') : t('画幅预览')}
                  </button>
                </div>
              )}
            {isUpscale && (
              <div ref={setUpscaleStage} hidden={!previewVisible} />
            )}
            {activeQueueItem &&
            !(
              isUpscale &&
              previewVisible &&
              String(activeQueueItem.id).startsWith('upscale-')
            ) ? (
              <div className='mp-queue-card is-current' role='status'>
                <div className='mp-queue-card-head'>
                  <SectionTitle meta={t('当前')}>
                    {t('当前生成任务')}
                  </SectionTitle>
                </div>
                <div className='mp-current-queue-task'>
                  <div className='mp-queue-task-icon'>
                    {activeQueueItem.kind === 'video' ? (
                      <IconPlay />
                    ) : (
                      <IconImage />
                    )}
                  </div>
                  <div className='mp-queue-task-main'>
                    <strong>{activeQueueItem.title}</strong>
                    <span>{activeQueueItem.model}</span>
                    <p>{activeQueueItem.message}</p>
                    <div
                      className='mp-queue-progress'
                      role='progressbar'
                      aria-label={activeQueueItem.title}
                      aria-valuenow={activeQueueItem.progress}
                    >
                      <span
                        style={{
                          width: `${activeQueueItem.progress ?? 18}%`,
                        }}
                      />
                    </div>
                    <em>
                      {t('{{seconds}} 秒', {
                        seconds: activeQueueElapsedSeconds,
                      })}{' '}
                      · {activeQueueItem.id}
                    </em>
                  </div>
                </div>
              </div>
            ) : null}

            {queueItems.length > 0 && (
              <div className='mp-queue-card is-list'>
                <div className='mp-queue-card-head'>
                  <SectionTitle meta={`${queueItems.length}`}>
                    {t('队列列表')}
                  </SectionTitle>
                </div>
                <div className='mp-queue-list'>
                  {queueItems.map((item) => (
                    <div
                      key={item.id}
                      className={`mp-queue-item is-${item.status}`}
                    >
                      <div className='mp-queue-kind'>
                        {item.kind === 'video' ? <IconPlay /> : <IconImage />}
                      </div>
                      <div className='mp-queue-item-body'>
                        <div className='mp-queue-item-title'>
                          <strong>{item.title}</strong>
                          <span>{item.statusText}</span>
                        </div>
                        <p>{item.model}</p>
                        <em>{formatResultTime(item.createdAt)}</em>
                        {item.message ? <small>{item.message}</small> : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {usesStandardForm && previewVisible && (
              <StudioFraming
                value={
                  creativeTask === 'reverse'
                    ? 'auto'
                    : mode === 'image'
                      ? imageDisplayRatio
                      : seedanceSelected
                        ? seedanceConfig.ratio
                        : size
                }
                frame={studioFrame}
                frameRef={frameRef}
                video={mode === 'video'}
                onApply={creativeTask === 'reverse' ? undefined : applySample}
              />
            )}
            {inspectorResult && (
              <div
                id='mp-result-detail'
                data-workflow={inspectorResult.workflow}
                key={inspectorResult.id}
                className='mp-queue-card mp-result-inspector-card'
                onKeyDown={(event) => {
                  if (
                    event.key === 'Escape' &&
                    !event.defaultPrevented &&
                    !document.fullscreenElement
                  ) {
                    returnToGallery();
                  }
                }}
              >
                <div className='mp-queue-card-head'>
                  <button
                    type='button'
                    className='mp-detail-back'
                    ref={detailBackRef}
                    onClick={returnToGallery}
                  >
                    <ArrowLeft size={16} aria-hidden />
                    {isUpscale && showPreview ? t('放大结果') : t('返回作品')}
                  </button>
                  <strong>
                    {inspectorResult.kind === 'image'
                      ? t('图片详情')
                      : t('视频详情')}
                  </strong>
                  <button
                    type='button'
                    className='mp-detail-download'
                    onClick={() =>
                      downloadURL(
                        inspectorResult.downloadUrl ||
                          inspectorResultPreview ||
                          normalizeURL(inspectorResult.url),
                        resultDownloadName(inspectorResult),
                      )
                    }
                  >
                    <Download size={16} aria-hidden />
                    {t('下载')}
                  </button>
                </div>
                <div className='mp-result-inspector'>
                  <DetailPreview result={inspectorResult} />
                  <ResultLayers result={inspectorResult} />
                  <div className='mp-result-inspector-meta'>
                    <div>
                      <span>{t('完成时间')}</span>
                      <strong>
                        {formatResultTime(inspectorResult.createdAt)}
                      </strong>
                    </div>
                    <div>
                      <span>{t('模型')}</span>
                      <strong>
                        {resultModelLabel(
                          inspectorResult,
                          activeImageModel,
                          activeVideoModel,
                        )}
                        {inspectorResult.workflow === 'upscale' &&
                          inspectorResult.scaleFactor &&
                          ` · ${t('{{scale}} 倍', { scale: inspectorResult.scaleFactor })}`}
                      </strong>
                    </div>
                    <div>
                      <span>{t('规格')}</span>
                      <strong>
                        {inspectorResult.kind === 'image'
                          ? inspectorImagePixelLabel
                          : inspectorResult.outputSpec ||
                            inspectorResult.actualSize ||
                            '—'}
                      </strong>
                    </div>
                    <div>
                      <span>{t('格式')}</span>
                      <strong>{resultFileFormat(inspectorResult)}</strong>
                    </div>
                  </div>
                  {inspectorResult.kind === 'image' &&
                  inspectorResult.sizeMismatch ? (
                    <div className='mp-result-inspector-size-notice'>
                      <strong>{t('尺寸说明')}</strong>
                      <span>
                        {t(
                          '本次请求 {{requested}}，实际生成 {{actual}}。已保留该结果，可直接下载。',
                          {
                            requested: inspectorResult.requestedSize,
                            actual: inspectorResult.actualSize,
                          },
                        )}
                      </span>
                    </div>
                  ) : null}
                  {inspectorResultPrompt ? (
                    <div className='mp-result-inspector-prompt'>
                      <span>{t('提示词')}</span>
                      <p>{inspectorResultPrompt}</p>
                    </div>
                  ) : null}
                  <div className='mp-result-inspector-next'>
                    {inspectorResult.kind === 'image' ? (
                      <>
                        <Button
                          size='small'
                          className='mp-btn-secondary'
                          onClick={() => upscaleResultMedia(inspectorResult)}
                        >
                          {t('高清放大')}
                        </Button>
                        <Button
                          size='small'
                          className='mp-btn-secondary'
                          onClick={() =>
                            reuseResultMedia(inspectorResult, 'reference')
                          }
                        >
                          {t('作为参考图')}
                        </Button>
                        <Button
                          size='small'
                          className='mp-btn-secondary'
                          onClick={() =>
                            reuseResultMedia(inspectorResult, 'video')
                          }
                        >
                          {t('生成视频')}
                        </Button>
                        <Button
                          size='small'
                          className='mp-btn-secondary'
                          onClick={() =>
                            reuseResultMedia(inspectorResult, 'reverse')
                          }
                        >
                          {t('图像反推')}
                        </Button>
                        <Button
                          size='small'
                          className='mp-btn-secondary'
                          onClick={() =>
                            reuseResultMedia(inspectorResult, 'edit')
                          }
                        >
                          {t('再次编辑')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        size='small'
                        className='mp-btn-secondary'
                        onClick={() =>
                          reuseResultMedia(inspectorResult, 'video')
                        }
                      >
                        {t('作为视频参考')}
                      </Button>
                    )}
                  </div>
                  <div className='mp-result-inspector-tools'>
                    {inspectorResultPrompt ? (
                      <Button
                        size='small'
                        theme='borderless'
                        className='mp-btn-tool'
                        icon={<IconRefresh />}
                        onClick={() => {
                          handlePromptChange(inspectorResultPrompt);
                          Toast.success(t('已套用到提示词。'));
                        }}
                      >
                        {t('套用提示词')}
                      </Button>
                    ) : null}
                    {normalizeURL(inspectorResult.url) && (
                      <Button
                        size='small'
                        theme='borderless'
                        className='mp-btn-tool'
                        icon={<IconExternalOpen />}
                        onClick={() =>
                          openMediaUrl(normalizeURL(inspectorResult.url))
                        }
                      >
                        {t('打开原始链接')}
                      </Button>
                    )}
                    <Button
                      size='small'
                      theme='borderless'
                      className='mp-btn-tool'
                      icon={<IconCopy />}
                      onClick={async () => {
                        const ok = await copy(
                          normalizeURL(inspectorResult.url) ||
                            inspectorResultPreview,
                        );
                        if (ok) Toast.success(t('链接已复制'));
                      }}
                    >
                      {t('复制链接')}
                    </Button>
                  </div>
                  <div className='mp-result-danger-zone'>
                    <Button
                      size='small'
                      theme='borderless'
                      type='danger'
                      className='mp-btn-danger'
                      icon={<IconDelete />}
                      onClick={() => handleRemoveResult(inspectorResult.id)}
                    >
                      {t('删除')}
                    </Button>
                  </div>
                </div>
              </div>
            )}
            <section
              id='mp-results-workbench'
              ref={galleryRef}
              tabIndex={-1}
              aria-label={t('我的作品')}
              className='mp-results-section'
              hidden={previewVisible || Boolean(inspectorResult)}
            >
              {results.length === 0 ? (
                <div className='mp-empty-canvas'>
                  <div className='mp-empty-mark'>
                    <IconUpload />
                  </div>
                  <Title heading={4}>{t('等待第一个作品')}</Title>
                  <Paragraph>
                    {isSeedream
                      ? t('生成的图片和图层会保存在这里，请在 72 小时内下载。')
                      : t('完成的图片和视频会出现在这里。')}
                  </Paragraph>
                </div>
              ) : (
                <>
                  <div className='mp-collection-tools'>
                    <nav
                      className='mp-gallery-filters'
                      aria-label={t('作品类型筛选')}
                    >
                      {resultFilterOptions.map((option) => (
                        <button
                          key={option.key}
                          type='button'
                          aria-pressed={resultFilter === option.key}
                          onClick={() => {
                            setResultFilter(option.key);
                            setSelectedResultIds([]);
                          }}
                        >
                          <span>{option.label}</span>
                          <span>{option.count}</span>
                        </button>
                      ))}
                    </nav>
                    <div
                      className='mp-collection-actions'
                      role='group'
                      aria-label={t('管理作品')}
                    >
                      <button
                        type='button'
                        aria-pressed={allVisibleResultsSelected}
                        disabled={!visibleResults.length}
                        onClick={toggleAllVisibleResults}
                      >
                        {allVisibleResultsSelected ? t('取消全选') : t('全选')}
                      </button>
                      {selectedVisibleIds.length > 0 && (
                        <span role='status'>
                          {t('已选')} {selectedVisibleIds.length}
                        </span>
                      )}
                      <button
                        type='button'
                        onClick={() =>
                          setResultSort((value) =>
                            value === 'newest' ? 'oldest' : 'newest',
                          )
                        }
                      >
                        <ArrowDownUp size={15} aria-hidden />
                        {resultSort === 'newest' ? t('最新') : t('最早')}
                      </button>
                      <button
                        type='button'
                        title={t('网格')}
                        aria-label={t('网格')}
                        aria-pressed={resultViewMode === 'grid'}
                        onClick={() => setResultViewMode('grid')}
                      >
                        <LayoutGrid size={17} aria-hidden />
                      </button>
                      <button
                        type='button'
                        title={t('列表')}
                        aria-label={t('列表')}
                        aria-pressed={resultViewMode === 'list'}
                        onClick={() => setResultViewMode('list')}
                      >
                        <List size={18} aria-hidden />
                      </button>
                      <button
                        type='button'
                        title={
                          selectedVisibleIds.length
                            ? t('移除已选')
                            : t('清空全部作品')
                        }
                        aria-label={
                          selectedVisibleIds.length
                            ? t('移除已选')
                            : t('清空全部作品')
                        }
                        onClick={confirmRemoveResults}
                      >
                        <Trash2 size={16} aria-hidden />
                      </button>
                    </div>
                  </div>
                  {visibleResults.length === 0 ? (
                    <p className='mp-gallery-empty-filter' role='status'>
                      {t('这个分类还没有作品')}
                    </p>
                  ) : (
                    <div
                      className={
                        resultViewMode === 'list'
                          ? 'mp-result-grid is-list-view'
                          : 'mp-artworks'
                      }
                    >
                      {visibleResults.map((result) => (
                        <ResultCard
                          key={result.id}
                          result={result}
                          onContinueEdit={(item) =>
                            reuseResultMedia(item, 'edit')
                          }
                          onUseAsReference={(item) =>
                            reuseResultMedia(
                              item,
                              item.kind === 'video' ? 'video' : 'reference',
                            )
                          }
                          onUpscale={upscaleResultMedia}
                          onInspect={inspectResult}
                          compact={resultViewMode === 'grid'}
                          selected={selectedResultIds.includes(result.id)}
                          onToggleSelect={toggleResultSelection}
                        />
                      ))}
                    </div>
                  )}
                </>
              )}
              <div className='mp-retention-note'>
                {t('临时文件保留 72 小时，请及时下载。')}
              </div>
            </section>
          </aside>
        </section>
      </div>
    </div>
  );
};

export default MediaPlayground;
