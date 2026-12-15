import {
  SPECIAL_IMAGE_CATALOG,
  SPECIAL_IMAGE_HINT,
  SPECIAL_IMAGE_PRICE,
} from '../../constants/specialImagePricing.js';

export const SPECIAL_IMAGE_MODELS = SPECIAL_IMAGE_CATALOG.map((model) => ({
  ...model,
  defaultSize: '1:1',
  defaultResolution: '1K',
  maxCount: 1,
  maxReferenceImages: 1,
  edit: true,
  priceLabel: `${SPECIAL_IMAGE_PRICE}/张`,
  billingLabel: '按张计费',
  hint: SPECIAL_IMAGE_HINT,
}));

export function isSpecialImageModel(model) {
  return SPECIAL_IMAGE_MODELS.some(({ value }) => value === model);
}

export function specialImageRequest({ model, group, prompt }, size) {
  return { model, group, prompt, n: 1, size };
}
