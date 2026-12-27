import { createClient } from "@supabase/supabase-js"
import { isSubscribedUser, resolveMembershipStatus } from "@/lib/products"

const MEMBERSHIP_PRODUCT_IDS = ["basic", "pro", "premium", "enterprise", "campus"]
const AUTHING_PROVIDER = "authing"
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type EntitlementIdentity = {
  email?: string | null
  phone?: string | null
  metadata?: Record<string, unknown> | null
}

export type RelatedUserResolution = {
  userIds: string[]
  emails: string[]
  phones: string[]
}

export type UserEntitlementSummary = {
  userId: string
  entitlementUserId: string
  relatedUserIds: string[]
  credits: number
  isPro: boolean
  membershipStatus: string | null
  latestMembershipOrder: {
    id: string | number
    user_id: string
    product_id: string | null
    product_name: string | null
    amount: number | null
    created_at: string | null
  } | null
}

type SupabaseAdminClient = any

type AuthUserBridge = {
  provider_user_id: string
  supabase_user_id: string
}

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("缺少 Supabase 配置")
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

function normalizeEmail(value?: string | null): string | null {
  const normalized = value?.trim().toLowerCase()
  return normalized && normalized.includes("@") ? normalized : null
}

function normalizePhone(value?: string | null): string | null {
  const digits = String(value || "").replace(/\D/g, "")
  const normalized = /^86\d{11}$/.test(digits) ? digits.slice(2) : digits
  return normalized.length >= 8 ? normalized : null
}

function collectIdentityContacts(identity?: EntitlementIdentity | null) {
  const emails = new Set<string>()
  const phones = new Set<string>()
  const email = normalizeEmail(identity?.email)
  const phone = normalizePhone(identity?.phone)
  if (email) emails.add(email)
  if (phone) phones.add(phone)

  return { emails, phones }
}

export async function resolveExactAuthingBridge(
  userId: string,
  supabase: SupabaseAdminClient,
): Promise<AuthUserBridge | null> {
  let query = supabase
    .from("auth_user_bridges")
    .select("provider_user_id, supabase_user_id")
    .eq("provider", AUTHING_PROVIDER)

  query = UUID_PATTERN.test(userId)
    ? query.eq("supabase_user_id", userId)
    : query.eq("provider_user_id", userId)

  const { data, error } = await query.maybeSingle()
  if (error) throw error

  return typeof data?.provider_user_id === "string" && typeof data?.supabase_user_id === "string"
    ? data
    : null
}

// Only the server-maintained bridge proves ownership of legacy history.
export async function getHistoryOwnerIds(userId: string, supabase: SupabaseAdminClient): Promise<string[]> {
  if (!UUID_PATTERN.test(userId)) return [userId]
  const bridge = await resolveExactAuthingBridge(userId, supabase)
  if (bridge?.supabase_user_id !== userId || !/^[0-9a-f]{24}$/i.test(bridge.provider_user_id)) {
    return [userId]
  }
  return [userId, bridge.provider_user_id]
}

export async function ownsHistoryRecord(userId: string, owner: unknown, supabase: SupabaseAdminClient) {
  if (typeof owner !== "string" || !owner) return false
  if (userId === owner) return true
  return (await getHistoryOwnerIds(userId, supabase)).includes(owner)
}

export async function resolveRelatedUserIds(
  userId: string,
  identity?: EntitlementIdentity | null,
  supabase: SupabaseAdminClient = getSupabaseAdmin(),
  bridge?: AuthUserBridge | null,
): Promise<RelatedUserResolution> {
  const userIds = new Set<string>([userId])
  const { emails, phones } = collectIdentityContacts(identity)

  // Email accounts can only inherit entitlements from the immutable identity mapping.
  if (UUID_PATTERN.test(userId)) {
    const mapped = bridge === undefined ? await resolveExactAuthingBridge(userId, supabase) : bridge
    if (mapped?.supabase_user_id === userId) userIds.add(mapped.provider_user_id)
    return { userIds: Array.from(userIds), emails: Array.from(emails), phones: Array.from(phones) }
  }

  for (const email of emails) {
    const { data, error } = await supabase
      .from("user_profiles")
      .select("user_id")
      .eq("email", email)
      .limit(20)

    if (error) throw error

    data?.forEach((profile: { user_id?: string | null }) => {
      if (profile.user_id) userIds.add(profile.user_id)
    })
  }

  for (const phone of phones) {
    const { data, error } = await supabase
      .from("user_profiles")
      .select("user_id")
      .eq("phone", phone)
      .limit(20)

    if (error) throw error

    data?.forEach((profile: { user_id?: string | null }) => {
      if (profile.user_id) userIds.add(profile.user_id)
    })
  }

  return {
    userIds: Array.from(userIds),
    emails: Array.from(emails),
    phones: Array.from(phones),
  }
}

export async function getUserEntitlementSummary(
  userId: string,
  identity?: EntitlementIdentity | null,
): Promise<UserEntitlementSummary | null> {
  const supabase = getSupabaseAdmin()
  const bridge = await resolveExactAuthingBridge(userId, supabase)
  const related = await resolveRelatedUserIds(userId, identity, supabase, bridge)
  const relatedUserIds = new Set(related.userIds)
  if (bridge) {
    relatedUserIds.add(bridge.provider_user_id)
    relatedUserIds.add(bridge.supabase_user_id)
  }
  const resolvedUserIds = Array.from(relatedUserIds)

  const [orderResult, creditResult] = await Promise.all([
    supabase
      .from("orders")
      .select("id, user_id, product_id, product_name, amount, created_at")
      .in("user_id", resolvedUserIds)
      .eq("status", "paid")
      .gt("amount", 0)
      .in("product_id", MEMBERSHIP_PRODUCT_IDS)
      .order("created_at", { ascending: false })
      .limit(1),
    supabase
      .from("user_credits")
      .select("user_id, credits, is_pro")
      .in("user_id", resolvedUserIds),
  ])

  const { data: orders, error: orderError } = orderResult
  const { data: creditRows, error: creditError } = creditResult

  if (orderError) throw orderError
  if (creditError) throw creditError

  const latestMembershipOrder = orders?.[0] || null
  const orderMembershipStatus = isSubscribedUser(latestMembershipOrder?.product_id || null)
    ? latestMembershipOrder.product_id
    : null
  const orderCreditRow = latestMembershipOrder
    ? creditRows?.find((row) => row.user_id === latestMembershipOrder.user_id)
    : null
  const bridgeSourceCreditRow = bridge
    ? creditRows?.find((row) => row.user_id === bridge.provider_user_id)
    : null
  const bridgedCreditRow = bridge
    ? creditRows?.find((row) => row.user_id === bridge.supabase_user_id)
    : null
  const migratedBridgeCreditRow = bridgedCreditRow && (
    !bridgeSourceCreditRow ||
    (Number(bridgeSourceCreditRow.credits || 0) === 0 && !bridgeSourceCreditRow.is_pro)
  )
    ? bridgedCreditRow
    : null
  const currentCreditRow = creditRows?.find((row) => row.user_id === userId)
  const proCreditRow = creditRows?.find((row) => resolveMembershipStatus({ is_pro: row?.is_pro }))
  const selectedCreditRow = migratedBridgeCreditRow || orderCreditRow || proCreditRow || currentCreditRow || creditRows?.[0] || null
  const membershipStatus = orderMembershipStatus || resolveMembershipStatus({ is_pro: proCreditRow?.is_pro }) || null

  if (!selectedCreditRow && !latestMembershipOrder) return null

  return {
    userId,
    entitlementUserId: selectedCreditRow?.user_id || latestMembershipOrder?.user_id || userId,
    relatedUserIds: resolvedUserIds,
    credits: Number(selectedCreditRow?.credits || 0),
    isPro: Boolean(membershipStatus || selectedCreditRow?.is_pro),
    membershipStatus,
    latestMembershipOrder: latestMembershipOrder
      ? {
          id: latestMembershipOrder.id,
          user_id: latestMembershipOrder.user_id,
          product_id: latestMembershipOrder.product_id,
          product_name: latestMembershipOrder.product_name,
          amount: latestMembershipOrder.amount,
          created_at: latestMembershipOrder.created_at,
        }
      : null,
  }
}
