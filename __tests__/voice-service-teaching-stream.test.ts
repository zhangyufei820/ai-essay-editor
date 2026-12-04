jest.mock("@/lib/client-auth", () => ({
  getRequiredAuthHeaders: jest.fn(async () => ({ Authorization: "Bearer test" })),
  getVerifiedAuthHeaders: jest.fn(),
}))

import { transcribeTeachingAudio } from "@/lib/voice-service"

const audio = new File(["audio"], "sample.wav", { type: "audio/wav" })

function streamResponse(chunks: Uint8Array[]) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  }), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } })
}

afterEach(() => jest.restoreAllMocks())

it("ignores heartbeats and reads transcript characters and event boundaries split across network chunks", async () => {
  const transcript = "请打开课本。"
  const encoded = new TextEncoder().encode(`: ready\r\n\r\n: heartbeat\n\ndata: ${JSON.stringify({ type: "result", text: transcript })}\n\n`)
  const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(streamResponse(Array.from(encoded, (byte) => Uint8Array.of(byte))))

  await expect(transcribeTeachingAudio(audio)).resolves.toBe(transcript)
  expect(fetchMock).toHaveBeenCalledWith("/api/voice/stt", expect.objectContaining({
    headers: { Authorization: "Bearer test", Accept: "text/event-stream" },
  }))
})

it("treats EOF after heartbeats as an interrupted transcription", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue(streamResponse([new TextEncoder().encode(": heartbeat\n\n")]))

  await expect(transcribeTeachingAudio(audio)).rejects.toThrow("课堂音频转写连接中断，请重新上传。")
})

it("reports a malformed terminal frame as an interrupted transcription", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue(streamResponse([new TextEncoder().encode('data: {"broken":\n\n')]))

  await expect(transcribeTeachingAudio(audio)).rejects.toThrow("课堂音频转写连接中断，请重新上传。")
})

it("still reports HTTP JSON errors and accepts a legacy teaching JSON result", async () => {
  jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(Response.json({ error: "课堂音频不能超过 14 MB，请分段后上传。" }, { status: 413 }))
    .mockResolvedValueOnce(Response.json({ text: "我们来学习分数。" }))

  await expect(transcribeTeachingAudio(audio)).rejects.toThrow("课堂音频不能超过 14 MB，请分段后上传。")
  await expect(transcribeTeachingAudio(audio)).resolves.toBe("我们来学习分数。")
})
