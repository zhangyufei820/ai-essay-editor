import { isAuthRetryableFetchError, type EmailOtpType, type User } from "@supabase/supabase-js"
import { type NextRequest, NextResponse } from "next/server"
import { isEmailCodeJsonRequest, normalizeEmailAddress, normalizeEmailCode, readEmailCodeRequest } from "@/lib/auth/email-code-request"
import { handleReferralSignup } from "@/lib/credits"
import { getPublicAppUrl } from "@/lib/public-app-url"
import { applyRateLimit } from "@/lib/rate-limit"
import { createClient } from "@/lib/supabase/server"
import { safeInternalRedirectPath } from "@/lib/security/redirect"
import { rejectUntrustedOrigin } from "@/lib/security/request"
import { isSignupEmailTokenHash } from "@/lib/signup-email-confirmation"

async function finishConfirmation(tokenHash: string, type: EmailOtpType, next: string, status: 303 | 307) {
  const redirectTo = new URL(next, getPublicAppUrl())
  redirectTo.searchParams.delete("token_hash")
  redirectTo.searchParams.delete("type")
  redirectTo.searchParams.delete("next")

  let verification
  try {
    const supabase = await createClient()
    verification = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
  } catch {
    return confirmationError(status, "confirmation_unavailable")
  }
  if (!verification.error) {
    // Only settle against the user from this verification.
    if (type === "signup") await settleVerifiedReferral(verification.data.user)
    return confirmationRedirect(redirectTo, status)
  }

  const { error } = verification
  const unavailable = isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500
  return confirmationError(status, unavailable ? "confirmation_unavailable" : "verification_failed")
}

async function settleVerifiedReferral(user: User | null) {
  const referralCode = user?.user_metadata?.referral_code
  if (!user?.email_confirmed_at || user.app_metadata?.legacy_email_binding || typeof referralCode !== "string" || !referralCode.trim()) return

  try {
    if (!(await handleReferralSignup(user.id, referralCode.trim()))) {
      console.warn("[Auth Confirm] Referral settlement did not complete")
    }
  } catch {
    console.error("[Auth Confirm] Referral settlement failed")
  }
}

function jsonConfirmation(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  })
}

async function confirmRegistrationCode(request: NextRequest) {
  const limited = applyRateLimit(request, { keyPrefix: "confirm-registration-code", maxRequests: 12 })
  if (limited) return limited

  const payload = await readEmailCodeRequest(request)
  const email = normalizeEmailAddress(payload?.email)
  const code = normalizeEmailCode(payload?.code)
  if (!email || !code) return jsonConfirmation({ error: "请检查邮箱地址和邮件中的注册验证码。" }, 400)

  try {
    const supabase = await createClient()
    const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "signup" })
    if (error && (isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500)) {
      return jsonConfirmation({ error: "邮箱确认暂时不可用，请稍后重试。" }, 503)
    }
    if (error?.status === 429) return jsonConfirmation({ error: "验证次数过多，请稍后重试。" }, 429)
    if (error || !data.session || !data.user?.email_confirmed_at) {
      return jsonConfirmation({ error: "注册验证码无效或已过期，请重试或重发确认邮件。" }, 400)
    }

    await settleVerifiedReferral(data.user)
    return jsonConfirmation({ user: { id: data.user.id, email: data.user.email ?? null } })
  } catch {
    return jsonConfirmation({ error: "邮箱确认暂时不可用，请稍后重试。" }, 503)
  }
}

function confirmationRedirect(url: URL, status: 303 | 307) {
  const response = NextResponse.redirect(url, status)
  response.headers.set("Cache-Control", "no-store")
  response.headers.set("Referrer-Policy", "no-referrer")
  return response
}

function confirmationError(status: 303 | 307, code = "verification_failed") {
  const url = new URL("/auth/error", getPublicAppUrl())
  url.searchParams.set("error", code)
  return confirmationRedirect(url, status)
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const token_hash = searchParams.get("token_hash")
  const type = searchParams.get("type") as EmailOtpType | null
  const next = safeInternalRedirectPath(searchParams.get("next"), "/chat")

  if (token_hash && type) {
    return finishConfirmation(token_hash, type, next, 307)
  }
  return confirmationError(307)
}

export async function POST(request: NextRequest) {
  const originRejected = rejectUntrustedOrigin(request)
  if (originRejected) return originRejected
  if (isEmailCodeJsonRequest(request)) return confirmRegistrationCode(request)

  const form = await request.formData().catch(() => null)
  const tokenHash = form?.get("token_hash")
  if (!isSignupEmailTokenHash(tokenHash)) {
    return confirmationError(303)
  }

  // The signed email token is sufficient even when the signup browser is unavailable.
  return finishConfirmation(tokenHash, "signup", "/chat?welcome=true", 303)
}
