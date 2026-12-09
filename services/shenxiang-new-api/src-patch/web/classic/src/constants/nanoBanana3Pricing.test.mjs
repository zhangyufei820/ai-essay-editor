import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  NANO_BANANA_3_MODEL,
  NANO_BANANA_3_OUTPUT_CNY,
} from './nanoBanana3Pricing.js';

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
  assert.deepEqual(Object.keys(serverRates), ['1K', '2K', '4K']);
});

test('model plaza prices stay fixed across groups and 8K carries no price', () => {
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
    { NANO_BANANA_3_MODEL, NANO_BANANA_3_OUTPUT_CNY },
  );
  const groupRatio = { default: 1, discount: 0.25, plus: 0.5, pro: 2 };
  for (const selectedGroup of ['all', ...Object.keys(groupRatio)]) {
    const result = calculateModelPrice({
      record: {
        model_name: NANO_BANANA_3_MODEL,
        enable_groups: Object.keys(groupRatio),
      },
      selectedGroup,
      groupRatio,
    });
    assert.equal(result.usedGroupRatio, 1);
    const items = getModelPriceItems(result, (label) => label);
    assert.deepEqual(
      Array.from(items, ({ value, suffix }) => value + suffix),
      ['¥0.132 / 张', '¥0.176 / 张', '¥0.231 / 张', '预留，暂未开放'],
    );
    assert.equal(items[3].label, '8K');
    assert.equal(items[3].unavailable, true);
  }
});
