import assert from 'node:assert/strict';
import test from 'node:test';
import { generationQuote } from './generation-quote.js';
import {
  isSpecialImageModel,
  SPECIAL_IMAGE_MODELS,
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
    for (const resolution of ['auto', '1K', '2K', '4K', 'custom']) {
      assert.equal(
        generationQuote({ priceLabel: model.priceLabel, resolution }),
        '¥0.12',
      );
    }
  }
  assert.equal(isSpecialImageModel('gpt-image-2.5-flare'), false);
});

test('both products send the concrete size chosen in the shared workbench', () => {
  for (const { value: model } of SPECIAL_IMAGE_MODELS) {
    for (const size of ['auto', '1024x1024', '1152x2048', '2880x2880', '2160x3840', '1280x960']) {
      const input = { model, group: 'default', prompt: 'blue square', n: 4, quality: 'high' };
      assert.deepEqual(specialImageRequest(input, size), {
        model,
        prompt: 'blue square',
        group: 'default',
        n: 1,
        size,
      });
    }
  }
});
