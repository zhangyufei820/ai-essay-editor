import { expect, test, type Page } from "@playwright/test"

test.use({ channel: "chrome", video: "off" })
test.skip(process.env.RUN_PRODUCTION_E2E === "1" || process.env.SHENXIANG_SUPABASE_EMAIL_LOGIN !== "1",
  "Uses an isolated local server with native email login enabled and simulated verification")

const email = "student@example.com"

async function interceptLogin(page: Page) {
  const requests: Array<{ action: string; email: string; code?: string }> = []
  await page.route("**/api/auth/email-login", async (route) => {
    const request = route.request().postDataJSON()
    requests.push(request)
    if (request.action === "send") {
      return route.fulfill({ json: { success: true } })
    }
    if (request.code !== "00123456") {
      return route.fulfill({ status: 400, json: { error: "验证码无效或已过期，请检查后重试。" } })
    }
    return route.fulfill({ json: { user: { id: "test-supabase-user", email } } })
  })
  return requests
}

test("retains the invite, verifies resend cooldown and lets another browser enter a received code", async ({ page, browser, baseURL }) => {
  const senderRequests = await interceptLogin(page)
  await page.clock.install()
  await page.goto("/login?ref=INVITE1000&redirect=%2Fterms")
  await expect(page.getByRole("link", { name: "注册新账号" })).toHaveAttribute("href", "/auth/sign-up?ref=INVITE1000&redirect=%2Fterms")
  await expect(page.getByRole("link", { name: "找回原账号" })).toHaveAttribute("href", "/auth/recover-account")
  await page.getByLabel("邮箱地址").fill(email)
  await page.getByRole("button", { name: "获取验证码" }).click()
  await expect(page.getByRole("status").filter({ hasText: "如果该邮箱可用于登录" })).toBeVisible()
  await expect(page.getByRole("button", { name: /秒后可重发/ })).toBeDisabled()
  expect(senderRequests).toEqual([{ action: "send", email }])
  await page.clock.fastForward(61_000)
  await expect(page.getByRole("button", { name: "重新发送验证码" })).toBeEnabled()

  const otherBrowser = await browser.newContext({ baseURL })
  try {
    const receivingPage = await otherBrowser.newPage()
    const receiverRequests = await interceptLogin(receivingPage)
    await receivingPage.goto("/auth/email-login?redirect=%2Fterms")
    // An existing browser may still hold Authing's cached identity.
    await receivingPage.evaluate(() => {
      localStorage.setItem("currentUser", JSON.stringify({ id: "old-authing-identity" }))
      localStorage.setItem("_authing_user", JSON.stringify({ id: "old-authing-identity" }))
    })
    await receivingPage.getByLabel("邮箱地址").fill(email)
    await receivingPage.getByRole("button", { name: "我已有验证码" }).click()
    await receivingPage.getByLabel("邮箱验证码").fill("123456")
    await receivingPage.getByRole("button", { name: "确认登录" }).click()
    await expect(receivingPage.getByRole("alert").filter({ hasText: "验证码无效或已过期" })).toBeVisible()
    expect(await receivingPage.evaluate(() => localStorage.getItem("_authing_user"))).not.toBeNull()

    await receivingPage.getByLabel("邮箱验证码").fill("00123456")
    await receivingPage.getByRole("button", { name: "确认登录" }).click()
    await expect(receivingPage).toHaveURL(/\/terms$/)
    expect(receiverRequests).toEqual([
      { action: "verify", email, code: "123456" },
      { action: "verify", email, code: "00123456" },
    ])
    expect(await receivingPage.evaluate(() => localStorage.getItem("_authing_user"))).toBeNull()
  } finally {
    await otherBrowser.close()
  }
})
