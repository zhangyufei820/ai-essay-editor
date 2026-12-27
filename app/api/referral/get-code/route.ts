import { createUserReferralCode, getReferralStats } from "@/lib/credits"
import { requireUser } from "@/lib/auth/verified-user"
import { requireLearningUserId } from "@/lib/learning-user"
import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { getUserEntitlementSummary, resolveExactAuthingBridge } from "@/lib/user-entitlements"
import { rejectUntrustedOrigin } from "@/lib/security/request"
import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

export async function GET(request: NextRequest) {
  const auth = await requireUser(request)
  if (auth.response) return auth.response
  try {
    const user = auth.user!
    const bridge = user.provider === "authing" ? await resolveExactAuthingBridge(user.id, getSupabaseAdmin()) : null
    const stats = await getReferralStats(bridge?.supabase_user_id || user.id)
    return NextResponse.json(stats, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return NextResponse.json({ error: "邀请统计暂时不可用" }, { status: 503 })
  }
}

export async function POST(request: NextRequest) {
  const originRejected = rejectUntrustedOrigin(request)
  if (originRejected) return originRejected

  try {
    const auth = await requireLearningUserId(request)
    if (auth.response) return auth.response
    // IP 限流：30次/分钟
    const { getClientIP, checkIpRateLimit, createRateLimitResponse } = await import('@/lib/rate-limit')
    const ip = getClientIP(request)
    const limitResult = checkIpRateLimit(ip, 30)
    if (!limitResult.allowed) {
      return createRateLimitResponse(limitResult.retryAfter!)
    }
    const membership = await getUserEntitlementSummary(auth.auth.user!.id, {
      phone: auth.auth.user!.phone || null,
      email: auth.auth.user!.email || null,
    })
    if (!membership?.isPro) {
      return NextResponse.json({ error: "会员专属邀请权益尚未开启" }, { status: 403 })
    }
    const userId = auth.userId!

    // 调用 lib/credits 中的函数创建推荐码
    const code = await createUserReferralCode(userId)

    if (code) {
      const stats = await getReferralStats(userId)
      return NextResponse.json({ 
        success: true,
        code: code,
        uses: stats.uses,
        totalReward: stats.totalReward,
      })
    } else {
      return NextResponse.json({ error: "Failed to create referral code" }, { status: 500 })
    }
  } catch {
    console.error("[推荐码API] 错误")
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
