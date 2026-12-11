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

2026-12-11 从兔子官方 `generateContent` 接口补测 8K，三种组合都返回一张可完整解码的图片。

| 请求 | 实际产物 | 核验 |
| --- | --- | --- |
| 16:9 参考图编辑，蓝圆改红 | 10880×6120 JPEG | 圆心处采样为 RGB (254, 1, 0)，左侧仍是米色背景 |
| 3:2 文生图，透明背景 | 9984×6656 PNG | RGBA，Alpha 范围 0–255，图片 81,981,547 字节 |
| 8:1 文生图，JPEG 压缩质量 78 | 22528×2816 JPEG | 比例为 8:1，图片 25,879,299 字节 |

兔子的通用 Gemini 接口列出内联参考图、`aspectRatio` 和 `imageSize`。已测的 8K 方图、横幅和超宽幅均约 6300 万至 6700 万像素，长边随画幅变化。工坊提交保留模型的 14 档画幅、参考图、透明背景和 PNG/JPEG 选择。JPEG 可设置压缩质量。尚未逐一测试所有画幅和参数组合。结算先核验 8K 像素档、指定画幅、完整图片数据和透明需求，账单记录实际宽高和交付格式。透明样本的上游 JSON 为 125,250,416 字节，8K 专用响应上限调整为 160 MiB。

同一渠道的 SVG 请求返回不支持。精确遮罩没有保留 512×512 源图尺寸。原生放大失败。搜索样本没有返回 grounding metadata。该渠道的官方接入说明未开放 Interactions。视频、PDF、精确多轮、透明拆层和组合条件仍需验收。

- [兔子 Gemini 图像生成接口](https://wiki.tu-zi.com/s/8c61a536-7a59-4410-a5e2-8dab3d041958/zh-cn/api-reference/tuziapi/model/images/nanobanana/gemini-compatible/sheng-cheng-nei-rong--op_cf4e6b20c8.md)
- [Google 模型规格](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3)
- [Google 集成开发指南](https://docs.cloud.google.com/gemini/platform/models/guides/gemini-nano-banana-3)

## 发布边界

已通过 RELEASE-GOVERNANCE 发布。原有接口通过六条独立的管理员结算流水上架并同步托管图像令牌。8K 通过独立的管理员托管图像令牌在 `/v1/images/generations` 完成生产实测后公开。现行线上选项 `NanoBanana3Public8K` 为 `true`。

```bash
python3 scripts/configure_banana3_channel.py --publish-8k --receipt generate-8k=日志ID
```

公开前普通用户的菜单显示灰显的 8K。生产验收返回一张完整解码的 8192×8192 JPEG，钱包扣费 17329 quota，按生产换算反算 ¥0.2530034。生产模型广场标价 ¥0.253/张。已核实 123 枚启用的托管图像令牌全部取得该模型权限。

2026-12-11，生产版本 `f7183956` 使用管理员托管图像令牌在专用渠道完成两笔扩展验收。流水 `440761` 交付 10880×6120 JPEG，图中右侧蓝圆改为红色，左侧米色背景保留。流水 `440779` 交付 9984×6656 PNG，Alpha 最小值 0、最大值 255。两笔各扣 17329 quota，钱包变动折合每张 ¥0.2530034。
