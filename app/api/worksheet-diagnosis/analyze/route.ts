import { NextRequest, NextResponse } from "next/server"
import { requireUser } from "@/lib/auth/verified-user"
import { createRequestId } from "@/lib/ai-task-trace"
import { createBillingLog } from "@/lib/billing"
import { calculateWorksheetDiagnosisCredits } from "@/lib/billing-config"
import { addCredits, type BillingAuditMetadata } from "@/lib/credits"
import { getDifyCredentialForModel } from "@/lib/dify-credentials"
import { runDifyWorkflow } from "@/lib/dify-workflow-client"
import { sanitizePublicAiErrorCode } from "@/lib/chat-error-sanitizer"
import { getClientIP, checkIpRateLimit, createRateLimitResponse } from "@/lib/rate-limit"
import { spendRealCreditsDetailed } from "@/lib/real-credit-spending"
import { getUserEntitlementSummary } from "@/lib/user-entitlements"
import { signWorksheetPosterToken } from "@/lib/worksheet-poster-token"
import {
  WorksheetDiagnosisRequestSchema,
  buildWorksheetDiagnosisInputs,
  buildWorksheetReportRenderPrompt,
  parseWorksheetDiagnosis,
} from "@/lib/worksheet-diagnosis"

export const runtime = "nodejs"
export const maxDuration = 180
export const dynamic = "force-dynamic"

function mapAnalyzeError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (message === "DIFY_WORKFLOW_TIMEOUT") {
    return {
      status: 504,
      body: {
        error: "诊断等待超时，请先减少图片数量或压缩图片后重试。",
        code: sanitizePublicAiErrorCode("DIFY_WORKFLOW_TIMEOUT"),
      },
    }
  }

  if (message === "DIFY_WORKFLOW_API_KEY_MISSING") {
    return {
      status: 500,
      body: {
        error: "错题诊断服务暂未启用，请联系管理员处理。",
        code: sanitizePublicAiErrorCode("DIFY_WORKSHEET_DIAGNOSIS_KEY_MISSING"),
      },
    }
  }

  if (/workflow not published/i.test(message)) {
    return {
      status: 503,
      body: {
        error: "错题诊断服务还未启用，请稍后再试。",
        code: "WORKSHEET_DIAGNOSIS_NOT_READY",
      },
    }
  }

  return {
    status: 502,
    body: {
      error: "错题诊断服务暂时不可用，请稍后重试。",
      code: sanitizePublicAiErrorCode("DIFY_WORKFLOW_FAILED"),
    },
  }
}

function writeStreamEvent(
  controller: ReadableStreamDefaultController<Uint8Array>,
  event: Record<string, unknown>,
) {
  controller.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`))
}

async function refundWorksheetDiagnosisCredits(input: {
  userId: string
  requestId: string
  amount: number
  reason: string
  metadata?: BillingAuditMetadata
}) {
  try {
    const refunded = await addCredits(
      input.userId,
      input.amount,
      "refund",
      `错题诊断失败自动退回积分：${input.amount}`,
      `refund:${input.requestId}`,
      createBillingLog({
        ...input.metadata,
        actionType: "worksheet_diagnosis_refund",
        feature: "worksheet-diagnosis",
        usageSource: "fixed",
        estimated: true,
        chargedCredits: input.amount,
        requestId: input.requestId,
        rawProviderMetadata: {
          ...input.metadata?.rawProviderMetadata,
          refundReason: input.reason,
        },
      }),
    )
    if (refunded) return true
  } catch {
    // Keep the workflow error response available if the refund service throws.
  }
  console.error("[WorksheetDiagnosis] refund did not complete", { requestId: input.requestId })
  return false
}

export async function POST(request: NextRequest) {
  const requestId = request.headers.get("X-Request-Id") || createRequestId("worksheet")
  const startedAt = Date.now()

  const ip = getClientIP(request)
  const limitResult = checkIpRateLimit(ip, 20)
  if (!limitResult.allowed) return createRateLimitResponse(limitResult.retryAfter!)

  const auth = await requireUser(request)
  if (auth.response) return auth.response
  const user = auth.user!

  try {
    const json = await request.json()
    const parsed = WorksheetDiagnosisRequestSchema.safeParse(json)

    if (!parsed.success) {
      const imageIssue = parsed.error.issues.find((issue) => issue.path[0] === "images")
      const subjectIssue = parsed.error.issues.find((issue) => issue.path[0] === "subject")
      const error = imageIssue
        ? "请至少上传一张试卷图片。"
        : subjectIssue
          ? "学科名称过长，请控制在 40 个字以内。"
          : "请求参数不完整，请检查后重试。"

      return NextResponse.json(
        {
          error,
          code: "BAD_WORKSHEET_DIAGNOSIS_REQUEST",
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        { status: 400, headers: { "X-Request-Id": requestId } },
      )
    }

    const chargedCredits = calculateWorksheetDiagnosisCredits(parsed.data.images.length)
    const description = `错题诊断：${parsed.data.images.length} 张试卷图片`
    const billingMetadata = createBillingLog({
      userId: user.id,
      actionType: "worksheet_diagnosis",
      feature: "worksheet-diagnosis",
      modelId: "worksheet-diagnosis",
      usageSource: "fixed",
      estimated: true,
      chargedCredits,
      requestId,
      description,
      rawProviderMetadata: {
        imageCount: parsed.data.images.length,
        reportStyle: parsed.data.reportStyle,
        subject: parsed.data.subject,
        grade: parsed.data.grade || null,
      },
    })

    const charge = await (async () => {
      try {
        const entitlement = await getUserEntitlementSummary(user.id, user)
        return await spendRealCreditsDetailed(
          entitlement?.entitlementUserId || user.id,
          chargedCredits,
          "consume",
          description,
          requestId,
          billingMetadata,
        )
      } catch {
        console.error("[WorksheetDiagnosis] credit charge unavailable", { requestId })
        return { status: "unavailable" } as const
      }
    })()

    if (charge.status === "unavailable") {
      return NextResponse.json(
        { error: "积分扣费服务暂时不可用，请稍后重试。", code: "BILLING_UNAVAILABLE" },
        { status: 503, headers: { "X-Request-Id": requestId } },
      )
    }

    if (charge.status === "insufficient_credits") {
      return NextResponse.json(
        {
          error: `当前积分不足，本次诊断需要 ${chargedCredits} 积分。`,
          code: "INSUFFICIENT_CREDITS",
          requiredCredits: chargedCredits,
        },
        { status: 402, headers: { "X-Request-Id": requestId } },
      )
    }

    console.log("[WorksheetDiagnosis] analyze started", {
      requestId,
      userId: user.id,
      imageCount: parsed.data.images.length,
      chargedCredits,
    })

    let disconnected = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: Record<string, unknown>) => {
          if (!disconnected) writeStreamEvent(controller, event)
        }
        send({
          type: "progress",
          requestId,
          message: "已开始诊断，请稍候。",
          billing: {
            chargedCredits,
            refunded: false,
            imageCount: parsed.data.images.length,
          },
        })

        const heartbeat = setInterval(() => {
          send({
            type: "progress",
            requestId,
            elapsedMs: Date.now() - startedAt,
            message: "正在识别卷面并生成诊断。",
          })
        }, 10_000)

        ;(async () => {
          try {
            const credential = getDifyCredentialForModel("worksheet-diagnosis")
            const workflow = await runDifyWorkflow({
              apiKey: credential.credential,
              user: user.id,
              inputs: buildWorksheetDiagnosisInputs(parsed.data),
              responseMode: "blocking",
              timeoutMs: Number(process.env.DIFY_WORKSHEET_DIAGNOSIS_TIMEOUT_MS || 120_000),
            })

            if (workflow.status && workflow.status !== "succeeded") {
              const refunded = await refundWorksheetDiagnosisCredits({
                userId: charge.userId,
                requestId,
                amount: chargedCredits,
                reason: `workflow_status_${workflow.status}`,
                metadata: billingMetadata,
              })

              send({
                type: "error",
                requestId,
                error: "错题诊断服务暂时不可用，请稍后重试。",
                code: sanitizePublicAiErrorCode("DIFY_WORKFLOW_NOT_SUCCEEDED"),
                billing: {
                  chargedCredits,
                  refunded,
                },
              })
              return
            }

            const diagnosis = parseWorksheetDiagnosis(workflow.outputs)
            const renderPrompt = buildWorksheetReportRenderPrompt(diagnosis, parsed.data.reportStyle)
            const posterToken = signWorksheetPosterToken({
              userId: user.id,
              diagnosisRequestId: requestId,
              renderPrompt,
            })
            console.log("[WorksheetDiagnosis] analyze completed", {
              requestId,
              workflowRunId: workflow.workflowRunId,
              elapsedMs: Date.now() - startedAt,
            })

            send({
              type: "result",
              ok: true,
              requestId,
              diagnosis,
              renderPrompt,
              posterToken,
              billing: {
                chargedCredits,
                refunded: false,
                imageCount: parsed.data.images.length,
              },
            })
          } catch (error) {
            const refunded = await refundWorksheetDiagnosisCredits({
              userId: charge.userId,
              requestId,
              amount: chargedCredits,
              reason: error instanceof Error ? error.message : String(error),
              metadata: billingMetadata,
            })

            console.error("[WorksheetDiagnosis] analyze failed", {
              requestId,
              message: error instanceof Error ? error.message : String(error),
              elapsedMs: Date.now() - startedAt,
              refunded,
            })
            const mapped = mapAnalyzeError(error)
            send({
              type: "error",
              requestId,
              ...mapped.body,
              status: mapped.status,
              billing: {
                chargedCredits,
                refunded,
              },
            })
          } finally {
            clearInterval(heartbeat)
            if (!disconnected) controller.close()
          }
        })()
      },
      cancel() {
        disconnected = true
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        "X-Request-Id": requestId,
      },
    })
  } catch (error) {
    console.error("[WorksheetDiagnosis] analyze failed", {
      requestId,
      message: error instanceof Error ? error.message : String(error),
      elapsedMs: Date.now() - startedAt,
    })
    const mapped = mapAnalyzeError(error)
    return NextResponse.json(mapped.body, {
      status: mapped.status,
      headers: { "X-Request-Id": requestId },
    })
  }
}
