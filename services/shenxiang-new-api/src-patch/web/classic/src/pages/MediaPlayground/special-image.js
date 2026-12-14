import {
  SPECIAL_IMAGE_CATALOG,
  SPECIAL_IMAGE_HINT,
  SPECIAL_IMAGE_PRICE,
} from '../../constants/specialImagePricing.js';

const presets = [
  { value: '1K', ratio: '1:1', size: '1024x1024' },
  { value: '2K', ratio: '16:9', size: '2048x1152' },
  { value: '4K', ratio: '16:9', size: '3840x2160' },
];

export const SPECIAL_IMAGE_OPTIONS = presets.map(({ value, ratio }) => ({
  value,
  label: `${value} · ${ratio}`,
}));

export const SPECIAL_IMAGE_MODELS = SPECIAL_IMAGE_CATALOG.map((model) => ({
  ...model,
  sizes: presets.map(({ size }) => size),
  aspectRatios: [...new Set(presets.map(({ ratio }) => ratio))],
  resolutions: presets.map(({ value }) => value),
  defaultResolution: presets[0].value,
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

export function specialImagePresetFor(resolution) {
  return presets.find(({ value }) => value === resolution) || presets[0];
}

export function specialImageRequest({ model, group, prompt }, resolution) {
  return {
    model,
    group,
    prompt,
    n: 1,
    size: specialImagePresetFor(resolution).size,
  };
}
