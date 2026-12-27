import { getDifyCredentialForModel } from '@/lib/dify-credentials'
import { internalDifyFetch } from '@/lib/internal-dify-fetch'
import { buildDifyServiceUser } from '@/lib/openclaw-dify-user'

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

type HistoryMessage = { id: string; role: string; content: string; created_at: string }
type Attachment = { id: string; name: string; messageId: string; preview: URL }

// The caller has already checked ownership of this local session. Dify must also
// match the original application, end user, conversation and user message.
export async function readChatAttachments(session: Record<string, unknown>, messages: HistoryMessage[]) {
  const base = process.env.DIFY_INTERNAL_URL || process.env.DIFY_BASE_URL
  const { id, ai_model: model, user_id: userId, dify_conversation_id: conversationId } = session
  if (!base || typeof model !== 'string' || !model || typeof userId !== 'string' || !userId ||
      typeof conversationId !== 'string' || !UUID.test(conversationId)) return []
  const { credential } = getDifyCredentialForModel(model)
  if (!credential) return []
  const user = buildDifyServiceUser({ model, userId, sessionId: id, conversationId })
  const query = new URLSearchParams({ user, conversation_id: conversationId, limit: '100' })
  const signal = AbortSignal.timeout(2500)
  const prompts = messages.filter(message => message.role === 'user' && typeof message.content === 'string')
  const attachments: Attachment[] = []
  // Use a single time budget for pagination. Message history also works when Dify is offline.
  for (let page = 0; page < Math.ceil(messages.length / 100); page++) {
    const response = await internalDifyFetch(`${base.replace(/\/$/, '')}/messages?${query}`, {
      headers: { Authorization: `Bearer ${credential}` }, redirect: 'error', cache: 'no-store', signal,
    })
    if (!response.ok) break
    const { data, has_more } = await response.json()
    if (!Array.isArray(data) || !data.length) break
    for (const item of data) {
      if (item.conversation_id !== conversationId || typeof item.query !== 'string' || !Array.isArray(item.message_files)) continue
      const matches = prompts.filter(message => message.content.trim() === item.query.trim() &&
        Math.abs(Date.parse(message.created_at) - item.created_at * 1000) < 300_000)
      if (matches.length !== 1) continue
      for (const file of item.message_files) {
        const fileId = file?.upload_file_id
        if (file?.belongs_to !== 'user' || typeof fileId !== 'string' || !UUID.test(fileId) ||
            typeof file.url !== 'string' || typeof file.filename !== 'string') continue
        const preview = new URL(file.url, base)
        if (preview.origin !== new URL(base).origin || preview.pathname !== `/files/${fileId}/file-preview` ||
            !preview.searchParams.has('sign') || preview.username || preview.password) continue
        attachments.push({ id: fileId, name: file.filename, messageId: matches[0].id, preview })
      }
    }
    if (!has_more || !UUID.test(data[0]?.id) || data[0].id === query.get('first_id')) break
    query.set('first_id', data[0].id)
  }
  return attachments
}

export async function downloadChatAttachment(file: Attachment) {
  // Re-fetch the signed URL server-side. Never forward the application credential or a client URL.
  const response = await internalDifyFetch(file.preview.href, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok || !response.body) throw new Error('Attachment unavailable')
  const name = file.name.replace(/[\r\n/\\]/g, '_') || 'attachment'
  const encoded = encodeURIComponent(name).replace(/'/g, '%27')
  return new Response(response.body, {
    headers: {
      'Cache-Control': 'private, no-store',
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encoded}`,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
