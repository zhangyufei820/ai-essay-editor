describe("client auth headers", () => {
  const originalWindow = global.window
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  function installStorage(values: Record<string, string | null>) {
    const storage = {
      getItem: jest.fn((key: string) => values[key] ?? null),
      key: jest.fn((index: number) => Object.keys(values)[index] ?? null),
      removeItem: jest.fn((key: string) => {
        delete values[key]
      }),
      setItem: jest.fn((key: string, value: string) => {
        values[key] = value
      }),
      get length() {
        return Object.keys(values).length
      },
    }

    Object.defineProperty(global, "window", { value: { localStorage: storage }, configurable: true })
    Object.defineProperty(global, "localStorage", { value: storage, configurable: true })

    return storage
  }

  afterEach(() => {
    jest.resetModules()
    jest.dontMock("@/lib/supabase/client")
    jest.useRealTimers()
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl
    Object.defineProperty(global, "window", { value: originalWindow, configurable: true })
    Reflect.deleteProperty(global, "localStorage")
  })

  it("replaces old login state while preserving the Supabase session and unrelated user data", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co"
    const storage = installStorage({
      idToken: "old.id.token",
      accessToken: "old.access.token",
      authingToken: "old.authing.token",
      _authing_token: "old.sdk.token",
      _authing_user: JSON.stringify({ id: "507f1f77bcf86cd799439011" }),
      currentUser: JSON.stringify({ id: "507f1f77bcf86cd799439011" }),
      "sb-example-auth-token": JSON.stringify({ access_token: "supabase.access.token" }),
      "user-draft": "draft",
    })
    const { getStoredClientIdentity, getVerifiedAuthHeaders, replaceLegacyAuthWithSupabaseIdentity } = await import("@/lib/client-auth")
    const user = { id: "09a3770b-2f28-44a1-a57a-bf6ea74d50f4", email: "qa@example.com" }

    replaceLegacyAuthWithSupabaseIdentity(user)

    for (const key of ["idToken", "accessToken", "authingToken", "_authing_token", "_authing_user"]) {
      expect(storage.getItem(key)).toBeNull()
    }
    expect(storage.getItem("user-draft")).toBe("draft")
    expect(getStoredClientIdentity().userId).toBe(user.id)
    await expect(getVerifiedAuthHeaders()).resolves.toEqual({ Authorization: "Bearer supabase.access.token" })
  })

  it("prefers nested Authing idToken from currentUser over accessToken", async () => {
    const idToken = "id.header.signature"
    const accessToken = "access.header.signature"
    installStorage({
      idToken: null,
      authingToken: accessToken,
      accessToken,
      currentUser: JSON.stringify({
        data: {
          id: "507f1f77bcf86cd799439011",
          tokenSet: {
            id_token: idToken,
            access_token: accessToken,
          },
        },
      }),
    })

    const { getVerifiedAuthHeaders } = await import("@/lib/client-auth")
    await expect(getVerifiedAuthHeaders()).resolves.toEqual({ Authorization: `Bearer ${idToken}` })
  })

  it("uses a JWT nested in the current user argument for verified requests", async () => {
    installStorage({
      idToken: null,
      authingToken: null,
      accessToken: null,
      _authing_token: null,
      _authing_user: null,
      currentUser: JSON.stringify({ id: "507f1f77bcf86cd799439011" }),
    })

    const { getVerifiedAuthHeaders } = await import("@/lib/client-auth")
    await expect(getVerifiedAuthHeaders({
      id: "507f1f77bcf86cd799439011",
      tokenSet: { idToken: "argument.id.signature" },
    })).resolves.toEqual({ Authorization: "Bearer argument.id.signature" })
  })

  it("uses the Authing SDK token cache for existing mobile sessions", async () => {
    installStorage({
      idToken: null,
      authingToken: null,
      accessToken: null,
      _authing_token: "sdk.token.value",
      _authing_user: JSON.stringify({ id: "507f1f77bcf86cd799439011", token: "sdk.token.value" }),
      currentUser: JSON.stringify({ id: "507f1f77bcf86cd799439011" }),
    })

    const { getVerifiedAuthHeaders, hasStoredVerifiedAuthToken } = await import("@/lib/client-auth")
    expect(hasStoredVerifiedAuthToken()).toBe(true)
    await expect(getVerifiedAuthHeaders()).resolves.toEqual({ Authorization: "Bearer sdk.token.value" })
  })

  it("uses the Authing SDK user cache when currentUser is missing", async () => {
    installStorage({
      idToken: null,
      authingToken: null,
      accessToken: null,
      _authing_token: "sdk.only.token",
      _authing_user: JSON.stringify({ id: "507f1f77bcf86cd799439011", token: "sdk.only.token" }),
      currentUser: null,
    })

    const { getVerifiedAuthHeaders } = await import("@/lib/client-auth")
    await expect(getVerifiedAuthHeaders()).resolves.toEqual({ Authorization: "Bearer sdk.only.token" })
  })

  it("uses the Supabase auth storage access token without waiting for the live session helper", async () => {
    jest.useFakeTimers()
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://rnujdnmxufmzgjvmddla.supabase.co"
    installStorage({
      idToken: null,
      authingToken: null,
      accessToken: null,
      _authing_token: null,
      _authing_user: null,
      currentUser: null,
      "sb-rnujdnmxufmzgjvmddla-auth-token": JSON.stringify({
        access_token: "supabase.access.signature",
        refresh_token: "refresh-token",
      }),
    })

    const getSession = jest.fn(() => new Promise(() => undefined))
    jest.doMock("@/lib/supabase/client", () => ({
      createClient: () => ({
        auth: { getSession },
      }),
    }))

    const { getVerifiedAuthHeaders, hasStoredVerifiedAuthToken } = await import("@/lib/client-auth")
    expect(hasStoredVerifiedAuthToken()).toBe(true)
    await expect(getVerifiedAuthHeaders()).resolves.toEqual({ Authorization: "Bearer supabase.access.signature" })
    expect(getSession).not.toHaveBeenCalled()
  })

  it("falls back to stored Supabase auth when the live session helper stalls", async () => {
    jest.useFakeTimers()
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://rnujdnmxufmzgjvmddla.supabase.co"
    installStorage({
      idToken: null,
      authingToken: null,
      accessToken: null,
      _authing_token: null,
      _authing_user: null,
      currentUser: null,
      "sb-rnujdnmxufmzgjvmddla-auth-token": JSON.stringify({
        access_token: "stored.supabase.signature",
        refresh_token: "refresh-token",
      }),
    })

    jest.doMock("@/lib/supabase/client", () => ({
      createClient: () => ({
        auth: {
          getSession: jest.fn(() => new Promise(() => undefined)),
        },
      }),
    }))

    const { getVerifiedAuthHeaders } = await import("@/lib/client-auth")
    const promise = getVerifiedAuthHeaders()
    jest.advanceTimersByTime(1200)

    await expect(promise).resolves.toEqual({ Authorization: "Bearer stored.supabase.signature" })
  })

  it("uses the live Supabase session when it resolves before the timeout", async () => {
    installStorage({
      idToken: null,
      authingToken: null,
      accessToken: null,
      _authing_token: null,
      _authing_user: null,
      currentUser: null,
    })

    jest.doMock("@/lib/supabase/client", () => ({
      createClient: () => ({
        auth: {
          getSession: jest.fn(async () => ({
            data: { session: { access_token: "live.supabase.signature" } },
          })),
        },
      }),
    }))

    const { getVerifiedAuthHeaders } = await import("@/lib/client-auth")
    await expect(getVerifiedAuthHeaders()).resolves.toEqual({ Authorization: "Bearer live.supabase.signature" })
  })

  it("requires an authorization header for upload requests", async () => {
    installStorage({
      idToken: null,
      authingToken: null,
      accessToken: null,
      _authing_token: null,
      _authing_user: null,
      currentUser: null,
    })

    const { AUTH_REQUIRED_MESSAGE, getRequiredAuthHeaders } = await import("@/lib/client-auth")
    await expect(getRequiredAuthHeaders()).rejects.toThrow(AUTH_REQUIRED_MESSAGE)
  })

  it("clears both first-party and Authing SDK token cache on logout", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://rnujdnmxufmzgjvmddla.supabase.co"
    const removeItem = jest.fn()
    Object.defineProperty(global, "window", {
      value: {
        localStorage: {
          getItem: jest.fn((key: string) => key === "sb-rnujdnmxufmzgjvmddla-auth-token" ? "{}" : null),
          key: jest.fn((index: number) => ["sb-rnujdnmxufmzgjvmddla-auth-token"][index] ?? null),
          length: 1,
          removeItem,
        },
      },
      configurable: true,
    })

    const { clearStoredAuthState, clearStoredAuthTokens } = await import("@/lib/client-auth")
    clearStoredAuthTokens()

    expect(removeItem).toHaveBeenCalledWith("idToken")
    expect(removeItem).toHaveBeenCalledWith("authingToken")
    expect(removeItem).toHaveBeenCalledWith("accessToken")
    expect(removeItem).toHaveBeenCalledWith("_authing_token")
    expect(removeItem).toHaveBeenCalledWith("_authing_user")
    expect(removeItem).toHaveBeenCalledWith("sb-rnujdnmxufmzgjvmddla-auth-token")

    clearStoredAuthState()
    expect(removeItem).toHaveBeenCalledWith("currentUser")
  })
})
