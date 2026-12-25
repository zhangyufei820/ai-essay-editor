import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  NANO_BANANA_3_MODEL,
  NANO_BANANA_3_OUTPUT_CNY,
  NANO_BANANA_3_SPECIAL_MODEL,
  NANO_BANANA_3_SPECIAL_PRICE_CNY,
  NANO_BANANA_3_SPECIAL_RESOLUTIONS,
} from './nanoBanana3Pricing.js';
import * as specialImagePricing from './specialImagePricing.js';
import * as tuziMediaPricing from './tuziMediaPricing.js';

import {
  banana3ImageConfig,
  banana3ModelCardDetails,
} from '../pages/MediaPlayground/banana3.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('Nano Banana 3 displays the same CNY tiers as server settlement', () => {
  const goSource = read('../../../../dto/nano_banana3.go');
  const serverModel = goSource.match(/const NanoBanana3Model = "([^"]+)"/)?.[1];
  const pricing = goSource
    .split('func NanoBanana3PriceCNY(')[1]
    ?.split('\nfunc ')[0];
  const serverRates = Object.fromEntries(
    Array.from(
      pricing.matchAll(/case "(\dK)":\s*return ([\d.]+), nil/g),
      ([, size, rate]) => [size, Number(rate)],
    ),
  );
  assert.equal(NANO_BANANA_3_MODEL, serverModel);
  assert.deepEqual(NANO_BANANA_3_OUTPUT_CNY, serverRates);
  assert.deepEqual(Object.keys(serverRates), ['1K', '2K', '4K', '8K']);
});

test('model plaza keeps fixed prices across groups and gates the 8K price on publication', () => {
  const { calculateModelPrice, getModelPriceItems } = loadMediaPricingHelpers();
  const groupRatio = { default: 1, discount: 0.25, plus: 0.5, pro: 2 };
  for (const selectedGroup of ['all', ...Object.keys(groupRatio)]) {
    for (const enabled of [undefined, false, true]) {
      const result = calculateModelPrice({
        record: {
          model_name: NANO_BANANA_3_MODEL,
          enable_groups: Object.keys(groupRatio),
          nano_banana3_8k_enabled: enabled,
        },
        selectedGroup,
        groupRatio,
      });
      assert.equal(result.usedGroupRatio, 1);
      const items = getModelPriceItems(result, (label) => label);
      assert.deepEqual(
        Array.from(items, ({ value, suffix }) => value + suffix),
        [
          '¥0.132 / 张',
          '¥0.176 / 张',
          '¥0.231 / 张',
          enabled ? '¥0.253 / 张' : '预留，暂未开放',
        ],
      );
      assert.equal(items[3].label, '8K');
      assert.equal(Boolean(items[3].unavailable), !enabled);
    }
  }
});

function loadMediaPricingHelpers() {
  const source = read('../helpers/utils.jsx');
  const displayOverrides = source.slice(
    source.indexOf('const PRICING_DISPLAY_OVERRIDES ='),
    source.indexOf('export function applyPricingDisplayOverrides('),
  );
  const calculators = source.slice(
    source.indexOf('export const calculateModelPrice ='),
    source.indexOf('export const formatDynamicPriceSummary ='),
  );
  return runInNewContext(
    `${displayOverrides}${calculators}\n({ calculateModelPrice, getModelPriceItems })`.replace(
      /^export /gm,
      '',
    ),
    {
      NANO_BANANA_3_MODEL,
      NANO_BANANA_3_OUTPUT_CNY,
      NANO_BANANA_3_SPECIAL_MODEL,
      NANO_BANANA_3_SPECIAL_PRICE_CNY,
      seedance26Prices: JSON.parse(read('../../../../dto/seedance26_prices.json')),
      ...specialImagePricing,
      ...tuziMediaPricing,
    },
  );
}

test('Media prices are fixed CNY retail values across every group', () => {
  const { calculateModelPrice, getModelPriceItems } = loadMediaPricingHelpers();
  for (const [model, price, unit] of [
    [NANO_BANANA_3_SPECIAL_MODEL, '¥0.12', '张'],
    ['gpt-image-2.5-special', '¥0.12', '张'],
    ['gpt-image-2.6-special', '¥0.12', '张'],
    [tuziMediaPricing.FLUX_31_MODEL, '¥0.165', '张'],
    [tuziMediaPricing.MAGI_2_MODEL, '¥0.616', '秒'],
  ]) {
    for (const selectedGroup of ['all', 'default', 'discount', 'pro']) {
      const result = calculateModelPrice({
        record: {
          model_name: model,
          enable_groups: ['default', 'discount', 'pro'],
        },
        selectedGroup,
        groupRatio: { default: 1, discount: 0.25, pro: 2 },
      });
      assert.equal(result.price, price);
      assert.equal(result.usedGroupRatio, 1);
      const [item] = getModelPriceItems(result, (label) => label);
      assert.equal(item.value, price);
      assert.equal(item.suffix, ` / ${unit}`);
    }
  }
});

test('model plaza shows one billing unit for every video and image tier', () => {
  const { calculateModelPrice, getModelPriceItems } = loadMediaPricingHelpers();
  for (const [model, expected] of [
    ['happywan', ['480P ¥0.33 / 秒', '720P ¥0.66 / 秒', '1080P ¥1.32 / 秒']],
    [
      'happywan-prime',
      ['480P ¥0.495 / 秒', '720P ¥0.99 / 秒', '1080P ¥1.98 / 秒'],
    ],
    [
      'doubao-seedream-5-5-261028',
      ['参考图 ¥0.0385 / 张', '低档出图 ¥0.1001 / 张', '高档出图 ¥0.1771 / 张'],
    ],
  ]) {
    for (const selectedGroup of ['all', 'default', 'discount', 'pro']) {
      const result = calculateModelPrice({
        record: {
          model_name: model,
          enable_groups: ['default', 'discount', 'pro'],
        },
        selectedGroup,
        groupRatio: { default: 1, discount: 0.25, pro: 2 },
      });
      assert.equal(result.usedGroupRatio, 1);
      const items = getModelPriceItems(result, (label) => label);
      assert.deepEqual(
        Array.from(
          items,
          ({ label, value, suffix }) => `${label} ${value}${suffix}`,
        ),
        expected,
      );
    }
  }
});

test('8K keeps the selected aspect ratio, transparency and output format', () => {
  for (const [aspectRatio, background, format, mimeType] of [
    ['16:9', 'auto', 'jpeg', 'image/jpeg'],
    ['8:1', 'auto', 'jpeg', 'image/jpeg'],
    ['3:2', 'transparent', 'png', 'image/png'],
    ['1:1', 'auto', 'png', 'image/png'],
  ]) {
    const payload = banana3ImageConfig({
      resolution: '8K',
      quality: 'MEDIUM',
      aspectRatio,
      background,
      format,
      compression: 78,
    });
    assert.equal(payload.image_size, '8K');
    assert.deepEqual(payload.generationConfig.imageConfig, {
      imageSize: '8K',
      aspectRatio,
      ...(background === 'transparent' ? { background: 'TRANSPARENT' } : {}),
      imageOutputOptions: {
        mimeType,
        ...(mimeType === 'image/jpeg' ? { compressionQuality: 78 } : {}),
      },
    });
  }
});

test('workshop model card shows the published 8K price and output limits', () => {
  const details = banana3ModelCardDetails(true);

  assert.equal(details.badge, '8K');
  assert.deepEqual(details.resolutions, ['1K', '2K', '4K', '8K', 'custom']);
  assert.equal(
    details.priceLabel,
    '1K ¥0.132 / 2K ¥0.176 / 4K ¥0.231 / 8K ¥0.253',
  );
  assert.match(details.hint, /8K 支持多画幅、参考图编辑和透明 PNG/);
});

test('workshop model card keeps 8K marked unavailable before publication', () => {
  const details = banana3ModelCardDetails(false);

  assert.equal(details.badge, '4K');
  assert.deepEqual(details.resolutions, ['1K', '2K', '4K', 'custom']);
  assert.equal(details.priceLabel, '1K ¥0.132 / 2K ¥0.176 / 4K ¥0.231');
  assert.match(details.hint, /8K 暂未开放/);
});


test('Banana 3 special shares the backend price and lists only its three output sizes', () => {
  const dto = read('../../../../dto/nano_banana3.go');
  assert.equal(Number(dto.match(/const NanoBanana3SpecialPriceCNY = ([0-9.]+)/)?.[1]), NANO_BANANA_3_SPECIAL_PRICE_CNY);
  assert.deepEqual(NANO_BANANA_3_SPECIAL_RESOLUTIONS, ['1K', '2K', '4K']);
});
