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

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUpLeft, Scan } from 'lucide-react';
import ridge from './samples/ridge.webp';
import ridgeThumb from './samples/ridge-thumb.webp';
import ridgeMedium from './samples/ridge-medium.webp';
import ridgeRetina from './samples/ridge-retina.webp';
import surf from './samples/surf.webp';
import surfThumb from './samples/surf-thumb.webp';
import surfMedium from './samples/surf-medium.webp';
import surfRetina from './samples/surf-retina.webp';
import rain from './samples/rain.webp';
import rainThumb from './samples/rain-thumb.webp';
import rainMedium from './samples/rain-medium.webp';
import rainRetina from './samples/rain-retina.webp';
import opera from './samples/opera.webp';
import operaThumb from './samples/opera-thumb.webp';
import operaMedium from './samples/opera-medium.webp';
import operaRetina from './samples/opera-retina.webp';
import macro from './samples/macro.webp';
import macroThumb from './samples/macro-thumb.webp';
import macroMedium from './samples/macro-medium.webp';
import macroRetina from './samples/macro-retina.webp';

// Photographs under the Unsplash License. Keep samples separate from user work.
const examples = [
  {
    name: '沙海余晖',
    image: ridge,
    motion: '镜头沿沙脊缓慢横移，驼队向远处行进，风卷起细沙。',
    thumbnail: ridgeThumb,
    medium: ridgeMedium,
    mediumWidth: 640,
    retina: ridgeRetina,
    retinaWidth: 768,
    author: 'Rafael Peier',
    photo: '5e6sP-L_7Ok',
    prompt:
      '夕阳下的撒哈拉沙漠，驼队沿着沙丘的脊线缓慢前行。高机位远景，金色侧逆光勾勒起伏的沙纹，远处的沙丘渐隐在薄雾里。',
  },
  {
    name: '浪潮之间',
    image: surf,
    motion: '镜头保持垂直俯拍，随冲浪者前行，浪花向两侧散开。',
    thumbnail: surfThumb,
    medium: surfMedium,
    mediumWidth: 640,
    retina: surfRetina,
    retinaWidth: 768,
    author: 'Bernd Dittrich',
    photo: 'D90rM8_RVlE',
    prompt:
      '垂直俯拍深青色的海面，白色浪花在冲浪者周围翻卷，细碎的泡沫织成纹理。自然光，高速快门，清晰的水面细节。',
  },
  {
    name: '雨夜霓虹',
    image: rain,
    motion: '摄像机沿街道缓慢推进，车灯掠过湿润的路面，细雨落在镜头前。',
    thumbnail: rainThumb,
    medium: rainMedium,
    mediumWidth: 576,
    retina: rainRetina,
    retinaWidth: 768,
    author: 'Valentin BEAUVAIS',
    photo: 'yVUQlyRlJSw',
    prompt:
      '雨夜的东京街头，蓝紫色霓虹灯与红色尾灯倒映在积水中。街道在画面中央延伸至远处，低机位，电影胶片质感。',
  },
  {
    name: '光的曲线',
    image: opera,
    motion: '镜头平稳向上摇，沿曲线越过建筑轮廓，天空中的云缓慢飘过。',
    thumbnail: operaThumb,
    medium: operaMedium,
    mediumWidth: 640,
    retina: operaRetina,
    retinaWidth: 768,
    author: 'Declan Sun',
    photo: 'w63H2eO3Uz4',
    prompt:
      '仰视现代建筑的白色曲面，细密的立面线条向天光汇聚，弧形开口露出湛蓝天空。极简构图，冷灰色阴影，建筑摄影。',
  },
  {
    name: '花瓣微距',
    image: macro,
    motion: '镜头微微推近，焦点从前景花瓣移至花心，花瓣随风轻动。',
    thumbnail: macroThumb,
    medium: macroMedium,
    mediumWidth: 576,
    retina: macroRetina,
    retinaWidth: 768,
    author: 'Toan Chu',
    photo: 'ETx4RyJRoig',
    prompt:
      '微距摄影，一朵珊瑚粉大丽花在画面中央绽放，花瓣呈螺旋层层展开。柔和的侧光照亮花瓣边缘，墨绿色背景虚化。',
  },
];

export function useStudioFrame(source) {
  const [example, setExample] = useState(examples[0]);
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!(source instanceof Blob) || !source.type.startsWith('image/')) return;
    const url = URL.createObjectURL(source);
    setPreview({ source, url });
    return () => URL.revokeObjectURL(url);
  }, [source]);
  const sourceUrl = source && preview?.source === source ? preview.url : '';
  return { example, setExample, sourceUrl };
}

export default function StudioFraming({
  value,
  frame,
  frameRef,
  onApply,
  video = false,
}) {
  const { t } = useTranslation('studio');
  const { example, setExample, sourceUrl } = frame;
  const [originalRatio, setOriginalRatio] = useState(null);
  const dimensions = /^(\d+)\s*[:x×]\s*(\d+)$/.exec(value || '');
  const ratio =
    dimensions && Number(dimensions[1]) > 0 && Number(dimensions[2]) > 0
      ? Number(dimensions[1]) / Number(dimensions[2])
      : originalRatio || 1;
  const showExamples = !sourceUrl && onApply;
  const samplePrompt = video
    ? [t(example.prompt), t(example.motion)].join(' ')
    : t(example.prompt);

  return (
    <figure className='mp-studio-framing' ref={frameRef} tabIndex={-1}>
      <figcaption>
        <strong>
          <Scan size={18} aria-hidden />
          {t('画幅预览')}
        </strong>
        <span>
          {sourceUrl ? t('参考图') : t('示例图')} ·{' '}
          {dimensions ? value : t('自动画幅')}
        </span>
      </figcaption>
      <div className='mp-studio-frame-stage'>
        <div
          style={{ aspectRatio: ratio, width: `min(100%, ${ratio * 100}cqh)` }}
        >
          <img
            src={sourceUrl || example.image}
            srcSet={
              sourceUrl
                ? undefined
                : `${example.thumbnail} 272w, ${example.medium} ${example.mediumWidth}w, ${example.retina} ${example.retinaWidth}w, ${example.image} 1440w`
            }
            sizes='(max-width: 979px) calc(100vw - 40px), 44vw'
            fetchPriority={sourceUrl ? undefined : 'high'}
            alt={sourceUrl ? t('参考图取景预览') : t(example.name)}
            onLoad={({ currentTarget }) =>
              setOriginalRatio(
                currentTarget.naturalWidth / currentTarget.naturalHeight,
              )
            }
          />
        </div>
      </div>
      {!sourceUrl && (
        <div className='mp-example-caption'>
          <div>
            <strong>{t(example.name)}</strong>
            <a
              href={`https://unsplash.com/photos/${example.photo}`}
              target='_blank'
              rel='noopener noreferrer'
            >
              {example.author} / Unsplash
            </a>
          </div>
          {showExamples && (
            <button
              type='button'
              onClick={() => onApply(samplePrompt)}
              title={samplePrompt}
            >
              <ArrowUpLeft size={16} aria-hidden />
              {video ? t('套用镜头描述') : t('用此提示词')}
            </button>
          )}
        </div>
      )}
      {showExamples && (
        <div
          className='mp-example-strip'
          role='group'
          aria-label={t('切换示例图')}
        >
          {examples.map((item) => (
            <button
              type='button'
              key={item.photo}
              aria-label={t(item.name)}
              aria-pressed={example === item}
              onClick={() => setExample(item)}
            >
              <img src={item.thumbnail} alt='' />
            </button>
          ))}
        </div>
      )}
    </figure>
  );
}
