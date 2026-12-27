import { createHash } from "node:crypto"
import { inspectEssayDraft, parseEssayLengthGoal } from "@/lib/essay-draft-length"
import { sanitizeAssistantMessageForPublicDisplay } from "@/lib/chat-error-sanitizer"
import { sanitizeDifyAnswerForModel } from "@/lib/dify-answer-cleanup"
import { isValidEssayCorrectionResult } from "@/lib/essay-correction-result"

// A reconnect reads the original Dify report. Reuse an already delivered adjustment
// only for the same authenticated task and exact draft, without paid work on GET.
export type EssayRevisionTask = { userId: string; requestId: string; conversationId: string }
const shared = globalThis as typeof globalThis & { essayRevisions?: Map<string, string> }
const revisions = shared.essayRevisions ??= new Map<string, string>()

function revisionKey(task: EssayRevisionTask, body: string) {
  return createHash('sha256').update(JSON.stringify([task.userId, task.requestId, task.conversationId, body])).digest('hex')
}

export function rememberRevision(task: EssayRevisionTask, body: string, revision: string) {
  const key = revisionKey(task, body)
  if (revisions.size >= 48) revisions.delete(revisions.keys().next().value!)
  revisions.set(key, revision)
  setTimeout(() => revisions.delete(key), 180_000).unref()
}

type DifyMessage = {
  id?: unknown
  conversation_id?: unknown
  created_at?: unknown
  status?: unknown
  answer?: unknown
  query?: unknown
}

/** Match one upstream message to one task; never return a nearby user's other report. */
export function selectRecoveredEssayResult(
  messages: unknown,
  task: { conversation_id?: string | null; created_at?: string | null; upstream_task_id?: string | null },
  owner?: { userId: string; requestId: string },
): string | null {
  if (!Array.isArray(messages) || !task.conversation_id || !task.created_at) return null
  const createdSeconds = Date.parse(task.created_at) / 1000
  if (!Number.isFinite(createdSeconds)) return null

  const candidates = (messages as DifyMessage[]).filter((message) => {
    if (message.conversation_id !== task.conversation_id) return false
    if (task.upstream_task_id && message.id !== task.upstream_task_id) return false
    const messageSeconds = Number(message.created_at)
    return Number.isFinite(messageSeconds) && Math.abs(messageSeconds - createdSeconds) <= 15
  })
  if (candidates.length !== 1) return null

  const message = candidates[0]
  if (message.status !== "normal" || typeof message.answer !== "string") return null
  const answer = sanitizeAssistantMessageForPublicDisplay(sanitizeDifyAnswerForModel(message.answer, "standard"))
  if (!isValidEssayCorrectionResult(answer)) return null
  const goal = typeof message.query === "string" ? parseEssayLengthGoal(message.query) : null
  const checked = inspectEssayDraft(answer, goal)
  if (!owner || !checked.draft) return checked.report
  const key = revisionKey({ ...owner, conversationId: task.conversation_id }, checked.draft.body)
  const revision = revisions.get(key)
  return revision ? checked.draft.render(revision) : checked.report
}
