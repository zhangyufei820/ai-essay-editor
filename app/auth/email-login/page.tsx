import { safeInternalRedirectPath } from "@/lib/security/redirect"
import EmailCodeLogin from "./email-code-login"
import LegacyEmailLogin from "./legacy-email-login"

export const dynamic = "force-dynamic"

export default async function EmailLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string | string[]; ref?: string | string[] }>
}) {
  if (process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN !== "1") return <LegacyEmailLogin />

  const { redirect, ref } = await searchParams
  const requestedDestination = safeInternalRedirectPath(typeof redirect === "string" ? redirect : null, "/chat")
  const destination = requestedDestination.startsWith("//") ? "/chat" : requestedDestination

  const signupQuery = new URLSearchParams()
  if (typeof ref === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(ref)) signupQuery.set("ref", ref)
  if (typeof redirect === "string") signupQuery.set("redirect", destination)

  const query = signupQuery.toString()
  return <EmailCodeLogin destination={destination} signupHref={query ? `/auth/sign-up?${query}` : "/auth/sign-up"} />
}
