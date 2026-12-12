# GPT-6.3 Astra

The New API marketplace publishes `gpt-6.3-astra` for Chat Completions and Responses. Codex text and auto tokens discover it through their existing eligible groups. Monthly-card usage uses the same fixed 1× marketplace price.

Codex configuration downloads use online model discovery by default and explicitly set `model_catalog_url` to the New API `/v1/models` endpoint. The API returns the native Codex catalog for the authenticated token, including `gpt-6.3-astra`, its supported reasoning levels, and the `max` mapping used for Codex's Ultra selection. The local `model_catalog_json` compatibility file is a snapshot and does not receive later model additions. Existing Codex installs using that file need a one-time switch to the recommended online configuration.

The [OpenAI Standard API rates](https://developers.openai.com/api/docs/models/gpt-6.3-astra) are used as numeric CNY amounts per million tokens:

| Input length | Input | Output | Cached input | 30-minute cache write | 12-hour cache write |
|---|---:|---:|---:|---:|---:|
| ≤272,000 tokens | ¥8 | ¥40 | ¥0.40 | ¥10 | ¥20 |
| >272,000 tokens | ¥16 | ¥60 | ¥0.80 | ¥20 | ¥40 |

The long-context rates apply to the whole request. The existing token breakdown keeps cache reads and writes separate from uncached input.

The Astra 6.3 channel profile keeps a dedicated route per source in each text group. Enable a source only after it lists the exact model, completes Chat Completions and three streaming Responses requests, and passes two Codex tool round-trips. Healthy AIHub ranks first. Order the other healthy sources by median time to first token. Preserve managed channel tags when ranks change.

After the guarded release, run the release-pinned `configure_gpt6_astra_channel.py` with `GPT6_MODEL_PROFILE=astra63` and `--reconcile` under the model-sync lock, then run the model-permission sync to register pricing and update token limits. Verify the marketplace price, the managed Codex token coverage, and an actual Responses request and its supplier in the consumption log.
