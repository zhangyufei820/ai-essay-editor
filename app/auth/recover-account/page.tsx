import type { Metadata } from "next"
import Link from "next/link"
import BindEmail from "./bind-email"
import { ButtonV2 } from "@/components/ui/v2"
import { LoginPageV2 } from "@/components/auth/v2/LoginPageV2"

export const metadata: Metadata = {
  title: "找回原账号 | 沈翔智学",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default function RecoverAccountPage() {
  return (
    <LoginPageV2 title="找回原账号" description="为原账号绑定可以收信的邮箱" showAuthingGuard={false}>
      <div className="space-y-4 text-sm leading-relaxed">
        {process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN === "1" && <BindEmail />}
        <p>无法使用原手机号登录时，请联系客服核验身份。绑定邮箱后可继续使用原有会员、积分和学习记录。</p>
        <p>请准备原注册手机号。如果买过会员，可同时准备本站订单号或支付流水。请勿提供密码、短信验证码或完整支付截图。</p>
        <ButtonV2 asChild className="w-full">
          <Link href="/help">前往帮助中心联系客服</Link>
        </ButtonV2>
        <Link href="/login" className="block text-center underline underline-offset-4">
          返回登录
        </Link>
      </div>
    </LoginPageV2>
  )
}
