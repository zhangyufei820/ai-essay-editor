import { expect, test, type Page } from "@playwright/test"

test.use({ channel: "chrome", video: "off" })
test.skip(process.env.RUN_PRODUCTION_E2E === "1", "Uses simulated email delivery")

type MailRequest = {
  action: string
  redirectTo: string | null
  body: unknown
}

async function interceptMail(page: Page, rateLimited = false) {
  const requests: MailRequest[] = []
  await page.route("**/*", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const action = url.pathname.match(/^\/auth\/v1\/(signup|resend)$/)?.[1]

    if (!action) {
      if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return route.continue()
      return route.abort()
    }

    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": request.headers()["access-control-request-headers"] || "*",
      "access-control-allow-methods": "POST, OPTIONS",
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers })

    requests.push({ action, redirectTo: url.searchParams.get("redirect_to"), body: request.postDataJSON() })
    if (rateLimited) {
      return route.fulfill({
        status: 429,
        headers,
        json: { error_code: "over_email_send_rate_limit", msg: "Email rate limit exceeded" },
      })
    }

    return route.fulfill({ headers, json: { id: "controlled-test-user", email: "student@example.com" } })
  })
  return requests
}

async function checkInvalidEmail(page: Page) {
  await expect(async () => {
    await page.getByLabel("邮箱").fill("not-an-email")
    await page.getByRole("button", { name: "重发确认邮件" }).click()
    await expect(page.getByRole("alert").filter({ hasText: "请输入有效的邮箱地址。" })).toBeVisible({ timeout: 500 })
  }).toPass({ timeout: 10_000 })
}

test("signup preserves the invitation and can resend after the cooldown", async ({ page }) => {
  const requests = await interceptMail(page)
  await page.clock.install()
  await page.goto("/auth/sign-up?ref=INVITE1000&redirect=%2Fchat%3Fwelcome%3Dtrue")
  await checkInvalidEmail(page)
  await page.getByLabel("昵称").fill("测试用户")
  await page.getByLabel("邮箱").fill("Student@Example.com")
  await page.getByLabel("密码", { exact: true }).fill("ControlledTest123!")
  await page.getByLabel("确认密码", { exact: true }).fill("ControlledTest123!")
  await page.getByRole("button", { name: "立即注册" }).click()

  await expect(page.getByText("确认您的邮箱")).toBeVisible()
  await expect(page.getByText("student@example.com", { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: /秒后可重发/ })).toBeDisabled()
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({
    action: "signup",
    body: { email: "student@example.com", data: { display_name: "测试用户", referral_code: "INVITE1000" } },
  })
  expect(new URL(requests[0].redirectTo!).searchParams.get("next")).toBe("/chat?welcome=true")

  await page.clock.fastForward(61_000)
  await page.getByRole("button", { name: "重发确认邮件" }).click()
  await expect(page.getByRole("button", { name: /秒后可重发/ })).toBeDisabled()
  expect(requests).toHaveLength(2)
  expect(requests[1]).toMatchObject({
    action: "resend",
    redirectTo: requests[0].redirectTo,
    body: { type: "signup", email: "student@example.com" },
  })
})

test("the signup form can resend by email alone and reports the provider limit", async ({ page }) => {
  const requests = await interceptMail(page, true)
  await page.goto("/auth/sign-up")
  await checkInvalidEmail(page)
  expect(requests).toHaveLength(0)

  await page.getByLabel("邮箱").fill("Student@Example.com")
  await page.getByRole("button", { name: "重发确认邮件" }).click()
  await expect(page.getByRole("alert").filter({ hasText: "确认邮件发送量已达上限，请稍后再试。" })).toBeVisible()
  await expect(page.getByRole("button", { name: /秒后可重发/ })).toBeDisabled()
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ action: "resend", body: { type: "signup", email: "student@example.com" } })
})

test("opening an email link in a fresh browser waits for explicit confirmation", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL })
  const tokenHash = `pkce_${"a".repeat(56)}`
  const submissions: Array<{ method: string; body: string | null }> = []

  try {
    const page = await context.newPage()
    await page.route("**/auth/confirm", async (route) => {
      submissions.push({ method: route.request().method(), body: route.request().postData() })
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>测试确认完成</h1>" })
    })

    await page.goto(`/auth/confirm-signup#token_hash=${tokenHash}`)
    const confirmButton = page.getByRole("button", { name: "确认邮箱" })
    await expect(confirmButton).toBeEnabled()
    expect(submissions).toHaveLength(0)

    await confirmButton.click()
    await expect(page.getByRole("heading", { name: "测试确认完成" })).toBeVisible()
    expect(submissions).toEqual([{ method: "POST", body: `token_hash=${tokenHash}` }])
  } finally {
    await context.close()
  }
})

test("a returning signup user can enter the email code without submitting another registration", async ({ page }) => {
  const requests: unknown[] = []
  await page.route("**/auth/confirm", async (route) => {
    requests.push(route.request().postDataJSON())
    await route.fulfill({ json: { user: { id: "new-test-user", email: "student@example.com" } } })
  })
  await page.goto("/auth/sign-up?redirect=%2Fterms")
  await page.getByLabel("邮箱", { exact: true }).fill("Student@Example.com")
  await expect(async () => {
    await page.getByRole("button", { name: "我已有注册验证码" }).click()
    await expect(page.getByLabel("6 位注册验证码")).toBeVisible({ timeout: 500 })
  }).toPass({ timeout: 10_000 })
  await page.getByLabel("6 位注册验证码").fill("001234")
  await page.getByRole("button", { name: "用验证码确认注册" }).click()

  await expect(page).toHaveURL(/\/terms$/)
  expect(requests).toEqual([{ email: "student@example.com", code: "001234" }])
})
