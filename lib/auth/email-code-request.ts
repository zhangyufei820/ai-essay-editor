const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_BODY_BYTES = 1024

export function normalizeEmailAddress(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : ""
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : null
}

export function normalizeEmailCode(value: unknown) {
  const code = typeof value === "string" ? value.trim() : ""
  return /^(?:\d{6}|\d{8})$/.test(code) ? code : null
}

export function isEmailCodeJsonRequest(request: Request) {
  return request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json"
}

export async function readEmailCodeRequest(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) return null

  const decoder = new TextDecoder()
  let body = ""
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_BODY_BYTES) {
        await reader.cancel()
        return null
      }
      body += decoder.decode(value, { stream: true })
    }
    const payload: unknown = JSON.parse(body + decoder.decode())
    return payload && typeof payload === "object" && !Array.isArray(payload)
      ? payload as Record<string, unknown>
      : null
  } catch {
    return null
  }
}
