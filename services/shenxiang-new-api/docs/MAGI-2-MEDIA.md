# Magi-2 视频生成

首发固定支持一张 HTTPS 参考图片、4 秒、16:9 和 1080p。New API 将请求路由到兔子 API `POST /v1/videos`，图片引用使用 `ref: [{"type":"image","url":"..."}]`。

固定人民币售价为 ¥2.464/次。该价格覆盖上游 ¥2.24 的单次实测成本加价 10%，所有公开分组保持 1 倍。

服务只在输出文件完成缓存并通过 MP4 容器校验后结算。校验要求包括 H.264 输出对应的 MP4 文件、1920×1080 视频轨道和 3.9 至 4.5 秒时长。当前上游完成响应未报告时长或分辨率，因此服务读取实际媒体文件核对。

验收通过前，模型保持私有暂存。验收流水须由管理员 `user_id=1` 的视频令牌通过暂存渠道创建，并核对缓存作品、媒体尺寸和时长以及钱包实际扣款。发布后仅在正式模型权限列表中同步受管视频令牌。

```bash
python3 scripts/configure_magi2_channel.py --stage
python3 scripts/configure_magi2_channel.py --publish --receipt LOG_ID
```
