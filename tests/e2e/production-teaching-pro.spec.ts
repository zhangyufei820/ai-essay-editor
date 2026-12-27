import { expect, test, type Page } from "@playwright/test"
import { readE2eCredentials } from "./e2e-secrets"

test.use({ channel: "chrome", screenshot: "off", trace: "off", video: "off" })
test.skip(process.env.RUN_PRODUCTION_E2E !== "1", "Only run against production explicitly")

const placeholder = "输入内容开始对话..."

async function captureTranscription(page: Page) {
  // Chromium may discard the network response body when the app cancels its
  // reader after the terminal SSE record. Observe a browser-side clone instead.
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const response = await originalFetch(input, init)
      const url = new URL(input instanceof Request ? input.url : input.toString(), window.location.href)
      if (url.pathname === "/api/voice/stt" && response.headers.get("content-type")?.startsWith("text/event-stream")) {
        const captured = response.clone().text()
        Object.assign(window, { teachingTranscriptionBody: captured })
      }
      return response
    }
  })
}

async function readTranscription(page: Page) {
  await page.waitForFunction(() => "teachingTranscriptionBody" in window)
  const body = await page.evaluate(async () => await (window as Window & { teachingTranscriptionBody?: Promise<string> }).teachingTranscriptionBody)
  expect(body).toBeTruthy()
  const terminal = body!.split("\n\n").filter((frame) => frame.startsWith("data: ")).map((frame) => JSON.parse(frame.slice(6))).pop()
  expect(terminal?.type).toBe("result")
  expect(typeof terminal.text).toBe("string")
  return terminal.text as string
}

async function openTeachingPro(page: Page) {
  const { phone, password } = readE2eCredentials()
  test.skip(!password, "SHENXIANG_E2E_TEST_PASSWORD is not configured")
  await page.goto("/login?method=phone&redirect=/chat/teaching-pro", { waitUntil: "domcontentloaded" })
  await page.getByRole("tab", { name: "Password" }).click({ timeout: 30_000 })
  await page.locator("#passworLogin_account").fill(phone)
  await page.locator("#passworLogin_password").fill(password)
  await page.locator("button[type='submit']").filter({ hasText: "Sign In" }).click()
  await page.waitForURL(/\/chat\/teaching-pro(?:$|\?)/, { timeout: 45_000 })
  await expect(page.getByPlaceholder(placeholder)).toBeEnabled({ timeout: 30_000 })
}

async function submitAndVerify(page: Page, subject: RegExp) {
  const reply = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/dify-chat" && response.request().method() === "POST",
    { timeout: 60_000 },
  )
  const save = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/save-message"
      && response.request().method() === "POST" && response.request().postDataJSON()?.role === "assistant",
    { timeout: 300_000 },
  )
  await page.getByRole("button", { name: "发送消息" }).click()
  const response = await reply
  expect(response.ok()).toBe(true)
  expect(response.request().postDataJSON().model).toBe("teaching-pro")
  console.log(`Teaching evaluation request: ${response.headers()["x-request-id"] || "unknown"}`)
  const stream = await response.text()
  const events = stream.split("\n").flatMap((line) => {
    if (!line.startsWith("data: {")) return []
    return [JSON.parse(line.slice(6)) as { event?: string }]
  })
  expect(events.some((event) => event.event === "error")).toBe(false)

  const answer = page.locator("article").last()
  await expect(answer).toContainText(subject, { timeout: 30_000 })
  await expect(answer).toContainText(/目标|证据|教学|评价|改进/)
  await expect(page.getByText("当前回复未完整送达")).toHaveCount(0)
  const saved = await save
  expect(saved.ok()).toBe(true)
  const sessionId = saved.request().postDataJSON().session_id
  expect(sessionId).toMatch(/^[0-9a-f-]{36}$/i)
  await page.goto(`/chat/teaching-pro?sessionId=${encodeURIComponent(sessionId)}`, { waitUntil: "domcontentloaded" })
  await expect(page.locator("article").last()).toContainText(subject, { timeout: 30_000 })
}

test("transcribes a Chinese recording and delivers a teaching evaluation", async ({ page }) => {
  test.setTimeout(390_000)
  const audioPath = process.env.TEACHING_E2E_AUDIO_PATH
  test.skip(!audioPath, "A synthetic Chinese speech fixture is required")
  await captureTranscription(page)
  await openTeachingPro(page)
  const transcription = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/voice/stt" && response.request().method() === "POST",
    { timeout: 30_000 },
  )
  await page.getByLabel("文件上传").setInputFiles(audioPath!)
  const response = await transcription
  expect(response.ok(), `transcription HTTP ${response.status()}`).toBe(true)
  expect(response.headers()["content-type"]).toContain("text/event-stream")
  const transcript = await readTranscription(page)
  expect(transcript).toMatch(/分数|苹果|四分之一/)
  await expect(page.getByText(audioPath!.split("/").pop()!, { exact: true })).toBeVisible()
  await page.getByPlaceholder(placeholder).fill("请依据课堂录音分析学习目标的达成证据，并给出一项具体改进建议。")
  await expect(page.getByRole("button", { name: "发送消息" })).toBeEnabled({ timeout: 15_000 })
  await submitAndVerify(page, /分数|苹果|四分之一/)
})

test("keeps a long classroom recording upload connected until transcription completes", async ({ page }) => {
  test.setTimeout(180_000)
  const audioPath = process.env.TEACHING_E2E_LONG_AUDIO_PATH
  test.skip(!audioPath, "A synthetic long recording fixture is required")
  await captureTranscription(page)
  await openTeachingPro(page)
  const transcription = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/voice/stt" && response.request().method() === "POST",
    { timeout: 45_000 },
  )
  await page.getByLabel("文件上传").setInputFiles(audioPath!)
  const response = await transcription
  expect(response.ok(), `transcription HTTP ${response.status()}`).toBe(true)
  expect(response.headers()["content-type"]).toContain("text/event-stream")
  const transcript = await readTranscription(page)
  expect(transcript).toMatch(/苹果/)
  expect(transcript).toMatch(/正方形/)
  expect(transcript).toMatch(/纸条/)
  await expect(page.getByText(audioPath!.split("/").pop()!, { exact: true })).toBeVisible()
})

test("analyzes a long pasted transcript without the brittle classifier", async ({ page }) => {
  test.setTimeout(390_000)
  await openTeachingPro(page)
  const activities = [
    "观察水滴在不同表面的形态并记录现象",
    "解释透明容器上出现的小水珠并提出验证方法",
    "比较温水和冷水旁边的玻璃片并提出假设",
    "区分水的蒸发和空气中水蒸气的凝结",
    "复核小组结论并指出证据和解释的区别",
  ]
  const lines = Array.from({ length: 42 }, (_, index) => {
    const time = `${String(index).padStart(2, "0")}:00`
    const activity = activities[index % activities.length]
    return `老师 ${time}：第${index + 1}组先${activity}。请描述现象，再用实验记录支持你的结论，并说出还有什么没有测量。\n学生 ${time}：我们先对比两组条件，写下观察到的区别，然后讨论哪一个变量可能影响了结果。我们把证据标记在小组记录表上，准备和同学交换检验。`
  })
  await page.getByPlaceholder(placeholder).fill(`以下是课堂实录。请给出教学评一体化报告，关注水循环课堂中的目标、学习证据与改进措施。\n\n${lines.join("\n\n")}`)
  await submitAndVerify(page, /水循环|蒸发|凝结|水珠/)
})
