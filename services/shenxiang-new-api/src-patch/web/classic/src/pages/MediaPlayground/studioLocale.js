/*
Copyright (C) 2025 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/

import i18n from 'i18next';

const loading = new Map();

// The route's Suspense boundary waits for just the active language. The source
// keys are Simplified Chinese, including interpolation placeholders.
export function ensureStudioLocale(language) {
  if (
    !language ||
    language === 'zh-CN' ||
    i18n.hasResourceBundle(language, 'studio')
  )
    return;
  if (!loading.has(language)) {
    const request = import(
      /* webpackChunkName: "studio-locale-[request]" */ `./locales/${language}.json`
    )
      .then(({ default: messages }) =>
        i18n.addResourceBundle(language, 'studio', messages),
      )
      .catch(() => i18n.addResourceBundle(language, 'studio', {}))
      .finally(() => loading.delete(language));
    loading.set(language, request);
  }
  throw loading.get(language);
}

export function studioText(key, values) {
  return i18n.t(key, { ...values, ns: 'studio', keySeparator: false });
}

// Quote calculation uses the original per-unit tokens. Localize only the result.
export function studioPrice(label) {
  if (!label || i18n.language === 'zh-CN') return label;
  const value = label
    .replace(/^预计 /, '')
    .replace(/¥([\d.]+)(?:\/(张|秒|次))?/g, (_, amount, unit) => {
      const number = Number(amount).toLocaleString(i18n.language, {
        minimumFractionDigits: amount.split('.')[1]?.length || 0,
        maximumFractionDigits: 6,
        useGrouping: false,
      });
      const price = `CNY ${number}`;
      return unit ? studioText(`{{price}}/${unit}`, { price }) : price;
    });
  return label.startsWith('预计 ')
    ? studioText('预计 {{price}}', { price: value })
    : value;
}
