# Seedance 2.6 视频 API

在模型广场搜索 **Seedance 2.6** 或 **Seedance 2.6 Flash**，复制对应模型 ID，使用视频令牌提交任务。当前通道生成带音轨的 MP4，不支持静音、MOV 或额外导出尾帧图片。可用尾帧作为输入，控制视频结尾。

| 模型 | model | 分辨率 | 最多参考图片 / 视频 / 音频 |
|---|---|---|---:|
| Seedance 2.6 | `doubao-seedance-2-6-261215` | 720p、1080p、4k | 30 / 10 / 10 |
| Seedance 2.6 Flash | `doubao-seedance-2-6-flash-261215` | 480p、720p、1080p | 10 / 5 / 5 |

两款均可指定 4–30 秒。参考视频和参考音频各自的合计时长上限为 30 秒。标准版的 1080p、4K 和 Flash 的 1080p 使用 10-bit HEVC，播放能力取决于浏览器和设备。[火山方舟 2.6 系列说明](https://docs.volcengine.com/docs/ark/seedance-2-5-and-2-6?lang=zh)

## 提交任务

`POST /v1/videos`，请求类型 `application/json`。文生视频示例使用 720p、4 秒和原生音轨。

```json
{
  "model": "doubao-seedance-2-6-261215",
  "content": [{"type": "text", "text": "一颗蓝色球在白色桌面上缓慢滚动，固定镜头。"}],
  "duration": 4,
  "ratio": "16:9",
  "resolution": "720p",
  "generate_audio": true,
  "watermark": false
}
```

| 参数 | 含义 |
|---|---|
| `model` | 表中的精确型号。 |
| `content` | 提示词与素材数组。文生视频需要一条 `type: "text"` 的非空提示；文字内容放在 `text`。 |
| `resolution` | 输出分辨率，默认 `720p`。 |
| `ratio` | 输出画幅，默认 `adaptive`。也可选 `16:9`、`4:3`、`1:1`、`3:4`、`9:16`、`21:9`。 |
| `duration` | 输出秒数，取 4–30 的整数或 `-1`。默认 `-1`，由模型根据素材和提示自动确定时长。 |
| `generate_audio` | 可省略或填 `true`。填 `false` 会在提交前被拒绝。如需无声视频，请下载后移除音轨。 |
| `watermark` | 布尔值，控制输出是否添加生成水印。 |
| `output_format` | 建议省略。为兼容已有客户端，也可填 `mp4`。 |
| `omni_reference_task_type` | 全模态参考可选自动识别 `auto`、参考生成 `reference`、编辑 `edit` 或延长 `extend`。编辑、延长需要参考视频和文字提示，请说明要替换的内容或延长方向。 |

素材放入各自的 URL 对象。例如图片参考项可写为 `{"type":"image_url","image_url":{"url":"https://example.com/reference.png"},"role":"reference_image"}`。

| 场景 | 素材字段和角色 | 参数约束 |
|---|---|---|
| 首帧或首尾帧图生视频 | `image_url` 配 `first_frame`，首尾帧再加一张 `last_frame` | `ratio=adaptive`。该模式单独使用。 |
| 图片、视频、音频参考 | `image_url` 配 `reference_image`，`video_url` 配 `reference_video`，`audio_url` 配 `reference_audio` | 可以组合素材，也可仅用音频参考。 |
| 视频编辑 | 至少一段 `reference_video` | `omni_reference_task_type=edit`，`ratio=adaptive`，`duration=-1`。待编辑视频 4–30 秒。 |
| 视频延长 | 至少一段 `reference_video` | `omni_reference_task_type=extend`，`ratio=adaptive`。 |

请用可直接读取的公开 HTTPS 媒体链接。签名链接的有效期应覆盖整个任务。官方对真人肖像另有审核流程。官方的 `return_last_frame`、`seed`、`callback_url`、`execution_expires_after`、`service_tier`、`priority`、`safety_identifier` 和搜索工具属于独立参数，本地接入使用上述参数表。2.6 系列没有 Draft 草稿模式。[兔子视频接入指南](https://api.tu-zi.com/docs/api/video-seedance) · [火山方舟接口教程](https://docs.volcengine.com/docs/ark/video-generation-tutorial?lang=zh)

## 查询和下载

保存本站返回的任务 ID，使用 `GET /v1/videos/{id}` 查询。任务成功后使用响应里的 `video_url` 下载。若返回相对路径，拼接本站域名并使用提交任务的同一账号或令牌。提交超时后先检查已有任务，生成请求可能已被受理。

## 人民币计费

按兔子目录 `default / Tier 3 ×1` 档位的 110% 定价。下面单位为 **元/百万视频 tokens**。带输入视频时按实际素材类型选档。只有图片或音频参考时使用无输入视频档。

| 模型 | 输出分辨率 | 兔子无 / 有输入视频 | New API 无 / 有输入视频 |
|---|---|---:|---:|
| 2.6 | 720p | 56.00 / 33.60 | 61.60 / 36.96 |
| 2.6 | 1080p | 61.60 / 36.80 | 67.76 / 40.48 |
| 2.6 | 4K | 24.80 / 15.20 | 27.28 / 16.72 |
| 2.6 Flash | 480p | 24.80 / 15.20 | 27.28 / 16.72 |
| 2.6 Flash | 720p | 22.40 / 13.60 | 24.64 / 14.96 |
| 2.6 Flash | 1080p | 20.00 / 12.00 | 22.00 / 13.20 |

预估用量约为 `(输入视频时长 + 输出视频时长) × 输出宽 × 输出高 × 24 ÷ 1024`。自动时长和未测量的输入视频时长按上限暂扣，成功后以可核对的任务用量按原档位结算。可从响应的 `usage` 查看用量。若视频接口省略该字段，本站按任务 ID 核对已结算的账单，并在 `billing_usage.video_tokens` 返回计费用量。输入视频每百万 tokens 的价格较低，但视频素材时长会增加用量。[兔子模型价格目录](https://api.tu-zi.com/api/pricing) · [火山方舟用量公式](https://docs.volcengine.com/docs/ark/model-pricing?lang=zh)
