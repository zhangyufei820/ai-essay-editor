export const FLUX_31_MODEL = 'flux-3.1-image';
export const FLUX_31_PRICE_CNY = '0.165';

export const HAPPYWAN_OUTPUT_CNY_PER_SECOND = {
  happywan: '0.33',
  'happywan-prime': '0.495',
};

export function happyWanRate(model, resolution) {
  const multiplier = { '480P': 1, '720P': 2, '1080P': 4 }[resolution];
  const base = HAPPYWAN_OUTPUT_CNY_PER_SECOND[model];
  return base && multiplier ? Number((Number(base) * multiplier).toFixed(3)) : undefined;
}

export const MAGI_2_MODEL = 'magi-2';
export const MAGI_2_CNY_PER_SECOND = '0.616';
