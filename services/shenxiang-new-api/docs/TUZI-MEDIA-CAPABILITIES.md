# 兔子媒体模型与经典主题媒体工坊逐项对照

2026-12-12 核对兔子公开模型广场的 `/api/pricing` 快照，逐项比对精确模型 ID、声明端点与工坊入口。图像理解模型不计作生图，异步图片任务即使使用 `/v1/videos` 也归图像。Midjourney 的快慢档、变体、放大、平移和视频按钮均保留供应商 ID，一个动作不等同一个独立基础模型。[兔子实时模型广场](https://api.tu-zi.com/api/pricing)

此快照共 516 项。其中图像 138 项、视频 44 项，含 80 个 MJ 动作 ID。182 个图像和视频 ID 中，6 个有工坊专用兔子渠道，5 个在工坊有其他同名配置，171 个仅在供应商目录中找到。其余 334 项在文末单列。快照标识 `sha256:ac19b982c645418ce5d00d8336c161345e4cf57e5184f5dfc013c716e9f8d997`。

相较 2026-12-11 的 513 项快照 `sha256:d49c0614e06e1c4dfa427099697a3d9061214079d92655f13c01711ee6eaf7bf`，新增 `claude-sonnet-4-5`、`gpt-5.6` 和 `gpt-6.3-astra` 三项文本模型。原有 513 项的 ID、标签和声明端点逐项一致。本次复核使用公开目录和已有账单，未发起新的生成请求。

## 当前专用渠道的功能差异

| 模型 | 供应商与实测 | 工坊与计价 |
|---|---|---|
| Nano Banana 3 | 8K 广幅参考图、真透明 PNG、超宽 JPEG 已出图，供应商 SVG 不支持 | 文生图、参考图、透明背景、14 种画幅与自定义尺寸；1K / 2K / 4K / 8K 每张 ¥0.132 / ¥0.176 / ¥0.231 / ¥0.253。按实际交付核验。[验收记录](NANO-BANANA-3-MEDIA.md) |
| 豆包 5.5 | 显式关闭可见水印，验证 3840×2160 PNG；开启水印的 WebP + GIF 双参考图已出图 | 文生、参考、拆图可选水印；输入每张 ¥0.0385，低 / 高档成功输出 ¥0.1001 / ¥0.1771。[参数和计价](SEEDREAM-55-MEDIA.md) |
| FLUX 3.1 | 供应商列出生成、编辑、聊天、原生、异步五种形式。3.1 原生入口返回 HTTP 400，报错指定 flux-3-image。横向、竖向生成及方形单图编辑均交付 JPEG。聊天端点返回 404。异步端点另交付 1024×1024 JPEG | 工坊异步任务调用上游同步图片生成或编辑。横图生成和方图编辑各有一笔 ¥0.15 上游账单，用户每张 ¥0.165。[图像记录](TUZI-MEDIA-MODELS.md) |
| MAGI-2 | 目录宣称 1080P、4–30 秒。实测纯文本被拒。单参考图的 4 秒横屏、6 秒竖屏均返回 1080P H.264 MP4，对应供应商账单 ¥2.24、¥3.36 | 4 秒 ¥2.464、6 秒 ¥3.696，可选 16:9 或 9:16。扩展发布依据为 6 秒竖屏生产流水 `441157`，其他时长待核验。[验收记录](MAGI-2-MEDIA.md) |
| HappyWan / Prime | 三档分辨率，支持图像参考。标准版单首帧、Prime 单尾帧和首尾双帧均已有供应商成片。另有自动时长、参考音视频、编辑和延长 | 工坊支持文生视频、参考图、单帧及双帧引导，六种画幅、2–45 秒，可开关音频和水印。480P 生产流水 `440794` 验证标准版纯文本，`443120` 验证标准版单首帧，`443121` 验证 Prime 单尾帧。智能时长与参考音视频仍待结算及退款验证，Prime 输入视频和输出视频的秒价不同。[视频记录](TUZI-MEDIA-MODELS.md) |

### 2026-12-12 分组报价复核

六款模型的已验收组合按对应线路的人民币成本加价 10%。核价时需读取 `group_model_pricing.default` 的分组覆盖和实际生效分组，并与[既有账单和生产验收范围](TUZI-MEDIA-MODELS.md)对照。

- Nano Banana 3 默认分组按 1K、2K、4K、8K 四档计费。FLUX 3.1 的模型顶层标记 `pricing_unavailable`，默认分组另有按张覆盖价，与已有每张 ¥0.15 的上游账单相符。豆包 5.5 默认路由使用官方优惠分组，输入、低档输出、高档输出成本分别为每张 ¥0.035、¥0.091、¥0.161。
- MAGI-2 目录简介写有“暂不可用”和每次 ¥4，分档表达式按秒区分有无参考视频。本站单参考图的两次成片账单均为每秒 ¥0.56。参考视频、其他时长与当前服务可用性仍需实测。
- HappyWan 智能时长按 45 秒预扣，参考视频输入另按最多 45 秒预扣。标准版的输入与输出同价。Prime 在 480P / 720P / 1080P 的输入成本依次为每秒 ¥0.27 / ¥0.54 / ¥1.08，输出成本为每秒 ¥0.45 / ¥0.90 / ¥1.80。编辑要求自适应画幅与智能时长，延长仅接收视频参考。上线这些组合前须核对实际输入和输出秒数、成功补退差额与失败退款。[供应商参数与计费说明](https://api.tu-zi.com/docs/api/video-happywan)

### 其余工坊同名的五项

| 模型 | 供应商目录 | 本站工坊配置 |
|---|---|---|
| Gemini 3 Pro Image、Gemini 3.1 Flash Image | Gemini 原生、图像生成、聊天 | 生成和参考图编辑，1K / 2K / 4K，对应画幅随模型切换 |
| Gemini 3 Pro Image Preview | 另外声明独立图像编辑端点 | 生成和参考图编辑，1K / 2K / 4K |
| GPT Image 2.5 Flare、Sunburst | 绘画分组列有质量、背景、格式、压缩等选项，另列异步任务端点 | 生成、编辑、多档质量、透明背景、PNG / JPEG / WebP 和压缩 |

这五项须按每次请求实际命中的渠道核账。未找到精确同名工坊入口的 171 项中，80 项标为“MJ 操作，目录”，91 项标为“目录”。前者包含需要原始任务和动作参数的变体、放大、平移等操作。后者包括独立生成端点、聊天兼容端点和异步任务，表中保留各自声明。“按次基值”取自目录字段 `model_price`，分组和币种换算后才可与实际人民币账单核对。

## 图像目录

| 供应商 ID | 供应商标签 | 声明端点 | 工坊状态 | 公开标价信息 |
|---|---|---|---|---|
| `chatgpt-image-latest` | 生图 | /v1/chat/completions | 目录 | 分组定价，需核账 |
| `dall-e-3` | 生图 | /v1/images/generations、/v1/chat/completions、/v1/videos | 目录 | 分组定价，需核账 |
| `doubao-seedream-4-0-250828` | 生图,图片编辑 | /v1/chat/completions、/v1/images/edits、/v1/images/generations | 目录 | 分档表达式 |
| `doubao-seedream-4-5-251128` | 生图 | /v1/images/edits、/v1/images/generations | 目录 | 分档表达式 |
| `doubao-seedream-5-0-260128` | 生图 | /v1/chat/completions、/v1/images/edits、/v1/images/generations | 目录 | 分档表达式 |
| `doubao-seedream-5-0-flash-260915` | 生图,图像编辑,多参考图,图层拆分,透明背景 | /api/v3/images/generations、/v1/chat/completions | 目录 | 分档表达式 |
| `doubao-seedream-5-0-lite-260128` | 生图,图片编辑 | /v1/images/generations | 目录 | 分档表达式 |
| `doubao-seedream-5-0-pro-260628` | 生图 | /v1/images/generations | 目录 | 分档表达式 |
| `doubao-seedream-5-5-261028` | 生图,图像编辑,多参考图,透明背景,图层拆分,OCR | /v1/images/generations、/api/v3/images/generations | 专用兔子渠道 | 分档表达式 |
| `flux-3-image` | 生图,图片编辑 | /v1/chat/completions、/v1/images/edits、/v1/images/generations、/flux/v1/{model_name}、/v1/videos | 目录 | 分档表达式 |
| `flux-3.1-image` | 生图 | /v1/chat/completions、/v1/images/edits、/v1/images/generations、/flux/v1/{model_name}、/v1/videos | 专用兔子渠道 | 默认分组每张 ¥0.15 |
| `gemini-2.5-flash-image` | 生图 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 目录 | 分组定价，需核账 |
| `gemini-2.5-flash-image-vip` | 生图 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 目录 | 按次基值 0.1028（目录单位） |
| `gemini-3-pro-image` | 多模态,推理,文件,131.1K | /v1beta/models/{model}:generateContent、/v1/images/generations、/v1/chat/completions | 工坊同名 | 分组定价，需核账 |
| `gemini-3-pro-image-preview` | 生图,图片编辑 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 工坊同名 | 分组定价，需核账 |
| `gemini-3-pro-image-preview-2k` | 生图,图片编辑 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 目录 | 按次基值 0.457142857143（目录单位） |
| `gemini-3-pro-image-preview-2k-vip` | 生图 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 目录 | 按次基值 1.86（目录单位） |
| `gemini-3-pro-image-preview-4k` | 生图,图片编辑 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 目录 | 按次基值 0.5（目录单位） |
| `gemini-3-pro-image-preview-4k-vip` | 生图 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 目录 | 按次基值 2.5（目录单位） |
| `gemini-3-pro-image-preview-vip` | 生图 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 目录 | 按次基值 1.142（目录单位） |
| `gemini-3.1-flash-image` | 生图 | /v1beta/models/{model}:generateContent、/v1/images/generations、/v1/chat/completions | 工坊同名 | 分组定价，需核账 |
| `gemini-3.1-flash-image-preview` | 生图,图片编辑,高性价比 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 分组定价，需核账 |
| `gemini-3.1-flash-image-preview-2k` | 生图 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 目录 | 按次基值 0.125714285714（目录单位） |
| `gemini-3.1-flash-image-preview-4k` | 生图 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations | 目录 | 按次基值 0.141428571429（目录单位） |
| `gemini-3.1-flash-lite-image` | 生图 | /v1beta/models/{model}:generateContent、/v1/images/generations、/v1/chat/completions | 目录 | 分组定价，需核账 |
| `gemini-nano-banana-2.1` | 生图,图片编辑,低延迟,文字渲染,多模态 | /v1/chat/completions、/v1/images/edits、/v1beta/models/{model}:generateContent、/v1/images/generations | 目录 | 分组定价，需核账 |
| `gemini-nano-banana-3` | 图片生成,图片编辑,多轮编辑,高分辨率,多模态 | /v1/chat/completions、/v1/images/edits、/v1beta/models/{model}:generateContent、/v1/images/generations | 专用兔子渠道 | 默认分组 1K / 2K / 4K / 8K 每张 ¥0.12 / ¥0.16 / ¥0.21 / ¥0.23 |
| `gpt-4o-image` | 生图 | /v1/chat/completions、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 按次基值 0.04（目录单位） |
| `gpt-4o-image-vip` | 生图 | /v1/chat/completions、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 按次基值 0.1（目录单位） |
| `gpt-image-1` | 生图 | /v1/chat/completions、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 分组定价，需核账 |
| `gpt-image-1-mini` | 多模态,文件 | /v1/images/generations、/v1/chat/completions、/v1/videos | 目录 | 分组定价，需核账 |
| `gpt-image-1.5` | 生图,图片编辑 | /v1/chat/completions、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 分组定价，需核账 |
| `gpt-image-2` | 生图,图片编辑 | /v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 分组定价，需核账 |
| `gpt-image-2-1k` | 生图,图片编辑 | /v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 目录缺价 |
| `gpt-image-2-vip` | 生图 | /v1/images/generations、/v1/chat/completions、/v1/videos | 目录 | 分组定价，需核账 |
| `gpt-image-2.5` | 生图 | /v1/images/generations、/v1/chat/completions、/v1/videos | 目录 | 目录缺价 |
| `gpt-image-2.5-1k` | 生图,图片编辑 | /v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 按次基值 0.028571428571（目录单位） |
| `gpt-image-2.5-flare` | 生图 | /v1/images/generations、/v1/chat/completions、/v1/videos | 工坊同名 | 分组定价，需核账 |
| `gpt-image-2.5-sunburst` | 生图 | /v1/images/generations、/v1/chat/completions、/v1/videos | 工坊同名 | 分组定价，需核账 |
| `gpt-image-2.5-vip` | 生图,图片编辑 | /v1/images/generations、/v1/chat/completions、/v1/videos | 目录 | 目录缺价 |
| `gpt-image-2.6` | 生图,图像编辑,git,svg | /v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 目录缺价 |
| `gpt-image-2.6-1k` | 生图,图片编辑 | /v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 按次基值 0.028571428571（目录单位） |
| `gpt-image-2.6-flare` | 生图,图片编辑 | /v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 分组定价，需核账 |
| `gpt-image-2.6-sunburst` | 生图,图片编辑 | /v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 分组定价，需核账 |
| `mj_fast_background_eraser` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.216（目录单位） |
| `mj_fast_blend` | 生图 | /fast/mj/submit/blend | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_custom_zoom` | 生图 | /fast/mj/submit/action | MJ 操作，目录 | 按次基值 0.216（目录单位） |
| `mj_fast_describe` | 生图 | /fast/mj/submit/describe | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_fast_edits` | 生图 | /fast/mj/submit/edits | MJ 操作，目录 | 按次基值 0.216（目录单位） |
| `mj_fast_high_variation` | 生图 | /fast/mj/submit/action | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_imagine` | 生图 | /fast/mj/submit/imagine | MJ 操作，目录 | 按次基值 0.5（目录单位） |
| `mj_fast_inpaint` | 生图 | /fast/mj/submit/action | MJ 操作，目录 | 按次基值 0.217（目录单位） |
| `mj_fast_low_variation` | 生图 | /fast/mj/submit/action | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_modal` | 生图 | /fast/mj/submit/modal | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_pan` | 生图 | /fast/mj/submit/action | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_pic_reader` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.22（目录单位） |
| `mj_fast_prompt_analyzer` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.216（目录单位） |
| `mj_fast_prompt_analyzer_extended` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.216（目录单位） |
| `mj_fast_reroll` | 生图 | /fast/mj/submit/change | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_shorten` | 生图 | /fast/mj/submit/shorten | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_upload` | 生图 | /fast/mj/submit/upload-discord-images | MJ 操作，目录 | 按次基值 0.015（目录单位） |
| `mj_fast_upscale` | 生图 | /fast/mj/submit/change | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_fast_upscale_2x` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.217（目录单位） |
| `mj_fast_upscale_4x` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.217（目录单位） |
| `mj_fast_upscale_creative` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_upscale_subtle` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_variation` | 生图 | /fast/mj/submit/change | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_fast_zoom` | 生图 | /fast/mj/submit/action | MJ 操作，目录 | 按次基值 0.215（目录单位） |
| `mj_high_variation` | 生图 | /mj/submit/action | MJ 操作，目录 | 按次基值 0.428571428571（目录单位） |
| `mj_imagine` | 生图,艺术创作 | /mj/submit/imagine | MJ 操作，目录 | 按次基值 0.5（目录单位） |
| `mj_pan` | 生图 | /mj/submit/action | MJ 操作，目录 | 按次基值 0.5（目录单位） |
| `mj_relax_background_eraser` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_blend` | 生图 | /relax/mj/submit/blend | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_custom_zoom` | 生图 | /relax/mj/submit/action | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_describe` | 生图 | /relax/mj/submit/describe | MJ 操作，目录 | 按次基值 0.06（目录单位） |
| `mj_relax_edits` | 生图 | /relax/mj/submit/edits | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_high_variation` | 生图 | /relax/mj/submit/action | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_imagine` | 生图 | /relax/mj/submit/imagine | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_inpaint` | 生图 | /relax/mj/submit/action | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_low_variation` | 生图 | /relax/mj/submit/action | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_modal` | 生图 | /relax/mj/submit/modal | MJ 操作，目录 | 按次基值 0.12（目录单位） |
| `mj_relax_pan` | 生图 | /relax/mj/submit/action | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_pic_reader` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_prompt_analyzer` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.073（目录单位） |
| `mj_relax_prompt_analyzer_extended` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_reroll` | 生图 | /relax/mj/submit/change | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_shorten` | 生图 | /relax/mj/submit/shorten | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_upload` | 生图 | /relax/mj/submit/upload-discord-images | MJ 操作，目录 | 按次基值 0.015（目录单位） |
| `mj_relax_upscale` | 生图 | /relax/mj/submit/change | MJ 操作，目录 | 按次基值 0.029（目录单位） |
| `mj_relax_upscale_2x` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_upscale_4x` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_upscale_creative` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_upscale_subtle` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_variation` | 生图 | /relax/mj/submit/change | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_relax_zoom` | 生图 | /relax/mj/submit/action | MJ 操作，目录 | 按次基值 0.072（目录单位） |
| `mj_turbo_background_eraser` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.44（目录单位） |
| `mj_turbo_blend` | 生图 | /turbo/mj/submit/blend | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_custom_zoom` | 生图 | /turbo/mj/submit/action | MJ 操作，目录 | 按次基值 0.44（目录单位） |
| `mj_turbo_describe` | 生图 | /turbo/mj/submit/describe | MJ 操作，目录 | 按次基值 0.086（目录单位） |
| `mj_turbo_edits` | 生图 | /turbo/mj/submit/edits | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_high_variation` | 生图 | /turbo/mj/submit/action | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_imagine` | 生图 | /turbo/mj/submit/imagine | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_inpaint` | 生图 | /turbo/mj/submit/action | MJ 操作，目录 | 按次基值 0.44（目录单位） |
| `mj_turbo_low_variation` | 生图 | /turbo/mj/submit/action | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_modal` | 生图 | /turbo/mj/submit/modal | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_pan` | 生图 | /turbo/mj/submit/action | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_pic_reader` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.44（目录单位） |
| `mj_turbo_prompt_analyzer` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.44（目录单位） |
| `mj_turbo_prompt_analyzer_extended` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.44（目录单位） |
| `mj_turbo_reroll` | 生图 | /turbo/mj/submit/change | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_shorten` | 生图 | /turbo/mj/submit/shorten | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_upload` | 生图 | /turbo/mj/submit/upload-discord-images | MJ 操作，目录 | 按次基值 0.015（目录单位） |
| `mj_turbo_upscale` | 生图 | /turbo/mj/submit/change | MJ 操作，目录 | 按次基值 0.086（目录单位） |
| `mj_turbo_upscale_2x` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.44（目录单位） |
| `mj_turbo_upscale_4x` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.44（目录单位） |
| `mj_turbo_upscale_creative` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_upscale_subtle` | 生图 | 未列 | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_variation` | 生图 | /turbo/mj/submit/change | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_turbo_zoom` | 生图 | /turbo/mj/submit/action | MJ 操作，目录 | 按次基值 0.43（目录单位） |
| `mj_upscale` | 生图,图片放大 | /mj/submit/change | MJ 操作，目录 | 按次基值 0.1（目录单位） |
| `mj_variation` | 生图 | /mj/submit/change | MJ 操作，目录 | 按次基值 0.5（目录单位） |
| `nano-banana` | 生图 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 按次基值 0.1028（目录单位） |
| `nano-banana-2` | 生图,图片编辑 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 分组定价，需核账 |
| `nano-banana-2-2k` | 生图,图片编辑 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 按次基值 0.125714285714（目录单位） |
| `nano-banana-2-4k` | 生图,图片编辑 | /v1/chat/completions、/v1beta/models/{model}:generateContent、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 按次基值 0.141428571429（目录单位） |
| `nano-banana-hd` | 生图 | /v1/images/generations、/v1/chat/completions、/v1/videos | 目录 | 按次基值 0.2（目录单位） |
| `nano-banana-pro` | 生图 | /v1beta/models/{model}:generateContent、/v1/images/generations、/v1/chat/completions | 目录 | 按次基值 0.428（目录单位） |
| `nano-banana-pro-2k` | 生图 | /v1beta/models/{model}:generateContent、/v1/images/generations、/v1/chat/completions | 目录 | 按次基值 0.457142857143（目录单位） |
| `nano-banana-pro-2k-vip` | 生图 | /v1beta/models/{model}:generateContent、/v1/images/generations、/v1/chat/completions | 目录 | 按次基值 1.86（目录单位） |
| `nano-banana-pro-4k` | 生图 | /v1beta/models/{model}:generateContent、/v1/images/generations、/v1/chat/completions | 目录 | 按次基值 0.5（目录单位） |
| `nano-banana-pro-4k-vip` | 生图 | /v1beta/models/{model}:generateContent、/v1/images/generations、/v1/chat/completions | 目录 | 按次基值 2.5（目录单位） |
| `nano-banana-pro-vip` | 生图 | /v1beta/models/{model}:generateContent、/v1/images/generations、/v1/chat/completions | 目录 | 按次基值 1.142（目录单位） |
| `nano-banana-vip` | 生图 | /v1/images/generations、/v1/chat/completions、/v1/videos | 目录 | 按次基值 0.1028（目录单位） |
| `qwen-image-3.0` | 生图,图片编辑 | /v1/chat/completions、/v1/images/edits、/v1/images/generations | 目录 | 分档表达式 |
| `qwen-image-3.0-pro` | 生图,图片编辑 | /v1/chat/completions、/v1/images/edits、/v1/images/generations | 目录 | 分档表达式 |
| `seedream-5.0` | 生图 | /v1/chat/completions、/v1/images/edits、/v1/images/generations、/v1/videos | 目录 | 按次基值 0.1（目录单位） |
| `wan2.7-image` | 图像生成,文生图,图像编辑,多图参考,组图生成 | /v1/images/generations | 目录 | 分档表达式 |
| `wan2.7-image-pro` | 图像生成,文生图,图像编辑,多图参考,组图生成 | /v1/images/generations | 目录 | 分档表达式 |

## 视频目录

| 供应商 ID | 供应商标签 | 声明端点 | 工坊状态 | 公开标价信息 |
|---|---|---|---|---|
| `MiniMax-H3` | 视频,图生视频,文生视频 | /v1/videos | 目录 | 分档表达式 |
| `MiniMax-H3-Context-IR` | 视频 | /v2/h3_context_ir | 目录 | 分档表达式 |
| `MiniMax-H3-Regeneration` | 视频 | /v2/video_regeneration | 目录 | 分档表达式 |
| `doubao-seedance-2-0-260128` | 视频 | /v1/videos | 目录 | 分档表达式 |
| `doubao-seedance-2-0-fast-260128` | 视频 | /v1/videos | 目录 | 分档表达式 |
| `doubao-seedance-2-0-mini-260615` | 视频 | /v1/videos | 目录 | 分档表达式 |
| `doubao-seedance-2-5-260628` | 多模态,视频,音频 | /v1/videos | 目录 | 分档表达式 |
| `happyhorse-1.0-i2v` | 视频 | /v1/videos | 目录 | 按次基值 0.9（目录单位） |
| `happyhorse-1.0-r2v` | 视频 | /v1/videos | 目录 | 按次基值 0.9（目录单位） |
| `happyhorse-1.0-t2v` | 视频 | /v1/videos | 目录 | 按次基值 0.9（目录单位） |
| `happyhorse-1.0-video-edit` | 视频 | /v1/videos | 目录 | 按次基值 0.65（目录单位） |
| `happyhorse-1.1-i2v` | 视频生成,图生视频,首帧驱动 | /v1/videos | 目录 | 分档表达式 |
| `happyhorse-1.1-r2v` | 视频生成,参考图生视频,多图参考,角色一致性 | /v1/videos | 目录 | 分档表达式 |
| `happyhorse-1.1-t2v` | 视频生成,文生视频,镜头控制 | /v1/videos | 目录 | 分档表达式 |
| `happywan` | 视频生成,文生视频,图生视频,全能参考,视频延长 | /v1/videos | 专用兔子渠道 | 分档表达式 |
| `happywan-prime` | 视频生成,文生视频,图生视频,全能参考,视频延长 | /v1/videos | 专用兔子渠道 | 分档表达式 |
| `kling-4.0` | 视频生成,文生视频,图生视频,多模态参考 | /v1/videos | 目录 | 分档表达式 |
| `magi-2` | 视频生成,文生视频 | /v1/videos | 专用兔子渠道 | 分档表达式 |
| `mj_fast_video` | 视频 | /fast/mj/submit/video | MJ 操作，目录 | 按次基值 1.74（目录单位） |
| `mj_relax_video` | 视频 | /relax/mj/submit/video | MJ 操作，目录 | 按次基值 1.74（目录单位） |
| `mj_turbo_video` | 视频 | /turbo/mj/submit/video | MJ 操作，目录 | 按次基值 3.47（目录单位） |
| `omni-flash` | 视频 | /v1/videos | 目录 | 按次基值 2（目录单位） |
| `sora-2` | 视频 | /v1/chat/completions、/v1/videos、https://asyncdata.net/tran/https://api.tu-zi.com | 目录 | 按次基值 0.1（目录单位） |
| `sora-2-pro` | 视频 | /v1/chat/completions、/v1/videos、https://asyncdata.net/tran/https://api.tu-zi.com | 目录 | 按次基值 4（目录单位） |
| `veo2` | 视频 | /v1/chat/completions | 目录 | 按次基值 1（目录单位） |
| `veo2-fast` | 视频 | /v1/chat/completions | 目录 | 按次基值 1（目录单位） |
| `veo2-fast-frames` | 视频 | /v1/chat/completions | 目录 | 按次基值 1（目录单位） |
| `veo2-pro` | 视频 | /v1/chat/completions | 目录 | 按次基值 10（目录单位） |
| `veo3` | 视频 | /v1/chat/completions | 目录 | 按次基值 1（目录单位） |
| `veo3-fast` | 视频 | /v1/chat/completions | 目录 | 按次基值 1（目录单位） |
| `veo3-fast-frames` | 视频 | /v1/chat/completions | 目录 | 按次基值 1（目录单位） |
| `veo3-frames` | 视频 | /v1/chat/completions | 目录 | 按次基值 1（目录单位） |
| `veo3-pro` | 视频 | /v1/chat/completions | 目录 | 按次基值 10（目录单位） |
| `veo3-pro-frames` | 视频 | /v1/chat/completions | 目录 | 按次基值 10（目录单位） |
| `veo3.1` | 视频,图生视频,文生视频 | /v1/videos | 目录 | 按次基值 1（目录单位） |
| `viduq3` | 视频生成,参考生视频 | /v1/videos | 目录 | 分档表达式 |
| `viduq3-ad` | 视频生成,参考生视频 | /v1/videos | 目录 | 分档表达式 |
| `viduq3-drama` | 视频生成,参考生视频 | /v1/videos | 目录 | 分档表达式 |
| `viduq3-mix` | 视频生成,参考生视频 | /v1/videos | 目录 | 分档表达式 |
| `viduq3-pro` | 视频生成,文生视频,图生视频,首尾帧 | /v1/videos | 目录 | 分档表达式 |
| `viduq3-pro-fast` | 视频生成,图生视频,首尾帧 | /v1/videos | 目录 | 分档表达式 |
| `viduq3-turbo` | 视频生成,文生视频,图生视频,首尾帧,参考生视频 | /v1/videos | 目录 | 分档表达式 |
| `viduq4-preview` | 视频生成,图生视频,参考生视频 | /v1/videos | 目录 | 分档表达式 |
| `wan3.0-video` | 视频生成,文生视频,图生视频 | /v1/videos | 目录 | 分档表达式 |

## 其余 334 项供应商目录

含音频、音乐、歌词、识图、文本推理及工具模型。逐项列出供应商标注与端点，便于辨别是否适合作为独立创作入口。

| 供应商 ID | 能力标签 | 声明端点 |
|---|---|---|
| `MiniMax-M2` | 文本 | /v1/chat/completions |
| `MiniMax-M2.1` | 文本 | /v1/chat/completions |
| `MiniMax-M2.1-highspeed` | 文本 | /v1/chat/completions |
| `MiniMax-M2.5` | 文本,代码,智能体,工具 | /v1/chat/completions |
| `MiniMax-M2.5-highspeed` | 文本 | /v1/chat/completions |
| `MiniMax-M2.7` | 文本 | /v1/chat/completions |
| `MiniMax-M2.7-highspeed` | 文本 | /v1/chat/completions |
| `MiniMax-M3` | 文本 | /v1/chat/completions |
| `MiniMax-M3.1-Flash` | 文本 | /v1/chat/completions |
| `MiniMax-M4` | 文本 | /v1/chat/completions |
| `avatar` | 文本 | /v1/chat/completions |
| `babbage-002` | 文本 | /v1/chat/completions |
| `claude-2` | 文本 | — |
| `claude-2.0` | 文本 | — |
| `claude-2.1` | 文本 | — |
| `claude-3-5-haiku-20241022` | 文本 | /v1/messages、/v1/chat/completions |
| `claude-3-haiku-20240307` | 文本 | — |
| `claude-3-haiku-20241022` | 文本 | /v1/messages、/v1/chat/completions |
| `claude-3-opus-20240229` | 文本 | — |
| `claude-3-sonnet-20240229` | 文本 | — |
| `claude-fable-5` | 文本,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-fable-5-1` | 文本,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-fable-5-2` | 文本,智能体,工具 | /v1/chat/completions、/v1/messages |
| `claude-haiku-4-5` | 多模态,推理,工具,长上下文,文件,200K | /v1/messages、/v1/chat/completions |
| `claude-haiku-4-5-20251001` | 文本,代码 | /v1/messages、/v1/chat/completions |
| `claude-haiku-4-5-20251001-thinking` | 文本,代码,推理 | /v1/messages、/v1/chat/completions |
| `claude-haiku-5-5` | 文本,智能体,工具 | /v1/chat/completions、/v1/messages |
| `claude-instant-1.2` | 文本 | — |
| `claude-opus-4-1` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-1-20250805` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-1-20250805-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-1-all` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-1-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-1-thinking-all` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-20250514` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-20250514-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-5` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-5-20251101` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-5-20251101-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-6` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-6-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-7` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-7-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-8` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-4-8-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-5` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-opus-5-5` | 文本,智能体,工具 | /v1/chat/completions、/v1/messages |
| `claude-sonnet-4-20250514` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-4-20250514-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-4-5` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-4-5-20250929` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-4-5-20250929-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-4-5-all` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-4-5-thinking-all` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-4-6` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-4-6-thinking` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-5` | 文本,代码,推理,智能体,工具 | /v1/messages、/v1/chat/completions |
| `claude-sonnet-5-5` | 文本,智能体,工具 | /v1/chat/completions、/v1/messages |
| `code-davinci-edit-001` | 文本 | /v1/chat/completions |
| `codex-auto-review` | 文本,代码,智能体,工具 | /v1/chat/completions |
| `davinci` | 文本 | /v1/chat/completions |
| `davinci-002` | 文本 | /v1/chat/completions |
| `deepseek-chat` | 文本 | /v1/chat/completions |
| `deepseek-r1` | 文本,推理 | /v1/chat/completions |
| `deepseek-r1-0528` | 文本,推理 | /v1/chat/completions |
| `deepseek-v3` | 文本 | /v1/chat/completions |
| `deepseek-v3-0324` | 文本 | /v1/chat/completions |
| `deepseek-v3.1` | 文本,代码 | /v1/chat/completions |
| `deepseek-v3.1-terminus` | 文本,代码 | /v1/chat/completions |
| `deepseek-v3.2` | 文本,代码 | /v1/chat/completions |
| `deepseek-v4-flash` | 文本,代码 | /v1/chat/completions |
| `deepseek-v4-pro` | 文本,代码 | /v1/chat/completions |
| `deepseek-v4-pro-0813` | 文本,代码 | /v1/chat/completions |
| `deepseek-v4.1-flash` | 文本,代码 | /v1/chat/completions |
| `deepseek-v4.1-flash-1017` | 文本,代码 | /v1/chat/completions |
| `doubao-seed-1-8-251228` | 文本 | /v1/chat/completions |
| `doubao-seed-2-0-code-preview-260215` | 文本,代码,智能体,工具 | /v1/chat/completions |
| `doubao-seed-2-0-lite-260428` | 文本,图像,视频,音频,智能体 | /v1/chat/completions |
| `doubao-seed-2-0-mini-260428` | 文本,图像,视频,音频,智能体 | /v1/chat/completions |
| `doubao-seed-2-0-pro-260215` | 文本 | /v1/chat/completions |
| `doubao-seed-2-1-pro-260628` | 文本,图像,视频,智能体 | /v1/chat/completions |
| `doubao-seed-2-1-turbo-260628` | 文本,图像,视频,智能体 | /v1/chat/completions |
| `doubao-seed-character-260628` | 多模态,文本,图像理解,角色对话,工具 | /v1/chat/completions |
| `gemini-2.5-flash` | 文本 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-2.5-flash-all` | 文本 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-2.5-flash-lite` | 文本 | /v1/chat/completions、/v1/messages、/v1beta/models/{model}:generateContent |
| `gemini-2.5-flash-thinking` | 文本,推理 | — |
| `gemini-2.5-pro` | 文本,代码,推理 | /v1/chat/completions、/v1/messages、/v1beta/models/{model}:generateContent |
| `gemini-2.5-pro-all` | 文本,代码,推理 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-2.5-pro-exp-03-25` | 文本,代码,推理 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-2.5-pro-preview-06-05` | 文本,代码,推理 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-2.5-pro-preview-06-05-search` | 研究 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-2.5-pro-search` | 研究 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3-flash-preview` | 文本,多模态,高性价比 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-3-flash-preview-all` | 文本 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3-flash-preview-thinking` | 文本,推理 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3-pro` | 文本,代码,推理,智能体,工具,长上下文 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-3-pro-all` | 文本,代码,推理,智能体,工具,长上下文 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-3-pro-preview` | 文本,代码,推理,智能体,工具,长上下文 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-3-pro-preview-thinking` | 文本,代码,推理,智能体,工具,长上下文 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-3-pro-thinking` | 文本,代码,推理,智能体,工具,长上下文 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-3.1-flash-lite` | 多模态,推理,工具,长上下文,文件,音频,1M | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3.1-flash-lite-preview` | 文本 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3.1-pro-preview` | 文本,代码,推理,智能体,工具 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-3.1-pro-preview-all` | 文本,代码,推理,智能体,工具 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3.1-pro-preview-customtools` | 文本,代码,推理,智能体,工具 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3.1-pro-preview-thinking` | 文本,代码,推理,智能体,工具 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3.5-flash` | 文本,代码 | /v1/chat/completions、/v1/messages、/v1beta/models/{model}:generateContent |
| `gemini-3.5-flash-lite` | 文本,代码,智能体,工具 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3.6-flash` | 文本,代码,智能体,工具 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3.7-flash` | 文本,多模态,智能体,工具 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-3.8-flash` | 文本,多模态,智能体,工具 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-4-argon` | 推理,代码,多模态,智能体,研究 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-4-carbon` | 推理,代码,多模态理解,智能体,科学研究 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-4-hydrogen` | 代码,推理,多模态理解,智能体 | /v1/chat/completions |
| `gemini-4-neon` | 推理,代码,多模态理解,科学研究 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-embedding-001` | 向量,RAG | /v1/embeddings |
| `gemini-embedding-2-preview` | 研究 | /v1/embeddings |
| `gemini-exp-1114` | 文本 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-exp-1121` | 文本 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-exp-1206` | 文本 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `gemini-pro` | 文本,多模态,推理,长上下文 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemini-pro-vision` | 文本,多模态,推理,长上下文 | /v1/chat/completions、/v1beta/models/{model}:generateContent |
| `gemma-7b-it` | 文本 | /v1beta/models/{model}:generateContent、/v1/chat/completions |
| `glm-5.2` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `glm-5.3` | 文本,代码,推理,智能体,工具,长上下文,1M上下文 | /v1/chat/completions |
| `glm-5.3-flash` | 文本,多模态,代码,推理,智能体,工具,长上下文,文件,视频,1M上下文,图片 | /v1/chat/completions |
| `glm-5.4` | 编程,视觉理解,推理 | /v1/chat/completions |
| `gpt-3.5-turbo` | 文本 | /v1/chat/completions |
| `gpt-3.5-turbo-0125` | 文本 | /v1/chat/completions |
| `gpt-3.5-turbo-0613` | 文本 | /v1/chat/completions |
| `gpt-3.5-turbo-1106` | 文本 | /v1/chat/completions |
| `gpt-3.5-turbo-16k` | 文本 | /v1/chat/completions |
| `gpt-3.5-turbo-16k-0613` | 文本 | /v1/chat/completions |
| `gpt-3.5-turbo-instruct` | 文本 | /v1/chat/completions |
| `gpt-4` | 文本 | /v1/chat/completions |
| `gpt-4-0125-preview` | 文本 | /v1/chat/completions |
| `gpt-4-0613` | 文本 | /v1/chat/completions |
| `gpt-4-1106-preview` | 文本 | /v1/chat/completions |
| `gpt-4-32k` | 文本 | /v1/chat/completions |
| `gpt-4-32k-0314` | 文本 | /v1/chat/completions |
| `gpt-4-32k-0613` | 文本 | /v1/chat/completions |
| `gpt-4-all` | 文本 | /v1/chat/completions |
| `gpt-4-dalle` | 文本 | /v1/chat/completions |
| `gpt-4-gizmo` | 文本 | /v1/chat/completions |
| `gpt-4-gizmo-*` | 文本 | /v1/chat/completions |
| `gpt-4-turbo` | 文本 | /v1/chat/completions |
| `gpt-4-turbo-2024-04-09` | 文本 | /v1/chat/completions |
| `gpt-4-turbo-preview` | 文本 | /v1/chat/completions |
| `gpt-4-vision-preview` | 文本 | /v1/chat/completions |
| `gpt-4.1` | 文本,代码 | /v1/chat/completions |
| `gpt-4.1-mini` | 文本,代码 | /v1/chat/completions |
| `gpt-4.1-mini-2025-04-14` | 文本,代码 | /v1/chat/completions |
| `gpt-4.1-nano` | 文本,代码 | /v1/chat/completions |
| `gpt-4.5-preview-2025-02-27` | 文本 | /v1/chat/completions |
| `gpt-4o` | 文本 | /v1/chat/completions、/v1/messages |
| `gpt-4o-2024-05-13` | 文本 | /v1/chat/completions |
| `gpt-4o-2024-08-06` | 文本 | /v1/chat/completions |
| `gpt-4o-2024-11-20` | 文本 | /v1/chat/completions |
| `gpt-4o-all` | 文本 | /v1/chat/completions |
| `gpt-4o-dalle` | 文本 | /v1/chat/completions |
| `gpt-4o-mini` | 文本 | /v1/chat/completions |
| `gpt-4o-mini-2024-07-18` | 文本 | /v1/chat/completions |
| `gpt-4o-mini-audio-preview` | 音频 | /v1/chat/completions |
| `gpt-4o-mini-search-preview` | 研究 | /v1/chat/completions |
| `gpt-4o-search-preview` | 研究 | /v1/chat/completions |
| `gpt-5` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-2025-08-07` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-all` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-chat` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-chat-2025-10-03` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-chat-latest` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-codex` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-high` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-low` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-medium` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-mini` | 文本,代码,推理,智能体,工具,高性价比,通用 | /v1/chat/completions、/v1/messages |
| `gpt-5-minimal` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-pro` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-pro-2025-10-06` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-pro-all` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-pro-async` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5-search-api` | 研究 | /v1/chat/completions |
| `gpt-5-thinking-all` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.1` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.1-all` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.1-chat-latest` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.1-codex` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.1-codex-max` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.1-codex-mini` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.1-thinking` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.1-thinking-all` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.2` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.2-all` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.2-chat-latest` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.2-codex` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.2-high` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.2-pro` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.2-xhigh` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.3-chat-latest` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.3-codex` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.3-codex-2026-02-24` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.4` | 文本,代码,推理,智能体,工具 | /v1/chat/completions、/v1/messages |
| `gpt-5.4-high` | 文本,代码,推理,智能体,工具 | /v1/chat/completions、/v1/messages |
| `gpt-5.4-mini` | 文本,多模态,代码,推理,智能体,工具,长上下文 | /v1/chat/completions |
| `gpt-5.4-mini-2026-03-17` | 文本,代码,推理,智能体,工具 | /v1/chat/completions、/v1/messages |
| `gpt-5.4-nano` | 文本,多模态,代码,推理,智能体,工具,长上下文,低成本 | /v1/chat/completions |
| `gpt-5.4-nano-2026-03-17` | 文本,代码,推理,智能体,工具 | /v1/chat/completions、/v1/messages |
| `gpt-5.4-pro` | 多模态,推理,工具,长上下文,文件,1.1M | /v1/chat/completions |
| `gpt-5.5` | 文本,代码,推理,智能体,工具 | /v1/chat/completions、/v1/messages |
| `gpt-5.5-2026-04-23` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.5-high` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.5-low` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.5-medium` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.5-pro` | 文本,代码,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.5-xhigh` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.6` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-5.6-luna` | 文本,代码,推理,智能体,工具 | /v1/chat/completions、/v1/messages、/v1/responses |
| `gpt-5.6-sol` | 文本,代码,推理,智能体,工具 | /v1/chat/completions、/v1/messages、/v1/responses |
| `gpt-5.6-terra` | 文本,代码,推理,智能体,工具 | /v1/chat/completions、/v1/messages、/v1/responses |
| `gpt-6-astra` | 文本,图像,代码,推理,智能体,工具,长上下文 | /v1/chat/completions、/v1/responses |
| `gpt-6-luna` | 文本,推理,智能体,工具 | /v1/chat/completions、/v1/responses |
| `gpt-6-sol` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-6.1-sol` | 文本,图像,代码,推理,智能体,工具,长上下文 | /v1/chat/completions、/v1/responses |
| `gpt-6.1-terra` | 文本,图像,视觉推理,computer use,代码,推理,智能体,工具,长上下文 | /v1/chat/completions |
| `gpt-6.2-astra` | 文本 | /v1/chat/completions、/v1/responses |
| `gpt-6.2-sol` | 文本 | /v1/chat/completions、/v1/responses |
| `gpt-6.3-astra` | 文本,推理 | /v1/chat/completions、/v1/responses |
| `gpt-audio` | 音频 | /v1/chat/completions |
| `gpt-oss-120b` | 文本 | /v1/chat/completions |
| `gpt-oss-20b` | 文本,推理,智能体,工具 | /v1/chat/completions |
| `gpt-realtime-2025-08-28` | 音频 | /v1/chat/completions |
| `grok-2-1212` | 文本 | /v1/chat/completions |
| `grok-2-vision-1212` | 文本 | /v1/chat/completions |
| `grok-3` | 文本 | /v1/chat/completions、/v1/responses |
| `grok-3-deepersearch` | 联网,研究 | /v1/chat/completions |
| `grok-3-deepersearch-r` | 联网,研究 | /v1/chat/completions |
| `grok-3-deepsearch` | 研究 | /v1/chat/completions |
| `grok-3-deepsearch-r` | 研究 | /v1/chat/completions |
| `grok-3-mini` | 文本 | /v1/chat/completions、/v1/responses |
| `grok-3-reasoner` | 文本,推理 | /v1/chat/completions |
| `grok-3-reasoner-r` | 文本,推理 | /v1/chat/completions |
| `grok-3-think` | 文本,推理 | /v1/chat/completions |
| `grok-4` | 文本 | /v1/chat/completions |
| `grok-4-1-fast-non-reasoning` | 文本,低延迟 | /v1/chat/completions、/v1/responses |
| `grok-4-1-fast-reasoning` | 文本,推理 | /v1/chat/completions、/v1/responses |
| `grok-4-fast-non-reasoning` | 文本 | /v1/chat/completions、/v1/responses |
| `grok-4-fast-reasoning` | 文本,推理 | /v1/chat/completions、/v1/responses |
| `grok-4.1` | 文本 | /v1/chat/completions |
| `grok-4.2` | 文本 | /v1/chat/completions |
| `grok-4.20-0309-non-reasoning` | 文本 | /v1/chat/completions、/v1/responses |
| `grok-4.20-0309-reasoning` | 文本,推理 | /v1/chat/completions、/v1/responses |
| `grok-4.20-multi-agent-0309` | 文本,智能体,工具 | /v1/chat/completions、/v1/responses |
| `grok-4.3` | 文本 | /v1/chat/completions、/v1/responses |
| `grok-4.5` | 文本,智能体,工具 | /v1/chat/completions、/v1/responses |
| `grok-4.6` | 文本,智能体,工具 | /v1/chat/completions、/v1/responses |
| `grok-4.7` | 文本 | /v1/chat/completions |
| `grok-beta` | 文本 | /v1/chat/completions |
| `grok-code-fast-1` | 文本,代码,智能体,工具 | /v1/chat/completions、/v1/responses |
| `jev-1.13` | 文本 | /v1/systemone |
| `jev-1.14` | 文本 | /v1/systemone |
| `kimi-k2.5` | 文本,代码 | /v1/chat/completions |
| `kimi-k2.7-code` | 文本,代码,智能体,工具 | /v1/chat/completions |
| `kimi-k3` | 文本,代码,智能体,工具 | /v1/chat/completions、/v1/responses |
| `kimi-k3.1-pro` | 推理,代码,多模态,长上下文,智能体,工具 | /v1/chat/completions |
| `kimi-k3.1-pro-highspeed` | 推理,代码,多模态,长上下文,智能体,工具,高速 | /v1/chat/completions |
| `llama-2-7b` | 文本 | /v1/chat/completions |
| `llama-3-8b` | 文本 | /v1/chat/completions |
| `llama-3.1-405b-reasoning` | 文本 | /v1/chat/completions |
| `llama-3.1-70b` | 文本 | /v1/chat/completions |
| `llama-3.1-70b-versatile` | 文本 | /v1/chat/completions |
| `llama-3.1-8b` | 文本 | /v1/chat/completions |
| `llama-3.1-8b-instant` | 文本 | — |
| `llama-3.2-11b-vision-instruct` | 文本 | /v1/chat/completions |
| `llama-3.2-3b-instruct` | 文本 | /v1/chat/completions |
| `llama2-70b-4096` | 文本 | /v1/chat/completions |
| `llama2-7b-2048` | 文本 | /v1/chat/completions |
| `llama3-70b-8192` | 文本 | /v1/chat/completions |
| `llama3-70b-8192(33)` | 文本 | /v1/chat/completions |
| `llama3-8b-8192` | 文本 | /v1/chat/completions |
| `llama3-8b-8192(33)` | 文本 | /v1/chat/completions |
| `llama3-groq-70b-8192-tool-use-preview` | 文本 | /v1/chat/completions |
| `llama3-groq-8b-8192-tool-use-preview` | 文本 | /v1/chat/completions |
| `o1` | 文本,推理 | /v1/chat/completions |
| `o1-all` | 文本,推理 | /v1/chat/completions |
| `o1-mini` | 文本,推理 | /v1/chat/completions |
| `o1-mini-2024-09-12` | 文本,推理 | /v1/chat/completions |
| `o1-mini-all` | 文本,推理 | /v1/chat/completions |
| `o1-preview` | 文本,推理 | /v1/chat/completions |
| `o1-preview-2024-09-12` | 文本,推理 | /v1/chat/completions |
| `o1-preview-all` | 文本,推理 | /v1/chat/completions |
| `o1-pro` | 多模态,推理,工具,长上下文,文件,200K | /v1/chat/completions |
| `o1-pro-all` | 文本,推理 | /v1/chat/completions |
| `o3` | 文本,推理 | /v1/chat/completions |
| `o3-deep-research` | 文本,推理 | /v1/responses |
| `o3-deep-research-2025-06-26` | 文本,推理 | /v1/responses |
| `o3-mini` | 推理,工具,长上下文,200K | /v1/chat/completions |
| `o3-mini-all` | 文本,推理 | /v1/chat/completions |
| `o3-mini-high` | 文本,推理 | /v1/chat/completions |
| `o3-mini-high-all` | 文本,推理 | /v1/chat/completions |
| `o3-pro` | 多模态,推理,工具,长上下文,文件,200K | /v1/responses |
| `o3-pro-all` | 文本,推理 | /v1/chat/completions |
| `o3-pro-async` | 文本,推理 | /v1/chat/completions |
| `o4-mini` | 文本,推理 | /v1/chat/completions |
| `o4-mini-2025-04-16` | 文本,推理 | /v1/chat/completions |
| `o4-mini-dr` | 文本,推理 | /v1/chat/completions |
| `qwen3.8-omni-flash` | 多模态理解,音视频理解,内容分析 | /v1/chat/completions |
| `search` | 研究 | /v1/chat/completions |
| `search-gpts` | 研究 | /v1/chat/completions |
| `search-gpts-chat` | 研究 | /v1/chat/completions |
| `seed-audio-1.0` | 音频 | /v1/audio/speech |
| `suno_act_mp4` | 音频 | /v1/chat/completions |
| `suno_act_stems` | 音频 | /v1/chat/completions |
| `suno_act_timing` | 音频 | /v1/chat/completions |
| `suno_act_wav` | 音频 | /v1/chat/completions |
| `suno_concat` | 音频 | /v1/chat/completions |
| `suno_lyrics` | 文本,歌词创作 | /v1/chat/completions |
| `suno_music` | 音频,音乐生成 | /v1/chat/completions |
| `suno_uploads` | 音频 | /v1/chat/completions |
| `text-ada-001` | 文本 | /v1/chat/completions |
| `text-babbage-001` | 文本 | /v1/chat/completions |
| `text-curie-001` | 文本 | /v1/chat/completions |
| `text-davinci-002` | 文本 | /v1/chat/completions |
| `text-davinci-003` | 文本 | /v1/chat/completions |
| `text-davinci-edit-001` | 文本 | /v1/chat/completions |
| `text-embedding-3-large` | 向量,RAG | /v1/embeddings |
| `text-embedding-3-small` | 向量,RAG | /v1/embeddings |
| `text-embedding-ada-002` | 向量,RAG | /v1/embeddings |
| `tts-1` | 音频 | /v1/audio/speech |
| `tts-1-1106` | 音频 | /v1/audio/speech |
| `tts-1-hd` | 音频 | /v1/audio/speech |
| `tts-1-hd-1106` | 音频 | /v1/audio/speech |
| `url-analysis` | 文本 | /v1/chat/completions |
| `whisper-1` | 音频 | /v1/audio/transcriptions |
