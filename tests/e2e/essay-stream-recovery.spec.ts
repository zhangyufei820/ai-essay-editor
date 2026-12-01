import { expect, test } from "@playwright/test"

const report = [
  "# 作文批改报告",
  "综合总分：86分",
  "## 总评",
  "主题明确，叙事连贯。请补写校园劳动中自己遇到的问题，以及同学如何分工解决。",
  "## 修改建议",
  "在结尾写清楚这次劳动给你带来的具体变化，并用一个动作体现前后对比。",
].join("\n")

test.use({ channel: "chrome", screenshot: "off", trace: "off", video: "off" })
test.skip(process.env.RUN_PRODUCTION_E2E === "1", "Uses local simulated chat responses")

for (const interruption of ["network_error", "truncated_stream", "missing_task", "completed_stream"] as const) {
  test(`standard essay handles ${interruption}`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("idToken", "simulated.test.token")
    })

    let requestId = ""
    let sessionId = ""
    let recoveryRequests = 0
    const submissionOrigins: string[] = []
    const savedAnswers: string[] = []

    await page.route("**/*", async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return route.abort()

      if (url.pathname === "/api/dify-chat") {
        submissionOrigins.push(url.origin)
        const submission = request.postDataJSON()
        requestId = submission.requestId
        sessionId = submission.sessionId
        if (interruption === "network_error" || interruption === "missing_task") return route.abort("failed")

        const events = interruption === "truncated_stream"
          ? [{ event: "message", answer: "这段评分还没有生成完" }]
          : [{ event: "message", answer: report }, { event: "message_end" }]
        return route.fulfill({
          contentType: "text/event-stream",
          body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
        })
      }

      if (url.pathname === "/api/essay-result/recover") {
        recoveryRequests += 1
        expect(url.searchParams.get("requestId")).toBe(requestId)
        if (interruption === "missing_task") {
          await expect(page.getByText("未收到批改服务的响应，正在查找这次批改的结果…")).toBeVisible()
          await page.clock.setSystemTime(new Date(Date.now() + 21_000))
          return route.fulfill({ status: 404, json: { error: "没有可恢复的作文批改任务" } })
        }
        return route.fulfill({ json: { ready: true, sessionId, answer: report } })
      }

      if (url.pathname === "/api/task-status") {
        return route.fulfill({ json: { tasks: interruption !== "missing_task" && url.searchParams.has("requestId")
          ? [{ status: "failed", error_message: "作文批改服务响应超时。" }]
          : [] } })
      }

      if (url.pathname === "/api/save-message") {
        const message = request.postDataJSON()
        if (message.role === "assistant") savedAnswers.push(message.content)
        return route.fulfill({ json: { saved: true } })
      }

      if (url.pathname === "/api/user/credits") {
        return route.fulfill({ json: { userId: "essay-browser-test", credits: 100 } })
      }

      if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { sessions: [], messages: [] } })
      return route.continue()
    })

    await page.goto("/chat/standard", { waitUntil: "domcontentloaded" })
    await page.getByPlaceholder("输入内容开始对话...").fill("请批改我的作文并给出改进建议。")
    await page.getByRole("button", { name: "发送消息" }).click()

    if (interruption === "missing_task") {
      await expect(page.locator("article").getByText("没有找到可恢复的批改记录。请检查网络连接后重新提交。")).toBeVisible()
      await expect(page.getByText("后端已接收请求", { exact: false })).toHaveCount(0)
      expect(savedAnswers).toEqual([])
    } else {
      await expect(page.getByText(/综合总分|综合评分/).last()).toBeVisible()
      await expect.poll(() => savedAnswers).toEqual([report])
      await expect(page.getByText("这段评分还没有生成完")).toHaveCount(0)
      await expect(page.getByText("当前回复未完整送达")).toHaveCount(0)
    }
    expect(submissionOrigins).toEqual([new URL(page.url()).origin])
    expect(recoveryRequests).toBe(interruption === "completed_stream" ? 0 : 1)
  })
}
