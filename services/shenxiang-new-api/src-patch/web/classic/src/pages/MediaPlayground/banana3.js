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

import {
  NANO_BANANA_3_MODEL,
  NANO_BANANA_3_OUTPUT_CNY,
  NANO_BANANA_3_SPECIAL_MODEL,
  NANO_BANANA_3_SPECIAL_PRICE_CNY,
  NANO_BANANA_3_SPECIAL_RESOLUTIONS,
} from '../../constants/nanoBanana3Pricing.js';

export const BANANA_3_MODEL = NANO_BANANA_3_MODEL;
export const BANANA_3_REFERENCE_LIMIT = 14;
export const BANANA_3_SPECIAL_MODEL = NANO_BANANA_3_SPECIAL_MODEL;
export const BANANA_3_SPECIAL_RESOLUTIONS = NANO_BANANA_3_SPECIAL_RESOLUTIONS;
export const BANANA_3_SPECIAL_PRICE = String(NANO_BANANA_3_SPECIAL_PRICE_CNY);

export function isBanana3Model(model) {
  return model === BANANA_3_MODEL || model === BANANA_3_SPECIAL_MODEL;
}

export function banana3ModelCardDetails(eightKEnabled) {
  const prices = Object.entries(NANO_BANANA_3_OUTPUT_CNY)
    .filter(([resolution]) => eightKEnabled || resolution !== '8K')
    .map(([resolution, price]) => `${resolution} ¥${price.toFixed(3)}`);

  return {
    badge: eightKEnabled ? '8K' : '4K',
    priceLabel: prices.join(' / '),
    resolutions: ['1K', '2K', '4K', ...(eightKEnabled ? ['8K'] : []), 'custom'],
    hint:
      [
        '支持文生图、参考图编辑、透明 PNG、自定义尺寸、14 种画幅及最多 14 张参考图',
        eightKEnabled ? '8K 支持多画幅、参考图编辑和透明 PNG' : '8K 暂未开放',
      ].join('。') + '。',
  };
}

export function banana3CustomSize(value) {
  const match = /^(\d{1,4})\s*[x×]\s*(\d{1,4})$/i.exec(String(value).trim());
  if (!match) return '';
  const width = Number(match[1]);
  const height = Number(match[2]);
  const area = width * height;
  if (
    width / height > 8 ||
    height / width > 8 ||
    area < 262144 ||
    area > 1048576
  )
    return '';
  return `${width}x${height}`;
}

export function banana3TierPrice(resolution, customSize) {
  const tier =
    resolution === 'custom' && banana3CustomSize(customSize)
      ? '1K'
      : resolution;
  return Object.hasOwn(NANO_BANANA_3_OUTPUT_CNY, tier)
    ? String(NANO_BANANA_3_OUTPUT_CNY[tier])
    : '';
}

export function banana3ImageConfig({
  aspectRatio,
  resolution,
  customSize,
  background,
  format,
  quality,
  compression,
}) {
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
          mimeType:
            transparent || format !== 'jpeg' ? 'image/png' : 'image/jpeg',
          ...(!transparent && format === 'jpeg' && Number.isInteger(compression)
            ? { compressionQuality: compression }
            : {}),
        },
      },
      thinkingConfig: { thinkingLevel: quality },
    },
  };
}
