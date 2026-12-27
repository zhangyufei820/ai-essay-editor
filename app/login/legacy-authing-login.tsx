'use client'

import React, { useEffect, useRef, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { LoginPageV2 } from "@/components/auth/v2/LoginPageV2"
import { safeInternalRedirectPath } from '@/lib/security/redirect'
import { createClient } from "@/lib/supabase/client"
import { clearStoredAuthTokens, hasStoredVerifiedAuthToken } from "@/lib/client-auth"

function isUsableToken(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value !== "null" && value !== "undefined"
}

function collectTokenValues(value: unknown, candidates: Array<{ key: string; value: string; priority: number }> = [], key = "") {
  if (!value || typeof value !== "object") return candidates

  for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
    const path = key ? `${key}.${childKey}` : childKey
    const normalizedKey = childKey.toLowerCase().replace(/[_-]/g, "")

    if (isUsableToken(childValue)) {
      const priority = normalizedKey === "idtoken"
        ? 0
        : normalizedKey === "token"
          ? 1
          : normalizedKey === "authtoken"
            ? 2
            : normalizedKey === "authingtoken"
              ? 3
              : normalizedKey === "accesstoken"
                ? 4
                : normalizedKey.endsWith("token")
                  ? 5
                  : 6

      if (priority < 6) candidates.push({ key: path, value: childValue, priority })
    } else if (childValue && typeof childValue === "object") {
      collectTokenValues(childValue, candidates, path)
    }
  }

  return candidates
}

function pickAuthingToken(user: Record<string, any>) {
  const tokenValues = collectTokenValues(user)
  const [best] = tokenValues.sort((a, b) => a.priority - b.priority)
  return best?.value || ''
}

function persistAuthingTokens(user: Record<string, any>) {
  const tokenValues = collectTokenValues(user)
  const idToken = tokenValues.find((item) => item.key.toLowerCase().replace(/[_-]/g, "").endsWith("idtoken"))?.value
  const accessToken = tokenValues.find((item) => item.key.toLowerCase().replace(/[_-]/g, "").endsWith("accesstoken"))?.value
  const bestToken = pickAuthingToken(user)

  if (idToken) localStorage.setItem("idToken", idToken)
  if (accessToken) localStorage.setItem("accessToken", accessToken)
  if (bestToken) localStorage.setItem("authingToken", bestToken)
  if (bestToken) localStorage.setItem("_authing_token", bestToken)

  return bestToken
}

function AuthingLoginComponent() {
  const router = useRouter()
  const searchParams = useSearchParams()

  // 从环境变量读取 Authing App ID
  const appId = process.env.NEXT_PUBLIC_AUTHING_APP_ID || ''
  const referralCode = searchParams.get('ref') || (typeof window !== 'undefined' ? sessionStorage.getItem('pendingReferralCode') : null)
  const guardRef = useRef<any>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    if (referralCode && typeof window !== 'undefined') {
      sessionStorage.setItem('pendingReferralCode', referralCode)
    }
  }, [referralCode])

  useEffect(() => {
    // 1. 检查是否已经登录
    // 如果已经有用户信息，直接跳转，不再显示登录框
    const user = localStorage.getItem('currentUser')
    if (user && hasStoredVerifiedAuthToken() && searchParams.get('method') !== 'phone') {
      const redirectPath = safeInternalRedirectPath(searchParams.get('redirect'))
      router.replace(redirectPath || '/')
      return
    }

    if (guardRef.current) return
    if (!appId) {
      setLoadError('登录服务配置缺失：NEXT_PUBLIC_AUTHING_APP_ID 未设置')
      setIsLoaded(true)
      return
    }

    const guardMount = document.querySelector<HTMLElement>('#authing-guard-container')
    if (!guardMount) {
      setLoadError('登录组件挂载点不可用，请刷新后重试')
      setIsLoaded(true)
      return
    }

    let disposed = false
    let guard: any = null

    // 2. 动态加载 Authing 样式
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = 'https://cdn.authing.co/packages/guard/latest/guard.min.css'
    document.head.appendChild(link)

    const observer = new MutationObserver(() => {
      if (disposed || guardMount.childElementCount === 0) return
      clearTimeout(timeoutId)
      setLoadError(null)
      setIsLoaded(true)
      observer.disconnect()
    })
    observer.observe(guardMount, { childList: true })

    // 3. 设置超时保护（10秒）
    const timeoutId = setTimeout(() => {
      if (!disposed && guardMount.childElementCount === 0) {
        setLoadError('登录组件加载超时，请检查网络后刷新重试')
        setIsLoaded(true)
      }
    }, 10000)

    // 4. 加载 Authing 组件
    import('@authing/guard').then((module) => {
      if (disposed) return
      const Guard = module.Guard
      if (guardRef.current) return

      try {
        guard = new Guard({
          appId,
          mode: 'normal', // Authing 标准登录模式，不强制跳转
        })

      // ✅ 登录成功的处理逻辑
      guard.on('login', async (userInfo: any) => {
        if (disposed) return
        console.log('登录成功:', {
          hasData: Boolean(userInfo?.data),
          hasIdToken: Boolean(userInfo?.idToken || userInfo?.id_token || userInfo?.data?.idToken || userInfo?.data?.id_token),
          hasAccessToken: Boolean(userInfo?.accessToken || userInfo?.access_token || userInfo?.data?.accessToken || userInfo?.data?.access_token),
        })

        // [关键] 保存用户信息到浏览器，以便支付页面能看到
        const finalUser = userInfo.data || userInfo
        const signedOut = await createClient()?.auth.signOut({ scope: "local" })
        if (signedOut?.error) {
          setLoadError("请先退出当前邮箱账号，再切换手机号登录。")
          return
        }
        clearStoredAuthTokens()
        localStorage.setItem('currentUser', JSON.stringify(finalUser))
        localStorage.setItem('_authing_user', JSON.stringify(finalUser))
        const authingToken = persistAuthingTokens(userInfo)

        // 可选：同步到你的后端数据库 (保留了你之前的逻辑)
        try {
          await fetch('/api/auth/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(authingToken ? { Authorization: `Bearer ${authingToken}` } : {}),
            },
            body: JSON.stringify({
              user_id: finalUser.id || finalUser.sub,
              email: finalUser.email,
              nickname: finalUser.nickname || finalUser.username,
              avatar: finalUser.photo,
              // ✨ [新增] 同步手机号
              // Authing 返回的手机号字段可能是 phone 或 phone_number
              phone: finalUser.phone || finalUser.phone_number,
              referralCode,
            })
          })
        } catch(e) {
          console.error('同步失败', e)
        }

        if (disposed) return

        if (typeof window !== 'undefined') {
          sessionStorage.removeItem('pendingReferralCode')
        }

        // [关键] 登录后跳转回刚才的页面（比如支付页）
        const redirectPath = safeInternalRedirectPath(searchParams.get('redirect'))

        if (redirectPath) {
          console.log('正在返回之前的页面:', redirectPath)
          router.replace(redirectPath)
        } else {
          router.replace('/')
        }
      })

        guardRef.current = guard
        void guard.start(guardMount).catch((error: any) => {
          if (disposed || guardMount.childElementCount > 0) return
          clearTimeout(timeoutId)
          observer.disconnect()
          console.error('Authing Guard 启动失败:', error)
          setLoadError(`登录组件启动失败: ${error?.message || '请检查网络后刷新重试'}`)
          setIsLoaded(true)
        })
      } catch (error: any) {
        if (disposed) return
        clearTimeout(timeoutId)
        observer.disconnect()
        console.error('Authing Guard 初始化失败:', error)
        setLoadError(`登录组件初始化失败: ${error?.message || '未知错误'}`)
        setIsLoaded(true) // 即使失败也标记为已加载，避免无限等待
      }
    }).catch((error: any) => {
      if (disposed) return
      clearTimeout(timeoutId)
      observer.disconnect()
      console.error('加载 Authing 模块失败:', error)
      setLoadError(`加载登录模块失败: ${error?.message || '请检查网络后刷新重试'}`)
      setIsLoaded(true)
    })
    return () => {
      disposed = true
      clearTimeout(timeoutId)
      observer.disconnect()
      guard?.unmount?.()
      if (guardRef.current === guard) guardRef.current = null
      link.remove()
    }
  }, [appId, router, searchParams, referralCode])

  return (
    <>
      {/* 加载状态 */}
      {!isLoaded && !loadError && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '20px', color: '#666' }}>
          <Loader2 className="h-5 w-5 animate-spin" />
          <span>正在加载安全登录组件...</span>
        </div>
      )}

      {/* 错误状态 */}
      {loadError && (
        <div style={{
          marginTop: '20px',
          padding: '16px 24px',
          backgroundColor: '#fee',
          border: '1px solid #fcc',
          borderRadius: '8px',
          color: '#c33',
          textAlign: 'center',
          maxWidth: '400px'
        }}>
          <p style={{ margin: '0 0 12px 0', fontWeight: 500 }}>{loadError}</p>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: '8px 16px',
              backgroundColor: '#10A37F',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer'
            }}
          >
            刷新页面
          </button>
        </div>
      )}
    </>
  )
}

// 必须使用 Suspense 包裹，否则在 Next.js 新版本中可能会报错
export default function LoginPage() {
  return (
    <LoginPageV2>
      <a href="/auth/email-login" className="block text-center text-sm underline underline-offset-4">使用邮箱登录</a>
      <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>加载中...</div>}>
        <AuthingLoginComponent />
      </Suspense>
    </LoginPageV2>
  )
}
