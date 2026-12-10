import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  NANO_BANANA_3_MODEL,
  NANO_BANANA_3_OUTPUT_CNY,
} from './nanoBanana3Pricing.js';
import * as tuziMediaPricing from './tuziMediaPricing.js';

import {
  banana3EightKError,
  banana3ImageConfig,
  banana3ModelCardDetails,
} from '../pages/MediaPlayground/banana3.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('Nano Banana 3 displays the same CNY tiers as server settlement', () => {
  const goSource = read('../../../../dto/nano_banana3.go');
  const serverModel = goSource.match(/const NanoBanana3Model = "([^"]+)"/)?.[1];
  const pricing = goSource.split('func NanoBanana3PriceCNY(')[1]?.split('\nfunc ')[0];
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
  const source = read('../helpers/utils.jsx');
  const displayOverrides = source.slice(
    source.indexOf('const PRICING_DISPLAY_OVERRIDES ='),
    source.indexOf('export function applyPricingDisplayOverrides('),
  );
  const calculators = source.slice(
    source.indexOf('export const calculateModelPrice ='),
    source.indexOf('export const formatDynamicPriceSummary ='),
  );
  const { calculateModelPrice, getModelPriceItems } = runInNewContext(
    `${displayOverrides}${calculators}
    ({ calculateModelPrice, getModelPriceItems })`.replace(/^export /gm, ''),
    { NANO_BANANA_3_MODEL, NANO_BANANA_3_OUTPUT_CNY, ...tuziMediaPricing },
  );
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
        ['¥0.132 / 张', '¥0.176 / 张', '¥0.231 / 张', enabled ? '¥0.253 / 张' : '预留，暂未开放'],
      );
      assert.equal(items[3].label, '8K');
      assert.equal(Boolean(items[3].unavailable), !enabled);
    }
  }
});

test('Tuzi media prices are fixed CNY retail values across every group', () => {
  const source = read('../helpers/utils.jsx');
  const displayOverrides = source.slice(
    source.indexOf('const PRICING_DISPLAY_OVERRIDES ='),
    source.indexOf('export function applyPricingDisplayOverrides('),
  );
  const calculators = source.slice(
    source.indexOf('export const calculateModelPrice ='),
    source.indexOf('export const formatDynamicPriceSummary ='),
  );
  const { calculateModelPrice, getModelPriceItems } = runInNewContext(
    `${displayOverrides}${calculators}\n({ calculateModelPrice, getModelPriceItems })`.replace(/^export /gm, ''),
    {
      NANO_BANANA_3_MODEL,
      NANO_BANANA_3_OUTPUT_CNY,
      ...tuziMediaPricing,
    },
  );
  for (const [model, price, unit] of [
    [tuziMediaPricing.FLUX_31_MODEL, '¥0.165', '张'],
    [tuziMediaPricing.MAGI_2_MODEL, '¥2.464', '次'],
    ['happywan', '¥0.33', '秒'],
    ['happywan-prime', '¥0.495', '秒'],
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

test('8K workshop submission requires a square opaque JPEG generation', () => {
  const input = {
    enabled: true,
    workflow: 'generate',
    aspectRatio: '1:1',
    format: 'jpeg',
    background: 'auto',
    resolution: '8K',
    quality: 'MEDIUM',
  };
  assert.equal(banana3EightKError(input), '');
  for (const change of [
    { enabled: false },
    { workflow: 'edit' },
    { aspectRatio: '3:2' },
    { format: 'png' },
    { background: 'transparent' },
  ]) {
    assert.notEqual(banana3EightKError({ ...input, ...change }), '');
  }
  const payload = banana3ImageConfig(input);
  assert.equal(payload.image_size, '8K');
  assert.deepEqual(payload.generationConfig.imageConfig, {
    imageSize: '8K',
    aspectRatio: '1:1',
    imageOutputOptions: { mimeType: 'image/jpeg' },
  });
});

test('workshop model card shows the published 8K price and output limits', () => {
  const details = banana3ModelCardDetails(true);

  assert.equal(details.badge, '8K');
  assert.equal(
    details.priceLabel,
    '1K ¥0.132 / 2K ¥0.176 / 4K ¥0.231 / 8K ¥0.253',
  );
  assert.match(details.hint, /8192×8192、1:1 非透明 JPEG 文生图/);
});

test('workshop model card keeps 8K marked unavailable before publication', () => {
  const details = banana3ModelCardDetails(false);

  assert.equal(details.badge, '4K');
  assert.equal(details.priceLabel, '1K ¥0.132 / 2K ¥0.176 / 4K ¥0.231');
  assert.match(details.hint, /8K 暂未开放/);
});
