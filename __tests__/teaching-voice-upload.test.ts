import { NextRequest } from "next/server"

jest.mock("@/lib/auth/verified-user", () => ({
  requireUser: jest.fn(async () => ({ user: { id: "test-teacher" }, response: null })),
}))
jest.mock("@/lib/rate-limit", () => ({
  checkIpRateLimit: jest.fn(() => ({ allowed: true })),
  getClientIP: jest.fn(() => "test-client"),
}))

import { POST } from "@/app/api/voice/stt/route"

function sttRequest(file: File, mode?: string, options?: RequestInit) {
  const form = new FormData()
  form.set("file", file)
  if (mode) form.set("mode", mode)
  else form.set("target", "the school")
  return new NextRequest("http://localhost/api/voice/stt", { ...options, method: "POST", body: form })
}

const streamHeaders = { Accept: "text/event-stream" }

function teachingStreamRequest(signal?: AbortSignal) {
  const file = new File(["audio fixture"], "lesson.wav", { type: "audio/wav" })
  return sttRequest(file, "teaching", { headers: streamHeaders, signal })
}

describe("teaching audio transcription", () => {
  const savedBase = process.env.VECOAI_LLM_BASE_URL
  const savedKey = process.env.VECOAI_LLM_API_KEY
  beforeEach(() => {
    process.env.VECOAI_LLM_BASE_URL = "https://configured-audio-provider.example/v1/"
    process.env.VECOAI_LLM_API_KEY = "test-audio-credential"
  })
  afterEach(() => {
    if (savedBase === undefined) delete process.env.VECOAI_LLM_BASE_URL
    else process.env.VECOAI_LLM_BASE_URL = savedBase
    if (savedKey === undefined) delete process.env.VECOAI_LLM_API_KEY
    else process.env.VECOAI_LLM_API_KEY = savedKey
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it.each(["audio/x-m4a", "application/octet-stream", "audio/mp4"])("sends a Chinese m4a recording as %s with its canonical audio MIME", async (type) => {
    const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "internal" }, { text: "  今天学习数学分数。  " }] } }],
    }))
    const response = await POST(sttRequest(new File(["audio fixture"], "课堂.M4A", { type }), "teaching"))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ text: "今天学习数学分数。" })
    const [url, options] = fetchMock.mock.calls[0]!
    expect(url).toContain("/v1beta/models/gemini-3.5-flash:generateContent")
    const body = JSON.parse(String(options?.body))
    expect(body.contents[0].parts[0].text).toContain("保持原语言")
    expect(body.contents[0].parts[1].inlineData).toEqual({
      mimeType: "audio/mp4", data: Buffer.from("audio fixture").toString("base64"),
    })
  })

  it("keeps the existing English pronunciation request by default", async () => {
    const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ text: "the school" }))
    const response = await POST(sttRequest(
      new File(["audio fixture"], "recording.webm", { type: "audio/webm" }),
      undefined,
      { headers: streamHeaders },
    ))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ text: "the school" })
    const form = fetchMock.mock.calls[0]?.[1]?.body as FormData
    expect(form.get("language")).toBe("en")
    expect(form.get("prompt")).toBe("The learner is reading this English word or sentence: the school")
  })

  it("rejects an incompatible file instead of treating it as uploaded audio", async () => {
    const fetchMock = jest.spyOn(globalThis, "fetch")
    const response = await POST(sttRequest(
      new File(["text"], "fake.m4a", { type: "text/plain" }),
      "teaching",
      { headers: streamHeaders },
    ))
    expect(response.status).toBe(415)
    expect(await response.json()).toEqual({ error: expect.stringContaining("有效的音频文件") })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("rejects an empty usable transcript without inventing speech", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: "NO_SPEECH" }] } }],
    }))
    const response = await POST(sttRequest(new File(["audio fixture"], "lesson.wav", { type: "audio/wav" }), "teaching"))
    expect(response.status).toBe(422)
  })

  it("does not forward a truncated class transcript as a completed upload", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "今天学习数学分数，下面还要" }] } }],
    }))
    const response = await POST(sttRequest(new File(["audio fixture"], "lesson.wav", { type: "audio/wav" }), "teaching"))
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({ error: expect.stringContaining("分段") })
  })

  it("keeps a configured provider's failure detail server-side", async () => {
    const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: { message: "private provider error" } }, { status: 403 }))
    const response = await POST(sttRequest(new File(["audio fixture"], "lesson.mp3", { type: "audio/mpeg" }), "teaching"))
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: "课堂音频转写暂时不可用，请稍后重试。" })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("streams an immediate comment and heartbeats before one terminal result", async () => {
    jest.useFakeTimers()
    let finishTranscription!: (response: Response) => void
    const providerResponse = new Promise<Response>((resolve) => { finishTranscription = resolve })
    jest.spyOn(globalThis, "fetch").mockReturnValue(providerResponse)
    const response = await POST(teachingStreamRequest())

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8")
    expect(response.headers.get("cache-control")).toContain("no-store")
    expect(response.headers.get("x-accel-buffering")).toBe("no")
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    expect(decoder.decode((await reader.read()).value)).toMatch(/^:[^\n]*\n\n$/)

    jest.advanceTimersByTime(15_000)
    expect(decoder.decode((await reader.read()).value)).toMatch(/^:[^\n]*\n\n$/)
    finishTranscription(Response.json({
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: "第一行\n第二行" }] } }],
    }))
    expect(decoder.decode((await reader.read()).value)).toBe(
      `data: ${JSON.stringify({ type: "result", text: "第一行\n第二行" })}\n\n`,
    )
    expect((await reader.read()).done).toBe(true)
  })

  it("streams the public error and original status for an incomplete transcript", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      candidates: [{ finishReason: "MAX_TOKENS" }],
    }))
    const response = await POST(teachingStreamRequest())
    const frames = (await response.text()).split("\n\n").filter((frame) => frame.startsWith("data: "))
    expect(frames.map((frame) => JSON.parse(frame.slice(6)))).toEqual([
      { type: "error", status: 422, error: expect.stringContaining("分段") },
    ])
  })

  it("streams a public error when the provider connection fails", async () => {
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("private provider detail"))
    const response = await POST(teachingStreamRequest())
    const frames = (await response.text()).split("\n\n").filter((frame) => frame.startsWith("data: "))
    expect(frames.map((frame) => JSON.parse(frame.slice(6)))).toEqual([
      { type: "error", status: 503, error: expect.any(String) },
    ])
    expect(frames.join("")).not.toContain("private provider detail")
  })

  it.each(["request abort", "response cancellation"])("cancels the provider on %s", async (reason) => {
    let captureProviderSignal!: (signal: AbortSignal) => void
    const providerStarted = new Promise<AbortSignal>((resolve) => { captureProviderSignal = resolve })
    jest.spyOn(globalThis, "fetch").mockImplementation((_url, options) => {
      const signal = options!.signal!
      captureProviderSignal(signal)
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
    })
    const requestAbort = new AbortController()
    const response = await POST(teachingStreamRequest(requestAbort.signal))
    expect(response.headers.get("content-type")).toContain("text/event-stream")
    const providerSignal = await providerStarted
    const reader = response.body!.getReader()
    await reader.read()

    if (reason === "request abort") requestAbort.abort()
    else await reader.cancel()

    expect(providerSignal.aborted).toBe(true)
    expect((await reader.read()).done).toBe(true)
  })
})
