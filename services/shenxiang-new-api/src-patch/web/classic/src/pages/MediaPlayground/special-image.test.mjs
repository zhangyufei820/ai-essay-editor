import assert from 'node:assert/strict';
import test from 'node:test';
import { generationQuote } from './generation-quote.js';
import {
  isSpecialImageModel,
  SPECIAL_IMAGE_MODELS,
  SPECIAL_IMAGE_OPTIONS,
  specialImagePresetFor,
  specialImageRequest,
} from './special-image.js';

test('both discounted models have the same price and accept one reference image', () => {
  assert.deepEqual(
    SPECIAL_IMAGE_MODELS.map(({ value, label }) => [value, label]),
    [
      ['gpt-image-2.5-special', 'GPT Image 2.5 特价'],
      ['gpt-image-2.6-special', 'GPT Image 2.6 特价'],
    ],
  );
  for (const model of SPECIAL_IMAGE_MODELS) {
    assert.equal(isSpecialImageModel(model.value), true);
    assert.equal(model.hint, '支持 1K／2K／4K 超分');
    assert.equal(model.priceLabel, '¥0.12/张');
    assert.equal(model.maxCount, 1);
    assert.equal(model.edit, true);
    assert.equal(model.maxReferenceImages, 1);
    for (const resolution of model.resolutions) {
      assert.equal(
        generationQuote({ priceLabel: model.priceLabel, resolution }),
        '¥0.12',
      );
    }
  }
  assert.equal(isSpecialImageModel('gpt-image-2.5-flare'), false);
});

test('each preset only sends the corresponding verified pixel size', () => {
  assert.deepEqual(SPECIAL_IMAGE_OPTIONS, [
    { value: '1K', label: '1K · 1:1' },
    { value: '2K', label: '2K · 16:9' },
    { value: '4K', label: '4K · 16:9' },
  ]);
  for (const { value: model } of SPECIAL_IMAGE_MODELS) {
    for (const [resolution, size] of [
      ['1K', '1024x1024'],
      ['2K', '2048x1152'],
      ['4K', '3840x2160'],
      ['custom', '1024x1024'],
    ]) {
      const input = {
        model,
        group: 'default',
        prompt: 'blue square',
        n: 4,
        quality: 'high',
        aspect_ratio: '9:16',
      };
      assert.equal(
        specialImagePresetFor(resolution).ratio,
        size === '1024x1024' ? '1:1' : '16:9',
      );
      assert.deepEqual(specialImageRequest(input, resolution), {
        model,
        prompt: 'blue square',
        group: 'default',
        n: 1,
        size,
      });
    }
  }
});
