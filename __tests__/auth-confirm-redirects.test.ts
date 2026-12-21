import { NextRequest } from "next/server"
import { handleReferralSignup } from "@/lib/credits"

const exchangeCodeForSessionMock = jest.fn()
const verifyOtpMock = jest.fn()
const getUserMock = jest.fn()

jest.mock("@/lib/supabase/server", () => ({
  createClient: jest.fn(async () => ({
    auth: {
      exchangeCodeForSession: exchangeCodeForSessionMock,
      verifyOtp: verifyOtpMock,
      getUser: getUserMock,
    },
  })),
}))

jest.mock("@/lib/credits", () => ({
  handleReferralSignup: jest.fn(async () => true),
}))

describe("email confirmation redirects", () => {
  const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.NEXT_PUBLIC_APP_URL = "https://www.shenxiang.school"
    exchangeCodeForSessionMock.mockResolvedValue({ error: null })
    verifyOtpMock.mockResolvedValue({ data: { user: null }, error: null })
    getUserMock.mockResolvedValue({ data: { user: null } })
  })

  afterAll(() => {
    if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
    else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl
  })

  it("never redirects a successful PKCE callback to the internal container origin", async () => {
    const { GET } = await import("@/app/auth/callback/route")
    const request = new Request(
      "https://0.0.0.0:3000/auth/callback?code=test-code&next=%2Fchat%3Fwelcome%3Dtrue",
    )

    const response = await GET(request)

    expect(response.status).toBe(307)
    expect(response.headers.get("location")).toBe("https://www.shenxiang.school/chat?welcome=true")
  })

  it("uses the public app origin for token-hash confirmation redirects", async () => {
    const { GET } = await import("@/app/auth/confirm/route")
    const request = new NextRequest(
      "https://0.0.0.0:3000/auth/confirm?token_hash=test-hash&type=signup&next=%2Fchat",
    )

    const response = await GET(request)

    expect(response.status).toBe(307)
    expect(response.headers.get("location")).toBe("https://www.shenxiang.school/chat")
  })

  it("uses the public app origin for callback errors", async () => {
    const { GET } = await import("@/app/auth/callback/route")

    const response = await GET(new Request("https://0.0.0.0:3000/auth/callback"))

    expect(response.headers.get("location")).toBe(
      "https://www.shenxiang.school/auth/error?error=missing_code",
    )
  })

  it.each(["", "pkce_"])("settles a confirmation from a new browser with token prefix %s", async (prefix) => {
    const { POST } = await import("@/app/auth/confirm/route")
    const tokenHash = prefix + "a".repeat(56)
    verifyOtpMock.mockResolvedValueOnce({
      data: { user: { id: "invitee", email_confirmed_at: "2026-12-07T10:00:00Z", user_metadata: { referral_code: " INVITE " } } },
      error: null,
    }).mockResolvedValueOnce({ data: { user: null }, error: { code: "otp_expired" } })

    const makeRequest = () => new NextRequest("https://www.shenxiang.school/auth/confirm", {
      method: "POST",
      headers: { Origin: "https://www.shenxiang.school" },
      body: new URLSearchParams({ token_hash: tokenHash }),
    })
    const confirmed = await POST(makeRequest())
    const repeated = await POST(makeRequest())

    expect(verifyOtpMock).toHaveBeenCalledWith({ type: "signup", token_hash: tokenHash })
    expect(confirmed.status).toBe(303)
    expect(confirmed.headers.get("location")).toBe("https://www.shenxiang.school/chat?welcome=true")
    expect(confirmed.headers.get("cache-control")).toBe("no-store")
    expect(repeated.headers.get("location")).toBe("https://www.shenxiang.school/auth/error?error=verification_failed")
    expect(handleReferralSignup).toHaveBeenCalledTimes(1)
    expect(handleReferralSignup).toHaveBeenCalledWith("invitee", "INVITE")
  })

  it("does not verify a missing or malformed confirmation token", async () => {
    const { POST } = await import("@/app/auth/confirm/route")
    const response = await POST(new NextRequest("https://www.shenxiang.school/auth/confirm", {
      method: "POST",
      body: new URLSearchParams({ token_hash: "invalid" }),
    }))

    expect(response.status).toBe(303)
    expect(response.headers.get("location")).toContain("error=verification_failed")
    expect(verifyOtpMock).not.toHaveBeenCalled()
  })

  it("shows a retry message when the auth service is unavailable", async () => {
    const { POST } = await import("@/app/auth/confirm/route")
    verifyOtpMock.mockResolvedValueOnce({ data: { user: null }, error: { status: 503 } })

    const response = await POST(new NextRequest("https://www.shenxiang.school/auth/confirm", {
      method: "POST",
      body: new URLSearchParams({ token_hash: "a".repeat(56) }),
    }))

    expect(response.headers.get("location")).toBe("https://www.shenxiang.school/auth/error?error=confirmation_unavailable")
    expect(handleReferralSignup).not.toHaveBeenCalled()
  })
  it("accepts a six-digit signup code in a fresh browser and settles only the verified account once", async () => {
    const { POST } = await import("@/app/auth/confirm/route")
    const user = {
      id: "confirmed-invitee",
      email: "student@example.com",
      email_confirmed_at: "2026-12-07T10:00:00Z",
      user_metadata: { referral_code: " INVITE " },
    }
    verifyOtpMock.mockResolvedValueOnce({
      data: { user, session: { access_token: "not-in-the-response" } },
      error: null,
    }).mockResolvedValueOnce({ data: { user: null }, error: { code: "otp_expired" } })

    const makeRequest = () => new NextRequest("https://www.shenxiang.school/auth/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://www.shenxiang.school" },
      body: JSON.stringify({ email: " Student@Example.com ", code: "001234", referralCode: "UNTRUSTED" }),
    })

    const confirmed = await POST(makeRequest())
    const repeated = await POST(makeRequest())

    expect(verifyOtpMock).toHaveBeenCalledWith({ type: "signup", email: "student@example.com", token: "001234" })
    expect(confirmed.status).toBe(200)
    expect(confirmed.headers.get("cache-control")).toBe("no-store")
    expect(await confirmed.json()).toEqual({ user: { id: user.id, email: user.email } })
    expect(repeated.status).toBe(400)
    expect(handleReferralSignup).toHaveBeenCalledTimes(1)
    expect(handleReferralSignup).toHaveBeenCalledWith(user.id, "INVITE")
  })

})
