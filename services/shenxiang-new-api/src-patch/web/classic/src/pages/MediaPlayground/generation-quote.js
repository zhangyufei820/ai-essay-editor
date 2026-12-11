// Use the same published rates as the model picker. An unknown rate has no quote.
export function generationQuote({ priceLabel = '', resolution, count = 1, duration, bananaPrice }) {
  let rate;
  let units = count;
  let estimate = false;
  if (bananaPrice !== undefined) {
    if (!bananaPrice) return '';
    rate = Number(bananaPrice);
  } else {
    const fixed = /^¥([\d.]+)\/(张|秒|次)$/.exec(priceLabel);
    if (fixed) {
      rate = Number(fixed[1]);
      estimate = fixed[2] === '秒';
      if (estimate) units = duration;
      if (fixed[2] === '次') units = 1;
    } else {
      const tiers = [...priceLabel.matchAll(/(\d+K)\s+¥([\d.]+)/g)];
      const tier = tiers.find(([_, key]) => key === resolution);
      if (!tier) return '';
      rate = Number(tier[2]);
    }
  }
  if (!Number.isFinite(rate) || !Number.isInteger(units) || units < 1) return '';
  return `${estimate ? '预计 ' : ''}¥${Number((rate * units).toFixed(6))}`;
}
