# 媒体工坊 Nano Banana 3

媒体工坊复用 Google 生图的异步任务、参考图上传和下载。模型选择以账号获得的模型列表为准。模型广场和媒体工坊共用前端人民币报价，发布测试校验 Go 结算和 Python 渠道配置使用相同报价。

| 档位 | 供应商默认组 | New API（每张） |
| --- | ---: | ---: |
| 1K | ¥0.12 | ¥0.132 |
| 2K | ¥0.16 | ¥0.176 |
| 4K | ¥0.21 | ¥0.231 |
| 8K | 未定价 | 暂未开放 |

校验一张可交付图片后按预扣金额结算，自定义尺寸先支持 262144 至 1048576 像素的 1K 档。透明输出采用 PNG。参考图上限 14 张、14 MiB 合计，包含在平台上传保护范围内。不自动重发可能已被上游受理的生成请求。

## 验收记录

2026-12-09 直接向供应商发起最小请求。图片生成、图片编辑、Gemini GenerateContent 和 Chat Completions 均返回图片。原生接口返回 2048×2048、4096×4096 和自定义 768×512。透明 PNG 确认有 0–255 的 Alpha 通道。用量日志命中相应的 1K、2K、4K 图片档。

同一渠道的 SVG 请求返回不支持。精确遮罩没有保留 512×512 源图尺寸。原生放大失败。搜索样本没有返回 grounding metadata。该渠道的官方接入说明未开放 Interactions。视频、PDF、精确多轮、透明拆层和组合条件仍需验收。8K 需要正式报价、真实像素验证和大文件交付验证。

- [Google 模型规格](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3)
- [Google 集成开发指南](https://docs.cloud.google.com/gemini/platform/models/guides/gemini-nano-banana-3)

## 发布边界

按 RELEASE-GOVERNANCE 发布。用户已授权按已验证的 GenerateContent 兼容范围上架。渠道先隔离暂存，正式公开前需校验四个接口和三个已定价档位的六条独立管理员结算流水。通过后同步托管图像令牌并复核普通用户从选择模型到下载和消费记录的完整流程。8K 保留在分辨率菜单中，灰显禁用。
