import {
  NANO_BANANA_3_MODEL,
  NANO_BANANA_3_OUTPUT_CNY,
} from '../../constants/nanoBanana3Pricing.js';

export const BANANA_3_MODEL = NANO_BANANA_3_MODEL;
export const BANANA_3_REFERENCE_LIMIT = 14;
export const BANANA_3_8K_REQUIREMENTS = '8K 仅支持 1:1、非透明 JPEG 文生图。';

export function banana3ModelCardDetails(eightKEnabled) {
  const prices = Object.entries(NANO_BANANA_3_OUTPUT_CNY)
    .filter(([resolution]) => eightKEnabled || resolution !== '8K')
    .map(([resolution, price]) => `${resolution} ¥${price.toFixed(3)}`);

  return {
    badge: eightKEnabled ? '8K' : '4K',
    priceLabel: prices.join(' / '),
    hint: [
      '支持文生图、参考图编辑、透明 PNG、自定义尺寸、14 种画幅及最多 14 张参考图',
      eightKEnabled
        ? '8K 支持 8192×8192、1:1 非透明 JPEG 文生图'
        : '8K 暂未开放',
    ].join('。') + '。',
  };
}

export function banana3EightKError({ enabled, workflow, aspectRatio, format, background }) {
  if (!enabled) return '8K 尚未开放。';
  if (workflow !== 'generate' || aspectRatio !== '1:1' ||
      format !== 'jpeg' || background === 'transparent') {
    return BANANA_3_8K_REQUIREMENTS;
  }
  return '';
}

export function banana3CustomSize(value) {
  const match = /^(\d{1,4})\s*[x×]\s*(\d{1,4})$/i.exec(String(value).trim());
  if (!match) return '';
  const width = Number(match[1]);
  const height = Number(match[2]);
  const area = width * height;
  if (width / height > 8 || height / width > 8 ||
      area < 262144 || area > 1048576) return '';
  return `${width}x${height}`;
}

export function banana3TierPrice(resolution, customSize) {
  const tier = resolution === 'custom' && banana3CustomSize(customSize) ? '1K' : resolution;
  return Object.hasOwn(NANO_BANANA_3_OUTPUT_CNY, tier)
    ? String(NANO_BANANA_3_OUTPUT_CNY[tier])
    : '';
}

export function banana3ImageConfig({ aspectRatio, resolution, customSize, background, format, quality }) {
  const custom = resolution === 'custom';
  const imageSize = custom ? banana3CustomSize(customSize) : resolution;
  const transparent = background === 'transparent';
  return {
    image_size: imageSize,
    generationConfig: {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: {
        imageSize,
        ...(!custom && aspectRatio ? { aspectRatio } : {}),
        ...(transparent ? { background: 'TRANSPARENT' } : {}),
        imageOutputOptions: {
          mimeType: transparent || format !== 'jpeg' ? 'image/png' : 'image/jpeg',
        },
      },
      thinkingConfig: { thinkingLevel: quality },
    },
  };
}
