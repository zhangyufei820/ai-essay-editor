import { devices, expect, test } from "@playwright/test"

const fileName = "classroom-sample.wav"
const transcript = "同学们，今天我们学习用分数表示部分和整体。"

function createWav() {
  const samples = 800
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write("RIFF", 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write("WAVEfmt ", 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8_000, 24)
  wav.writeUInt32LE(16_000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write("data", 36)
  wav.writeUInt32LE(samples * 2, 40)
  return wav
}

test.use({ channel: "chrome", screenshot: "off", trace: "off", video: "off" })
test.skip(process.env.RUN_PRODUCTION_E2E === "1", "Uses local simulated upload and chat responses")

for (const device of ["desktop", "mobile"] as const) {
  test(`teaching assistant accepts and sends audio on ${device}`, async ({ browser, baseURL }) => {
    const page = await browser.newPage(device === "mobile"
      ? { ...devices["iPhone 13"], bypassCSP: true }
      : undefined)
    let transcriptionRequests = 0
    try {
      await page.addInitScript(() => {
        localStorage.setItem("idToken", "simulated.test.token")
      })
      await page.route("**/*", async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return route.abort()

        if (url.pathname === "/api/voice/stt") {
          transcriptionRequests += 1
          expect(request.postData()).toContain(`filename="${fileName}"`)
          expect(request.postData()).toMatch(/name="mode"\r\n\r\nteaching\r\n/)
          expect(request.headers().accept).toBe("text/event-stream")
          await expect(page.getByRole("status").filter({ hasText: "正在转写课堂音频" })).toBeVisible()
          await expect(page.getByRole("button", { name: "发送消息" })).toBeDisabled()
          const terminal = device === "desktop" && transcriptionRequests === 1
            ? { type: "error", status: 422, error: "没有识别到语音，请检查录音后重新上传。" }
            : { type: "result", text: transcript }
          return route.fulfill({
            contentType: "text/event-stream",
            body: `: accepted\n\n: heartbeat\n\ndata: ${JSON.stringify(terminal)}\n\n`,
          })
        }
        expect(url.pathname).not.toBe("/api/dify-upload")
        if (url.pathname === "/api/dify-chat") {
          const chat = request.postDataJSON()
          expect(chat.model).toBe("teaching-pro")
          expect(chat.query).toContain(fileName)
          expect(chat.query).toContain(transcript)
          expect(chat.fileIds).toEqual([])
          expect(chat.fileAttachments).toEqual([])
          expect(chat.fileUrls).toEqual([])
          return route.fulfill({
            contentType: "text/event-stream",
            body: `data: ${JSON.stringify({ answer: "已收到课堂音频，下面整理教学反馈。" })}\n\n`,
          })
        }
        if (url.pathname === "/api/user/credits") {
          return route.fulfill({ json: { userId: "teaching-upload-test", credits: 100 } })
        }
        if (url.pathname === "/api/save-message" && request.method() === "POST") {
          expect(request.postData()).not.toContain(transcript)
        }
        if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { sessions: [], messages: [], saved: true } })
        return route.continue()
      })

      await page.goto(`${baseURL}/chat/teaching-pro`, { waitUntil: "domcontentloaded" })
      if (device === "mobile") {
        // The Next.js development badge overlaps the mobile attachment button.
        await page.addStyleTag({ content: "nextjs-portal { display: none }" })
      }
      const fileInput = page.getByLabel("文件上传", { exact: true })
      await expect(fileInput).toHaveAttribute("accept", /(?:^|,)\.wav(?:,|$)/)
      await expect(page.getByPlaceholder("输入内容开始对话...")).toBeEnabled()
      await page.getByPlaceholder("输入内容开始对话...").fill("请分析课堂教学目标。")
      if (device === "mobile") await page.getByPlaceholder("输入内容开始对话...").blur()
      const chooseAudio = async () => {
        const chooser = page.waitForEvent("filechooser")
        if (device === "mobile") {
          await page.getByRole("button", { name: "展开输入工具" }).click()
          await page.getByText("上传文件", { exact: true }).click()
        } else {
          await page.getByLabel("上传附件", { exact: true }).click()
        }
        await (await chooser).setFiles({ name: fileName, mimeType: "audio/wav", buffer: createWav() })
      }
      await chooseAudio()
      if (device === "desktop") {
        await expect(page.getByText("没有识别到语音，请检查录音后重新上传。").first()).toBeVisible()
        await expect(page.getByText(fileName, { exact: true })).toHaveCount(0)
        await chooseAudio()
      }

      await expect(page.getByText(fileName, { exact: true })).toBeVisible()
      await page.getByRole("button", { name: "发送消息" }).click()
      await expect(page.getByText("已收到课堂音频，下面整理教学反馈。")).toBeVisible()
      expect(transcriptionRequests).toBe(device === "desktop" ? 2 : 1)
    } finally {
      await page.close()
    }
  })
}
