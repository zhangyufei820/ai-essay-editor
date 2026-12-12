#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

function sourceRootFromArgs() {
  const index = process.argv.indexOf('--source-root')
  if (index !== -1 && process.argv[index + 1]) {
    return process.argv[index + 1]
  }
  return 'services/shenxiang-new-api/src-patch'
}

function readText(file) {
  return fs.readFileSync(file, 'utf8')
}

function missingMarkerErrors(label, text, markers) {
  return markers
    .filter((marker) =>
      marker instanceof RegExp ? !marker.test(text) : !text.includes(marker),
    )
    .map((marker) => `${label}: missing ${marker}`)
}

function main() {
  const sourceRoot = path.resolve(sourceRootFromArgs())
  const root = fs.existsSync(path.join(sourceRoot, 'web'))
    ? path.join(sourceRoot, 'web')
    : sourceRoot
  const classicPath = path.join(root, 'classic/src/pages/MediaPlayground/index.jsx')
  const seedreamPath = path.join(path.dirname(classicPath), 'SeedreamPanel.jsx')

  for (const file of [classicPath, seedreamPath]) {
    if (!fs.existsSync(file)) return fail([`missing required file: ${file}`])
  }

  const classic = readText(classicPath)
  const errors = []

  errors.push(
    ...missingMarkerErrors('prompt fallback helper', classic, [
      'function firstPromptText(...values)',
      'const text = String(value || \'\').trim()',
    ]),
  )

  errors.push(
    ...missingMarkerErrors('image result mapping', classic, [
      'function extractImageResults(',
      'const originalPrompt = firstPromptText(item.prompt, fallbackPrompt)',
      'displayPrompt: firstPromptText(revisedPrompt, originalPrompt)',
    ]),
  )

  errors.push(
    ...missingMarkerErrors('image task result mapping', classic, [
      'function imageTaskToResult(',
      'item.prompt',
      'task.prompt',
      'task.data?.prompt',
      'fallbackPrompt',
      'displayPrompt: firstPromptText(revisedPrompt, originalPrompt)',
    ]),
  )

  errors.push(
    ...missingMarkerErrors('image result model mapping', classic, [
      'function imageModelConfig(modelValue)',
      'function resultImageModelValue(result)',
      'function resultModelLabel(result, fallbackImageModel, fallbackVideoModel)',
      'fallbackModel = \'\'',
      'item.model ||',
      'task.model ||',
      'task.data?.model ||',
      'model: modelValue,',
      'modelLabel: firstPromptText(',
    ]),
  )

  errors.push(
    ...missingMarkerErrors('submit prompt snapshot', classic, [
      'const imageEditModelLockRef = useRef(\'\')',
      'const lockedEditModel =',
      'const effectiveRequestPayload =',
      /const storedRequest = \{\s*\.\.\.effectiveRequestPayload,\s*image_urls: uploadedReferences\.map\(\(item\) => item\.url\)/,
      /API\.post\(\s*'\/pg\/images\/tasks\/edits',\s*storedRequest,/,
      /API\.post\(\s*'\/pg\/images\/tasks\/generations',\s*effectiveRequestPayload,/,
      /const submittedPrompt = firstPromptText\(\s*effectiveRequestPayload\.prompt,\s*prompt,?\s*\)/,
      'const submittedModel = effectiveRequestPayload.model || imageModel',
      'const submittedModelLabel =',
      'pollImageTask(',
      'async function pollImageTask(',
      'imageTaskToResult(',
      'submittedModel',
      'submittedModelLabel',
    ]),
  )

  errors.push(
    ...missingMarkerErrors('result model reuse', classic, [
      /API\.get\('\/api\/user\/models', \{\s*params: \{ group \},\s*disableDuplicate: true,\s*skipErrorHandler: true,/,
      'userGroup={userState.user.group}',
      "useGroupModels(group === defaultGroup ? '' : group)",
      'const defaultGroup = IMAGE_GENERATION_GROUP.value',
      'const imageCatalog = useGroupModels(defaultGroup)',
      'const imageModels = imageCatalog.models',
      /buildSeedreamRequest\(form, urls\),\s*group: defaultGroup/,
      'onClick={catalog.retry}',
      /const isImageModelAllowed = \(value\) =>\s*imageModels\?\.includes\(value\) === true/,
      /!isImageModelAllowed\(hydratedSourceModelValue\)\s*\|\|\s*\(!seedreamSource && !sourceModel\)/,
      'if (lockedEditModel && !isImageModelAllowed(lockedEditModel))',
      'async function loadResultImageModelValue(result)',
      'const sourceModelValue = resultImageModelValue(result)',
      'await loadResultImageModelValue(result)',
      '原结果模型当前不可用',
      'imageEditModelLockRef.current = hydratedSourceModelValue',
      'setImageModel(hydratedSourceModelValue)',
      '已切回原结果模型',
      'activateImageEditWorkflow()',
    ]),
  )

  errors.push(
    ...missingMarkerErrors('result input replacement and limits', classic, [
      'const limit = imageReferenceLimitFor(targetModel)',
      'if (!replace && currentImages.length >= limit)',
      /const base = replace\s*\? referenceFiles\.filter\(\(item\) => referenceMediaTypeOf\(item\) !== 'image'\)/,
      'if (replace || targetModel !== imageModel) setMaskFile(null)',
      'if (!applyImageResultFile(file, hydratedSourceModelValue, action))',
      'const seedreamSource = hydratedSourceModelValue === SEEDREAM_MODEL',
      'if (reuseImage && seedreamSource)',
      "selectCreativeTask('seedream')",
      'seedreamEditSourceRef.current(file, action, policy)',
      'editSourceRef={seedreamEditSourceRef}',
    ]),
    ...missingMarkerErrors('Seedream result reuse', readText(seedreamPath), [
      "const base = action === 'edit' ? [] : sources.edit",
      "importFiles([file], 'edit', base, policy, file)",
      'inspectFile(file, targetMode, t)',
      '[targetMode]: [...base, ...checked]',
    ]),
    ...missingMarkerErrors('video result reuse', classic, [
      'await appendVideoReferenceFile(result, ticket)',
      'const targetCatalog = group === defaultGroup ? imageCatalog : videoCatalog',
      'targetCatalog.models.includes(videoModel)',
      "model.workflows.includes('image')",
      'const policy = videoReferencePolicy(target)',
      "const replaceImage = result.kind === 'image' && policy.maxFiles === 1",
      'const references = filterReferenceItemsByPolicy(base, policy)',
      'references.length >= policy.maxFiles',
      'counts[result.kind] >= policy.limits[result.kind]',
      /await loadMediaUploadPolicy\(target\.value, 'video_image'\);\s*if \(ticket !== reuseSequence\.current\) return;/,
      /setVideoModel\(target\.value\);\s*selectCreativeTask\('video', 'image'\)/,
      /reuseSequence\.current \+= 1;[\s\S]{0,160}?inspectedResultId,[\s\S]{0,220}?videoWorkflow,[\s\S]{0,200}?reversePromptFile,/,
    ]),
  )

  errors.push(
    ...missingMarkerErrors('result model display', classic, [
      'model: submittedModelLabel,',
      /const label = \[kindLabel, result\.modelLabel, specification, createdLabel\]/,
      /className='mp-artwork-caption'[\s\S]{0,400}?<span>\{specification\}<\/span>\s*<span>\{createdLabel\}<\/span>/,
      /resultModelLabel\(\s*inspectorResult,\s*activeImageModel,\s*activeVideoModel,?\s*\)/,
    ]),
  )

  errors.push(
    ...missingMarkerErrors('result card prompt rendering', classic, [
      'const displayPrompt = firstPromptText(',
      'result.displayPrompt',
      'result.revisedPrompt',
      'result.prompt',
      'const [promptExpanded, setPromptExpanded] = useState(false)',
      /className=\{\s*promptExpanded \? 'mp-result-prompt is-expanded' : 'mp-result-prompt'\s*\}/,
      '提示词摘要',
      /\{\s*promptExpanded\s*\?\s*t\(['"]收起['"]\)\s*:\s*t\(['"]展开['"]\)\s*\}/,
      /firstPromptText\(\s*inspectorResult\.displayPrompt,\s*inspectorResult\.revisedPrompt,\s*inspectorResult\.prompt,?\s*\)/,
      '<p>{inspectorResultPrompt}</p>',
    ]),
  )

  if (classic.includes("<p className='mp-revised-prompt'>{result.revisedPrompt}</p>")) {
    errors.push('result card prompt rendering: still renders revisedPrompt directly')
  }

  if (errors.length) return fail(errors)
  console.log('media playground result prompt check passed')
}

function fail(errors) {
  console.error('media playground result prompt check failed:')
  for (const error of errors) console.error(`- ${error}`)
  process.exitCode = 1
}

main()
