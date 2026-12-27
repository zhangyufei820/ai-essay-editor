import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth/verified-user'
import { getHistoryOwnerIds } from '@/lib/user-entitlements'

// 🔥 移除 edge runtime，使用 Node.js runtime 以支持 admin API
export const dynamic = 'force-dynamic'

// 使用 Service Role Key (超级管理员权限)
function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  
  if (!url || !key) {
    throw new Error('缺少 Supabase 配置')
  }
  
  return createClient(url, key)
}

function isUUID(str: string) {
  const regex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return regex.test(str);
}

function normalizeAvatarUrl(value: unknown) {
  if (typeof value !== 'string') return null
  const avatarUrl = value.trim()
  if (!avatarUrl) return null
  if (avatarUrl.length > 250_000) {
    throw new Error('头像图片过大，请换一张更小的图片')
  }
  if (/^https?:\/\//i.test(avatarUrl)) return avatarUrl
  if (/^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=]+$/i.test(avatarUrl)) return avatarUrl
  throw new Error('头像格式不支持')
}

// Restore a profile from the verified identity, including sign-ins on a new device.
export async function GET(req: NextRequest) {
  try {
    const auth = await requireUser(req)
    if (auth.response) return auth.response
    const user = auth.user!
    const db = getSupabaseAdmin()
    const owners = await getHistoryOwnerIds(user.id, db)
    const { data, error } = await db.from('user_profiles')
      .select('user_id,nickname,avatar_url')
      .in('user_id', owners)
    if (error) throw error
    const current = data.find(row => row.user_id === user.id)
    const original = data.find(row => row.user_id === owners[1])
    const metadata = user.metadata || {}
    return NextResponse.json({
      id: user.id,
      email: user.email,
      phone: user.phone,
      nickname: current?.nickname || original?.nickname || metadata.name || metadata.display_name,
      avatar_url: current?.avatar_url ?? original?.avatar_url ?? metadata.avatar_url,
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return NextResponse.json({ error: '暂时无法读取个人资料，请刷新后重试。' }, { status: 503 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireUser(req)
    if (auth.response) return auth.response
    // IP 限流：30次/分钟
    const { getClientIP, checkIpRateLimit, createRateLimitResponse } = await import('@/lib/rate-limit')
    const ip = getClientIP(req)
    const limitResult = checkIpRateLimit(ip, 30)
    if (!limitResult.allowed) {
      return createRateLimitResponse(limitResult.retryAfter!)
    }
    const supabaseAdmin = getSupabaseAdmin()
    let { userId: requestedUserId, name, avatarUrl } = await req.json()
    const userId = auth.user!.id
    avatarUrl = normalizeAvatarUrl(avatarUrl)

    if (requestedUserId && requestedUserId !== userId) {
      return NextResponse.json({ error: "无权更新其他用户资料" }, { status: 403 })
    }

    // 1. 先更新数据库中的 profile，避免依赖 auth.users 的 UUID 假设
    const { error: profileUpdateError } = await supabaseAdmin
      .from('user_profiles')
      .upsert({
        user_id: userId,
        nickname: name,
        avatar_url: avatarUrl || null,
      }, { onConflict: 'user_id' })

    if (profileUpdateError) {
      return NextResponse.json({ error: '用户资料更新失败，请稍后重试' }, { status: 500 })
    }

    let data: any = { user: { id: userId } }

    // 2. 如果是 Supabase UUID，再同步 auth.users 元数据
    if (isUUID(userId)) {
      const profileOnly = Boolean(avatarUrl && (/^data:/i.test(avatarUrl) || avatarUrl.length > 256))
      const authUpdate = await supabaseAdmin.auth.admin.updateUserById(
        userId,
        {
          user_metadata: {
            // Inline images belong in user_profiles. Auth metadata is duplicated into every JWT.
            name: typeof name === 'string' && name.length <= 64 ? name : undefined,
            avatar_url: profileOnly ? null : avatarUrl,
            avatar_in_profile: profileOnly,
          }
        }
      )

      if (authUpdate.error) {
        return NextResponse.json({ error: "用户资料更新失败，请稍后重试" }, { status: 500 })
      }
      data = authUpdate.data
    }

    return NextResponse.json({ success: true, user: data.user })

  } catch {
    return NextResponse.json({ error: "用户资料更新失败，请稍后重试" }, { status: 500 })
  }
}
