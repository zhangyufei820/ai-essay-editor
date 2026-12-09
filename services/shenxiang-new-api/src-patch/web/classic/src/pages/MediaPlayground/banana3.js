import {
  NANO_BANANA_3_MODEL,
  NANO_BANANA_3_OUTPUT_CNY,
} from '../../constants/nanoBanana3Pricing.js';

export const BANANA_3_MODEL = NANO_BANANA_3_MODEL;
export const BANANA_3_REFERENCE_LIMIT = 14;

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
