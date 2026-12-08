import { NextRequest } from "next/server"
import { addCredits } from "@/lib/credits"
import { runDifyWorkflow } from "@/lib/dify-workflow-client"
import { spendRealCreditsDetailed } from "@/lib/real-credit-spending"

jest.mock("@/lib/auth/verified-user", () => ({
  requireUser: jest.fn(async () => ({ user: { id: "phone-login-user" }, response: null })),
}))

jest.mock("@/lib/user-entitlements", () => ({
  getUserEntitlementSummary: jest.fn(async () => ({ entitlementUserId: "entitlement-wallet" })),
}))

jest.mock("@/lib/real-credit-spending", () => ({
  spendRealCreditsDetailed: jest.fn(),
}))

jest.mock("@/lib/credits", () => ({
  ...jest.requireActual("@/lib/credits"),
  addCredits: jest.fn(),
}))

jest.mock("@/lib/dify-credentials", () => ({
  getDifyCredentialForModel: jest.fn(() => ({ credential: "test-dify-key" })),
}))

jest.mock("@/lib/dify-workflow-client", () => ({
  runDifyWorkflow: jest.fn(),
}))

jest.mock("@/lib/rate-limit", () => ({
  getClientIP: jest.fn(() => "127.0.0.1"),
  checkIpRateLimit: jest.fn(() => ({ allowed: true })),
}))

jest.mock("@/lib/worksheet-poster-token", () => ({
  signWorksheetPosterToken: jest.fn(() => "test-poster-token"),
}))

const requestId = "worksheet_charge_test"
const mockSpend = jest.mocked(spendRealCreditsDetailed)
const mockAddCredits = jest.mocked(addCredits)
const mockRunWorkflow = jest.mocked(runDifyWorkflow)

function makeRequest() {
  return new NextRequest("https://www.shenxiang.school/api/worksheet-diagnosis/analyze", {
    method: "POST",
    headers: { "content-type": "application/json", "x-request-id": requestId },
    body: JSON.stringify({
      images: [{ type: "image", transfer_method: "local_file", upload_file_id: "worksheet-image" }],
    }),
  })
}

async function postDiagnosis() {
  const { POST } = await import("@/app/api/worksheet-diagnosis/analyze/route")
  return POST(makeRequest())
}

async function readEvents(response: Response) {
  return (await response.text()).trim().split("\n").map((line) => JSON.parse(line))
}

describe("worksheet diagnosis billing", () => {
  beforeEach(() => {
    mockSpend.mockReset()
    mockAddCredits.mockReset()
    mockRunWorkflow.mockReset()
  })

  it("writes the standard consume type and retains the worksheet billing feature", async () => {
    mockSpend.mockResolvedValue({ status: "spent", userId: "charged-wallet" })
    mockRunWorkflow.mockResolvedValue({
      workflowRunId: "test-workflow-run",
      status: "succeeded",
      outputs: { diagnosis_json: { subject: "数学", overall_summary: "诊断完成" } },
      raw: {},
    })

    const response = await postDiagnosis()
    const events = await readEvents(response)

    expect(response.status).toBe(200)
    expect(mockSpend).toHaveBeenCalledWith(
      "entitlement-wallet",
      80,
      "consume",
      expect.any(String),
      requestId,
      expect.objectContaining({ actionType: "worksheet_diagnosis", feature: "worksheet-diagnosis" }),
    )
    expect(events.at(-1)).toMatchObject({
      type: "result",
      posterToken: "test-poster-token",
      billing: { chargedCredits: 80, refunded: false },
    })
    expect(mockAddCredits).not.toHaveBeenCalled()
  })

  it("returns insufficient credits only for a confirmed low balance", async () => {
    mockSpend.mockResolvedValue({ status: "insufficient_credits" })

    const response = await postDiagnosis()

    expect(response.status).toBe(402)
    expect(await response.json()).toMatchObject({
      code: "INSUFFICIENT_CREDITS",
      requiredCredits: 80,
    })
    expect(mockRunWorkflow).not.toHaveBeenCalled()
    expect(mockAddCredits).not.toHaveBeenCalled()
  })

  it("reports a charge failure as a service error without running or refunding the diagnosis", async () => {
    mockSpend.mockResolvedValue({ status: "unavailable" })

    const response = await postDiagnosis()

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      code: "BILLING_UNAVAILABLE",
      error: expect.stringContaining("积分扣费服务暂时不可用"),
    })
    expect(mockRunWorkflow).not.toHaveBeenCalled()
    expect(mockAddCredits).not.toHaveBeenCalled()
  })

  it("refunds the charged wallet once when the workflow fails", async () => {
    mockSpend.mockResolvedValue({ status: "spent", userId: "charged-wallet" })
    mockRunWorkflow.mockRejectedValue(new Error("DIFY_WORKFLOW_TIMEOUT"))
    mockAddCredits.mockResolvedValue(true)

    const response = await postDiagnosis()
    const events = await readEvents(response)

    expect(response.status).toBe(200)
    expect(mockAddCredits).toHaveBeenCalledTimes(1)
    expect(mockAddCredits).toHaveBeenCalledWith(
      "charged-wallet",
      80,
      "refund",
      expect.any(String),
      `refund:${requestId}`,
      expect.objectContaining({ feature: "worksheet-diagnosis" }),
    )
    expect(events.at(-1)).toMatchObject({
      type: "error",
      status: 504,
      billing: { chargedCredits: 80, refunded: true },
    })
  })

  it("reports the workflow failure even when refunding throws", async () => {
    mockSpend.mockResolvedValue({ status: "spent", userId: "charged-wallet" })
    mockRunWorkflow.mockResolvedValue({ status: "failed", outputs: {}, raw: {} })
    mockAddCredits.mockRejectedValue(new Error("refund unavailable"))

    const response = await postDiagnosis()
    const events = await readEvents(response)

    expect(response.status).toBe(200)
    expect(mockAddCredits).toHaveBeenCalledTimes(1)
    expect(events.at(-1)).toMatchObject({
      type: "error",
      billing: { chargedCredits: 80, refunded: false },
    })
  })
})
