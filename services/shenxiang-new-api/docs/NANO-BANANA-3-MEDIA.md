# 媒体工坊 Nano Banana 3

媒体工坊复用 Google 生图的异步任务、参考图上传和下载。模型选择以账号获得的模型列表为准。模型广场和媒体工坊共用前端人民币报价，发布测试校验 Go 结算和 Python 渠道配置使用相同报价。

| 档位 | 供应商默认组 | New API（每张） |
| --- | ---: | ---: |
| 1K | ¥0.12 | ¥0.132 |
| 2K | ¥0.16 | ¥0.176 |
| 4K | ¥0.21 | ¥0.231 |
| 8K | ¥0.23 | ¥0.253 |

校验一张可交付图片后按预扣金额结算，自定义尺寸先支持 262144 至 1048576 像素的 1K 档。透明输出采用 PNG。参考图上限 14 张、14 MiB 合计，包含在平台上传保护范围内。不自动重发可能已被上游受理的生成请求。

## 验收记录

2026-12-09 直接向供应商发起最小请求。图片生成、图片编辑、Gemini GenerateContent 和 Chat Completions 均返回图片。原生接口返回 2048×2048、4096×4096 和自定义 768×512。透明 PNG 确认有 0–255 的 Alpha 通道。用量日志命中相应的 1K、2K、4K 图片档。

2026-12-10 上游 8K 实测返回一张 8192×8192 JPEG，完整解码通过。首发开放 1:1 非透明 JPEG 文生图。New API 在结算前验证精确尺寸并完整解码，文件按实际 JPEG 格式缓存和下载。

同一渠道的 SVG 请求返回不支持。精确遮罩没有保留 512×512 源图尺寸。原生放大失败。搜索样本没有返回 grounding metadata。该渠道的官方接入说明未开放 Interactions。视频、PDF、精确多轮、透明拆层和组合条件仍需验收。

- [Google 模型规格](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3)
- [Google 集成开发指南](https://docs.cloud.google.com/gemini/platform/models/guides/gemini-nano-banana-3)

## 发布边界

已通过 RELEASE-GOVERNANCE 发布。原有接口通过六条独立的管理员结算流水上架并同步托管图像令牌。8K 通过独立的管理员托管图像令牌在 `/v1/images/generations` 完成生产实测后公开。现行线上选项 `NanoBanana3Public8K` 为 `true`。

```bash
python3 scripts/configure_banana3_channel.py --publish-8k --receipt generate-8k=日志ID
```

公开前普通用户的菜单显示灰显的 8K。生产验收返回一张完整解码的 8192×8192 JPEG，钱包扣费 17329 quota，按生产换算反算 ¥0.2530034。生产模型广场标价 ¥0.253/张。已核实 123 枚启用的托管图像令牌全部取得该模型权限。
