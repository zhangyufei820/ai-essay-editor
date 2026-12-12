#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import process from 'node:process'

const DEFAULT_BASE_URL = 'http://127.0.0.1:3120'
const DEFAULT_TIMEOUT_MS = 15000

const requiredBundleMarkers = [
  'gpt-image-2-4K',
  '官转image 2稳定',
  '特价 image-2',
  'banana-2',
  'gemini-3-pro-image-preview',
  'gemini-3.1-flash-image-preview',
  'gemini-3.1-flash-image',
  'gemini-3-pro-image',
  'generationConfig',
  'responseModalities',
  'imageConfig',
  'responseFormat',
  '/pg/images/tasks/generations',
  '/pg/images/tasks/edits',
  '/pg/media/upload',
  '/pg/media/policy',
  '生成请求只会提交 URL',
  '上传总量上限 {{total}}',
  '无法识别参考图比例，请重新上传图片后再试。',
  '当前模型仅支持文生图，请切换到文生图或更换支持图片编辑的模型。',
  'imageTaskTerminal',
  'grok-video-super-720p',
  'moon-video-2.5-720p',
  'grok-video-1.5',
  'grok-video-1.5-1080p',
  'grok 4.6图片',
  'grok4.6视频',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
  'image 2电商商品图快速通道(1.5K)',
  'ecommerce-banana-2',
  'grok-imagine-image',
  '透明背景仅支持 PNG 或 WebP 输出格式。',
  '3840x1648',
  '1648x3840',
  'seedance-2.0-ld-17',
  'seedance-nsfw',
  'public_reference',
  'reverse_prompt_upstream_url',
  'upstream_url',
  'mp-video-preview-modal',
  '点击播放后放大',
]

const requiredBundlePatterns = [
  {
    label: 'GPT Image 2.5 Flare editing enabled',
    pattern: /value:\s*["']gpt-image-2\.5-flare["'][\s\S]{0,1500}?supportsInputFidelity:\s*(?:true|!0)[\s\S]{0,300}?edit:\s*(?:true|!0)/,
  },
  {
    label: 'GPT Image 2.5 Sunburst editing enabled',
    pattern: /value:\s*["']gpt-image-2\.5-sunburst["'][\s\S]{0,1500}?supportsInputFidelity:\s*(?:true|!0)[\s\S]{0,300}?edit:\s*(?:true|!0)/,
  },
  {
    label: 'automatic input fidelity is omitted upstream',
    pattern: /supportsInputFidelity&&["']auto["']!==[\w$]+&&\([\w$]+\.input_fidelity=[\w$]+\)/,
  },
  {
    label: 'stable Image 2 editing enabled',
    pattern: /value:\s*["']官转image 2稳定["'][\s\S]{0,1200}?edit:\s*(?:true|!0)/,
  },
  {
    label: 'discount Image 2 editing disabled',
    pattern: /value:\s*["']特价 image-2["'][\s\S]{0,1200}?edit:\s*(?:false|!1)/,
  },
  {
    label: 'Grok Video 1.5 text and image workflows',
    pattern: /value:\s*["']grok-video-1\.5["'][\s\S]{0,1200}?workflows:\s*\[["']text["'],["']image["']\]/,
  },
  {
    label: 'Moon Video 2.5 720P multimodal workflow',
    pattern: /value:\s*["']moon-video-2\.5-720p["'][\s\S]{0,1800}?workflows:\s*\[["']text["'],["']image["']\][\s\S]{0,500}?referenceLimits:\s*\{\s*image:\s*30,\s*video:\s*10,\s*audio:\s*10\s*\}/,
  },
  {
    label: 'Grok Video 1.5 1080P official image workflow',
    pattern: /value:\s*["']grok-video-1\.5-1080p["'][\s\S]{0,1800}?resolutions:\s*\[["']1080p["']\][\s\S]{0,600}?workflows:\s*\[["']image["']\]/,
  },
  {
    label: 'Grok 4.6 video fixed 720P duration tiers',
    pattern: /value:\s*["']grok4\.6视频["'][\s\S]{0,1400}?durations:\s*\[6,10,15\][\s\S]{0,500}?resolutions:\s*\[["']720p["']\][\s\S]{0,500}?workflows:\s*\[["']text["']\]/,
  },
  {
    label: 'Seedance LD-17 WC-B media constraints',
    pattern: /value:\s*["']seedance-2\.0-ld-17["'][\s\S]{0,1400}?referenceMaxFiles:\s*12[\s\S]{0,400}?workflows:\s*\[["']image["']\]/,
  },
]

const requiredStylePatterns = [
  {
    label: 'media route clears inherited content padding',
    pattern:
      /body\.mp-route-active \.semi-layout-content\{[^}]*padding:0!important/,
  },
  {
    label: 'desktop media panes reserve stable scrollbar space',
    pattern: /scrollbar-gutter:stable/,
  },
  {
    label: 'short desktop viewports keep generation controls visible',
    pattern:
      /@media \(min-width:1181px\) and \(max-height:820px\)[\s\S]*?body\.mp-route-active \.mp-parameter-panel\{(?=[^}]*position:sticky)(?=[^}]*bottom:0)[^}]*\}/,
  },
]

const expectedChannels = [
  {
    label: 'stable Image 2 primary channel',
    model: 'internal-image2-stable-v1',
    upstream: 'gpt-image-2',
    channelTag: 'xingren-stable-image2',
    requiredGroups: 'default,standard,pro,code,internal',
    baseUrlPattern: /^https:\/\//i,
  },
  {
    label: 'stable Image 2 fallback channel',
    model: 'internal-image2-stable-v1',
    upstream: 'gpt-image-2',
    channelTag: 'xingren-stable-image2-enterprise-fallback',
    requiredGroups: 'default,standard,pro,code,internal',
    optionalUntilStaged: true,
    allowDisabled: true,
    baseUrlPattern: /^https:\/\//i,
  },
  {
    label: 'Banana 2 MoonApiX channel',
    model: 'banana-2',
    upstream: 'gemini-3.1-flash-image-preview',
  },
  {
    label: 'Gemini 3 Pro Image MoonApiX channel',
    model: 'gemini-3-pro-image-preview',
    upstream: 'gemini-3-pro-image-preview',
  },
  {
    label: 'Gemini 3.1 Flash Image channel',
    model: 'gemini-3.1-flash-image',
    upstream: 'gemini-3.1-flash-image',
    optionalUntilStaged: true,
    baseUrlPattern: /^https:\/\/new\.ddpapi\.top$/i,
  },
  {
    label: 'Gemini 3 Pro Image channel',
    model: 'gemini-3-pro-image',
    upstream: 'gemini-3-pro-image',
    optionalUntilStaged: true,
    baseUrlPattern: /^https:\/\/new\.ddpapi\.top$/i,
  },
  {
    label: 'Grok Video 1.5 1080P channel',
    model: 'grok-video-1.5-1080p',
    upstream: 'grok-imagine-video-1.5',
    optionalUntilStaged: true,
    baseUrlPattern: /^https:\/\//i,
  },
  {
    label: 'Moon Video 2.5 720P channel',
    model: 'moon-video-2.5-720p',
    upstream: 'moon-2.5-ac-b-720p',
    optionalUntilStaged: true,
    baseUrlPattern: /moonapix\.com/i,
  },
]

function parseArgs(argv) {
  const options = {
    baseUrl: DEFAULT_BASE_URL,
    mysqlContainer: '',
    timeoutMs: DEFAULT_TIMEOUT_MS,
    skipDb: false,
  }

  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--base-url' && argv[index + 1]) {
      options.baseUrl = argv[index + 1]
      index += 1
    } else if (arg === '--mysql-container' && argv[index + 1]) {
      options.mysqlContainer = argv[index + 1]
      index += 1
    } else if (arg === '--timeout-ms' && argv[index + 1]) {
      options.timeoutMs = Number(argv[index + 1])
      index += 1
    } else if (arg === '--skip-db') {
      options.skipDb = true
    } else if (arg === '--help' || arg === '-h') {
      printHelp()
      process.exit(0)
    } else {
      fail([`unknown argument: ${arg}`])
    }
  }

  options.baseUrl = options.baseUrl.replace(/\/+$/, '')
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    fail(['--timeout-ms must be a positive number'])
  }
  return options
}

function printHelp() {
  console.log(`Usage:
  node scripts/check-media-playground-runtime.mjs [--base-url URL] [--mysql-container NAME]

Checks the deployed New API media playground runtime:
  - /api/status reports the classic theme
  - /console/media-playground serves the index and its named media JS and CSS chunks
  - the served bundle still contains Gemini/Banana image markers and task endpoints
  - the served styles keep Edge/short-viewport layout guards
  - optional MySQL channel config still maps MoonApiX Gemini image models correctly`)
}

async function fetchText(url, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' })
  if (!response.ok) {
    throw new Error(`${url} returned HTTP ${response.status}`)
  }
  return response.text()
}

async function checkStatus(baseUrl, timeoutMs) {
  const text = await fetchText(`${baseUrl}/api/status`, timeoutMs)
  if (!text.includes('"theme":"classic"')) {
    return ['api status does not report theme classic']
  }
  return []
}

// Rspack emits a literal path, or a name expression and a hash table indexed
// by chunk ID. Read these values without executing served JS.
function mediaChunkPath(index, extension) {
  const prefix = `static/${extension}/async/`
  const literal = index.match(
    new RegExp(String.raw`["'](${prefix}media-playground\.[a-f0-9]+\.${extension})["']`),
  )
  if (literal) return literal[1]

  const mapping = index.match(new RegExp(
    String.raw`["']${prefix}["']\+\(([^;]+?)\)` +
    String.raw`\+["']\.["']\+\(\{([^}]+)\}\)\[[\w$]+\]\+["']\.${extension}["']`,
  ))
  if (!mapping) throw new Error(`index missing media-playground ${extension} chunk mapping`)
  const [, names, hashes] = mapping
  // One named chunk uses a ternary, multiple named chunks use a lookup table.
  const id = names.match(/(?:^|[{,])(\d+)(?::|===[\w$]+\?)["']media-playground["']/)?.[1]
  if (!id) throw new Error(`index missing media-playground ${extension} chunk ID`)
  const hash = hashes.match(new RegExp(`(?:^|,)${id}:["']([a-f0-9]+)["']`))?.[1]
  if (!hash) throw new Error(`index missing media-playground ${extension} chunk hash`)
  return `${prefix}media-playground.${hash}.${extension}`
}

async function fetchMediaChunk(baseUrl, index, extension, timeoutMs) {
  const path = mediaChunkPath(index, extension)
  const content = await fetchText(`${baseUrl}/${path}`, timeoutMs)
  const marker = extension === 'css' ? '.mp-studio-framing' : '/pg/images/tasks/generations'
  if (!content.includes(marker) || /^\s*</.test(content)) {
    throw new Error(`served asset is not the media playground chunk: ${path}`)
  }
  return content
}

async function checkBundle(baseUrl, timeoutMs) {
  const page = await fetchText(`${baseUrl}/console/media-playground`, timeoutMs)
  const scripts = [...new Set([...page.matchAll(/static\/js\/[^"'<>\s]+\.js/g)].map((match) => match[0]))]
  const styles = [...new Set([...page.matchAll(/static\/css\/[^"'<>\s]+\.css/g)].map((match) => match[0]))]
  const indexScripts = scripts.filter((script) => /static\/js\/index\.[^/]+\.js$/.test(script))
  const errors = []

  if (scripts.length === 0) {
    return ['media playground page did not reference any static JS bundle']
  }
  if (indexScripts.length === 0) {
    errors.push('media playground page did not reference static/js/index.*.js')
  }
  if (styles.length === 0) {
    errors.push('media playground page did not reference any static CSS bundle')
  }

  const bundleParts = []
  const indexParts = []
  for (const script of scripts) {
    const part = await fetchText(`${baseUrl}/${script}`, timeoutMs)
    bundleParts.push(part)
    if (indexScripts.includes(script)) indexParts.push(part)
  }
  const index = indexParts.join('\n')
  bundleParts.push(await fetchMediaChunk(baseUrl, index, 'js', timeoutMs))
  const bundle = bundleParts.join('\n')

  for (const marker of requiredBundleMarkers) {
    if (!bundle.includes(marker)) {
      errors.push(`served bundle missing marker: ${marker}`)
    }
  }

  for (const required of requiredBundlePatterns) {
    if (!required.pattern.test(bundle)) {
      errors.push(`served bundle missing behavior: ${required.label}`)
    }
  }

  const styleParts = []
  for (const style of styles) {
    styleParts.push(await fetchText(`${baseUrl}/${style}`, timeoutMs))
  }
  styleParts.push(await fetchMediaChunk(baseUrl, index, 'css', timeoutMs))
  const styleBundle = styleParts.join('\n')

  for (const required of requiredStylePatterns) {
    if (!required.pattern.test(styleBundle)) {
      errors.push(`served styles missing behavior: ${required.label}`)
    }
  }

  return errors
}

function runMysqlQuery(container, sql) {
  const mysqlCommand =
    'mysql --default-character-set=utf8mb4 -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE" --batch --raw --skip-column-names'
  const result = spawnSync('docker', ['exec', '-i', container, 'sh', '-lc', mysqlCommand], {
    input: sql,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  })

  if (result.status !== 0) {
    const stderr = result.stderr.trim()
    throw new Error(stderr || `docker exec mysql exited with ${result.status}`)
  }
  return result.stdout
}

function parseRows(output) {
  return output
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id, status, baseUrl, models, modelMapping, tag, groups] = line.split('\t')
      let mapping = {}
      try {
        mapping = JSON.parse(modelMapping || '{}')
      } catch {
        mapping = {}
      }
      return {
        id,
        status,
        baseUrl: baseUrl || '',
        models: models || '',
        mapping,
        tag: tag || '',
        groups: groups || '',
      }
    })
}

function checkChannelRows(rows) {
  const errors = []
  for (const expected of expectedChannels) {
    const matchingRows = rows.filter(
      (row) =>
        row.models.split(',').map((item) => item.trim()).includes(expected.model) &&
        (!expected.channelTag || row.tag === expected.channelTag),
    )
    if (matchingRows.length === 0) {
      if (expected.optionalUntilStaged) continue
      errors.push(`${expected.label}: missing channel model ${expected.model}`)
      continue
    }

    const healthy = matchingRows.some((row) => {
      const upstream = row.mapping[expected.model] || expected.model
      const baseUrlPattern = expected.baseUrlPattern || /moonapix\.com/i
      return (
        (expected.allowDisabled || row.status === '1') &&
        baseUrlPattern.test(row.baseUrl) &&
        upstream === expected.upstream &&
        (!expected.requiredGroups || row.groups.replaceAll(' ', '') === expected.requiredGroups)
      )
    })

    if (!healthy) {
      errors.push(
        `${expected.label}: no enabled expected channel maps ${expected.model} to ${expected.upstream}`,
      )
    }
  }
  return errors
}

function checkDatabase(container) {
  const modelPatterns = expectedChannels
    .map((expected) => `models LIKE '%${expected.model}%' OR model_mapping LIKE '%${expected.model}%'`)
    .join(' OR ')
  const sql = `
SELECT id, status, base_url, models, model_mapping, COALESCE(tag, ''), COALESCE(\`group\`, '')
FROM channels
WHERE ${modelPatterns}
ORDER BY id;
`
  const output = runMysqlQuery(container, sql)
  return checkChannelRows(parseRows(output))
}

async function main() {
  const options = parseArgs(process.argv)
  const errors = []

  try {
    errors.push(...(await checkStatus(options.baseUrl, options.timeoutMs)))
    errors.push(...(await checkBundle(options.baseUrl, options.timeoutMs)))
    if (!options.skipDb && options.mysqlContainer) {
      errors.push(...checkDatabase(options.mysqlContainer))
    }
  } catch (error) {
    errors.push(error.message)
  }

  if (errors.length) return fail(errors)
  console.log('media playground runtime check passed')
}

function fail(errors) {
  console.error('media playground runtime check failed:')
  for (const error of errors) console.error(`- ${error}`)
  process.exitCode = 1
}

main()
