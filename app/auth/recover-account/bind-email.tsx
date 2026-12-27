"use client"

import Link from "next/link"
import { useState, useSyncExternalStore, type FormEvent } from "react"
import { ButtonV2 as Button, InputV2 as Input } from "@/components/ui/v2"
import { getVerifiedAuthHeaders } from "@/lib/client-auth"

function subscribe(callback: () => void) {
  window.addEventListener("hashchange", callback)
  return () => window.removeEventListener("hashchange", callback)
}

function readTicket() {
  return new URLSearchParams(window.location.hash.slice(1)).get("ticket") || ""
}

export default function BindEmail({ legacyId }: { legacyId?: string }) {
  const ticket = useSyncExternalStore(subscribe, readTicket, () => null)
  const confirm = !legacyId && !!ticket
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || ticket === null) return
    const form = new FormData(event.currentTarget)
    const email = form.get("email")
    setPending(true)
    setError("")
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      let body: object
      if (legacyId) {
        headers.Authorization = `Bearer ${localStorage.getItem("admin_token") || ""}`
        body = { action: "support", email, legacyId, reviewed: form.has("reviewed") }
      } else if (confirm) {
        body = { action: "confirm", ticket }
      } else {
        Object.assign(headers, await getVerifiedAuthHeaders())
        body = { action: "send", email }
      }
      const response = await fetch("/api/auth/recover-account", { method: "POST", headers, body: JSON.stringify(body) })
      const result = await response.json()
      if (!response.ok) {
        setError(result.message || result.error || "请稍后重试。")
        return
      }
      if (confirm) window.history.replaceState(null, "", window.location.pathname)
      setNotice(result.message)
    } catch {
      setError("网络连接中断，请稍后重试。")
    } finally {
      setPending(false)
    }
  }

  if (notice) return <p role="status" className="text-sm">{notice}</p>
  return (
    <form className="space-y-3 text-sm" onSubmit={submit} method="post">
      {confirm ? (
        <p>确认后，收到这封邮件的邮箱将用于登录原账号。</p>
      ) : (
        <>
          {!legacyId && <p>请在仍登录原账号的设备上申请绑定邮件。</p>}
          <label className="block space-y-2">
            <span>要绑定的邮箱</span>
            <Input name="email" type="email" maxLength={254} required autoComplete={legacyId ? "off" : "email"} />
          </label>
          {legacyId && (
            <label className="flex items-start gap-2">
              <input className="mt-1" type="checkbox" name="reviewed" required />
              已通过原联系方式和独立凭据核实本人，已复核原账号与新邮箱。
            </label>
          )}
        </>
      )}
      {error && <p role="alert" className="text-[var(--seal-600)]">{error}</p>}
      <Button className="w-full" type="submit" disabled={pending || ticket === null}>
        {pending ? "正在处理…" : confirm ? "确认绑定邮箱" : "发送绑定邮件"}
      </Button>
      {!legacyId && !confirm && (
        <Link className="block text-center underline underline-offset-4" href="/login?method=phone&redirect=%2Fauth%2Frecover-account">使用原手机号登录</Link>
      )}
    </form>
  )
}
