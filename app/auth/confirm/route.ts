import { isAuthRetryableFetchError, type EmailOtpType } from "@supabase/supabase-js"
import { type NextRequest, NextResponse } from "next/server"
import { handleReferralSignup } from "@/lib/credits"
import { getPublicAppUrl } from "@/lib/public-app-url"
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
    try {
      // Use the user returned by this verification, rather than an existing browser session.
      const user = verification.data.user
      const referralCode = user?.user_metadata?.referral_code
      if (user?.email_confirmed_at && typeof referralCode === "string" && referralCode.trim()) {
        if (!(await handleReferralSignup(user.id, referralCode.trim()))) {
          console.warn("[Auth Confirm] Referral settlement did not complete")
        }
      }
    } catch {
      console.error("[Auth Confirm] Referral settlement failed")
    }
    return confirmationRedirect(redirectTo, status)
  }

  const { error } = verification
  const unavailable = isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500
  return confirmationError(status, unavailable ? "confirmation_unavailable" : "verification_failed")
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

  const form = await request.formData().catch(() => null)
  const tokenHash = form?.get("token_hash")
  if (!isSignupEmailTokenHash(tokenHash)) {
    return confirmationError(303)
  }

  // The signed email token is sufficient even when the signup browser is unavailable.
  return finishConfirmation(tokenHash, "signup", "/chat?welcome=true", 303)
}
