import { randomUUID } from "crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { NextRequest } from "next/server"

import { findAuthUserIdByEmail } from "@/lib/auth/find-user-by-email"
import { requireUser, type VerifiedUser } from "@/lib/auth/verified-user"
import { getSupabaseAdmin } from "@/lib/supabase-admin"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const AUTHING_PROVIDER = "authing"

export function isSupabaseUuid(value: string | null | undefined) {
  return Boolean(value && UUID_PATTERN.test(value))
}

function normalizePhone(value?: string | null) {
  return String(value || "").replace(/\D/g, "")
}

export function syntheticEmailForUser(userId: string) {
  return `authing-${userId}@users.shenxiang.local`
}

export async function findBridgedUserId(supabase: SupabaseClient, providerUserId: string) {
  const { data, error } = await supabase
    .from("auth_user_bridges")
    .select("supabase_user_id")
    .eq("provider", AUTHING_PROVIDER)
    .eq("provider_user_id", providerUserId)
    .maybeSingle()

  if (error) throw error
  return typeof data?.supabase_user_id === "string" ? data.supabase_user_id : null
}

async function saveAuthingProfile(supabase: SupabaseClient, supabaseUserId: string, user: VerifiedUser) {
  const { data: original, error: lookupError } = await supabase.from("user_profiles")
    .select("nickname,avatar_url,phone").eq("user_id", user.id).maybeSingle()
  if (lookupError) throw lookupError
  const payload = {
    user_id: supabaseUserId,
    email: user.email || syntheticEmailForUser(user.id),
    phone: user.phone || original?.phone || null,
    nickname: original?.nickname || user.email || user.phone || "学习用户",
    avatar_url: original?.avatar_url || null,
  }

  const { error } = await supabase
    .from("user_profiles")
    .upsert(payload, { onConflict: "user_id", ignoreDuplicates: true })

  if (error) throw error
}

async function saveBridge(supabase: SupabaseClient, providerUserId: string, supabaseUserId: string) {
  const { error } = await supabase
    .from("auth_user_bridges")
    .insert({
      provider: AUTHING_PROVIDER,
      provider_user_id: providerUserId,
      supabase_user_id: supabaseUserId,
    })

  if (!error) return supabaseUserId

  const concurrentUserId = await findBridgedUserId(supabase, providerUserId)
  if (concurrentUserId) return concurrentUserId
  throw error
}

async function mergeLegacyCredits(supabase: SupabaseClient, providerUserId: string, supabaseUserId: string) {
  const { error } = await supabase.rpc("merge_bridged_user_credits", {
    p_source_user_id: providerUserId,
    p_target_user_id: supabaseUserId,
  })

  if (error) {
    throw new Error("合并桥接账号积分失败")
  }
}

export async function resolveLearningUserId(user: VerifiedUser): Promise<string> {
  if (isSupabaseUuid(user.id)) return user.id

  const supabase = getSupabaseAdmin()
  const existingUserId = await findBridgedUserId(supabase, user.id)
  if (existingUserId) {
    await saveAuthingProfile(supabase, existingUserId, user)
    await mergeLegacyCredits(supabase, user.id, existingUserId)
    return existingUserId
  }

  const syntheticEmail = syntheticEmailForUser(user.id)
  const { data, error } = await supabase.auth.admin.createUser({
    app_metadata: { bridge_provider: AUTHING_PROVIDER, bridge_subject: user.id },
    email: syntheticEmail,
    email_confirm: true,
    password: randomUUID(),
    user_metadata: {
      authing_user_id: user.id,
      authing_email: user.email || null,
      phone: user.phone || null,
      phone_digits: normalizePhone(user.phone),
      source: "authing-learning-bridge",
    },
  })

  let candidateId = data.user?.id
  if (error) {
    // A retry can arrive after Auth created the placeholder but before the bridge was saved.
    candidateId = await findBridgedUserId(supabase, user.id) || undefined
    if (!candidateId) {
      const orphanId = await findAuthUserIdByEmail(supabase, syntheticEmail)
      if (!orphanId) throw error
      const orphan = await supabase.auth.admin.getUserById(orphanId)
      const metadata = orphan.data.user?.app_metadata
      if (orphan.error || orphan.data.user?.email !== syntheticEmail ||
          metadata?.bridge_provider !== AUTHING_PROVIDER || metadata.bridge_subject !== user.id) throw error
      candidateId = orphanId
    }
  }
  if (!candidateId) throw new Error("创建学习用户失败")

  const bridgedUserId = await saveBridge(supabase, user.id, candidateId)
  await saveAuthingProfile(supabase, bridgedUserId, user)
  await mergeLegacyCredits(supabase, user.id, bridgedUserId)
  return bridgedUserId
}

export async function requireLearningUserId(request: NextRequest) {
  const auth = await requireUser(request)
  if (auth.response) return { userId: null, auth, response: auth.response }

  const userId = await resolveLearningUserId(auth.user!)
  return { userId, auth, response: null }
}
