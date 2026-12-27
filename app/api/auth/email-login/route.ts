import { NextResponse, type NextRequest } from "next/server"
import { isEmailCodeJsonRequest, normalizeEmailAddress, normalizeEmailCode, readEmailCodeRequest } from "@/lib/auth/email-code-request"
import { logger } from "@/lib/logger"
import { applyRateLimit } from "@/lib/rate-limit"
import { rejectUntrustedOrigin } from "@/lib/security/request"
import { createServerClient } from "@/lib/supabase/server"

function respond(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } })
}

export async function POST(request: NextRequest) {
  if (process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN !== "1") {
    return respond({ error: "邮箱验证码登录暂未开放。" }, 404)
  }

  const originError = rejectUntrustedOrigin(request)
  if (originError) return originError

  if (!isEmailCodeJsonRequest(request)) {
    return respond({ error: "请求格式不正确。" }, 415)
  }

  const throttled = applyRateLimit(request, { keyPrefix: "email-login", maxRequests: 20 })
  if (throttled) return throttled

  const payload = await readEmailCodeRequest(request)
  const action = payload?.action
  const email = normalizeEmailAddress(payload?.email)
  if ((action !== "send" && action !== "verify") || !email) {
    return respond({ error: "请检查邮箱地址。" }, 400)
  }

  if (action === "send") {
    const sendThrottled = applyRateLimit(request, { keyPrefix: "email-login-send", maxRequests: 5 })
    if (sendThrottled) return sendThrottled
  }

  try {
    if (action === "send") {
      const supabase = await createServerClient()
      const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
      // Give existing and unknown addresses the same public reply.
      if (error?.status === 429) return respond({ error: "发送太频繁，请稍后重试。" }, 429)
      if (error && (error.status === undefined || error.status >= 500)) {
        logger.warn("[auth] native sign-in email delivery failed", { status: error.status })
        return respond({ error: "验证码暂时无法发送，请稍后重试。" }, 503)
      }
      return respond({ success: true })
    }

    const code = normalizeEmailCode(payload?.code)
    if (!code) return respond({ error: "请输入邮件中完整的验证码。" }, 400)

    const supabase = await createServerClient()
    // Scope verification to login codes. GoTrue's generic "email" type also accepts signup codes.
    const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "magiclink" })
    if (error?.status === 429) {
      return respond({ error: "验证次数过多，请稍后重试。" }, 429)
    }
    if (error && (error.status === undefined || error.status >= 500)) {
      logger.warn("[auth] native email sign-in verification unavailable", { status: error.status })
      return respond({ error: "邮箱登录暂时不可用，请稍后重试。" }, 503)
    }
    if (error || !data.session || !data.user?.id) {
      return respond({ error: "验证码无效或已过期，请检查后重试。" }, 400)
    }

    return respond({ user: { id: data.user.id, email: data.user.email ?? null } })
  } catch {
    logger.warn("[auth] native email sign-in unavailable")
    return respond({ error: "邮箱登录暂时不可用，请稍后重试。" }, 503)
  }
}
