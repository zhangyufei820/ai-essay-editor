"use client"

import {
  AlertV2 as Alert,
  AlertV2Description as AlertDescription,
  ButtonV2 as Button,
  CardV2 as Card,
  CardV2Content as CardContent,
  CardV2Description as CardDescription,
  CardV2Header as CardHeader,
  CardV2Title as CardTitle,
  InputV2 as Input,
  LabelV2 as Label
} from "@/components/ui/v2"
import type React from "react"

import { isAuthError } from "@supabase/supabase-js"
import { normalizeEmailCode } from "@/lib/auth/email-code-request"
import { replaceLegacyAuthWithSupabaseIdentity } from "@/lib/client-auth"
import { safeInternalRedirectPath } from "@/lib/security/redirect"
import { createClient } from "@/lib/supabase/client"
import { getPublicAppUrl } from "@/lib/public-app-url"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { IconInvite, IconSealCheck } from "@/components/icons/v2"

const RESEND_COOLDOWN_MS = 60_000

function getMailError(error: unknown, action: "signup" | "resend") {
  if (isAuthError(error)) {
    if (error.code === "over_email_send_rate_limit" || /email rate limit exceeded/i.test(error.message)) {
      return /(?:once every|after) \d+ seconds?/i.test(error.message)
        ? "确认邮件发送太频繁，请稍等后再试。"
        : "确认邮件发送量已达上限，请稍后再试。"
    }
    if (error.status === 429) return "操作太频繁，请稍等后再试。"
    if (error.code === "email_address_invalid") return "请检查邮箱地址是否正确。"
    if (error.code === "weak_password") return "密码强度不足，请换一个更安全的密码。"
  }

  return action === "signup" ? "暂时无法提交注册，请稍后再试。" : "暂时无法重发确认邮件，请稍后再试。"
}

export default function SignUpPage() {
  const searchParams = useSearchParams()
  const referralCode = searchParams.get("ref")?.trim()
  const destination = safeInternalRedirectPath(searchParams.get("redirect"), "/chat?welcome=true")
  const redirect = destination.startsWith("//") ? "/chat?welcome=true" : destination
  const emailRedirectTo = `${getPublicAppUrl()}/auth/callback?next=${encodeURIComponent(redirect)}`

  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [repeatPassword, setRepeatPassword] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [phone, setPhone] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState<"signup" | "resend" | "confirm" | null>(null)
  const [signupCode, setSignupCode] = useState("")
  const [emailSent, setEmailSent] = useState(false)
  const [resendAfter, setResendAfter] = useState<Record<string, number>>({})
  const [now, setNow] = useState(0)
  const isSending = useRef(false)
  const emailInput = useRef<HTMLInputElement>(null)
  const normalizedEmail = email.trim().toLowerCase()
  const resendSeconds = Math.max(0, Math.ceil(((resendAfter[normalizedEmail] || 0) - now) / 1000))
  const isCoolingDown = resendSeconds > 0

  useEffect(() => {
    if (!isCoolingDown) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isCoolingDown])

  function startResendCooldown() {
    const startedAt = Date.now()
    setNow(startedAt)
    setResendAfter((previous) => ({ ...previous, [normalizedEmail]: startedAt + RESEND_COOLDOWN_MS }))
  }

  function showConfirmation() {
    setEmail(normalizedEmail)
    setPassword("")
    setRepeatPassword("")
    setSignupCode("")
    setEmailSent(true)
  }

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSending.current || (resendAfter[normalizedEmail] || 0) > Date.now()) return
    setError(null)

    if (password !== repeatPassword) {
      setError("两次输入的密码不一致")
      return
    }

    if (password.length < 6) {
      setError("密码长度至少为6位")
      return
    }

    isSending.current = true
    setSending("signup")
    try {
      const supabase = createClient()
      if (!supabase) throw new Error("Auth unavailable")

      const metadata: Record<string, string> = {
        display_name: displayName.trim(),
      }

      if (phone.trim()) {
        metadata.phone = phone.trim()
      }

      if (referralCode) {
        metadata.referral_code = referralCode
      }

      const { error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          emailRedirectTo,
          data: metadata,
        },
      })

      if (error) throw error

      startResendCooldown()
      showConfirmation()
    } catch (error: unknown) {
      if (isAuthError(error) && error.status === 429) startResendCooldown()
      setError(getMailError(error, "signup"))
    } finally {
      isSending.current = false
      setSending(null)
    }
  }

  const handleResend = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (isSending.current || (resendAfter[normalizedEmail] || 0) > Date.now()) return
    if (!emailSent) {
      const emailInput = event.currentTarget.form?.querySelector<HTMLInputElement>('input[type="email"]')
      if (!emailInput?.validity.valid) {
        setError("请输入有效的邮箱地址。")
        emailInput?.focus()
        return
      }
    }

    isSending.current = true
    setSending("resend")
    setError(null)
    try {
      const supabase = createClient()
      if (!supabase) throw new Error("Auth unavailable")

      const { error } = await supabase.auth.resend({
        type: "signup",
        email: normalizedEmail,
        options: { emailRedirectTo },
      })
      if (error) throw error

      showConfirmation()
    } catch (error: unknown) {
      setError(getMailError(error, "resend"))
    } finally {
      startResendCooldown()
      isSending.current = false
      setSending(null)
    }
  }

  const handleConfirmCode = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSending.current || !normalizeEmailCode(signupCode)) return

    isSending.current = true
    setSending("confirm")
    setError(null)
    try {
      const response = await fetch("/auth/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail, code: signupCode }),
        redirect: "error",
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || !payload.user?.id) {
        setError(payload.message || payload.error || "邮箱确认暂时不可用，请稍后重试。")
        return
      }

      replaceLegacyAuthWithSupabaseIdentity(payload.user)
      window.location.replace(redirect)
    } catch {
      setError("邮箱确认暂时不可用，请稍后重试。")
    } finally {
      isSending.current = false
      setSending(null)
    }
  }

  function handleAlreadyHaveCode() {
    if (!emailInput.current?.reportValidity()) return
    setError(null)
    showConfirmation()
  }

  const resendButton = (
    <Button type="button" variant="outline" className="w-full" disabled={Boolean(sending) || isCoolingDown} onClick={handleResend}>
      {sending === "resend" ? "发送中…" : isCoolingDown ? `${resendSeconds} 秒后可重发` : "重发确认邮件"}
    </Button>
  )

  if (emailSent) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center p-6 md:p-10 bg-gradient-to-br from-green-50 to-blue-50">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center space-y-4">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--ink-100)]">
              <IconSealCheck className="h-10 w-10 text-[var(--ink-600)]" />
            </div>
            <CardTitle className="text-2xl">确认您的邮箱</CardTitle>
            <CardDescription className="text-base">
              如果注册申请已提交且尚未确认，请查看 <strong className="text-[var(--ink-900)]">{email}</strong> 是否收到确认邮件。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Alert>
              <IconInvite className="h-4 w-4" />
              <AlertDescription className="space-y-2">
                <p>输入邮件中的 注册验证码，或点击邮件中的确认链接。收不到时请检查垃圾邮件，也可以重发。</p>
              </AlertDescription>
            </Alert>

            <form method="post" className="space-y-3" onSubmit={handleConfirmCode}>
              <div className="space-y-2">
                <Label htmlFor="signup-email-code">注册验证码</Label>
                <Input
                  id="signup-email-code"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}([0-9]{2})?"
                  autoComplete="one-time-code"
                  maxLength={8}
                  required
                  value={signupCode}
                  onChange={(event) => setSignupCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
                  disabled={Boolean(sending)}
                />
              </div>
              {error && <p role="alert" className="text-sm text-[var(--seal-500)]">{error}</p>}
              <Button type="submit" className="w-full" disabled={Boolean(sending) || !normalizeEmailCode(signupCode)}>
                {sending === "confirm" ? "正在确认…" : "用验证码确认注册"}
              </Button>
            </form>
            {resendButton}
            <Button asChild className="w-full" size="lg">
              <Link href="/auth/email-login">前往邮箱登录</Link>
            </Button>
            <Button type="button" variant="ghost" className="w-full" disabled={Boolean(sending)} onClick={() => {
              setError(null)
              setEmailSent(false)
            }}>
              更换邮箱
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-md">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">注册账户</CardTitle>
            <CardDescription>
              创建您的创意作文批改师账户
              {referralCode && <span className="block mt-2 text-[var(--ink-600)]">使用推荐码并完成邮箱确认后，双方各获得1000积分。</span>}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form method="post" onSubmit={handleSignUp}>
              <div className="flex flex-col gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="display-name">昵称</Label>
                  <Input
                    id="display-name"
                    placeholder="您的昵称"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="email">邮箱</Label>
                  <Input
                    id="email"
                    ref={emailInput}
                    type="email"
                    autoComplete="email"
                    placeholder="your@email.com"
                    required
                    readOnly={Boolean(sending)}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      setNow(Date.now())
                    }}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="phone">手机号（可选）</Label>
                  <Input
                    id="phone"
                    type="tel"
                    placeholder="13800138000"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="password">密码</Label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="至少6位字符"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="repeat-password">确认密码</Label>
                  <Input
                    id="repeat-password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="再次输入密码"
                    required
                    value={repeatPassword}
                    onChange={(e) => setRepeatPassword(e.target.value)}
                  />
                </div>

                <div className="rounded-[var(--radius-soft)] bg-[var(--ink-50)] p-3 text-sm">
                  <p className="font-medium text-[var(--ink-900)]">🎁 注册即送1000积分</p>
                  <p className="text-[var(--ink-700)] mt-1">可用于AI对话、作文批改等功能</p>
                </div>

                {error && <p role="alert" className="text-sm text-[var(--seal-500)]">{error}</p>}
                <Button type="submit" className="w-full" disabled={Boolean(sending) || isCoolingDown}>
                  {sending === "signup" ? "注册中…" : "立即注册"}
                </Button>
                <p className="text-sm text-[var(--ink-600)]">已提交注册，未收到确认邮件？</p>
                {resendButton}
                <Button type="button" variant="ghost" disabled={Boolean(sending)} onClick={handleAlreadyHaveCode}>
                  我已有注册验证码
                </Button>

                <p className="text-xs text-[var(--ink-500)] text-center">注册即表示您同意我们的服务条款和隐私政策</p>
              </div>
            </form>

            <div className="mt-4 text-center text-sm">
              已有账户？{" "}
              <Link href="/auth/login" className="underline underline-offset-4">
                立即登录
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
