import { createBrowserClient, memoryLocalStorageAdapter, parseCookieHeader, serializeCookieHeader } from "@supabase/ssr"
import type { SupabaseClient } from "@supabase/supabase-js"

// 🚀 单例模式 - 全局只创建一个 Supabase 客户端实例
// 避免 GoTrueClient 重复初始化导致的性能问题
let supabaseInstance: SupabaseClient | null = null

export function createClient() {
  // 如果已经有实例，直接返回（单例）
  if (supabaseInstance) {
    return supabaseInstance
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!supabaseUrl || !supabaseAnonKey) {
    console.warn("[v0] Supabase credentials not configured. Auth features will be disabled.")
    return null
  }

  // Keep the user object out of session cookies, including after a browser refresh.
  supabaseInstance = createBrowserClient(supabaseUrl, supabaseAnonKey, {
    auth: { userStorage: memoryLocalStorageAdapter() },
    cookies: {
      encode: "tokens-only",
      getAll() {
        if (typeof document === "undefined") return []
        return parseCookieHeader(document.cookie).map(({ name, value }) => ({ name, value: value ?? "" }))
      },
      setAll(cookies) {
        for (const { name, value, options } of cookies) {
          document.cookie = serializeCookieHeader(name, value, options)
        }
      },
    },
  })

  return supabaseInstance
}

// 🔥 导出获取单例的便捷方法
export function getSupabaseClient() {
  return createClient()
}
