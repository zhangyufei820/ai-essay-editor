import { connection } from "next/server"
import { redirect } from "next/navigation"
import LegacyAuthingLogin from "./legacy-authing-login"
import { safeInternalRedirectPath } from "@/lib/security/redirect"

type LoginParams = Record<string, string | string[] | undefined>

export default async function LoginPage({ searchParams }: { searchParams: Promise<LoginParams> }) {
  await connection()
  const params = await searchParams
  if (process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN !== "1" || params.method === "phone") {
    return <LegacyAuthingLogin />
  }

  const emailLoginParams = new URLSearchParams()
  if (typeof params.redirect === "string") {
    emailLoginParams.set("redirect", safeInternalRedirectPath(params.redirect, "/chat"))
  }
  if (typeof params.ref === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(params.ref)) {
    emailLoginParams.set("ref", params.ref)
  }

  const query = emailLoginParams.toString()
  redirect(query ? `/auth/email-login?${query}` : "/auth/email-login")
}
