import Link from "next/link"
import {
  ButtonV2 as Button,
  CardV2 as Card,
  CardV2Content as CardContent,
  CardV2Description as CardDescription,
  CardV2Header as CardHeader,
  CardV2Title as CardTitle,
} from "@/components/ui/v2"

export default async function ErrorPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const { error } = await searchParams
  const message = error === "confirmation_unavailable"
    ? "确认服务暂时不可用，请稍后从原邮件重试。"
    : error === "auth_callback_error"
      ? "旧邮件链接需要在发起注册或登录的浏览器中打开。你也可以返回注册页重发确认邮件。"
      : "链接可能已过期、已使用或不完整。如果你已确认邮箱，可以直接登录。"

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl">无法使用此邮件链接</CardTitle>
          <CardDescription>{message}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button asChild className="w-full"><Link href="/auth/sign-up">重发注册确认邮件</Link></Button>
          <Button asChild variant="outline" className="w-full"><Link href="/auth/email-login">前往邮箱登录</Link></Button>
        </CardContent>
      </Card>
    </div>
  )
}
