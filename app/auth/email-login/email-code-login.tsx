"use client"

import Link from "next/link"
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react"
import {
  ButtonV2 as Button,
  CardV2 as Card,
  CardV2Content as CardContent,
  CardV2Description as CardDescription,
  CardV2Header as CardHeader,
  CardV2Title as CardTitle,
  InputV2 as Input,
  LabelV2 as Label,
} from "@/components/ui/v2"
import { normalizeEmailCode } from "@/lib/auth/email-code-request"
import { replaceLegacyAuthWithSupabaseIdentity } from "@/lib/client-auth"

const RESEND_WAIT_SECONDS = 60

function subscribeToHydration() {
  return () => {}
}

function clientReady() {
  return true
}

function serverReady() {
  return false
}

export default function EmailCodeLogin({
  destination,
  signupHref,
}: {
  destination: string
  signupHref: string
}) {
  const ready = useSyncExternalStore(subscribeToHydration, clientReady, serverReady)
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [showCode, setShowCode] = useState(false)
  const [pending, setPending] = useState<"send" | "verify" | null>(null)
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const [resendAfter, setResendAfter] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const inFlight = useRef(false)
  const emailInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!resendAfter) return
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((resendAfter - Date.now()) / 1000))
      setSeconds(remaining)
      if (!remaining) setResendAfter(0)
    }
    const timer = window.setInterval(tick, 1_000)
    return () => window.clearInterval(timer)
  }, [resendAfter])

  async function submit(action: "send" | "verify") {
    if (inFlight.current || (action === "send" && resendAfter > Date.now())) return

    inFlight.current = true
    setPending(action)
    setError("")
    setNotice("")
    try {
      const response = await fetch("/api/auth/email-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, email, ...(action === "verify" ? { code } : {}) }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(payload.message || payload.error || "操作暂未完成，请稍后重试。")
      }

      if (action === "send") {
        setSeconds(RESEND_WAIT_SECONDS)
        setResendAfter(Date.now() + RESEND_WAIT_SECONDS * 1000)
        setShowCode(true)
        setCode("")
        setNotice("如果该邮箱可用于登录，验证码将发送到你的邮箱。首次使用请注册，原手机号用户请先找回原账号。")
        return
      }

      if (!payload.user?.id) throw new Error("邮箱登录暂未完成，请重新尝试。")
      replaceLegacyAuthWithSupabaseIdentity(payload.user)
      window.location.replace(destination)
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作暂未完成，请稍后重试。")
    } finally {
      inFlight.current = false
      setPending(null)
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submit(showCode ? "verify" : "send")
  }

  const sendLabel = pending === "send" ? "正在发送…" : "获取验证码"
  const verifyLabel = pending === "verify" ? "正在验证…" : "确认登录"

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl">邮箱登录</CardTitle>
          <CardDescription>使用原账号已绑定的邮箱登录沈翔智学。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form method="post" onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email-login-address">邮箱地址</Label>
              <Input
                id="email-login-address"
                ref={emailInput}
                type="email"
                autoComplete="email"
                maxLength={254}
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                readOnly={showCode}
                disabled={!ready || !!pending}
              />
            </div>
            {showCode && (
              <div className="space-y-2">
                <Label htmlFor="email-login-code">邮箱验证码</Label>
                <Input
                  id="email-login-code"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}([0-9]{2})?"
                  autoComplete="one-time-code"
                  maxLength={8}
                  required
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
                  disabled={!ready || !!pending}
                  autoFocus
                />
              </div>
            )}
            {notice && <p className="text-sm text-[var(--ink-700)]" role="status">{notice}</p>}
            {error && <p className="text-sm text-[var(--seal-600)]" role="alert">{error}</p>}
            <Button type="submit" className="w-full" disabled={!ready || !!pending || (showCode ? !normalizeEmailCode(code) : seconds > 0)}>
              {showCode ? verifyLabel : sendLabel}
            </Button>
            <div className="flex flex-wrap justify-center gap-2 text-sm">
              {showCode ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={!ready || !!pending}
                    onClick={() => {
                      setCode("")
                      setShowCode(false)
                      setNotice("")
                      setError("")
                    }}
                  >
                    修改邮箱
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={!ready || !!pending || seconds > 0}
                    onClick={() => void submit("send")}
                  >
                    {seconds > 0 ? `${seconds} 秒后可重发` : "重新发送验证码"}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={!ready || !!pending}
                  onClick={() => {
                    if (!emailInput.current?.reportValidity()) return
                    setShowCode(true)
                    setError("")
                  }}
                >
                  我已有验证码
                </Button>
              )}
            </div>
          </form>
          <div className="flex flex-wrap justify-center gap-4 text-sm">
            <Link href={`/login?method=phone&redirect=${encodeURIComponent(destination)}`} className="underline underline-offset-4">原手机号登录</Link>
            <Link href="/auth/recover-account" className="underline underline-offset-4">找回原账号</Link>
            <Link href={signupHref} className="underline underline-offset-4">注册新账号</Link>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
