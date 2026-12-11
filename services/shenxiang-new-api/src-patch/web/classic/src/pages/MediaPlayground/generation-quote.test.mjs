import test from 'node:test';
import assert from 'node:assert/strict';
import { generationQuote } from './generation-quote.js';

test('generation button uses the active tier and the full image count', () => {
  assert.equal(generationQuote({ bananaPrice: '0.253', count: 1 }), '¥0.253');
  assert.equal(generationQuote({ priceLabel: '1K ¥0.132 / 2K ¥0.176', resolution: '2K', count: 3 }), '¥0.528');
  assert.equal(generationQuote({ priceLabel: '¥0.165/张', count: 2 }), '¥0.33');
});

test('timed video quotes use the selected duration and hide unavailable prices', () => {
  assert.equal(generationQuote({ priceLabel: '¥1.98/秒', duration: 2 }), '预计 ¥3.96');
  for (const input of [{ bananaPrice: '' }, { priceLabel: '¥0.66/秒' }, { priceLabel: '4K ¥0.231', resolution: '8K' }]) {
    assert.equal(generationQuote(input), '');
  }
});
