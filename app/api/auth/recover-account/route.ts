import { createHmac, randomUUID } from "node:crypto"
import { EncryptJWT, jwtDecrypt } from "jose"
import { NextResponse, type NextRequest } from "next/server"
import { createTransport } from "nodemailer"
import { isConfiguredAdminUser, verifyAdminToken } from "@/lib/admin-auth"
import { verifyAuthingJwt } from "@/lib/auth/authing-jwt"
import { isEmailCodeJsonRequest, normalizeEmailAddress, readEmailCodeRequest } from "@/lib/auth/email-code-request"
import { findAuthUserIdByEmail } from "@/lib/auth/find-user-by-email"
import { emailOTPStore } from "@/lib/email-otp-store"
import { findBridgedUserId, resolveLearningUserId, syntheticEmailForUser } from "@/lib/learning-user"
import { getPublicAppUrl } from "@/lib/public-app-url"
import { applyRateLimit } from "@/lib/rate-limit"
import { rejectUntrustedOrigin } from "@/lib/security/request"
import { getSupabaseAdmin } from "@/lib/supabase-admin"

const PURPOSE = "shenxiang:bind-legacy-email:v1"
const OLD_ID = /^[a-f0-9]{24}$/
const INVALID_LINK = "绑定链接已过期或已使用，请重新申请。"
const CONFLICT = "此账号或邮箱已有关联，请用原邮箱登录或联系人工客服核对。"

function reply(message: string, status = 200) {
  return NextResponse.json({ message }, { status, headers: { "Cache-Control": "no-store" } })
}

function ticketKey() {
  const key = process.env.EMAIL_OTP_HMAC_SECRET || process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
  if (!key) throw new Error("Recovery unavailable")
  return createHmac("sha256", key).update(PURPOSE).digest()
}

function validAddress(email: string | null): email is string {
  // Pass exactly one mailbox to SMTP. Display names and address lists are not accepted.
  return !!email && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i.test(email) && !email.endsWith(".local")
}

async function available(legacyId: string, email: string) {
  const db = getSupabaseAdmin()
  const id = await findBridgedUserId(db, legacyId)
  if (isConfiguredAdminUser(legacyId) || isConfiguredAdminUser(id)) return false
  if (await findAuthUserIdByEmail(db, email)) return false
  const profiles = await db.from("user_profiles").select("user_id").eq("email", email).limit(3)
  if (profiles.error) throw profiles.error
  if (profiles.data.some((p) => p.user_id !== id && p.user_id !== legacyId)) return false
  if (!id) {
    const record = await db.from("user_credits").select("user_id").eq("user_id", legacyId).maybeSingle()
    if (record.error) throw record.error
    return !!record.data
  }
  const { data, error } = await db.auth.admin.getUserById(id)
  if (error) throw error
  return data.user.id === id && data.user.email === syntheticEmailForUser(legacyId) && !data.user.new_email
}

async function sendBindingLink(legacyId: string, email: string, source: "session" | "support") {
  const user = process.env.SHENXIANG_RECOVERY_SMTP_USER
  const pass = process.env.SHENXIANG_RECOVERY_SMTP_PASS
  if (!user || !pass) return reply("邮箱绑定服务暂时不可用，请稍后重试。", 503)
  if (!(await available(legacyId, email))) return reply(CONFLICT, 409)

  const nonce = randomUUID()
  const ticket = await new EncryptJWT({ email, source })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setAudience(PURPOSE).setSubject(legacyId).setJti(nonce).setIssuedAt().setExpirationTime("10m")
    .encrypt(ticketKey())
  if (!(await emailOTPStore.set(`${PURPOSE}:${legacyId}`, nonce, 10 * 60_000))) {
    return reply("请等待 60 秒后再申请绑定邮件。", 429)
  }
  const smtp = createTransport({
    host: "smtp.qq.com", port: 465, secure: true, auth: { user, pass },
    connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 12_000,
    disableFileAccess: true, disableUrlAccess: true,
  })
  const url = `${getPublicAppUrl()}/auth/recover-account#ticket=${ticket}`
  await smtp.sendMail({
    from: { name: "沈翔智学", address: user }, to: { name: "", address: email },
    subject: "沈翔智学｜绑定原账号邮箱",
    html: `<h2>确认绑定原账号</h2><p>确认后，你可以用本邮箱登录原账号，继续使用原有积分、会员和学习记录。</p><p><a href="${url}">确认绑定邮箱</a></p><p>链接仅限本人使用，10 分钟内有效。如果没有申请，请忽略这封邮件。</p>`,
  })
  return reply("绑定邮件已发送。请在 10 分钟内打开邮件并点击确认绑定。")
}

async function confirmBinding(ticket: string) {
  const key = ticketKey()
  const verified = await jwtDecrypt(ticket, key, {
    audience: PURPOSE, keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"],
    requiredClaims: ["exp", "iat", "sub", "jti"], maxTokenAge: "10m",
  }).catch(() => null)
  const { sub, email, jti, source } = verified?.payload || {}
  if (!sub || !OLD_ID.test(sub) || !jti || typeof email !== "string" || !validAddress(email)) {
    return reply(INVALID_LINK, 400)
  }
  if (await emailOTPStore.verify(`${PURPOSE}:${sub}`, jti) !== "valid") return reply(INVALID_LINK, 400)
  // Serialize distinct confirmations across instances even when a new email is requested mid-bind.
  if (!(await emailOTPStore.set(`${PURPOSE}:lock:${sub}`, randomUUID(), 60_000))) {
    return reply("绑定正在处理中，请稍后用邮箱登录。", 409)
  }
  if (!(await available(sub, email))) return reply(CONFLICT, 409)
  const db = getSupabaseAdmin()
  const id = await resolveLearningUserId({ id: sub, provider: "authing" })
  const before = await db.auth.admin.getUserById(id)
  if (before.error) throw before.error
  if (before.data.user.email !== syntheticEmailForUser(sub) || before.data.user.new_email ||
      await findBridgedUserId(db, sub) !== id || isConfiguredAdminUser(id)) return reply(CONFLICT, 409)

  // Preserve the original Auth UUID and all linked records. Never provision a session or a signup reward here.
  const { data, error } = await db.auth.admin.updateUserById(id, {
    email, email_confirm: true,
    app_metadata: { legacy_email_binding: { source, bound_at: new Date().toISOString() } },
  })
  if (error?.code === "email_exists") return reply(CONFLICT, 409)
  if (error || data.user?.id !== id || data.user.email !== email || !data.user.email_confirmed_at) {
    throw new Error("Binding could not be verified")
  }
  const profile = await db.from("user_profiles").update({ email }).eq("user_id", id)
    .or(`email.is.null,email.eq.${syntheticEmailForUser(sub)}`)
  if (profile.error) console.warn("[Recovery] Profile email sync pending")
  return reply("邮箱已绑定，请使用新邮箱获取登录验证码。")
}

export async function POST(request: NextRequest) {
  if (process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN !== "1") return reply("邮箱绑定暂未开放。", 404)
  const rejected = rejectUntrustedOrigin(request) || applyRateLimit(request, { keyPrefix: "legacy-binding", maxRequests: 10 })
  if (rejected) return rejected
  if (!isEmailCodeJsonRequest(request)) return reply("请求格式不正确。", 415)
  const input = await readEmailCodeRequest(request)
  try {
    if (input?.action === "confirm" && typeof input.ticket === "string") return await confirmBinding(input.ticket)
    const email = normalizeEmailAddress(input?.email)
    if (!validAddress(email)) return reply("请输入有效邮箱地址。", 400)
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return reply("请在原登录设备上操作，或由客服核对原账号。", 401)
    if (input?.action === "support") {
      if (!(await verifyAdminToken(token))) return reply("请重新登录管理后台。", 403)
      const legacyId = input.legacyId
      if (input.reviewed !== true || typeof legacyId !== "string" || !OLD_ID.test(legacyId)) {
        return reply("请先核对原账号归属和收件地址。", 400)
      }
      return await sendBindingLink(legacyId, email, "support")
    }
    if (input?.action !== "send") return reply("请求格式不正确。", 400)
    const user = await verifyAuthingJwt(token)
    if (!user || !OLD_ID.test(user.sub)) return reply("原登录已失效，请重新登录或由客服核对原账号。", 401)
    return await sendBindingLink(user.sub, email, "session")
  } catch {
    return reply("暂时无法完成绑定，请稍后用邮箱登录或重新申请绑定邮件。", 503)
  }
}
