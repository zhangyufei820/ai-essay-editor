import { ensureCreditAccount } from "@/lib/credit-account"
import { NextRequest, NextResponse } from "next/server"
import { createHmac, timingSafeEqual } from "crypto"
import { createClient } from "@supabase/supabase-js"
import sharp from "sharp"
import {
  DifyChatRequest,
  DifyWorkflowRequest,
} from "@/lib/dify-types"
import {
  calculateActualCost,
  calculateImage2Credits,
  getMaxOutputTokensForModel,
  getMinimumRequiredCredits,
  ModelType,
  getModelDisplayName,
  PRICING_VERSION,
  shouldAuditHighConsumptionTextCall,
} from "@/lib/pricing"
import { canUseImage2, isSubscribedUser, resolveMembershipStatus } from "@/lib/permissions"
import { recordBillingIssue } from "@/lib/credits"
import { refundImageTaskCredits } from "@/lib/image-task-refunds"
import {
  chargeCreditsSafely as spendCredits,
  createBillingLog as createBillingAuditMetadata,
  parseDifyUsage,
  type ParsedDifyUsage,
} from "@/lib/billing"
import { assertSecureTlsConfiguration } from "@/lib/runtime-security"
import { requireUser } from "@/lib/auth/verified-user"
import { getUserEntitlementSummary, ownsHistoryRecord, resolveRelatedUserIds } from "@/lib/user-entitlements"
import { isConfiguredAdminUser } from "@/lib/admin-auth"
import { withTimeout } from "@/lib/server-timeout"
import { internalDifyFetch } from "@/lib/internal-dify-fetch"
import { getDifyCredentialForModel } from "@/lib/dify-credentials"
import { hasUsefulOpenClawResult, sanitizeDifyAnswerForModel } from "@/lib/dify-answer-cleanup"
import { getSafeUpstreamErrorMessage, sanitizePublicAiError, sanitizePublicAiErrorCode, sanitizePublicAiStatus, stripUpstreamBranding } from "@/lib/chat-error-sanitizer"
import { getPublicAiLabel, sanitizePublicAiLabel } from "@/lib/public-ai-labels"
import { isWorkflowSkillAgent } from "@/lib/workflow-skill-agents"
import { getWritingAnswerFailure, isInvalidWorkflowSkillResult } from "@/lib/workflow-skill-result"
import {
  buildDifyLocalFileObjects,
  buildWorkflowSkillQuery,
  hasCompleteDifyFileMetadata,
  hasCompleteWorkflowDocumentText,
} from "@/lib/dify-file-routing"
import { getDifyTerminalFailure } from "@/lib/dify-stream-failure"
import {
  DifyStreamTimeoutError,
  withDifyStreamWatchdog,
  type DifyStreamTimeoutReason,
} from "@/lib/dify-stream-watchdog"
import { extractDifyTextOutput } from "@/lib/dify-output-text"
import {
  canRecoverPartialEssayCorrection,
  isValidEssayCorrectionResult,
} from "@/lib/essay-correction-result"
import {
  getVerifiedEssayOcrTextFromAttachments,
  MAX_ESSAY_OCR_TEXT_LENGTH,
} from "@/lib/essay-image-fallback"
import { parseEssayLengthGoal } from "@/lib/essay-draft-length"
import { finalizeEssayDraft } from "@/lib/essay-draft-revision"
import { createEssayGradeFallbackRunner } from "@/lib/essay-grade-fallback-runner"
import { shouldAttemptEssayFallbackForHttpStatus } from "@/lib/essay-fallback-policy"
import { rewriteOpenClawMediaReferences } from "@/lib/openclaw-media"
import { rewriteOpenClawMediaReferencesWithSignedUrls } from "@/lib/openclaw-media-server"
import { evaluateOpenClawRuntimeRequest } from "@/lib/openclaw-runtime-guard"
import { buildDifyServiceUser } from "@/lib/openclaw-dify-user"
import { getCodexSkillById } from "@/lib/codex-skills"
import { getOpenClawSkillById } from "@/lib/openclaw-skills"
import { detectAllInOneMediaRequest } from "@/lib/all-in-one-media-intent"
import { verifyWorksheetPosterToken } from "@/lib/worksheet-poster-token"
import {
  createRequestId,
  createTraceId,
  createTaskRun,
  extractArtifactsFromText,
  extractArtifactsFromUnknown,
  sanitizeForTrace,
  updateTaskRun,
} from "@/lib/ai-task-trace"
import { buildVocabCardWorkflowInputs, cleanVocabAnswer, extractVocabCardAudioUrl, extractVocabCardTtsStatus } from "@/lib/vocab-card-workflow"

export const runtime = "nodejs"
// 🔥 增加超时时间，支持 OpenClaw 大型 PPT 与图片生成网关的长任务重试
export const maxDuration = 900
export const dynamic = "force-dynamic"

type GptImageV11Inputs = {
  aspect_ratio: string
  size: string
  model: string
  quality: string
  output_format: string
  output_compression: number
  background: string
  moderation: string
  n: number
  mode: string
  source_image_width?: number
  source_image_height?: number
  reference_image_url: string
  reference_image_urls: string[]
  mask_image_url: string
}

type GeminiImageGatewayInputs = {
  aspect_ratio: string
  image_size: string
  model: string
  n: number
  mode: string
  source_image_width?: number
  source_image_height?: number
  reference_image_url: string
  reference_image_urls: string[]
}

type RecoverableGeminiImageTask = {
  query: string
  inputs: GeminiImageGatewayInputs
  realCreditUserId?: string | null
  amount: number
  modelId: ModelType
  conversationId?: string | null
  messageId?: string | null
}

const GPT_IMAGE_V11_DEFAULT_INPUTS: GptImageV11Inputs = {
  aspect_ratio: "1:1",
  size: "2K",
  model: "gpt-image-2",
  quality: "low",
  output_format: "png",
  output_compression: 100,
  background: "auto",
  moderation: "auto",
  n: 1,
  mode: "image_generate",
  reference_image_url: "",
  reference_image_urls: [],
  mask_image_url: "",
}

const GPT_IMAGE_V11_ALLOWED = {
  aspect_ratio: ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "9:21", "2:1", "1:2", "3:1", "1:3"],
  size: ["1K", "2K", "4K"],
  model: ["gpt-image-2"],
  quality: ["auto", "low", "medium", "high"],
  output_format: ["png", "jpeg", "webp"],
  background: ["auto", "opaque", "transparent"],
  moderation: ["auto", "low"],
  mode: ["image_generate", "image_edit"],
} as const

const GPT_IMAGE_GATEWAY_FIXED_SIZES = new Set(["1024x1024", "2048x2048", "3840x2160", "2160x3840"])
const GPT_IMAGE_GATEWAY_MAX_SIDE = 3840
const GPT_IMAGE_GATEWAY_MAX_PIXELS = 3840 * 2160

const GEMINI_IMAGE_GATEWAY_DEFAULT_INPUTS: GeminiImageGatewayInputs = {
  aspect_ratio: "auto",
  image_size: "1K",
  model: "gemini-3-pro-image-preview",
  n: 1,
  mode: "image_generate",
  reference_image_url: "",
  reference_image_urls: [],
}

const GEMINI_IMAGE_GATEWAY_ALLOWED = {
  aspect_ratio: ["auto", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "4:1", "1:4", "8:1", "1:8"],
  image_size: ["auto", "512", "1K", "2K", "4K"],
  model: ["gemini-3-pro-image-preview"],
  mode: ["image_generate", "image_edit"],
} as const
const GEMINI_IMAGE_BLANK_SAMPLE_SIZE = 64
const GEMINI_IMAGE_BLANK_BRIGHTNESS_THRESHOLD = 248
const GEMINI_IMAGE_BLANK_MAX_DARK_PIXEL_RATIO = 0.01
const GEMINI_IMAGE_LOW_DETAIL_MAX_LUMINANCE_STDDEV = 2
const GEMINI_IMAGE_LOW_DETAIL_MAX_EDGE_DELTA = 0.5
const GEMINI_IMAGE_LOW_DETAIL_MAX_STRONG_EDGE_RATIO = 0.001
const GEMINI_IMAGE_LOW_DETAIL_MIN_AVG_BRIGHTNESS = 180
const GEMINI_IMAGE_BLANK_RETRY_LIMIT = 1
const SERVER_STARTED_AT_MS = Date.now()

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(max, Math.max(min, Math.round(numeric)))
}

function pickEnum(value: unknown, allowed: readonly string[], fallback: string): string {
  return typeof value === "string" && allowed.includes(value) ? value : fallback
}

function pickImageSize(value: unknown): string {
  if (typeof value !== "string") return GPT_IMAGE_V11_DEFAULT_INPUTS.size
  const trimmed = value.trim()
  if (trimmed === "1K" || trimmed === "2K" || trimmed === "4K") return trimmed
  if (/^\d{3,4}x\d{3,4}$/.test(trimmed)) return trimmed
  return GPT_IMAGE_V11_DEFAULT_INPUTS.size
}

function pickPositiveDimension(value: unknown): number | undefined {
  const numeric = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined
  return Math.round(numeric)
}

function pickUrlString(value: unknown): string {
  if (typeof value !== "string") return ""
  return value.startsWith("http://") || value.startsWith("https://") ? value : ""
}

function pickUrlStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === "string")
    .filter((item) => item.startsWith("http://") || item.startsWith("https://"))
}

function getNearestGeminiAspectRatioForSource(width?: number, height?: number): string | null {
  if (!width || !height) return null
  const sourceRatio = width / height
  const candidates = GEMINI_IMAGE_GATEWAY_ALLOWED.aspect_ratio.filter((ratio) => ratio !== "auto")
  let bestRatio = ""
  let bestDistance = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    const [candidateWidth, candidateHeight] = candidate.split(":").map(Number)
    if (!candidateWidth || !candidateHeight) continue
    const distance = Math.abs(Math.log(sourceRatio / (candidateWidth / candidateHeight)))
    if (distance < bestDistance) {
      bestDistance = distance
      bestRatio = candidate
    }
  }

  return bestRatio || null
}

function resolveGeminiGatewayAspectRatio(inputs: GeminiImageGatewayInputs) {
  if (
    inputs.aspect_ratio === "auto" &&
    inputs.mode === "image_edit" &&
    inputs.reference_image_urls.length > 0 &&
    inputs.source_image_width &&
    inputs.source_image_height
  ) {
    return getNearestGeminiAspectRatioForSource(inputs.source_image_width, inputs.source_image_height) || inputs.aspect_ratio
  }

  return inputs.aspect_ratio
}

function isHtmlErrorContent(value: unknown) {
  if (typeof value !== "string") return false
  const text = value.trim().toLowerCase()
  return (
    text.startsWith("<!doctype html") ||
    text.startsWith("<html") ||
    text.includes("<title>shenxiang.school | 502: bad gateway</title>") ||
    text.includes("524: a timeout occurred") ||
    (text.includes("cloudflare") && (text.includes("bad gateway") || text.includes("a timeout occurred")))
  )
}

function sanitizeUpstreamErrorText(value: unknown, fallback = "图片服务暂时不可用，请稍后重试。") {
  if (typeof value !== "string") return fallback
  if (!value.trim() || isHtmlErrorContent(value)) return fallback
  return sanitizePublicAiError(getSafeUpstreamErrorMessage(value, fallback) || stripUpstreamBranding(value), fallback)
}

function extractGatewayErrorCode(value: unknown, fallback = "IMAGE_GATEWAY_HTTP_ERROR") {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {}
  const nestedError = record.error && typeof record.error === "object" ? record.error as Record<string, unknown> : {}
  const rawCode =
    (typeof nestedError.code === "string" && nestedError.code.trim()) ||
    (typeof nestedError.type === "string" && nestedError.type.trim()) ||
    (typeof record.code === "string" && record.code.trim()) ||
    (typeof record.type === "string" && record.type.trim()) ||
    fallback
  return sanitizePublicAiErrorCode(rawCode)
}

function extractGatewayErrorMessage(value: unknown, fallback = "图片服务暂时不可用，请稍后重试。") {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {}
  const nestedError = record.error && typeof record.error === "object" ? record.error as Record<string, unknown> : {}
  const rawMessage =
    (typeof nestedError.message === "string" && nestedError.message.trim()) ||
    (typeof record.message === "string" && record.message.trim()) ||
    (typeof nestedError.error === "string" && nestedError.error.trim()) ||
    (typeof record.detail === "string" && record.detail.trim()) ||
    ""
  return sanitizeUpstreamErrorText(rawMessage, fallback)
}

function buildGptImageV11Inputs(inputs: unknown): GptImageV11Inputs {
  const record = inputs && typeof inputs === "object" ? inputs as Record<string, unknown> : {}
  const referenceImageUrls = pickUrlStrings(record.reference_image_urls)
  const referenceImageUrl = pickUrlString(record.reference_image_url)
  const safeReferenceImageUrls = referenceImageUrls.length > 0
    ? referenceImageUrls
    : referenceImageUrl
      ? [referenceImageUrl]
      : []

  return {
    aspect_ratio: pickEnum(record.aspect_ratio, GPT_IMAGE_V11_ALLOWED.aspect_ratio, GPT_IMAGE_V11_DEFAULT_INPUTS.aspect_ratio),
    size: pickImageSize(record.size),
    model: pickEnum(record.model, GPT_IMAGE_V11_ALLOWED.model, GPT_IMAGE_V11_DEFAULT_INPUTS.model),
    quality: pickEnum(record.quality, GPT_IMAGE_V11_ALLOWED.quality, GPT_IMAGE_V11_DEFAULT_INPUTS.quality),
    output_format: pickEnum(record.output_format, GPT_IMAGE_V11_ALLOWED.output_format, GPT_IMAGE_V11_DEFAULT_INPUTS.output_format),
    output_compression: clampNumber(record.output_compression, 0, 100, GPT_IMAGE_V11_DEFAULT_INPUTS.output_compression),
    background: pickEnum(record.background, GPT_IMAGE_V11_ALLOWED.background, GPT_IMAGE_V11_DEFAULT_INPUTS.background),
    moderation: pickEnum(record.moderation, GPT_IMAGE_V11_ALLOWED.moderation, GPT_IMAGE_V11_DEFAULT_INPUTS.moderation),
    n: clampNumber(record.n, 1, 4, GPT_IMAGE_V11_DEFAULT_INPUTS.n),
    mode: pickEnum(record.mode, GPT_IMAGE_V11_ALLOWED.mode, GPT_IMAGE_V11_DEFAULT_INPUTS.mode),
    source_image_width: pickPositiveDimension(record.source_image_width),
    source_image_height: pickPositiveDimension(record.source_image_height),
    reference_image_url: safeReferenceImageUrls[0] || "",
    reference_image_urls: safeReferenceImageUrls.slice(0, 10),
    mask_image_url: pickUrlString(record.mask_image_url),
  }
}

function buildGeminiImageGatewayInputs(inputs: unknown): GeminiImageGatewayInputs {
  const record = inputs && typeof inputs === "object" ? inputs as Record<string, unknown> : {}
  const referenceImageUrls = pickUrlStrings(record.reference_image_urls)
  const referenceImageUrl = pickUrlString(record.reference_image_url)
  const safeReferenceImageUrls = referenceImageUrls.length > 0
    ? referenceImageUrls
    : referenceImageUrl
      ? [referenceImageUrl]
      : []
  const rawImageSize = typeof record.image_size === "string" && record.image_size.trim()
    ? record.image_size
    : typeof record.size === "string"
      ? record.size
      : GEMINI_IMAGE_GATEWAY_DEFAULT_INPUTS.image_size

  return {
    aspect_ratio: pickEnum(record.aspect_ratio, GEMINI_IMAGE_GATEWAY_ALLOWED.aspect_ratio, GEMINI_IMAGE_GATEWAY_DEFAULT_INPUTS.aspect_ratio),
    image_size: pickEnum(rawImageSize, GEMINI_IMAGE_GATEWAY_ALLOWED.image_size, GEMINI_IMAGE_GATEWAY_DEFAULT_INPUTS.image_size),
    model: pickEnum(record.model, GEMINI_IMAGE_GATEWAY_ALLOWED.model, GEMINI_IMAGE_GATEWAY_DEFAULT_INPUTS.model),
    n: clampNumber(record.n, 1, 4, GEMINI_IMAGE_GATEWAY_DEFAULT_INPUTS.n),
    mode: pickEnum(record.mode, GEMINI_IMAGE_GATEWAY_ALLOWED.mode, GEMINI_IMAGE_GATEWAY_DEFAULT_INPUTS.mode),
    source_image_width: pickPositiveDimension(record.source_image_width),
    source_image_height: pickPositiveDimension(record.source_image_height),
    reference_image_url: safeReferenceImageUrls[0] || "",
    reference_image_urls: safeReferenceImageUrls.slice(0, 10),
  }
}

function buildGptImageV11DifyInputs(inputs: unknown) {
  const imageInputs = buildGptImageV11Inputs(inputs)
  const referenceImageUrlsText = imageInputs.reference_image_urls.join("\n")

  return {
    ...imageInputs,
    reference_image_urls: referenceImageUrlsText,
    image_urls: referenceImageUrlsText,
    input_image_url: imageInputs.reference_image_url,
    source_image_url: imageInputs.reference_image_url,
    source_images: referenceImageUrlsText,
  }
}

function normalizeImageGatewaySize(inputs: GptImageV11Inputs): string {
  const size = inputs.size.trim()
  if (GPT_IMAGE_GATEWAY_FIXED_SIZES.has(size)) return size
  if (/^\d{3,4}x\d{3,4}$/.test(size)) return size

  if (
    inputs.mode === "image_edit" &&
    size === "4K" &&
    inputs.source_image_width &&
    inputs.source_image_height
  ) {
    return getImageSizeForSourceAspectRatio(inputs.source_image_width, inputs.source_image_height)
  }

  const aspectRatio = inputs.aspect_ratio.trim()
  const isPortrait =
    aspectRatio === "9:16" ||
    aspectRatio === "3:4" ||
    aspectRatio === "2:3" ||
    aspectRatio === "9:21" ||
    aspectRatio === "1:2" ||
    aspectRatio === "1:3"

  if (size === "1K") return "1024x1024"
  if (size === "2K") return "2048x2048"
  if (size === "4K") return isPortrait ? "2160x3840" : "3840x2160"
  return "2048x2048"
}

const VIVAAPI_IMAGE_SIZE_TABLE = {
  "1K": {
    "1:1": "1280x1280",
    "2:3": "848x1280",
    "3:2": "1280x848",
    "3:4": "960x1280",
    "4:3": "1280x960",
    "4:5": "1024x1280",
    "5:4": "1280x1024",
    "9:16": "720x1280",
    "16:9": "1280x720",
    "21:9": "1280x544",
  },
  "2K": {
    "1:1": "2048x2048",
    "2:3": "1360x2048",
    "3:2": "2048x1360",
    "3:4": "1536x2048",
    "4:3": "2048x1536",
    "4:5": "1632x2048",
    "5:4": "2048x1632",
    "9:16": "1152x2048",
    "16:9": "2048x1152",
    "21:9": "2048x864",
  },
  "4K": {
    "1:1": "2880x2880",
    "2:3": "2336x3520",
    "3:2": "3520x2336",
    "3:4": "2480x3312",
    "4:3": "3312x2480",
    "4:5": "2560x3216",
    "5:4": "3216x2560",
    "9:16": "2160x3840",
    "16:9": "3840x2160",
    "21:9": "3840x1632",
  },
} as const

type VivaApiImageTier = keyof typeof VIVAAPI_IMAGE_SIZE_TABLE
type VivaApiImageAspectRatio = keyof typeof VIVAAPI_IMAGE_SIZE_TABLE["4K"]

function getNearestVivaApiAspectRatio(width?: number, height?: number): VivaApiImageAspectRatio {
  if (!width || !height || width <= 0 || height <= 0) return "1:1"
  const sourceRatio = width / height
  const candidates = Object.keys(VIVAAPI_IMAGE_SIZE_TABLE["4K"]) as VivaApiImageAspectRatio[]
  let bestRatio: VivaApiImageAspectRatio = "1:1"
  let bestDistance = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    const [candidateWidth, candidateHeight] = candidate.split(":").map(Number)
    if (!candidateWidth || !candidateHeight) continue
    const distance = Math.abs(Math.log(sourceRatio / (candidateWidth / candidateHeight)))
    if (distance < bestDistance) {
      bestDistance = distance
      bestRatio = candidate
    }
  }

  return bestRatio
}

function normalizeVivaApiImageSize(inputs: GptImageV11Inputs): string {
  const size = inputs.size.trim()
  for (const tier of Object.keys(VIVAAPI_IMAGE_SIZE_TABLE) as VivaApiImageTier[]) {
    const exactMatch = Object.values(VIVAAPI_IMAGE_SIZE_TABLE[tier]).includes(size as never)
    if (exactMatch) return size
  }

  const tier: VivaApiImageTier = size === "1K" || size === "2K" || size === "4K" ? size : "2K"
  const requestedAspectRatio = inputs.aspect_ratio.trim()
  const aspectRatio = requestedAspectRatio === "auto"
    ? getNearestVivaApiAspectRatio(inputs.source_image_width, inputs.source_image_height)
    : requestedAspectRatio in VIVAAPI_IMAGE_SIZE_TABLE[tier]
      ? requestedAspectRatio as VivaApiImageAspectRatio
      : getNearestVivaApiAspectRatio(inputs.source_image_width, inputs.source_image_height)

  return VIVAAPI_IMAGE_SIZE_TABLE[tier][aspectRatio]
}

function getImageSizeForSourceAspectRatio(sourceWidth: number, sourceHeight: number) {
  if (sourceWidth <= 0 || sourceHeight <= 0) return "2160x3840"
  const aspectRatio = sourceWidth / sourceHeight
  const maxHeightByPixels = Math.sqrt(GPT_IMAGE_GATEWAY_MAX_PIXELS / aspectRatio)
  const height = sourceHeight >= sourceWidth
    ? Math.min(GPT_IMAGE_GATEWAY_MAX_SIDE, maxHeightByPixels)
    : Math.min(GPT_IMAGE_GATEWAY_MAX_SIDE / aspectRatio, Math.sqrt(GPT_IMAGE_GATEWAY_MAX_PIXELS / aspectRatio))
  const rawWidth = height * aspectRatio
  const width = clampImageGatewayDimension(rawWidth)
  const normalizedHeight = clampImageGatewayDimension(height)
  return `${width}x${normalizedHeight}`
}

function clampImageGatewayDimension(value: number) {
  const rounded = Math.round(value / 16) * 16
  return Math.min(GPT_IMAGE_GATEWAY_MAX_SIDE, Math.max(1024, rounded))
}

function calculateGptImageGatewayCredits(inputs: GptImageV11Inputs): number {
  return calculateImage2Credits({
    size: inputs.size,
    quality: inputs.quality,
    count: inputs.n,
  })
}

function getGptImageGatewayCreditsPerImage(inputs: GptImageV11Inputs): number {
  return Math.ceil(calculateGptImageGatewayCredits({ ...inputs, n: 1 }))
}

const WORKFLOW_MODELS = new Set(["vocab-card"])
const MEMBERSHIP_PRODUCT_IDS = ["basic", "pro", "premium", "enterprise", "campus"]
const ALL_IN_ONE_AGENT_MODEL = "all-in-one-agent"
const SUPER_ALL_IN_ONE_AGENT_MODEL = "super-all-in-one-agent"
const BEIKE_PRO_MODEL = "beike-pro"
const FORCE_BLOCKING_DIFY_CHAT_MODELS = new Set<string>()

function buildAllInOneAgentWorkflowInputs(query: string, inputs: unknown, fileUrls: string[]) {
  const record = inputs && typeof inputs === "object" ? inputs as Record<string, unknown> : {}
  const rawQuality = typeof record.quality === "string" ? record.quality : "low"
  const quality = ["low", "medium", "high"].includes(rawQuality) ? rawQuality : "low"
  const rawDuration = typeof record.duration_seconds === "number"
    ? record.duration_seconds
    : Number(record.duration_seconds)
  const imageUrlsText = fileUrls.join("\n")
  const prompt = query || "请根据用户需求生成内容"
  const mediaRequest = detectAllInOneMediaRequest(prompt, record)

  return {
    ...record,
    raw_prompt: fileUrls.length > 0
      ? `${prompt}\n\n已上传原始图片，请必须基于这些图片进行改图或优化，不要说没有收到附件，也不要生成与原图无关的通用图片。原图地址：\n${imageUrlsText}`
      : prompt,
    prompt,
    query: prompt,
    style: typeof record.style === "string" && record.style.trim() ? record.style : "auto",
    duration_seconds: Number.isFinite(rawDuration) && rawDuration > 0 ? String(Math.min(120, Math.max(1, rawDuration))) : "auto",
    quality,
    requested_media_type: mediaRequest,
    requested_tool_family: mediaRequest === "image" ? "image_gateway" : mediaRequest === "video" ? "video_gateway" : "auto",
    has_uploaded_images: fileUrls.length > 0 ? "true" : "false",
    uploaded_image_count: String(fileUrls.length),
    file_urls: imageUrlsText,
    file_url: fileUrls[0] || "",
    image_urls: imageUrlsText,
    images: fileUrls.map((url) => ({ type: "image", url })),
    reference_image_urls: imageUrlsText,
    reference_image_url: fileUrls[0] || "",
    input_image_url: fileUrls[0] || "",
    source_image_url: fileUrls[0] || "",
    source_images: imageUrlsText,
  }
}

const CODEX_SKILL_INPUT_KEYS = [
  "codex_skill_id",
  "selected_skill",
  "skill_id",
  "skill",
  "skill_name",
] as const

function readCodexSkillId(inputs: unknown) {
  const record = readRecord(inputs)
  if (!record) return null

  for (const key of CODEX_SKILL_INPUT_KEYS) {
    const value = record[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }

  return null
}

function buildCodexSkillInputs(inputs: unknown) {
  const baseInputs = readRecord(inputs) ? { ...(inputs as Record<string, unknown>) } : {}
  const skillId = readCodexSkillId(baseInputs)
  if (!skillId) return { inputs: baseInputs, skillId: null }

  const skill = getCodexSkillById(skillId)
  const skillDisplayName = skill?.name || skillId

  return {
    inputs: {
      ...baseInputs,
      codex_skill_id: skillId,
      selected_skill: skillId,
      skill_id: skillId,
      skill: skillId,
      skill_name: skillId,
      skill_selected: skillId,
      codex_skill_name: skillDisplayName,
      codex_skill_description: skill?.description || "",
      codex_skill_category: skill?.category || "",
      codex_skill_tags: skill?.tags || [],
      force_skill_selected: "true",
    },
    skillId,
  }
}

function buildCodexSkillQuery(query: string, chatInputs: Record<string, unknown>) {
  const skillId = readCodexSkillId(chatInputs)
  if (!skillId) return query

  const skill = getCodexSkillById(skillId)
  const skillDisplayName = skill?.name || skillId
  const skillDescription = skill?.description || "用户已在前端明确选择该能力。"
  const skillTags = Array.isArray(skill?.tags) ? skill.tags.join("、") : ""
  const mediaRequest = detectAllInOneMediaRequest(query, chatInputs)
  const mediaRoutingNote = [
    "[媒体工具路由硬规则]",
    "- 用户说“生成图片 / 生成图像 / 画图 / 海报 / 封面 / 配图 / illustration / poster”时，必须调用图片网关工具 generateImage 或 submitImageTask，禁止调用 createVideo。",
    "- 只有用户明确说“生成视频 / 图生视频 / 文生视频 / MP4 / 短片 / 首帧尾帧视频”时，才允许调用视频网关 createVideo。",
    "- 如果当前技能是 image_prompt，且用户说“生成图片”，请使用上一轮或当前上下文里的图片提示词作为 prompt 调用 generateImage。",
    `- 当前检测到的媒体意图: ${mediaRequest}`,
  ].join("\n")

  return [
    "[超级全能智能体已加载能力]",
    `skill_selected: ${skillId}`,
    `skill_id: ${skillId}`,
    `skill_name: ${skillId}`,
    `skill_display_name: ${skillDisplayName}`,
    `skill_description: ${skillDescription}`,
    skillTags ? `skill_tags: ${skillTags}` : "",
    mediaRoutingNote,
    "system_note: 用户已在前端明确选择以上技能。请必须按该技能处理下面的用户请求，不要重新判定为 general 或其他技能，也不要把本段路由提示原样展示给用户。",
    "",
    "用户请求：",
    query,
  ].filter(Boolean).join("\n")
}

type MembershipIdentity = {
  email?: string | null
  phone?: string | null
}

function hasGptImageModelInput(inputs: unknown): boolean {
  if (!inputs || typeof inputs !== "object") return false
  const rawModel = (inputs as Record<string, unknown>).model
  return typeof rawModel === "string" && GPT_IMAGE_V11_ALLOWED.model.some((model) => model === rawModel)
}

function isGptImageGatewayModel(model: unknown): model is "gpt-image-2" {
  return model === "gpt-image-2"
}

function isGeminiImageGatewayModel(model: unknown): model is "gemini-image" | "banana-2-pro" {
  return model === "gemini-image" || model === "banana-2-pro"
}

async function resolveActiveMembershipStatus(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  userId: string,
  identity: MembershipIdentity = {},
): Promise<string | null> {
  const { userIds: candidateUserIds } = await resolveRelatedUserIds(userId, identity, supabase)

  const { data, error } = await supabase
    .from("orders")
    .select("product_id")
    .in("user_id", candidateUserIds)
    .eq("status", "paid")
    .in("product_id", MEMBERSHIP_PRODUCT_IDS)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    console.warn("[会员权限] 查询会员订单失败:", error.message)
    return null
  }

  const productId = typeof data?.product_id === "string" ? data.product_id : null
  if (isSubscribedUser(productId)) {
    return productId
  }

  const { data: creditData, error: creditError } = await supabase
    .from("user_credits")
    .select("is_pro")
    .in("user_id", candidateUserIds)

  if (creditError) {
    console.warn("[会员权限] 查询会员标记失败:", creditError.message)
    return null
  }

  const subscribedCredit = Array.isArray(creditData)
    ? creditData.find((row) => resolveMembershipStatus({ is_pro: row?.is_pro }))
    : null
  return resolveMembershipStatus({ is_pro: subscribedCredit?.is_pro })
}

function sanitizeVocabCardOutputs(outputs: unknown): Record<string, unknown> {
  const record = outputs && typeof outputs === "object" ? outputs as Record<string, unknown> : {}
  const audioUrl = extractVocabCardAudioUrl(record)
  return {
    answer: cleanVocabAnswer(record.answer),
    frontend_card_json: record.frontend_card_json || "",
    current_word: record.current_word || "",
    word: record.word || "",
    render_mode: record.render_mode || "",
    audio_url: audioUrl,
    tts_status: extractVocabCardTtsStatus(record, audioUrl),
    tts_response: record.tts_response || "",
  }
}

// 默认的基础配置
const DIFY_BASE_URL = process.env.DIFY_INTERNAL_URL
  || process.env.DIFY_BASE_URL
  || "https://api.dify.ai/v1"
function readPositiveTimeoutMs(value: string | undefined, fallback: number) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}
const DEFAULT_DIFY_FIRST_BYTE_TIMEOUT_MS = 120_000
const DEFAULT_DIFY_BLOCKING_RESPONSE_TIMEOUT_MS = readPositiveTimeoutMs(process.env.DIFY_BLOCKING_RESPONSE_TIMEOUT_MS, 600_000)
const OPENCLAW_FIRST_BYTE_TIMEOUT_MS = 900_000
const DEFAULT_DIFY_STREAM_IDLE_TIMEOUT_MS = readPositiveTimeoutMs(process.env.DIFY_STREAM_IDLE_TIMEOUT_MS, 180_000)
const DEEP_CHAT_NO_PROGRESS_TIMEOUT_MS = 120_000
const DEEP_CHAT_IDLE_RETRY_TIMEOUT_MS = 45_000
const LONG_DIFY_STREAM_IDLE_TIMEOUT_MS = readPositiveTimeoutMs(process.env.DIFY_LONG_STREAM_IDLE_TIMEOUT_MS, 600_000)
const DEFAULT_DIFY_STREAM_MAX_DURATION_MS = readPositiveTimeoutMs(process.env.DIFY_STREAM_MAX_DURATION_MS, 600_000)
const LONG_DIFY_STREAM_MAX_DURATION_MS = readPositiveTimeoutMs(process.env.DIFY_LONG_STREAM_MAX_DURATION_MS, 840_000)
const TASK_TRACE_FINALIZE_TIMEOUT_MS = 4_000
const GPT_IMAGE_BLOCKING_TIMEOUT_MS = 300_000
const GPT_IMAGE_GATEWAY_TIMEOUT_MS = 540_000
const GPT_IMAGE_ASYNC_TASK_MAX_AGE_MS = 30 * 60 * 1000
const GPT_IMAGE_POLL_TOKEN_TTL_MS = GPT_IMAGE_ASYNC_TASK_MAX_AGE_MS + 5 * 60 * 1000
const IMAGE_GATEWAY_URL = (process.env.DIFY_IMAGE_GATEWAY_URL || "http://dify-image-gateway:8001").replace(/\/+$/, "")
const NEW_API_IMAGE_BASE_URL = (process.env.SHENXIANG_NEW_API_IMAGE_BASE_URL || "https://api.aiphui.top").replace(/\/+$/, "")
function normalizeNewApiImageModel(model: string | undefined) {
  const trimmed = model?.trim()
  if (!trimmed || trimmed === "gpt-image-2" || trimmed === "gpt-image-2-vip") return "gpt-image-2-4K"
  return trimmed
}
const NEW_API_IMAGE_MODEL = normalizeNewApiImageModel(process.env.SHENXIANG_NEW_API_IMAGE_MODEL)
const VIVAAPI_LLM_IMAGE_BASE_URL = (process.env.VIVAAPI_LLM_BASE_URL || "https://www.vivaapi.cn/v1").replace(/\/v1\/?$/, "").replace(/\/+$/, "")
const GEMINI_IMAGE_GATEWAY_URL = (process.env.GEMINI_IMAGE_GATEWAY_URL || "https://api.aiphui.top").replace(/\/+$/, "")
const VIVAAPI_EDIT_MAX_SOURCE_DIMENSION = 2048
const VIVAAPI_EDIT_RETRY_SOURCE_DIMENSION = 1536
const VIVAAPI_EDIT_MAX_SOURCE_BYTES = 4 * 1024 * 1024
const VIVAAPI_EDIT_JPEG_QUALITY = 90
const VIVAAPI_RETRYABLE_HTTP_STATUSES = new Set([408, 500, 502, 503, 504, 524])
const VIVAAPI_FAILOVER_ERROR_PATTERNS = [
  /No available channel/i,
  /无可用渠道/i,
  /no access to model/i,
  /Invalid token/i,
  /high load/i,
] as const
// 🔥 作文批改（standard）使用专用的 ESSAY_CORRECTION_API_KEY
const MISSING_DIFY_CREDENTIAL_STATUS = 503

function isDifyCredentialInvalidResponse(status: number, body: string) {
  const normalized = body.toLowerCase()
  return (
    status === 401 &&
    (
      normalized.includes("access token is invalid") ||
      normalized.includes('"code":"unauthorized"') ||
      normalized.includes('"code": "unauthorized"')
    )
  )
}

function getDifyCredentialInvalidMessage(model: string | null | undefined, keySource: string) {
  return "当前智能服务配置暂不可用，请联系管理员处理。"
}

function getDifyAppModeMismatchMessage(model: string | null | undefined, keySource: string, expectedMode: string, actualMode: string | null) {
  const label = getPublicAiLabel(model, "当前功能")
  return `${label}服务配置暂不可用，请联系管理员处理。`
}

function nowMs() {
  return Date.now()
}

function logPerf(requestId: string, stage: string, startedAt: number, extra: Record<string, unknown> = {}) {
  console.info("[DifyPerf]", {
    requestId,
    stage,
    elapsedMs: nowMs() - startedAt,
    ...extra,
  })
}

function getImageTaskPollSecret() {
  return process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
    || process.env.DIFY_IMAGE_GATEWAY_TOKEN
    || process.env.SUPABASE_SERVICE_ROLE_KEY
    || ""
}

function encodePollTokenPayload(payload: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
}

function decodePollTokenPayload(encoded: string) {
  try {
    const json = Buffer.from(encoded, "base64url").toString("utf8")
    const payload = JSON.parse(json)
    return payload && typeof payload === "object" ? payload as Record<string, unknown> : null
  } catch {
    return null
  }
}

function createPollTokenUserHash(secret: string, userId: string) {
  return createHmac("sha256", secret).update(userId).digest("hex").slice(0, 32)
}

function safeTimingEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left)
  const rightBuffer = Buffer.from(right)
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer)
}

function signImageTaskPollToken(params: { requestId: string; taskId: string; userId: string }) {
  const secret = getImageTaskPollSecret()
  if (!secret) return ""

  const encoded = encodePollTokenPayload({
    v: 1,
    requestId: params.requestId,
    taskId: params.taskId,
    userHash: createPollTokenUserHash(secret, params.userId),
    expiresAt: Date.now() + GPT_IMAGE_POLL_TOKEN_TTL_MS,
  })
  const signature = createHmac("sha256", secret).update(encoded).digest("base64url")
  return `${encoded}.${signature}`
}

function verifyImageTaskPollToken(token: string | null, params: { requestId: string; taskId: string; userId: string }) {
  const secret = getImageTaskPollSecret()
  if (!secret || !token) return false

  const [encoded, signature, extra] = token.split(".")
  if (!encoded || !signature || extra !== undefined) return false

  const expectedSignature = createHmac("sha256", secret).update(encoded).digest("base64url")
  if (!safeTimingEqual(signature, expectedSignature)) return false

  const payload = decodePollTokenPayload(encoded)
  const expiresAt = typeof payload?.expiresAt === "number" ? payload.expiresAt : 0
  return (
    payload?.v === 1
    && payload.requestId === params.requestId
    && payload.taskId === params.taskId
    && payload.userHash === createPollTokenUserHash(secret, params.userId)
    && expiresAt > Date.now()
  )
}

function fireAndForget(label: string, work: Promise<unknown>) {
  work.catch((error) => {
    console.warn(`[${label}] async task failed:`, error instanceof Error ? error.message : String(error))
  })
}

// Supabase 客户端工厂函数（延迟创建避免构建时错误）
function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}

/**
 * 🔥 验证AI响应是否为有效的作文批改结果
 * 如果AI没有识别到文档内容，返回的是废话/提示语，则不应该扣费
 * 
 * @param responseText AI返回的完整文本
 * @param modelType 使用的模型类型
 * @returns true = 有效响应，应该扣费；false = 无效响应，不扣费
 */
function validateEssayCorrectionResponse(responseText: string, modelType: ModelType): boolean {
  if (modelType !== "standard") return true
  return isValidEssayCorrectionResult(responseText)
}

const WORKFLOW_TERMINAL_STATUSES = new Set([
  "succeeded",
  "failed",
  "stopped",
  "partial-succeeded",
  "paused",
])

function isWorkflowTerminalStatus(status: unknown): status is string {
  return typeof status === "string" && WORKFLOW_TERMINAL_STATUSES.has(status)
}

function extractWorkflowImageUrls(payload: unknown): string[] {
  const urls = new Set<string>()

  const visit = (value: unknown) => {
    if (!value) return

    if (typeof value === "string") {
      if (value.startsWith("http://") || value.startsWith("https://") || value.startsWith("data:image/")) {
        urls.add(value)
      }
      return
    }

    if (Array.isArray(value)) {
      value.forEach(visit)
      return
    }

    if (typeof value !== "object") return

    const record = value as Record<string, unknown>
    visit(record.url)
    visit(record.first_url)
    visit(record.image_data_uri)
    visit(record.image)
    visit(record.images)
    visit(record.file)
    visit(record.files)
    visit(record.data)
    visit(record.outputs)

    if (typeof record.raw_body === "string") {
      try {
        visit(JSON.parse(record.raw_body))
      } catch {
        // Ignore malformed raw_body payloads and keep other fallbacks.
      }
    }
  }

  visit(payload)
  return Array.from(urls)
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function safeJsonParse(value: string): unknown | null {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

function extractJsonObjectsFromText(text: string): unknown[] {
  const objects: unknown[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false

  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (char === "\\") {
        escaped = true
      } else if (char === '"') {
        inString = false
      }
      continue
    }

    if (char === '"') {
      inString = true
      continue
    }

    if (char === "{") {
      if (depth === 0) start = index
      depth++
      continue
    }

    if (char === "}" && depth > 0) {
      depth--
      if (depth === 0 && start >= 0) {
        const parsed = safeJsonParse(text.slice(start, index + 1))
        if (parsed) objects.push(parsed)
        start = -1
      }
    }
  }

  return objects
}

function looksLikeAllInOneControlPayload(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return false
  return /^(?:animation|video|image|ppt|presentation|workflow|tool|artifact|parameters?)\s*\{/i.test(trimmed)
    || /^\{[\s\S]*"(?:output_mode|parameters_to_animate|axes_config|animation_style|duration_seconds|quality|task_id|skill_name|status|success)"[\s\S]*\}$/.test(trimmed)
}

function shouldStreamAllInOneAnswer(event: Record<string, unknown>) {
  const answer = typeof event.answer === "string" ? event.answer : ""
  if (!answer.trim() || looksLikeAllInOneControlPayload(answer)) return false
  const selector = Array.isArray(event.from_variable_selector)
    ? event.from_variable_selector.filter((item): item is string => typeof item === "string").join(".")
    : ""
  return !selector.includes("quick_reply_answer_node") && !selector.includes("frontend_input_node")
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

const OPENCLAW_SKILL_INPUT_KEYS = [
  "openclaw_skill_id",
  "selected_skill",
  "skill_id",
  "skill",
  "skill_name",
] as const

function readOpenClawSkillId(inputs: unknown) {
  const record = readRecord(inputs)
  if (!record) return null

  for (const key of OPENCLAW_SKILL_INPUT_KEYS) {
    const value = record[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }

  return null
}

function buildOpenClawSkillInputs(inputs: unknown) {
  const baseInputs = readRecord(inputs) ? { ...(inputs as Record<string, unknown>) } : {}
  const skillId = readOpenClawSkillId(baseInputs)
  if (!skillId) return { inputs: baseInputs, skillId: null }

  const skill = getOpenClawSkillById(skillId)
  const skillDisplayName = skill?.name || skillId

  return {
    inputs: {
      ...baseInputs,
      openclaw_skill_id: skillId,
      selected_skill: skillId,
      skill_id: skillId,
      skill: skillId,
      skill_name: skillId,
      skill_selected: skillId,
      openclaw_skill_name: skillDisplayName,
      openclaw_skill_description: skill?.description || "",
      openclaw_skill_category: skill?.category || "",
      openclaw_skill_tags: skill?.tags || [],
      force_skill_selected: "true",
    },
    skillId,
  }
}

function buildOpenClawSkillQuery(query: string, chatInputs: Record<string, unknown>) {
  const skillId = readOpenClawSkillId(chatInputs)
  if (!skillId) return query

  const skill = getOpenClawSkillById(skillId)
  const skillDisplayName = skill?.name || skillId
  const skillDescription = skill?.description || "用户已在前端明确选择该能力。"
  const skillTags = Array.isArray(skill?.tags) ? skill.tags.join("、") : ""

  return [
    "[高级创作已加载能力]",
    `skill_selected: ${skillId}`,
    `skill_id: ${skillId}`,
    `skill_name: ${skillId}`,
    `skill_display_name: ${skillDisplayName}`,
    `skill_description: ${skillDescription}`,
    skillTags ? `skill_tags: ${skillTags}` : "",
    "system_note: 用户已在前端明确选择以上技能。请必须按该技能处理下面的用户请求，不要重新判定为 none，也不要把本段路由提示原样展示给用户。",
    "",
    "用户请求：",
    query,
  ].filter(Boolean).join("\n")
}

function extractOpenClawFinalNodeText(event: Record<string, unknown>) {
  if (event.event !== "node_finished") return ""

  const data = readRecord(event.data)
  const outputs = readRecord(data?.outputs)
  if (!data || !outputs) return ""

  const nodeTitle = String(data.title || event.title || "").trim().toLowerCase()
  const nodeType = String(data.node_type || data.type || event.node_type || "").trim().toLowerCase()
  const isFinalTextNode =
    nodeType === "llm" ||
    nodeType === "answer" ||
    nodeType === "direct-answer" ||
    nodeTitle === "llm" ||
    nodeTitle.includes("直接回复") ||
    nodeTitle.includes("direct reply") ||
    nodeTitle.includes("final answer") ||
    nodeTitle.includes("answer")

  if (!isFinalTextNode) return ""

  return extractDifyTextOutput({
    answer: outputs.answer,
    text: outputs.text,
    result: outputs.result,
    markdown: outputs.markdown,
    content: outputs.content,
  })
}

function extractFinalNodeOutputText(event: Record<string, unknown>) {
  if (event.event !== "node_finished") return ""

  const data = readRecord(event.data)
  const outputs = readRecord(data?.outputs)
  if (!data || !outputs) return ""

  const nodeTitle = String(data.title || event.title || "").trim().toLowerCase()
  const nodeType = String(data.node_type || data.type || event.node_type || "").trim().toLowerCase()
  const isDisplayNode =
    nodeType === "llm" ||
    nodeType === "answer" ||
    nodeType === "direct-answer" ||
    nodeTitle === "llm" ||
    nodeTitle.includes("直接回复") ||
    nodeTitle.includes("direct reply") ||
    nodeTitle.includes("final answer") ||
    nodeTitle.includes("answer") ||
    nodeTitle.includes("总编辑") ||
    nodeTitle.includes("报告")

  if (!isDisplayNode) return ""

  return extractDifyTextOutput({
    answer: outputs.answer,
    text: outputs.text,
    result: outputs.result,
    markdown: outputs.markdown,
    content: outputs.content,
  })
}

function extractDisplayTextFromUnknown(value: unknown): string[] {
  if (!value) return []
  if (typeof value === "string") {
    const parsed = safeJsonParse(value)
    if (parsed && parsed !== value) return extractDisplayTextFromUnknown(parsed)
    return [value]
  }
  if (Array.isArray(value)) return value.flatMap(extractDisplayTextFromUnknown)
  if (typeof value !== "object") return []

  const record = value as Record<string, unknown>
  return ["result", "answer", "text", "markdown", "content", "message", "outputs", "data"]
    .flatMap((key) => extractDisplayTextFromUnknown(record[key]))
}

function stripInternalFileReferences(markdown: string) {
  return markdown
    .replace(/`?(?:\/workspace|\/tmp|\/opt|\/app|file:\/\/|generated\/)[^\s`)]+`?/g, "已在对话中整理为可展示内容")
    .replace(/^\s*[-*]?\s*(?:视频文件|文件结果|输出文件|本地文件|文件路径)\s*[:：]\s*已在对话中整理为可展示内容\s*$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function normalizeAllInOneAgentDisplay(rawText: string) {
  const parsedValues = [
    safeJsonParse(rawText),
    ...extractJsonObjectsFromText(rawText),
  ].filter(Boolean)

  const textCandidates = parsedValues.length > 0
    ? parsedValues.flatMap(extractDisplayTextFromUnknown)
    : [rawText]

  const rawDisplayText = textCandidates
    .map((text) => text.trim())
    .filter((text) => !looksLikeAllInOneControlPayload(text))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)[0] || (parsedValues.length > 0 || looksLikeAllInOneControlPayload(rawText) ? "" : rawText)

  const displayText = stripInternalFileReferences(rawDisplayText)
  return displayText || "任务已提交，但暂时没有返回可直接展示的内容。请稍后重试，或换一个更明确的生成要求。"
}

type SseByteController = {
  enqueue(chunk: Uint8Array): void
}

class DifyPreResponseTimeoutError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly stage: string,
  ) {
    super(message)
    this.name = "DifyPreResponseTimeoutError"
  }
}

function enqueueSseEvent(controller: SseByteController, payload: Record<string, unknown>) {
  controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`))
}

function enqueueSseAnswer(controller: SseByteController, answer: string) {
  enqueueSseEvent(controller, { event: "message", answer })
}

function enqueueSseStatus(controller: SseByteController, payload: {
  stage: string
  progress?: number
  heartbeat?: number
}) {
  enqueueSseEvent(controller, {
    event: "status",
    ...payload,
    stage: sanitizePublicAiStatus(payload.stage, "任务仍在处理中"),
    ts: Date.now(),
  })
}

function enqueueSseError(controller: SseByteController, message: unknown, code?: string) {
  const safeMessage = sanitizePublicAiError(message, "服务暂时不可用，请稍后重试。")
  enqueueSseEvent(controller, {
    event: "error",
    message: safeMessage,
    error: safeMessage,
    code: sanitizePublicAiErrorCode(code),
  })
}

function buildPublicVocabWorkflowEvent(outputs: Record<string, unknown>, conversationId?: string) {
  return {
    event: "workflow_finished",
    data: { outputs },
    outputs,
    frontend_card_json: outputs.frontend_card_json,
    current_word: outputs.current_word,
    word: outputs.word,
    answer: outputs.answer,
    conversation_id: conversationId || undefined,
  }
}

function getTraceModelDisplayName(model?: string | null) {
  if (!model) return "当前任务"
  return getPublicAiLabel(model, "当前任务")
}

const DIFY_CONVERSATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function normalizeDifyConversationId(value: unknown, modelPrefix: string): string | null {
  if (typeof value !== "string") return null

  const trimmed = value.trim()
  if (!trimmed) return null

  const separatorIndex = trimmed.indexOf(":")
  if (separatorIndex > 0) {
    const prefix = trimmed.slice(0, separatorIndex)
    const candidate = trimmed.slice(separatorIndex + 1)
    if (prefix !== modelPrefix) return null
    return DIFY_CONVERSATION_ID_PATTERN.test(candidate) ? candidate : null
  }

  return DIFY_CONVERSATION_ID_PATTERN.test(trimmed) ? trimmed : null
}

// Verify with the original app key and Dify end user before continuing a bridged conversation.
async function canResumeLegacyConversation(credential: string, user: string, conversationId: string) {
  const query = new URLSearchParams({ user, conversation_id: conversationId, limit: "1" })
  try {
    const response = await internalDifyFetch(`${DIFY_BASE_URL}/messages?${query}`, {
      headers: { Authorization: `Bearer ${credential}` },
      signal: AbortSignal.timeout(5_000),
      redirect: "error",
    })
    if (!response.ok) return false
    const result = await response.json()
    return Array.isArray(result?.data) && result.data[0]?.conversation_id === conversationId
  } catch {
    return false
  }
}

async function shouldRetryDifyWithNewConversation(response: Response, conversationId: string | null) {
  if (!conversationId) return false
  if (response.status === 404) return true
  if (response.status !== 400) return false

  const text = await response.clone().text().catch(() => "")
  const lower = text.toLowerCase()
  const isConversationError =
    lower.includes("conversation") &&
    (
      lower.includes("not found") ||
      lower.includes("not_found") ||
      lower.includes("not exists") ||
      lower.includes("does not exist") ||
      lower.includes("invalid")
    )

  return isConversationError
}

const DIFY_APP_INFO_CACHE = new Map<string, { mode: string | null; name: string | null; checkedAt: number }>()
const DIFY_APP_INFO_CACHE_TTL_MS = 5 * 60 * 1000

async function getDifyAppInfo(baseUrl: string, credential: string, cacheKey: string) {
  const cached = DIFY_APP_INFO_CACHE.get(cacheKey)
  if (cached && Date.now() - cached.checkedAt < DIFY_APP_INFO_CACHE_TTL_MS) return cached

  const response = await internalDifyFetch(`${baseUrl}/info`, {
    method: "GET",
    headers: { Authorization: `Bearer ${credential}` },
    cache: "no-store",
  })
  if (!response.ok) {
    return { mode: null, name: null, checkedAt: Date.now() }
  }

  const payload = await response.json().catch(() => ({}))
  const info = {
    mode: typeof payload?.mode === "string" ? payload.mode : null,
    name: typeof payload?.name === "string" ? payload.name : null,
    checkedAt: Date.now(),
  }
  DIFY_APP_INFO_CACHE.set(cacheKey, info)
  return info
}

function createTimeoutSignal(timeoutMs: number) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  return {
    signal: controller.signal,
    clear: () => clearTimeout(timeout),
  }
}

function buildImageGatewayPayload(query: string, inputs: unknown) {
  const imageInputs = buildGptImageV11Inputs(inputs)
  const gatewaySize = normalizeImageGatewaySize(imageInputs)

  return {
    prompt: query || "生成图片",
    mode: imageInputs.mode,
    model: imageInputs.model,
    size: gatewaySize,
    quality: imageInputs.quality,
    n: imageInputs.n,
    output_format: imageInputs.output_format,
    output_compression: imageInputs.output_compression,
    background: imageInputs.background,
    moderation: imageInputs.moderation,
    reference_image_urls: imageInputs.reference_image_urls.length > 0
      ? imageInputs.reference_image_urls
      : imageInputs.reference_image_url
        ? [imageInputs.reference_image_url]
        : [],
    mask_image_url: imageInputs.mask_image_url,
  }
}

function buildVivaApiImagePayload(query: string, inputs: unknown, model = NEW_API_IMAGE_MODEL) {
  const imageInputs = buildGptImageV11Inputs(inputs)
  const referenceImages = imageInputs.reference_image_urls.length > 0
    ? imageInputs.reference_image_urls
    : imageInputs.reference_image_url
      ? [imageInputs.reference_image_url]
      : []

  return {
    model,
    prompt: query || "生成图片",
    size: normalizeVivaApiImageSize(imageInputs),
    n: imageInputs.n,
    ...(imageInputs.quality ? { quality: imageInputs.quality } : {}),
    ...(imageInputs.output_format ? { response_format: "url" } : {}),
    ...(referenceImages.length > 0 ? { reference_image_urls: referenceImages } : {}),
    ...(imageInputs.mask_image_url ? { mask_image_url: imageInputs.mask_image_url } : {}),
  }
}

type VivaApiEditSourceMetadata = {
  field: string
  source_url_host: string
  original_bytes: number
  original_content_type: string
  submitted_bytes: number
  submitted_content_type: string
  width?: number
  height?: number
  resized: boolean
  max_dimension: number
}

type VivaApiImageEditFormDataResult = {
  formData: FormData
  sourceMetadata: VivaApiEditSourceMetadata[]
  gatewaySize: string
}

type ImageGatewayCandidate = {
  name: string
  baseUrl: string
  token: string
  model: string
}

type GeminiImageGatewayCandidate = {
  name: string
  baseUrl: string
  token: string
  model: string
}

function getImageGatewayCandidates(): ImageGatewayCandidate[] {
  return [
    {
      name: "new-api-image-primary",
      baseUrl: NEW_API_IMAGE_BASE_URL,
      token: process.env.SHENXIANG_NEW_API_IMAGE_API_KEY || "",
      model: NEW_API_IMAGE_MODEL,
    },
    {
      name: "vivaapi-llm-image-fallback",
      baseUrl: VIVAAPI_LLM_IMAGE_BASE_URL,
      token: process.env.VIVAAPI_LLM_API_KEY || "",
      model: "gpt-image-2",
    },
  ].filter((candidate) => candidate.token)
}

function getGeminiImageGatewayCandidates(imageInputs: GeminiImageGatewayInputs): GeminiImageGatewayCandidate[] {
  const isManagedGateway = process.env.GEMINI_IMAGE_GATEWAY_MANAGED_COMPAT === "true"
  const isOpenAiCompatible = process.env.GEMINI_IMAGE_GATEWAY_OPENAI_COMPAT === "true"
  const candidates = [
    {
      name: "new-api-image-primary",
      baseUrl: GEMINI_IMAGE_GATEWAY_URL,
      token: process.env.GEMINI_IMAGE_GATEWAY_TOKEN || "",
      model: imageInputs.model,
    },
    ...(isOpenAiCompatible && !isManagedGateway
      ? [{
          name: "vivaapi-image-fallback",
          baseUrl: VIVAAPI_LLM_IMAGE_BASE_URL,
          token: process.env.VIVAAPI_LLM_API_KEY || "",
          model: "gemini-3-pro-image-preview",
        }]
      : []),
  ].filter((candidate) => candidate.token)

  return candidates.filter((candidate, index) => (
    candidates.findIndex((item) => item.baseUrl === candidate.baseUrl && item.token === candidate.token) === index
  ))
}

function shouldFailoverVivaApiImageResponse(response: Response, storedResult: unknown) {
  if (VIVAAPI_RETRYABLE_HTTP_STATUSES.has(response.status)) return true
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    const resultText = JSON.stringify(sanitizeForTrace(storedResult))
    return VIVAAPI_FAILOVER_ERROR_PATTERNS.some((pattern) => pattern.test(resultText))
  }
  return false
}

function safeJsonFromText(text: string, statusCode: number): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return { success: false, message: sanitizeUpstreamErrorText(text), status_code: statusCode }
  }
}

async function appendRemoteImageToFormData(
  formData: FormData,
  fieldName: string,
  imageUrl: string,
  filename: string,
  sourceMetadata: VivaApiEditSourceMetadata[],
  maxDimension = VIVAAPI_EDIT_MAX_SOURCE_DIMENSION,
) {
  const response = await internalDifyFetch(imageUrl, {
    headers: {
      Accept: "image/png,image/jpeg,image/webp,image/*,*/*",
    },
  })
  if (!response.ok) {
    throw new Error(`IMAGE_EDIT_SOURCE_FETCH_${response.status}`)
  }

  const contentType = response.headers.get("content-type") || "image/png"
  const inputBuffer = Buffer.from(await response.arrayBuffer())
  const normalized = await normalizeVivaApiEditSourceImage(inputBuffer, contentType, maxDimension)
  const submittedBytes = new Uint8Array(normalized.buffer)
  formData.append(fieldName, new Blob([submittedBytes], { type: normalized.contentType }), `${filename}.${normalized.extension}`)

  let sourceUrlHost = ""
  try {
    sourceUrlHost = new URL(imageUrl).host
  } catch {
    sourceUrlHost = "invalid-url"
  }

  sourceMetadata.push({
    field: fieldName,
    source_url_host: sourceUrlHost,
    original_bytes: inputBuffer.byteLength,
    original_content_type: contentType,
    submitted_bytes: normalized.buffer.byteLength,
    submitted_content_type: normalized.contentType,
    width: normalized.width,
    height: normalized.height,
    resized: normalized.resized,
    max_dimension: maxDimension,
  })
}

async function normalizeVivaApiEditSourceImage(inputBuffer: Buffer, contentType: string, maxDimension = VIVAAPI_EDIT_MAX_SOURCE_DIMENSION) {
  const metadata = await sharp(inputBuffer).metadata().catch(() => null)
  const shouldNormalize =
    inputBuffer.byteLength > VIVAAPI_EDIT_MAX_SOURCE_BYTES ||
    !contentType.toLowerCase().includes("jpeg") ||
    (metadata?.width || 0) > maxDimension ||
    (metadata?.height || 0) > maxDimension

  if (!shouldNormalize) {
    return {
      buffer: inputBuffer,
      contentType,
      extension: contentType.toLowerCase().includes("png") ? "png" : "jpg",
      width: metadata?.width,
      height: metadata?.height,
      resized: false,
    }
  }

  const pipeline = sharp(inputBuffer).rotate().resize({
    width: maxDimension,
    height: maxDimension,
    fit: "inside",
    withoutEnlargement: true,
  })
  const outputBuffer = await pipeline.jpeg({ quality: VIVAAPI_EDIT_JPEG_QUALITY, mozjpeg: true }).toBuffer()
  const outputMetadata = await sharp(outputBuffer).metadata().catch(() => null)

  return {
    buffer: outputBuffer,
    contentType: "image/jpeg",
    extension: "jpg",
    width: outputMetadata?.width || metadata?.width,
    height: outputMetadata?.height || metadata?.height,
    resized: true,
  }
}

async function buildVivaApiImageEditFormData(
  query: string,
  inputs: unknown,
  model = NEW_API_IMAGE_MODEL,
  maxDimension = VIVAAPI_EDIT_MAX_SOURCE_DIMENSION,
): Promise<VivaApiImageEditFormDataResult> {
  const imageInputs = buildGptImageV11Inputs(inputs)
  const referenceImages = imageInputs.reference_image_urls.length > 0
    ? imageInputs.reference_image_urls
    : imageInputs.reference_image_url
      ? [imageInputs.reference_image_url]
      : []

  if (referenceImages.length === 0) {
    throw new Error("IMAGE_EDIT_SOURCE_REQUIRED")
  }

  const formData = new FormData()
  const sourceMetadata: VivaApiEditSourceMetadata[] = []
  const gatewaySize = normalizeVivaApiImageSize(imageInputs)
  formData.append("model", model)
  formData.append("prompt", query || "编辑图片")
  formData.append("size", gatewaySize)
  formData.append("n", String(imageInputs.n))
  if (imageInputs.quality) formData.append("quality", imageInputs.quality)
  if (imageInputs.output_format) formData.append("response_format", "url")

  await appendRemoteImageToFormData(formData, "image", referenceImages[0], "source-image", sourceMetadata, maxDimension)
  if (imageInputs.mask_image_url) {
    await appendRemoteImageToFormData(formData, "mask", imageInputs.mask_image_url, "mask-image", sourceMetadata, maxDimension)
  }

  return { formData, sourceMetadata, gatewaySize }
}

function shouldRetryVivaApiImageResponse(response: Response, storedResult: unknown, attempt: number) {
  if (attempt > 1) return false
  if (VIVAAPI_RETRYABLE_HTTP_STATUSES.has(response.status)) return true
  const resultText = JSON.stringify(sanitizeForTrace(storedResult)).toLowerCase()
  return (
    resultText.includes("524: a timeout occurred") ||
    resultText.includes("a timeout occurred") ||
    resultText.includes("upstream_error") ||
    resultText.includes("system error")
  )
}

async function submitVivaApiImageRequest(params: {
  query: string
  inputs: unknown
  isEditMode: boolean
  gateway: ImageGatewayCandidate
  gatewayPath: string
  signal: AbortSignal
  attempt: number
}) {
  let editSourceMetadata: VivaApiEditSourceMetadata[] = []
  let body: BodyInit
  const imageInputs = buildGptImageV11Inputs(params.inputs)
  let gatewaySize = normalizeVivaApiImageSize(imageInputs)
  if (params.isEditMode) {
    const editFormData = await buildVivaApiImageEditFormData(
      params.query,
      params.inputs,
      params.gateway.model,
      params.attempt > 1 ? VIVAAPI_EDIT_RETRY_SOURCE_DIMENSION : VIVAAPI_EDIT_MAX_SOURCE_DIMENSION,
    )
    body = editFormData.formData
    editSourceMetadata = editFormData.sourceMetadata
    gatewaySize = editFormData.gatewaySize
  } else {
    body = JSON.stringify(buildVivaApiImagePayload(params.query, params.inputs, params.gateway.model))
  }

  const response = await internalDifyFetch(`${params.gateway.baseUrl}${params.gatewayPath}`, {
    method: "POST",
    headers: {
      ...(!params.isEditMode ? { "Content-Type": "application/json" } : {}),
      ...(params.gateway.token
        ? {
            "x-gateway-token": params.gateway.token,
            Authorization: `Bearer ${params.gateway.token}`,
          }
        : {}),
    },
    body,
    signal: params.signal,
  })

  const text = await response.text()
  const payload = safeJsonParse(text) || { message: sanitizeUpstreamErrorText(text), raw: text }
  const storedResult = response.ok
    ? { ok: true, payload }
    : { ok: false, status: response.status, payload, text: sanitizeUpstreamErrorText(text) }
  const wrappedResponse = createProviderTaskResponseFromStoredResult(storedResult)
  const wrappedPayload = await wrappedResponse.json().catch(() => ({}))

  return {
    response,
    storedResult,
    wrappedResponse,
    wrappedPayload,
    editSourceMetadata,
    gatewaySize,
  }
}

function buildGeminiImageGatewayPayload(query: string, inputs: unknown, modelOverride?: string) {
  const imageInputs = buildGeminiImageGatewayInputs(inputs)
  const aspectRatio = resolveGeminiGatewayAspectRatio(imageInputs)

  return {
    prompt: query || "生成图片",
    model: modelOverride || imageInputs.model,
    size: imageInputs.image_size,
    n: imageInputs.n,
    response_format: "url",
    ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
    ...(imageInputs.reference_image_urls.length > 0
      ? { reference_image_urls: imageInputs.reference_image_urls }
      : imageInputs.reference_image_url
        ? { reference_image_urls: [imageInputs.reference_image_url] }
        : {}),
  }
}

function shouldRetryBananaEdit1KWithAcceptedGatewaySize(params: {
  modelId: ModelType
  imageInputs: GeminiImageGatewayInputs
  response: Response
  payload: unknown
}) {
  if (params.modelId !== "banana-2-pro") return false
  if (params.imageInputs.mode !== "image_edit") return false
  if (params.imageInputs.image_size !== "1K") return false
  if (params.response.status !== 400) return false

  const record = params.payload && typeof params.payload === "object" ? params.payload as Record<string, unknown> : {}
  const code = typeof record.code === "string" ? record.code : ""
  return code === "GEMINI_IMAGE_GATEWAY_HTTP_ERROR"
}

function shouldRetryBananaGatewayTimeout(params: {
  modelId: ModelType
  response: Response
  payload: unknown
  attempt: number
}) {
  if (params.modelId !== "banana-2-pro") return false
  if (params.attempt >= 2) return false
  if (![408, 502, 503, 504, 524].includes(params.response.status)) return false

  const record = params.payload && typeof params.payload === "object" ? params.payload as Record<string, unknown> : {}
  const code = typeof record.code === "string" ? record.code : ""
  return code === "GEMINI_IMAGE_GATEWAY_HTTP_ERROR" || code === "GEMINI_IMAGE_GATEWAY_TIMEOUT"
}

function buildRecoverableGeminiImageTask(params: {
  query: string
  inputs: unknown
  realCreditUserId?: string
  amount: number
  modelId: ModelType
  conversationId?: string | null
  messageId?: string | null
}): RecoverableGeminiImageTask {
  return {
    query: params.query,
    inputs: buildGeminiImageGatewayInputs(params.inputs),
    realCreditUserId: params.realCreditUserId || null,
    amount: params.amount,
    modelId: params.modelId,
    conversationId: params.conversationId || null,
    messageId: params.messageId || null,
  }
}

function readRecoverableGeminiImageTask(metadata: Record<string, unknown>): RecoverableGeminiImageTask | null {
  const task = metadata.recoverable_task
  if (!task || typeof task !== "object") return null
  const record = task as Record<string, unknown>
  const query = typeof record.query === "string" ? record.query : ""
  const amount = typeof record.amount === "number" && Number.isFinite(record.amount) ? record.amount : 0
  const modelId = typeof record.modelId === "string" ? record.modelId as ModelType : "gemini-image"
  if (!query.trim() || amount <= 0 || modelId !== "gemini-image") return null

  return {
    query,
    inputs: buildGeminiImageGatewayInputs(record.inputs),
    realCreditUserId: typeof record.realCreditUserId === "string" ? record.realCreditUserId : null,
    amount,
    modelId,
    conversationId: typeof record.conversationId === "string" ? record.conversationId : null,
    messageId: typeof record.messageId === "string" ? record.messageId : null,
  }
}

function recoverGeminiImageGatewayTask(params: {
  requestId: string
  userId: string
  traceId?: string | null
  metadata: Record<string, unknown>
}) {
  const task = readRecoverableGeminiImageTask(params.metadata)
  if (!task) return false
  const recoveryAttempts = typeof params.metadata.recovery_attempts === "number" ? params.metadata.recovery_attempts : 0
  if (recoveryAttempts >= 1) return false

  fireAndForget("Gemini Image Task recovery", (async () => {
    await updateTaskRun(params.requestId, {
      status: "running",
      stage: "图像任务恢复中，正在重新检查生成结果",
      progress: 35,
      upstreamTaskId: params.requestId,
      metadata: {
        ...params.metadata,
        gateway_status: "recovered",
        recovery_attempts: recoveryAttempts + 1,
        recovery_started_at: new Date().toISOString(),
      },
    })

    await runGeminiImageGatewayTask({
      query: task.query,
      inputs: task.inputs,
      userId: params.userId,
      realCreditUserId: task.realCreditUserId || undefined,
      amount: task.amount,
      modelId: task.modelId,
      requestId: params.requestId,
      conversationId: task.conversationId || null,
      messageId: task.messageId || null,
    })
  })())

  console.warn("[Gemini Image Task] recovered stale running task", {
    requestId: params.requestId,
    traceId: params.traceId || "",
  })
  return true
}

function buildLegacyGeminiImageGatewayPayload(query: string, inputs: unknown) {
  const imageInputs = buildGeminiImageGatewayInputs(inputs)

  return {
    prompt: query || "生成图片",
    mode: imageInputs.mode,
    model: imageInputs.model,
    aspect_ratio: imageInputs.aspect_ratio,
    image_size: imageInputs.image_size,
    response_modalities: ["TEXT", "IMAGE"],
    n: imageInputs.n,
    reference_image_url: imageInputs.reference_image_url,
    reference_image_urls: imageInputs.reference_image_urls,
  }
}

function createImageGatewayResponse(payload: unknown) {
  const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {}
  const success = record.success !== false
  const statusCode = typeof record.status_code === "number" ? record.status_code : success ? 200 : 502
  const publicErrorCode = extractGatewayErrorCode(record, "IMAGE_GATEWAY_FAILED")
  const data = record.data && typeof record.data === "object" ? record.data as Record<string, unknown> : {}
  const imageUrls = extractWorkflowImageUrls(data)
  const detail = record.detail && typeof record.detail === "object" ? record.detail as Record<string, unknown> : {}
  const requestPayload = detail.request_payload && typeof detail.request_payload === "object" ? detail.request_payload as Record<string, unknown> : {}
  const referenceImageUrls = Array.isArray(requestPayload.reference_image_urls) ? requestPayload.reference_image_urls : []
  const message = success
    ? (typeof record.message === "string" ? sanitizeUpstreamErrorText(record.message, "图片生成成功") : "图片生成成功")
    : extractGatewayErrorMessage(record, "图片服务暂时不可用，请稍后重试。")
  const answer = [message, ...imageUrls.map((url) => `![Generated Image](${url})`)].join("\n\n")

  console.log("[GPT Image Gateway] response", {
    success,
    code: typeof record.code === "string" ? record.code : "",
    statusCode,
    message,
    imageCount: imageUrls.length,
    referenceCount: referenceImageUrls.length,
  })

  if (!success) {
    return Response.json({ error: message, code: publicErrorCode }, { status: statusCode >= 400 ? statusCode : 502 })
  }

  return Response.json({
    answer,
    data: {
      status: "succeeded",
      outputs: {
        text: answer,
        image_urls: imageUrls,
        images: imageUrls.map((url) => ({ type: "image", url })),
      },
    },
  })
}

function createProviderTaskResponseFromStoredResult(payload: unknown) {
  const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {}
  if (record.ok === false) {
    const statusCode = typeof record.status === "number" && record.status >= 400 ? record.status : 502
    const errorPayload = record.payload && typeof record.payload === "object" ? record.payload as Record<string, unknown> : {}
    const nestedError = errorPayload.error && typeof errorPayload.error === "object" ? errorPayload.error as Record<string, unknown> : {}
    const publicErrorCode = extractGatewayErrorCode(errorPayload, "IMAGE_GATEWAY_HTTP_ERROR")
    const message = extractGatewayErrorMessage(
      {
        ...errorPayload,
        error: nestedError,
        detail: typeof record.text === "string" ? record.text : errorPayload.detail,
      },
      "图片服务请求失败，请稍后重试。",
    )
    return Response.json({ error: message, code: publicErrorCode }, { status: statusCode })
  }

  return createVivaApiImageResponse(record.payload || payload)
}

function createVivaApiImageResponse(payload: unknown) {
  const imageUrls = extractWorkflowImageUrls(payload)
  const answer = ["图片生成成功", ...imageUrls.map((url) => `![Generated Image](${url})`)].join("\n\n")

  console.log("[VivaAPI Image] response", {
    imageCount: imageUrls.length,
  })

  if (imageUrls.length === 0) {
    return Response.json({ error: "图片服务未返回图片链接", code: sanitizePublicAiErrorCode("VIVAAPI_IMAGE_EMPTY_RESULT") }, { status: 502 })
  }

  return Response.json({
    answer,
    data: {
      status: "succeeded",
      outputs: {
        text: answer,
        image_urls: imageUrls,
        images: imageUrls.map((url) => ({ type: "image", url })),
      },
    },
  })
}

type GeminiImageInspection = {
  url: string
  ok: boolean
  status?: number
  width?: number
  height?: number
  avgBrightness?: number
  darkPixelRatio?: number
  luminanceStdDev?: number
  rgbStdDev?: number
  avgEdgeDelta?: number
  strongEdgeRatio?: number
  reason?: "blank" | "low_detail"
  error?: string
}

function getImageUrlsFromGatewayResponsePayload(payload: unknown) {
  return extractWorkflowImageUrls(payload).slice(0, 4)
}

function buildPublicImageGatewayPayload(payload: unknown, requestId: string) {
  const imageUrls = getImageUrlsFromGatewayResponsePayload(payload)
  const images = imageUrls.map((url) => ({ type: "image", url }))
  const answer = imageUrls.map((url) => `![生成图片](${url})`).join("\n\n")
  return {
    success: true,
    status: "succeeded",
    answer: answer || "图片已生成",
    image_urls: imageUrls,
    images,
    requestId,
    data: {
      outputs: {
        text: answer || "图片已生成",
        image_urls: imageUrls,
        images,
      },
    },
  }
}

async function inspectGeneratedImageUrl(url: string): Promise<GeminiImageInspection> {
  try {
    const response = await internalDifyFetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) {
      return { url, ok: false, status: response.status, error: `image_fetch_${response.status}` }
    }

    const buffer = Buffer.from(await response.arrayBuffer())
    const image = sharp(buffer, { animated: false })
    const metadata = await image.metadata()
    const raw = await image
      .resize(GEMINI_IMAGE_BLANK_SAMPLE_SIZE, GEMINI_IMAGE_BLANK_SAMPLE_SIZE, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer()
    const pixelCount = Math.max(1, Math.floor(raw.length / 3))
    let brightnessTotal = 0
    let darkPixels = 0
    let redTotal = 0
    let greenTotal = 0
    let blueTotal = 0
    const luminanceValues: number[] = []

    for (let index = 0; index < raw.length; index += 3) {
      const red = raw[index]
      const green = raw[index + 1]
      const blue = raw[index + 2]
      const brightness = (red + green + blue) / 3
      brightnessTotal += brightness
      redTotal += red
      greenTotal += green
      blueTotal += blue
      luminanceValues.push(brightness)
      if (brightness < GEMINI_IMAGE_BLANK_BRIGHTNESS_THRESHOLD) darkPixels += 1
    }

    const avgBrightness = brightnessTotal / pixelCount
    const darkPixelRatio = darkPixels / pixelCount
    const avgRed = redTotal / pixelCount
    const avgGreen = greenTotal / pixelCount
    const avgBlue = blueTotal / pixelCount
    let luminanceVarianceTotal = 0
    let rgbVarianceTotal = 0
    let edgeDeltaTotal = 0
    let strongEdges = 0
    const sampleWidth = GEMINI_IMAGE_BLANK_SAMPLE_SIZE
    const sampleHeight = Math.max(1, Math.floor(pixelCount / sampleWidth))
    const luminanceAt = (x: number, y: number) => luminanceValues[(y * sampleWidth) + x] || 0

    for (let y = 0; y < sampleHeight; y += 1) {
      for (let x = 0; x < sampleWidth; x += 1) {
        const pixelIndex = (y * sampleWidth + x) * 3
        const red = raw[pixelIndex]
        const green = raw[pixelIndex + 1]
        const blue = raw[pixelIndex + 2]
        const luminance = luminanceAt(x, y)
        luminanceVarianceTotal += (luminance - avgBrightness) ** 2
        rgbVarianceTotal += (red - avgRed) ** 2 + (green - avgGreen) ** 2 + (blue - avgBlue) ** 2

        if (x + 1 < sampleWidth) {
          const delta = Math.abs(luminance - luminanceAt(x + 1, y))
          edgeDeltaTotal += delta
          if (delta >= 12) strongEdges += 1
        }
        if (y + 1 < sampleHeight) {
          const delta = Math.abs(luminance - luminanceAt(x, y + 1))
          edgeDeltaTotal += delta
          if (delta >= 12) strongEdges += 1
        }
      }
    }

    const edgePairCount = Math.max(1, sampleHeight * Math.max(0, sampleWidth - 1) + Math.max(0, sampleHeight - 1) * sampleWidth)
    const luminanceStdDev = Math.sqrt(luminanceVarianceTotal / pixelCount)
    const rgbStdDev = Math.sqrt(rgbVarianceTotal / (pixelCount * 3))
    const avgEdgeDelta = edgeDeltaTotal / edgePairCount
    const strongEdgeRatio = strongEdges / edgePairCount
    const isBlank = avgBrightness >= GEMINI_IMAGE_BLANK_BRIGHTNESS_THRESHOLD && darkPixelRatio <= GEMINI_IMAGE_BLANK_MAX_DARK_PIXEL_RATIO
    const isLowDetail =
      avgBrightness >= GEMINI_IMAGE_LOW_DETAIL_MIN_AVG_BRIGHTNESS &&
      luminanceStdDev <= GEMINI_IMAGE_LOW_DETAIL_MAX_LUMINANCE_STDDEV &&
      avgEdgeDelta <= GEMINI_IMAGE_LOW_DETAIL_MAX_EDGE_DELTA &&
      strongEdgeRatio <= GEMINI_IMAGE_LOW_DETAIL_MAX_STRONG_EDGE_RATIO

    return {
      url,
      ok: !(isBlank || isLowDetail),
      status: response.status,
      width: metadata.width,
      height: metadata.height,
      avgBrightness: Number(avgBrightness.toFixed(2)),
      darkPixelRatio: Number(darkPixelRatio.toFixed(4)),
      luminanceStdDev: Number(luminanceStdDev.toFixed(2)),
      rgbStdDev: Number(rgbStdDev.toFixed(2)),
      avgEdgeDelta: Number(avgEdgeDelta.toFixed(2)),
      strongEdgeRatio: Number(strongEdgeRatio.toFixed(4)),
      reason: isBlank ? "blank" : isLowDetail ? "low_detail" : undefined,
    }
  } catch (error) {
    const err = error instanceof Error ? error : null
    return { url, ok: false, error: err?.message || String(error) }
  }
}

async function inspectGeneratedImagesForBlankOutput(payload: unknown) {
  const imageUrls = getImageUrlsFromGatewayResponsePayload(payload)
  if (imageUrls.length === 0) {
    return {
      ok: false,
      imageUrls,
      inspections: [] as GeminiImageInspection[],
      error: "图片服务未返回图片链接",
      code: "GEMINI_IMAGE_EMPTY_RESULT",
    }
  }

  const inspections = await Promise.all(imageUrls.map(inspectGeneratedImageUrl))
  const blankInspections = inspections.filter((inspection) => !inspection.ok)
  if (blankInspections.length > 0) {
    return {
      ok: false,
      imageUrls,
      inspections,
      error: "图片服务返回了空白图片，请调整提示词、比例或尺寸后重试。",
      code: "GEMINI_IMAGE_BLANK_RESULT",
    }
  }

  return { ok: true, imageUrls, inspections }
}

async function chargeFixedImageCredits(params: {
  userId: string
  realCreditUserId?: string
  amount: number
  imageCount: number
  imageSize: string
  modelId: ModelType
  keySource: string | null
  gatewayName: string
  feature?: string
  rawProviderMetadata?: Record<string, unknown>
  requestId: string
  conversationId?: string | null
  messageId?: string | null
}) {
  const description = `图片生成 - ${getPublicAiLabel(params.modelId, "图像创作")} x${params.imageCount}`
  const billingMetadata = createBillingAuditMetadata({
    userId: params.userId,
    actionType: "image_generation",
    feature: params.feature || "image",
    appId: params.keySource || params.gatewayName,
    workflowId: params.gatewayName,
    modelId: params.modelId,
    requestedAppId: params.keySource || params.gatewayName,
    requestedWorkflowId: params.gatewayName,
    requestedModelId: params.modelId,
    pricingVersion: PRICING_VERSION,
    usageSource: "fixed",
    estimated: false,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    chargedCredits: params.amount,
    requestId: params.requestId,
    conversationId: params.conversationId || null,
    messageId: params.messageId || null,
    rawProviderMetadata: {
      imageCount: params.imageCount,
      fixedCreditsPerImage: Math.ceil(params.amount / Math.max(1, params.imageCount)),
      imageSize: params.imageSize,
      ...(params.rawProviderMetadata || {}),
    },
    description,
  })

  const charged = await spendCredits(
    params.userId,
    params.amount,
    "consume",
    description,
    params.requestId,
    billingMetadata,
    { realCreditUserId: params.realCreditUserId },
  )

  return { charged, description, billingMetadata }
}

async function chargeImageGatewayCredits(params: {
  userId: string
  realCreditUserId?: string
  amount: number
  inputs: GptImageV11Inputs
  billingModel: ModelType
  keySource: string | null
  requestId: string
  conversationId?: string | null
  messageId?: string | null
}) {
  return chargeFixedImageCredits({
    userId: params.userId,
    realCreditUserId: params.realCreditUserId,
    amount: params.amount,
    imageCount: params.inputs.n || 1,
    imageSize: params.inputs.size,
    modelId: params.billingModel,
    keySource: params.keySource,
    gatewayName: process.env.SHENXIANG_NEW_API_IMAGE_API_KEY ? "managed-image-gateway" : "dify-image-gateway",
    feature: params.billingModel === "gpt-image-2" ? "image2" : "image",
    requestId: params.requestId,
    conversationId: params.conversationId || null,
    messageId: params.messageId || null,
    rawProviderMetadata: {
      imageQuality: params.inputs.quality,
      inputs: params.inputs,
      provider: process.env.SHENXIANG_NEW_API_IMAGE_API_KEY ? "managed_image_gateway" : "dify-image-gateway",
    },
  })
}

async function callImageGatewayDirect(query: string, inputs: unknown) {
  const gatewayToken = process.env.SHENXIANG_NEW_API_IMAGE_API_KEY || process.env.DIFY_IMAGE_GATEWAY_TOKEN || ""
  const gatewayBaseUrl = process.env.SHENXIANG_NEW_API_IMAGE_API_KEY ? NEW_API_IMAGE_BASE_URL : IMAGE_GATEWAY_URL
  const gatewayPath = process.env.SHENXIANG_NEW_API_IMAGE_API_KEY ? "/v1/images/generations" : "/api/image/unified"
  const timeout = createTimeoutSignal(GPT_IMAGE_GATEWAY_TIMEOUT_MS)

  try {
    let response: Response
    let text = ""

    if (process.env.SHENXIANG_NEW_API_IMAGE_API_KEY) {
      const gatewayCandidates = getImageGatewayCandidates()
      if (gatewayCandidates.length === 0) {
        return Response.json({ error: "图片服务未配置可用通道", code: sanitizePublicAiErrorCode("IMAGE_GATEWAY_MISSING") }, { status: 503 })
      }

      let payload: unknown = {}
      let selectedResponse: Response | null = null
      let selectedText = ""
      for (const [candidateIndex, gateway] of gatewayCandidates.entries()) {
        const candidateResponse = await internalDifyFetch(`${gateway.baseUrl}${gatewayPath}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": "shenxiang-image-gateway/1.0",
            "x-gateway-token": gateway.token,
            Authorization: `Bearer ${gateway.token}`,
          },
          body: JSON.stringify(buildVivaApiImagePayload(query, inputs, gateway.model)),
          signal: timeout.signal,
        })
        const candidateText = await candidateResponse.text()
        payload = safeJsonFromText(candidateText, candidateResponse.status)
        selectedResponse = candidateResponse
        selectedText = candidateText
        if (
          candidateIndex < gatewayCandidates.length - 1 &&
          shouldFailoverVivaApiImageResponse(candidateResponse, payload)
        ) {
          continue
        }
        break
      }

      response = selectedResponse as Response
      text = selectedText
    } else {
      response = await internalDifyFetch(`${gatewayBaseUrl}${gatewayPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(gatewayToken
            ? {
                "x-gateway-token": gatewayToken,
                Authorization: `Bearer ${gatewayToken}`,
              }
            : {}),
        },
        body: JSON.stringify(buildImageGatewayPayload(query, inputs)),
        signal: timeout.signal,
      })
      text = await response.text()
    }

    let payload: unknown = {}
    try {
      payload = JSON.parse(text)
    } catch {
      payload = { success: false, message: sanitizeUpstreamErrorText(text), status_code: response.status }
    }

    if (!response.ok) {
      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {}
      const message = extractGatewayErrorMessage(record, "图片服务请求失败，请稍后重试。")
      return Response.json({ error: message, code: extractGatewayErrorCode(record, "IMAGE_GATEWAY_HTTP_ERROR") }, { status: response.status })
    }

    return process.env.SHENXIANG_NEW_API_IMAGE_API_KEY
      ? createVivaApiImageResponse(payload)
      : createImageGatewayResponse(payload)
  } catch (error) {
    const err = error instanceof Error ? error : null
    if (err?.name === "AbortError") {
      return Response.json(
        { error: "图片生成等待超时，请降低尺寸或质量后重试", code: sanitizePublicAiErrorCode("IMAGE_GATEWAY_TIMEOUT") },
        { status: 504 },
      )
    }

    console.error("❌ [GPT Image] 直连图片服务失败:", error)
    return Response.json(
      { error: "图片服务暂时不可用，请稍后重试" },
      { status: 502 },
    )
  } finally {
    timeout.clear()
  }
}

async function callGeminiImageGatewayDirect(query: string, inputs: unknown) {
  const imageInputs = buildGeminiImageGatewayInputs(inputs)
  const isManagedGateway = process.env.GEMINI_IMAGE_GATEWAY_MANAGED_COMPAT === "true"
  const isOpenAiCompatible = process.env.GEMINI_IMAGE_GATEWAY_OPENAI_COMPAT === "true"
  const gatewayPath = isManagedGateway
    ? "/api/image/unified"
    : isOpenAiCompatible
      ? "/v1/images/generations"
      : "/api/gemini-image/unified"
  const gatewayCandidates = getGeminiImageGatewayCandidates(imageInputs)
  const timeout = createTimeoutSignal(GPT_IMAGE_GATEWAY_TIMEOUT_MS)

  try {
    if (gatewayCandidates.length === 0) {
      return Response.json(
        { error: "图像服务未配置可用通道", code: sanitizePublicAiErrorCode("GEMINI_IMAGE_GATEWAY_MISSING") },
        { status: 503 },
      )
    }

    let selectedResponse: Response | null = null
    let selectedPayload: unknown = {}
    for (const [candidateIndex, gateway] of gatewayCandidates.entries()) {
      const response = await internalDifyFetch(`${gateway.baseUrl}${gatewayPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "shenxiang-image-gateway/1.0",
          "x-gateway-token": gateway.token,
          Authorization: `Bearer ${gateway.token}`,
        },
        body: JSON.stringify(isManagedGateway || isOpenAiCompatible
          ? buildGeminiImageGatewayPayload(query, inputs, gateway.model)
          : buildLegacyGeminiImageGatewayPayload(query, inputs)
        ),
        signal: timeout.signal,
      })
      const text = await response.text()
      const payload = safeJsonFromText(text, response.status)
      selectedResponse = response
      selectedPayload = payload

      if (
        candidateIndex < gatewayCandidates.length - 1 &&
        shouldFailoverVivaApiImageResponse(response, payload)
      ) {
        continue
      }
      break
    }

    if (!selectedResponse) throw new Error("GEMINI_IMAGE_GATEWAY_UNAVAILABLE")
    if (!selectedResponse.ok) {
      const record = selectedPayload && typeof selectedPayload === "object"
        ? selectedPayload as Record<string, unknown>
        : {}
      const message = extractGatewayErrorMessage(record, "图像服务请求失败，请稍后重试。")
      return Response.json(
        { error: message, code: extractGatewayErrorCode(record, "GEMINI_IMAGE_GATEWAY_HTTP_ERROR") },
        { status: selectedResponse.status },
      )
    }

    return isOpenAiCompatible && !isManagedGateway
      ? createVivaApiImageResponse(selectedPayload)
      : createImageGatewayResponse(selectedPayload)
  } catch (error) {
    const err = error instanceof Error ? error : null
    if (err?.name === "AbortError") {
      return Response.json(
        { error: "图像生成等待超时，请降低尺寸或质量后重试", code: sanitizePublicAiErrorCode("GEMINI_IMAGE_GATEWAY_TIMEOUT") },
        { status: 504 },
      )
    }

    console.error("❌ [Gemini Image] 直连图片服务失败:", error)
    return Response.json(
      { error: "图像服务暂时不可用，请稍后重试", code: sanitizePublicAiErrorCode("GEMINI_IMAGE_GATEWAY_UNAVAILABLE") },
      { status: 502 },
    )
  } finally {
    timeout.clear()
  }
}

function buildGeminiGatewayTrace(imageInputs: GeminiImageGatewayInputs) {
  const isManagedGateway = process.env.GEMINI_IMAGE_GATEWAY_MANAGED_COMPAT === "true"
  return {
    source: "gemini_image_gateway",
    provider: "managed_image_gateway",
    gateway_path: isManagedGateway
      ? "/api/image/unified"
      : process.env.GEMINI_IMAGE_GATEWAY_OPENAI_COMPAT === "true"
        ? "/v1/images/generations"
        : "/api/gemini-image/unified",
    mode: imageInputs.mode,
    image_size: imageInputs.image_size,
    requested_aspect_ratio: imageInputs.aspect_ratio,
    resolved_aspect_ratio: resolveGeminiGatewayAspectRatio(imageInputs),
    source_image_width: imageInputs.source_image_width,
    source_image_height: imageInputs.source_image_height,
    reference_count: imageInputs.reference_image_urls.length,
  }
}

async function runGeminiImageGatewayTask(params: {
  query: string
  inputs: unknown
  userId: string
  realCreditUserId?: string
  amount: number
  modelId: ModelType
  requestId: string
  conversationId?: string | null
  messageId?: string | null
}) {
  const imageInputs = buildGeminiImageGatewayInputs(params.inputs)
  const trace = buildGeminiGatewayTrace(imageInputs)
  const recoverableTask = buildRecoverableGeminiImageTask(params)
  const startedAt = Date.now()

  let gatewayAttempt = 1
  let gatewayResponse = await callGeminiImageGatewayDirect(params.query, params.inputs)
  let gatewayPayload = await gatewayResponse.clone().json().catch(() => ({}))
  let effectiveImageInputs = imageInputs
  let effectiveTrace = trace
  let gatewayCompatibilityMetadata: Record<string, unknown> = {}

  if (!gatewayResponse.ok) {
    if (shouldRetryBananaEdit1KWithAcceptedGatewaySize({
      modelId: params.modelId,
      imageInputs,
      response: gatewayResponse,
      payload: gatewayPayload,
    })) {
      const retryInputs: GeminiImageGatewayInputs = { ...imageInputs, image_size: "2K" }
      const retryTrace = buildGeminiGatewayTrace(retryInputs)
      const firstFailure = sanitizeForTrace(gatewayPayload)

      await updateTaskRun(params.requestId, {
        status: "running",
        stage: "图像编辑正在使用兼容尺寸重试",
        progress: 45,
        upstreamTaskId: params.requestId,
        sanitizedError: firstFailure as Record<string, unknown>,
        metadata: {
          ...trace,
          recoverable_task: recoverableTask,
          elapsed_ms: Date.now() - startedAt,
          gateway_status: "retrying",
          attempt: gatewayAttempt,
          next_attempt: gatewayAttempt + 1,
          result: firstFailure,
          compatibility_retry: {
            reason: "banana_edit_1k_gateway_400",
            requested_image_size: "1K",
            retry_image_size: "2K",
          },
        },
      })

      gatewayAttempt += 1
      gatewayResponse = await callGeminiImageGatewayDirect(params.query, retryInputs)
      gatewayPayload = await gatewayResponse.clone().json().catch(() => ({}))
      effectiveImageInputs = retryInputs
      effectiveTrace = retryTrace
      gatewayCompatibilityMetadata = {
        requested_image_size: imageInputs.image_size,
        effective_image_size: retryInputs.image_size,
        compatibility_retry_reason: "banana_edit_1k_gateway_400",
        first_gateway_status: 400,
        first_gateway_result: firstFailure,
      }
    }
  }

  if (!gatewayResponse.ok && shouldRetryBananaGatewayTimeout({
    modelId: params.modelId,
    response: gatewayResponse,
    payload: gatewayPayload,
    attempt: gatewayAttempt,
  })) {
    const firstFailure = sanitizeForTrace(gatewayPayload)

    await updateTaskRun(params.requestId, {
      status: "running",
      stage: "图像服务响应超时，正在自动重试",
      progress: 50,
      upstreamTaskId: params.requestId,
      sanitizedError: firstFailure as Record<string, unknown>,
      metadata: {
        ...effectiveTrace,
        recoverable_task: recoverableTask,
        elapsed_ms: Date.now() - startedAt,
        gateway_status: "retrying",
        attempt: gatewayAttempt,
        next_attempt: gatewayAttempt + 1,
        ...gatewayCompatibilityMetadata,
        timeout_retry: {
          reason: "banana_gateway_timeout",
          first_gateway_status: gatewayResponse.status,
          image_size: effectiveImageInputs.image_size,
        },
        result: firstFailure,
      },
    })

    gatewayAttempt += 1
    gatewayResponse = await callGeminiImageGatewayDirect(params.query, effectiveImageInputs)
    gatewayPayload = await gatewayResponse.clone().json().catch(() => ({}))
    gatewayCompatibilityMetadata = {
      ...gatewayCompatibilityMetadata,
      timeout_retry_reason: "banana_gateway_timeout",
      first_timeout_gateway_status: typeof gatewayCompatibilityMetadata.first_gateway_status === "number"
        ? gatewayCompatibilityMetadata.first_gateway_status
        : gatewayResponse.status,
    }
  }

  if (!gatewayResponse.ok) {
    await updateTaskRun(params.requestId, {
      status: "failed",
      stage: "图像服务返回错误",
      progress: 100,
      errorMessage: typeof gatewayPayload?.error === "string" ? gatewayPayload.error : "图像服务请求失败",
      errorCode: typeof gatewayPayload?.code === "string" ? gatewayPayload.code : `GEMINI_IMAGE_GATEWAY_${gatewayResponse.status}`,
      sanitizedError: sanitizeForTrace(gatewayPayload) as Record<string, unknown>,
      metadata: {
        ...effectiveTrace,
        recoverable_task: recoverableTask,
        elapsed_ms: Date.now() - startedAt,
        gateway_status: gatewayResponse.status,
        attempt: gatewayAttempt,
        ...gatewayCompatibilityMetadata,
        result: sanitizeForTrace(gatewayPayload),
      },
    })
    return { response: gatewayResponse, payload: gatewayPayload, trace, imageInputs }
  }

  let imageInspection = await inspectGeneratedImagesForBlankOutput(gatewayPayload)
  while (gatewayResponse.ok && !imageInspection.ok && imageInspection.code === "GEMINI_IMAGE_BLANK_RESULT" && gatewayAttempt <= GEMINI_IMAGE_BLANK_RETRY_LIMIT) {
    await updateTaskRun(params.requestId, {
      status: "running",
      stage: "图像服务返回空白图片，正在自动重试",
      progress: 55,
      upstreamTaskId: params.requestId,
      artifacts: extractArtifactsFromUnknown(gatewayPayload),
      metadata: {
        ...effectiveTrace,
        recoverable_task: recoverableTask,
        elapsed_ms: Date.now() - startedAt,
        gateway_status: "retrying",
        result_quality: "blank_or_invalid",
        attempt: gatewayAttempt,
        next_attempt: gatewayAttempt + 1,
        ...gatewayCompatibilityMetadata,
        image_inspections: imageInspection.inspections,
        result: sanitizeForTrace(gatewayPayload),
      },
    })

    gatewayAttempt += 1
    gatewayResponse = await callGeminiImageGatewayDirect(params.query, effectiveImageInputs)
    gatewayPayload = await gatewayResponse.clone().json().catch(() => ({}))

    if (!gatewayResponse.ok) break
    imageInspection = await inspectGeneratedImagesForBlankOutput(gatewayPayload)
  }

  if (!gatewayResponse.ok) {
    await updateTaskRun(params.requestId, {
      status: "failed",
      stage: "图像服务返回错误",
      progress: 100,
      errorMessage: typeof gatewayPayload?.error === "string" ? gatewayPayload.error : "图像服务请求失败",
      errorCode: typeof gatewayPayload?.code === "string" ? gatewayPayload.code : `GEMINI_IMAGE_GATEWAY_${gatewayResponse.status}`,
      sanitizedError: sanitizeForTrace(gatewayPayload) as Record<string, unknown>,
      metadata: {
        ...effectiveTrace,
        recoverable_task: recoverableTask,
        elapsed_ms: Date.now() - startedAt,
        gateway_status: gatewayResponse.status,
        attempt: gatewayAttempt,
        ...gatewayCompatibilityMetadata,
        result: sanitizeForTrace(gatewayPayload),
      },
    })
    return { response: gatewayResponse, payload: gatewayPayload, trace, imageInputs }
  }

  if (!imageInspection.ok) {
    await updateTaskRun(params.requestId, {
      status: "failed",
      stage: "图像服务返回空白图片",
      progress: 100,
      artifacts: extractArtifactsFromUnknown(gatewayPayload),
      errorMessage: imageInspection.error || "图片服务返回了空白图片",
      errorCode: imageInspection.code || "GEMINI_IMAGE_BLANK_RESULT",
      sanitizedError: sanitizeForTrace(gatewayPayload) as Record<string, unknown>,
      metadata: {
        ...effectiveTrace,
        recoverable_task: recoverableTask,
        elapsed_ms: Date.now() - startedAt,
        gateway_status: gatewayResponse.status,
        result_quality: "blank_or_invalid",
        attempt: gatewayAttempt,
        ...gatewayCompatibilityMetadata,
        image_inspections: imageInspection.inspections,
        result: sanitizeForTrace(gatewayPayload),
      },
    })
    return {
      response: Response.json(
        {
          error: imageInspection.error || "图片服务返回了空白图片，请调整提示词、比例或尺寸后重试。",
          code: imageInspection.code || "GEMINI_IMAGE_BLANK_RESULT",
          requestId: params.requestId,
        },
        { status: 502 },
      ),
      payload: gatewayPayload,
      trace,
      imageInputs,
    }
  }

  const { charged } = await chargeFixedImageCredits({
    userId: params.userId,
    realCreditUserId: params.realCreditUserId,
    amount: params.amount,
    imageCount: imageInputs.n,
    imageSize: imageInputs.image_size,
    modelId: params.modelId,
    keySource: "GEMINI_IMAGE_GATEWAY",
    gatewayName: "gemini-image-gateway",
    requestId: params.requestId,
    conversationId: params.conversationId || null,
    messageId: params.messageId || null,
    rawProviderMetadata: {
      inputs: imageInputs,
      effective_inputs: effectiveImageInputs,
      provider: "google-gemini",
      ...gatewayCompatibilityMetadata,
    },
  })

  if (!charged) {
    await updateTaskRun(params.requestId, {
      status: "failed",
      stage: "图片生成完成但积分扣除失败",
      progress: 100,
      errorMessage: "积分扣除失败，本次结果未结算",
      errorCode: "IMAGE_CREDIT_DEDUCT_FAILED",
      sanitizedError: sanitizeForTrace(gatewayPayload) as Record<string, unknown>,
      metadata: {
        ...effectiveTrace,
        recoverable_task: recoverableTask,
        elapsed_ms: Date.now() - startedAt,
        gateway_status: gatewayResponse.status,
        attempt: gatewayAttempt,
        ...gatewayCompatibilityMetadata,
        image_inspections: imageInspection.inspections,
        result: sanitizeForTrace(gatewayPayload),
      },
    })
    return {
      response: Response.json({ error: "积分扣除失败，本次结果未结算" }, { status: 500 }),
      payload: gatewayPayload,
      trace,
      imageInputs,
    }
  }

  await updateTaskRun(params.requestId, {
    status: "succeeded",
    stage: "图片生成完成",
    progress: 100,
    upstreamTaskId: params.requestId,
    artifacts: extractArtifactsFromUnknown(gatewayPayload),
    metadata: {
      ...effectiveTrace,
      recoverable_task: recoverableTask,
      elapsed_ms: Date.now() - startedAt,
      gateway_status: gatewayResponse.status,
      charged_credits: params.amount,
      result_quality: "ok",
      attempt: gatewayAttempt,
      ...gatewayCompatibilityMetadata,
      image_inspections: imageInspection.inspections,
      result: sanitizeForTrace(gatewayPayload),
    },
  })

  return { response: gatewayResponse, payload: gatewayPayload, trace, imageInputs }
}

async function startGeminiImageGatewayTask(params: {
  query: string
  inputs: unknown
  userId: string
  realCreditUserId?: string
  amount: number
  modelId: ModelType
  requestId: string
  traceId: string
  conversationId?: string | null
  messageId?: string | null
}) {
  const imageInputs = buildGeminiImageGatewayInputs(params.inputs)
  const recoverableTask = buildRecoverableGeminiImageTask(params)

  await updateTaskRun(params.requestId, {
    status: "running",
    stage: "图像任务已提交，等待生成结果",
    progress: 15,
    upstreamTaskId: params.requestId,
    metadata: {
      ...buildGeminiGatewayTrace(imageInputs),
      recoverable_task: recoverableTask,
      gateway_status: "submitted",
    },
  })

  fireAndForget("Gemini Image Task", runGeminiImageGatewayTask(params))

  console.log("[Gemini Image Task] persisted", {
    taskId: params.requestId,
    promptLength: params.query.length,
    requestId: params.requestId,
    traceId: params.traceId,
  })

  return params.requestId
}

async function startImageGatewayTask(params: {
  query: string
  inputs: unknown
  userId: string
  requestId: string
  traceId: string
}) {
  const gatewayToken = process.env.DIFY_IMAGE_GATEWAY_TOKEN || ""
  const response = await internalDifyFetch(`${IMAGE_GATEWAY_URL}/api/image/tasks`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(gatewayToken
        ? {
            "x-gateway-token": gatewayToken,
            Authorization: `Bearer ${gatewayToken}`,
          }
        : {}),
    },
    body: JSON.stringify({
      ...buildImageGatewayPayload(params.query, params.inputs),
      user_id: params.userId,
    }),
  })

  const payload = await response.json().catch(() => ({}))
  const taskId = typeof payload?.task_id === "string" ? payload.task_id : ""

  if (!response.ok || !taskId) {
    const message = typeof payload?.message === "string"
      ? payload.message
      : typeof payload?.error === "string"
        ? payload.error
        : "图片任务提交失败"
    throw new Error(message)
  }

  await updateTaskRun(params.requestId, {
    status: "running",
    stage: "图片任务已提交，等待生成结果",
    progress: 15,
    upstreamTaskId: taskId,
    metadata: {
      image_task_id: taskId,
      gateway_status: response.status,
    },
  })

  console.log("[GPT Image Task] persisted", {
    taskId,
    promptLength: params.query.length,
    requestId: params.requestId,
    traceId: params.traceId,
  })

  return taskId
}

async function startManagedImageTask(params: {
  query: string
  inputs: unknown
  requestId: string
  traceId: string
}) {
  const imageInputs = buildGptImageV11Inputs(params.inputs)
  const isEditMode = imageInputs.mode === "image_edit"
  const gatewayPath = isEditMode ? "/v1/images/edits" : "/v1/images/generations"
  let gatewaySize = normalizeVivaApiImageSize(imageInputs)
  let editSourceMetadata: VivaApiEditSourceMetadata[] = []
  let vivaApiAttempt = 1
  let activeGateway: ImageGatewayCandidate | null = null

  await updateTaskRun(params.requestId, {
    status: "running",
    stage: "图像任务已提交，等待生成结果",
    progress: 15,
    upstreamTaskId: params.requestId,
    metadata: {
      provider: "managed_image_gateway",
      gateway_status: "submitted",
      gateway_path: gatewayPath,
      gateway_size: gatewaySize,
      gateway_name: null,
      mode: imageInputs.mode,
      source_image_width: imageInputs.source_image_width,
      source_image_height: imageInputs.source_image_height,
    },
  })

  fireAndForget("Managed Image Task", (async () => {
    const startedAt = Date.now()
    const gatewayCandidates = getImageGatewayCandidates()
    const timeout = createTimeoutSignal(GPT_IMAGE_GATEWAY_TIMEOUT_MS)

    try {
      if (gatewayCandidates.length === 0) throw new Error("VIVAAPI_IMAGE_GATEWAY_MISSING")

      let submission: Awaited<ReturnType<typeof submitVivaApiImageRequest>> | null = null
      for (const [candidateIndex, gateway] of gatewayCandidates.entries()) {
        activeGateway = gateway
        const nextSubmission = await submitVivaApiImageRequest({
          query: params.query,
          inputs: params.inputs,
          isEditMode,
          gateway,
          gatewayPath,
          signal: timeout.signal,
          attempt: vivaApiAttempt,
        })
        submission = nextSubmission
        if (
          candidateIndex < gatewayCandidates.length - 1 &&
          shouldFailoverVivaApiImageResponse(nextSubmission.response, nextSubmission.storedResult)
        ) {
          await updateTaskRun(params.requestId, {
            status: "running",
            stage: "图片服务主通道不可用，正在切换备用通道",
            progress: 35,
            upstreamTaskId: params.requestId,
            metadata: {
              provider: "managed_image_gateway",
              elapsed_ms: Date.now() - startedAt,
              gateway_status: "failover",
              gateway_path: gatewayPath,
              gateway_size: nextSubmission.gatewaySize,
              gateway_name: gateway.name,
              gateway_model: gateway.model,
              provider_status: nextSubmission.response.status,
              mode: imageInputs.mode,
              source_image_width: imageInputs.source_image_width,
              source_image_height: imageInputs.source_image_height,
              edit_sources: nextSubmission.editSourceMetadata,
              attempt: vivaApiAttempt,
            },
          })
          continue
        }
        break
      }

      if (!submission || !activeGateway) throw new Error("VIVAAPI_IMAGE_GATEWAY_UNAVAILABLE")
      editSourceMetadata = submission.editSourceMetadata
      gatewaySize = submission.gatewaySize

      if (isEditMode && shouldRetryVivaApiImageResponse(submission.response, submission.storedResult, vivaApiAttempt)) {
        vivaApiAttempt += 1
        await updateTaskRun(params.requestId, {
          status: "running",
          stage: "图片编辑服务返回临时错误，正在自动重试",
          progress: 45,
          upstreamTaskId: params.requestId,
          metadata: {
            provider: "managed_image_gateway",
            elapsed_ms: Date.now() - startedAt,
            gateway_status: "retrying",
            gateway_path: gatewayPath,
            gateway_size: gatewaySize,
            gateway_name: activeGateway.name,
            gateway_model: activeGateway.model,
            mode: imageInputs.mode,
            source_image_width: imageInputs.source_image_width,
            source_image_height: imageInputs.source_image_height,
            attempt: vivaApiAttempt,
            previous_status: submission.response.status,
            edit_sources: editSourceMetadata,
          },
        })
        submission = await submitVivaApiImageRequest({
          query: params.query,
          inputs: params.inputs,
          isEditMode,
          gateway: activeGateway,
          gatewayPath,
          signal: timeout.signal,
          attempt: vivaApiAttempt,
        })
        editSourceMetadata = submission.editSourceMetadata
        gatewaySize = submission.gatewaySize
      }

      const { response, storedResult, wrappedResponse, wrappedPayload } = submission

      if (!response.ok || !wrappedResponse.ok) {
        await updateTaskRun(params.requestId, {
          status: "failed",
          stage: "图片生成失败",
          progress: 100,
          upstreamTaskId: params.requestId,
          errorMessage: typeof wrappedPayload?.error === "string" ? wrappedPayload.error : "图片服务请求失败",
          errorCode: typeof wrappedPayload?.code === "string" ? wrappedPayload.code : `VIVAAPI_IMAGE_${response.status || wrappedResponse.status}`,
          sanitizedError: sanitizeForTrace(storedResult) as Record<string, unknown>,
          metadata: {
            provider: "managed_image_gateway",
            elapsed_ms: Date.now() - startedAt,
            gateway_status: "failed",
            gateway_path: gatewayPath,
            gateway_size: gatewaySize,
            gateway_name: activeGateway.name,
            gateway_model: activeGateway.model,
            mode: imageInputs.mode,
            source_image_width: imageInputs.source_image_width,
            source_image_height: imageInputs.source_image_height,
            edit_sources: editSourceMetadata,
            attempt: vivaApiAttempt,
            provider_status: response.status,
            result: sanitizeForTrace(storedResult),
          },
        })
        return
      }

      await updateTaskRun(params.requestId, {
        status: "succeeded",
        stage: "图片生成完成",
        progress: 100,
        upstreamTaskId: params.requestId,
        artifacts: extractArtifactsFromUnknown(wrappedPayload),
        metadata: {
          provider: "managed_image_gateway",
          elapsed_ms: Date.now() - startedAt,
          gateway_status: "succeeded",
          gateway_path: gatewayPath,
          gateway_size: gatewaySize,
          gateway_name: activeGateway.name,
          gateway_model: activeGateway.model,
          mode: imageInputs.mode,
          source_image_width: imageInputs.source_image_width,
          source_image_height: imageInputs.source_image_height,
          edit_sources: editSourceMetadata,
          attempt: vivaApiAttempt,
          result: sanitizeForTrace(storedResult),
        },
      })
    } catch (error) {
      const err = error instanceof Error ? error : null
      await updateTaskRun(params.requestId, {
        status: err?.name === "AbortError" ? "timeout" : "failed",
        stage: err?.name === "AbortError" ? "图片生成超时" : "图片生成失败",
        progress: 100,
        upstreamTaskId: params.requestId,
        errorMessage: err?.name === "AbortError" ? "图片生成等待超时，请降低尺寸或质量后重试" : "图片服务暂时不可用，请稍后重试",
        errorCode: err?.name === "AbortError" ? "IMAGE_GATEWAY_TIMEOUT" : "IMAGE_GATEWAY_UNAVAILABLE",
        sanitizedError: sanitizeForTrace({ message: err?.message || String(error) }) as Record<string, unknown>,
        metadata: {
          provider: "managed_image_gateway",
          elapsed_ms: Date.now() - startedAt,
          gateway_status: err?.name === "AbortError" ? "timeout" : "failed",
          gateway_path: gatewayPath,
          gateway_size: gatewaySize,
          mode: imageInputs.mode,
          source_image_width: imageInputs.source_image_width,
          source_image_height: imageInputs.source_image_height,
          edit_sources: editSourceMetadata,
          attempt: vivaApiAttempt,
        },
      })
    } finally {
      timeout.clear()
    }
  })())

  console.log("[Managed Image Task] persisted", {
    taskId: params.requestId,
    promptLength: params.query.length,
    requestId: params.requestId,
    traceId: params.traceId,
  })

  return params.requestId
}

export async function GET(request: NextRequest) {
  const taskId = request.nextUrl.searchParams.get("imageTaskId")
  if (!taskId) {
    return Response.json({ error: "缺少图片任务 ID", code: sanitizePublicAiErrorCode("IMAGE_TASK_ID_MISSING") }, { status: 400 })
  }

  const auth = await requireUser(request)
  if (auth.response) return auth.response
  const userId = auth.user!.id
  const requestId = request.nextUrl.searchParams.get("requestId") || request.headers.get("X-Request-Id")
  if (!requestId) {
    return Response.json({ error: "未授权访问，请先登录", code: sanitizePublicAiErrorCode("UNAUTHORIZED") }, { status: 401 })
  }
  const pollToken = request.nextUrl.searchParams.get("pollToken") || request.headers.get("X-Image-Task-Poll-Token")

  const { data: taskOwner, error: taskOwnerError } = await getSupabaseAdmin()
    .from("ai_task_runs")
    .select("id,user_id,upstream_task_id,status,created_at")
    .eq("id", requestId)
    .eq("user_id", userId)
    .maybeSingle()

  if (taskOwnerError) {
    console.error("[GPT Image Task] 权限校验失败:", taskOwnerError)
    return Response.json({ error: "图片任务权限校验失败", code: sanitizePublicAiErrorCode("IMAGE_TASK_OWNER_LOOKUP_FAILED") }, { status: 500 })
  }

  if (!taskOwner || (taskOwner.upstream_task_id && taskOwner.upstream_task_id !== taskId)) {
    const tokenAuthorized = verifyImageTaskPollToken(pollToken, { requestId, taskId, userId })
    if (!tokenAuthorized) {
      console.warn("[GPT Image Task] 用户无权查询图片任务", {
        requestId,
        taskId,
        hasOwner: Boolean(taskOwner),
        hasPollToken: Boolean(pollToken),
      })
      return Response.json({ error: "无权访问该图片任务", code: sanitizePublicAiErrorCode("IMAGE_TASK_FORBIDDEN") }, { status: 403 })
    }
    console.warn("[GPT Image Task] owner 记录暂未匹配，已使用签名轮询凭证继续查询", {
      requestId,
      taskId,
      hasOwner: Boolean(taskOwner),
    })
  }

  const createdAtMs = taskOwner?.created_at ? new Date(taskOwner.created_at).getTime() : NaN
  const taskAgeMs = Number.isFinite(createdAtMs) ? Date.now() - createdAtMs : 0

  if (taskId === requestId) {
    const { data: storedTask, error: storedTaskError } = await getSupabaseAdmin()
      .from("ai_task_runs")
      .select("id,status,stage,progress,metadata,error_message,error_code,created_at,updated_at,upstream_task_id")
      .eq("id", requestId)
      .eq("user_id", userId)
      .maybeSingle()

    if (storedTaskError) {
      console.error("[GPT Image Task] 查询异步图片任务失败:", storedTaskError.message)
      return Response.json({ error: "图片任务查询失败", code: sanitizePublicAiErrorCode("IMAGE_TASK_LOOKUP_FAILED") }, { status: 500 })
    }

    const metadata = storedTask?.metadata && typeof storedTask.metadata === "object"
      ? storedTask.metadata as Record<string, unknown>
      : {}
    const result = metadata.result

    if (storedTask?.status === "succeeded" && result) {
      const wrappedResponse = createProviderTaskResponseFromStoredResult(result)
      const wrappedPayload = await wrappedResponse.json().catch(() => ({}))
      return Response.json({
        status: "succeeded",
        taskId,
        requestId,
        elapsedMs: typeof metadata.elapsed_ms === "number" ? metadata.elapsed_ms : taskAgeMs,
        result: wrappedPayload,
      })
    }

    if (storedTask?.status === "failed" || storedTask?.status === "timeout") {
      const shouldRefund = metadata.refund_status === undefined
      const refund = shouldRefund
        ? await refundImageTaskCredits({
            userId,
            requestId,
            reason: storedTask.error_message || "图片生成失败",
            errorCode: storedTask.error_code || "IMAGE_TASK_FAILED",
          })
        : null

      if (refund) {
        await updateTaskRun(requestId, {
          status: "failed",
          metadata: {
            ...metadata,
            refund_status: refund.status,
            refund_amount: refund.amount || 0,
            refund_reference_id: refund.refundReferenceId || null,
          },
        })
      }

      return Response.json({
        status: "failed",
        taskId,
        requestId,
        elapsedMs: typeof metadata.elapsed_ms === "number" ? metadata.elapsed_ms : taskAgeMs,
        error: storedTask.error_message || "图片生成失败",
        code: sanitizePublicAiErrorCode(storedTask.error_code || "IMAGE_TASK_FAILED"),
        refund,
      })
    }

    if (taskAgeMs > GPT_IMAGE_ASYNC_TASK_MAX_AGE_MS) {
      const refund = await refundImageTaskCredits({
        userId,
        requestId,
        reason: "图片异步任务轮询超时",
        errorCode: "IMAGE_TASK_POLL_TIMEOUT",
      })
      await updateTaskRun(requestId, {
        status: "timeout",
        stage: "图片任务超时，已自动退回积分",
        progress: 100,
        upstreamTaskId: taskId,
        errorMessage: "图片任务长时间未完成，系统已自动结束并尝试退回积分",
        errorCode: "IMAGE_TASK_POLL_TIMEOUT",
        metadata: {
          ...metadata,
          elapsed_ms: taskAgeMs,
          gateway_status: "timeout",
          refund_status: refund.status,
          refund_amount: refund.amount || 0,
          refund_reference_id: refund.refundReferenceId || null,
        },
      })
      return Response.json({
        status: "failed",
        taskId,
        requestId,
        elapsedMs: taskAgeMs,
        error: "图片任务超时，已自动退回积分",
        code: sanitizePublicAiErrorCode("IMAGE_TASK_POLL_TIMEOUT"),
        refund,
      })
    }

    const provider = typeof metadata.provider === "string" ? metadata.provider : ""
    const gatewayStatus = typeof metadata.gateway_status === "string" ? metadata.gateway_status : ""
    const taskCreatedBeforeThisProcess = Number.isFinite(createdAtMs) && createdAtMs < SERVER_STARTED_AT_MS
    if (
      (provider === "managed_image_gateway" || provider === "moonapix") &&
      gatewayStatus === "submitted" &&
      taskCreatedBeforeThisProcess &&
      recoverGeminiImageGatewayTask({
        requestId,
        userId,
        traceId: typeof metadata.trace_id === "string" ? metadata.trace_id : null,
        metadata,
      })
    ) {
      return Response.json({
        status: "running",
        taskId,
        requestId,
        elapsedMs: taskAgeMs,
        stage: "图像任务恢复中，正在重新检查生成结果",
        progress: Math.max(typeof storedTask?.progress === "number" ? storedTask.progress : 35, 35),
      })
    }

    return Response.json({
      status: "running",
      taskId,
      requestId,
      elapsedMs: taskAgeMs,
      stage: storedTask?.stage || "图片正在生成",
      progress: typeof storedTask?.progress === "number" ? storedTask.progress : 55,
    })
  }

  const gatewayToken = process.env.DIFY_IMAGE_GATEWAY_TOKEN || ""
  const response = await internalDifyFetch(`${IMAGE_GATEWAY_URL}/api/image/tasks/${encodeURIComponent(taskId)}`, {
    headers: {
      ...(gatewayToken
        ? {
            "x-gateway-token": gatewayToken,
            Authorization: `Bearer ${gatewayToken}`,
          }
        : {}),
    },
  })
  const task = await response.json().catch(() => ({}))

  if (!response.ok || task?.code === "task_not_found") {
    const refund = await refundImageTaskCredits({
      userId,
      requestId,
      reason: "图片任务不存在或已过期",
      errorCode: "IMAGE_TASK_NOT_FOUND",
      statusCode: response.status || 404,
    })
    if (requestId) {
      await updateTaskRun(requestId, {
        status: "failed",
        stage: "图片任务不存在或已过期",
        progress: 100,
        upstreamTaskId: taskId,
        errorMessage: "图片任务不存在或已过期",
        errorCode: "IMAGE_TASK_NOT_FOUND",
        sanitizedError: sanitizeForTrace(task) as Record<string, unknown>,
        metadata: {
          refund_status: refund.status,
          refund_amount: refund.amount || 0,
          refund_reference_id: refund.refundReferenceId || null,
        },
      })
    }
    return Response.json({
      status: "failed",
      error: "图片任务不存在或已过期",
      code: sanitizePublicAiErrorCode("IMAGE_TASK_NOT_FOUND"),
      requestId,
      refund,
    })
  }

  const elapsedMs = typeof task?.elapsed_ms === "number" ? task.elapsed_ms : 0

  if (task?.status === "succeeded") {
    const wrappedResponse = createImageGatewayResponse(task.result)
    const wrappedPayload = await wrappedResponse.json().catch(() => ({}))
    if (requestId) {
      await updateTaskRun(requestId, {
        status: "succeeded",
        stage: "图片生成完成",
        progress: 100,
        upstreamTaskId: taskId,
        artifacts: extractArtifactsFromUnknown(wrappedPayload),
        metadata: {
          elapsed_ms: elapsedMs,
          gateway_status: task?.status,
        },
      })
    }
    return Response.json({
      status: "succeeded",
      taskId,
      requestId,
      elapsedMs,
      result: wrappedPayload,
    })
  }

  if (task?.status === "failed") {
    const errorMessage = typeof task?.error === "string" ? task.error : "图片服务请求失败"
    const statusCode = typeof task?.status_code === "number" && task.status_code >= 400 ? task.status_code : 502
    const refund = await refundImageTaskCredits({
      userId,
      requestId,
      reason: errorMessage,
      errorCode: "IMAGE_TASK_FAILED",
      statusCode,
    })
    if (requestId) {
      await updateTaskRun(requestId, {
        status: "failed",
        stage: "图片生成失败",
        progress: 100,
        upstreamTaskId: taskId,
        errorMessage,
        errorCode: "IMAGE_TASK_FAILED",
        sanitizedError: sanitizeForTrace(task?.error_payload || task) as Record<string, unknown>,
        metadata: {
          elapsed_ms: elapsedMs,
          gateway_status: task?.status,
          status_code: statusCode,
          refund_status: refund.status,
          refund_amount: refund.amount || 0,
          refund_reference_id: refund.refundReferenceId || null,
        },
      })
    }
    return Response.json({
      status: "failed",
      taskId,
      requestId,
      elapsedMs,
      error: errorMessage,
      code: sanitizePublicAiErrorCode("IMAGE_TASK_FAILED"),
      refund,
    })
  }

  if ((taskOwner?.status === "queued" || taskOwner?.status === "running") && taskAgeMs > GPT_IMAGE_ASYNC_TASK_MAX_AGE_MS) {
    const refund = await refundImageTaskCredits({
      userId,
      requestId,
      reason: "图片异步任务轮询超时",
      errorCode: "IMAGE_TASK_POLL_TIMEOUT",
    })
    await updateTaskRun(requestId, {
      status: "timeout",
      stage: "图片任务超时，已自动退回积分",
      progress: 100,
      upstreamTaskId: taskId,
      errorMessage: "图片任务长时间未完成，系统已自动结束并尝试退回积分",
      errorCode: "IMAGE_TASK_POLL_TIMEOUT",
      metadata: {
        elapsed_ms: taskAgeMs,
        gateway_status: task?.status || "timeout",
        refund_status: refund.status,
        refund_amount: refund.amount || 0,
        refund_reference_id: refund.refundReferenceId || null,
      },
    })
    return Response.json({
      status: "failed",
      taskId,
      requestId,
      elapsedMs: taskAgeMs,
      error: "图片任务超时，已自动退回积分",
      code: sanitizePublicAiErrorCode("IMAGE_TASK_POLL_TIMEOUT"),
      refund,
    })
  }

  if (requestId) {
    await updateTaskRun(requestId, {
      status: "running",
      stage: task?.status === "queued" ? "图片任务排队中" : "图片正在生成",
      progress: task?.status === "queued" ? 25 : 55,
      upstreamTaskId: taskId,
      metadata: {
        elapsed_ms: elapsedMs,
        gateway_status: task?.status || "running",
      },
    })
  }

  return Response.json({
    status: task?.status === "queued" ? "running" : "running",
    taskId,
    requestId,
    elapsedMs,
  })
}

async function pollWorkflowRunDetail(params: {
  workflowRunId: string
  baseUrl: string
  credential: string
  maxWaitMs?: number
  pollIntervalMs?: number
}) {
  const {
    workflowRunId,
    baseUrl,
    credential,
    maxWaitMs = 180_000,
    pollIntervalMs = 2_000,
  } = params

  const deadline = Date.now() + maxWaitMs
  let lastPayload: Record<string, unknown> | null = null

  while (Date.now() < deadline) {
    const detailResponse = await internalDifyFetch(`${baseUrl}/workflows/run/${workflowRunId}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${credential}`,
      },
      cache: "no-store",
    })

    if (!detailResponse.ok) {
      const errorText = await detailResponse.text()
      console.warn(`⚠️ [GPT Image 2] 查询工作流详情失败 status=${detailResponse.status} body=${errorText.slice(0, 200)}`)
    } else {
      const detail = await detailResponse.json()
      lastPayload = detail

      const status = typeof detail?.status === "string" ? detail.status : "unknown"
      const imageCount = extractWorkflowImageUrls(detail?.outputs).length

      console.log(`🔄 [GPT Image 2] 轮询工作流详情 status=${status} images=${imageCount}`)

      if (imageCount > 0 || isWorkflowTerminalStatus(status)) {
        return detail
      }
    }

    await sleep(pollIntervalMs)
  }

  console.warn(`⏰ [GPT Image 2] 轮询工作流详情超时 workflow_run_id=${workflowRunId}`)
  return lastPayload
}

export async function POST(request: NextRequest) {
  try {
    const apiStartedAt = nowMs()
    assertSecureTlsConfiguration()

    // IP 限流：30次/分钟
    const { getClientIP, checkIpRateLimit, createRateLimitResponse } = await import('@/lib/rate-limit')
    const ip = getClientIP(request)
    const limitResult = checkIpRateLimit(ip, 30)
    if (!limitResult.allowed) {
      return createRateLimitResponse(limitResult.retryAfter!)
    }
    const auth = await requireUser(request)
    if (auth.response) return auth.response
    
    const body = await request.json()
    const { query, conversation_id, fileIds, fileAttachments, inputs, model: requestedModel, imageSize, async_image_task, sessionId, messageId } = body
    const model = !requestedModel || requestedModel === "general-chat" ? "gpt-5" : requestedModel
    const workflowSkillId = isWorkflowSkillAgent(body.workflowSkillId) ? body.workflowSkillId : null
    const difyFileIds = Array.isArray(fileIds)
      ? fileIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : []
    const difyFiles = buildDifyLocalFileObjects(difyFileIds, fileAttachments)
    const fileUrls = pickUrlStrings(body.fileUrls)
    const hasRequestAttachments = difyFileIds.length > 0 || fileUrls.length > 0
      || (Array.isArray(fileAttachments) && fileAttachments.length > 0)
    // This matches the Dify grading workflow's pasted-essay branch.
    const pastedEssay = model === "standard" && !workflowSkillId && !hasRequestAttachments && typeof query === "string"
      && query.trim().length > 150
      ? query.trim()
      : ""
    const shouldBufferEssayCorrection = model === "standard" && (hasRequestAttachments || Boolean(pastedEssay))
    const essayLengthGoal = model === "standard" && !workflowSkillId && typeof query === "string"
      ? parseEssayLengthGoal(query) : null
    // A short follow-up can request a rewrite without asking for a new scored report.
    const holdEssayAnswer = shouldBufferEssayCorrection || !!essayLengthGoal
    const difyFailurePublicMessage = model === "standard"
      ? "作文批改服务暂时不可用，请稍后重试。本次未扣费。"
      : "服务暂时不可用，请稍后重试。本次未扣费。"

    const modelPrefix = workflowSkillId || model
    const requestedModelType = model as ModelType
    const configuredMaxOutputTokens = getMaxOutputTokensForModel(requestedModelType)
    const isAllInOneAgent = model === ALL_IN_ONE_AGENT_MODEL || model === SUPER_ALL_IN_ONE_AGENT_MODEL
    const effectiveQuery = query || "你好"
    const shouldBufferWorkflowSkill = model === "ai-writing-paper" || Boolean(workflowSkillId)
    let effectiveConvId = normalizeDifyConversationId(conversation_id, modelPrefix)
    
    console.log(`🔍 [Dify-Chat] 接收请求: model=${model || "general-chat"} workflowSkill=${workflowSkillId || "none"} files=${difyFileIds.length} urls=${fileUrls.length}`)
    
    const userId = auth.user!.id
    const verifiedEssayOcr = shouldBufferEssayCorrection
      ? getVerifiedEssayOcrTextFromAttachments({
          userId,
          fileIds: difyFileIds,
          fileAttachments,
        })
      : null
    const creditAccount = await ensureCreditAccount(getSupabaseAdmin(), userId)
    const entitlement = await getUserEntitlementSummary(userId, {
      email: auth.user!.email || null,
      phone: auth.user!.phone || null,
      metadata: auth.user!.metadata || null,
    })
    const realCreditUserId = creditAccount.credit_user_id
    if (model === "open-claw" && !isConfiguredAdminUser(userId)) {
      const guard = evaluateOpenClawRuntimeRequest({ query: effectiveQuery, inputs })
      if (!guard.allowed) {
        console.warn(`[OpenClaw Guard] blocked user=${userId} code=${guard.code} matched=${guard.matched}`)
        return new Response(
          JSON.stringify({
            error: guard.message,
            code: sanitizePublicAiErrorCode(guard.code),
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        )
      }
    }

    const isGptImageGatewayRequest = isGptImageGatewayModel(model)
    const isGeminiImageGatewayRequest = isGeminiImageGatewayModel(model)
    const isDirectImageGatewayRequest = isGptImageGatewayRequest || isGeminiImageGatewayRequest
    const requestId = request.headers.get("X-Request-Id") || body.requestId || createRequestId(isDirectImageGatewayRequest ? "img" : "chat")
    let legacyServiceUser: string | null = null
    const difyServiceUser = buildDifyServiceUser({
      model,
      userId,
      sessionId,
      conversationId: conversation_id,
    })
    logPerf(requestId, "api_enter", apiStartedAt, { model: model || "general-chat" })
    logPerf(requestId, "auth_done", apiStartedAt)
    const taskKind = isDirectImageGatewayRequest ? "image" : model === "open-claw" ? "openclaw" : isAllInOneAgent ? "workflow" : "dify"
    if (hasGptImageModelInput(inputs) && !isDirectImageGatewayRequest) {
      console.warn(`🚫 [媒体权限] 图片模型请求顶层 model 不匹配，拒绝绕过媒体计费: model=${model || "empty"}`)
      return new Response(
        JSON.stringify({
          error: "图片生成请求参数无效",
          message: "图片生成必须通过图片工作台提交，不能伪装为普通文本请求。",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      )
    }

    const geminiImageInputsForBilling = isGeminiImageGatewayRequest ? buildGeminiImageGatewayInputs(inputs) : null
    const imageInputsForBilling = isGptImageGatewayRequest ? buildGptImageV11Inputs(inputs) : null
    const billingModelType = imageInputsForBilling?.model as ModelType | undefined
    const createTaskRunInput = {
      userId,
      sessionId: typeof sessionId === "string" ? sessionId : null,
      messageId: typeof messageId === "string" ? messageId : null,
      model: model || "general-chat",
      kind: taskKind,
      requestId,
      stage: "请求已接收",
      metadata: {
        file_count: difyFileIds.length,
        file_url_count: fileUrls.length,
        prompt_length: typeof query === "string" ? query.length : 0,
        max_output_tokens: configuredMaxOutputTokens,
        async_image_task: async_image_task === true,
      },
    }
    const usesPersistedTaskRun = isDirectImageGatewayRequest && async_image_task === true
    const taskRun = usesPersistedTaskRun
      ? await createTaskRun(createTaskRunInput)
      : {
          id: requestId,
          requestId,
          traceId: createTraceId(requestId),
          persisted: false,
        }
    const taskRunCreatePromise = usesPersistedTaskRun
      ? Promise.resolve(taskRun)
      : createTaskRun(createTaskRunInput)
    if (!usesPersistedTaskRun) {
      fireAndForget("AI Task Trace create", taskRunCreatePromise)
    }
    let clientAborted = request.signal.aborted
    let essayFallbackAttempted = false
    let essayFallbackUsed = false
    let essayFallbackReason: string | null = null
    let essayFallbackProvider: string | null = null
    let essayFallbackModel: string | null = null
    let essayFallbackPromptVersion: string | null = null
    const essayFallbackAbortController = new AbortController()
    const essayFallbackRunner = createEssayGradeFallbackRunner({
      verifiedOcr: verifiedEssayOcr,
      pastedEssay: pastedEssay.length < MAX_ESSAY_OCR_TEXT_LENGTH ? pastedEssay : undefined,
      requestId: taskRun.requestId,
      signal: essayFallbackAbortController.signal,
    })
    const initialTaskMetadata = createTaskRunInput.metadata
    const settlePreflightFailure = async (input: {
      stage: string
      errorMessage: string
      errorCode: string
      metadata?: Record<string, unknown>
    }) => {
      if (!usesPersistedTaskRun) {
        await taskRunCreatePromise.catch((error) => {
          console.warn("[AI Task Trace] create before preflight failure failed:", error instanceof Error ? error.message : String(error))
        })
      }
      await updateTaskRun(taskRun.id, {
        status: "failed",
        stage: input.stage,
        progress: 100,
        errorMessage: input.errorMessage,
        errorCode: input.errorCode,
        metadata: {
          ...initialTaskMetadata,
          failure_phase: "preflight",
          ...input.metadata,
        },
      })
    }

    const createEarlyEssayFallbackResponse = async (reason: string): Promise<Response | null> => {
      if (!shouldBufferEssayCorrection || clientAborted) return null

      const attempt = essayFallbackRunner.attempt(reason)
      const fallbackState = essayFallbackRunner.getState()
      essayFallbackAttempted = fallbackState.attempted
      essayFallbackReason = fallbackState.reason
      const result = await attempt
      if (!result || clientAborted) return null

      const report = result.provider === "local" ? result.markdownReport : await finalizeEssayDraft(
        result.markdownReport, essayLengthGoal, essayFallbackAbortController.signal,
      )
      if (clientAborted) return null
      essayFallbackUsed = true
      essayFallbackProvider = result.provider
      essayFallbackModel = result.model
      essayFallbackPromptVersion = result.promptVersion
      const stage = result.provider === "local" ? "本地初步分析完成，未评分" : "备用作文批改完成"
      fireAndForget(
        "AI Task Trace early essay fallback",
        taskRunCreatePromise
          .catch((error) => {
            console.warn("[Essay Fallback] task trace creation failed:", error instanceof Error ? error.message : String(error))
          })
          .then(() => withTimeout(
            updateTaskRun(taskRun.id, {
              status: "succeeded",
              stage,
              progress: 100,
              artifacts: extractArtifactsFromText(report),
              nodeEvents: [],
              metadata: {
                ...initialTaskMetadata,
                response_length: report.length,
                has_received_content: true,
                essay_fallback_attempted: true,
                essay_fallback_used: true,
                essay_fallback_reason: reason,
                essay_fallback_provider: result.provider,
                essay_fallback_model: result.model,
                essay_fallback_prompt_version: result.promptVersion,
                charged_credits: 0,
              },
            }),
            TASK_TRACE_FINALIZE_TIMEOUT_MS,
            "dify-chat.early-essay-fallback-trace",
          )),
      )

      const responseBody = new ReadableStream<Uint8Array>({
        start(controller) {
          enqueueSseStatus(controller, { stage, progress: 100 })
          enqueueSseAnswer(controller, report)
          enqueueSseEvent(controller, {
            event: "message_end",
            metadata: {
              essay_fallback_used: true,
              essay_fallback_provider: result.provider,
              charged_credits: 0,
            },
          })
          controller.close()
        },
      })

      return new Response(responseBody, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no",
          "Content-Encoding": "none",
          "X-Request-Id": taskRun.requestId,
        },
      })
    }

    if (typeof sessionId === "string" && sessionId.trim()) {
      let { data: sessionOwner, error: sessionOwnerError } = await getSupabaseAdmin()
        .from("chat_sessions")
        .select("user_id,ai_model,dify_conversation_id")
        .eq("id", sessionId)
        .maybeSingle()

      if (sessionOwnerError?.code === "42703") {
        const fallback = await getSupabaseAdmin().from("chat_sessions")
          .select("user_id,ai_model").eq("id", sessionId).maybeSingle()
        sessionOwner = fallback.data ? { ...fallback.data, dify_conversation_id: null } : null
        sessionOwnerError = fallback.error
      }
      if (sessionOwnerError) {
        console.error("[Dify-Chat] 会话 owner 校验失败:", sessionOwnerError.message)
        await settlePreflightFailure({
          stage: "会话权限校验失败",
          errorMessage: "会话权限校验失败",
          errorCode: "CHAT_SESSION_OWNER_LOOKUP_FAILED",
          metadata: { session_id: sessionId },
        })
        return Response.json({ error: "会话权限校验失败", code: sanitizePublicAiErrorCode("CHAT_SESSION_OWNER_LOOKUP_FAILED") }, { status: 500 })
      }

      if (sessionOwner && !(await ownsHistoryRecord(userId, sessionOwner.user_id, getSupabaseAdmin()))) {
        console.warn(`🚫 [Dify-Chat] 会话越权访问被拦截: requestId=${requestId}`)
        await settlePreflightFailure({
          stage: "无权访问该会话",
          errorMessage: "无权访问该会话",
          errorCode: "CHAT_SESSION_FORBIDDEN",
          metadata: { session_id: sessionId },
        })
        return Response.json({ error: "无权访问该会话", code: sanitizePublicAiErrorCode("CHAT_SESSION_FORBIDDEN") }, { status: 403 })
      }
      if (sessionOwner && sessionOwner.user_id !== userId && effectiveConvId && !isDirectImageGatewayRequest && !WORKFLOW_MODELS.has(model || "")) {
        const storedId = normalizeDifyConversationId(sessionOwner.dify_conversation_id, modelPrefix)
        if (storedId !== effectiveConvId || sessionOwner.ai_model !== model) {
          const message = "历史会话与当前应用不匹配，请重新打开原对话。"
          await settlePreflightFailure({ stage: message, errorMessage: message, errorCode: "CHAT_SESSION_FORBIDDEN" })
          return Response.json({ error: message }, { status: 409 })
        }
        legacyServiceUser = buildDifyServiceUser({ model, userId: sessionOwner.user_id, sessionId, conversationId: storedId })
      }
    }

    if (workflowSkillId && difyFileIds.length > 0 && !hasCompleteDifyFileMetadata(difyFileIds, fileAttachments)) {
      const message = "附件信息已失效，请重新上传文件后再试。"
      console.warn(`🚫 [Dify-Chat] 工作流附件缺少类型信息: requestId=${requestId} files=${difyFileIds.length}`)
      await settlePreflightFailure({
        stage: "附件信息已失效",
        errorMessage: message,
        errorCode: "DIFY_FILE_METADATA_MISSING",
        metadata: { file_count: difyFileIds.length },
      })
      return Response.json({ error: message, code: "FILE_REUPLOAD_REQUIRED" }, { status: 400 })
    }

    if (workflowSkillId && difyFileIds.length > 0 && !hasCompleteWorkflowDocumentText(difyFileIds, fileAttachments)) {
      const message = "附件正文未能读取，请重新上传文件后再试。"
      console.warn(`🚫 [Dify-Chat] 工作流文档缺少正文: requestId=${requestId} files=${difyFileIds.length}`)
      await settlePreflightFailure({
        stage: "附件正文未能读取",
        errorMessage: message,
        errorCode: "DIFY_DOCUMENT_TEXT_MISSING",
        metadata: { file_count: difyFileIds.length },
      })
      return Response.json({ error: message, code: "FILE_REUPLOAD_REQUIRED" }, { status: 400 })
    }

    if (!isDirectImageGatewayRequest && !isAllInOneAgent && fileUrls.length > 0 && difyFileIds.length === 0) {
      console.warn(`🚫 [Dify-Chat] 非图片生成模型拒绝 remote_url 附件: model=${model || "general-chat"} urls=${fileUrls.length}`)
      await settlePreflightFailure({
        stage: "文件上传缺少 Dify 文件 ID",
        errorMessage: "文件上传缺少 Dify 文件 ID，请重新上传文件后再试",
        errorCode: "DIFY_FILE_ID_MISSING",
        metadata: { file_url_count: fileUrls.length },
      })
      return new Response(
        JSON.stringify({ error: "文件上传缺少 Dify 文件 ID，请重新上传文件后再试" }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      )
    }

    console.log(`🔄 [切换模型] 目标模型: ${model || "默认标准版"} | conversation=${effectiveConvId ? "reuse" : "new"}`)

    // --- 1. 钥匙分发中心 (彻底分离通道) ---
    const { credential: selectedCredential, source: keySource } = isDirectImageGatewayRequest
      ? { credential: "", source: isGptImageGatewayRequest ? "IMAGE_GATEWAY" : "GEMINI_IMAGE_GATEWAY" }
      : getDifyCredentialForModel(workflowSkillId ? "workflow-skill" : model, process.env)

    // 安全检查：防止忘配 Key
    if (!selectedCredential && !isDirectImageGatewayRequest) {
        console.error(`❌ 严重错误: 模型 ${workflowSkillId || model} 的凭据未配置！环境变量 ${keySource} 为空`);
        const message = "当前智能服务配置暂不可用，请联系管理员处理。"
        await settlePreflightFailure({
          stage: "智能服务配置缺失",
          errorMessage: message,
          errorCode: "DIFY_CREDENTIAL_MISSING",
          metadata: { key_source: keySource || null },
        })
        return new Response(JSON.stringify({ 
          error: message,
          code: sanitizePublicAiErrorCode("DIFY_CREDENTIAL_MISSING"),
        }), { 
          status: MISSING_DIFY_CREDENTIAL_STATUS,
          headers: { "Content-Type": "application/json" }
        });
    }
    if (legacyServiceUser && effectiveConvId) {
      const verified = await canResumeLegacyConversation(selectedCredential, legacyServiceUser, effectiveConvId)
      if (!verified) {
        const message = "暂时无法确认原对话，请稍后重试或新建对话。"
        await settlePreflightFailure({ stage: message, errorMessage: message, errorCode: "CHAT_SESSION_OWNER_LOOKUP_FAILED" })
        return Response.json({ error: message }, { status: 503 })
      }
    }
    // The account RPC has already resolved the billing identity and validated its balance.
    const modelType = requestedModelType
    const currentCredits = creditAccount.credits

    const estimatedMinCost = imageInputsForBilling
      ? calculateGptImageGatewayCredits(imageInputsForBilling)
      : getMinimumRequiredCredits(modelType)
    logPerf(requestId, "credit_check_done", apiStartedAt, { requiredCredits: estimatedMinCost })
    
    const worksheetPosterToken = typeof body.worksheetPosterToken === "string" ? body.worksheetPosterToken : null
    const worksheetDiagnosisRequestId = typeof body.worksheetDiagnosisRequestId === "string" ? body.worksheetDiagnosisRequestId : null
    const hasVerifiedWorksheetPosterToken =
      imageInputsForBilling &&
      (billingModelType || "gpt-image-2") === "gpt-image-2" &&
      worksheetDiagnosisRequestId &&
      verifyWorksheetPosterToken(worksheetPosterToken, {
        userId,
        diagnosisRequestId: worksheetDiagnosisRequestId,
        renderPrompt: effectiveQuery,
      })
    if (imageInputsForBilling && (billingModelType || "gpt-image-2") === "gpt-image-2") {
      const { data: userProfile } = await getSupabaseAdmin()
        .from("user_profiles")
        .select("email")
        .eq("user_id", userId)
        .maybeSingle()
      const membershipStatus = await resolveActiveMembershipStatus(getSupabaseAdmin(), userId, {
        email: auth.user!.email,
        phone: auth.user!.phone,
      })

      if (!hasVerifiedWorksheetPosterToken && !canUseImage2({
        user_id: userId,
        email: typeof userProfile?.email === "string" ? userProfile.email : auth.user!.email,
        membership_status: membershipStatus,
      })) {
        console.warn(`🚫 [媒体权限] 用户无订阅/白名单权限，不能使用 ${billingModelType || "gpt-image-2"}`)
        await settlePreflightFailure({
          stage: "图像权限校验失败",
          errorMessage: "当前账号暂时无法使用该图像能力，请重新登录后再试。",
          errorCode: "IMAGE2_ACCESS_DENIED",
          metadata: {
            billing_model: billingModelType || "gpt-image-2",
            has_worksheet_poster_token: hasVerifiedWorksheetPosterToken,
          },
        })
        return new Response(
          JSON.stringify({
            error: "当前账号暂时无法使用该图像能力，请重新登录后再试。",
            message: "当前账号暂时无法使用该图像能力，请重新登录后再试。",
            code: sanitizePublicAiErrorCode("IMAGE2_ACCESS_DENIED"),
            requiredMembership: "basic",
            action: "请先重新登录，或联系管理员确认账号权限。",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        )
      }
    }

    if (currentCredits < estimatedMinCost) {
      console.warn(`🚫 [计费] 用户积分不足: 当前 ${currentCredits}`)
      const insufficientCreditsMessage = `当前功能至少需要 ${estimatedMinCost} 积分，当前剩余 ${currentCredits} 积分。请充值或升级会员后继续使用。`
      await settlePreflightFailure({
        stage: "积分不足",
        errorMessage: insufficientCreditsMessage,
        errorCode: "INSUFFICIENT_CREDITS",
        metadata: {
          current_credits: currentCredits,
          required_credits: estimatedMinCost,
        },
      })
      return new Response(
        JSON.stringify({
          error: "当前积分不足",
          message: insufficientCreditsMessage,
          required: estimatedMinCost,
          current: currentCredits,
          action: "请充值或升级会员",
        }),
        { status: 402, headers: { "Content-Type": "application/json" } }
      )
    }
    
    console.log(`💰 [预检查] 模型: ${modelType} | 当前积分: ${currentCredits}`)

    if (isGeminiImageGatewayRequest) {
      console.log(`🎨 [Gemini Image Gateway] ${model} 使用直连 Gemini 图片网关，绕过 Dify workflow`)
      const geminiImageInputs = geminiImageInputsForBilling || buildGeminiImageGatewayInputs(inputs)

      await updateTaskRun(taskRun.id, {
        status: "running",
        stage: "图像服务生成中",
        progress: 35,
        metadata: buildGeminiGatewayTrace(geminiImageInputs),
      })

      if (async_image_task === true) {
        if (!taskRun.persisted) {
          return Response.json(
            {
              error: "图片任务记录创建失败，请稍后重试",
              code: "IMAGE_TASK_TRACE_UNAVAILABLE",
              requestId: taskRun.requestId,
            },
            { status: 503 },
          )
        }

        const taskId = await startGeminiImageGatewayTask({
          query: effectiveQuery,
          inputs,
          userId,
          realCreditUserId,
          amount: estimatedMinCost,
          modelId: model,
          requestId: taskRun.requestId,
          traceId: taskRun.traceId,
          conversationId: effectiveConvId || (typeof conversation_id === "string" ? conversation_id : null),
          messageId: typeof messageId === "string" ? messageId : null,
        })
        const pollToken = signImageTaskPollToken({ requestId: taskRun.requestId, taskId, userId })

        return Response.json(
          {
            status: "running",
            imageTaskId: taskId,
            requestId: taskRun.requestId,
            pollToken,
            message: "图像任务已提交，正在生成",
          },
          {
            headers: {
              "X-Request-Id": taskRun.requestId,
            },
          },
        )
      }

      const { response: gatewayResponse, payload: gatewayPayload } = await runGeminiImageGatewayTask({
        query: effectiveQuery,
        inputs,
        userId,
        realCreditUserId,
        amount: estimatedMinCost,
        modelId: model,
        requestId: taskRun.requestId,
        conversationId: effectiveConvId || (typeof conversation_id === "string" ? conversation_id : null),
        messageId: typeof messageId === "string" ? messageId : null,
      })

      if (!gatewayResponse.ok) {
        return Response.json({
          error: sanitizePublicAiError(
            typeof gatewayPayload?.error === "string" ? gatewayPayload.error : typeof gatewayPayload?.message === "string" ? gatewayPayload.message : "图片服务请求失败",
            "图片服务暂时不可用，请稍后重试。",
          ),
          code: sanitizePublicAiErrorCode(typeof gatewayPayload?.code === "string" ? gatewayPayload.code : `IMAGE_SERVICE_${gatewayResponse.status}`),
          requestId: taskRun.requestId,
        }, {
          status: gatewayResponse.status,
          headers: {
            "X-Request-Id": taskRun.requestId,
          },
        })
      }

      return Response.json(buildPublicImageGatewayPayload(gatewayPayload, taskRun.requestId), {
        headers: {
          "X-Request-Id": taskRun.requestId,
        },
      })
    }

    if (isGptImageGatewayRequest) {
      console.log("🎨 [GPT Image] 使用统一图片任务网关，绕过 Dify chatflow")
      const imageInputs = imageInputsForBilling || buildGptImageV11Inputs(inputs)
      const imageBillingModel = (billingModelType || "gpt-image-2") as ModelType

      await updateTaskRun(taskRun.id, {
        status: "running",
        stage: "图像服务生成中",
        progress: 35,
      })

      if (async_image_task === true) {
        const { charged } = await chargeImageGatewayCredits({
          userId,
          realCreditUserId,
          amount: estimatedMinCost,
          inputs: imageInputs,
          billingModel: imageBillingModel,
          keySource,
          requestId: taskRun.requestId,
          conversationId: effectiveConvId || (typeof conversation_id === "string" ? conversation_id : null),
          messageId: typeof messageId === "string" ? messageId : null,
        })

        if (!charged) {
          await updateTaskRun(taskRun.id, {
            status: "failed",
            stage: "图片任务提交前积分扣除失败",
            progress: 100,
            errorMessage: "积分扣除失败，本次图片任务未提交",
            errorCode: "IMAGE_CREDIT_DEDUCT_FAILED",
          })
          return Response.json({ error: "积分扣除失败，本次图片任务未提交" }, { status: 500 })
        }

        try {
          const taskId = process.env.SHENXIANG_NEW_API_IMAGE_API_KEY
            ? await startManagedImageTask({
                query: effectiveQuery,
                inputs,
                requestId: taskRun.requestId,
                traceId: taskRun.traceId,
              })
            : await startImageGatewayTask({
                query: effectiveQuery,
                inputs,
                userId,
                requestId: taskRun.requestId,
                traceId: taskRun.traceId,
              })
          const pollToken = signImageTaskPollToken({ requestId: taskRun.requestId, taskId, userId })

          return Response.json(
            {
              status: "running",
              imageTaskId: taskId,
              requestId: taskRun.requestId,
              pollToken,
              message: "图片任务已提交，正在生成。",
            },
            {
              headers: {
                "X-Request-Id": taskRun.requestId,
              },
            },
          )
        } catch (error) {
          const message = error instanceof Error ? error.message : "图片任务提交失败"
          const refund = await refundImageTaskCredits({
            userId,
            requestId: taskRun.requestId,
            reason: message,
            errorCode: "IMAGE_TASK_SUBMIT_FAILED",
            statusCode: 502,
          })

          await updateTaskRun(taskRun.id, {
            status: "failed",
            stage: "图片任务提交失败",
            progress: 100,
            errorMessage: message,
            errorCode: "IMAGE_TASK_SUBMIT_FAILED",
            metadata: {
              refund_status: refund.status,
              refund_amount: refund.amount || 0,
              refund_reference_id: refund.refundReferenceId || null,
            },
          })

          return Response.json(
            { error: message, code: "IMAGE_TASK_SUBMIT_FAILED", requestId: taskRun.requestId, refund },
            {
              status: 502,
              headers: {
                "X-Request-Id": taskRun.requestId,
              },
            },
          )
        }
      }

      const gatewayResponse = await callImageGatewayDirect(effectiveQuery, inputs)
      const gatewayPayload = await gatewayResponse.clone().json().catch(() => ({}))

      if (!gatewayResponse.ok) {
        await updateTaskRun(taskRun.id, {
          status: "failed",
          stage: "图像服务返回错误",
          progress: 100,
          errorMessage: typeof gatewayPayload?.error === "string" ? gatewayPayload.error : "图片服务请求失败",
          errorCode: typeof gatewayPayload?.code === "string" ? gatewayPayload.code : `IMAGE_GATEWAY_${gatewayResponse.status}`,
          sanitizedError: sanitizeForTrace(gatewayPayload) as Record<string, unknown>,
        })

        return Response.json({
          error: sanitizePublicAiError(
            typeof gatewayPayload?.error === "string" ? gatewayPayload.error : typeof gatewayPayload?.message === "string" ? gatewayPayload.message : "图片服务请求失败",
            "图片服务暂时不可用，请稍后重试。",
          ),
          code: sanitizePublicAiErrorCode(typeof gatewayPayload?.code === "string" ? gatewayPayload.code : `IMAGE_SERVICE_${gatewayResponse.status}`),
          requestId: taskRun.requestId,
        }, {
          status: gatewayResponse.status,
          headers: {
            "X-Request-Id": taskRun.requestId,
          },
        })
      }

      const { charged } = await chargeImageGatewayCredits({
        userId,
        realCreditUserId,
        amount: estimatedMinCost,
        inputs: imageInputs,
        billingModel: imageBillingModel,
        keySource,
        requestId: taskRun.requestId,
        conversationId: effectiveConvId || (typeof conversation_id === "string" ? conversation_id : null),
        messageId: typeof messageId === "string" ? messageId : null,
      })

      if (!charged) {
        await updateTaskRun(taskRun.id, {
          status: "failed",
          stage: "图片生成完成但积分扣除失败",
          progress: 100,
          errorMessage: "积分扣除失败，本次结果未结算",
          errorCode: "IMAGE_CREDIT_DEDUCT_FAILED",
          sanitizedError: sanitizeForTrace(gatewayPayload) as Record<string, unknown>,
        })
        return Response.json({ error: "积分扣除失败，本次结果未结算" }, { status: 500 })
      }

      await updateTaskRun(taskRun.id, {
        status: "succeeded",
        stage: "图片生成完成",
        progress: 100,
        artifacts: extractArtifactsFromUnknown(gatewayPayload),
        metadata: {
          gateway_status: gatewayResponse.status,
          charged_credits: estimatedMinCost,
          source: "direct_image_gateway",
        },
      })

      return Response.json(buildPublicImageGatewayPayload(gatewayPayload, taskRun.requestId), {
        headers: {
          "X-Request-Id": taskRun.requestId,
        },
      })
    }

    // --- 3. 构造 Dify 请求函数 ---
    // 🔥 共享流状态：首字节探测 + 超时定时器（供 callDify 和 transformStream 共同访问）
    const streamStatus: {
      firstByteReceived: boolean
      timeoutId: ReturnType<typeof setTimeout> | null
      controller: AbortController | null
      timeoutReason: "first_byte" | DifyStreamTimeoutReason | null
      timeoutCode: string | null
      timeoutMessage: string | null
    } = {
      firstByteReceived: false,
      timeoutId: null,
      controller: null,
      timeoutReason: null,
      timeoutCode: null,
      timeoutMessage: null,
    }
    const abortActiveEssayRequests = () => {
      clientAborted = true
      essayFallbackAbortController.abort()
      streamStatus.controller?.abort()
    }
    if (request.signal.aborted) {
      abortActiveEssayRequests()
    } else {
      request.signal.addEventListener("abort", abortActiveEssayRequests, { once: true })
    }
    const useBlockingDifyChat =
      (process.env.DIFY_CHAT_FORCE_BLOCKING_MODE === "true" ||
        (model === "open-claw" && process.env.DIFY_OPENCLAW_FORCE_BLOCKING_MODE === "true") ||
        model === BEIKE_PRO_MODEL ||
        FORCE_BLOCKING_DIFY_CHAT_MODELS.has(model || "")) &&
      !WORKFLOW_MODELS.has(model || "") &&
      !isDirectImageGatewayRequest

    const callDify = async (retryWithoutId = false) => {
        const currentConvId = retryWithoutId ? null : effectiveConvId;

        const isWorkflow = WORKFLOW_MODELS.has(model || "");
        const isVocabCardWorkflow = model === "vocab-card";
        const apiEndpoint = isWorkflow ? "/workflows/run" : "/chat-messages";

        let difyRequest: DifyWorkflowRequest | DifyChatRequest;

        if (isWorkflow) {
            const appInfo = await getDifyAppInfo(DIFY_BASE_URL, selectedCredential, keySource)
            if (appInfo.mode && appInfo.mode !== "workflow") {
              const message = getDifyAppModeMismatchMessage(model, keySource, "workflow", appInfo.mode)
              console.error("❌ [Dify App Mode] 工作流模型绑定了非 workflow 应用", {
                model,
                keySource,
                expectedMode: "workflow",
                actualMode: appInfo.mode,
                appName: appInfo.name,
              })
              return new Response(JSON.stringify({
                error: message,
                code: sanitizePublicAiErrorCode("DIFY_APP_MODE_MISMATCH"),
              }), {
                status: MISSING_DIFY_CREDENTIAL_STATUS,
                headers: { "Content-Type": "application/json" },
              })
            }

            // Dify 图像工作流参数格式（image_prompt）
            difyRequest = isVocabCardWorkflow
              ? {
                  inputs: buildVocabCardWorkflowInputs({ query: effectiveQuery, inputs }),
                  response_mode: "streaming",
                  user: difyServiceUser,
                }
              : {
                  inputs: {
                    image_prompt: effectiveQuery,
                    ...(inputs || {})
                  },
                  response_mode: "streaming",
                  user: difyServiceUser,
              }

            // 🔥 如果有文件，构造文件对象格式
            if (!isVocabCardWorkflow && difyFileIds.length > 0) {
                difyRequest.inputs.init_image = [{
                  type: 'image',
                  transfer_method: 'local_file',
                  upload_file_id: difyFileIds[0]
                }]
            }

            // 🎨 传递尺寸参数（如果有）
            if (!isVocabCardWorkflow && imageSize) {
                difyRequest.inputs.aspect_ratio = imageSize.ratio || "9:16"
                difyRequest.inputs.image_width = imageSize.width || 1080
                difyRequest.inputs.image_height = imageSize.height || 1920
            }

            console.log(`🎨 [Workflow] request prepared: model=${model} files=${difyFileIds.length} hasImageSize=${Boolean(imageSize)}`)
        } else {
            // 💬 Chat API 格式
            const isGptImage2 = isGptImageGatewayRequest
            const normalizedCodexSkill = model === SUPER_ALL_IN_ONE_AGENT_MODEL ? buildCodexSkillInputs(inputs) : null
            const normalizedOpenClawSkill = model === "open-claw" ? buildOpenClawSkillInputs(inputs) : null
            const allInOneQuery = normalizedCodexSkill?.skillId
              ? buildCodexSkillQuery(effectiveQuery, normalizedCodexSkill.inputs)
              : effectiveQuery
            const chatInputs = isGptImage2
              ? buildGptImageV11DifyInputs(inputs)
              : isAllInOneAgent
                ? buildAllInOneAgentWorkflowInputs(
                    allInOneQuery,
                    normalizedCodexSkill ? normalizedCodexSkill.inputs : inputs,
                    fileUrls,
                  )
                : normalizedOpenClawSkill
                  ? normalizedOpenClawSkill.inputs
                : workflowSkillId
                  ? {
                      ...(inputs || {}),
                      workflow_skill_id: workflowSkillId,
                      skill_id: workflowSkillId,
                      skill: workflowSkillId,
                      agent: workflowSkillId,
                      route: workflowSkillId,
                    }
                  : inputs || {}
            const difyQuery = model === "open-claw"
              ? buildOpenClawSkillQuery(effectiveQuery, chatInputs)
              : isGptImage2
                ? (query || "你好")
                : normalizedCodexSkill?.skillId
                  ? allInOneQuery
                : workflowSkillId
                  ? buildWorkflowSkillQuery(effectiveQuery, workflowSkillId, difyFileIds, fileAttachments)
                  : effectiveQuery

            difyRequest = {
                inputs: chatInputs,
                query: difyQuery,
                response_mode: useBlockingDifyChat ? "blocking" : isGptImage2 ? "blocking" : "streaming",
                user: currentConvId && legacyServiceUser ? legacyServiceUser : difyServiceUser,
                conversation_id: currentConvId,
                auto_generate_name: false,
            }

            if (model === "open-claw") {
                console.log(`[OpenClaw Skill] selected=${normalizedOpenClawSkill?.skillId || "none"} queryInjected=${Boolean(normalizedOpenClawSkill?.skillId)}`)
            }

            if (model === SUPER_ALL_IN_ONE_AGENT_MODEL) {
                console.log(`[Codex Skill] selected=${normalizedCodexSkill?.skillId || "none"} queryInjected=${Boolean(normalizedCodexSkill?.skillId)}`)
            }

            if (!isGptImage2 && difyFiles.length > 0) {
                difyRequest.files = difyFiles
            }

            if (isGptImage2) {
                const imageInputsForLog = difyRequest.inputs as GptImageV11Inputs
                console.log(`[GPT Image V11] Chatflow request prepared: mode=${imageInputsForLog.mode} size=${imageInputsForLog.size} references=${imageInputsForLog.reference_image_urls.length} mask=${Boolean(imageInputsForLog.mask_image_url)}`)
            }
        }

        console.log(`🔗 [API端点] ${apiEndpoint} | 模式: ${isWorkflow ? 'Workflow' : 'Chat'}`)

        const firstByteTimeoutMs = useBlockingDifyChat
          ? model === "open-claw" || isAllInOneAgent
            ? OPENCLAW_FIRST_BYTE_TIMEOUT_MS
            : DEFAULT_DIFY_BLOCKING_RESPONSE_TIMEOUT_MS
          : isGptImageGatewayRequest
          ? GPT_IMAGE_BLOCKING_TIMEOUT_MS
          : model === "open-claw" || isAllInOneAgent || model === BEIKE_PRO_MODEL
            ? OPENCLAW_FIRST_BYTE_TIMEOUT_MS
            : DEFAULT_DIFY_FIRST_BYTE_TIMEOUT_MS
        const timeoutStage = "服务响应超时"
        const timeoutCode = useBlockingDifyChat ? "DIFY_BLOCKING_TIMEOUT" : "DIFY_FIRST_BYTE_TIMEOUT"
        const timeoutMessage = useBlockingDifyChat
          ? `请求超时：Dify 服务在 ${Math.round(firstByteTimeoutMs / 1000)} 秒内未完成响应`
          : `请求超时：Dify 服务在 ${Math.round(firstByteTimeoutMs / 1000)} 秒内未响应`
        streamStatus.timeoutCode = timeoutCode
        streamStatus.timeoutMessage = timeoutMessage

        // GPT Image 与 OpenClaw 大型 PPT 任务经常超过 120 秒才返回首字节。
        streamStatus.controller = new AbortController()
        streamStatus.timeoutId = setTimeout(() => {
            if (!streamStatus.firstByteReceived) {
                streamStatus.timeoutReason = "first_byte"
                console.warn(`⏰ [Dify超时] ${Math.round(firstByteTimeoutMs / 1000)}秒内未完成${useBlockingDifyChat ? "blocking响应" : "首字节"}，中断请求 model=${model}`)
                streamStatus.controller?.abort()
            }
        }, firstByteTimeoutMs)

        try {
            fireAndForget("AI Task Trace running", updateTaskRun(taskRun.id, {
              status: "running",
              stage: "任务已提交",
              progress: 8,
              conversationId: currentConvId,
            }))
            console.warn(`🚀 [Dify请求] 开始请求 Dify... model=${model} keySource=${keySource} endpoint=${DIFY_BASE_URL}${apiEndpoint} requestId=${taskRun.requestId}`)
            logPerf(taskRun.requestId, "dify_request_start", apiStartedAt, { endpoint: apiEndpoint })
            const response = await internalDifyFetch(`${DIFY_BASE_URL}${apiEndpoint}`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${selectedCredential}`,
                },
                body: JSON.stringify(difyRequest),
                signal: streamStatus.controller.signal,
            })
            console.warn(`✅ [Dify请求] 响应到达 status=${response.status} body=${response.body === null ? 'null' : 'ReadableStream'}`)

            if ((isGptImageGatewayRequest || useBlockingDifyChat) && !streamStatus.firstByteReceived) {
                streamStatus.firstByteReceived = true
                if (streamStatus.timeoutId) {
                    clearTimeout(streamStatus.timeoutId)
                    streamStatus.timeoutId = null
                }
            }

            return response
        } catch (error: unknown) {
            // 清理超时定时器
            if (streamStatus.timeoutId) {
                clearTimeout(streamStatus.timeoutId)
                streamStatus.timeoutId = null
            }

            // 判断是否为 AbortError（超时中断）
            const err = error instanceof Error ? error : null
              if (err && (err.name === "AbortError" || err.message.includes("abort"))) {
                if (streamStatus.timeoutReason === "first_byte") {
                  console.error("❌ [Dify请求] 请求在响应头前超时", {
                    model,
                    requestId: taskRun.requestId,
                    code: timeoutCode,
                  })
                  throw new DifyPreResponseTimeoutError(timeoutMessage, timeoutCode, timeoutStage)
                }
                throw error
              }

            throw error
        }
    };

    // --- 4. 执行请求与智能容错（最多重试1次，防止死循环）---
    const MAX_RETRIES = 1;
    let retryCount = 0;
    let response = null;

    console.warn(`🚀 [Dify请求] 开始调用 Dify API...`)

    while (retryCount <= MAX_RETRIES) {
        const isRetry = retryCount > 0;
        if (isRetry) {
            console.warn(`🔄 [Dify重试] 第 ${retryCount} 次重试 (isNewSession=true)`);
        }

        try {
          response = await callDify(isRetry)
        } catch (error) {
          if (error instanceof DifyPreResponseTimeoutError) {
            const fallbackResponse = await createEarlyEssayFallbackResponse("dify_pre_response_timeout")
            if (fallbackResponse) return fallbackResponse

            fireAndForget(
              "AI Task Trace pre-response timeout",
              taskRunCreatePromise
                .catch((traceError) => {
                  console.warn("[AI Task Trace] create before pre-response timeout failed:", traceError instanceof Error ? traceError.message : String(traceError))
                })
                .then(() => withTimeout(
                  updateTaskRun(taskRun.id, {
                    status: "timeout",
                    stage: error.stage,
                    progress: 100,
                    errorMessage: error.message,
                    errorCode: error.code,
                    metadata: {
                      ...initialTaskMetadata,
                      failure_phase: "pre_response",
                      essay_fallback_attempted: essayFallbackAttempted,
                    },
                  }),
                  TASK_TRACE_FINALIZE_TIMEOUT_MS,
                  "dify-chat.pre-response-timeout-trace",
                )),
            )
            return Response.json({
              error: error.message,
              code: sanitizePublicAiErrorCode(error.code),
              requestId: taskRun.requestId,
            }, {
              status: 504,
              headers: { "X-Request-Id": taskRun.requestId },
            })
          }
          throw error
        }
        console.warn(`📡 [Dify响应] 状态码: ${response.status}`)
        console.warn(`📡 [Dify响应] body类型: ${typeof response.body} | body是否为null: ${response.body === null}`)

        const shouldRetryWithNewConversation =
          !legacyServiceUser && retryCount === 0 && await shouldRetryDifyWithNewConversation(response, effectiveConvId)

        if (shouldRetryWithNewConversation) {
            retryCount++;
            console.warn(`⚠️ [会话隔离] Dify conversation_id 失效 (模型=${modelPrefix})，自动开启新会话重试...`);
            effectiveConvId = null;
            continue;
        }

        // 非 404/400 错误，或已经是重试后的结果，直接跳出
        break;
    }

    // 防御：确保 response 已赋值
    if (!response) {
        const fallbackResponse = await createEarlyEssayFallbackResponse("dify_no_response")
        if (fallbackResponse) return fallbackResponse
        const message = "服务暂时没有响应，请稍后重试。"
        await updateTaskRun(taskRun.id, {
          status: "failed",
          stage: "服务暂时没有响应",
          progress: 100,
          errorMessage: message,
          errorCode: "DIFY_NO_RESPONSE",
        })
        return new Response(JSON.stringify({ error: message }), { status: 500 })
    }

    if (!response.ok) {
        streamStatus.firstByteReceived = true
        if (streamStatus.timeoutId) {
          clearTimeout(streamStatus.timeoutId)
          streamStatus.timeoutId = null
        }
        const errorText = await response.text()
        const isDifyCredentialInvalid = isDifyCredentialInvalidResponse(response.status, errorText)
        const handledErrorCode = isDifyCredentialInvalid ? "DIFY_CREDENTIAL_INVALID" : `DIFY_${response.status}`
        const handledErrorMessage = isDifyCredentialInvalid
          ? getDifyCredentialInvalidMessage(model, keySource)
          : sanitizeUpstreamErrorText(errorText, "服务暂时不可用，请稍后重试。")
        console.error(`❌ Dify API 最终报错 (${model}):`, {
          status: response.status,
          bodyLength: errorText.length,
          sanitizedBody: sanitizeForTrace(errorText),
          errorCode: handledErrorCode,
        })
        if (shouldAttemptEssayFallbackForHttpStatus(response.status)) {
          const fallbackResponse = await createEarlyEssayFallbackResponse(`dify_http_${response.status}`)
          if (fallbackResponse) return fallbackResponse
        }
        await updateTaskRun(taskRun.id, {
          status: "failed",
          stage: "服务返回错误",
          progress: 100,
          errorMessage: handledErrorMessage,
          errorCode: handledErrorCode,
          sanitizedError: { status: response.status, body: sanitizeForTrace(errorText) },
        })
        
        return new Response(
          JSON.stringify({
            error: handledErrorMessage,
            message: handledErrorMessage,
            code: sanitizePublicAiErrorCode(handledErrorCode),
          }),
          { status: response.status },
        )
    }

    // 🎨 GPT Image V11 使用 Chatflow blocking 响应；兼容少数返回 workflow_run_id 的场景。
    if (isGptImageGatewayRequest) {
	        const result = await response.json()
	        const workflowRunId = result?.workflow_run_id
        const inlineStatus = result?.data?.status
        const inlineOutputs = result?.data?.outputs
        const inlineImageCount = extractWorkflowImageUrls(inlineOutputs).length
        const shouldPollWorkflowDetail =
          typeof workflowRunId === "string" &&
          (!inlineOutputs || inlineImageCount === 0 || !isWorkflowTerminalStatus(inlineStatus))

	        if (shouldPollWorkflowDetail) {
	          console.log(`🎨 [GPT Image 2] 首次响应未返回最终图片，开始轮询 workflow_run_id=${workflowRunId}`)
	          await updateTaskRun(taskRun.id, {
	            status: "running",
	            stage: "正在检查任务结果",
	            progress: 55,
	            workflowRunId,
	          })
	          const workflowDetail = await pollWorkflowRunDetail({
            workflowRunId,
            baseUrl: DIFY_BASE_URL,
            credential: selectedCredential,
          })

	          if (workflowDetail) {
	            await updateTaskRun(taskRun.id, {
	              status: "succeeded",
	              stage: "图片生成完成",
	              progress: 100,
	              workflowRunId,
	              artifacts: extractArtifactsFromUnknown(workflowDetail),
	            })
              const imageInputs = imageInputsForBilling || buildGptImageV11Inputs(inputs)
              const imageBillingModel = (billingModelType || "gpt-image-2") as ModelType
              const imageCount = imageInputs.n || 1
              const imageDescription = `图片生成 - ${getPublicAiLabel(imageBillingModel, "图像创作")} x${imageCount}`
              const imageBillingMetadata = createBillingAuditMetadata({
                userId,
                actionType: "image_generation",
                feature: imageBillingModel === "gpt-image-2" ? "image2" : "image",
                appId: keySource || "DIFY_GPT_IMAGE_API_KEY",
                workflowId: "gpt-image-2",
                modelId: imageBillingModel,
                requestedAppId: keySource || "DIFY_GPT_IMAGE_API_KEY",
                requestedWorkflowId: "gpt-image-2",
                requestedModelId: imageBillingModel,
                pricingVersion: PRICING_VERSION,
                usageSource: "fixed",
                estimated: false,
                promptTokens: 0,
                completionTokens: 0,
                totalTokens: 0,
                chargedCredits: estimatedMinCost,
                requestId: taskRun.requestId,
                conversationId: effectiveConvId || (typeof conversation_id === "string" ? conversation_id : null),
                messageId: typeof messageId === "string" ? messageId : null,
                rawProviderMetadata: {
                  imageCount,
                  fixedCreditsPerImage: getGptImageGatewayCreditsPerImage(imageInputs),
                  imageSize: imageInputs.size,
                  imageQuality: imageInputs.quality,
                  inputs: imageInputs,
                },
                description: imageDescription,
              })
              const charged = await spendCredits(
                userId,
                estimatedMinCost,
                "consume",
                imageDescription,
                taskRun.requestId,
                imageBillingMetadata,
                { realCreditUserId },
              )
              if (!charged) {
                await updateTaskRun(taskRun.id, {
                  status: "failed",
                  stage: "图片生成完成但积分扣除失败",
                  progress: 100,
                  errorMessage: "积分扣除失败，本次结果未结算",
                  errorCode: "IMAGE_CREDIT_DEDUCT_FAILED",
                })
                return Response.json({ error: "积分扣除失败，本次结果未结算" }, { status: 500 })
              }
	            return Response.json(
		              {
		                ...result,
		                data: workflowDetail,
		                requestId: taskRun.requestId,
		              },
		              {
		                headers: {
		                  "X-Request-Id": taskRun.requestId,
		                },
		              },
		            )
	          }
	        }

	        await updateTaskRun(taskRun.id, {
	          status: isWorkflowTerminalStatus(inlineStatus) ? "succeeded" : "running",
	          stage: isWorkflowTerminalStatus(inlineStatus) ? "图片生成完成" : "等待图片结果",
	          progress: isWorkflowTerminalStatus(inlineStatus) ? 100 : 65,
	          workflowRunId: typeof workflowRunId === "string" ? workflowRunId : null,
	          artifacts: extractArtifactsFromUnknown(result),
	        })
        if (isWorkflowTerminalStatus(inlineStatus)) {
          const imageInputs = imageInputsForBilling || buildGptImageV11Inputs(inputs)
          const imageBillingModel = (billingModelType || "gpt-image-2") as ModelType
          const imageCount = imageInputs.n || 1
          const imageDescription = `图片生成 - ${getPublicAiLabel(imageBillingModel, "图像创作")} x${imageCount}`
          const imageBillingMetadata = createBillingAuditMetadata({
            userId,
            actionType: "image_generation",
            feature: imageBillingModel === "gpt-image-2" ? "image2" : "image",
            appId: keySource || "DIFY_GPT_IMAGE_API_KEY",
            workflowId: "gpt-image-2",
            modelId: imageBillingModel,
            requestedAppId: keySource || "DIFY_GPT_IMAGE_API_KEY",
            requestedWorkflowId: "gpt-image-2",
            requestedModelId: imageBillingModel,
            pricingVersion: PRICING_VERSION,
            usageSource: "fixed",
            estimated: false,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            chargedCredits: estimatedMinCost,
            requestId: taskRun.requestId,
            conversationId: effectiveConvId || (typeof conversation_id === "string" ? conversation_id : null),
            messageId: typeof messageId === "string" ? messageId : null,
            rawProviderMetadata: {
              imageCount,
              fixedCreditsPerImage: getGptImageGatewayCreditsPerImage(imageInputs),
              imageSize: imageInputs.size,
              imageQuality: imageInputs.quality,
              inputs: imageInputs,
            },
            description: imageDescription,
          })
          const charged = await spendCredits(
            userId,
            estimatedMinCost,
            "consume",
            imageDescription,
            taskRun.requestId,
            imageBillingMetadata,
            { realCreditUserId },
          )
          if (!charged) {
            await updateTaskRun(taskRun.id, {
              status: "failed",
              stage: "图片生成完成但积分扣除失败",
              progress: 100,
              errorMessage: "积分扣除失败，本次结果未结算",
              errorCode: "IMAGE_CREDIT_DEDUCT_FAILED",
            })
            return Response.json({ error: "积分扣除失败，本次结果未结算" }, { status: 500 })
          }
        }
		        return Response.json(
		          { ...result, requestId: taskRun.requestId },
		          {
		            headers: {
		              "X-Request-Id": taskRun.requestId,
		            },
		          },
		        )
	    }

    console.log(`✅ [Dify请求] 成功，开始流式传输...`)

    // --- 5. 流式响应 + 智能扣费 ---
    // 创建一个 TransformStream 来处理流式数据并在结束时扣费
    let totalTokens = 0
    let promptTokens = 0
    let completionTokens = 0
    let conversationId = ""
    let difyMessageId = ""
    let fullResponseText = ""  // 🔥 收集完整响应内容用于验证
    let workflowImageUrls: string[] = []  // 🎨 收集 Dify 工作流生成的图片 URL
    let jsonBuffer = ""  // 🔥 JSON 行缓冲：跨 chunk 拼接不完整的 SSE 数据行
    let hasReceivedContent = false  // 🔥 标记是否收到了实际内容（用于判断是否扣费）
    let latestParsedUsage: ParsedDifyUsage | null = null
    let taskCompleted = false
    let completedDeepChatAnswer = ""
    let deepChatIdleRetryAttempted = false
    let difyStreamStartedWork = false
    let workflowNodeFailure: { message: string; code: string } | null = null
    let pendingEssayNodeFailure: { message: string; code: string } | null = null
    let writingTerminalSucceeded = false
    let essayUpstreamCompleted = false
    let essayDisplaySent = false
    let allInOneDisplaySent = false
    let allInOneStreamedAnswer = false
    let finalNodeOutputText = ""
    let openClawFinalOutputText = ""
    let pendingOpenClawAnswerRawText = ""
    let actualDifyResponseMode: "streaming" | "blocking" | "json_fallback" = useBlockingDifyChat ? "blocking" : "streaming"
    const bufferedNodeEvents: Array<{
      event: string
      title?: string
      node_id?: string
      status?: string
      workflow_run_id?: string
    }> = []

    const clearFirstByteTimeout = () => {
      if (streamStatus.timeoutId) {
        clearTimeout(streamStatus.timeoutId)
        streamStatus.timeoutId = null
      }
    }

    const cleanOpenClawAnswerForDisplay = (rawValue: string) =>
      rewriteOpenClawMediaReferencesWithSignedUrls(sanitizeDifyAnswerForModel(rawValue, model), undefined, userId)

    const appendOpenClawAnswerChunk = (rawValue: string) => {
      pendingOpenClawAnswerRawText += rawValue
    }

    const flushPendingOpenClawAnswer = (controller: SseByteController) => {
      if (model !== "open-claw" || !pendingOpenClawAnswerRawText || hasReceivedContent) {
        pendingOpenClawAnswerRawText = ""
        return ""
      }

      const pendingRawValue = pendingOpenClawAnswerRawText
      pendingOpenClawAnswerRawText = ""
      const cleanedText = cleanOpenClawAnswerForDisplay(pendingRawValue)
      if (!cleanedText) return ""

      fullResponseText += cleanedText
      hasReceivedContent = true
      enqueueSseAnswer(controller, cleanedText)
      return cleanedText
    }

    const emitOpenClawFallbackDisplay = (controller: SseByteController) => {
      if (model !== "open-claw" || hasReceivedContent) return ""

      const candidateTexts = [
        openClawFinalOutputText,
        pendingOpenClawAnswerRawText,
        finalNodeOutputText,
      ]
      const preferredText = candidateTexts
        .map((text) => cleanOpenClawAnswerForDisplay(text))
        .find((text) => text.trim() && hasUsefulOpenClawResult(text)) || ""

      if (preferredText.trim()) {
        pendingOpenClawAnswerRawText = ""
        fullResponseText = preferredText
        hasReceivedContent = true
        enqueueSseAnswer(controller, preferredText)
        return preferredText
      }

      const secondaryText = candidateTexts
        .map((text) => cleanOpenClawAnswerForDisplay(text))
        .find((text) => text.trim()) || ""
      if (secondaryText.trim()) {
        pendingOpenClawAnswerRawText = ""
        fullResponseText = secondaryText
        hasReceivedContent = true
        enqueueSseAnswer(controller, secondaryText)
        return secondaryText
      }

      return flushPendingOpenClawAnswer(controller)
    }

    const shouldBufferForDisplay = isAllInOneAgent

    const enqueueAllInOneDisplayOnce = (controller: SseByteController, rawValue: string) => {
      if (!shouldBufferForDisplay || allInOneDisplaySent || !rawValue.trim()) return
      allInOneDisplaySent = true
      enqueueSseAnswer(controller, normalizeAllInOneAgentDisplay(rawValue))
    }

    const tryEssayGradeFallback = (
      reason: string,
      controller?: SseByteController,
    ): Promise<boolean> => {
      if (!shouldBufferEssayCorrection || taskCompleted || clientAborted) {
        return Promise.resolve(false)
      }
      const fallbackResultPromise = essayFallbackRunner.attempt(reason)
      const fallbackState = essayFallbackRunner.getState()
      if (!fallbackState.attempted) return Promise.resolve(false)

      const shouldAnnounceAttempt = !essayFallbackAttempted
      essayFallbackAttempted = true
      essayFallbackReason = fallbackState.reason

      return (async () => {
        if (shouldAnnounceAttempt) {
          try {
            if (controller) {
              enqueueSseStatus(controller, {
                stage: "作文识别遇到异常，正在启用备用批改",
                progress: 82,
              })
            }
          } catch {
            // A timeout may close the inner stream before the outer SSE fallback runs.
          }
          fireAndForget(
            "Essay Fallback running trace",
            taskRunCreatePromise
              .catch((error) => {
                console.warn("[Essay Fallback] task trace creation failed:", error instanceof Error ? error.message : String(error))
              })
              .then(() => withTimeout(
                updateTaskRun(taskRun.id, {
                  status: "running",
                  stage: "正在执行备用作文批改",
                  progress: 85,
                  metadata: {
                    essay_fallback_attempted: true,
                    essay_fallback_reason: fallbackState.reason,
                    verified_ocr_file_count: verifiedEssayOcr?.fileIds.length || 0,
                  },
                }),
                TASK_TRACE_FINALIZE_TIMEOUT_MS,
                "dify-chat.essay-fallback-running-trace",
              )),
          )
        }

        const result = await fallbackResultPromise
        if (result && !clientAborted) {
          fullResponseText = result.markdownReport
          finalNodeOutputText = ""
          hasReceivedContent = true
          workflowNodeFailure = null
          pendingEssayNodeFailure = null
          essayFallbackUsed = true
          essayFallbackProvider = result.provider
          essayFallbackModel = result.model
          essayFallbackPromptVersion = result.promptVersion

          // Failed/invalid Dify usage must never be billed as the successful
          // fallback. The suite response does not expose billable usage.
          totalTokens = 0
          promptTokens = 0
          completionTokens = 0
          latestParsedUsage = null

          console.warn("[Essay Fallback] validated report recovered the request", {
            requestId: taskRun.requestId,
            reason,
            fileCount: verifiedEssayOcr?.fileIds.length || 0,
            model: result.model,
          })
          return true
        }

        const failedState = essayFallbackRunner.getState()
        if (shouldAnnounceAttempt) {
          console.warn("[Essay Fallback] grade attempt failed", {
            requestId: taskRun.requestId,
            reason: failedState.reason,
            errorCode: failedState.errorCode || "ESSAY_FALLBACK_UNKNOWN",
          })
        }
        return false
      })()
    }

    // 🔥 扣费函数：流结束后根据实际 token 用量扣费
    const deductCredit = async () => {
      if (!userId) return
      try {
        // 计算实际扣费；文本统一按输入/输出 token 分开计费，不读取 Dify price 字段。
        const currentCost = calculateActualCost(
          model as ModelType,
          { totalTokens, inputTokens: promptTokens, outputTokens: completionTokens },
          {
            hasGeneratedImage: workflowImageUrls.length > 0,
            hasOutputContent: hasReceivedContent,
          }
        )

        if (currentCost <= 0) {
          console.warn("[Billing] 缺少 prompt_tokens / completion_tokens，跳过文本扣费")
          return
        }

        // 🔥 记录到 credit_transactions 表
        const reasonMap: Record<string, string> = {
          'standard': '作文批改',
          'teaching-pro': '教学评助手',
          'claude-opus': getPublicAiLabel("claude-opus"),
          'gpt-5': getPublicAiLabel("gpt-5"),
          'gemini-pro': getPublicAiLabel("gemini-pro"),
          'banana-2-pro': getPublicAiLabel("banana-2-pro"),
          'gemini-image': getPublicAiLabel("gemini-image"),
          'suno-v5': getPublicAiLabel("suno-v5"),
          'open-claw': getPublicAiLabel("open-claw"),
          'all-in-one-agent': '数学图片与动画生成器',
          'super-all-in-one-agent': '超级全能智能体',
        }
        const reason = reasonMap[model as string] || `使用 ${getPublicAiLabel(model, "智能任务")}`
        const description = workflowImageUrls.length > 0
          ? `${reason} (生成 ${workflowImageUrls.length} 张图片)`
          : `${reason} (输入 ${promptTokens} tokens / 输出 ${completionTokens} tokens)`

        const billingMetadata = createBillingAuditMetadata({
          userId,
          actionType: "consume",
          feature: workflowImageUrls.length > 0 ? "image" : "text",
          appId: keySource || null,
          workflowId: WORKFLOW_MODELS.has(model || "") ? (model || null) : null,
          modelId: model || "general-chat",
          requestedAppId: keySource || null,
          requestedWorkflowId: WORKFLOW_MODELS.has(model || "") ? (model || null) : null,
          requestedModelId: model || "general-chat",
          upstreamProvider: null,
          upstreamModel: null,
          upstreamGroup: null,
          upstreamRequestId: null,
          usageSource: latestParsedUsage?.usageSource,
          estimated: latestParsedUsage?.estimated ?? false,
          promptTokens,
          completionTokens,
          totalTokens,
          chargedCredits: currentCost,
          rawProviderMetadata: latestParsedUsage
            ? {
                usage: latestParsedUsage.rawUsage || null,
                finishReason: latestParsedUsage.finishReason || null,
                latency: latestParsedUsage.latency ?? null,
                timeToFirstToken: latestParsedUsage.timeToFirstToken ?? null,
                usageSource: latestParsedUsage.usageSource,
                estimated: latestParsedUsage.estimated,
                maxOutputTokens: configuredMaxOutputTokens,
              }
            : {
                maxOutputTokens: configuredMaxOutputTokens,
              },
          rawUsageJson: latestParsedUsage?.rawUsage || null,
          finishReason: latestParsedUsage?.finishReason || null,
          latency: latestParsedUsage?.latency ?? null,
          timeToFirstToken: latestParsedUsage?.timeToFirstToken ?? null,
          conversationId: conversationId || null,
          requestId: taskRun.requestId,
          description,
        })
        if (shouldAuditHighConsumptionTextCall(modelType, completionTokens, currentCost)) {
          console.warn("[Billing Audit] 高消耗文本调用:", {
            requestId: taskRun.requestId,
            model,
            promptTokens,
            completionTokens,
            totalTokens,
            currentCost,
            maxOutputTokens: configuredMaxOutputTokens,
          })
          await updateTaskRun(taskRun.id, {
            metadata: {
              high_consumption_text_call: true,
              max_output_tokens: configuredMaxOutputTokens,
              prompt_tokens: promptTokens,
              completion_tokens: completionTokens,
              total_tokens: totalTokens,
              charged_credits: currentCost,
            },
          }).catch((error) => console.warn("[Billing Audit] high consumption trace update failed:", error))
        }
        const success = await spendCredits(
          userId,
          currentCost,
          "consume",
          description,
          taskRun.requestId,
          billingMetadata,
          { realCreditUserId },
        )
        if (!success) {
          console.error("[Billing] 扣费失败或积分不足")
          await recordBillingIssue(
            userId,
            currentCost,
            "billing_failed",
            `异常账单：${description}`,
            taskRun.requestId,
            billingMetadata,
          )
        }
      } catch (e) {
        console.error("[Billing] 扣费失败:", e)
      }
    }

    const applyBlockingDifyPayload = async (payload: unknown, controller: SseByteController) => {
      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {}
      const rawAnswer = sanitizeDifyAnswerForModel(extractDifyTextOutput(payload), model)
      const answer = model === "open-claw"
        ? rewriteOpenClawMediaReferencesWithSignedUrls(rawAnswer, undefined, userId)
        : isAllInOneAgent
          ? normalizeAllInOneAgentDisplay(rawAnswer)
          : rawAnswer
      const terminalFailure = getDifyTerminalFailure(
        { event: "workflow_finished", data: record },
        {
          publicMessage: difyFailurePublicMessage,
          requireSuccessfulWorkflow: shouldBufferEssayCorrection || shouldBufferWorkflowSkill,
        },
      )
      const hasValidEssayFallback = shouldBufferEssayCorrection && canRecoverPartialEssayCorrection(
        { event: "workflow_finished", data: record },
        [answer],
      )
      if (terminalFailure && !hasValidEssayFallback) {
        if (await tryEssayGradeFallback("blocking_terminal_failure", controller)) {
          return
        }
        workflowNodeFailure = {
          message: terminalFailure.publicMessage,
          code: terminalFailure.code,
        }
        if (!shouldBufferWorkflowSkill) enqueueSseError(controller, terminalFailure.publicMessage, terminalFailure.code)
        return
      }

      const parsedUsage = parseDifyUsage(payload)
      latestParsedUsage = parsedUsage
      totalTokens = parsedUsage.totalTokens
      promptTokens = parsedUsage.promptTokens
      completionTokens = parsedUsage.completionTokens

      const rawConversationId = typeof record.conversation_id === "string"
        ? record.conversation_id
        : typeof (record.data as Record<string, unknown> | undefined)?.conversation_id === "string"
          ? String((record.data as Record<string, unknown>).conversation_id)
          : ""
      if (rawConversationId) conversationId = rawConversationId

      if (conversationId) {
        enqueueSseEvent(controller, {
          event: "conversation",
          conversation_id: conversationId,
        })
      }

      if (answer.trim()) {
        if (!holdEssayAnswer && !shouldBufferWorkflowSkill) {
          enqueueSseAnswer(controller, answer)
        }
        fullResponseText = answer
        hasReceivedContent = true
      }

      if (shouldBufferWorkflowSkill) {
        writingTerminalSucceeded = true
      } else if (model === "standard") {
        essayUpstreamCompleted = true
      } else {
        enqueueSseEvent(controller, {
          event: "message_end",
          conversation_id: conversationId || undefined,
          metadata: {
            usage: parsedUsage.rawUsage || null,
            usage_source: parsedUsage.usageSource,
            estimated: parsedUsage.estimated,
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: totalTokens,
          },
        })
      }

      if (conversationId) {
        fireAndForget(
          "AI Task Trace blocking settlement",
          withTimeout(
            updateTaskRun(taskRun.id, {
              status: "running",
              stage: "消息生成完成，正在结算",
              conversationId,
              progress: 95,
              metadata: {
                dify_response_mode: "blocking",
                total_tokens: totalTokens,
                prompt_tokens: promptTokens,
                completion_tokens: completionTokens,
              },
            }),
            TASK_TRACE_FINALIZE_TIMEOUT_MS,
            "dify-chat.blocking-settlement-trace",
          ),
        )
      }
    }

    const finalizeDifyChatResponse = async (controller: SseByteController, stagePrefix = "任务完成") => {
      if (taskCompleted || clientAborted) return
      clearFirstByteTimeout()

      if (holdEssayAnswer && !workflowNodeFailure) {
        // A workflow may expose its final answer only on node_finished. Fold
        // that fallback into the same validation path as streamed chunks.
        if (!hasReceivedContent && finalNodeOutputText.trim()) {
          fullResponseText = finalNodeOutputText
          hasReceivedContent = true
        }

        // The fallback runner already validated its result. A local review deliberately has no score.
        if (shouldBufferEssayCorrection && !essayFallbackUsed && (!essayUpstreamCompleted || !validateEssayCorrectionResponse(fullResponseText, "standard"))) {
          const reason = essayUpstreamCompleted ? "invalid_or_empty_dify_report" : "incomplete_dify_essay_stream"
          const recovered = await tryEssayGradeFallback(reason, controller)
          if (!recovered) {
            const fallbackFailure = pendingEssayNodeFailure || {
              message: "作文批改本次没有返回有效结果，请重新提交。本次未扣费。",
              code: "DIFY_INVALID_ESSAY_RESULT",
            }
            workflowNodeFailure = fallbackFailure
            enqueueSseError(controller, fallbackFailure.message, fallbackFailure.code)
          }
        }
      }

      if (model === "standard" && !shouldBufferEssayCorrection && !essayUpstreamCompleted && !workflowNodeFailure) {
        workflowNodeFailure = { message: "作文批改回复未完整送达，请重试。本次未扣费。", code: "DIFY_INCOMPLETE_ESSAY_STREAM" }
        enqueueSseError(controller, workflowNodeFailure.message, workflowNodeFailure.code)
      }

      if (holdEssayAnswer && !workflowNodeFailure && fullResponseText.trim() && !essayDisplaySent) {
        if (essayFallbackProvider !== "local") {
          fullResponseText = await finalizeEssayDraft(
            fullResponseText, essayLengthGoal, essayFallbackAbortController.signal,
            {
              onRevision: () => enqueueSseStatus(controller, { stage: "正在按要求调整正文并复核字数", progress: 96 }),
              task: essayFallbackUsed ? undefined : { userId, requestId: taskRun.requestId, conversationId },
            },
          )
        }
        if (taskCompleted || clientAborted) return
        enqueueSseAnswer(controller, fullResponseText)
        essayDisplaySent = true
      }

      if (shouldBufferWorkflowSkill) {
        if (!hasReceivedContent && finalNodeOutputText.trim()) {
          fullResponseText = finalNodeOutputText
          hasReceivedContent = true
        }
        const answerFailure = getWritingAnswerFailure(fullResponseText)
        if (!workflowNodeFailure && (!writingTerminalSucceeded || !fullResponseText.trim() || answerFailure
          || isInvalidWorkflowSkillResult(workflowSkillId, effectiveQuery, fullResponseText))) {
          workflowNodeFailure = {
            message: "写作技能未返回有效结果，请重新提交。本次未扣费。",
            code: answerFailure === "provider_error" ? "DIFY_UPSTREAM_UNAVAILABLE" : "DIFY_INVALID_WORKFLOW_SKILL_RESULT",
          }
        }
        if (workflowNodeFailure) {
          fullResponseText = ""
          hasReceivedContent = false
          enqueueSseError(controller, workflowNodeFailure.message, workflowNodeFailure.code)
        } else {
          enqueueSseAnswer(controller, fullResponseText)
        }
      }

      if (actualDifyResponseMode === "streaming") {
        if (shouldBufferForDisplay && fullResponseText.trim() && !allInOneDisplaySent && !allInOneStreamedAnswer) {
          enqueueAllInOneDisplayOnce(controller, fullResponseText)
        }
        if (model === "open-claw") {
          const openClawDisplayText = emitOpenClawFallbackDisplay(controller)
          if (openClawDisplayText) {
            console.log(`🎨 [OpenClaw] ${stagePrefix}前展示内容:`, { length: openClawDisplayText.length })
          }
        } else if (!holdEssayAnswer && !shouldBufferWorkflowSkill && !hasReceivedContent && finalNodeOutputText.trim()) {
          const displayText = isAllInOneAgent ? normalizeAllInOneAgentDisplay(finalNodeOutputText) : finalNodeOutputText
          enqueueSseAnswer(controller, displayText)
          fullResponseText = displayText
          hasReceivedContent = true
        }
        if (model === "open-claw" && !hasReceivedContent && !workflowNodeFailure) {
          const message = "高级创作本次没有返回可展示内容，请重新提交。当前任务未扣费。"
          workflowNodeFailure = {
            message,
            code: "OPENCLAW_EMPTY_UPSTREAM_RESPONSE",
          }
          enqueueSseError(controller, message, workflowNodeFailure.code)
        }
      }

      if (!hasReceivedContent && !workflowNodeFailure) {
        const message = model === "standard"
          ? "作文批改本次没有返回可展示内容，请重新提交。本次未扣费。"
          : "服务本次没有返回可展示内容，请重新提交。本次未扣费。"
        workflowNodeFailure = {
          message,
          code: "DIFY_EMPTY_RESPONSE",
        }
        enqueueSseError(controller, message, workflowNodeFailure.code)
      }

      const shouldCharge = !essayFallbackUsed
        && !workflowNodeFailure
        && hasReceivedContent
        && (promptTokens > 0 || completionTokens > 0 || workflowImageUrls.length > 0)
      console.log(`💰 [Billing] ${stagePrefix}，输入 ${promptTokens} tokens，输出 ${completionTokens} tokens，总 ${totalTokens} tokens，内容长度: ${fullResponseText.length}，hasReceivedContent: ${hasReceivedContent}`)
      if (shouldCharge) {
        await deductCredit()
      } else {
        console.warn(`⚠️ [Billing] ${stagePrefix}但无可结算 token，不扣费`)
      }

      const finalFailed = Boolean(workflowNodeFailure) || !hasReceivedContent
      if (model === "standard" && !finalFailed) {
        enqueueSseEvent(controller, {
          event: "message_end",
          conversation_id: conversationId || undefined,
          metadata: {
            essay_fallback_used: essayFallbackUsed || undefined,
            essay_fallback_provider: essayFallbackProvider || undefined,
            charged_credits: essayFallbackUsed ? 0 : undefined,
            usage: latestParsedUsage?.rawUsage || null,
            usage_source: latestParsedUsage?.usageSource,
            estimated: latestParsedUsage?.estimated,
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: totalTokens,
          },
        })
      }
      taskCompleted = true
      fireAndForget(
        "AI Task Trace terminal",
        taskRunCreatePromise
          .catch((error) => {
            console.warn("[AI Task Trace] create before terminal update failed:", error instanceof Error ? error.message : String(error))
          })
          .then(() => withTimeout(
            updateTaskRun(taskRun.id, {
              status: finalFailed ? "failed" : "succeeded",
              stage: workflowNodeFailure ? "任务处理失败" : !hasReceivedContent ? "流结束但没有返回内容"
                : essayFallbackProvider === "local" ? "本地初步分析完成，未评分" : "任务完成",
              progress: 100,
              conversationId: conversationId || undefined,
              upstreamTaskId: difyMessageId || undefined,
              artifacts: extractArtifactsFromText(fullResponseText),
              errorMessage: workflowNodeFailure?.message || (hasReceivedContent ? null : "流结束但没有返回内容"),
              errorCode: workflowNodeFailure?.code || (hasReceivedContent ? null : "EMPTY_STREAM"),
              nodeEvents: bufferedNodeEvents,
              metadata: {
                total_tokens: totalTokens,
                prompt_tokens: promptTokens,
                completion_tokens: completionTokens,
                response_length: fullResponseText.length,
                has_received_content: hasReceivedContent,
                node_failure: workflowNodeFailure,
                dify_response_mode: actualDifyResponseMode,
                deep_chat_idle_retry: deepChatIdleRetryAttempted || undefined,
                essay_fallback_attempted: essayFallbackAttempted,
                essay_fallback_used: essayFallbackUsed,
                essay_fallback_reason: essayFallbackReason,
                essay_fallback_provider: essayFallbackProvider,
                essay_fallback_model: essayFallbackModel,
                essay_fallback_prompt_version: essayFallbackPromptVersion,
                charged_credits: essayFallbackUsed ? 0 : undefined,
              },
            }),
            TASK_TRACE_FINALIZE_TIMEOUT_MS,
            "dify-chat.final-task-trace",
          )),
      )
      logPerf(taskRun.requestId, "stream_end", apiStartedAt, {
        responseLength: fullResponseText.length,
        nodeEvents: bufferedNodeEvents.length,
        responseMode: actualDifyResponseMode,
      })
    }

    const responseContentType = response.headers.get("content-type") || ""
    const shouldWrapDifyResponseAsSse =
      useBlockingDifyChat ||
      (
        !responseContentType.toLowerCase().includes("text/event-stream") &&
        responseContentType.toLowerCase().includes("application/json")
      )

    if (shouldWrapDifyResponseAsSse) {
      actualDifyResponseMode = useBlockingDifyChat ? "blocking" : "json_fallback"
      console.log(`✅ [Dify请求] 成功，使用 ${actualDifyResponseMode} 响应包装为 SSE...`)
      const blockingPayload = await response.clone().json().catch(async () => {
        const text = await response.text().catch(() => "")
        return { answer: text }
      })
      const responseBody = new ReadableStream<Uint8Array>({
        async start(controller) {
          try {
            enqueueSseStatus(controller, { stage: "已收到服务结果，正在整理内容", progress: 90 })
            await applyBlockingDifyPayload(blockingPayload, controller)
            await finalizeDifyChatResponse(controller, "blocking 响应结束")
            controller.close()
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            fireAndForget(
              "AI Task Trace blocking failure",
              withTimeout(
                updateTaskRun(taskRun.id, {
                  status: "failed",
                  stage: "blocking 响应处理失败",
                  progress: 100,
                  errorMessage: message,
                  errorCode: "DIFY_BLOCKING_RESPONSE_FAILED",
                  sanitizedError: sanitizeForTrace({ message }) as Record<string, unknown>,
                }),
                TASK_TRACE_FINALIZE_TIMEOUT_MS,
                "dify-chat.blocking-failure-trace",
              ),
            )
            enqueueSseError(controller, "服务响应处理失败，请稍后重试", "DIFY_BLOCKING_RESPONSE_FAILED")
            controller.close()
          }
        },
      })

      request.signal.addEventListener("abort", () => {
        if (taskCompleted) return
        clientAborted = true
        updateTaskRun(taskRun.id, {
          status: "cancelled",
          stage: "客户端连接中断",
          progress: hasReceivedContent ? 80 : 100,
          conversationId: conversationId || undefined,
          errorMessage: `浏览器或网络连接在 ${getTraceModelDisplayName(model)} 响应完成前中断`,
          errorCode: "CLIENT_STREAM_ABORTED",
          metadata: {
            response_length: fullResponseText.length,
            has_received_content: hasReceivedContent,
            model,
            dify_response_mode: actualDifyResponseMode,
          },
        }).catch((error) => console.warn("[AI Task Trace] client abort update failed:", error))
      }, { once: true })

	      return new Response(responseBody, {
	        headers: {
	          "Content-Type": "text/event-stream",
	          "Cache-Control": "no-cache",
	          "Connection": "keep-alive",
	          "X-Accel-Buffering": "no",
	          "Content-Encoding": "none",
	          "X-Request-Id": taskRun.requestId,
	        },
	      })
    }

    const getDifyStreamTimeoutFailure = (reason: "first_byte" | DifyStreamTimeoutReason) => {
      if (reason === "first_byte") {
        return {
          code: streamStatus.timeoutCode || "DIFY_FIRST_BYTE_TIMEOUT",
          message: streamStatus.timeoutMessage || "服务响应超时，请稍后重试。",
          stage: "服务响应超时",
        }
      }
      return reason === "idle"
        ? {
            code: "DIFY_STREAM_IDLE_TIMEOUT",
            message: model === "standard"
              ? "作文批改服务长时间没有返回新内容，请稍后重试。本次未扣费。"
              : "服务长时间没有返回新内容，请稍后重试。本次未扣费。",
            stage: "上游响应长时间无进展",
          }
        : {
            code: "DIFY_STREAM_MAX_DURATION",
            message: model === "standard"
              ? "作文批改处理时间过长，请稍后重试。本次未扣费。"
              : "任务处理时间过长，请稍后重试。本次未扣费。",
            stage: "任务处理超过时限",
          }
    }

    const noteDifyStreamTimeout = (reason: "first_byte" | DifyStreamTimeoutReason) => {
      const failure = getDifyStreamTimeoutFailure(reason)
      streamStatus.timeoutReason = reason
      streamStatus.timeoutCode = failure.code
      streamStatus.timeoutMessage = failure.message
    }

    const canRetryIdleDeepChat = () => model === "gpt-5" && !workflowSkillId && !hasRequestAttachments
      && (!inputs || Object.keys(inputs).length === 0) && !conversation_id && !conversationId
      && !difyStreamStartedWork && !jsonBuffer.trim() && !hasReceivedContent && !workflowNodeFailure
      && !clientAborted && !taskCompleted && !deepChatIdleRetryAttempted
      && typeof query === "string" && Boolean(query.trim())

    const retryIdleDeepChat = async (controller: SseByteController) => {
      if (!canRetryIdleDeepChat()) return false
      deepChatIdleRetryAttempted = true
      const timeout = createTimeoutSignal(DEEP_CHAT_IDLE_RETRY_TIMEOUT_MS)
      const signal = AbortSignal.any([request.signal, timeout.signal])
      try {
        enqueueSseStatus(controller, { stage: "正在重新连接服务", progress: 25 })
        const retry = await internalDifyFetch(`${DIFY_BASE_URL}/chat-messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${selectedCredential}` },
          body: JSON.stringify({
            inputs: {}, query: effectiveQuery, response_mode: "blocking", user: difyServiceUser,
            conversation_id: null, auto_generate_name: false,
          } satisfies DifyChatRequest),
          signal,
        })
        if (!retry.ok) {
          void retry.body?.cancel().catch(() => undefined)
          return false
        }

        const payload = await retry.json()
        if (signal.aborted || clientAborted || typeof payload?.answer !== "string" || !payload.answer.trim()
          || !normalizeDifyConversationId(payload.conversation_id, modelPrefix)
          || getDifyTerminalFailure({ event: payload.event === "error" ? "error" : "message_end", data: payload })) return false

        actualDifyResponseMode = "blocking"
        await applyBlockingDifyPayload(payload, controller)
        await finalizeDifyChatResponse(controller, "连接超时后重试成功")
        return true
      } catch (error) {
        console.warn("[Dify Chat] idle retry did not complete", {
          requestId: taskRun.requestId,
          kind: error instanceof Error ? error.name : "unknown",
        })
        return false
      } finally {
        timeout.clear()
      }
    }

    const handleDifyStreamTimeout = async (
      reason: "first_byte" | DifyStreamTimeoutReason,
      controller: SseByteController,
    ) => {
      if (taskCompleted) return essayFallbackUsed
      clearFirstByteTimeout()
      // Chatflows send usage in message_end. Let that event settle the normal
      // stream, and recover only if the final workflow answer is still intact.
      if (reason === "idle" && completedDeepChatAnswer && completedDeepChatAnswer === fullResponseText.trim()
        && !workflowNodeFailure && !clientAborted) {
        streamStatus.controller?.abort()
        await finalizeDifyChatResponse(controller, "工作流完成后连接未关闭")
        return true
      }
      noteDifyStreamTimeout(reason)
      const failure = getDifyStreamTimeoutFailure(reason)
      streamStatus.controller?.abort()
      console.error(`[Dify Stream] ${failure.code} model=${model} requestId=${taskRun.requestId}`)
      logPerf(taskRun.requestId, "stream_timeout", apiStartedAt, {
        reason,
        responseLength: fullResponseText.length,
      })

      if (reason === "idle" && await retryIdleDeepChat(controller)) return true

      if (await tryEssayGradeFallback(`dify_stream_${reason}_timeout`, controller)) {
        await finalizeDifyChatResponse(controller, "上游超时后备用作文批改完成")
        return true
      }

      if (clientAborted) return true

      taskCompleted = true
      workflowNodeFailure = { message: failure.message, code: failure.code }
      fireAndForget(
        "AI Task Trace stream timeout",
        taskRunCreatePromise
          .catch((error) => {
            console.warn("[AI Task Trace] create before stream timeout failed:", error instanceof Error ? error.message : String(error))
          })
          .then(() => withTimeout(
            updateTaskRun(taskRun.id, {
              status: "timeout",
              stage: failure.stage,
              progress: 100,
              conversationId: conversationId || undefined,
              upstreamTaskId: difyMessageId || undefined,
              errorMessage: failure.message,
              errorCode: failure.code,
              metadata: {
                failure_phase: "stream",
                timeout_reason: reason,
                response_length: fullResponseText.length,
                has_received_content: hasReceivedContent,
                total_tokens: totalTokens,
                prompt_tokens: promptTokens,
                completion_tokens: completionTokens,
                dify_response_mode: actualDifyResponseMode,
                deep_chat_idle_retry: deepChatIdleRetryAttempted || undefined,
              },
            }),
            TASK_TRACE_FINALIZE_TIMEOUT_MS,
            "dify-chat.stream-timeout-trace",
          )),
      )
      return false
    }

    type DifyTerminalStreamEvent = {
      event?: string
      data?: {
        outputs?: unknown
        status?: string
        workflow_run_id?: string
      }
      outputs?: unknown
      status?: string
      workflow_run_id?: string
    }

    // Dify repeats these IDs on every token. Only publish a changed conversation and
    // persist changes to recovery identifiers or the first content milestone.
    let tracedContent = false
    const trackConversation = (event: { conversation_id?: unknown; message_id?: unknown }, controller: SseByteController) => {
      const nextConversation = typeof event.conversation_id === "string" && event.conversation_id || conversationId
      const changed = nextConversation !== conversationId
      const nextMessage = model === "standard" && typeof event.message_id === "string" && event.message_id
        || (changed && conversationId ? "" : difyMessageId)
      const messageChanged = nextMessage !== difyMessageId
      difyMessageId = nextMessage
      if (!nextConversation) return
      if (changed) {
        conversationId = nextConversation
        enqueueSseEvent(controller, { event: "conversation", conversation_id: conversationId })
      }
      if (!changed && !messageChanged && (tracedContent || !hasReceivedContent)) return
      tracedContent = hasReceivedContent
      const patch = {
        status: "running" as const,
        conversationId,
        upstreamTaskId: difyMessageId || undefined,
        progress: hasReceivedContent ? 60 : 25,
      }
      fireAndForget("AI Task Trace conversation", taskRunCreatePromise.then(() => updateTaskRun(taskRun.id, patch)))
    }

    const processDifyTerminalEvent = async (
      json: DifyTerminalStreamEvent,
      controller: SseByteController & { terminate(): void },
    ) => {
      if (!["workflow_finished", "message_end", "error"].includes(json.event || "")) return false

      const outputs = json.data?.outputs ?? json.outputs
      const terminalFailure = getDifyTerminalFailure(json, {
        publicMessage: difyFailurePublicMessage,
        requireSuccessfulWorkflow: shouldBufferEssayCorrection || shouldBufferWorkflowSkill,
      })
      const terminalEssayText = shouldBufferEssayCorrection
        ? sanitizeDifyAnswerForModel(extractDifyTextOutput(outputs ?? json), model)
        : ""
      const hasValidEssayFallback = shouldBufferEssayCorrection && canRecoverPartialEssayCorrection(
        json,
        [terminalEssayText],
      )

      if (terminalFailure && !hasValidEssayFallback) {
        const workflowRunId = json.data?.workflow_run_id || json.workflow_run_id
        if (await tryEssayGradeFallback(`dify_${json.event || "terminal"}_failure`, controller)) {
          await finalizeDifyChatResponse(controller, "备用作文批改完成")
          controller.terminate()
          return true
        }
        workflowNodeFailure = {
          message: terminalFailure.publicMessage,
          code: terminalFailure.code,
        }
        taskCompleted = true
        enqueueSseError(controller, terminalFailure.publicMessage, terminalFailure.code)
        controller.terminate()
        fireAndForget(
          "AI Task Trace stream failure",
          taskRunCreatePromise
            .catch((error) => {
              console.warn("[AI Task Trace] create before stream failure failed:", error instanceof Error ? error.message : String(error))
            })
            .then(() => withTimeout(
              updateTaskRun(taskRun.id, {
                status: "failed",
                stage: "任务处理失败",
                progress: 100,
                workflowRunId,
                conversationId: conversationId || undefined,
                upstreamTaskId: difyMessageId || undefined,
                errorMessage: terminalFailure.publicMessage,
                errorCode: terminalFailure.code,
                sanitizedError: sanitizeForTrace({ error: terminalFailure.rawMessage }) as Record<string, unknown>,
                metadata: {
                  ...initialTaskMetadata,
                  failure_phase: "stream",
                },
              }),
              TASK_TRACE_FINALIZE_TIMEOUT_MS,
              "dify-chat.stream-failure-trace",
            )),
        )
        return true
      }

      if (shouldBufferWorkflowSkill && (json.event === "message_end" || (json.data?.status || json.status) === "succeeded")) {
        writingTerminalSucceeded = true
      }
      if (model === "standard" && (json.event === "message_end" || (json.data?.status || json.status) === "succeeded" || hasValidEssayFallback)) {
        essayUpstreamCompleted = true
      }
      if (json.event !== "workflow_finished") return false

      const workflowRunId = json.data?.workflow_run_id || json.workflow_run_id
      if (outputs) {
        if (model === "vocab-card") {
          const safeOutputs = sanitizeVocabCardOutputs(outputs)
          fullResponseText += JSON.stringify({ outputs: safeOutputs })
          hasReceivedContent = true
          console.log("📚 [VocabCard] 收集到结构化 outputs")
          enqueueSseEvent(controller, buildPublicVocabWorkflowEvent(safeOutputs, conversationId))
        } else {
          const rawOutputText = sanitizeDifyAnswerForModel(extractDifyTextOutput(outputs), model)
          const outputText = model === "open-claw"
            ? rewriteOpenClawMediaReferencesWithSignedUrls(rawOutputText, undefined, userId)
            : rawOutputText
          if (outputText) {
            const isCompleteDeepChatAnswer = model === "gpt-5" && !workflowSkillId
              && (json.data?.status || json.status) === "succeeded"
              && (!fullResponseText.trim() || fullResponseText.trim() === outputText.trim())
            if (holdEssayAnswer) {
              if (!isValidEssayCorrectionResult(fullResponseText) && isValidEssayCorrectionResult(outputText)) {
                fullResponseText = outputText
              } else if (!fullResponseText.includes(outputText) && !outputText.includes(fullResponseText)) {
                fullResponseText += outputText
              }
            } else if (shouldBufferWorkflowSkill) {
              fullResponseText = outputText
            } else if (isCompleteDeepChatAnswer) {
              completedDeepChatAnswer = outputText.trim()
              fullResponseText = outputText
            } else {
              fullResponseText += outputText
            }
            hasReceivedContent = true
            console.log("🎨 [Workflow完成] 收集到输出文本:", { length: outputText.length })
            if (shouldBufferForDisplay && !allInOneStreamedAnswer) {
              enqueueAllInOneDisplayOnce(controller, outputText)
            } else if (!shouldBufferForDisplay && !holdEssayAnswer && !shouldBufferWorkflowSkill && !workflowNodeFailure) {
              enqueueSseEvent(controller, {
                event: "workflow_finished",
                data: { outputs: { text: outputText } },
              })
            }
          }
        }
      }

      const parsedUsage = parseDifyUsage(json)
      latestParsedUsage = parsedUsage
      if (parsedUsage.totalTokens > 0) totalTokens = parsedUsage.totalTokens
      if (parsedUsage.promptTokens > 0) promptTokens = parsedUsage.promptTokens
      if (parsedUsage.completionTokens > 0) completionTokens = parsedUsage.completionTokens
      updateTaskRun(taskRun.id, {
        status: "running",
        stage: "任务已完成，正在结算",
        progress: 95,
        workflowRunId,
        artifacts: extractArtifactsFromUnknown(outputs ?? fullResponseText),
      }).catch((error) => console.warn("[AI Task Trace] workflow finish update failed:", error))

      return false
    }

    const difyStreamDecoder = new TextDecoder()
    const transformStream = new TransformStream({
      async transform(chunk, controller) {
        // 🔥 首字节探测：当 transform 被调用时，说明流式数据已开始传输，取消 180s 超时
        if (!streamStatus.firstByteReceived) {
            streamStatus.firstByteReceived = true
            clearFirstByteTimeout()
            console.warn(`✅ [首字节探测] Dify 流式数据开始传输，已取消首字节超时定时器`)
            logPerf(taskRun.requestId, "dify_first_byte", apiStartedAt)
        }

        // 解析 chunk 提取 token 信息
        try {
          const text = difyStreamDecoder.decode(chunk, { stream: true })
          const outputText = model === "open-claw" ? rewriteOpenClawMediaReferencesWithSignedUrls(text, undefined, userId) : text

	          // 后端解析 Dify 原始 SSE 后只重发用户端需要的安全事件，避免节点、模型、工作流 ID 穿透到浏览器。

          // 🔥 追加到缓冲区，然后只处理完整的行
          // 完整的 SSE 数据行格式：data: {...}\n
          // 可能被 TCP 包分割成多块传输，需要跨 chunk 缓冲
          jsonBuffer += outputText

          // 按换行分割，处理所有完整的行
          const lines = jsonBuffer.split("\n")
          // 保留最后一行（可能是未完成的，等待下一个 chunk）
          jsonBuffer = lines.pop() || ""

          for (const line of lines) {
            if (!line.startsWith("data: ")) continue
            const data = line.slice(6).trim()
            if (data === "[DONE]") continue

            // 🔥 JSON 完整性检查：确保 JSON 字符串完整（以 } 或 ] 结尾）
            // 如果不完整，说明 SSE 数据行被分割了，保留到缓冲区等待下一个 chunk
            const trimmed = data.trim()
            if (trimmed.length > 0 && !trimmed.endsWith("}") && !trimmed.endsWith("]")) {
              // JSON 不完整（被字节边界分割），放回缓冲区等待下一个 chunk
              jsonBuffer = line + "\n" + jsonBuffer
              continue
            }

            try {
              const json = JSON.parse(data)
              if (json.event !== "ping") difyStreamStartedWork = true

	              // 🧠 记录工作流节点事件（用于前端思考过程显示）
	              if (json.event === 'node_started' || json.event === 'node_finished') {
	                console.log(`🧠 [工作流节点] ${json.event}: ${json.data?.title || json.title || '未知节点'}`)
	                const nodeData = json.data || {}
                  const nodeStatus = String(nodeData.status || json.status || "").toLowerCase()
                  const nodeTitle = String(nodeData.title || json.title || "正在处理")
                  if (json.event === "node_started") {
                    enqueueSseStatus(controller, {
                      stage: "正在分析内容",
                      progress: hasReceivedContent ? 60 : 30,
                    })
                  }
		                if (bufferedNodeEvents.length < 80) {
	                  bufferedNodeEvents.push({
	                    event: json.event,
	                    title: nodeTitle,
	                    node_id: nodeData.node_id || json.node_id,
	                    status: nodeData.status || json.status,
	                    workflow_run_id: nodeData.workflow_run_id || json.workflow_run_id,
	                  })
	                }
                  const nodeFailed = ["failed", "error"].includes(nodeStatus)
                    || ((shouldBufferEssayCorrection || shouldBufferWorkflowSkill) && ["exception", "cancelled", "canceled", "stopped"].includes(nodeStatus))
	                  if (json.event === "node_finished" && nodeFailed) {
	                    const title = sanitizePublicAiLabel(nodeTitle || "", "任务处理")
	                    const errorMessage = String(
                      nodeData.error ||
                      nodeData.error_message ||
                      json.error ||
	                      json.message ||
	                      `${title}处理失败`
	                    )
                      const nodeFailure = getDifyTerminalFailure(
                        { event: "error", message: errorMessage },
                        { publicMessage: difyFailurePublicMessage },
                      )
                      const publicErrorMessage = nodeFailure?.publicMessage || "任务处理失败，请稍后重试。本次未扣费。"
                      const publicErrorCode = nodeFailure?.code || (model === "open-claw" ? "OPENCLAW_NODE_FAILED" : "DIFY_NODE_FAILED")
	                    if (shouldBufferEssayCorrection) {
                        pendingEssayNodeFailure = {
                          message: publicErrorMessage,
                          code: publicErrorCode,
                        }
                        const isVisualNode = /(?:视觉|图像|图片|ocr|vision|image)/i.test(nodeTitle)
	                      console.warn(`[Essay Grading] node ${nodeStatus}; checking validated fallback output`, {
	                        requestId: taskRun.requestId,
	                        node: title,
                          isVisualNode,
	                      })
                        if (
                          isVisualNode
                          && await tryEssayGradeFallback("visual_node_failure", controller)
                        ) {
                          await finalizeDifyChatResponse(controller, "视觉节点失败后备用批改完成")
                          controller.terminate()
                          return
                        }
	                      updateTaskRun(taskRun.id, {
	                        status: "running",
	                        stage: isVisualNode ? "备用批改未返回结果，正在等待工作流终态" : "作文处理遇到异常，正在等待工作流终态",
	                        progress: 75,
	                        workflowRunId: nodeData.workflow_run_id || json.workflow_run_id || null,
                          errorMessage: publicErrorMessage,
                          errorCode: publicErrorCode,
	                        sanitizedError: sanitizeForTrace({ node: title, status: nodeStatus, error: errorMessage }) as Record<string, unknown>,
			                    }).catch((error) => console.warn("[AI Task Trace] essay node diagnostic update failed:", error))
	                    } else {
	                      workflowNodeFailure = {
	                        message: publicErrorMessage,
	                        code: publicErrorCode,
	                      }
                      if (!shouldBufferWorkflowSkill) enqueueSseError(controller, publicErrorMessage, workflowNodeFailure.code)
                      updateTaskRun(taskRun.id, {
                        status: "running",
                        stage: `${title}处理失败`,
                        progress: 95,
                        workflowRunId: nodeData.workflow_run_id || json.workflow_run_id || null,
                        errorMessage: publicErrorMessage,
                        errorCode: workflowNodeFailure.code,
                        sanitizedError: sanitizeForTrace({ node: title, status: nodeStatus, error: errorMessage }) as Record<string, unknown>,
		                    }).catch((error) => console.warn("[AI Task Trace] node failure update failed:", error))
                    }
	                  }
                    if (!hasReceivedContent) {
                      const finalNodeText = extractFinalNodeOutputText(json)
                      if (finalNodeText.trim()) {
                        finalNodeOutputText = finalNodeText
                        updateTaskRun(taskRun.id, {
                          status: "running",
                          stage: "已收到结果，正在整理",
                          progress: 90,
                        }).catch((error) => console.warn("[AI Task Trace] final node update failed:", error))
                      }
                      if (model === "open-claw") {
                        const openClawFinalNodeText = extractOpenClawFinalNodeText(json)
                        if (openClawFinalNodeText.trim()) {
                          openClawFinalOutputText = openClawFinalNodeText
                        }
                      }
                    }
	              }

              trackConversation(json, controller)

              // 🔥 收集响应文本内容（Chat API）
	              if (json.event === "message" && json.answer) {
                  if (model === "open-claw") {
                    appendOpenClawAnswerChunk(String(json.answer))
                    continue
                  }

                  const answerText = String(json.answer)
	                fullResponseText += answerText
	                hasReceivedContent = true
                  if (model === "vocab-card") {
                    const cleanAnswer = cleanVocabAnswer(answerText)
                    if (cleanAnswer) {
                      enqueueSseAnswer(controller, cleanAnswer)
                    }
                  } else if (model === BEIKE_PRO_MODEL) {
                    const cleanAnswer = sanitizeDifyAnswerForModel(answerText, model)
                    if (cleanAnswer) {
                      enqueueSseAnswer(controller, cleanAnswer)
                    }
                  } else if (shouldBufferForDisplay && shouldStreamAllInOneAnswer(json)) {
                    allInOneStreamedAnswer = true
                    enqueueSseAnswer(controller, answerText)
                  } else if (!shouldBufferForDisplay && !holdEssayAnswer && !shouldBufferWorkflowSkill && !workflowNodeFailure) {
                    enqueueSseAnswer(controller, answerText)
                  }
              }

              // 🔥 收集 Workflow API 的文本响应
              if (json.event === "text_chunk" || json.event === "agent_message") {
		                const text = model === "open-claw"
                      ? rewriteOpenClawMediaReferencesWithSignedUrls(sanitizeDifyAnswerForModel(json.data?.text || json.text || '', model), undefined, userId)
                      : sanitizeDifyAnswerForModel(json.data?.text || json.text || '', model)
	                if (text) {
		                  fullResponseText += text
		                  hasReceivedContent = true
		                  console.log(`🎨 [Workflow文本] 收集到文本:`, { length: text.length })
                      if (model === "vocab-card") {
                        const cleanedAnswer = cleanVocabAnswer(text)
                        if (cleanedAnswer) enqueueSseAnswer(controller, cleanedAnswer)
                      } else if (!shouldBufferForDisplay && !holdEssayAnswer && !shouldBufferWorkflowSkill && !workflowNodeFailure) {
                        enqueueSseEvent(controller, {
                          event: json.event,
                          text,
                          data: { text },
                        })
                      }
	                  const artifacts = model === "open-claw" ? extractArtifactsFromText(fullResponseText) : []
	                  if (artifacts.length > 0) {
	                    updateTaskRun(taskRun.id, {
	                      status: "running",
	                      stage: "已检测到生成文件",
	                      progress: 80,
	                      artifacts,
	                    }).catch((error) => console.warn("[AI Task Trace] artifact update failed:", error))
	                  }
	                }
	              }

	              // Handle all terminal events through one path so fatal errors
	              // and final workflow outputs follow the same billing policy.
              if (await processDifyTerminalEvent(json, controller)) return

              if (shouldBufferForDisplay && json.event === "message_end" && fullResponseText.trim() && !allInOneStreamedAnswer) {
                enqueueAllInOneDisplayOnce(controller, fullResponseText)
              }
              if (model === "open-claw" && json.event === "message_end") {
                const openClawDisplayText = emitOpenClawFallbackDisplay(controller)
                if (openClawDisplayText) {
                  console.log(`🎨 [OpenClaw] 消息结束后展示内容:`, { length: openClawDisplayText.length })
                }
              } else if (json.event === "message_end" && !holdEssayAnswer && !shouldBufferWorkflowSkill && !hasReceivedContent && finalNodeOutputText.trim()) {
                const displayText = isAllInOneAgent ? normalizeAllInOneAgentDisplay(finalNodeOutputText) : finalNodeOutputText
                enqueueSseAnswer(controller, displayText)
                fullResponseText = displayText
                hasReceivedContent = true
              }
              if (model === "open-claw" && json.event === "message_end" && !hasReceivedContent && !workflowNodeFailure) {
                const message = "高级创作本次没有返回可展示内容，请重新提交。当前任务未扣费。"
                workflowNodeFailure = {
                  message,
                  code: "OPENCLAW_EMPTY_UPSTREAM_RESPONSE",
                }
	                enqueueSseError(controller, message, workflowNodeFailure.code)
                updateTaskRun(taskRun.id, {
                  status: "running",
                  stage: "任务没有返回可展示内容",
                  progress: 95,
                  conversationId: conversationId || undefined,
                  errorMessage: message,
                  errorCode: workflowNodeFailure.code,
                  metadata: {
                    has_received_content: false,
                    total_tokens: totalTokens,
                    prompt_tokens: promptTokens,
                    completion_tokens: completionTokens,
                    dify_response_mode: actualDifyResponseMode,
                  },
                }).catch((error) => console.warn("[AI Task Trace] openclaw empty response update failed:", error))
              }

	              // 提取 token 使用量（Dify 在 message_end 事件中返回）
              if (json.event === "message_end" && json.metadata?.usage) {
                const parsedUsage = parseDifyUsage(json)
                latestParsedUsage = parsedUsage
                totalTokens = parsedUsage.totalTokens
                promptTokens = parsedUsage.promptTokens
                completionTokens = parsedUsage.completionTokens
                console.log(`📊 [Token统计] 输入: ${promptTokens}, 输出: ${completionTokens}, 总Token: ${totalTokens}`)
                updateTaskRun(taskRun.id, {
                  status: "running",
                  stage: "消息生成完成，正在结算",
                  progress: 95,
                  metadata: { total_tokens: totalTokens, prompt_tokens: promptTokens, completion_tokens: completionTokens },
                }).catch((error) => console.warn("[AI Task Trace] message_end update failed:", error))
              }

              const reachedDifyTerminalSuccess = json.event === "message_end"
                || (WORKFLOW_MODELS.has(model || "") && json.event === "workflow_finished")
              if (reachedDifyTerminalSuccess) {
                await finalizeDifyChatResponse(controller, `${json.event} 终态`)
                controller.terminate()
                return
              }
            } catch (e) {
              // 🔥 只有真正 JSON 格式错误才记录（而不是被截断的数据）
              if (e instanceof SyntaxError) {
                // JSON 仍然不完整，放回缓冲区
                jsonBuffer = line + "\n" + jsonBuffer
              } else {
                console.error(`❌ [Transform解析] 事件解析失败:`, e, `| 数据:`, data?.substring(0, 100))
              }
            }
          }
        } catch (e) {
          console.error(`❌ [Transform] transform阶段异常:`, e)
	          enqueueSseError(controller, "服务响应处理失败，请稍后重试", "DIFY_STREAM_TRANSFORM_FAILED")
        }
      },

      async flush(controller) {
        if (clientAborted) {
          console.warn("[Stream] 客户端连接已中断，跳过成功结算")
          return
        }
        const trailingText = difyStreamDecoder.decode()
        if (trailingText) {
          jsonBuffer += model === "open-claw"
            ? rewriteOpenClawMediaReferencesWithSignedUrls(trailingText, undefined, userId)
            : trailingText
        }
        // 🔥 处理缓冲区中剩余的未完成 JSON（流结束时的最后一条数据）
        if (jsonBuffer.trim().length > 0) {
          const line = jsonBuffer.trim()
          if (line.startsWith("data: ") && line !== "[DONE]") {
            const data = line.slice(6).trim()
            try {
              const json = JSON.parse(data)
              trackConversation(json, controller)
              if (await processDifyTerminalEvent(json, controller)) return
              // 处理最后一条消息的文本收集
              if (json.event === "message" && json.answer) {
                if (model === "open-claw") {
                  appendOpenClawAnswerChunk(String(json.answer))
                } else {
                  const answerText = String(json.answer)
                  fullResponseText += answerText
                  hasReceivedContent = true
                  if (model === "vocab-card") {
                    const cleanAnswer = cleanVocabAnswer(answerText)
                    if (cleanAnswer) {
                      enqueueSseAnswer(controller, cleanAnswer)
                    }
                  } else if (model === BEIKE_PRO_MODEL) {
                    const cleanAnswer = sanitizeDifyAnswerForModel(answerText, model)
                    if (cleanAnswer) {
                      enqueueSseAnswer(controller, cleanAnswer)
                    }
                  } else if (shouldBufferForDisplay && shouldStreamAllInOneAnswer(json)) {
                    allInOneStreamedAnswer = true
                    enqueueSseAnswer(controller, answerText)
                  } else if (!shouldBufferForDisplay && !holdEssayAnswer && !shouldBufferWorkflowSkill && !workflowNodeFailure) {
                    enqueueSseAnswer(controller, answerText)
                  }
                }
              }
	              if (json.metadata?.usage) {
	                const parsedUsage = parseDifyUsage(json)
	                latestParsedUsage = parsedUsage
	                totalTokens = parsedUsage.totalTokens
	                promptTokens = parsedUsage.promptTokens
	                completionTokens = parsedUsage.completionTokens
	              }
              const reachedDifyTerminalSuccess = json.event === "message_end"
                || (WORKFLOW_MODELS.has(model || "") && json.event === "workflow_finished")
              if (reachedDifyTerminalSuccess) {
                await finalizeDifyChatResponse(controller, `${json.event} 尾部终态`)
                return
              }
            } catch (e) {
              // 流结束时的最后数据仍然不完整，静默忽略
              console.warn(`⚠️ [Flush] 缓冲区剩余数据解析失败:`, e)
            }
          }
        }
        await finalizeDifyChatResponse(controller, "流结束")
	      }

    })

    const addLongTaskHeartbeat = (body: ReadableStream<Uint8Array>) => {
      const encoder = new TextEncoder()
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
      let heartbeatId: ReturnType<typeof setInterval> | null = null
      let noProgressTimeoutId: ReturnType<typeof setTimeout> | null = null
      let closed = false
      const heartbeatLabel = isAllInOneAgent
        ? "all-in-one-keepalive"
        : model === "open-claw"
          ? "openclaw-keepalive"
          : "dify-keepalive"

      const stopHeartbeat = () => {
        closed = true
        if (heartbeatId) {
          clearInterval(heartbeatId)
          heartbeatId = null
        }
        if (noProgressTimeoutId) clearTimeout(noProgressTimeoutId)
      }

      return new ReadableStream<Uint8Array>({
        start(controller) {
          reader = body.getReader()
          if (canRetryIdleDeepChat()) {
            noProgressTimeoutId = setTimeout(() => {
              if (closed || !canRetryIdleDeepChat()) return
              noteDifyStreamTimeout("idle")
              streamStatus.controller?.abort()
            }, Math.max(1, DEEP_CHAT_NO_PROGRESS_TIMEOUT_MS - (nowMs() - apiStartedAt)))
            noProgressTimeoutId.unref?.()
          }
          heartbeatId = setInterval(() => {
            if (closed) return
            try {
              controller.enqueue(encoder.encode(`: ${heartbeatLabel} ${Date.now()}\n\n`))
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({
                event: "status",
                stage: "连接正常，任务仍在处理中",
                heartbeat: Date.now(),
              })}\n\n`))
            } catch {
              stopHeartbeat()
            }
          }, 15_000)

          ;(async () => {
            try {
              while (true) {
                const { done, value } = await reader!.read()
                if (done) break
                if (value) controller.enqueue(value)
              }
              stopHeartbeat()
              controller.close()
            } catch (error) {
              stopHeartbeat()
              if (error instanceof DifyStreamTimeoutError || streamStatus.timeoutReason) {
                const timeoutReason: "first_byte" | DifyStreamTimeoutReason = error instanceof DifyStreamTimeoutError
                  ? error.reason
                  : streamStatus.timeoutReason || "first_byte"
                const failure = getDifyStreamTimeoutFailure(timeoutReason)
                try {
                  const recovered = await handleDifyStreamTimeout(timeoutReason, controller)
                  if (!recovered) {
                    enqueueSseError(controller, failure.message, failure.code)
                  }
                  controller.close()
                } catch {
                  controller.error(error)
                }
                return
              }
              controller.error(error)
            }
          })()
        },
        async cancel(reason) {
          stopHeartbeat()
          await reader?.cancel(reason).catch(() => undefined)
        },
      })
    }

    // 返回经过 transform 处理的流
    const isLongDifyStream = model === "open-claw" || isAllInOneAgent || model === BEIKE_PRO_MODEL
    const streamIdleTimeoutMs = isLongDifyStream
      ? LONG_DIFY_STREAM_IDLE_TIMEOUT_MS
      : DEFAULT_DIFY_STREAM_IDLE_TIMEOUT_MS
    const streamMaxDurationMs = isLongDifyStream
      ? LONG_DIFY_STREAM_MAX_DURATION_MS
      : DEFAULT_DIFY_STREAM_MAX_DURATION_MS
    const watchedDifyBody = response.body
      ? withDifyStreamWatchdog(response.body, {
          idleTimeoutMs: streamIdleTimeoutMs,
          maxDurationMs: streamMaxDurationMs,
          onTimeout: noteDifyStreamTimeout,
        })
      : null
    const transformedBody = watchedDifyBody?.pipeThrough(transformStream)
    if (!transformedBody) {
      console.error(`❌ [Stream错误] pipeThrough返回undefined! response.body=${response.body === null ? 'null' : 'not-null'}`)
      clearFirstByteTimeout()
      streamStatus.controller?.abort()
      if (await tryEssayGradeFallback("empty_dify_response_body")) {
        const fallbackBody = new ReadableStream<Uint8Array>({
          async start(controller) {
            await finalizeDifyChatResponse(controller, "空响应体后备用作文批改完成")
            controller.close()
          },
        })
        return new Response(fallbackBody, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            "Content-Encoding": "none",
            "X-Request-Id": taskRun.requestId,
          },
        })
      }
      taskCompleted = true
      const message = "服务暂时没有返回可展示内容，请稍后重试。本次未扣费。"
      workflowNodeFailure = { message, code: "DIFY_EMPTY_RESPONSE_BODY" }
      fireAndForget(
        "AI Task Trace empty response body",
        taskRunCreatePromise
          .catch((error) => {
            console.warn("[AI Task Trace] create before empty body failure failed:", error instanceof Error ? error.message : String(error))
          })
          .then(() => withTimeout(
            updateTaskRun(taskRun.id, {
              status: "failed",
              stage: "上游响应体为空",
              progress: 100,
              errorMessage: message,
              errorCode: workflowNodeFailure?.code || "DIFY_EMPTY_RESPONSE_BODY",
              metadata: {
                failure_phase: "response_body",
                dify_response_mode: actualDifyResponseMode,
              },
            }),
            TASK_TRACE_FINALIZE_TIMEOUT_MS,
            "dify-chat.empty-response-body-trace",
          )),
      )
      return Response.json({
        error: message,
        code: workflowNodeFailure.code,
        requestId: taskRun.requestId,
      }, {
        status: 502,
        headers: { "X-Request-Id": taskRun.requestId },
      })
    }
    const responseBody = addLongTaskHeartbeat(transformedBody)
    request.signal.addEventListener("abort", () => {
      if (taskCompleted) return
      clientAborted = true
      const modelLabel = getTraceModelDisplayName(model)
      if (streamStatus.timeoutId) {
        clearFirstByteTimeout()
      }
      streamStatus.controller?.abort()
      updateTaskRun(taskRun.id, {
        status: "cancelled",
        stage: "客户端连接中断",
        progress: hasReceivedContent ? 80 : 100,
        conversationId: conversationId || undefined,
        upstreamTaskId: difyMessageId || undefined,
        errorMessage: `浏览器或网络连接在 ${modelLabel} 响应完成前中断`,
        errorCode: "CLIENT_STREAM_ABORTED",
        metadata: {
          response_length: fullResponseText.length,
          has_received_content: hasReceivedContent,
          model,
        },
      }).catch((error) => console.warn("[AI Task Trace] client abort update failed:", error))
    }, { once: true })
	    console.warn(`✅ [Stream开始] 开始返回流式响应给前端，body locked: ${transformedBody.locked}`)
	    return new Response(responseBody, {
	        headers: {
	          "Content-Type": "text/event-stream",
	          "Cache-Control": "no-cache",
	          "Connection": "keep-alive",
	          "X-Accel-Buffering": "no",
	          "Content-Encoding": "none",
	          "X-Request-Id": taskRun.requestId,
	        },
	    })

	  } catch (error: unknown) {
	    const err = error instanceof Error ? error : new Error(String(error))
	    console.error("❌ 后端致命错误:", err.message);
        const publicMessage = sanitizePublicAiError(err.message, "服务暂时不可用，请稍后重试。")
	    const fallbackRequestId = request.headers.get("X-Request-Id")
	    if (fallbackRequestId) {
	      fireAndForget(
          "AI Task Trace fatal failure",
          withTimeout(
            updateTaskRun(fallbackRequestId, {
	            status: "failed",
	            stage: "服务端致命错误",
	            progress: 100,
	            errorMessage: publicMessage,
	            errorCode: "DIFY_FATAL",
	            sanitizedError: sanitizeForTrace({ message: err.message, stack: err.stack }) as Record<string, unknown>,
	          }),
            TASK_TRACE_FINALIZE_TIMEOUT_MS,
            "dify-chat.fatal-failure-trace",
          ),
        )
	    }
	    return new Response(JSON.stringify({ error: publicMessage }), { status: 500 })
	  }
}
