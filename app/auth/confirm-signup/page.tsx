"use client"

import Link from "next/link"
import { useState, useSyncExternalStore } from "react"
import { isSignupEmailTokenHash } from "@/lib/signup-email-confirmation"
import {
  ButtonV2 as Button,
  CardV2 as Card,
  CardV2Content as CardContent,
  CardV2Description as CardDescription,
  CardV2Header as CardHeader,
  CardV2Title as CardTitle,
} from "@/components/ui/v2"

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange)
  return () => window.removeEventListener("hashchange", onChange)
}

function readTokenHash() {
  const hash = new URLSearchParams(window.location.hash.slice(1)).get("token_hash")
  return isSignupEmailTokenHash(hash) ? hash : ""
}

export default function ConfirmSignupPage() {
  const tokenHash = useSyncExternalStore(subscribeToHash, readTokenHash, () => null)
  const [submitting, setSubmitting] = useState(false)

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl">确认注册邮箱</CardTitle>
          <CardDescription>
            {tokenHash === "" ? "确认链接不完整，请回注册页重新发送邮件。" : "点击下方按钮，确认邮箱并进入沈翔智学。"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {tokenHash === "" ? (
            <Button asChild className="w-full"><Link href="/auth/sign-up">返回注册页</Link></Button>
          ) : (
            <form action="/auth/confirm" method="post" onSubmit={() => setSubmitting(true)}>
              <input type="hidden" name="token_hash" value={tokenHash || ""} />
              <Button className="w-full" type="submit" disabled={!tokenHash || submitting}>
                {submitting ? "正在确认…" : "确认邮箱"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
