import { NextRequest } from "next/server"
import { POST } from "@/app/api/auth/email-login/route"
import { applyRateLimit } from "@/lib/rate-limit"
import { createServerClient } from "@/lib/supabase/server"

const sendOtp = jest.fn()
const verifyOtp = jest.fn()

jest.mock("@/lib/supabase/server", () => ({
  createServerClient: jest.fn(async () => ({ auth: { signInWithOtp: sendOtp, verifyOtp } })),
}))
jest.mock("@/lib/rate-limit", () => ({ applyRateLimit: jest.fn(() => null) }))
jest.mock("@/lib/logger", () => ({ logger: { warn: jest.fn() } }))

function request(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("https://shenxiang.school/api/auth/email-login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://shenxiang.school", ...headers },
    body: JSON.stringify(body),
  })
}

const oldFlag = process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN
const email = "student@example.com"

beforeEach(() => {
  jest.clearAllMocks()
  process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN = "1"
  jest.mocked(applyRateLimit).mockReturnValue(null)
  sendOtp.mockResolvedValue({ error: null })
  verifyOtp.mockResolvedValue({
    data: {
      session: { access_token: "not-for-the-response" },
      user: { id: "existing-user", email, user_metadata: { private: "not-for-the-response" } },
    },
    error: null,
  })
})

afterEach(() => {
  if (oldFlag === undefined) delete process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN
  else process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN = oldFlag
})

it("is inactive until the server-side rollout flag is enabled", async () => {
  delete process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN

  const response = await POST(request({ action: "send", email }))

  expect(response.status).toBe(404)
  expect(createServerClient).not.toHaveBeenCalled()
})

it("requests a native sign-in code with account creation disabled", async () => {
  const response = await POST(request({ action: "send", email: " Student@Example.com " }))

  expect(response.status).toBe(200)
  expect(response.headers.get("cache-control")).toBe("no-store")
  expect(sendOtp).toHaveBeenCalledWith({ email, options: { shouldCreateUser: false } })
  expect(verifyOtp).not.toHaveBeenCalled()
})

it("gives unknown addresses and valid mail requests the same public response", async () => {
  const sent = await POST(request({ action: "send", email }))
  sendOtp.mockResolvedValueOnce({ error: { status: 422, code: "otp_disabled" } })
  const unknown = await POST(request({ action: "send", email: "other@example.com" }))

  expect(unknown.status).toBe(sent.status)
  expect(await unknown.json()).toEqual(await sent.json())
})

it("verifies only the Supabase login purpose and exposes only the verified profile fields", async () => {
  const response = await POST(request({ action: "verify", email, code: "001234" }))

  expect(verifyOtp).toHaveBeenCalledWith({ email, token: "001234", type: "magiclink" })
  expect(sendOtp).not.toHaveBeenCalled()
  expect(await response.json()).toEqual({ user: { id: "existing-user", email } })
})

it("requires a session from the provider", async () => {
  verifyOtp.mockResolvedValueOnce({ data: { session: null, user: { id: "existing-user", email } }, error: null })

  const response = await POST(request({ action: "verify", email, code: "123456" }))

  expect(response.status).toBe(400)
  expect(await response.json()).not.toHaveProperty("user")
})

it("keeps verification rejections generic", async () => {
  verifyOtp.mockResolvedValueOnce({ data: {}, error: { status: 403, code: "otp_expired", message: "private upstream details" } })

  const response = await POST(request({ action: "verify", email, code: "123456" }))

  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({ error: "验证码无效或已过期，请检查后重试。" })
})

it("rejects malformed and oversized requests before calling the provider", async () => {
  const malformed = await POST(request({ action: "verify", email, code: "2345" }))
  const oversized = await POST(request({ action: "send", email, data: "x".repeat(1_100) }))

  expect(malformed.status).toBe(400)
  expect(oversized.status).toBe(400)
  expect(createServerClient).not.toHaveBeenCalled()
})

it("enforces the origin and the send rate limit before billing the email provider", async () => {
  const foreign = await POST(request({ action: "send", email }, { Origin: "https://outside.example.com" }))
  expect(foreign.status).toBe(403)

  jest.mocked(applyRateLimit).mockReturnValueOnce(null).mockReturnValueOnce(new Response(null, { status: 429 }))
  const limited = await POST(request({ action: "send", email }))

  expect(limited.status).toBe(429)
  expect(createServerClient).not.toHaveBeenCalled()
})
