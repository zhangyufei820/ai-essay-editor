#!/usr/bin/env python3
from __future__ import annotations

import json
import hashlib
import hmac
import re
import os
import subprocess
import sys
from collections.abc import Callable
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import NamedTuple

import quna_image
from codex_claude_routes import (
    CODEX_AUTO_TOKEN_NAME,
    CODEX_CLAUDE_MODELS,
    CODEX_CLAUDE_ROUTES,
    active_codex_claude_models,
    codex_claude_route_filter,
)

from zwaca_gemini import (
    COSTS as ZWACA_GEMINI_MODELS,
    PUBLIC_GROUPS as ZWACA_GROUPS,
    TEXT_ROUTES as GEMINI_TEXT_ROUTES,
)


ROOT = Path("/opt/shenxiang-new-api")
TOKEN_CACHE_PENDING_PATH = ROOT / "data" / "model-permission-token-cache-pending.json"
CODEX_ROOT = Path("/opt/shenxiang-codex-workspace")
ADMIN_SYSTEM_TOKEN_USER_ID = 1

TOKEN_PROFILES = {
    "codex": ("星人 Codex 文本令牌",),
    "claude": ("星人 Claude 高阶令牌",),
    "image": ("星人图像生成令牌",),
    "video": ("星人视频生成令牌",),
}
USER_CODEX_TOKEN_NAME_PREFIXES = ("星人Codex ",)
CLAUDE_USER_TOKEN_NAME = "claude"

RAW_GPT_IMAGE2_MODEL = "gpt-image-2"
GPT_IMAGE2_PRODUCT_MODEL = "gpt-image-2-4K"
DISCOUNT_IMAGE2_PUBLIC_MODEL = "特价 image-2"
INTERNAL_DISCOUNT_IMAGE2_MODEL = "geek2api-image-2"
FALLBACK_DISCOUNT_IMAGE2_MODEL = "internal-image2-discount-v2"
DISCOUNT_IMAGE2_PRIMARY_CHANNEL_TAG = "xingren-discount-image2-pdhlzy-primary"
DISCOUNT_IMAGE2_DDPAPI_CHANNEL_TAG = "xingren-discount-image2-v2"
DISCOUNT_IMAGE2_GEEK2API_CHANNEL_TAG = "geek2api-image2"
# Keep the generic names for the staging script and older callers.  The
# primary is PDHLZY; DDPAPI and Geek2API are the ordered fallbacks.
DISCOUNT_IMAGE2_CHANNEL_TAG = DISCOUNT_IMAGE2_PRIMARY_CHANNEL_TAG
DISCOUNT_IMAGE2_FALLBACK_CHANNEL_TAG = DISCOUNT_IMAGE2_DDPAPI_CHANNEL_TAG
DISCOUNT_IMAGE2_CHANNEL_TAGS = (
    DISCOUNT_IMAGE2_CHANNEL_TAG,
    DISCOUNT_IMAGE2_FALLBACK_CHANNEL_TAG,
    DISCOUNT_IMAGE2_GEEK2API_CHANNEL_TAG,
)
DISCOUNT_IMAGE2_CHANNEL_PRIORITIES = {
    DISCOUNT_IMAGE2_PRIMARY_CHANNEL_TAG: 32,
    DISCOUNT_IMAGE2_DDPAPI_CHANNEL_TAG: 16,
    DISCOUNT_IMAGE2_GEEK2API_CHANNEL_TAG: 0,
}
DISCOUNT_IMAGE2_PUBLIC_CHANNEL_GROUPS = "default,standard,pro,code,internal"
DISCOUNT_IMAGE2_DESCRIPTION = "特价 image-2：仅支持文生图；已验证 1K/2K/4K 方图，固定 high 质量与 PNG 输出。人民币 1K ¥0.06、2K ¥0.09、4K ¥0.13/张。"
DISCOUNT_IMAGE2_CHANNEL_REMARK = "Image 2 特价线路；人民币 1K ¥0.06、2K ¥0.09、4K ¥0.13/张"
DISCOUNT_IMAGE2_TAGS = "image,openai,internal-hidden"
DISCOUNT_IMAGE2_ENDPOINTS = '{"image-generation":"/v1/images/generations"}'
DISCOUNT_IMAGE2_BASE_PRICE_CNY = Decimal("0.06")
RETIRED_IMAGE_MODELS: tuple[str, ...] = ()
INTERNAL_STABLE_IMAGE2_MODEL = "internal-image2-stable-v1"
STABLE_IMAGE2_PUBLIC_MODEL = "官转image 2稳定"
STABLE_IMAGE2_DESCRIPTION = "官转image 2稳定：支持 1K/2K/4K 输出，人民币 ¥0.17/张。"
STABLE_IMAGE2_TAGS = "image,openai"
STABLE_IMAGE2_ENDPOINTS = '{"image-generation":"/v1/images/generations"}'
STABLE_IMAGE2_PRICE_CNY = Decimal("0.17")
STABLE_IMAGE2_PRIMARY_CHANNEL_TAG = "xingren-stable-image2"
STABLE_IMAGE2_ENTERPRISE_FALLBACK_CHANNEL_TAG = "xingren-stable-image2-enterprise-fallback"
STABLE_IMAGE2_CHANNEL_PRIORITIES = {
    STABLE_IMAGE2_PRIMARY_CHANNEL_TAG: 16,
    STABLE_IMAGE2_ENTERPRISE_FALLBACK_CHANNEL_TAG: 0,
}
STABLE_IMAGE2_CHANNEL_TAGS = (
    STABLE_IMAGE2_PRIMARY_CHANNEL_TAG,
    STABLE_IMAGE2_ENTERPRISE_FALLBACK_CHANNEL_TAG,
)
STABLE_IMAGE2_PUBLIC_CHANNEL_GROUPS = "default,standard,pro,code,internal"
STABLE_IMAGE2_CHANNEL_REMARK = "Image 2 稳定线路；人民币 ¥0.17/张"
STABLE_IMAGE2_ENTERPRISE_FALLBACK_REMARK = "Image 2 稳定备用线路；人民币 ¥0.17/张"
GROK_IMAGE_MODEL = "grok-imagine-image"
GROK_IMAGE_DESCRIPTION = "Grok Image Pro：当前供应商实际仅返回约 1K，仅支持文生图，人民币 ¥0.055/张。"
GROK_IMAGE_ENDPOINTS = '{"image-generation":"/v1/images/generations"}'
GROK_IMAGE_PRICE_CNY = Decimal("0.055")
GROK46_IMAGE_PUBLIC_MODEL = "grok 4.6图片"
GROK46_IMAGE_UPSTREAM_MODEL = "grok-imagine-image"
GROK46_IMAGE_CHANNEL_TAG = "xingren-grok46-image"
GROK46_IMAGE_DESCRIPTION = "grok 4.6图片：仅支持文生图，支持 1K/2K、low/medium 质量与多种画面比例，人民币 ¥0.10/张。"
GROK46_IMAGE_ENDPOINTS = '{"image-generation":"/v1/images/generations"}'
GROK46_IMAGE_PRICE_CNY = Decimal("0.10")
GROK46_MEDIA_PUBLIC_CHANNEL_GROUPS = "default,standard,pro,code,internal"
GEMINI_DDPAPI_PUBLIC_CHANNEL_GROUPS = "default,standard,pro,code,internal"
GEMINI_DDPAPI_ENDPOINTS = '{"image-generation":"/v1/images/generations","image-edit":"/v1/images/edits"}'
GEMINI_DDPAPI_MODEL_CONFIGS = {
    "gemini-3.1-flash-image": {
        "channel_tag": "xingren-gemini31-flash-image-ddpapi",
        "description": "Gemini 3.1 Flash Image：支持 1K/2K/4K 与图片编辑，人民币 ¥0.10/张。",
        "price_cny": Decimal("0.10"),
    },
    "gemini-3-pro-image": {
        "channel_tag": "xingren-gemini3-pro-image-ddpapi",
        "description": "Gemini 3 Pro Image：支持 1K/2K/4K 与图片编辑，人民币 ¥0.15/张。",
        "price_cny": Decimal("0.15"),
    },
}
GEMINI_DDPAPI_MODELS = tuple(GEMINI_DDPAPI_MODEL_CONFIGS)
GEMINI_DDPAPI_CHANNEL_TAGS = tuple(
    str(config["channel_tag"]) for config in GEMINI_DDPAPI_MODEL_CONFIGS.values()
)
SEEDREAM55_MODEL = "doubao-seedream-5-5-261028"
SEEDREAM55_CHANNEL_TAG = "xingren-seedream55"
SEEDREAM55_BASE_URL = "https://api.tu-zi.com"
SEEDREAM55_PUBLIC_GROUPS = ("default", "standard", "pro", "code", "internal")
SEEDREAM55_MINIMUM_CNY = Decimal("0.1001")
BANANA3_MODEL = "gemini-nano-banana-3"
BANANA3_SPECIAL_MODEL = "gemini-nano-banana-3-special"
BANANA3_SPECIAL_TAG = "xingren-banana3-special-image"
BANANA3_SPECIAL_BASE_URL = "https://api.tokenfree.dev"
BANANA3_SPECIAL_MAPPING = json.dumps({BANANA3_SPECIAL_MODEL: BANANA3_MODEL}, separators=(",", ":"))
BANANA3_SPECIAL_PRICE = Decimal("0.12")
BANANA3_CHANNEL_TAG = "xingren-banana3-image"
BANANA3_CHANNEL_TYPE = 24
BANANA3_BASE_URL = "https://api.tu-zi.com"
BANANA3_PUBLIC_GROUPS = ("default", "standard", "pro", "code", "internal")
BANANA3_OUTPUT_CNY = {
    "1K": Decimal("0.132"),
    "2K": Decimal("0.176"),
    "4K": Decimal("0.231"),
    "8K": Decimal("0.253"),
}
GPT_IMAGE25_PUBLIC_CHANNEL_GROUPS = "default,standard,pro,code,internal"
FLUX31_MODEL = "flux-3.1-image"
FLUX31_CHANNEL_TAG = "xingren-flux31-image"
FLUX31_CHANNEL_TYPE = 1
FLUX31_BASE_URL = "https://api.tu-zi.com"
FLUX31_PUBLIC_GROUPS = ("default", "standard", "pro", "code", "internal")
FLUX31_PRICE_CNY = Decimal("0.165")
GPT_IMAGE25_ENDPOINTS = '{"image-generation":"/v1/images/generations","image-edit":"/v1/images/edits"}'
GPT_IMAGE25_BASE_URL = "https://api.smile-ai-studio.com"
GPT_IMAGE25_CHANNEL_TAG = "xingren-gpt-image25"
GPT_IMAGE25_MODEL_CONFIGS = {
    "gpt-image-2.5-flare": {
        "description": "GPT Image 2.5 Flare（快速生成）：官方定位为最快的高质量日常图像生成，支持文生图与单图编辑；媒体工坊仅转发官方 Image API 参数，人民币 ¥0.34992/张。",
        "price_cny": Decimal("0.34992"),
    },
    "gpt-image-2.5-sunburst": {
        "description": "GPT Image 2.5 Sunburst（精细编辑）：官方定位为重视编辑精度与细节控制的高端创作工作流，支持文生图与单图编辑；媒体工坊仅转发官方 Image API 参数，人民币 ¥0.42768/张。",
        "price_cny": Decimal("0.42768"),
    },
}
GPT_IMAGE25_MODELS = tuple(GPT_IMAGE25_MODEL_CONFIGS)
UPSCALE_MODEL_CONFIGS = {
    "精准放大": {"tag": "xingren-upscale-precision", "upstream_model": "magnific-upscaler-precision-v2", "description": "忠实原图，适合照片、商品图和界面截图。照片及照片降噪仅支持2倍。"},
    "创意放大": {"tag": "xingren-upscale-creative", "upstream_model": "magnific-upscaler-creative", "description": "通过提示词与参数增强纹理，适合插画、概念图与创意素材。"},
}
UPSCALE_PUBLIC_CHANNEL_GROUPS = "default,standard,pro,code,internal"
UPSCALE_MODELS = tuple(UPSCALE_MODEL_CONFIGS)
UPSCALE_ENDPOINTS = '{"image-upscale":"/v1/images/upscale"}'
CODEX_IMAGE_15K_MODEL = "image 2电商商品图快速通道(1.5K)"
CODEX_IMAGE_15K_PUBLIC_TAGS = "image,openai,ecommerce,1.5k"
SUPPLIER_EXPOSED_MODELS = {
    INTERNAL_DISCOUNT_IMAGE2_MODEL,
    FALLBACK_DISCOUNT_IMAGE2_MODEL,
    INTERNAL_STABLE_IMAGE2_MODEL,
    *quna_image.UPSTREAM_MODELS,
}
PUBLIC_ALIAS_BACKING_MODELS = {
    INTERNAL_DISCOUNT_IMAGE2_MODEL: DISCOUNT_IMAGE2_PUBLIC_MODEL,
    INTERNAL_STABLE_IMAGE2_MODEL: STABLE_IMAGE2_PUBLIC_MODEL,
}
DISCOUNT_TEXT_GROUP = "discount"
DISCOUNT_TEXT_CHANNEL_TAGS = (
    "xingren-discount-text-wangwang-codex",
    "xingren-discount-text-pdhlzy",
    "xingren-discount-text-geek2api",
    "xingren-discount-text-aihub",
    "xingren-discount-text-wangwang",
)
DISCOUNT_TEXT_ALLOWED_MODELS = (
    "gpt-5.4-mini",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
)
CODEX_AUTO_REVIEW_MODEL = "codex-auto-review"
CODEX_AUTO_REVIEW_BACKING_MODEL = "gpt-5.6-sol"
CONTROLLED_CODEX_MODEL_ALIASES = {
    CODEX_AUTO_REVIEW_MODEL: CODEX_AUTO_REVIEW_BACKING_MODEL,
}
_DISCOUNT_TEXT_MODEL_REGEX_ALTERNATION = "|".join(
    model.replace(".", "[.]") for model in DISCOUNT_TEXT_ALLOWED_MODELS
)
DISCOUNT_TEXT_MODELS_REGEX = (
    "^(" + _DISCOUNT_TEXT_MODEL_REGEX_ALTERNATION + ")(,(" + _DISCOUNT_TEXT_MODEL_REGEX_ALTERNATION + "))*$"
)
SPECIAL_TEXT_GROUP = "special"
SPECIAL_TEXT_CHANNEL_TAGS = (
    "xingren-special-text-primary",
    "xingren-special-text-fallback-1",
    "xingren-special-text-fallback-2",
    "xingren-special-text-fallback-3",
)
SPECIAL_TEXT_ALLOWED_MODELS = (
    "gpt-5.4-mini",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
)
SPECIAL_TEXT_MODEL_LIMITS = ",".join(SPECIAL_TEXT_ALLOWED_MODELS)
_SPECIAL_TEXT_MODEL_REGEX_ALTERNATION = "|".join(
    model.replace(".", "[.]") for model in SPECIAL_TEXT_ALLOWED_MODELS
)
SPECIAL_TEXT_MODELS_REGEX = (
    "^(" + _SPECIAL_TEXT_MODEL_REGEX_ALTERNATION + ")(,(" + _SPECIAL_TEXT_MODEL_REGEX_ALTERNATION + "))*$"
)
PLUS_TEXT_GROUP = "plus"
PLUS_TEXT_CHANNEL_TAGS = (
    "xingren-plus-text-wangwang-fallback",
    "xingren-plus-text-aihub-codex",
    "xingren-plus-text-aihub",
    "xingren-plus-text-wangwang",
    "xingren-plus-text-pdhlzy",
)
PLUS_TEXT_ALLOWED_MODELS = (
    "gpt-5.4",
    "gpt-5.4-mini",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "codex-auto-review",
)
_PLUS_TEXT_MODEL_REGEX_ALTERNATION = "|".join(
    model.replace(".", "[.]") for model in PLUS_TEXT_ALLOWED_MODELS
)
PLUS_TEXT_MODELS_REGEX = (
    "^(" + _PLUS_TEXT_MODEL_REGEX_ALTERNATION + ")(,(" + _PLUS_TEXT_MODEL_REGEX_ALTERNATION + "))*$"
)
GROK45_MODEL = "grok-4.5"
GROK46_MODEL = "grok-4.6"
GROK45_GROUP = "grok45"
KIMI_K3_MODEL = "kimi-k3"
KIMI_K3_GROUP = "kimi"
KIMI_K3_CHANNEL_TAG = "xingren-kimi-k3"
GPT6_ASTRA_MODEL = "gpt-6-astra"
DEFAULT_CODEX_CHANNEL_TAGS = (
    "xingren-default-text-wangwang-fallback",
    "xingren-default-text-wangwang-codex",
    "xingren-default-text-aihub-codex",
)
GPT6_ASTRA_GROUP = "astra"
GPT6_ASTRA_CHANNEL_TAG = "xingren-gpt6-astra"
GPT6_ASTRA_MANAGED_GROUPS = (
    "default",
    "standard",
    "pro",
    "code",
    "internal",
    "plus",
    "discount",
    "special",
)
GPT6_ASTRA_USER_ACCESS_GROUPS = (
    "default",
    "standard",
    "pro",
    "code",
    "internal",
    "plus",
    "discount",
)
GPT6_ASTRA_EXCLUDED_TOKEN_NAMES = TOKEN_PROFILES["image"] + TOKEN_PROFILES["video"]
GPT6_ASTRA_CHANNEL_TAG_PREFIX = "xingren-gpt6-astra-"
GPT6_ASTRA_CHANNEL_TAGS = tuple(
    f"{GPT6_ASTRA_CHANNEL_TAG_PREFIX}{group}-{index}"
    for group in GPT6_ASTRA_MANAGED_GROUPS
    for index in range(1, 5)
)
GPT6_ASTRA_CHANNEL_GROUP_BY_TAG = {
    tag: group
    for group in GPT6_ASTRA_MANAGED_GROUPS
    for index in range(1, 5)
    for tag in (f"{GPT6_ASTRA_CHANNEL_TAG_PREFIX}{group}-{index}",)
}
GPT6_SOL_MODEL = "gpt-6-sol"
GPT6_SOL_CHANNEL_TAG_PREFIX = "xingren-gpt6-sol-"
GPT6_SOL_CHANNEL_TAGS = tuple(
    f"{GPT6_SOL_CHANNEL_TAG_PREFIX}{group}-{index}"
    for group in GPT6_ASTRA_MANAGED_GROUPS
    for index in range(1, 5)
)
GPT6_SOL_CHANNEL_GROUP_BY_TAG = {
    tag: group
    for group in GPT6_ASTRA_MANAGED_GROUPS
    for index in range(1, 5)
    for tag in (f"{GPT6_SOL_CHANNEL_TAG_PREFIX}{group}-{index}",)
}
GPT61_SOL_MODEL = "gpt-6.1-sol"
GPT61_SOL_CHANNEL_TAG_PREFIX = "xingren-gpt61-sol-"
GPT61_SOL_CHANNEL_TAGS = tuple(
    f"{GPT61_SOL_CHANNEL_TAG_PREFIX}{group}-{index}"
    for group in GPT6_ASTRA_MANAGED_GROUPS
    for index in range(1, 5)
)
GPT61_SOL_CHANNEL_GROUP_BY_TAG = {
    tag: group
    for group in GPT6_ASTRA_MANAGED_GROUPS
    for index in range(1, 5)
    for tag in (f"{GPT61_SOL_CHANNEL_TAG_PREFIX}{group}-{index}",)
}
GPT62_MODELS = ("gpt-6.2-sol", "gpt-6.2-astra")
GPT62_CHANNEL_MODEL_BY_TAG = {
    f"xingren-gpt62-{model.rsplit('-', 1)[-1]}-{group}-{index}": model
    for model in GPT62_MODELS
    for group in GPT6_ASTRA_MANAGED_GROUPS
    for index in range(1, 4)
}
GPT62_CHANNEL_GROUP_BY_TAG = {
    tag: tag.rsplit("-", 2)[-2] for tag in GPT62_CHANNEL_MODEL_BY_TAG
}
GPT63_ASTRA_MODEL = "gpt-6.3-astra"
GPT6_RECENT_MODELS = (*GPT62_MODELS, GPT63_ASTRA_MODEL)
GPT6_RECENT_CHANNEL_MODEL_BY_TAG = {
    **GPT62_CHANNEL_MODEL_BY_TAG,
    **{
        f"xingren-gpt63-astra-{group}-{index}": GPT63_ASTRA_MODEL
        for group in GPT6_ASTRA_MANAGED_GROUPS
        for index in range(1, 5)
    },
}
GPT6_MANAGED_CHANNEL_GROUP_BY_TAG = {
    **GPT6_ASTRA_CHANNEL_GROUP_BY_TAG,
    **GPT6_SOL_CHANNEL_GROUP_BY_TAG,
    **GPT61_SOL_CHANNEL_GROUP_BY_TAG,
    **{tag: tag.rsplit("-", 2)[-2] for tag in GPT6_RECENT_CHANNEL_MODEL_BY_TAG},
}
GPT6_MANAGED_CHANNEL_MODEL_BY_TAG = {
    **{tag: GPT6_ASTRA_MODEL for tag in GPT6_ASTRA_CHANNEL_TAGS},
    **{tag: GPT6_SOL_MODEL for tag in GPT6_SOL_CHANNEL_TAGS},
    **{tag: GPT61_SOL_MODEL for tag in GPT61_SOL_CHANNEL_TAGS},
    **GPT6_RECENT_CHANNEL_MODEL_BY_TAG,
}
GPT6_MANAGED_CHANNEL_TAGS = tuple(GPT6_MANAGED_CHANNEL_GROUP_BY_TAG)
GROK45_CHANNEL_TAG = "xingren-grok45"
GROK45_PRIMARY_CHANNEL_TAG = "xingren-grok45-primary"
GROK45_CHANNEL_TAGS = (GROK45_PRIMARY_CHANNEL_TAG, GROK45_CHANNEL_TAG)
GROK46_CHANNEL_TAG = "xingren-grok46-primary"
GROK_CHANNEL_MODEL_BY_TAG = {
    GROK45_PRIMARY_CHANNEL_TAG: GROK45_MODEL,
    GROK45_CHANNEL_TAG: GROK45_MODEL,
    GROK46_CHANNEL_TAG: GROK46_MODEL,
}
GROK_CHANNEL_TAGS = tuple(GROK_CHANNEL_MODEL_BY_TAG)
GROK_TEXT_MODELS = tuple(dict.fromkeys(GROK_CHANNEL_MODEL_BY_TAG.values()))
CLAUDE_COMPLETION_GROUP = "kiro-stable"
AIHUB_CLAUDE_TAG = "xingren-claude-aihub-s013-max"
AIHUB_CLAUDE_MODELS = tuple(route.model for route in CODEX_CLAUDE_ROUTES if route.channel_tag == AIHUB_CLAUDE_TAG)
DRAGTOKENS_OPUS55_TAG = "xingren-claude-dragtokens-opus-5-5"
CLAUDE_COMPLETION_CHANNELS = {
    "xingren-claude-expanded-pdhlzy-fable-5-1": (
        "xingren-claude-pdhlzy-kiro-stable", "claude-fable-5-1", 20,
    ),
    "xingren-claude-expanded-pdhlzy-opus-5": (
        "xingren-claude-pdhlzy-kiro-stable", "claude-opus-5", 20,
    ),
    "xingren-claude-expanded-geek2api-opus-5-5": (
        "xingren-claude-geek2api-primary", "claude-opus-5-5", 10,
    ),
    "xingren-claude-expanded-geek2api-sonnet-5-5": (
        "xingren-claude-geek2api-primary", "claude-sonnet-5-5", 10,
    ),
}
CODEX_LEGACY_CLAUDE_CHANNELS = {
    "xingren-claude-codex-pdhlzy-fable-5": (
        "xingren-claude-expanded-pdhlzy-fable-5-1", "claude-fable-5", -10,
    ),
    "xingren-claude-codex-pdhlzy-opus-4-6": (
        "xingren-claude-expanded-pdhlzy-fable-5-1", "claude-opus-4-6", -10,
    ),
    "xingren-claude-codex-pdhlzy-opus-4-7": (
        "xingren-claude-expanded-pdhlzy-fable-5-1", "claude-opus-4-7", -10,
    ),
    "xingren-claude-codex-pdhlzy-opus-4-8": (
        "xingren-claude-expanded-pdhlzy-fable-5-1", "claude-opus-4-8", -10,
    ),
    "xingren-claude-codex-pdhlzy-sonnet-4-6": (
        "xingren-claude-expanded-pdhlzy-fable-5-1", "claude-sonnet-4-6", -10,
    ),
    "xingren-claude-codex-pdhlzy-sonnet-5": (
        "xingren-claude-expanded-pdhlzy-fable-5-1", "claude-sonnet-5", -10,
    ),
    "xingren-claude-codex-geek2api-haiku-4-5": (
        "xingren-claude-expanded-geek2api-opus-5-5", "claude-haiku-4-5-20251001", -10,
    ),
}
CLAUDE_VERIFIED_BACKUP_CHANNELS = {
    DRAGTOKENS_OPUS55_TAG: ("dragtokens-claude-kiro", "claude-opus-5-5", 30),
}
CLAUDE_DEDICATED_CHANNELS = {
    **CLAUDE_COMPLETION_CHANNELS, **CODEX_LEGACY_CLAUDE_CHANNELS, **CLAUDE_VERIFIED_BACKUP_CHANNELS,
}
CLAUDE_COMPLETION_CHANNEL_MODELS = {
    tag: {model: model} for tag, (_, model, _) in CLAUDE_DEDICATED_CHANNELS.items()
}
MANAGED_CLAUDE_CHANNEL_GROUPS = {
    **dict.fromkeys(CLAUDE_DEDICATED_CHANNELS, CLAUDE_COMPLETION_GROUP),
    AIHUB_CLAUDE_TAG: CLAUDE_COMPLETION_GROUP,
    "xingren-claude-pdhlzy-kiro": "kiro",
    "xingren-claude-pdhlzy-kiro-stable": "kiro-stable",
    "xingren-claude-moonapix-fallback": "kiro-stable",
    "xingren-claude-pdhlzy-ccmax-terminal": "ccmax-terminal",
    "xingren-claude-pdhlzy-claude-external": "claude-external",
    "xingren-claude-geek2api-welfare": "welfare",
    "xingren-claude-pdhlzy-welfare": "welfare-001",
}
WANGWANG_CLAUDE_CHANNEL_GROUPS = {
    "kiro-primary-20260724": "kiro",
    "kiro-stable-primary-20260724": "kiro-stable",
}
CLAUDE_CHANNEL_GROUPS = {
    **MANAGED_CLAUDE_CHANNEL_GROUPS,
    **WANGWANG_CLAUDE_CHANNEL_GROUPS,
}
CLAUDE_CHANNEL_TAGS_BY_GROUP = {
    group: tuple(tag for tag, tag_group in CLAUDE_CHANNEL_GROUPS.items() if tag_group == group)
    for group in set(CLAUDE_CHANNEL_GROUPS.values())
}
ISOLATED_CLAUDE_GROUPS = frozenset(MANAGED_CLAUDE_CHANNEL_GROUPS.values())
SUPPLIER_EXPOSED_MARKERS = (
    "ccapi",
    "drag tokens",
    "dragtokens",
    "geek2api",
    "moonapix",
    "relay dance",
    "relaydance",
)
DISABLED_ABILITY_PAIRS = {
    ("12", GPT_IMAGE2_PRODUCT_MODEL),
    ("21", RAW_GPT_IMAGE2_MODEL),
}
TOKEN_MODEL_REPLACEMENTS = {
    RAW_GPT_IMAGE2_MODEL: GPT_IMAGE2_PRODUCT_MODEL,
}

CODEX_ALLOWED_MODELS = [
    "gpt-5.4",
    "gpt-5.4-mini",
    "gpt-5.6-terra",
    "gpt-5.6-sol",
    "gpt-6-astra",
    "gpt-6-sol",
    "gpt-6.1-sol",
    *GPT6_RECENT_MODELS,
    "kimi-k3",
    *ZWACA_GEMINI_MODELS,
    "gpt-5.5-openai-compact",
    CODEX_AUTO_REVIEW_MODEL,
    CODEX_IMAGE_15K_MODEL,
]
CODEX_STANDARD_ALLOWED_MODELS = [
    model for model in CODEX_ALLOWED_MODELS
    if model not in CONTROLLED_CODEX_MODEL_ALIASES and model not in ZWACA_GEMINI_MODELS
]
CODEX_DEFAULT_MODEL = "gpt-6.1-sol"
CODEX_CHAT_FALLBACK_MODEL = "gpt-5.4-mini"
CLAUDE_PRODUCT_GROUP = CLAUDE_COMPLETION_GROUP
CLAUDE_OPUS5_MODEL = "claude-opus-5"
CLAUDE_OPUS5_CHANNEL_TAG = "xingren-claude-pdhlzy-kiro-stable"
CLAUDE_STABLE_GROUP_RATIO = Decimal("0.22")


class ClaudeCnyPrice(NamedTuple):
    input_cny: Decimal
    output_cny: Decimal
    cache_read_cny: Decimal
    cache_create_cny: Decimal
    cache_create_1h_cny: Decimal


# Final kiro-stable prices in CNY per million tokens, including the group multiplier.
# Opus 5.6 uses the quoted base rates directly, without the older models' 30% markup.
CLAUDE_STABLE_PRICES = {
    "claude-opus-4-8": ClaudeCnyPrice(Decimal("6.5"), Decimal("32.5"), Decimal("0.65"), Decimal("8.125"), Decimal("13")),
    "claude-opus-5": ClaudeCnyPrice(Decimal("6.5"), Decimal("32.5"), Decimal("0.65"), Decimal("8.125"), Decimal("13")),
    "claude-opus-5-5": ClaudeCnyPrice(Decimal("5.2"), Decimal("26"), Decimal("0.26"), Decimal("6.5"), Decimal("10.4")),
    "claude-opus-5-6": ClaudeCnyPrice(Decimal("4"), Decimal("20"), Decimal("0.2"), Decimal("5"), Decimal("8")),
    "claude-sonnet-5": ClaudeCnyPrice(Decimal("2.6"), Decimal("13"), Decimal("0.26"), Decimal("3.25"), Decimal("5.2")),
    "claude-sonnet-5-5": ClaudeCnyPrice(Decimal("2.6"), Decimal("13"), Decimal("0.13"), Decimal("3.25"), Decimal("5.2")),
    "claude-fable-5": ClaudeCnyPrice(Decimal("13"), Decimal("65"), Decimal("1.3"), Decimal("16.25"), Decimal("26")),
    "claude-fable-5-1": ClaudeCnyPrice(Decimal("13"), Decimal("65"), Decimal("0.325"), Decimal("16.25"), Decimal("26")),
    "claude-fable-5-2": ClaudeCnyPrice(Decimal("10.4"), Decimal("52"), Decimal("0.26"), Decimal("13"), Decimal("20.8")),
}
CLAUDE_COMPLETION_PRICES = {
    model: CLAUDE_STABLE_PRICES[model] for _, model, _ in CLAUDE_COMPLETION_CHANNELS.values()
}
CLAUDE_ALLOWED_MODELS = [
    "claude-fable-5",
    "claude-fable-5-1",
    "claude-fable-5-2",
    "claude-haiku-4-5-20251001",
    "claude-opus-4-5-20251101",
    "claude-opus-4-6",
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-opus-5",
    "claude-opus-5-5",
    "claude-opus-5-6",
    "claude-sonnet-4-5-20250929",
    "claude-sonnet-4-6",
    "claude-sonnet-5",
    "claude-sonnet-5-5",
]
CLAUDE_KIRO_MODELS = [
    "claude-fable-5",
    "claude-opus-4-6",
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-sonnet-4-5-20250929",
    "claude-sonnet-4-6",
    "claude-sonnet-5",
]
CLAUDE_EXTERNAL_MODELS = [
    "claude-fable-5",
    "claude-haiku-4-5-20251001",
    "claude-opus-4-6",
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-sonnet-4-6",
    "claude-sonnet-5",
]
CLAUDE_TOKEN_MODELS_BY_GROUP = {
    "kiro": CLAUDE_KIRO_MODELS,
    "kiro-stable": CLAUDE_ALLOWED_MODELS,
    "ccmax-terminal": CLAUDE_EXTERNAL_MODELS,
    "claude-external": CLAUDE_EXTERNAL_MODELS,
}
PUBLIC_SD2_FAST_MODEL = "seedance-sd2-fast-720p"
UPSTREAM_SD2_FAST_MODEL = "sd2-fast-720p"
PUBLIC_GROK15_VIDEO_MODEL = "grok-video-1.5"
UPSTREAM_GROK15_VIDEO_MODEL = "grok-imagine-1.5-video"
PUBLIC_GROK15_1080_VIDEO_MODEL = "grok-video-1.5-1080p"
UPSTREAM_GROK15_1080_VIDEO_MODEL = "grok-imagine-video-1.5"
PUBLIC_GROK15_1080_VIDEO_CHANNEL_TAG = "xingren-grok15-video-1080p"
PUBLIC_GROK15_1080_VIDEO_CHANNEL_GROUPS = "default,standard,pro,code,internal"
PUBLIC_GROK46_VIDEO_MODEL = "grok4.6视频"
UPSTREAM_GROK46_VIDEO_MODEL = "grok-imagine-video"
PUBLIC_GROK46_VIDEO_CHANNEL_TAG = "xingren-grok46-video"
PUBLIC_MOON25_VIDEO_MODEL = "moon-video-2.5-480p"
UPSTREAM_MOON25_VIDEO_MODEL = "moon-2.5-ac-a-480p"
PUBLIC_MOON25_VIDEO_CHANNEL_TAG = "xingren-moon25-video-480p"
PUBLIC_MOON25_B720_VIDEO_MODEL = "moon-video-2.5-720p"
UPSTREAM_MOON25_B720_VIDEO_MODEL = "moon-2.5-ac-b-720p"
PUBLIC_MOON25_B720_VIDEO_CHANNEL_TAG = "xingren-moon25-video-720p"
HAPPYWAN_VIDEO_MODELS = ("happywan", "happywan-prime")
HAPPYWAN_VIDEO_GROUPS = ("default", "standard", "pro", "code", "internal")
HAPPYWAN_VIDEO_BASE_URL = "https://api.tu-zi.com"
MAGI2_VIDEO_MODEL = "magi-2"
MAGI2_VIDEO_CHANNEL_TAG = "xingren-tuzi-magi-2-video"
MAGI2_VIDEO_GROUPS = HAPPYWAN_VIDEO_GROUPS
MAGI2_VIDEO_BASE_URL = HAPPYWAN_VIDEO_BASE_URL
SEEDANCE26_VIDEO_MODELS = ("doubao-seedance-2-6-261215", "doubao-seedance-2-6-flash-261215")
SEEDANCE26_VIDEO_TAG = "xingren-tuzi-seedance26-video"


def seedance26_channel_state() -> tuple[int, str]:
    rows = mysql(
        "SELECT id,type,status,COALESCE(base_url,''),COALESCE(models,''),"
        "COALESCE(`group`,''),COALESCE(model_mapping,'') "
        f"FROM channels WHERE tag={sql_quote(SEEDANCE26_VIDEO_TAG)}"
    )
    if not rows:
        return 0, "absent"
    if len(rows) != 1:
        return 0, "invalid"
    channel_id, channel_type, status, origin, models, groups, mapping = rows[0]
    if (channel_type, status, origin, mapping) != ("55", "1", MAGI2_VIDEO_BASE_URL, "{}"):
        return int(channel_id), "invalid"
    if models == "" and groups == "internal":
        return int(channel_id), "staged"
    if models == ",".join(SEEDANCE26_VIDEO_MODELS) and groups == ",".join(MAGI2_VIDEO_GROUPS):
        return int(channel_id), "published"
    return int(channel_id), "invalid"


def happywan_video_tag(model: str) -> str:
    return f"xingren-tuzi-{model}-video"


def happywan_video_channel_state(model: str) -> tuple[int, str]:
    if model not in HAPPYWAN_VIDEO_MODELS:
        raise ValueError("unknown HappyWan model")
    rows = mysql(
        "SELECT id,type,status,COALESCE(base_url,''),COALESCE(models,''),"
        "COALESCE(`group`,''),CHAR_LENGTH(COALESCE(`key`,'')),COALESCE(model_mapping,'') "
        "FROM channels WHERE tag=" + sql_quote(happywan_video_tag(model))
    )
    if not rows:
        return 0, "absent"
    if len(rows) != 1 or len(rows[0]) != 8:
        return 0, "invalid"
    channel_id, channel_type, status, origin, models, groups, key_length, mapping = rows[0]
    if (channel_type, status, origin, mapping) != ("55", "1", HAPPYWAN_VIDEO_BASE_URL, "{}") or int(key_length) < 20:
        return int(channel_id), "invalid"
    if (models, groups) == ("", "internal"):
        return int(channel_id), "staged"
    if (models, groups) == (model, ",".join(HAPPYWAN_VIDEO_GROUPS)):
        return int(channel_id), "published"
    return int(channel_id), "invalid"


def magi2_video_channel_state() -> tuple[int, str]:
    rows = mysql(
        "SELECT id,type,status,COALESCE(base_url,''),COALESCE(models,''),"
        "COALESCE(`group`,''),CHAR_LENGTH(COALESCE(`key`,'')),COALESCE(model_mapping,'') "
        "FROM channels WHERE tag=" + sql_quote(MAGI2_VIDEO_CHANNEL_TAG)
    )
    if not rows:
        return 0, "absent"
    if len(rows) != 1 or len(rows[0]) != 8:
        return 0, "invalid"
    channel_id, channel_type, status, origin, models, groups, key_length, mapping = rows[0]
    if (channel_type, status, origin, mapping) != ("55", "1", MAGI2_VIDEO_BASE_URL, "{}") or int(key_length) < 20:
        return int(channel_id), "invalid"
    if (models, groups) == ("", "internal"):
        return int(channel_id), "staged"
    if (models, groups) == (MAGI2_VIDEO_MODEL, ",".join(MAGI2_VIDEO_GROUPS)):
        return int(channel_id), "published"
    return int(channel_id), "invalid"


PUBLIC_VIDEO_MODEL_CONFIGS = {
    PUBLIC_MOON25_VIDEO_MODEL: {
        "description": "Moon Video 2.5 480P｜人民币 ¥0.50/秒｜4-30秒，最多30图，参考图片支持2K，标注不卡真人，提示词最多15000字｜原标注10音频（每段≤15秒），当前接口不支持，暂未开放",
        "icon": "",
        "tags": "video,moon",
        "vendor_id": 0,
    },
    PUBLIC_MOON25_B720_VIDEO_MODEL: {
        "description": "Moon Video 2.5 720P｜人民币 ¥0.55/秒｜4-30秒，支持 30 张图片、10 个视频、10 个音频参考，满血视频生成；工作台标记 default、按秒、openai-video",
        "icon": "",
        "tags": "video,moon",
        "vendor_id": 0,
    },
    "grok-video-super-720p": {
        "description": "星人 Grok 视频生成｜人民币 ¥6.50/次｜固定按次计费，支持 5/10/15 秒，生成后请及时下载",
        "icon": "Grok",
        "tags": "video,grok",
        "vendor_id": 3,
    },
    "seedance-2.0-ld-17": {
        "description": "星人 Seedance 2.0 LD-17｜人民币 ¥6.48/次｜固定按次计费，支持 5-15 秒和多模态参考，生成后请及时下载",
        "icon": "Doubao.Color",
        "tags": "video,doubao,seedance",
        "vendor_id": 4,
    },
    PUBLIC_SD2_FAST_MODEL: {
        "description": "Seedance SD Fast 720P｜人民币 ¥0.25/秒｜固定 720P，支持 5/10/15 秒｜支持文生视频和图生视频，可上传图片（单个本地文件最大 20MB），不支持视频或音频参考｜人脸能力未承诺，不保证",
        "icon": "Doubao.Color",
        "tags": "video,seedance",
        "vendor_id": 4,
    },
    PUBLIC_GROK15_VIDEO_MODEL: {
        "description": "Grok Video 1.5｜人民币 ¥0.20/次｜固定 720P，支持 6/10 秒文生视频和图生视频｜图生模式可上传 1 张图片（最大 20MB），不支持视频或音频参考｜人脸能力未承诺，不保证",
        "icon": "Grok",
        "tags": "video,grok",
        "vendor_id": 3,
    },
    PUBLIC_GROK15_1080_VIDEO_MODEL: {
        "description": "Grok Video 1.5 1080P｜人民币 ¥0.40/次｜仅支持图生视频，固定 1080P｜官网 duration 开放 1-15 秒整数｜必须上传 1 张图片，不支持视频或音频参考",
        "icon": "Grok",
        "tags": "video,grok",
        "vendor_id": 3,
    },
    PUBLIC_GROK46_VIDEO_MODEL: {
        "description": "grok4.6视频｜人民币 ¥0.10/秒｜固定 720P，仅支持 6/10/15 秒文生视频，生成后请及时下载",
        "icon": "Grok",
        "tags": "video,grok",
        "vendor_id": 3,
    },
}
# Only configure_magi2_channel.publish writes the receipt-specific catalog row
# and price. Periodic sync still grants the model after channel publication.
PUBLIC_VIDEO_MODELS = (*PUBLIC_VIDEO_MODEL_CONFIGS, MAGI2_VIDEO_MODEL)
GROK46_MEDIA_CHANNEL_MODEL_BY_TAG = {
    GROK46_IMAGE_CHANNEL_TAG: GROK46_IMAGE_PUBLIC_MODEL,
    PUBLIC_GROK46_VIDEO_CHANNEL_TAG: PUBLIC_GROK46_VIDEO_MODEL,
}
PRIVATE_VIDEO_MODELS = {"seedance-nsfw"}
DISABLED_PUBLIC_VIDEO_MODELS = [
    "seedance-2.0",
    "seedance-2.0-kz-fast",
    "seedance-2.0-cl-fast",
    "seedance-2.0-cl",
    "seedance-2.0-dj-fast",
    "seedance-2.0-cl-mini",
]
DISABLED_PUBLIC_VIDEO_CHANNEL_IDS = ("5", "25")
PUBLIC_GROK_VIDEO_CHANNEL_ID = "7"
PUBLIC_GROK_VIDEO_CHANNEL_MODELS = ["grok-video-super-720p"]
PUBLIC_GROK_VIDEO_MODEL_MAPPING = '{"grok-video-super-720p":"grok-imagine-video-1.5-preview"}'
PUBLIC_LD17_CHANNEL_ID = "26"
PUBLIC_LD17_CHANNEL_MODELS = [
    "seedance-2.0-ld-17",
]
PUBLIC_LD17_MODEL_MAPPING = '{"seedance-2.0-ld-17":"seedance-2.0-wc-b-720p"}'
PUBLIC_VIDEO_CHANNEL_CONFIGS = (
    (
        "tag",
        PUBLIC_MOON25_VIDEO_CHANNEL_TAG,
        [PUBLIC_MOON25_VIDEO_MODEL],
        json.dumps({PUBLIC_MOON25_VIDEO_MODEL: UPSTREAM_MOON25_VIDEO_MODEL}, separators=(",", ":")),
    ),
    (
        "tag",
        PUBLIC_MOON25_B720_VIDEO_CHANNEL_TAG,
        [PUBLIC_MOON25_B720_VIDEO_MODEL],
        json.dumps({PUBLIC_MOON25_B720_VIDEO_MODEL: UPSTREAM_MOON25_B720_VIDEO_MODEL}, separators=(",", ":")),
    ),
    (
        "id",
        PUBLIC_GROK_VIDEO_CHANNEL_ID,
        PUBLIC_GROK_VIDEO_CHANNEL_MODELS,
        PUBLIC_GROK_VIDEO_MODEL_MAPPING,
    ),
    (
        "id",
        PUBLIC_LD17_CHANNEL_ID,
        PUBLIC_LD17_CHANNEL_MODELS,
        PUBLIC_LD17_MODEL_MAPPING,
    ),
    (
        "tag",
        "xingren-sd2-fast-video",
        [PUBLIC_SD2_FAST_MODEL],
        json.dumps({PUBLIC_SD2_FAST_MODEL: UPSTREAM_SD2_FAST_MODEL}, separators=(",", ":")),
    ),
    (
        "tag",
        "xingren-grok15-video",
        [PUBLIC_GROK15_VIDEO_MODEL],
        json.dumps({PUBLIC_GROK15_VIDEO_MODEL: UPSTREAM_GROK15_VIDEO_MODEL}, separators=(",", ":")),
    ),
    (
        "tag",
        PUBLIC_GROK15_1080_VIDEO_CHANNEL_TAG,
        [PUBLIC_GROK15_1080_VIDEO_MODEL],
        json.dumps(
            {PUBLIC_GROK15_1080_VIDEO_MODEL: UPSTREAM_GROK15_1080_VIDEO_MODEL},
            separators=(",", ":"),
        ),
    ),
    (
        "tag",
        PUBLIC_GROK46_VIDEO_CHANNEL_TAG,
        [PUBLIC_GROK46_VIDEO_MODEL],
        json.dumps(
            {PUBLIC_GROK46_VIDEO_MODEL: UPSTREAM_GROK46_VIDEO_MODEL},
            ensure_ascii=False,
            separators=(",", ":"),
        ),
    ),
)
CODEX_TEXT_CHANNEL_ID = "21"
CODEX_TEXT_CHANNEL_REQUIRED_MODELS = [
    "gpt-5.4",
    "gpt-5.6-terra",
    "gpt-5.6-sol",
    CODEX_AUTO_REVIEW_MODEL,
]
RETIRED_CODEX_TEXT_MODELS = ("gpt-5.5", "gpt-5.6", "gpt-5.3-codex-spark", "gpt-5.3-spark", "gpt-5.4-openai-compact", "gpt-5.6-luna")
PUBLIC_SEEDANCE_TOKEN_PRICES_CNY_PER_1M: dict[str, dict[str, Decimal]] = {}
PUBLIC_VIDEO_FIXED_PRICES_CNY = {
    PUBLIC_MOON25_VIDEO_MODEL: Decimal("0.50"),
    PUBLIC_MOON25_B720_VIDEO_MODEL: Decimal("0.55"),
    "grok-video-super-720p": Decimal("6.50"),
    "seedance-2.0-ld-17": Decimal("6.48"),
    PUBLIC_SD2_FAST_MODEL: Decimal("0.25"),
    PUBLIC_GROK15_VIDEO_MODEL: Decimal("0.20"),
    PUBLIC_GROK15_1080_VIDEO_MODEL: Decimal("0.40"),
    PUBLIC_GROK46_VIDEO_MODEL: Decimal("0.10"),
}
OPENAI_TEXT_LONG_CONTEXT_THRESHOLD_TOKENS = 272_000
PUBLIC_OPENAI_TEXT_MODELS = {
    "gpt-5.4": {
        "description": "OpenAI GPT-5.4 文本模型，适合高质量写作、分析和通用推理。",
        "input_cny": Decimal("2.3760"),
        "output_cny": Decimal("14.5800"),
        "cache_read_cny": Decimal("0.2376"),
        "cache_create_cny": Decimal("2.9700"),
        "longcontext_input_cny": Decimal("4.7520"),
        "longcontext_output_cny": Decimal("21.8700"),
        "longcontext_cache_read_cny": Decimal("0.4752"),
        "longcontext_cache_create_cny": Decimal("5.9400"),
    },
    "gpt-5.5": {
        "description": "OpenAI GPT-5.5 文本模型，适合复杂推理、长文分析和高质量代码任务。",
        "input_cny": Decimal("5.4000"),
        "output_cny": Decimal("32.4000"),
        "cache_read_cny": Decimal("0.5400"),
        "cache_create_cny": Decimal("6.7500"),
        "longcontext_input_cny": Decimal("10.8000"),
        "longcontext_output_cny": Decimal("48.6000"),
        "longcontext_cache_read_cny": Decimal("1.0800"),
        "longcontext_cache_create_cny": Decimal("13.5000"),
    },
    "gpt-5.6": {
        "description": "OpenAI GPT-5.6 文本模型，按 GPT-5.6 Sol 基础价计费。",
        "input_cny": Decimal("5.0000"),
        "output_cny": Decimal("30.0000"),
        "cache_read_cny": Decimal("0.5000"),
        "cache_create_cny": Decimal("6.2500"),
        "longcontext_input_cny": Decimal("10.0000"),
        "longcontext_output_cny": Decimal("45.0000"),
        "longcontext_cache_read_cny": Decimal("1.0000"),
        "longcontext_cache_create_cny": Decimal("12.5000"),
    },
    "gpt-5.6-luna": {
        "description": "OpenAI GPT-5.6 Luna 文本模型，适合日常对话、写作和轻量推理。",
        "input_cny": Decimal("1.0000"),
        "output_cny": Decimal("6.0000"),
        "cache_read_cny": Decimal("0.1000"),
        "cache_create_cny": Decimal("1.2500"),
        "longcontext_input_cny": Decimal("2.0000"),
        "longcontext_output_cny": Decimal("9.0000"),
        "longcontext_cache_read_cny": Decimal("0.2000"),
        "longcontext_cache_create_cny": Decimal("2.5000"),
    },
    "gpt-5.6-terra": {
        "description": "OpenAI GPT-5.6 Terra 文本模型，适合更高质量的写作、分析和代码任务。",
        "input_cny": Decimal("2.5000"),
        "output_cny": Decimal("15.0000"),
        "cache_read_cny": Decimal("0.2500"),
        "cache_create_cny": Decimal("3.1250"),
        "longcontext_input_cny": Decimal("5.0000"),
        "longcontext_output_cny": Decimal("22.5000"),
        "longcontext_cache_read_cny": Decimal("0.5000"),
        "longcontext_cache_create_cny": Decimal("6.2500"),
    },
    "gpt-5.6-sol": {
        "description": "OpenAI GPT-5.6 Sol 文本模型，适合复杂推理、长文分析和高质量代码任务。",
        "input_cny": Decimal("5.0000"),
        "output_cny": Decimal("30.0000"),
        "cache_read_cny": Decimal("0.5000"),
        "cache_create_cny": Decimal("6.2500"),
        "longcontext_input_cny": Decimal("10.0000"),
        "longcontext_output_cny": Decimal("45.0000"),
        "longcontext_cache_read_cny": Decimal("1.0000"),
        "longcontext_cache_create_cny": Decimal("12.5000"),
    },
    "kimi-k3": {
        "description": "Kimi K3 文本模型，适合复杂推理、长文写作、分析和代码任务。人民币输入 ¥13/M、输出 ¥65/M、缓存读取 ¥1.30/M。",
        "icon": "Kimi",
        "tags": "text,kimi,codex",
        "input_cny": Decimal("13"),
        "output_cny": Decimal("65"),
        "cache_read_cny": Decimal("1.30"),
        "cache_create_cny": Decimal("13"),
        "longcontext_input_cny": Decimal("13"),
        "longcontext_output_cny": Decimal("65"),
        "longcontext_cache_read_cny": Decimal("1.30"),
        "longcontext_cache_create_cny": Decimal("13"),
    },
    "gpt-6-astra": {
        "description": "GPT-6 Astra 推理模型，上下文 105 万 Token，最大输出 12.8 万 Token。人民币输入 ¥10/M、输出 ¥50/M、缓存读取 ¥1/M。",
        "icon": "OpenAI",
        "tags": "text,openai,reasoning",
        "endpoints": '{"openai":"/v1/chat/completions","openai-response":"/v1/responses"}',
        "input_cny": Decimal("10"),
        "output_cny": Decimal("50"),
        "cache_read_cny": Decimal("1"),
        "cache_create_cny": Decimal("10"),
        "longcontext_input_cny": Decimal("10"),
        "longcontext_output_cny": Decimal("50"),
        "longcontext_cache_read_cny": Decimal("1"),
        "longcontext_cache_create_cny": Decimal("10"),
    },
    "gpt-6-sol": {
        "description": "GPT-6 Sol 推理与代码模型。基础档输入 ¥5/M、输出 ¥30/M、缓存读取 ¥0.5/M、缓存创建 ¥6.25/M；超过 272K Token 自动使用长上下文档。",
        "icon": "OpenAI",
        "tags": "text,openai,codex,reasoning",
        "endpoints": '{"openai":"/v1/chat/completions","openai-response":"/v1/responses"}',
        "input_cny": Decimal("5.0000"),
        "output_cny": Decimal("30.0000"),
        "cache_read_cny": Decimal("0.5000"),
        "cache_create_cny": Decimal("6.2500"),
        "longcontext_input_cny": Decimal("10.0000"),
        "longcontext_output_cny": Decimal("45.0000"),
        "longcontext_cache_read_cny": Decimal("1.0000"),
        "longcontext_cache_create_cny": Decimal("12.5000"),
    },
    "gpt-6.1-sol": {
        "description": "GPT-6.1 Sol 推理与代码模型。每百万 Token 人民币输入 ¥2、输出 ¥10、缓存写入 ¥2.50、缓存读取 ¥0.10；输入超过 272,000 Token 后，整轮输入 ¥4、输出 ¥15、缓存写入 ¥5、缓存读取 ¥0.20。各路由分组按模型广场固定牌价结算。",
        "icon": "OpenAI",
        "tags": "text,openai,codex,reasoning",
        "endpoints": '{"openai":"/v1/chat/completions","openai-response":"/v1/responses"}',
        "input_cny": Decimal("2"),
        "output_cny": Decimal("10"),
        "cache_read_cny": Decimal("0.1"),
        "cache_create_cny": Decimal("2.5"),
        "longcontext_input_cny": Decimal("4"),
        "longcontext_output_cny": Decimal("15"),
        "longcontext_cache_read_cny": Decimal("0.2"),
        "longcontext_cache_create_cny": Decimal("5"),
    },
}
for _gpt62_model, _gpt62_scale in (("gpt-6.2-sol", Decimal("1")), ("gpt-6.2-astra", Decimal("4"))):
    PUBLIC_OPENAI_TEXT_MODELS[_gpt62_model] = {
        "description": ("GPT-6.2 " + _gpt62_model.rsplit("-", 1)[-1].title()
            + "，人民币计费，所有用户固定 1X（含月卡）。完整输入 ≤272,000 Token 使用基础档，超过后整轮使用长上下文档。"
            + "每百万 Token 基础档输入 ¥" + str(2 * _gpt62_scale) + "、输出 ¥" + str(10 * _gpt62_scale)
            + "、缓存读取 ¥" + str(Decimal("0.1") * _gpt62_scale) + "、缓存写入 ¥" + str(Decimal("2.5") * _gpt62_scale)
            + "、12小时缓存写入 ¥" + str(5 * _gpt62_scale) + "；长上下文档输入 ¥" + str(4 * _gpt62_scale)
            + "、输出 ¥" + str(15 * _gpt62_scale) + "、缓存读取 ¥" + str(Decimal("0.2") * _gpt62_scale)
            + "、缓存写入 ¥" + str(5 * _gpt62_scale) + "、12小时缓存写入 ¥" + str(10 * _gpt62_scale) + "。"),
        "icon": "OpenAI", "tags": "text,openai,codex,reasoning",
        "endpoints": '{"openai":"/v1/chat/completions","openai-response":"/v1/responses"}',
        **{key: value * _gpt62_scale for key, value in {
            "input_cny": Decimal("2"), "output_cny": Decimal("10"),
            "cache_read_cny": Decimal("0.1"), "cache_create_cny": Decimal("2.5"), "cache_create_12h_cny": Decimal("5"),
            "longcontext_input_cny": Decimal("4"), "longcontext_output_cny": Decimal("15"),
            "longcontext_cache_read_cny": Decimal("0.2"), "longcontext_cache_create_cny": Decimal("5"), "longcontext_cache_create_12h_cny": Decimal("10"),
        }.items()},
    }
PUBLIC_OPENAI_TEXT_MODELS[GPT63_ASTRA_MODEL] = {
    **PUBLIC_OPENAI_TEXT_MODELS["gpt-6.2-astra"],
    "description": PUBLIC_OPENAI_TEXT_MODELS["gpt-6.2-astra"]["description"].replace("GPT-6.2 Astra", "GPT-6.3 Astra"),
}
PUBLIC_OPENAI_TEXT_MODELS[CODEX_AUTO_REVIEW_MODEL] = {
    **PUBLIC_OPENAI_TEXT_MODELS["gpt-5.5"],  # Preserve review retail pricing when replacing its upstream model.
    "description": "Codex 自动审批审查模型，仅供已授权的 Codex 令牌调用。",
    "icon": "Codex",
    "tags": "text,codex,approval",
    "endpoints": '{"openai-response":"/v1/responses"}',
}


def mysql(query: str) -> list[list[str]]:
    password = os.environ["MYSQL_ROOT_PASSWORD"]
    database = os.environ["MYSQL_DATABASE"]
    env = os.environ.copy()
    env["MYSQL_PWD"] = password
    cmd = [
        "docker",
        "exec",
        "-e",
        "MYSQL_PWD",
        "shenxiang-new-api-mysql",
        "mysql",
        "--default-character-set=utf8mb4",
        "-uroot",
        "-N",
        "-B",
        database,
        "-e",
        query,
    ]
    output = subprocess.check_output(cmd, env=env, stderr=subprocess.DEVNULL).decode("utf-8", errors="replace")
    rows: list[list[str]] = []
    for line in output.splitlines():
        rows.append(line.split("\t"))
    return rows


def mysql_raw(query: str) -> list[list[str]]:
    password = os.environ["MYSQL_ROOT_PASSWORD"]
    database = os.environ["MYSQL_DATABASE"]
    env = os.environ.copy()
    env["MYSQL_PWD"] = password
    cmd = [
        "docker",
        "exec",
        "-e",
        "MYSQL_PWD",
        "shenxiang-new-api-mysql",
        "mysql",
        "--default-character-set=utf8mb4",
        "--raw",
        "-uroot",
        "-N",
        "-B",
        database,
        "-e",
        query,
    ]
    output = subprocess.check_output(cmd, env=env, stderr=subprocess.DEVNULL).decode("utf-8", errors="replace")
    rows: list[list[str]] = []
    for line in output.splitlines():
        rows.append(line.split("\t"))
    return rows


def mysql_exec(query: str) -> None:
    password = os.environ["MYSQL_ROOT_PASSWORD"]
    database = os.environ["MYSQL_DATABASE"]
    env = os.environ.copy()
    env["MYSQL_PWD"] = password
    cmd = [
        "docker",
        "exec",
        "-i",
        "-e",
        "MYSQL_PWD",
        "shenxiang-new-api-mysql",
        "mysql",
        "--default-character-set=utf8mb4",
        "-uroot",
        database,
    ]
    subprocess.run(cmd, input=query.encode("utf-8"), env=env, check=True, stderr=subprocess.DEVNULL)


def token_cache_key(token_key: str) -> str:
    secret = os.environ.get("CRYPTO_SECRET", "")
    if not secret:
        raise RuntimeError("CRYPTO_SECRET is required to invalidate token cache")
    digest = hmac.new(secret.encode("utf-8"), token_key.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"token:{digest}"


def delete_token_cache_entries(cache_keys: list[str]) -> int:
    if not cache_keys:
        return 0
    password = os.environ.get("REDIS_PASSWORD", "")
    if not password:
        raise RuntimeError("REDIS_PASSWORD is required to invalidate token cache")
    redis_container = os.environ.get("REDIS_CONTAINER", "shenxiang-new-api-redis")
    env = os.environ.copy()
    env["REDISCLI_AUTH"] = password
    payload = "".join(f"DEL {cache_key}\n" for cache_key in cache_keys)
    subprocess.run(
        ["docker", "exec", "-i", "-e", "REDISCLI_AUTH", redis_container, "redis-cli", "--pipe"],
        input=payload.encode("utf-8"),
        env=env,
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return len(cache_keys)


def token_cache_entries(token_keys: list[str]) -> list[str]:
    return list(dict.fromkeys(token_cache_key(key.strip()) for key in token_keys if key.strip()))


def delete_token_caches(token_keys: list[str]) -> int:
    return delete_token_cache_entries(token_cache_entries(token_keys))


def load_pending_token_cache_entries() -> set[str]:
    try:
        pending = json.loads(TOKEN_CACHE_PENDING_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return set()
    if not isinstance(pending, list) or any(
        not isinstance(entry, str) or re.fullmatch(r"token:[0-9a-f]{64}", entry) is None
        for entry in pending
    ):
        raise RuntimeError("invalid token cache pending journal")
    return set(pending)


def save_pending_token_cache_entries(entries: set[str]) -> None:
    if not entries:
        TOKEN_CACHE_PENDING_PATH.unlink(missing_ok=True)
        return
    TOKEN_CACHE_PENDING_PATH.parent.mkdir(parents=True, exist_ok=True)
    pending_temp = TOKEN_CACHE_PENDING_PATH.with_suffix(f".{os.getpid()}.tmp")
    fd = os.open(pending_temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(sorted(entries), stream)
            stream.flush()
            os.fsync(stream.fileno())
        pending_temp.replace(TOKEN_CACHE_PENDING_PATH)
        fd = os.open(TOKEN_CACHE_PENDING_PATH.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        pending_temp.unlink(missing_ok=True)


def retry_pending_token_cache_deletes() -> int:
    pending = load_pending_token_cache_entries()
    if not pending:
        return 0
    deleted = delete_token_cache_entries(sorted(pending))
    save_pending_token_cache_entries(set())
    return deleted


def commit_token_updates(statements: list[str], token_keys: list[str]) -> int:
    entries = set(token_cache_entries(token_keys))
    if not entries:
        mysql_exec("\n".join(statements))
        return 0
    pending = load_pending_token_cache_entries() | entries
    # Journal only hashed cache keys before committing MySQL. Replaying a DEL
    # after a crash or rolled-back SQL transaction is harmless.
    save_pending_token_cache_entries(pending)
    mysql_exec("\n".join(statements))
    deleted = delete_token_caches(token_keys)
    save_pending_token_cache_entries(pending - entries)
    return deleted


def sql_quote(value: str) -> str:
    return "'" + value.replace("\\", "\\\\").replace("'", "''") + "'"


def canonical_media_token_join(profile: str) -> str:
    if profile not in ("image", "video"):
        raise ValueError("expected a managed media profile")
    # Match Go's First lookup by owner and name. A disabled token still owns
    # the managed slot, and a newer token with the same name is left alone.
    name = sql_quote(TOKEN_PROFILES[profile][0])
    return (
        "JOIN (SELECT MIN(id) AS id FROM tokens "
        f"WHERE deleted_at IS NULL AND name = {name} GROUP BY user_id) AS canonical_{profile}_tokens "
        f"ON canonical_{profile}_tokens.id = tokens.id"
    )


def canonical_image_token_join() -> str:
    return canonical_media_token_join("image")


def quna_image_token_updates(*, publish: bool) -> tuple[list[str], list[str]]:
    """Change only the special aliases on each owner's canonical managed image token."""
    join = canonical_image_token_join()
    updates = []
    keys = []
    for model in quna_image.MODELS:
        quoted = sql_quote(model)
        predicate = f"FIND_IN_SET({quoted},COALESCE(model_limits,''))"
        if publish:
            scope = f"model_limits_enabled=1 AND {predicate}=0"
            change = f"CONCAT_WS(',',NULLIF(model_limits,''),{quoted})"
            guard = " AND @publish_models"
        else:
            scope = f"model_limits_enabled=1 AND user_id<>{ADMIN_SYSTEM_TOKEN_USER_ID} AND {predicate}>0"
            change = f"TRIM(BOTH ',' FROM REPLACE(CONCAT(',',model_limits,','),{sql_quote(',' + model + ',')},','))"
            guard = ""
        rows = mysql_raw(f"SELECT `key` FROM tokens {join} WHERE {scope}")
        keys.extend(row[0] for row in rows)
        updates.append(f"UPDATE tokens {join} SET model_limits={change} WHERE {scope}{guard};")
    return updates, list(dict.fromkeys(keys))


def ensure_admin_staged_token_models(profile: str, models: list[str]) -> int:
    """Temporarily allow a staged model on its admin-owned system token."""
    if profile not in {"image", "video"} or not models or any(not model for model in models):
        raise ValueError("staged access requires an image or video system-token profile")
    token_name = TOKEN_PROFILES[profile][0]
    rows = mysql_raw(
        "SELECT id, `key`, COALESCE(model_limits, ''), COALESCE(model_limits_enabled, 0), status "
        "FROM tokens WHERE user_id = " + str(ADMIN_SYSTEM_TOKEN_USER_ID)
        + " AND name = " + sql_quote(token_name) + " AND deleted_at IS NULL"
    )
    if len(rows) != 1:
        raise RuntimeError("exactly one admin-owned staged test token is required")
    token_id, token_key, raw_limits, enabled, status = rows[0]
    if status != "1" or enabled != "1" or not token_key:
        raise RuntimeError("admin-owned staged test token must be enabled and model-limited")

    allowed_models = [model.strip() for model in raw_limits.split(",") if model.strip()]
    next_models = list(allowed_models)
    for model in models:
        if model not in next_models:
            next_models.append(model)
    if next_models == allowed_models:
        return 0

    next_limits = ",".join(next_models)
    statements = [
        "START TRANSACTION;",
        "UPDATE tokens SET model_limits = " + sql_quote(next_limits)
        + " WHERE id = " + sql_quote(token_id)
        + " AND user_id = " + str(ADMIN_SYSTEM_TOKEN_USER_ID)
        + " AND status = 1 AND model_limits_enabled = 1 AND deleted_at IS NULL"
        + " AND BINARY COALESCE(model_limits, '') = BINARY " + sql_quote(raw_limits) + ";",
        "COMMIT;",
    ]
    caches_deleted = commit_token_updates(statements, [token_key])
    verified = mysql(
        "SELECT COALESCE(model_limits, ''), COALESCE(model_limits_enabled, 0) FROM tokens "
        "WHERE id = " + sql_quote(token_id)
        + " AND user_id = " + str(ADMIN_SYSTEM_TOKEN_USER_ID)
        + " AND status = 1 AND deleted_at IS NULL"
    )
    if verified != [[next_limits, "1"]]:
        raise RuntimeError("admin staged model permissions did not persist")
    return caches_deleted


def ensure_admin_staged_media_access() -> dict[str, int]:
    staged_models = {"image": [], "video": []}
    if flux31_channel_state()[1] == "staged":
        staged_models["image"].append(FLUX31_MODEL)
    if quna_image_channel_state()[1] == "staged":
        staged_models["image"].extend(quna_image.MODELS)
    for model in HAPPYWAN_VIDEO_MODELS:
        if happywan_video_channel_state(model)[1] == "staged":
            staged_models["video"].append(model)
    if magi2_video_channel_state()[1] == "staged":
        staged_models["video"].append(MAGI2_VIDEO_MODEL)
    if seedance26_channel_state()[1] == "staged":
        staged_models["video"].extend(SEEDANCE26_VIDEO_MODELS)

    cache_deletions = {}
    for profile, models in staged_models.items():
        if models:
            cache_deletions[profile] = ensure_admin_staged_token_models(profile, models)
    return cache_deletions


def claude_completion_route_conditions(tag: str, alias: str = "c") -> str:
    mapping = CLAUDE_COMPLETION_CHANNEL_MODELS[tag]
    model = next(iter(mapping))
    # The channel editor pretty-prints the identity mapping when saving a route.
    mapped = f"{alias}.model_mapping"
    return (
        f"COALESCE({alias}.type, 0) = 1 AND {alias}.tag = {sql_quote(tag)} "
        f"AND COALESCE({alias}.`group`, '') = {sql_quote(CLAUDE_COMPLETION_GROUP)} "
        f"AND COALESCE({alias}.models, '') = {sql_quote(model)} "
        f"AND IF(JSON_VALID({mapped}), CAST({mapped} AS JSON) = CAST({sql_quote(json.dumps(mapping))} AS JSON), 0)"
    )


def discount_text_models_allowed_sql(column: str) -> str:
    return (
        "REPLACE(COALESCE(" + column + ", ''), ' ', '') REGEXP BINARY "
        + sql_quote(DISCOUNT_TEXT_MODELS_REGEX)
    )


def plus_text_models_allowed_sql(column: str) -> str:
    return (
        "REPLACE(COALESCE(" + column + ", ''), ' ', '') REGEXP BINARY "
        + sql_quote(PLUS_TEXT_MODELS_REGEX)
    )


def special_text_models_allowed_sql(column: str) -> str:
    return (
        "REPLACE(COALESCE(" + column + ", ''), ' ', '') REGEXP BINARY "
        + sql_quote(SPECIAL_TEXT_MODELS_REGEX)
    )


def is_retired_codex_text_model(model: str) -> bool:
    return model.strip().lower() in RETIRED_CODEX_TEXT_MODELS


def is_retired_image_model(model: str) -> bool:
    normalized = model.strip().lower()
    return any(normalized == retired.lower() for retired in RETIRED_IMAGE_MODELS)


def is_claude_model(model: str) -> bool:
    return model.strip().lower().startswith("claude-")


def is_retired_claude_model(model: str) -> bool:
    model = model.strip()
    return is_claude_model(model) and model not in CLAUDE_ALLOWED_MODELS


def sanitize_token_models(models: list[str]) -> list[str]:
    sanitized: list[str] = []
    seen: set[str] = set()
    for model in models:
        model = model.strip()
        if not model:
            continue
        model = TOKEN_MODEL_REPLACEMENTS.get(model, model)
        if is_retired_image_model(model):
            continue
        if is_retired_codex_text_model(model):
            continue
        if is_retired_claude_model(model):
            continue
        if is_supplier_exposed_model(model):
            continue
        if model in seen:
            continue
        seen.add(model)
        sanitized.append(model)
    return sanitized


def sanitize_model_limits(raw: str) -> str:
    return ",".join(sanitize_token_models(raw.split(",")))


def is_codex_disallowed_image_model(model: str) -> bool:
    normalized = model.strip().lower()
    if model == CODEX_IMAGE_15K_MODEL:
        return False
    return (
        normalized.startswith("gpt-image-")
        or normalized.startswith("dall-e-")
        or normalized.startswith("imagen-")
        or normalized.startswith("banana-")
        or normalized.startswith("grok-imagine-image")
        or normalized.startswith("image 2")
        or "image-preview" in normalized
    )


def sanitize_codex_token_models(models: list[str]) -> list[str]:
    allowed = set(CODEX_ALLOWED_MODELS)
    return [model for model in sanitize_token_models(models) if model in allowed]


def ensure_codex_image_model_limits(raw: str, required_models: list[str] | None = None) -> str:
    models = sanitize_codex_token_models(raw.split(","))
    required = [
        model
        for model in sanitize_codex_token_models(required_models or CODEX_STANDARD_ALLOWED_MODELS)
        if model not in CONTROLLED_CODEX_MODEL_ALIASES
    ]
    if not required:
        required = [CODEX_DEFAULT_MODEL, CODEX_IMAGE_15K_MODEL]
    for model in required:
        if model not in models:
            models.append(model)
    return ",".join(models)


def load_routable_codex_models_by_group() -> dict[str, set[str]]:
    rows = mysql(
        "SELECT DISTINCT ability.`group`, ability.model FROM abilities AS ability "
        "JOIN channels AS channel ON channel.id = ability.channel_id "
        "JOIN models AS public_model ON public_model.model_name = ability.model "
        "AND public_model.deleted_at IS NULL AND public_model.status = 1 "
        "WHERE ability.enabled = 1 AND channel.status = 1 "
        + codex_claude_route_filter() + ";"
    )
    allowed = {*CODEX_ALLOWED_MODELS, *CODEX_CLAUDE_MODELS}
    result: dict[str, set[str]] = {}
    for group, model in rows:
        normalized_group = group.strip()
        normalized_model = model.strip()
        if normalized_group and normalized_model in allowed:
            result.setdefault(normalized_group, set()).add(normalized_model)
    return result


def routable_codex_models_for_group_chain(
    raw_group: str,
    candidates: list[str] | tuple[str, ...],
    routable_by_group: dict[str, set[str]] | None,
) -> list[str]:
    sanitized = sanitize_codex_token_models(list(candidates))
    if routable_by_group is None:
        return sanitized
    groups = list(dict.fromkeys(part.strip() for part in raw_group.split(",") if part.strip()))
    if not groups:
        groups = ["default"]
    routable = set().union(*(routable_by_group.get(group, set()) for group in groups))
    return [model for model in sanitized if model in routable]


def reconcile_codex_model_limits(raw: str, required_models: list[str]) -> str:
    required = sanitize_codex_token_models(required_models)
    allowed = set(required)
    models = [model for model in sanitize_codex_token_models(raw.split(",")) if model in allowed]
    for model in required:
        if model not in models:
            models.append(model)
    return ",".join(models)


def is_supplier_exposed_model(model: str) -> bool:
    normalized = model.strip().lower()
    if normalized in SUPPLIER_EXPOSED_MODELS:
        return True
    return any(marker in normalized for marker in SUPPLIER_EXPOSED_MARKERS)


def is_public_alias_backing_model(model: str) -> bool:
    return model.strip().lower() in PUBLIC_ALIAS_BACKING_MODELS


def should_sync_ability_model(model: str) -> bool:
    if is_retired_image_model(model):
        return False
    if is_retired_codex_text_model(model):
        return False
    if is_retired_claude_model(model):
        return False
    return is_public_alias_backing_model(model) or not is_supplier_exposed_model(model)


def is_hidden_pricing_model(model: str) -> bool:
    return (
        model.strip() == RAW_GPT_IMAGE2_MODEL
        or is_retired_image_model(model)
        or is_retired_codex_text_model(model)
        or is_retired_claude_model(model)
        or is_supplier_exposed_model(model)
    )


def supplier_exposed_model_limit_predicate() -> str:
    terms = [RAW_GPT_IMAGE2_MODEL, *SUPPLIER_EXPOSED_MODELS, *SUPPLIER_EXPOSED_MARKERS]
    clauses = [
        "COALESCE(model_limits, '') LIKE " + sql_quote(f"%{term}%")
        for term in terms
    ]
    return " OR ".join(clauses)


def retired_codex_text_model_limit_predicate() -> str:
    clauses = [
        "FIND_IN_SET(" + sql_quote(model) + ", LOWER(REPLACE(COALESCE(model_limits, ''), ' ', ''))) > 0"
        for model in RETIRED_CODEX_TEXT_MODELS
    ]
    return " OR ".join(clauses)


def retired_claude_model_limit_predicate() -> str:
    return (
        "LOWER(COALESCE(model_limits, '')) LIKE '%claude%' "
        + "AND NOT ("
        + " AND ".join(
            "COALESCE(model_limits, '') NOT LIKE " + sql_quote(f"%{model}%")
            for model in CLAUDE_ALLOWED_MODELS
        )
        + ")"
    )


def supplier_exposed_model_name_predicate(column: str = "model", *, exclude_public_alias_backing: bool = False) -> str:
    terms = [*SUPPLIER_EXPOSED_MODELS, *SUPPLIER_EXPOSED_MARKERS]
    clauses = [
        f"COALESCE({column}, '') LIKE " + sql_quote(f"%{term}%")
        for term in terms
    ]
    predicate = " OR ".join(clauses)
    if not exclude_public_alias_backing:
        return predicate
    backing_models = ", ".join(sql_quote(model) for model in PUBLIC_ALIAS_BACKING_MODELS)
    return (
        "("
        + predicate
        + f") AND LOWER(TRIM(COALESCE({column}, ''))) NOT IN ("
        + backing_models
        + ")"
    )


def is_disabled_ability_pair(channel_id: str, model: str) -> bool:
    return (str(channel_id).strip(), model.strip()) in DISABLED_ABILITY_PAIRS


def monitor_disabled_ability_pairs() -> set[tuple[str, str]]:
    """Read only the monitor's circuit ownership; never clear or rewrite it."""
    path = Path(os.environ.get("SHENXIANG_NEW_API_ROOT", "/opt/shenxiang-new-api")) / "data/provider-monitor-state.json"
    if not path.exists():
        return set()
    state = json.loads(path.read_text(encoding="utf-8"))
    result = set()
    for key, value in state.get("managed_abilities", {}).items():
        family, model, channel_id = key.rsplit(":", 2)
        if family in {"discount_text", "plus_text", "default_codex_text"} and value.get("auto_disabled"):
            result.add((str(int(channel_id)), model))
    return result


def option_value(key: str) -> str | None:
    rows = mysql_raw(f"SELECT `value` FROM options WHERE `key` = {sql_quote(key)} LIMIT 1")
    if not rows:
        return None
    # This query returns one scalar. The admin editor can save multiline JSON.
    return "\n".join("\t".join(row) for row in rows)


def parse_json_option(key: str) -> dict[str, float]:
    raw = option_value(key)
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError(f"invalid JSON in option {key}") from exc
    if not isinstance(parsed, dict):
        raise ValueError(f"option {key} must be a JSON object")
    result: dict[str, float] = {}
    for name, value in parsed.items():
        if isinstance(name, str) and isinstance(value, (int, float)):
            result[name] = float(value)
    return result


def parse_json_string_option(key: str) -> dict[str, str]:
    raw = option_value(key)
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError(f"invalid JSON in option {key}") from exc
    if not isinstance(parsed, dict):
        raise ValueError(f"option {key} must be a JSON object")
    result: dict[str, str] = {}
    for name, value in parsed.items():
        if isinstance(name, str) and isinstance(value, str):
            result[name] = value
    return result


def upsert_json_option(key: str, values: dict[str, float]) -> None:
    mysql_exec(json_option_upsert_statement(key, values))


def json_option_upsert_statement(key: str, values: dict[str, float] | dict[str, str]) -> str:
    payload = json.dumps(values, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return (
        "INSERT INTO options (`key`, `value`) VALUES ("
        + sql_quote(key)
        + ", "
        + sql_quote(payload)
        + ") ON DUPLICATE KEY UPDATE `value` = VALUES(`value`);"
    )


def upsert_json_string_option(key: str, values: dict[str, str]) -> None:
    mysql_exec(json_option_upsert_statement(key, values))


def decimal_to_float(value: Decimal, places: str = "0.000000000001") -> float:
    return float(value.quantize(Decimal(places), rounding=ROUND_HALF_UP))


def decimal_to_expr_literal(value: Decimal) -> str:
    quantized = value.quantize(Decimal("0.000000000001"), rounding=ROUND_HALF_UP)
    return format(quantized.normalize(), "f")


def usd_exchange_rate() -> Decimal:
    raw = option_value("USDExchangeRate") or "7.3"
    try:
        rate = Decimal(raw)
    except Exception as exc:
        raise ValueError("USDExchangeRate must be a decimal number") from exc
    if rate <= 0:
        raise ValueError("USDExchangeRate must be greater than 0")
    return rate


def sync_public_video_pricing() -> None:
    model_ratios = parse_json_option("ModelRatio")
    completion_ratios = parse_json_option("CompletionRatio")
    model_prices = parse_json_option("ModelPrice")
    exchange_rate = usd_exchange_rate()

    for model in DISABLED_PUBLIC_VIDEO_MODELS:
        model_prices.pop(model, None)
        model_ratios.pop(model, None)
        completion_ratios.pop(model, None)

    for model, price_cny in PUBLIC_VIDEO_FIXED_PRICES_CNY.items():
        model_prices[model] = decimal_to_float(price_cny / exchange_rate)
        model_ratios.pop(model, None)
        completion_ratios.pop(model, None)

    for model, prices in PUBLIC_SEEDANCE_TOKEN_PRICES_CNY_PER_1M.items():
        input_cny = prices["input_with_video"]
        output_cny = prices["output"]
        model_ratio = input_cny / (Decimal("2") * exchange_rate)
        completion_ratio = output_cny / input_cny
        model_ratios[model] = decimal_to_float(model_ratio)
        completion_ratios[model] = decimal_to_float(completion_ratio)
        model_prices.pop(model, None)

    upsert_json_option("ModelRatio", model_ratios)
    upsert_json_option("CompletionRatio", completion_ratios)
    upsert_json_option("ModelPrice", model_prices)


def openai_text_price_usd_literal(prices: dict[str, object], key: str, exchange_rate: Decimal) -> str:
    value = prices[key]
    if not isinstance(value, Decimal):
        raise TypeError(f"{key} must be Decimal")
    return decimal_to_expr_literal(value / exchange_rate)


def openai_text_tier_expr(prices: dict[str, object], exchange_rate: Decimal, prefix: str = "") -> str:
    tier_name = prefix.rstrip("_") or "base"
    return (
        "tier("
        + json.dumps(tier_name)
        + ", p * "
        + openai_text_price_usd_literal(prices, f"{prefix}input_cny", exchange_rate)
        + " + c * "
        + openai_text_price_usd_literal(prices, f"{prefix}output_cny", exchange_rate)
        + " + cr * "
        + openai_text_price_usd_literal(prices, f"{prefix}cache_read_cny", exchange_rate)
        + " + cc * "
        + openai_text_price_usd_literal(prices, f"{prefix}cache_create_cny", exchange_rate)
        + (" + cc12h * " + openai_text_price_usd_literal(prices, f"{prefix}cache_create_12h_cny", exchange_rate)
           if f"{prefix}cache_create_12h_cny" in prices else "")
        + ")"
    )


def openai_text_billing_expr(prices: dict[str, object], exchange_rate: Decimal) -> str:
    base_expr = openai_text_tier_expr(prices, exchange_rate)
    longcontext_expr = openai_text_tier_expr(prices, exchange_rate, "longcontext_")
    return (
        f"len <= {OPENAI_TEXT_LONG_CONTEXT_THRESHOLD_TOKENS} ? "
        + base_expr
        + " : "
        + longcontext_expr
    )


def ensure_public_openai_text_models(models: tuple[str, ...] | None = None) -> None:
    statements = ["START TRANSACTION;", "SET @now := UNIX_TIMESTAMP();"]
    for model, config in PUBLIC_OPENAI_TEXT_MODELS.items():
        if models is not None and model not in models:
            continue
        if is_retired_codex_text_model(model):
            continue
        statements.append(
            "SET @openai_text_model := "
            + sql_quote(model)
            + " COLLATE utf8mb4_unicode_ci;"
            "SET @keep_model_id := ("
            "SELECT MIN(id) FROM models WHERE model_name = @openai_text_model AND deleted_at IS NULL"
            ");"
            "SET @keep_model_id := IFNULL(@keep_model_id, ("
            "SELECT MIN(id) FROM models WHERE model_name = @openai_text_model"
            "));"
            "INSERT INTO models "
            "(model_name, description, icon, tags, vendor_id, endpoints, status, sync_official, created_time, updated_time, name_rule) "
            "SELECT "
            + ", ".join(
                [
                    "@openai_text_model",
                    sql_quote(str(config["description"])),
                    sql_quote(str(config.get("icon", "OpenAI"))),
                    sql_quote(str(config.get("tags", "text,openai,codex"))),
                    "1",
                    sql_quote(str(config.get("endpoints", '{"openai":"/v1/chat/completions"}'))),
                    "1",
                    "0",
                    "@now",
                    "@now",
                    "0",
                ]
            )
            + " WHERE @keep_model_id IS NULL;"
            "SET @keep_model_id := IFNULL(@keep_model_id, LAST_INSERT_ID());"
            "UPDATE models SET "
            "description = "
            + sql_quote(str(config["description"]))
            + ", icon = "
            + sql_quote(str(config.get("icon", "OpenAI")))
            + ", tags = "
            + sql_quote(str(config.get("tags", "text,openai,codex")))
            + ", vendor_id = 1, endpoints = "
            + sql_quote(str(config.get("endpoints", '{"openai":"/v1/chat/completions"}')))
            + ", status = 1, sync_official = 0, updated_time = @now, deleted_at = NULL, name_rule = 0 "
            "WHERE id = @keep_model_id;"
            "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
            "WHERE model_name = @openai_text_model AND id <> @keep_model_id;"
        )
    statements.append("COMMIT;")
    mysql_exec("\n".join(statements))


def sync_public_openai_text_pricing(models: tuple[str, ...] | None = None) -> None:
    model_ratios = parse_json_option("ModelRatio")
    completion_ratios = parse_json_option("CompletionRatio")
    cache_ratios = parse_json_option("CacheRatio")
    create_cache_ratios = parse_json_option("CreateCacheRatio")
    model_prices = parse_json_option("ModelPrice")
    billing_modes = parse_json_string_option("billing_setting.billing_mode")
    billing_exprs = parse_json_string_option("billing_setting.billing_expr")
    exchange_rate = usd_exchange_rate()

    for model, prices in PUBLIC_OPENAI_TEXT_MODELS.items():
        if models is not None and model not in models:
            continue
        if is_retired_codex_text_model(model):
            continue
        input_cny = prices["input_cny"]
        # Model plaza prices are the actual RMB sale prices. New API displays
        # input CNY per 1M as model_ratio * 2 * USDExchangeRate.
        model_ratios[model] = decimal_to_float(input_cny / (Decimal("2") * exchange_rate))
        completion_ratios[model] = decimal_to_float(prices["output_cny"] / input_cny)
        cache_ratios[model] = decimal_to_float(prices["cache_read_cny"] / input_cny)
        create_cache_ratios[model] = decimal_to_float(prices["cache_create_cny"] / input_cny)
        model_prices.pop(model, None)
        billing_modes[model] = "tiered_expr"
        billing_exprs[model] = openai_text_billing_expr(prices, exchange_rate)

    upsert_json_option("ModelRatio", model_ratios)
    upsert_json_option("CompletionRatio", completion_ratios)
    upsert_json_option("CacheRatio", cache_ratios)
    upsert_json_option("CreateCacheRatio", create_cache_ratios)
    upsert_json_option("ModelPrice", model_prices)
    upsert_json_string_option("billing_setting.billing_mode", billing_modes)
    upsert_json_string_option("billing_setting.billing_expr", billing_exprs)


def claude_stable_price_description(model: str, price: ClaudeCnyPrice) -> str:
    return (
        f"Claude {model}｜Kiro 稳定版 {CLAUDE_STABLE_GROUP_RATIO}x｜"
        f"输入人民币 ¥{price.input_cny:.4f}/M Tokens｜输出人民币 ¥{price.output_cny:.4f}/M Tokens｜"
        f"缓存读取人民币 ¥{price.cache_read_cny:.4f}/M Tokens｜"
        f"5分钟缓存写入人民币 ¥{price.cache_create_cny:.4f}/M Tokens｜"
        f"1小时缓存写入人民币 ¥{price.cache_create_1h_cny:.4f}/M Tokens"
    )


def claude_model_publish_statements(prices: dict[str, ClaudeCnyPrice], *, pricing_only: bool = False) -> list[str]:
    if not prices:
        return []

    exchange_rate = usd_exchange_rate()
    rate_divisor = exchange_rate * CLAUDE_STABLE_GROUP_RATIO
    price_options: dict[str, dict[str, float | str]] = {
        "ModelRatio": {},
        "CompletionRatio": {},
        "CacheRatio": {},
        "CreateCacheRatio": {},
        "billing_setting.billing_mode": {},
        "billing_setting.billing_expr": {},
    }
    endpoints = sql_quote('{"chat-completion":"/v1/chat/completions"}')
    statements = ["SET @now := UNIX_TIMESTAMP();"]
    for model, price in prices.items():
        if model not in CLAUDE_TOKEN_MODELS_BY_GROUP[CLAUDE_PRODUCT_GROUP]:
            raise ValueError(f"Claude model is outside the stable group: {model}")
        if any(not value.is_finite() or value < 0 for value in price) or not (price.input_cny and price.output_cny):
            raise ValueError(f"invalid Claude price: {model}")

        price_options["ModelRatio"][model] = decimal_to_float(price.input_cny / (Decimal("2") * rate_divisor))
        price_options["CompletionRatio"][model] = decimal_to_float(price.output_cny / price.input_cny)
        price_options["CacheRatio"][model] = decimal_to_float(price.cache_read_cny / price.input_cny)
        price_options["CreateCacheRatio"][model] = decimal_to_float(price.cache_create_cny / price.input_cny)
        items = ("p", "c", "cr", "cc", "cc1h")
        terms = " + ".join(f"{item} * {decimal_to_expr_literal(amount / rate_divisor)}" for item, amount in zip(items, price))
        price_options["billing_setting.billing_mode"][model] = "tiered_expr"
        price_options["billing_setting.billing_expr"][model] = f'tier("base", {terms})'
        description = sql_quote(claude_stable_price_description(model, price))
        if pricing_only:
            statements.append(
                "UPDATE models SET description = " + description + ", updated_time = @now "
                f"WHERE model_name = {sql_quote(model)} AND deleted_at IS NULL AND NOT (description <=> {description});"
            )
            continue
        statements.extend(
            [
                "SET @claude_model := " + sql_quote(model) + " COLLATE utf8mb4_unicode_ci;",
                "SET @claude_model_id := (SELECT MIN(id) FROM models WHERE model_name = @claude_model AND deleted_at IS NULL);",
                "SET @claude_model_id := IFNULL(@claude_model_id, (SELECT MIN(id) FROM models WHERE model_name = @claude_model));",
                "INSERT INTO models (model_name, description, icon, tags, vendor_id, endpoints, status, sync_official, created_time, updated_time, name_rule) "
                "SELECT @claude_model, " + description + ", 'Claude.Color', 'text,claude', 2, " + endpoints
                + ", 1, 0, @now, @now, 0 WHERE @claude_model_id IS NULL;",
                "SET @claude_model_id := IFNULL(@claude_model_id, LAST_INSERT_ID());",
                "UPDATE models SET description = " + description + ", icon = 'Claude.Color', tags = 'text,claude', "
                "vendor_id = 2, endpoints = " + endpoints + ", status = 1, sync_official = 0, deleted_at = NULL, "
                "updated_time = @now, name_rule = 0 WHERE id = @claude_model_id;",
            ]
        )

    # Modify only these model properties so concurrent updates to other option entries survive.
    option_object = "CASE WHEN COALESCE(`value`, '') = '' THEN '{}' WHEN JSON_TYPE(`value`) = 'OBJECT' THEN `value` ELSE '' END"
    json_paths = {model: sql_quote("$." + json.dumps(model)) for model in prices}
    for key, values in price_options.items():
        patch = ", ".join(
            f"{json_paths[model]}, {sql_quote(value) if isinstance(value, str) else value}"
            for model, value in values.items()
        )
        statements.append(
            f"INSERT INTO options (`key`, `value`) VALUES ({sql_quote(key)}, {sql_quote(json.dumps(values))}) "
            f"ON DUPLICATE KEY UPDATE `value` = JSON_SET({option_object}, {patch});"
        )
    paths = ", ".join(json_paths.values())
    statements.append(
        f"UPDATE options SET `value` = JSON_REMOVE({option_object}, {paths}) "
        "WHERE `key` = 'ModelPrice';"
    )
    return statements


def ensure_claude_opus5_stable_model() -> None:
    dedicated_routes = [
        "(" + claude_completion_route_conditions(tag) + ")"
        for tag, models in CLAUDE_COMPLETION_CHANNEL_MODELS.items()
        if CLAUDE_OPUS5_MODEL in models
    ]
    # A paused dedicated route still owns the model. Keep the legacy channel status untouched.
    if dedicated_routes and mysql("SELECT 1 FROM channels AS c WHERE " + " OR ".join(dedicated_routes) + " LIMIT 1;"):
        return

    rows = mysql(
        "SELECT id, COALESCE(models, ''), COALESCE(model_mapping, '') FROM channels WHERE tag = "
        + sql_quote(CLAUDE_OPUS5_CHANNEL_TAG)
        + " AND status = 1 AND REPLACE(COALESCE(`group`, ''), ' ', '') = "
        + sql_quote(CLAUDE_PRODUCT_GROUP)
        + " ORDER BY id"
    )
    if len(rows) != 1:
        raise RuntimeError("Claude Opus 5 requires exactly one enabled Kiro stable channel")
    channel_id, raw_models, raw_mapping = rows[0]
    models = [model.strip() for model in raw_models.split(",") if model.strip()]
    if CLAUDE_OPUS5_MODEL not in models:
        models.append(CLAUDE_OPUS5_MODEL)
    try:
        mapping = json.loads(raw_mapping) if raw_mapping else {}
    except json.JSONDecodeError as exc:
        raise RuntimeError("Kiro stable channel model mapping is invalid JSON") from exc
    if not isinstance(mapping, dict):
        raise RuntimeError("Kiro stable channel model mapping must be an object")
    mapping[CLAUDE_OPUS5_MODEL] = CLAUDE_OPUS5_MODEL
    statements = [
        "START TRANSACTION;",
        *claude_model_publish_statements({CLAUDE_OPUS5_MODEL: CLAUDE_COMPLETION_PRICES[CLAUDE_OPUS5_MODEL]}),
        "UPDATE channels SET models = " + sql_quote(",".join(models)) + ", model_mapping = " + sql_quote(json.dumps(mapping, ensure_ascii=False, sort_keys=True, separators=(",", ":"))) + " WHERE id = " + sql_quote(channel_id) + " AND tag = " + sql_quote(CLAUDE_OPUS5_CHANNEL_TAG) + " AND status = 1 AND REPLACE(COALESCE(`group`, ''), ' ', '') = " + sql_quote(CLAUDE_PRODUCT_GROUP) + ";",
        "COMMIT;",
    ]
    mysql_exec("\n".join(statements))


def ensure_codex_text_channel_models() -> dict[str, int]:
    rows = mysql(
        "SELECT COALESCE(models, ''), COALESCE(model_mapping, '') FROM channels WHERE id = "
        + CODEX_TEXT_CHANNEL_ID
        + " LIMIT 1;"
    )
    if not rows:
        return {"channel_found": 0, "models_updated": 0, "mapping_updated": 0, "models_retired": 0, "mapping_retired": 0}

    raw_models = rows[0][0].strip()
    models = [item.strip() for item in raw_models.split(",") if item.strip()]
    models_changed = False
    retired_models = [model for model in models if is_retired_codex_text_model(model)]
    if retired_models:
        models = [model for model in models if not is_retired_codex_text_model(model)]
        models_changed = True
    for model in CODEX_TEXT_CHANNEL_REQUIRED_MODELS:
        if model not in models:
            models.append(model)
            models_changed = True

    raw_mapping = rows[0][1].strip()
    mapping: dict[str, str] = {}
    if raw_mapping:
        try:
            parsed = json.loads(raw_mapping)
        except json.JSONDecodeError as exc:
            raise ValueError(f"invalid JSON model_mapping for channel {CODEX_TEXT_CHANNEL_ID}") from exc
        if not isinstance(parsed, dict):
            raise ValueError(f"model_mapping for channel {CODEX_TEXT_CHANNEL_ID} must be a JSON object")
        mapping = {str(key): str(value) for key, value in parsed.items() if str(key).strip()}

    mapping_changed = False
    retired_mapping_keys = [
        key
        for key, value in mapping.items()
        if is_retired_codex_text_model(key) or is_retired_codex_text_model(value)
    ]
    if retired_mapping_keys:
        for key in retired_mapping_keys:
            mapping.pop(key, None)
        mapping_changed = True

    for alias, backing_model in CONTROLLED_CODEX_MODEL_ALIASES.items():
        if mapping.get(alias) != backing_model:
            mapping[alias] = backing_model
            mapping_changed = True

    if models_changed or mapping_changed:
        payload = json.dumps(mapping, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        mysql_exec(
            "UPDATE channels SET models = "
            + sql_quote(",".join(models))
            + ", model_mapping = "
            + sql_quote(payload)
            + " WHERE id = "
            + CODEX_TEXT_CHANNEL_ID
            + ";"
        )
    return {
        "channel_found": 1,
        "models_updated": int(models_changed),
        "mapping_updated": int(mapping_changed),
        "models_retired": len(retired_models),
        "mapping_retired": len(retired_mapping_keys),
    }


# Compact editor-formatted mappings before the MySQL batch client escapes newlines.
CHANNEL_MODELS_SELECT = (
    "SELECT id, COALESCE(models, ''), COALESCE(CAST(NULLIF(TRIM(model_mapping), '') AS JSON), JSON_OBJECT()) "
    "FROM channels"
)


def retire_codex_text_models() -> dict[str, int]:
    retired_models = ", ".join(sql_quote(model) for model in RETIRED_CODEX_TEXT_MODELS)
    active_model_rows = mysql(
        "SELECT COUNT(*) FROM models WHERE deleted_at IS NULL AND status = 1 AND model_name IN ("
        + retired_models
        + ");"
    )
    ability_rows = mysql(
        "SELECT COUNT(*) FROM abilities WHERE enabled = 1 AND model IN ("
        + retired_models
        + ");"
    )
    token_rows = mysql(
        "SELECT id, COALESCE(`key`, ''), COALESCE(model_limits, '') FROM tokens "
        "WHERE deleted_at IS NULL "
        "AND ("
        + retired_codex_text_model_limit_predicate()
        + ");"
    )
    token_updates: list[tuple[str, str, str]] = []
    for token_id, token_key, raw_limits in token_rows:
        next_limits = sanitize_model_limits(raw_limits)
        if next_limits != raw_limits:
            token_updates.append((token_id, next_limits, token_key))

    channel_updates: list[tuple[str, str, str, list[str]]] = []
    for channel_id, raw_models, raw_mapping in mysql(CHANNEL_MODELS_SELECT):
        models = [item.strip() for item in raw_models.split(",") if item.strip()]
        mapping = json.loads(raw_mapping) if raw_mapping.strip() else {}
        if not isinstance(mapping, dict):
            raise ValueError("channel model_mapping must be a JSON object")
        next_mapping = dict(mapping)
        removed_aliases: list[str] = []
        for alias, target in mapping.items():
            if is_retired_codex_text_model(str(alias)):
                next_mapping.pop(alias, None)
            elif is_retired_codex_text_model(str(target)):
                if alias in CONTROLLED_CODEX_MODEL_ALIASES:
                    next_mapping[alias] = CONTROLLED_CODEX_MODEL_ALIASES[alias]
                else:
                    next_mapping.pop(alias, None)
                    removed_aliases.append(alias)
        next_models = [item for item in models if not is_retired_codex_text_model(item) and item not in removed_aliases]
        if next_models != models or next_mapping != mapping:
            channel_updates.append((
                channel_id, ",".join(next_models),
                json.dumps(next_mapping, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                removed_aliases,
            ))

    pricing_options_sanitized = 0
    for key in ("ModelRatio", "CompletionRatio", "CacheRatio", "CreateCacheRatio", "ModelPrice"):
        values = parse_json_option(key)
        sanitized = {
            model: value
            for model, value in values.items()
            if not is_retired_codex_text_model(model)
        }
        if sanitized != values:
            upsert_json_option(key, sanitized)
            pricing_options_sanitized += 1

    statements = ["START TRANSACTION;", "SET @now := UNIX_TIMESTAMP();"]
    statements.append(
        "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
        "WHERE model_name IN ("
        + retired_models
        + ");"
    )
    statements.append(
        "UPDATE abilities SET enabled = 0 WHERE model IN ("
        + retired_models
        + ");"
    )
    for channel_id, next_models, next_mapping, removed_aliases in channel_updates:
        statements.append(
            "UPDATE channels SET models = " + sql_quote(next_models)
            + ", model_mapping = " + sql_quote(next_mapping)
            + " WHERE id = " + sql_quote(channel_id) + ";"
        )
        if removed_aliases:
            statements.append(
                "UPDATE abilities SET enabled = 0 WHERE channel_id = " + sql_quote(channel_id)
                + " AND model IN (" + ",".join(sql_quote(alias) for alias in removed_aliases) + ");"
            )
    for token_id, next_limits, _token_key in token_updates:
        statements.append(
            "UPDATE tokens SET model_limits = "
            + sql_quote(next_limits)
            + " WHERE id = "
            + sql_quote(token_id)
            + ";"
        )
    statements.append("COMMIT;")
    caches_deleted = commit_token_updates(statements, [token_key for _token_id, _next_limits, token_key in token_updates])
    return {
        "active_models_retired": int(active_model_rows[0][0]) if active_model_rows else 0,
        "abilities_disabled": int(ability_rows[0][0]) if ability_rows else 0,
        "pricing_options_sanitized": pricing_options_sanitized,
        "tokens_rewritten": len(token_updates),
        "token_caches_deleted": caches_deleted,
        "channels_rewritten": len(channel_updates),
    }


def retire_claude_models() -> dict[str, int]:
    allowed_models = ", ".join(sql_quote(model) for model in CLAUDE_ALLOWED_MODELS)
    active_model_rows = mysql(
        "SELECT COUNT(*) FROM models WHERE deleted_at IS NULL AND status = 1 "
        "AND LOWER(model_name) LIKE 'claude-%' AND model_name NOT IN ("
        + allowed_models
        + ");"
    )
    ability_rows = mysql(
        "SELECT COUNT(*) FROM abilities WHERE enabled = 1 "
        "AND LOWER(model) LIKE 'claude-%' AND model NOT IN ("
        + allowed_models
        + ");"
    )
    token_rows = mysql(
        "SELECT id, COALESCE(`key`, ''), COALESCE(model_limits, '') FROM tokens "
        "WHERE deleted_at IS NULL AND model_limits_enabled = 1 "
        "AND LOWER(COALESCE(model_limits, '')) LIKE '%claude%';"
    )
    token_updates: list[tuple[str, str, str]] = []
    for token_id, token_key, raw_limits in token_rows:
        next_limits = sanitize_model_limits(raw_limits)
        if next_limits != raw_limits:
            token_updates.append((token_id, next_limits, token_key))

    channel_rows = mysql(
        CHANNEL_MODELS_SELECT
        + " WHERE LOWER(COALESCE(models, '')) LIKE '%claude%' OR LOWER(COALESCE(model_mapping, '')) LIKE '%claude%';"
    )
    channel_updates: list[tuple[str, str, str]] = []
    channel_models_removed = 0
    channel_mapping_removed = 0
    for channel_id, raw_models, raw_mapping in channel_rows:
        models = [model.strip() for model in raw_models.split(",") if model.strip()]
        next_models = [model for model in models if not is_retired_claude_model(model)]
        channel_models_removed += len(models) - len(next_models)

        mapping: dict[str, str] = {}
        if raw_mapping.strip():
            try:
                parsed = json.loads(raw_mapping)
            except json.JSONDecodeError as exc:
                raise ValueError(f"invalid JSON model_mapping for channel {channel_id}") from exc
            if not isinstance(parsed, dict):
                raise ValueError(f"model_mapping for channel {channel_id} must be a JSON object")
            mapping = {str(key): str(value) for key, value in parsed.items() if str(key).strip()}
        next_mapping = {
            key: value
            for key, value in mapping.items()
            if not is_retired_claude_model(key) and not is_retired_claude_model(value)
        }
        channel_mapping_removed += len(mapping) - len(next_mapping)

        if next_models != models or next_mapping != mapping:
            channel_updates.append(
                (
                    channel_id,
                    ",".join(next_models),
                    json.dumps(next_mapping, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                )
            )

    pricing_options_sanitized = 0
    for key in ("ModelRatio", "CompletionRatio", "CacheRatio", "CreateCacheRatio", "ModelPrice"):
        values = parse_json_option(key)
        sanitized = {
            model: value
            for model, value in values.items()
            if not is_retired_claude_model(model)
        }
        if sanitized != values:
            upsert_json_option(key, sanitized)
            pricing_options_sanitized += 1

    statements = ["START TRANSACTION;", "SET @now := UNIX_TIMESTAMP();"]
    statements.append(
        "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
        "WHERE LOWER(model_name) LIKE 'claude-%' AND model_name NOT IN ("
        + allowed_models
        + ");"
    )
    statements.append(
        "UPDATE abilities SET enabled = 0 WHERE LOWER(model) LIKE 'claude-%' AND model NOT IN ("
        + allowed_models
        + ");"
    )
    for channel_id, next_models, next_mapping in channel_updates:
        statements.append(
            "UPDATE channels SET models = "
            + sql_quote(next_models)
            + ", model_mapping = "
            + sql_quote(next_mapping)
            + " WHERE id = "
            + sql_quote(channel_id)
            + ";"
        )
    for token_id, next_limits, _token_key in token_updates:
        statements.append(
            "UPDATE tokens SET model_limits = "
            + sql_quote(next_limits)
            + " WHERE id = "
            + sql_quote(token_id)
            + ";"
        )
    statements.append("COMMIT;")
    caches_deleted = commit_token_updates(statements, [token_key for _token_id, _next_limits, token_key in token_updates])
    return {
        "active_models_retired": int(active_model_rows[0][0]) if active_model_rows else 0,
        "abilities_disabled": int(ability_rows[0][0]) if ability_rows else 0,
        "channel_models_removed": channel_models_removed,
        "channel_mapping_removed": channel_mapping_removed,
        "pricing_options_sanitized": pricing_options_sanitized,
        "tokens_rewritten": len(token_updates),
        "token_caches_deleted": caches_deleted,
    }


def sync_supplier_safe_public_metadata() -> dict[str, int]:
    sanitized_options = 0
    for key in ("ModelRatio", "CompletionRatio", "ModelPrice"):
        values = parse_json_option(key)
        sanitized = {
            model: value
            for model, value in values.items()
            if not is_hidden_pricing_model(model)
        }
        if sanitized != values:
            upsert_json_option(key, sanitized)
            sanitized_options += 1

    mysql_exec(
        "UPDATE models SET tags = "
        + sql_quote(CODEX_IMAGE_15K_PUBLIC_TAGS)
        + ", updated_time = UNIX_TIMESTAMP() "
        "WHERE deleted_at IS NULL AND model_name = "
        + sql_quote(CODEX_IMAGE_15K_MODEL)
        + ";"
    )
    return {"pricing_options_sanitized": sanitized_options, "public_model_tags_synced": 1}


def model_lists() -> dict[str, list[str]]:
    moon25_state = moon25_video_release_state()
    moon25_b720_state = moon25_b720_video_release_state()
    grok1080_state = grok15_1080_video_release_state()
    grok46_image_state = grok46_media_release_state("image")
    grok46_video_state = grok46_media_release_state("video")
    gemini_ddpapi_state = gemini_ddpapi_release_state()
    gpt_image25_state = gpt_image25_release_state()
    banana3_state = banana3_channel_state()[1]
    flux31_state = flux31_channel_state()[1]
    rows = mysql(
        """
        SELECT id, model_name, COALESCE(tags, '')
        FROM models
        WHERE deleted_at IS NULL AND status = 1
        ORDER BY id
        """
    )
    profiles = {"codex": [], "claude": [], "image": [], "video": []}

    def append_model(profile: str, model: str) -> None:
        if is_retired_image_model(model):
            return
        if is_retired_codex_text_model(model):
            return
        if is_retired_claude_model(model):
            return
        if model in TOKEN_MODEL_REPLACEMENTS:
            return
        if model not in profiles[profile]:
            profiles[profile].append(model)

    published_special_images = set()
    if any(model in quna_image.MODELS for _id, model, _tags in rows):
        published_special_images = {
            row[0] for row in mysql(
                "SELECT DISTINCT a.model FROM abilities a JOIN channels c ON c.id=a.channel_id "
                "WHERE a.enabled=1 AND a.`group`='default' AND " + quna_image.ability_sql("a", "c")
            )
        }
    seedance26_published = (
        any(model in SEEDANCE26_VIDEO_MODELS for _id, model, _tags in rows)
        and seedance26_channel_state()[1] == "published"
    )
    for _id, model, raw_tags in rows:
        tags = {item.strip().lower() for item in raw_tags.split(",") if item.strip()}
        if "internal-hidden" in tags:
            continue
        if model.strip().lower() in quna_image.MANAGED_NAMES:
            if "image" in tags and model in quna_image.MODELS and model in published_special_images:
                append_model("image", model)
            continue
        if model == BANANA3_MODEL and ("image" not in tags or banana3_state != "published"):
            continue
        if model == BANANA3_SPECIAL_MODEL and ("image" not in tags or banana3_special_channel_state()[1] != "published"):
            continue
        if model == FLUX31_MODEL and ("image" not in tags or flux31_state != "published"):
            continue
        if "video" in tags:
            if model in SEEDANCE26_VIDEO_MODELS and not seedance26_published:
                continue
            if model in HAPPYWAN_VIDEO_MODELS and happywan_video_channel_state(model)[1] != "published":
                continue
            if model == MAGI2_VIDEO_MODEL and magi2_video_channel_state()[1] != "published":
                continue
            if model == PUBLIC_MOON25_VIDEO_MODEL and moon25_state != "published":
                continue
            if model == PUBLIC_MOON25_B720_VIDEO_MODEL and moon25_b720_state != "published":
                continue
            if model in PRIVATE_VIDEO_MODELS:
                continue
            if model == PUBLIC_GROK15_1080_VIDEO_MODEL and grok1080_state != "published":
                continue
            if model == PUBLIC_GROK46_VIDEO_MODEL and grok46_video_state != "published":
                continue
            append_model("video", model)
            continue
        if "image" in tags:
            if is_supplier_exposed_model(model):
                continue
            if model in GEMINI_DDPAPI_MODELS and gemini_ddpapi_state != "published":
                continue
            if model in GPT_IMAGE25_MODELS and gpt_image25_state != "published":
                continue
            if model == GROK46_IMAGE_PUBLIC_MODEL and grok46_image_state != "published":
                continue
            append_model("image", model)
            continue
        if "claude" in tags or model.startswith("claude-"):
            append_model("claude", model)
            continue
        if "text" in tags and ("openai" in tags or "codex" in tags or model.startswith("gpt-") or model == "codex-auto-review"):
            append_model("codex", model)
    available_codex_models = set(profiles["codex"]) | set(profiles["image"])
    profiles["codex"] = [model for model in CODEX_ALLOWED_MODELS if model in available_codex_models]
    public_image_models = [STABLE_IMAGE2_PUBLIC_MODEL]
    if discount_image2_release_state() == "published":
        public_image_models.append(DISCOUNT_IMAGE2_PUBLIC_MODEL)
    if grok46_image_state == "published":
        public_image_models.append(GROK46_IMAGE_PUBLIC_MODEL)
    for public_image_model in public_image_models:
        if public_image_model not in profiles["image"]:
            profiles["image"].append(public_image_model)
    for model in PUBLIC_VIDEO_MODELS:
        if model == PUBLIC_MOON25_VIDEO_MODEL and moon25_state != "published":
            continue
        if model == PUBLIC_MOON25_B720_VIDEO_MODEL and moon25_b720_state != "published":
            continue
        if model == PUBLIC_GROK15_1080_VIDEO_MODEL and grok1080_state != "published":
            continue
        if model == PUBLIC_GROK46_VIDEO_MODEL and grok46_video_state != "published":
            continue
        if model == MAGI2_VIDEO_MODEL and magi2_video_channel_state()[1] != "published":
            continue
        if model not in profiles["video"]:
            profiles["video"].append(model)
    return profiles


def moon25_video_release_state() -> str:
    rows = mysql(
        "SELECT status, REPLACE(COALESCE(`group`, ''), ' ', '') FROM channels WHERE tag = "
        + sql_quote(PUBLIC_MOON25_VIDEO_CHANNEL_TAG)
        + " ORDER BY id"
    )
    if len(rows) != 1 or len(rows[0]) != 2 or rows[0][0] != "1":
        return "unavailable"
    if rows[0][1] == "internal":
        return "staged"
    return "published" if rows[0][1] == "default,standard,pro,code,internal" else "invalid"


def moon25_b720_video_release_state() -> str:
    rows = mysql(
        "SELECT status, REPLACE(COALESCE(`group`, ''), ' ', '') FROM channels WHERE tag = "
        + sql_quote(PUBLIC_MOON25_B720_VIDEO_CHANNEL_TAG)
        + " ORDER BY id"
    )
    if len(rows) != 1 or len(rows[0]) != 2 or rows[0][0] != "1":
        return "unavailable"
    if rows[0][1] == "internal":
        return "staged"
    return "published" if rows[0][1] == "default,standard,pro,code,internal" else "invalid"


def grok15_1080_video_release_state() -> str:
    rows = mysql(
        "SELECT status, REPLACE(COALESCE(`group`, ''), ' ', '') FROM channels WHERE tag = "
        + sql_quote(PUBLIC_GROK15_1080_VIDEO_CHANNEL_TAG)
        + " ORDER BY id"
    )
    if len(rows) != 1 or rows[0][0] != "1":
        return "unavailable"
    groups = rows[0][1]
    if groups == "internal":
        return "staged"
    if groups == PUBLIC_GROK15_1080_VIDEO_CHANNEL_GROUPS:
        return "published"
    return "invalid"


def grok46_media_release_state(kind: str) -> str:
    if kind == "image":
        tag = GROK46_IMAGE_CHANNEL_TAG
        channel_type = "1"
        public_model = GROK46_IMAGE_PUBLIC_MODEL
        upstream_model = GROK46_IMAGE_UPSTREAM_MODEL
    elif kind == "video":
        tag = PUBLIC_GROK46_VIDEO_CHANNEL_TAG
        channel_type = "55"
        public_model = PUBLIC_GROK46_VIDEO_MODEL
        upstream_model = UPSTREAM_GROK46_VIDEO_MODEL
    else:
        raise ValueError("unsupported Grok 4.6 media kind")
    rows = mysql(
        "SELECT type, status, REPLACE(COALESCE(`group`, ''), ' ', ''), "
        "COALESCE(models, ''), COALESCE(model_mapping, ''), "
        "CHAR_LENGTH(COALESCE(`key`, '')), COALESCE(base_url, '') FROM channels WHERE tag = "
        + sql_quote(tag)
        + " ORDER BY id"
    )
    if len(rows) != 1:
        return "unavailable"
    raw_type, status, groups, models, raw_mapping, key_length, base_url = rows[0]
    expected_mapping = json.dumps(
        {public_model: upstream_model},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    if (
        raw_type != channel_type
        or status != "1"
        or groups != GROK46_MEDIA_PUBLIC_CHANNEL_GROUPS
        or models != public_model
        or raw_mapping != expected_mapping
        or int(key_length or "0") < 20
        or not base_url.lower().startswith("https://")
    ):
        return "invalid"
    return "published"


def discount_image2_release_state() -> str:
    rows = mysql(
        "SELECT COALESCE(tag, ''), status, REPLACE(COALESCE(`group`, ''), ' ', ''), "
        "REPLACE(COALESCE(models, ''), ' ', '') FROM channels WHERE tag IN ("
        + ", ".join(sql_quote(tag) for tag in DISCOUNT_IMAGE2_CHANNEL_TAGS)
        + ") ORDER BY tag, id"
    )
    by_tag: dict[str, list[str]] = {}
    for row in rows:
        if len(row) != 4 or row[0] in by_tag:
            return "invalid"
        by_tag[row[0]] = row

    fallback_tags = (
        DISCOUNT_IMAGE2_DDPAPI_CHANNEL_TAG,
        DISCOUNT_IMAGE2_GEEK2API_CHANNEL_TAG,
    )
    if any(tag not in by_tag for tag in fallback_tags):
        return "unavailable"
    for tag in fallback_tags:
        _tag, status, groups, models = by_tag[tag]
        if (
            status != "1"
            or groups != DISCOUNT_IMAGE2_PUBLIC_CHANNEL_GROUPS
            or models != INTERNAL_DISCOUNT_IMAGE2_MODEL
        ):
            return "invalid"

    primary = by_tag.get(DISCOUNT_IMAGE2_PRIMARY_CHANNEL_TAG)
    # The existing verified DDPAPI + Geek2API pair keeps the public model
    # available during the one-time deployment that introduces the new
    # PDHLZY primary channel.
    if primary is None:
        return "published"
    _tag, status, groups, models = primary
    if status != "1" or models != INTERNAL_DISCOUNT_IMAGE2_MODEL:
        return "invalid"
    if groups == "internal":
        return "staged"
    if groups == DISCOUNT_IMAGE2_PUBLIC_CHANNEL_GROUPS:
        return "published"
    return "invalid"


def gemini_ddpapi_release_state() -> str:
    rows = mysql(
        "SELECT COALESCE(tag, ''), status, REPLACE(COALESCE(`group`, ''), ' ', ''), "
        "REPLACE(COALESCE(models, ''), ' ', '') FROM channels WHERE tag IN ("
        + ", ".join(sql_quote(tag) for tag in GEMINI_DDPAPI_CHANNEL_TAGS)
        + ") ORDER BY tag"
    )
    if len(rows) != len(GEMINI_DDPAPI_MODEL_CONFIGS):
        return "unavailable"
    expected_by_tag = {
        str(config["channel_tag"]): model
        for model, config in GEMINI_DDPAPI_MODEL_CONFIGS.items()
    }
    groups: set[str] = set()
    seen_tags: set[str] = set()
    for tag, status, channel_groups, models in rows:
        if status != "1" or tag in seen_tags or models != expected_by_tag.get(tag):
            return "invalid"
        seen_tags.add(tag)
        groups.add(channel_groups)
    if groups == {"internal"}:
        return "staged"
    if groups == {GEMINI_DDPAPI_PUBLIC_CHANNEL_GROUPS}:
        return "published"
    return "invalid"


def gpt_image25_release_state() -> str:
    rows = mysql(
        "SELECT status, REPLACE(COALESCE(`group`, ''), ' ', ''), "
        "REPLACE(COALESCE(models, ''), ' ', ''), CHAR_LENGTH(COALESCE(`key`, '')), "
        "COALESCE(base_url, '') FROM channels WHERE tag = "
        + sql_quote(GPT_IMAGE25_CHANNEL_TAG)
        + " ORDER BY id"
    )
    if len(rows) != 1:
        return "unavailable"
    status, groups, models, key_length, base_url = rows[0]
    if (
        status != "1"
        or models != ",".join(GPT_IMAGE25_MODELS)
        or int(key_length or "0") < 20
        or base_url.rstrip("/").lower() != GPT_IMAGE25_BASE_URL
    ):
        return "invalid"
    if groups == "internal":
        return "staged"
    if groups == GPT_IMAGE25_PUBLIC_CHANNEL_GROUPS:
        return "published"
    return "invalid"


def isolated_image_channel_state(tag: str, channel_type: int, base_url: str, public_model: str, public_groups: tuple[str, ...]) -> tuple[int, str]:
    rows = mysql(
        "SELECT id,type,status,COALESCE(base_url,''),COALESCE(models,''),"
        "COALESCE(`group`,''),CHAR_LENGTH(COALESCE(`key`,'')),COALESCE(model_mapping,'') "
        "FROM channels WHERE tag=" + sql_quote(tag)
    )
    if not rows:
        return 0, "absent"
    if len(rows) != 1 or len(rows[0]) != 8:
        return 0, "invalid"
    channel_id, kind, status, base, models, groups, key_length, mapping = rows[0]
    if (kind != str(channel_type) or status != "1" or base != base_url
            or int(key_length or "0") < 20 or mapping != "{}"):
        return int(channel_id), "invalid"
    if (models, groups) == ("", "internal"):
        return int(channel_id), "staged"
    if (models, groups) == (public_model, ",".join(public_groups)):
        return int(channel_id), "published"
    return int(channel_id), "invalid"


def banana3_channel_state() -> tuple[int, str]:
    return isolated_image_channel_state(BANANA3_CHANNEL_TAG, BANANA3_CHANNEL_TYPE, BANANA3_BASE_URL,
                                        BANANA3_MODEL, BANANA3_PUBLIC_GROUPS)


def banana3_special_route_conditions(alias: str, *, staged: bool = False) -> str:
    expected_models = "" if staged else BANANA3_SPECIAL_MODEL
    expected_group = "internal" if staged else "default"
    return " AND ".join((
        f"{alias}.status=1",
        f"{alias}.type=24",
        f"COALESCE({alias}.tag,'')=BINARY {sql_quote(BANANA3_SPECIAL_TAG)}",
        f"COALESCE({alias}.base_url,'')=BINARY {sql_quote(BANANA3_SPECIAL_BASE_URL)}",
        f"COALESCE({alias}.models,'')=BINARY {sql_quote(expected_models)}",
        f"COALESCE({alias}.`group`,'')=BINARY {sql_quote(expected_group)}",
        f"COALESCE({alias}.model_mapping,'')=BINARY {sql_quote(BANANA3_SPECIAL_MAPPING)}",
        f"CHAR_LENGTH(COALESCE({alias}.`key`,''))>=20",
        *(f"COALESCE({alias}.{field},'') IN ('','{{}}')" for field in (
            "setting", "settings", "param_override", "header_override", "status_code_mapping"
        )),
    ))


def banana3_special_channel_state() -> tuple[int, str]:
    rows = mysql(
        f"SELECT c.id, CASE WHEN {banana3_special_route_conditions('c', staged=True)} THEN 'staged' "
        f"WHEN {banana3_special_route_conditions('c')} THEN 'published' ELSE 'invalid' END "
        f"FROM channels c WHERE c.tag={sql_quote(BANANA3_SPECIAL_TAG)}"
    )
    if not rows:
        return 0, "absent"
    if len(rows) != 1:
        return 0, "invalid"
    return int(rows[0][0]), rows[0][1]


def flux31_channel_state() -> tuple[int, str]:
    return isolated_image_channel_state(FLUX31_CHANNEL_TAG, FLUX31_CHANNEL_TYPE, FLUX31_BASE_URL,
                                        FLUX31_MODEL, FLUX31_PUBLIC_GROUPS)


def quna_image_channel_state() -> tuple[dict[str, int], str]:
    rows = mysql(
        "SELECT c.tag,c.id,CASE "
        f"WHEN {quna_image.configured_sql('c', staged=True)} THEN 'staged' "
        f"WHEN {quna_image.configured_sql('c', staged=False)} THEN 'published' "
        "ELSE 'drifted' END FROM channels c "
        f"WHERE c.tag IN ({quna_image.sql_list(quna_image.CHANNEL_TAGS)})"
    )
    if not rows:
        return {}, "absent"
    ids = {tag: int(channel_id) for tag, channel_id, _ in rows}
    states = {state for _, _, state in rows}
    if len(rows) != len(quna_image.ROUTES) or ids.keys() != quna_image.CHANNEL_TAGS or len(states) != 1:
        return {}, "drifted"
    return ids, states.pop()


def flux31_public_route_conditions(alias: str) -> str:
    return " AND ".join((
        f"{alias}.status = 1",
        f"{alias}.type = {FLUX31_CHANNEL_TYPE}",
        f"{alias}.tag = {sql_quote(FLUX31_CHANNEL_TAG)}",
        f"{alias}.base_url = {sql_quote(FLUX31_BASE_URL)}",
        f"{alias}.models = {sql_quote(FLUX31_MODEL)}",
        f"{alias}.`group` = {sql_quote(','.join(FLUX31_PUBLIC_GROUPS))}",
        f"CHAR_LENGTH(COALESCE({alias}.`key`, '')) >= 20",
        f"{alias}.model_mapping = '{{}}'",
    ))


def banana3_public_route_conditions(alias: str) -> str:
    return " AND ".join((
        f"{alias}.status = 1",
        f"{alias}.type = {BANANA3_CHANNEL_TYPE}",
        f"COALESCE({alias}.tag, '') = {sql_quote(BANANA3_CHANNEL_TAG)}",
        f"COALESCE({alias}.base_url, '') = {sql_quote(BANANA3_BASE_URL)}",
        f"COALESCE({alias}.models, '') = {sql_quote(BANANA3_MODEL)}",
        f"COALESCE({alias}.`group`, '') = {sql_quote(','.join(BANANA3_PUBLIC_GROUPS))}",
        f"CHAR_LENGTH(COALESCE({alias}.`key`, '')) >= 20",
        f"COALESCE({alias}.model_mapping, '') = '{{}}'",
    ))


def system_token_profiles(profiles: dict[str, list[str]]) -> dict[str, list[str]]:
    result = {name: list(models) for name, models in profiles.items()}
    if moon25_video_release_state() == "staged" and PUBLIC_MOON25_VIDEO_MODEL not in result["video"]:
        result["video"].append(PUBLIC_MOON25_VIDEO_MODEL)
    if moon25_b720_video_release_state() == "staged" and PUBLIC_MOON25_B720_VIDEO_MODEL not in result["video"]:
        result["video"].append(PUBLIC_MOON25_B720_VIDEO_MODEL)
    if grok15_1080_video_release_state() == "staged" and PUBLIC_GROK15_1080_VIDEO_MODEL not in result["video"]:
        result["video"].append(PUBLIC_GROK15_1080_VIDEO_MODEL)
    if discount_image2_release_state() == "staged" and DISCOUNT_IMAGE2_PUBLIC_MODEL not in result["image"]:
        result["image"].append(DISCOUNT_IMAGE2_PUBLIC_MODEL)
    if gemini_ddpapi_release_state() == "staged":
        for model in GEMINI_DDPAPI_MODELS:
            if model not in result["image"]:
                result["image"].append(model)
    if gpt_image25_release_state() == "staged":
        for model in GPT_IMAGE25_MODELS:
            if model not in result["image"]:
                result["image"].append(model)
    return result


def active_groups() -> list[str]:
    groups = {"default", "standard", "pro", "code", "internal", KIMI_K3_GROUP, GPT6_ASTRA_GROUP}
    for row in mysql("SELECT DISTINCT `group` FROM users WHERE status = 1 AND `group` <> ''"):
        if row and row[0]:
            groups.add(row[0])
    for row in mysql("SELECT DISTINCT `group` FROM abilities WHERE `group` <> ''"):
        if row and row[0]:
            groups.add(row[0])
    return sorted(groups)


def require_grok46_source_channel_id() -> int:
    rows = mysql(
        "SELECT id, status, CHAR_LENGTH(COALESCE(`key`, '')), COALESCE(base_url, '') "
        "FROM channels WHERE tag = "
        + sql_quote(GROK46_CHANNEL_TAG)
        + " ORDER BY id"
    )
    if len(rows) != 1:
        raise RuntimeError("the managed Grok 4.6 text channel is missing or ambiguous")
    channel_id, _status, key_length, base_url = rows[0]
    if int(key_length or "0") < 20 or not base_url.lower().startswith("https://"):
        raise RuntimeError("the managed Grok 4.6 text channel is incomplete")
    return int(channel_id)


def validate_grok46_media_channel_isolation() -> None:
    for tag, model in GROK46_MEDIA_CHANNEL_MODEL_BY_TAG.items():
        rows = mysql("SELECT COUNT(*) FROM channels WHERE tag = " + sql_quote(tag))
        if (int(rows[0][0]) if rows else 0) > 1:
            raise RuntimeError("multiple channels use a managed Grok 4.6 media tag")
        rows = mysql(
            "SELECT COUNT(*) FROM channels WHERE COALESCE(tag, '') <> "
            + sql_quote(tag)
            + " AND FIND_IN_SET("
            + sql_quote(model)
            + ", COALESCE(models, '')) > 0"
        )
        if (int(rows[0][0]) if rows else 0) > 0:
            raise RuntimeError("a Grok 4.6 public media model is assigned to an unmanaged channel")


def ensure_grok46_media_channels() -> None:
    source_channel_id = require_grok46_source_channel_id()
    validate_grok46_media_channel_isolation()
    channel_specs = (
        (
            GROK46_IMAGE_CHANNEL_TAG,
            1,
            "星人 Grok 4.6 图片",
            GROK46_IMAGE_PUBLIC_MODEL,
            GROK46_IMAGE_UPSTREAM_MODEL,
            "人民币 ¥0.10/张；仅文生图；1K/2K；low/medium",
        ),
        (
            PUBLIC_GROK46_VIDEO_CHANNEL_TAG,
            55,
            "星人 Grok 4.6 视频",
            PUBLIC_GROK46_VIDEO_MODEL,
            UPSTREAM_GROK46_VIDEO_MODEL,
            "人民币 ¥0.10/秒；仅 720P；6/10/15 秒",
        ),
    )
    statements = ["START TRANSACTION;", "SET @now := UNIX_TIMESTAMP();"]
    for tag, channel_type, name, public_model, upstream_model, remark in channel_specs:
        mapping = json.dumps(
            {public_model: upstream_model},
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        statements.extend(
            [
                "SET @grok46_media_channel_id := (SELECT MIN(id) FROM channels WHERE tag = "
                + sql_quote(tag)
                + ");",
                "INSERT INTO channels "
                "(type, `key`, status, name, weight, created_time, test_time, response_time, base_url, models, `group`, model_mapping, priority, auto_ban, tag, remark) "
                "SELECT "
                + ", ".join(
                    [
                        str(channel_type),
                        "source.`key`",
                        "COALESCE(source.status, 2)",
                        sql_quote(name),
                        "100",
                        "@now",
                        "0",
                        "0",
                        "source.base_url",
                        sql_quote(public_model),
                        sql_quote(GROK46_MEDIA_PUBLIC_CHANNEL_GROUPS),
                        sql_quote(mapping),
                        "0",
                        "1",
                        sql_quote(tag),
                        sql_quote(remark),
                    ]
                )
                + " FROM channels AS source WHERE source.id = "
                + str(source_channel_id)
                + " AND @grok46_media_channel_id IS NULL;",
                "SET @grok46_media_channel_id := IFNULL(@grok46_media_channel_id, LAST_INSERT_ID());",
                "UPDATE channels AS media JOIN channels AS source ON source.id = "
                + str(source_channel_id)
                + " SET media.type = "
                + str(channel_type)
                + ", media.`key` = source.`key`, media.name = "
                + sql_quote(name)
                + ", media.weight = 100, media.base_url = source.base_url, media.models = "
                + sql_quote(public_model)
                + ", media.`group` = "
                + sql_quote(GROK46_MEDIA_PUBLIC_CHANNEL_GROUPS)
                + ", media.model_mapping = "
                + sql_quote(mapping)
                + ", media.priority = 0, media.auto_ban = 1, media.tag = "
                + sql_quote(tag)
                + ", media.remark = "
                + sql_quote(remark)
                + " WHERE media.id = @grok46_media_channel_id;",
            ]
        )
    statements.append("COMMIT;")
    mysql_exec("\n".join(statements))


def ensure_grok46_image_model() -> None:
    statements = [
        "START TRANSACTION;",
        "SET @now := UNIX_TIMESTAMP();",
        "SET @grok46_image_model := "
        + sql_quote(GROK46_IMAGE_PUBLIC_MODEL)
        + " COLLATE utf8mb4_unicode_ci;",
        "SET @keep_model_id := (SELECT MIN(id) FROM models WHERE model_name = @grok46_image_model AND deleted_at IS NULL);",
        "SET @keep_model_id := IFNULL(@keep_model_id, (SELECT MIN(id) FROM models WHERE model_name = @grok46_image_model));",
        "INSERT INTO models "
        "(model_name, description, icon, tags, vendor_id, endpoints, status, sync_official, created_time, updated_time, name_rule) "
        "SELECT "
        + ", ".join(
            [
                "@grok46_image_model",
                sql_quote(GROK46_IMAGE_DESCRIPTION),
                sql_quote("Grok"),
                sql_quote("image,grok"),
                "3",
                sql_quote(GROK46_IMAGE_ENDPOINTS),
                "1",
                "0",
                "@now",
                "@now",
                "0",
            ]
        )
        + " WHERE @keep_model_id IS NULL;",
        "SET @keep_model_id := IFNULL(@keep_model_id, LAST_INSERT_ID());",
        "UPDATE models SET description = "
        + sql_quote(GROK46_IMAGE_DESCRIPTION)
        + ", icon = 'Grok', tags = 'image,grok', vendor_id = 3, endpoints = "
        + sql_quote(GROK46_IMAGE_ENDPOINTS)
        + ", status = 1, sync_official = 0, updated_time = @now, deleted_at = NULL, name_rule = 0 WHERE id = @keep_model_id;",
        "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
        "WHERE model_name = @grok46_image_model AND id <> @keep_model_id;",
        "COMMIT;",
    ]
    mysql_exec("\n".join(statements))


def ensure_public_video_models() -> None:
    statements = ["START TRANSACTION;", "SET @now := UNIX_TIMESTAMP();"]
    if DISABLED_PUBLIC_VIDEO_MODELS:
        disabled_models = ", ".join(sql_quote(model) for model in DISABLED_PUBLIC_VIDEO_MODELS)
        statements.append(
            "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
            f"WHERE model_name IN ({disabled_models});"
        )
        statements.append(
            f"UPDATE abilities SET enabled = 0 WHERE model IN ({disabled_models});"
        )
    for model, config in PUBLIC_VIDEO_MODEL_CONFIGS.items():
        description = str(config["description"])
        icon = str(config["icon"])
        tags = str(config["tags"])
        vendor_id = str(int(config["vendor_id"]))
        statements.append(
            "SET @public_video_model := "
            + sql_quote(model)
            + " COLLATE utf8mb4_unicode_ci;"
            "SET @keep_model_id := ("
            "SELECT MIN(id) FROM models WHERE model_name = @public_video_model AND deleted_at IS NULL"
            ");"
            "SET @keep_model_id := IFNULL(@keep_model_id, ("
            "SELECT MIN(id) FROM models WHERE model_name = @public_video_model"
            "));"
            "INSERT INTO models "
            "(model_name, description, icon, tags, vendor_id, endpoints, status, sync_official, created_time, updated_time, name_rule) "
            "SELECT "
            + ", ".join(
                [
                    "@public_video_model",
                    sql_quote(description),
                    sql_quote(icon),
                    sql_quote(tags),
                    vendor_id,
                    sql_quote('{"openai-video":"/v1/videos"}'),
                    "1",
                    "0",
                    "@now",
                    "@now",
                    "0",
                ]
            )
            + " WHERE @keep_model_id IS NULL;"
            "SET @keep_model_id := IFNULL(@keep_model_id, LAST_INSERT_ID());"
            "UPDATE models SET "
            "description = "
            + sql_quote(description)
            + ", icon = "
            + sql_quote(icon)
            + ", tags = "
            + sql_quote(tags)
            + ", vendor_id = "
            + vendor_id
            + ", endpoints = "
            + sql_quote('{"openai-video":"/v1/videos"}')
            + ", status = 1, sync_official = 0, updated_time = @now, deleted_at = NULL, name_rule = 0 "
            "WHERE id = @keep_model_id;"
            "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
            "WHERE model_name = @public_video_model AND id <> @keep_model_id;"
        )
    if DISABLED_PUBLIC_VIDEO_CHANNEL_IDS:
        disabled_channel_ids = ", ".join(str(int(channel_id)) for channel_id in DISABLED_PUBLIC_VIDEO_CHANNEL_IDS)
        statements.append(f"UPDATE channels SET status = 2 WHERE id IN ({disabled_channel_ids});")
        statements.append(f"UPDATE abilities SET enabled = 0 WHERE channel_id IN ({disabled_channel_ids});")
    for selector, selector_value, public_models, model_mapping in PUBLIC_VIDEO_CHANNEL_CONFIGS:
        if selector == "id":
            channel_where = "id = " + str(int(selector_value))
        elif selector == "tag":
            channel_where = "tag = " + sql_quote(selector_value)
        else:
            raise ValueError("unsupported public video channel selector")
        statements.append(
            "UPDATE channels SET status = 1, models = "
            + sql_quote(",".join(public_models))
            + ", model_mapping = "
            + sql_quote(model_mapping)
            + " WHERE "
            + channel_where
            + ";"
        )
    statements.append("COMMIT;")
    mysql_exec("\n".join(statements))


def retire_legacy_discount_image2() -> dict[str, int]:
    retired_models = ", ".join(sql_quote(model) for model in RETIRED_IMAGE_MODELS)
    channel_predicate = " OR ".join(
        "FIND_IN_SET("
        + sql_quote(model)
        + ", COALESCE(models, '')) > 0"
        for model in RETIRED_IMAGE_MODELS
    )
    token_predicate = " OR ".join(
        "FIND_IN_SET("
        + sql_quote(model)
        + ", COALESCE(model_limits, '')) > 0"
        for model in RETIRED_IMAGE_MODELS
    )
    token_rows = mysql(
        "SELECT id, COALESCE(`key`, ''), COALESCE(model_limits, '') FROM tokens "
        "WHERE deleted_at IS NULL AND ("
        + token_predicate
        + ");"
    )
    token_updates: list[tuple[str, str, str]] = []
    for token_id, token_key, raw_limits in token_rows:
        next_limits = sanitize_model_limits(raw_limits)
        if next_limits != raw_limits:
            token_updates.append((token_id, next_limits, token_key))

    pricing_statements: list[str] = []
    for key in (
        "ModelRatio",
        "CompletionRatio",
        "CacheRatio",
        "CreateCacheRatio",
        "ModelPrice",
        "ImageRatio",
    ):
        values = parse_json_option(key)
        sanitized = {
            model: value
            for model, value in values.items()
            if not is_retired_image_model(model)
        }
        if sanitized != values:
            pricing_statements.append(json_option_upsert_statement(key, sanitized))
    for key in ("billing_setting.billing_mode", "billing_setting.billing_expr"):
        values = parse_json_string_option(key)
        sanitized = {
            model: value
            for model, value in values.items()
            if not is_retired_image_model(model)
        }
        if sanitized != values:
            pricing_statements.append(json_option_upsert_statement(key, sanitized))

    statements = [
        "START TRANSACTION;",
        "UPDATE channels SET status = 2, priority = 0, weight = 0 WHERE "
        + channel_predicate
        + ";",
        "UPDATE abilities SET enabled = 0 WHERE model IN ("
        + retired_models
        + ") OR channel_id IN (SELECT id FROM channels WHERE "
        + channel_predicate
        + ");",
        "UPDATE models SET status = 0 WHERE model_name IN ("
        + retired_models
        + ");",
        *pricing_statements,
    ]
    for token_id, next_limits, _token_key in token_updates:
        statements.append(
            "UPDATE tokens SET model_limits = "
            + sql_quote(next_limits)
            + " WHERE id = "
            + sql_quote(token_id)
            + ";"
        )
    statements.append("COMMIT;")
    caches_deleted = commit_token_updates(statements, [token_key for _token_id, _next_limits, token_key in token_updates])
    return {
        "channels_disabled": len(
            mysql("SELECT id FROM channels WHERE status = 2 AND (" + channel_predicate + ");")
        ),
        "models_disabled": len(
            mysql("SELECT id FROM models WHERE status = 0 AND model_name IN (" + retired_models + ");")
        ),
        "abilities_disabled": len(
            mysql(
                "SELECT channel_id FROM abilities WHERE enabled = 0 AND (model IN ("
                + retired_models
                + ") OR channel_id IN (SELECT id FROM channels WHERE "
                + channel_predicate
                + "));"
            )
        ),
        "tokens_rewritten": len(token_updates),
        "token_caches_deleted": caches_deleted,
        "pricing_options_sanitized": len(pricing_statements),
    }


def ensure_discount_image2_backing_model() -> None:
    statements = [
        "START TRANSACTION;",
        "SET @now := UNIX_TIMESTAMP();",
        "SET @discount_image2_model := "
        + sql_quote(INTERNAL_DISCOUNT_IMAGE2_MODEL)
        + " COLLATE utf8mb4_unicode_ci;",
        "SET @keep_model_id := ("
        "SELECT MIN(id) FROM models WHERE model_name = @discount_image2_model AND deleted_at IS NULL"
        ");",
        "SET @keep_model_id := IFNULL(@keep_model_id, ("
        "SELECT MIN(id) FROM models WHERE model_name = @discount_image2_model"
        "));",
        "INSERT INTO models "
        "(model_name, description, icon, tags, vendor_id, endpoints, status, sync_official, created_time, updated_time, name_rule) "
        "SELECT "
        + ", ".join(
            [
                "@discount_image2_model",
                sql_quote(DISCOUNT_IMAGE2_DESCRIPTION),
                sql_quote("OpenAI"),
                sql_quote(DISCOUNT_IMAGE2_TAGS),
                "1",
                sql_quote(DISCOUNT_IMAGE2_ENDPOINTS),
                "1",
                "0",
                "@now",
                "@now",
                "0",
            ]
        )
        + " WHERE @keep_model_id IS NULL;",
        "SET @keep_model_id := IFNULL(@keep_model_id, LAST_INSERT_ID());",
        "UPDATE models SET description = "
        + sql_quote(DISCOUNT_IMAGE2_DESCRIPTION)
        + ", icon = "
        + sql_quote("OpenAI")
        + ", tags = "
        + sql_quote(DISCOUNT_IMAGE2_TAGS)
        + ", vendor_id = 1, endpoints = "
        + sql_quote(DISCOUNT_IMAGE2_ENDPOINTS)
        + ", status = 1, sync_official = 0, updated_time = @now, deleted_at = NULL, name_rule = 0 "
        "WHERE id = @keep_model_id;",
        "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
        "WHERE model_name = @discount_image2_model AND id <> @keep_model_id;",
        "COMMIT;",
    ]
    mysql_exec("\n".join(statements))


def ensure_discount_image2_primary_and_fallback_channels() -> None:
    """Keep the verified three-channel order without touching credentials."""
    mapping = json.dumps({INTERNAL_DISCOUNT_IMAGE2_MODEL: RAW_GPT_IMAGE2_MODEL}, separators=(",", ":"))
    statements = [
        "START TRANSACTION;",
        "UPDATE channels SET priority = "
        + str(DISCOUNT_IMAGE2_CHANNEL_PRIORITIES[DISCOUNT_IMAGE2_PRIMARY_CHANNEL_TAG])
        + ", weight = 100, models = "
        + sql_quote(INTERNAL_DISCOUNT_IMAGE2_MODEL)
        + ", model_mapping = "
        + sql_quote(mapping)
        + ", remark = "
        + sql_quote(DISCOUNT_IMAGE2_CHANNEL_REMARK)
        + " WHERE tag = "
        + sql_quote(DISCOUNT_IMAGE2_PRIMARY_CHANNEL_TAG)
        + ";",
        "UPDATE channels SET priority = "
        + str(DISCOUNT_IMAGE2_CHANNEL_PRIORITIES[DISCOUNT_IMAGE2_DDPAPI_CHANNEL_TAG])
        + ", weight = 100, models = "
        + sql_quote(INTERNAL_DISCOUNT_IMAGE2_MODEL)
        + ", `group` = "
        + sql_quote(DISCOUNT_IMAGE2_PUBLIC_CHANNEL_GROUPS)
        + ", model_mapping = "
        + sql_quote(mapping)
        + ", remark = "
        + sql_quote(DISCOUNT_IMAGE2_CHANNEL_REMARK)
        + " WHERE tag = "
        + sql_quote(DISCOUNT_IMAGE2_DDPAPI_CHANNEL_TAG)
        + ";",
        "UPDATE channels SET priority = "
        + str(DISCOUNT_IMAGE2_CHANNEL_PRIORITIES[DISCOUNT_IMAGE2_GEEK2API_CHANNEL_TAG])
        + ", weight = 100, models = "
        + sql_quote(INTERNAL_DISCOUNT_IMAGE2_MODEL)
        + ", `group` = "
        + sql_quote(DISCOUNT_IMAGE2_PUBLIC_CHANNEL_GROUPS)
        + ", model_mapping = "
        + sql_quote(mapping)
        + ", remark = "
        + sql_quote(DISCOUNT_IMAGE2_CHANNEL_REMARK)
        + " WHERE tag = "
        + sql_quote(DISCOUNT_IMAGE2_GEEK2API_CHANNEL_TAG)
        + ";",
        "COMMIT;",
    ]
    mysql_exec("\n".join(statements))


def ensure_stable_image2_backing_model() -> None:
    statements = [
        "START TRANSACTION;",
        "SET @now := UNIX_TIMESTAMP();",
        "SET @stable_image2_model := "
        + sql_quote(INTERNAL_STABLE_IMAGE2_MODEL)
        + " COLLATE utf8mb4_unicode_ci;",
        "SET @keep_model_id := ("
        "SELECT MIN(id) FROM models WHERE model_name = @stable_image2_model AND deleted_at IS NULL"
        ");",
        "SET @keep_model_id := IFNULL(@keep_model_id, ("
        "SELECT MIN(id) FROM models WHERE model_name = @stable_image2_model"
        "));",
        "INSERT INTO models "
        "(model_name, description, icon, tags, vendor_id, endpoints, status, sync_official, created_time, updated_time, name_rule) "
        "SELECT "
        + ", ".join(
            [
                "@stable_image2_model",
                sql_quote(STABLE_IMAGE2_DESCRIPTION),
                sql_quote("OpenAI"),
                sql_quote(STABLE_IMAGE2_TAGS),
                "1",
                sql_quote(STABLE_IMAGE2_ENDPOINTS),
                "1",
                "0",
                "@now",
                "@now",
                "0",
            ]
        )
        + " WHERE @keep_model_id IS NULL;",
        "SET @keep_model_id := IFNULL(@keep_model_id, LAST_INSERT_ID());",
        "UPDATE models SET description = "
        + sql_quote(STABLE_IMAGE2_DESCRIPTION)
        + ", icon = "
        + sql_quote("OpenAI")
        + ", tags = "
        + sql_quote(STABLE_IMAGE2_TAGS)
        + ", vendor_id = 1, endpoints = "
        + sql_quote(STABLE_IMAGE2_ENDPOINTS)
        + ", status = 1, sync_official = 0, updated_time = @now, deleted_at = NULL, name_rule = 0 "
        "WHERE id = @keep_model_id;",
        "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
        "WHERE model_name = @stable_image2_model AND id <> @keep_model_id;",
        "COMMIT;",
    ]
    mysql_exec("\n".join(statements))


def ensure_stable_image2_channel_order() -> None:
    """Keep the stable Image 2 primary/fallback ordering without touching credentials."""
    mapping = json.dumps({INTERNAL_STABLE_IMAGE2_MODEL: RAW_GPT_IMAGE2_MODEL}, separators=(",", ":"))
    statements = [
        "START TRANSACTION;",
        "UPDATE channels SET priority = "
        + str(STABLE_IMAGE2_CHANNEL_PRIORITIES[STABLE_IMAGE2_PRIMARY_CHANNEL_TAG])
        + ", weight = 100, models = "
        + sql_quote(INTERNAL_STABLE_IMAGE2_MODEL)
        + ", `group` = "
        + sql_quote(STABLE_IMAGE2_PUBLIC_CHANNEL_GROUPS)
        + ", model_mapping = "
        + sql_quote(mapping)
        + ", remark = "
        + sql_quote(STABLE_IMAGE2_CHANNEL_REMARK)
        + " WHERE tag = "
        + sql_quote(STABLE_IMAGE2_PRIMARY_CHANNEL_TAG)
        + ";",
        # A fallback that was explicitly offlined after a failed probe must
        # remain offlined across periodic permission syncs. Operators re-enable
        # it deliberately through the channel configuration flow.
        "UPDATE channels SET priority = "
        + str(STABLE_IMAGE2_CHANNEL_PRIORITIES[STABLE_IMAGE2_ENTERPRISE_FALLBACK_CHANNEL_TAG])
        + ", weight = 100, models = "
        + sql_quote(INTERNAL_STABLE_IMAGE2_MODEL)
        + ", `group` = "
        + sql_quote(STABLE_IMAGE2_PUBLIC_CHANNEL_GROUPS)
        + ", model_mapping = "
        + sql_quote(mapping)
        + ", remark = "
        + sql_quote(STABLE_IMAGE2_ENTERPRISE_FALLBACK_REMARK)
        + " WHERE tag = "
        + sql_quote(STABLE_IMAGE2_ENTERPRISE_FALLBACK_CHANNEL_TAG)
        + ";",
        "COMMIT;",
    ]
    mysql_exec("\n".join(statements))


def ensure_gemini_ddpapi_image_models() -> None:
    statements = ["START TRANSACTION;", "SET @now := UNIX_TIMESTAMP();"]
    for model, config in GEMINI_DDPAPI_MODEL_CONFIGS.items():
        model_literal = sql_quote(model)
        statements.extend(
            [
                "SET @gemini_image_model := " + model_literal + " COLLATE utf8mb4_unicode_ci;",
                "SET @keep_model_id := (SELECT MIN(id) FROM models WHERE model_name = @gemini_image_model AND deleted_at IS NULL);",
                "SET @keep_model_id := IFNULL(@keep_model_id, (SELECT MIN(id) FROM models WHERE model_name = @gemini_image_model));",
                "INSERT INTO models "
                "(model_name, description, icon, tags, vendor_id, endpoints, status, sync_official, created_time, updated_time, name_rule) SELECT "
                + ", ".join(
                    [
                        "@gemini_image_model",
                        sql_quote(str(config["description"])),
                        sql_quote("Gemini.Color"),
                        sql_quote("image,gemini"),
                        "6",
                        sql_quote(GEMINI_DDPAPI_ENDPOINTS),
                        "1",
                        "0",
                        "@now",
                        "@now",
                        "0",
                    ]
                )
                + " WHERE @keep_model_id IS NULL;",
                "SET @keep_model_id := IFNULL(@keep_model_id, LAST_INSERT_ID());",
                "UPDATE models SET description = "
                + sql_quote(str(config["description"]))
                + ", icon = 'Gemini.Color', tags = 'image,gemini', vendor_id = 6, endpoints = "
                + sql_quote(GEMINI_DDPAPI_ENDPOINTS)
                + ", status = 1, sync_official = 0, updated_time = @now, deleted_at = NULL, name_rule = 0 WHERE id = @keep_model_id;",
                "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
                "WHERE model_name = @gemini_image_model AND id <> @keep_model_id;",
            ]
        )
    statements.append("COMMIT;")
    mysql_exec("\n".join(statements))


def ensure_gpt_image25_models() -> None:
    statements = ["START TRANSACTION;", "SET @now := UNIX_TIMESTAMP();"]
    for model, config in GPT_IMAGE25_MODEL_CONFIGS.items():
        model_literal = sql_quote(model)
        statements.extend(
            [
                "SET @gpt_image25_model := " + model_literal + " COLLATE utf8mb4_unicode_ci;",
                "SET @keep_model_id := (SELECT MIN(id) FROM models WHERE model_name = @gpt_image25_model AND deleted_at IS NULL);",
                "SET @keep_model_id := IFNULL(@keep_model_id, (SELECT MIN(id) FROM models WHERE model_name = @gpt_image25_model));",
                "INSERT INTO models "
                "(model_name, description, icon, tags, vendor_id, endpoints, status, sync_official, created_time, updated_time, name_rule) SELECT "
                + ", ".join(
                    [
                        "@gpt_image25_model",
                        sql_quote(str(config["description"])),
                        sql_quote("OpenAI"),
                        sql_quote("image,openai"),
                        "1",
                        sql_quote(GPT_IMAGE25_ENDPOINTS),
                        "1",
                        "0",
                        "@now",
                        "@now",
                        "0",
                    ]
                )
                + " WHERE @keep_model_id IS NULL;",
                "SET @keep_model_id := IFNULL(@keep_model_id, LAST_INSERT_ID());",
                "UPDATE models SET description = "
                + sql_quote(str(config["description"]))
                + ", icon = 'OpenAI', tags = 'image,openai', vendor_id = 1, endpoints = "
                + sql_quote(GPT_IMAGE25_ENDPOINTS)
                + ", status = 1, sync_official = 0, updated_time = @now, deleted_at = NULL, name_rule = 0 WHERE id = @keep_model_id;",
                "UPDATE models SET status = 0, deleted_at = COALESCE(deleted_at, DATE_ADD(FROM_UNIXTIME(@now), INTERVAL id SECOND)) "
                "WHERE model_name = @gpt_image25_model AND id <> @keep_model_id;",
            ]
        )
    statements.append("COMMIT;")
    mysql_exec("\n".join(statements))


def upscale_pricing_config(raw: str | None = None) -> dict:
    try:
        config = json.loads((option_value("UpscalePricingCNY") if raw is None else raw) or "{}")
    except (ValueError, TypeError):
        return {}
    if not isinstance(config, dict):
        return {}
    mode = config.get("mode")
    if mode not in {"per_credit", "per_credit_by_scale"}:
        return {}
    try:
        units = {scale: Decimal(str(config.get("per_credit_cny") if mode == "per_credit" else config.get("per_credit_cny_by_scale", {}).get(str(scale)))) for scale in (2, 4, 8, 16)}
    except (ValueError, TypeError, ArithmeticError):
        return {}
    if any(not unit.is_finite() or unit <= 0 for unit in units.values()):
        return {}
    return {**config, "units": units}


def ensure_upscale_models() -> dict[str, int]:
    config = upscale_pricing_config()
    if not config:
        return {"models_published": 0}
    units = config["units"]
    examples = "; ".join(f"{scale}倍（{500 if scale == 16 else 1000}×{500 if scale == 16 else 1000}）：¥{units[scale] * credits:.3f}" for scale, credits in ((2, 90), (4, 360), (8, 1440), (16, 1530)))
    statements = ["START TRANSACTION;", "SET @now := UNIX_TIMESTAMP();"]
    for name, spec in UPSCALE_MODEL_CONFIGS.items():
        description = spec["description"] + " 按原图像素与倍数累计积分计费，提交前显示人民币费用；" + examples + "。受理后失败可能收费不退。"
        literal = sql_quote(name)
        statements.extend([
            "SET @upscale_model := " + literal + " COLLATE utf8mb4_unicode_ci;",
            "SET @upscale_id := (SELECT MIN(id) FROM models WHERE model_name = @upscale_model);",
            "INSERT INTO models (model_name,description,icon,tags,vendor_id,endpoints,status,sync_official,created_time,updated_time,name_rule) SELECT " + ",".join([literal, sql_quote(description), "'Image'", "'image,upscale'", "0", sql_quote(UPSCALE_ENDPOINTS), "1", "0", "@now", "@now", "0"]) + " WHERE @upscale_id IS NULL;",
            "SET @upscale_id := IFNULL(@upscale_id,LAST_INSERT_ID());",
            "UPDATE models SET description=" + sql_quote(description) + ",icon='Image',tags='image,upscale',vendor_id=0,endpoints=" + sql_quote(UPSCALE_ENDPOINTS) + ",status=1,sync_official=0,updated_time=@now,deleted_at=NULL WHERE id=@upscale_id;",
            "UPDATE models SET status=0,deleted_at=COALESCE(deleted_at,DATE_ADD(FROM_UNIXTIME(@now),INTERVAL id SECOND)) WHERE model_name=@upscale_model AND id<>@upscale_id;",
        ])
    statements.append("COMMIT;")
    mysql_exec("\n".join(statements))
    return {"models_published": len(UPSCALE_MODELS)}


def sync_public_image_pricing() -> None:
    model_ratios = parse_json_option("ModelRatio")
    completion_ratios = parse_json_option("CompletionRatio")
    model_prices = parse_json_option("ModelPrice")
    exchange_rate = usd_exchange_rate()
    upscale = upscale_pricing_config()
    if upscale:
        for name in UPSCALE_MODELS:
            # Compatibility field is the smallest 2x job. Public UI labels this
            # model as pixel-priced; actual tasks use the authoritative estimator.
            model_prices[name] = decimal_to_float(Decimal(90) * upscale["units"][2] / exchange_rate)
            model_ratios.pop(name, None)
            completion_ratios.pop(name, None)

    model_prices[DISCOUNT_IMAGE2_PUBLIC_MODEL] = decimal_to_float(
        DISCOUNT_IMAGE2_BASE_PRICE_CNY / exchange_rate
    )
    model_ratios.pop(DISCOUNT_IMAGE2_PUBLIC_MODEL, None)
    completion_ratios.pop(DISCOUNT_IMAGE2_PUBLIC_MODEL, None)

    model_prices[STABLE_IMAGE2_PUBLIC_MODEL] = decimal_to_float(
        STABLE_IMAGE2_PRICE_CNY / exchange_rate
    )
    model_ratios.pop(STABLE_IMAGE2_PUBLIC_MODEL, None)
    completion_ratios.pop(STABLE_IMAGE2_PUBLIC_MODEL, None)

    model_prices[GROK_IMAGE_MODEL] = decimal_to_float(
        GROK_IMAGE_PRICE_CNY / exchange_rate
    )
    model_ratios.pop(GROK_IMAGE_MODEL, None)
    completion_ratios.pop(GROK_IMAGE_MODEL, None)

    model_prices[GROK46_IMAGE_PUBLIC_MODEL] = decimal_to_float(
        GROK46_IMAGE_PRICE_CNY / exchange_rate
    )
    model_ratios.pop(GROK46_IMAGE_PUBLIC_MODEL, None)
    completion_ratios.pop(GROK46_IMAGE_PUBLIC_MODEL, None)

    for model, config in GEMINI_DDPAPI_MODEL_CONFIGS.items():
        price_cny = config["price_cny"]
        if not isinstance(price_cny, Decimal):
            raise TypeError("Gemini image price must be Decimal")
        model_prices[model] = decimal_to_float(price_cny / exchange_rate)
        model_ratios.pop(model, None)
        completion_ratios.pop(model, None)

    for model, config in GPT_IMAGE25_MODEL_CONFIGS.items():
        price_cny = config["price_cny"]
        if not isinstance(price_cny, Decimal):
            raise TypeError("GPT Image 2.5 price must be Decimal")
        model_prices[model] = decimal_to_float(price_cny / exchange_rate)
        model_ratios.pop(model, None)
        completion_ratios.pop(model, None)

    if banana3_special_channel_state()[1] == "published":
        model_prices[BANANA3_SPECIAL_MODEL] = decimal_to_float(BANANA3_SPECIAL_PRICE / exchange_rate)
    else:
        model_prices.pop(BANANA3_SPECIAL_MODEL, None)
    model_ratios.pop(BANANA3_SPECIAL_MODEL, None)
    completion_ratios.pop(BANANA3_SPECIAL_MODEL, None)
    if banana3_channel_state()[1] in {"staged", "published"}:
        model_prices[BANANA3_MODEL] = decimal_to_float(BANANA3_OUTPUT_CNY["1K"] / exchange_rate)
        model_ratios.pop(BANANA3_MODEL, None)
        completion_ratios.pop(BANANA3_MODEL, None)
    if flux31_channel_state()[1] in {"staged", "published"}:
        model_prices[FLUX31_MODEL] = decimal_to_float(FLUX31_PRICE_CNY / exchange_rate)
        model_ratios.pop(FLUX31_MODEL, None)
        completion_ratios.pop(FLUX31_MODEL, None)

    special_image_state = quna_image_channel_state()[1]
    for model in quna_image.MODELS:
        model_ratios.pop(model, None)
        completion_ratios.pop(model, None)
        if special_image_state in {"staged", "published"} or (special_image_state == "drifted" and model in model_prices):
            model_prices[model] = decimal_to_float(quna_image.PRICE_CNY / exchange_rate)
        else:
            model_prices.pop(model, None)

    upsert_json_option("ModelRatio", model_ratios)
    upsert_json_option("CompletionRatio", completion_ratios)
    upsert_json_option("ModelPrice", model_prices)


def sync_grok_image_metadata() -> None:
    mysql_exec(
        "UPDATE models SET description = "
        + sql_quote(GROK_IMAGE_DESCRIPTION)
        + ", endpoints = "
        + sql_quote(GROK_IMAGE_ENDPOINTS)
        + ", updated_time = UNIX_TIMESTAMP() WHERE deleted_at IS NULL AND model_name = "
        + sql_quote(GROK_IMAGE_MODEL)
        + ";"
    )


def sync_tokens(
    profiles: dict[str, list[str]],
    routable_by_group: dict[str, set[str]] | None = None,
) -> dict[str, int]:
    expected_models_by_name: dict[str, str] = {}
    expected_groups_by_name: dict[str, str] = {}
    for profile, names in TOKEN_PROFILES.items():
        profile_models = sanitize_token_models(profiles[profile])
        if profile == "claude":
            profile_models = claude_token_models_for_group(profile_models, CLAUDE_PRODUCT_GROUP)
        models = ",".join(profile_models)
        for name in names:
            expected_models_by_name[name] = models
            if profile == "claude":
                expected_groups_by_name[name] = CLAUDE_PRODUCT_GROUP
    # This profile has an independent model-specific Claude route alongside its GPT group chain.
    expected_models_by_name[CODEX_AUTO_TOKEN_NAME] = ",".join(profiles["codex"])
    managed_names = tuple(expected_models_by_name)
    image_name = TOKEN_PROFILES["image"][0]
    image_join = canonical_image_token_join()
    video_name = TOKEN_PROFILES["video"][0]
    video_join = canonical_media_token_join("video")
    token_rows = mysql(
        "SELECT tokens.id, COALESCE(`key`, ''), name, COALESCE(model_limits, ''), "
        f"COALESCE(model_limits_enabled, 0), COALESCE(`group`, '') FROM tokens LEFT {image_join} LEFT {video_join} "
        "WHERE deleted_at IS NULL AND name IN ("
        + ", ".join(sql_quote(name) for name in managed_names)
        + f") AND (name <> {sql_quote(image_name)} OR canonical_image_tokens.id IS NOT NULL) "
        + f"AND (name <> {sql_quote(video_name)} OR canonical_video_tokens.id IS NOT NULL);"
    )
    codex_claude_models = [
        model for model in active_codex_claude_models(routable_by_group or {})
        if model in profiles["claude"]
    ]
    token_updates: list[tuple[str, str, str, str | None, str, str]] = []
    for token_id, token_key, name, raw_limits, raw_enabled, raw_group in token_rows:
        expected_models = expected_models_by_name.get(name)
        if expected_models is None:
            continue
        if name == CODEX_AUTO_TOKEN_NAME or name in TOKEN_PROFILES["codex"]:
            candidates = (
                [*SPECIAL_TEXT_ALLOWED_MODELS, *GPT6_RECENT_MODELS, *(m for m in profiles["codex"] if m in ZWACA_GEMINI_MODELS)]
                if raw_group == SPECIAL_TEXT_GROUP
                else profiles["codex"]
            )
            scoped_models = routable_codex_models_for_group_chain(
                raw_group,
                candidates,
                routable_by_group,
            )
            if routable_by_group is not None and not scoped_models:
                raise RuntimeError(f"no routable Codex models for managed system token group {raw_group or 'default'}")
            if name == CODEX_AUTO_TOKEN_NAME:
                scoped_models.extend(codex_claude_models)
            expected_models = ",".join(scoped_models)
        expected_group = expected_groups_by_name.get(name)
        if raw_limits != expected_models or raw_enabled != "1" or (expected_group is not None and raw_group != expected_group):
            token_updates.append((token_id, token_key, expected_models, expected_group, name, raw_group))

    statements = ["START TRANSACTION;"]
    for token_id, _token_key, expected_models, expected_group, name, raw_group in token_updates:
        group_sql = ""
        if expected_group is not None:
            group_sql = ", `group` = " + sql_quote(expected_group) + ", cross_group_retry = 0"
        media_join = {image_name: image_join, video_name: video_join}.get(name)
        update_target = f"tokens {media_join}" if media_join else "tokens"
        id_column = "tokens.id" if media_join else "id"
        statements.append(
            f"UPDATE {update_target} SET model_limits_enabled = 1, model_limits = "
            + sql_quote(expected_models)
            + group_sql
            + f" WHERE {id_column} = "
            + sql_quote(token_id)
            + " AND deleted_at IS NULL AND BINARY name = BINARY " + sql_quote(name)
            + " AND COALESCE(`group`, '') = " + sql_quote(raw_group)
            + ";"
        )
    statements.append("COMMIT;")
    caches_deleted = commit_token_updates(statements, [row[1] for row in token_updates])
    return {"tokens_rewritten": len(token_updates), "token_caches_deleted": caches_deleted}


def sync_user_codex_tokens(
    profiles: dict[str, list[str]] | None = None,
    routable_by_group: dict[str, set[str]] | None = None,
) -> dict[str, int]:
    names = TOKEN_PROFILES["codex"]
    required_models = profiles["codex"] if profiles and profiles.get("codex") else [m for m in CODEX_ALLOWED_MODELS if m not in ZWACA_GEMINI_MODELS]
    name_predicates = [
        "name IN (" + ", ".join(sql_quote(name) for name in names) + ")",
        *[
            "name LIKE " + sql_quote(prefix + "%")
            for prefix in USER_CODEX_TOKEN_NAME_PREFIXES
        ],
    ]
    token_rows = mysql(
        "SELECT id, COALESCE(`key`, ''), COALESCE(model_limits, ''), COALESCE(model_limits_enabled, 0), COALESCE(`group`, '') FROM tokens "
        "WHERE deleted_at IS NULL "
        "AND (" + " OR ".join(name_predicates) + ") "
        "AND user_id <> "
        + str(ADMIN_SYSTEM_TOKEN_USER_ID)
        + ";"
    )
    token_updates: list[tuple[str, str, str]] = []
    for token_id, token_key, raw_limits, raw_enabled, raw_group in token_rows:
        candidates = required_models
        if raw_group == SPECIAL_TEXT_GROUP:
            candidates = [
                *SPECIAL_TEXT_ALLOWED_MODELS, *GPT6_RECENT_MODELS,
                *(model for model in required_models if model in ZWACA_GEMINI_MODELS),
            ]
        if routable_by_group is not None:
            candidates = [
                model for model in candidates if model not in CONTROLLED_CODEX_MODEL_ALIASES
            ]
        scoped_models = routable_codex_models_for_group_chain(
            raw_group,
            candidates,
            routable_by_group,
        )
        if routable_by_group is not None and not scoped_models:
            raise RuntimeError(f"no routable Codex models for managed user token group {raw_group or 'default'}")
        next_limits = (
            reconcile_codex_model_limits(raw_limits, scoped_models)
            if routable_by_group is not None
            else ",".join((*SPECIAL_TEXT_ALLOWED_MODELS, *GPT6_RECENT_MODELS))
            if raw_group == SPECIAL_TEXT_GROUP
            else ensure_codex_image_model_limits(raw_limits, required_models)
        )
        if next_limits != raw_limits or raw_enabled != "1":
            token_updates.append((token_id, next_limits, token_key))

    statements = ["START TRANSACTION;"]
    for token_id, next_limits, _token_key in token_updates:
        statements.append(
            "UPDATE tokens SET model_limits_enabled = 1, model_limits = "
            + sql_quote(next_limits)
            + " WHERE id = "
            + sql_quote(token_id)
            + ";"
        )
    statements.append("COMMIT;")
    caches_deleted = commit_token_updates(statements, [token_key for _token_id, _next_limits, token_key in token_updates])
    return {"tokens_rewritten": len(token_updates), "token_caches_deleted": caches_deleted}


def append_model_limit(raw_limits: str, model: str) -> str:
    models = [item.strip() for item in raw_limits.split(",") if item.strip()]
    if model in models:
        return raw_limits
    separator = "" if not raw_limits or raw_limits.endswith(",") else ","
    return raw_limits + separator + model


def sync_astra_access_for_target_user_tokens(
    routable_by_group: dict[str, set[str]] | None = None,
    *, models: tuple[str, ...] | None = None, include_admin: bool = False,
) -> dict[str, int]:
    """Grant managed GPT-6 models to restricted user keys in supported groups."""
    normalized_group = "REPLACE(COALESCE(`group`, ''), ' ', '')"
    group_predicate = " OR ".join(
        "FIND_IN_SET(" + sql_quote(group) + ", " + normalized_group + ") > 0"
        for group in (*GPT6_ASTRA_USER_ACCESS_GROUPS, "special")
    )
    excluded_names_sql = ", ".join(sql_quote(name) for name in GPT6_ASTRA_EXCLUDED_TOKEN_NAMES)
    token_rows = mysql(
        "SELECT id, COALESCE(`key`, ''), COALESCE(model_limits, ''), COALESCE(`group`, '') FROM tokens "
        "WHERE deleted_at IS NULL AND status = 1 AND model_limits_enabled = 1 "
        + ("" if include_admin else "AND user_id <> " + str(ADMIN_SYSTEM_TOKEN_USER_ID) + " ")
        + "AND ("
        + group_predicate + " OR " + normalized_group + " = ''"
        + ") AND COALESCE(name, '') NOT IN ("
        + excluded_names_sql
        + ");"
    )
    token_updates: list[tuple[str, str, str]] = []
    for token_id, token_key, raw_limits, raw_group in token_rows:
        next_limits = raw_limits
        access_models = (list(models) if models is not None else
                         list(GPT6_RECENT_MODELS) if set(raw_group.replace(" ", "").split(",")) == {"special"} else
                         [GPT6_ASTRA_MODEL, GPT6_SOL_MODEL, GPT61_SOL_MODEL, *GPT6_RECENT_MODELS])
        routable = set(
            routable_codex_models_for_group_chain(
                raw_group,
                access_models,
                routable_by_group,
            )
        )
        for model in access_models:
            if routable_by_group is None or model in routable:
                next_limits = append_model_limit(next_limits, model)
            else:
                next_limits = ",".join(
                    item.strip()
                    for item in next_limits.split(",")
                    if item.strip() and item.strip() != model
                )
        if next_limits != raw_limits:
            token_updates.append((token_id, next_limits, token_key))

    statements = ["START TRANSACTION;"]
    for token_id, next_limits, _token_key in token_updates:
        statements.append(
            "UPDATE tokens SET model_limits = "
            + sql_quote(next_limits)
            + " WHERE id = "
            + sql_quote(token_id)
            + ";"
        )
    statements.append("COMMIT;")
    caches_deleted = commit_token_updates(statements, [token_key for _token_id, _next_limits, token_key in token_updates])
    return {"tokens_rewritten": len(token_updates), "token_caches_deleted": caches_deleted}


def sync_controlled_codex_alias_tokens(
    routable_by_group: dict[str, set[str]] | None = None,
) -> dict[str, int]:
    token_rows = mysql(
        "SELECT id, COALESCE(`key`, ''), COALESCE(model_limits, ''), COALESCE(`group`, '') FROM tokens "
        "WHERE deleted_at IS NULL AND status = 1 AND model_limits_enabled = 1 "
        "AND (FIND_IN_SET("
        + sql_quote(CODEX_AUTO_REVIEW_BACKING_MODEL)
        + ", REPLACE(COALESCE(model_limits, ''), ' ', '')) > 0"
        " OR FIND_IN_SET("
        + sql_quote(CODEX_AUTO_REVIEW_MODEL)
        + ", REPLACE(COALESCE(model_limits, ''), ' ', '')) > 0);"
    )
    token_updates: list[tuple[str, str, str, str]] = []
    for token_id, token_key, raw_limits, raw_group in token_rows:
        alias_is_routable = CODEX_AUTO_REVIEW_MODEL in routable_codex_models_for_group_chain(
            raw_group,
            [CODEX_AUTO_REVIEW_MODEL],
            routable_by_group,
        )
        if routable_by_group is None or alias_is_routable:
            next_limits = append_model_limit(raw_limits, CODEX_AUTO_REVIEW_MODEL)
        else:
            next_limits = ",".join(
                item.strip()
                for item in raw_limits.split(",")
                if item.strip() and item.strip() != CODEX_AUTO_REVIEW_MODEL
            )
        if next_limits != raw_limits:
            token_updates.append((token_id, raw_limits, next_limits, token_key))

    statements = ["START TRANSACTION;"]
    for token_id, raw_limits, next_limits, _token_key in token_updates:
        statements.append(
            "UPDATE tokens SET model_limits = "
            + sql_quote(next_limits)
            + " WHERE id = "
            + sql_quote(token_id)
            + " AND status = 1 AND model_limits_enabled = 1 AND (FIND_IN_SET("
            + sql_quote(CODEX_AUTO_REVIEW_BACKING_MODEL)
            + ", REPLACE(COALESCE(model_limits, ''), ' ', '')) > 0"
            + " OR FIND_IN_SET("
            + sql_quote(CODEX_AUTO_REVIEW_MODEL)
            + ", REPLACE(COALESCE(model_limits, ''), ' ', '')) > 0)"
            + " AND BINARY COALESCE(model_limits, '') = BINARY "
            + sql_quote(raw_limits)
            + ";"
        )
    statements.append("COMMIT;")
    caches_deleted = commit_token_updates(statements, [token_key for _token_id, _raw_limits, _next_limits, token_key in token_updates])
    return {"tokens_rewritten": len(token_updates), "token_caches_deleted": caches_deleted}


def claude_token_models_for_group(available_models: list[str], group: str) -> list[str]:
    available = set(sanitize_token_models(available_models))
    allowed = CLAUDE_TOKEN_MODELS_BY_GROUP.get(group, CLAUDE_EXTERNAL_MODELS)
    return [model for model in allowed if model in available]


def sync_user_claude_tokens(profiles: dict[str, list[str]]) -> dict[str, int]:
    available_models = sanitize_token_models(profiles["claude"])
    token_rows = mysql(
        "SELECT id, COALESCE(`key`, ''), COALESCE(model_limits, ''), COALESCE(model_limits_enabled, 0), "
        "COALESCE(`group`, ''), COALESCE(cross_group_retry, 0) FROM tokens "
        "WHERE deleted_at IS NULL AND LOWER(TRIM(COALESCE(name, ''))) = "
        + sql_quote(CLAUDE_USER_TOKEN_NAME)
        + ";"
    )
    token_updates: list[tuple[str, str, str, str]] = []
    for token_id, token_key, raw_limits, raw_enabled, raw_group, raw_cross_group_retry in token_rows:
        next_group = CLAUDE_PRODUCT_GROUP
        claude_models = ",".join(claude_token_models_for_group(available_models, next_group))
        if (
            raw_limits != claude_models
            or raw_enabled != "1"
            or raw_group != next_group
            or raw_cross_group_retry != "0"
        ):
            token_updates.append((token_id, token_key, claude_models, next_group))

    statements = ["START TRANSACTION;"]
    for token_id, _token_key, claude_models, next_group in token_updates:
        statements.append(
            "UPDATE tokens SET model_limits_enabled = 1, model_limits = "
            + sql_quote(claude_models)
            + ", `group` = "
            + sql_quote(next_group)
            + ", cross_group_retry = 0"
            + " WHERE id = "
            + sql_quote(token_id)
            + ";"
        )
    statements.append("COMMIT;")
    caches_deleted = commit_token_updates(statements, [token_key for _token_id, token_key, _models, _group in token_updates])
    return {"tokens_rewritten": len(token_updates), "token_caches_deleted": caches_deleted}


def sync_user_video_tokens(profiles: dict[str, list[str]]) -> dict[str, int]:
    return sync_user_media_tokens(profiles, "video")


def sync_user_image_tokens(profiles: dict[str, list[str]]) -> dict[str, int]:
    return sync_user_media_tokens(profiles, "image")


def sync_user_media_tokens(profiles: dict[str, list[str]], profile: str) -> dict[str, int]:
    models = ",".join(sanitize_token_models(profiles[profile]))
    media_join = canonical_media_token_join(profile)
    token_rows = mysql(
        "SELECT tokens.id, COALESCE(`key`, ''), COALESCE(model_limits, ''), "
        f"COALESCE(model_limits_enabled, 0) FROM tokens {media_join} "
        f"WHERE user_id <> {ADMIN_SYSTEM_TOKEN_USER_ID};"
    )
    token_updates: list[tuple[str, str]] = []
    for token_id, token_key, raw_limits, raw_enabled in token_rows:
        if raw_limits != models or raw_enabled != "1":
            token_updates.append((token_id, token_key))

    statements = ["START TRANSACTION;"]
    for token_id, _token_key in token_updates:
        statements.append(
            f"UPDATE tokens {media_join} SET model_limits_enabled = 1, model_limits = "
            + sql_quote(models)
            + " WHERE tokens.id = "
            + sql_quote(token_id)
            + f" AND user_id <> {ADMIN_SYSTEM_TOKEN_USER_ID};"
        )
    statements.append("COMMIT;")
    caches_deleted = commit_token_updates(statements, [token_key for _token_id, token_key in token_updates])
    return {"tokens_rewritten": len(token_updates), "token_caches_deleted": caches_deleted}


def sync_abilities() -> None:
    groups = active_groups()
    monitor_disabled = monitor_disabled_ability_pairs()
    channel_rows = mysql(
        """
        SELECT id, COALESCE(models, ''), COALESCE(priority, 0), COALESCE(weight, 0),
               COALESCE(tag, ''), COALESCE(`group`, '')
        FROM channels
        WHERE status = 1 AND COALESCE(models, '') <> ''
        ORDER BY id
        """
    )
    existing_models = {
        row[0]
        for row in mysql("SELECT model_name FROM models WHERE deleted_at IS NULL AND status = 1")
        if should_sync_ability_model(row[0])
    }
    completion_only_models = {model for _, model, _ in CLAUDE_COMPLETION_CHANNELS.values()} - {
        CLAUDE_OPUS5_MODEL,
    }
    discount_channel_tags = set(DISCOUNT_TEXT_CHANNEL_TAGS)
    discount_channel_tags_sql = ", ".join(sql_quote(tag) for tag in DISCOUNT_TEXT_CHANNEL_TAGS)
    special_channel_tags = set(SPECIAL_TEXT_CHANNEL_TAGS)
    special_channel_tags_sql = ", ".join(sql_quote(tag) for tag in SPECIAL_TEXT_CHANNEL_TAGS)
    plus_channel_tags = set(PLUS_TEXT_CHANNEL_TAGS)
    plus_channel_tags_sql = ", ".join(sql_quote(tag) for tag in PLUS_TEXT_CHANNEL_TAGS)
    astra_channel_tags_sql = ", ".join(sql_quote(tag) for tag in GPT6_MANAGED_CHANNEL_TAGS)
    grok_channel_model_by_tag = dict(GROK_CHANNEL_MODEL_BY_TAG)
    grok_channel_tags = set(GROK_CHANNEL_TAGS)
    grok_channel_tags_sql = ", ".join(sql_quote(tag) for tag in GROK_CHANNEL_TAGS)
    gemini_text_tags_sql = ", ".join(sql_quote(tag) for tag in GEMINI_TEXT_ROUTES)
    gemini_text_models_sql = ", ".join(sql_quote(model) for model in ZWACA_GEMINI_MODELS)
    gemini_public_groups = sql_quote(",".join(ZWACA_GROUPS))
    gemini_route_predicate = " OR ".join(
        f"(BINARY model={sql_quote(model)} AND BINARY COALESCE(tag,'')={sql_quote(tag)} "
        "AND channel_id IN (SELECT id FROM channels WHERE status=1 AND type=1 "
        f"AND BINARY tag={sql_quote(tag)} AND BINARY base_url={sql_quote(base_url)} "
        f"AND BINARY models={sql_quote(model)} AND BINARY `group`={gemini_public_groups} "
        "AND TRIM(COALESCE(model_mapping,'')) IN ('','{}')))"
        for tag, (model, base_url) in GEMINI_TEXT_ROUTES.items()
    )
    grok_text_models = set(GROK_TEXT_MODELS)
    grok_text_models_sql = ", ".join(sql_quote(model) for model in GROK_TEXT_MODELS)
    grok46_media_channel_model_by_tag = dict(GROK46_MEDIA_CHANNEL_MODEL_BY_TAG)
    grok46_media_channel_tags = set(grok46_media_channel_model_by_tag)
    grok46_media_model_tag_by_name = {
        model: tag for tag, model in grok46_media_channel_model_by_tag.items()
    }
    protected_channel_tags_sql = ", ".join(
        sql_quote(tag)
        for tag in (
            *DISCOUNT_TEXT_CHANNEL_TAGS,
            *SPECIAL_TEXT_CHANNEL_TAGS,
            *PLUS_TEXT_CHANNEL_TAGS,
            *DEFAULT_CODEX_CHANNEL_TAGS,
            *GROK_CHANNEL_TAGS,
            *GROK46_MEDIA_CHANNEL_MODEL_BY_TAG,
            KIMI_K3_CHANNEL_TAG,
            *GEMINI_TEXT_ROUTES,
            GPT6_ASTRA_CHANNEL_TAG,
            *GPT6_MANAGED_CHANNEL_TAGS,
            *CLAUDE_CHANNEL_GROUPS,
            SEEDREAM55_CHANNEL_TAG,
            BANANA3_CHANNEL_TAG,
            BANANA3_SPECIAL_TAG,
            *(happywan_video_tag(model) for model in HAPPYWAN_VIDEO_MODELS),
            MAGI2_VIDEO_CHANNEL_TAG,
            *DISCOUNT_IMAGE2_CHANNEL_TAGS,
            *STABLE_IMAGE2_CHANNEL_TAGS,
            *(spec["tag"] for spec in UPSCALE_MODEL_CONFIGS.values()),
        )
    )
    discount_allowed_models = set(DISCOUNT_TEXT_ALLOWED_MODELS)
    discount_allowed_models_sql = ", ".join(sql_quote(model) for model in DISCOUNT_TEXT_ALLOWED_MODELS)
    special_allowed_models = set(SPECIAL_TEXT_ALLOWED_MODELS)
    special_allowed_models_sql = ", ".join(sql_quote(model) for model in SPECIAL_TEXT_ALLOWED_MODELS)
    plus_allowed_models = set(PLUS_TEXT_ALLOWED_MODELS)
    plus_allowed_models_sql = ", ".join(sql_quote(model) for model in PLUS_TEXT_ALLOWED_MODELS)
    kimi_enabled_channel_sql = (
        "SELECT id FROM channels WHERE status = 1 AND tag = "
        + sql_quote(KIMI_K3_CHANNEL_TAG)
        + " AND REPLACE(COALESCE(`group`, ''), ' ', '') = "
        + sql_quote(KIMI_K3_GROUP)
        + " AND REPLACE(COALESCE(models, ''), ' ', '') = "
        + sql_quote(KIMI_K3_MODEL)
    )
    astra_enabled_channel_sql = (
        "SELECT id FROM channels WHERE status = 1 AND tag IN ("
        + ", ".join(sql_quote(tag) for tag in GPT6_ASTRA_CHANNEL_TAGS)
        + ") AND REPLACE(COALESCE(`group`, ''), ' ', '') IN ("
        + ", ".join(sql_quote(group) for group in GPT6_ASTRA_MANAGED_GROUPS)
        + ") AND REPLACE(COALESCE(models, ''), ' ', '') = "
        + sql_quote(GPT6_ASTRA_MODEL)
    )
    sol_enabled_channel_sql = (
        "SELECT id FROM channels WHERE status = 1 AND tag IN ("
        + ", ".join(sql_quote(tag) for tag in GPT6_SOL_CHANNEL_TAGS)
        + ") AND REPLACE(COALESCE(`group`, ''), ' ', '') IN ("
        + ", ".join(sql_quote(group) for group in GPT6_ASTRA_MANAGED_GROUPS)
        + ") AND REPLACE(COALESCE(models, ''), ' ', '') = "
        + sql_quote(GPT6_SOL_MODEL)
    )
    sol61_enabled_channel_sql = (
        "SELECT id FROM channels WHERE status = 1 AND tag IN ("
        + ", ".join(sql_quote(tag) for tag in GPT61_SOL_CHANNEL_TAGS)
        + ") AND REPLACE(COALESCE(`group`, ''), ' ', '') IN ("
        + ", ".join(sql_quote(group) for group in GPT6_ASTRA_MANAGED_GROUPS)
        + ") AND REPLACE(COALESCE(models, ''), ' ', '') = "
        + sql_quote(GPT61_SOL_MODEL)
    )
    recent_gpt_enabled_predicate = " OR ".join(
        "(model = " + sql_quote(model) + " AND channel_id IN (SELECT id FROM channels WHERE status=1 AND tag IN ("
        + ",".join(sql_quote(tag) for tag, owned_model in GPT6_RECENT_CHANNEL_MODEL_BY_TAG.items() if owned_model == model)
        + ") AND REPLACE(COALESCE(models,''),' ','')=" + sql_quote(model) + "))"
        for model in GPT6_RECENT_MODELS
    )
    statements = [
        "START TRANSACTION;",
        "UPDATE channels SET status = 2 WHERE tag IN ("
        + discount_channel_tags_sql
        + ")"
        + " AND (REPLACE(COALESCE(`group`, ''), ' ', '') <> "
        + sql_quote(DISCOUNT_TEXT_GROUP)
        + " OR NOT ("
        + discount_text_models_allowed_sql("models")
        + "));",
        "UPDATE channels SET status = 2 WHERE COALESCE(tag, '') NOT IN ("
        + discount_channel_tags_sql
        + ", "
        + astra_channel_tags_sql + ", " + gemini_text_tags_sql
        + ")"
        + " AND FIND_IN_SET("
        + sql_quote(DISCOUNT_TEXT_GROUP)
        + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0;",
        *[
            "UPDATE channels SET status = 2 WHERE tag = "
            + sql_quote(tag)
            + " AND (type <> "
            + ("1" if tag == GROK46_IMAGE_CHANNEL_TAG else "55")
            + " OR REPLACE(COALESCE(`group`, ''), ' ', '') <> "
            + sql_quote(GROK46_MEDIA_PUBLIC_CHANNEL_GROUPS)
            + " OR COALESCE(models, '') <> "
            + sql_quote(expected_model)
            + ");"
            for tag, expected_model in grok46_media_channel_model_by_tag.items()
        ],
        "UPDATE channels SET status = 2 WHERE tag IN ("
        + special_channel_tags_sql
        + ")"
        + " AND (REPLACE(COALESCE(`group`, ''), ' ', '') <> "
        + sql_quote(SPECIAL_TEXT_GROUP)
        + " OR NOT ("
        + special_text_models_allowed_sql("models")
        + "));",
        "UPDATE channels SET status = 2 WHERE COALESCE(tag, '') NOT IN ("
        + special_channel_tags_sql
        + ", "
        + astra_channel_tags_sql + ", " + gemini_text_tags_sql
        + ")"
        + " AND FIND_IN_SET("
        + sql_quote(SPECIAL_TEXT_GROUP)
        + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0;",
        "UPDATE channels SET status = 2 WHERE tag IN ("
        + plus_channel_tags_sql
        + ")"
        + " AND (REPLACE(COALESCE(`group`, ''), ' ', '') <> "
        + sql_quote(PLUS_TEXT_GROUP)
        + " OR NOT ("
        + plus_text_models_allowed_sql("models")
        + "));",
        "UPDATE channels SET status = 2 WHERE COALESCE(tag, '') NOT IN ("
        + plus_channel_tags_sql
        + ", "
        + astra_channel_tags_sql + ", " + gemini_text_tags_sql
        + ")"
        + " AND FIND_IN_SET("
        + sql_quote(PLUS_TEXT_GROUP)
        + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0;",
        *[
            "UPDATE channels SET status = 2 WHERE tag = "
            + sql_quote(tag)
            + " AND (REPLACE(COALESCE(`group`, ''), ' ', '') <> "
            + sql_quote(GROK45_GROUP)
            + " OR REPLACE(COALESCE(models, ''), ' ', '') <> "
            + sql_quote(expected_model)
            + ");"
            for tag, expected_model in grok_channel_model_by_tag.items()
        ],
        "UPDATE channels SET status = 2 WHERE COALESCE(tag, '') NOT IN ("
        + grok_channel_tags_sql
        + ")"
        + " AND FIND_IN_SET("
        + sql_quote(GROK45_GROUP)
        + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0;",
        "UPDATE channels SET status = 2 WHERE tag = "
        + sql_quote(PUBLIC_GROK15_1080_VIDEO_CHANNEL_TAG)
        + " AND REPLACE(COALESCE(`group`, ''), ' ', '') NOT IN ('internal', "
        + sql_quote(PUBLIC_GROK15_1080_VIDEO_CHANNEL_GROUPS)
        + ");",
        "UPDATE channels SET status = 2 WHERE tag = "
        + sql_quote(KIMI_K3_CHANNEL_TAG)
        + " AND (REPLACE(COALESCE(`group`, ''), ' ', '') <> "
        + sql_quote(KIMI_K3_GROUP)
        + " OR REPLACE(COALESCE(models, ''), ' ', '') <> "
        + sql_quote(KIMI_K3_MODEL)
        + ");",
        "UPDATE channels SET status = 2 WHERE COALESCE(tag, '') <> "
        + sql_quote(KIMI_K3_CHANNEL_TAG)
        + " AND FIND_IN_SET("
        + sql_quote(KIMI_K3_GROUP)
        + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0;",
        "UPDATE channels SET status = 2 WHERE tag = "
        + sql_quote(GPT6_ASTRA_CHANNEL_TAG)
        + ";",
        *[
            "UPDATE channels SET status = 2 WHERE tag = "
            + sql_quote(tag)
            + " AND (type <> 1 OR REPLACE(COALESCE(`group`, ''), ' ', '') <> "
            + sql_quote(group)
            + " OR REPLACE(COALESCE(models, ''), ' ', '') <> "
            + sql_quote(GPT6_MANAGED_CHANNEL_MODEL_BY_TAG[tag])
            + ");"
            for tag, group in GPT6_MANAGED_CHANNEL_GROUP_BY_TAG.items()
        ],
        "UPDATE channels SET status = 2 WHERE COALESCE(tag, '') NOT IN ("
        + ", ".join(sql_quote(tag) for tag in (GPT6_ASTRA_CHANNEL_TAG, *GPT6_ASTRA_CHANNEL_TAGS))
        + ") AND FIND_IN_SET("
        + sql_quote(GPT6_ASTRA_GROUP)
        + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0;",
        "UPDATE channels SET status = 2 WHERE tag IN ("
        + ", ".join(sql_quote(tag) for tag in DISCOUNT_IMAGE2_CHANNEL_TAGS)
        + ")"
        + " AND (REPLACE(COALESCE(`group`, ''), ' ', '') NOT IN ('internal', "
        + sql_quote(DISCOUNT_IMAGE2_PUBLIC_CHANNEL_GROUPS)
        + ") OR REPLACE(COALESCE(models, ''), ' ', '') <> "
        + sql_quote(INTERNAL_DISCOUNT_IMAGE2_MODEL)
        + ");",
        "UPDATE channels SET status = 2 WHERE tag IN ("
        + ", ".join(sql_quote(tag) for tag in STABLE_IMAGE2_CHANNEL_TAGS)
        + ")"
        + " AND (REPLACE(COALESCE(`group`, ''), ' ', '') NOT IN ('internal', "
        + sql_quote(STABLE_IMAGE2_PUBLIC_CHANNEL_GROUPS)
        + ") OR REPLACE(COALESCE(models, ''), ' ', '') <> "
        + sql_quote(INTERNAL_STABLE_IMAGE2_MODEL)
        + ");",
    ]
    for model, config in GEMINI_DDPAPI_MODEL_CONFIGS.items():
        statements.append(
            "UPDATE channels SET status = 2 WHERE tag = "
            + sql_quote(str(config["channel_tag"]))
            + " AND (REPLACE(COALESCE(`group`, ''), ' ', '') NOT IN ('internal', "
            + sql_quote(GEMINI_DDPAPI_PUBLIC_CHANNEL_GROUPS)
            + ") OR REPLACE(COALESCE(models, ''), ' ', '') <> "
            + sql_quote(model)
            + ");"
        )
    statements.append(
        "UPDATE channels SET status = 2 WHERE tag = "
        + sql_quote(GPT_IMAGE25_CHANNEL_TAG)
        + " AND (REPLACE(COALESCE(`group`, ''), ' ', '') NOT IN ('internal', "
        + sql_quote(GPT_IMAGE25_PUBLIC_CHANNEL_GROUPS)
        + ") OR REPLACE(COALESCE(models, ''), ' ', '') <> "
        + sql_quote(",".join(GPT_IMAGE25_MODELS))
        + ");"
    )
    # A staged channel advertises no models. Remove stale or foreign routes for this model.
    statements.append(
        "UPDATE abilities AS a JOIN channels AS c ON c.id = a.channel_id SET a.enabled = 0 "
        "WHERE (a.model = " + sql_quote(SEEDREAM55_MODEL) + " OR c.tag = " + sql_quote(SEEDREAM55_CHANNEL_TAG) + ") "
        "AND NOT (c.status = 1 AND COALESCE(c.tag, '') = " + sql_quote(SEEDREAM55_CHANNEL_TAG) +
        " AND COALESCE(c.models, '') = " + sql_quote(SEEDREAM55_MODEL) + " AND a.model = " + sql_quote(SEEDREAM55_MODEL) +
        " AND COALESCE(c.`group`, '') = " + sql_quote(",".join(SEEDREAM55_PUBLIC_GROUPS)) +
        " AND FIND_IN_SET(a.`group`, c.`group`) > 0);"
    )
    banana3_id, banana3_state = banana3_channel_state()
    banana3_special_routes = [row[0] for row in channel_rows if row[4] == BANANA3_SPECIAL_TAG]
    banana3_special_id = int(banana3_special_routes[0]) if len(banana3_special_routes) == 1 else 0
    banana3_special_route = f"c.id={banana3_special_id} AND {banana3_special_route_conditions('c')}"
    statements.append(
        "UPDATE abilities AS a JOIN channels AS c ON c.id=a.channel_id SET a.enabled=0 "
        f"WHERE (a.model={sql_quote(BANANA3_SPECIAL_MODEL)} OR c.tag={sql_quote(BANANA3_SPECIAL_TAG)}) "
        f"AND NOT ({banana3_special_route} AND a.model={sql_quote(BANANA3_SPECIAL_MODEL)} AND a.`group`='default');"
    )
    flux31_id, flux31_state = flux31_channel_state()
    flux31_route = (
        f"c.id = {flux31_id} AND {flux31_public_route_conditions('c')}"
        if flux31_state == "published" else "FALSE"
    )
    statements.append(
        "UPDATE abilities AS a JOIN channels AS c ON c.id = a.channel_id SET a.enabled = 0 "
        f"WHERE (a.model = {sql_quote(FLUX31_MODEL)} OR c.tag = {sql_quote(FLUX31_CHANNEL_TAG)}) "
        f"AND NOT ({flux31_route} AND a.model = {sql_quote(FLUX31_MODEL)} "
        f"AND FIND_IN_SET(a.`group`, {sql_quote(','.join(FLUX31_PUBLIC_GROUPS))}) > 0);"
    )
    banana3_route = (
        f"c.id = {banana3_id} AND {banana3_public_route_conditions('c')}"
        if banana3_state == "published" else "FALSE"
    )
    statements.append(
        "UPDATE abilities AS a JOIN channels AS c ON c.id = a.channel_id SET a.enabled = 0 "
        f"WHERE (a.model = {sql_quote(BANANA3_MODEL)} OR c.tag = {sql_quote(BANANA3_CHANNEL_TAG)}) "
        f"AND NOT ({banana3_route} AND a.model = {sql_quote(BANANA3_MODEL)} "
        f"AND FIND_IN_SET(a.`group`, {sql_quote(','.join(BANANA3_PUBLIC_GROUPS))}) > 0);"
    )
    seedance26_models = ", ".join(sql_quote(model) for model in SEEDANCE26_VIDEO_MODELS)
    seedance26_groups = sql_quote(",".join(MAGI2_VIDEO_GROUPS))
    statements.append(
        "UPDATE abilities AS a JOIN channels AS c ON c.id=a.channel_id SET a.enabled=0 "
        f"WHERE (a.model IN ({seedance26_models}) OR c.tag={sql_quote(SEEDANCE26_VIDEO_TAG)}) "
        f"AND NOT (c.status=1 AND c.type=55 AND c.tag={sql_quote(SEEDANCE26_VIDEO_TAG)} "
        f"AND c.base_url={sql_quote(MAGI2_VIDEO_BASE_URL)} AND c.model_mapping='{{}}' "
        f"AND c.models={sql_quote(','.join(SEEDANCE26_VIDEO_MODELS))} AND c.`group`={seedance26_groups} "
        f"AND a.model IN ({seedance26_models}) AND FIND_IN_SET(a.`group`,{seedance26_groups})>0);"
    )
    for claude_group, allowed_tags in CLAUDE_CHANNEL_TAGS_BY_GROUP.items():
        allowed_tags_sql = ", ".join(sql_quote(tag) for tag in allowed_tags)
        statements.extend(
            [
                "UPDATE channels SET status = 2 WHERE COALESCE(tag, '') NOT IN ("
                + allowed_tags_sql
                + ") AND FIND_IN_SET("
                + sql_quote(claude_group)
                + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0;",
                "UPDATE channels SET status = 2 WHERE tag IN ("
                + allowed_tags_sql
                + ") AND REPLACE(COALESCE(`group`, ''), ' ', '') <> "
                + sql_quote(claude_group)
                + ";",
            ]
        )
    invalid_discount_channels: list[str] = []
    invalid_special_channels: list[str] = []
    invalid_plus_channels: list[str] = []
    invalid_grok_channels: list[str] = []
    invalid_grok46_media_channels: list[str] = []
    invalid_kimi_channels: list[str] = []
    invalid_astra_channels: list[str] = []
    invalid_grok1080_channels: list[str] = []
    invalid_discount_image2_channels: list[str] = []
    invalid_stable_image2_channels: list[str] = []
    invalid_gemini_ddpapi_channels: list[str] = []
    invalid_gpt_image25_channels: list[str] = []
    invalid_claude_channels: list[str] = []
    gemini_model_by_tag = {
        str(config["channel_tag"]): model
        for model, config in GEMINI_DDPAPI_MODEL_CONFIGS.items()
    }
    gemini_tag_by_model = {model: tag for tag, model in gemini_model_by_tag.items()}
    gpt_image25_model_set = set(GPT_IMAGE25_MODELS)
    upscale_model_by_tag = {spec["tag"]: name for name,spec in UPSCALE_MODEL_CONFIGS.items()}
    for channel_id, raw_models, _priority, _weight, tag, raw_groups in channel_rows:
        channel_groups = [item.strip() for item in raw_groups.split(",") if item.strip()]
        channel_models = [item.strip() for item in raw_models.split(",") if item.strip()]
        # Managed text routes are published explicitly. Never reactivate a disabled primary.
        if tag.strip().lower() in quna_image.CHANNEL_TAGS or tag in GEMINI_TEXT_ROUTES:
            continue
        if tag == SEEDREAM55_CHANNEL_TAG:
            sync_groups = list(SEEDREAM55_PUBLIC_GROUPS) if (
                channel_models == [SEEDREAM55_MODEL] and
                channel_groups == list(SEEDREAM55_PUBLIC_GROUPS)
            ) else []
        elif tag == BANANA3_SPECIAL_TAG:
            sync_groups = ["default"] if (
                int(channel_id) == banana3_special_id
            ) else []
        elif tag == BANANA3_CHANNEL_TAG:
            sync_groups = list(BANANA3_PUBLIC_GROUPS) if (
                banana3_state == "published" and int(channel_id) == banana3_id
            ) else []
        elif tag == FLUX31_CHANNEL_TAG:
            sync_groups = list(FLUX31_PUBLIC_GROUPS) if (
                flux31_state == "published" and int(channel_id) == flux31_id
            ) else []
        elif tag in upscale_model_by_tag:
            expected = upscale_model_by_tag[tag]
            if channel_models != [expected] or ",".join(channel_groups) not in {"internal",UPSCALE_PUBLIC_CHANNEL_GROUPS}:
                sync_groups = []
            else:
                sync_groups = channel_groups
        elif tag in discount_channel_tags:
            if (
                channel_groups != [DISCOUNT_TEXT_GROUP]
                or not channel_models
                or any(model not in discount_allowed_models for model in channel_models)
            ):
                invalid_discount_channels.append(channel_id)
                sync_groups = []
            else:
                sync_groups = channel_groups
        elif DISCOUNT_TEXT_GROUP in channel_groups and tag not in GPT6_MANAGED_CHANNEL_GROUP_BY_TAG:
            invalid_discount_channels.append(channel_id)
            sync_groups = []
        elif tag in special_channel_tags:
            if (
                channel_groups != [SPECIAL_TEXT_GROUP]
                or not channel_models
                or any(model not in special_allowed_models for model in channel_models)
            ):
                invalid_special_channels.append(channel_id)
                sync_groups = []
            else:
                sync_groups = channel_groups
        elif SPECIAL_TEXT_GROUP in channel_groups and tag not in GPT6_MANAGED_CHANNEL_GROUP_BY_TAG:
            invalid_special_channels.append(channel_id)
            sync_groups = []
        elif tag in plus_channel_tags:
            if (
                channel_groups != [PLUS_TEXT_GROUP]
                or not channel_models
                or any(model not in plus_allowed_models for model in channel_models)
            ):
                invalid_plus_channels.append(channel_id)
                sync_groups = []
            else:
                sync_groups = channel_groups
        elif PLUS_TEXT_GROUP in channel_groups and tag not in GPT6_MANAGED_CHANNEL_GROUP_BY_TAG:
            invalid_plus_channels.append(channel_id)
            sync_groups = []
        elif tag in grok_channel_model_by_tag:
            if channel_groups != [GROK45_GROUP] or channel_models != [grok_channel_model_by_tag[tag]]:
                invalid_grok_channels.append(channel_id)
                sync_groups = []
            else:
                sync_groups = channel_groups
        elif GROK45_GROUP in channel_groups:
            invalid_grok_channels.append(channel_id)
            sync_groups = []
        elif tag in grok46_media_channel_model_by_tag:
            expected_model = grok46_media_channel_model_by_tag[tag]
            if (
                ",".join(channel_groups) != GROK46_MEDIA_PUBLIC_CHANNEL_GROUPS
                or channel_models != [expected_model]
            ):
                invalid_grok46_media_channels.append(channel_id)
                sync_groups = []
            else:
                sync_groups = [
                    group
                    for group in groups
                    if group not in {DISCOUNT_TEXT_GROUP, SPECIAL_TEXT_GROUP, PLUS_TEXT_GROUP, GROK45_GROUP}
                    and group != GPT6_ASTRA_GROUP
                    and group not in ISOLATED_CLAUDE_GROUPS
                ]
        elif tag == KIMI_K3_CHANNEL_TAG:
            if channel_groups != [KIMI_K3_GROUP] or channel_models != [KIMI_K3_MODEL]:
                invalid_kimi_channels.append(channel_id)
                sync_groups = []
            else:
                # Kimi is visible to normal token groups, but requests are
                # forced to the dedicated Kimi group before channel selection.
                sync_groups = groups
        elif KIMI_K3_GROUP in channel_groups:
            invalid_kimi_channels.append(channel_id)
            sync_groups = []
        elif tag in GPT6_MANAGED_CHANNEL_GROUP_BY_TAG:
            expected_group = GPT6_MANAGED_CHANNEL_GROUP_BY_TAG[tag]
            expected_model = GPT6_MANAGED_CHANNEL_MODEL_BY_TAG[tag]
            if channel_groups != [expected_group] or channel_models != [expected_model]:
                invalid_astra_channels.append(channel_id)
                sync_groups = []
            else:
                # Each pricing/role group owns an independent GPT-6 chain.
                sync_groups = [expected_group]
        elif GPT6_ASTRA_GROUP in channel_groups:
            invalid_astra_channels.append(channel_id)
            sync_groups = []
        elif tag == PUBLIC_GROK15_1080_VIDEO_CHANNEL_TAG:
            normalized_groups = ",".join(channel_groups)
            if normalized_groups == "internal":
                sync_groups = ["internal"]
            elif normalized_groups == PUBLIC_GROK15_1080_VIDEO_CHANNEL_GROUPS:
                sync_groups = [
                    group
                    for group in groups
                    if group not in {DISCOUNT_TEXT_GROUP, SPECIAL_TEXT_GROUP, PLUS_TEXT_GROUP, GROK45_GROUP}
                    and group != GPT6_ASTRA_GROUP
                    and group not in ISOLATED_CLAUDE_GROUPS
                ]
            else:
                invalid_grok1080_channels.append(channel_id)
                sync_groups = []
        elif tag in DISCOUNT_IMAGE2_CHANNEL_TAGS:
            normalized_groups = ",".join(channel_groups)
            if channel_models != [INTERNAL_DISCOUNT_IMAGE2_MODEL]:
                invalid_discount_image2_channels.append(channel_id)
                sync_groups = []
            elif normalized_groups == "internal":
                sync_groups = ["internal"]
            elif normalized_groups == DISCOUNT_IMAGE2_PUBLIC_CHANNEL_GROUPS:
                sync_groups = [
                    group
                    for group in groups
                    if group not in {DISCOUNT_TEXT_GROUP, SPECIAL_TEXT_GROUP, PLUS_TEXT_GROUP, GROK45_GROUP}
                    and group != GPT6_ASTRA_GROUP
                    and group not in ISOLATED_CLAUDE_GROUPS
                ]
            else:
                invalid_discount_image2_channels.append(channel_id)
                sync_groups = []
        elif tag in STABLE_IMAGE2_CHANNEL_TAGS:
            normalized_groups = ",".join(channel_groups)
            if channel_models != [INTERNAL_STABLE_IMAGE2_MODEL]:
                invalid_stable_image2_channels.append(channel_id)
                sync_groups = []
            elif normalized_groups == "internal":
                sync_groups = ["internal"]
            elif normalized_groups == STABLE_IMAGE2_PUBLIC_CHANNEL_GROUPS:
                sync_groups = [
                    group
                    for group in groups
                    if group not in {DISCOUNT_TEXT_GROUP, SPECIAL_TEXT_GROUP, PLUS_TEXT_GROUP, GROK45_GROUP}
                    and group != GPT6_ASTRA_GROUP
                    and group not in ISOLATED_CLAUDE_GROUPS
                ]
            else:
                invalid_stable_image2_channels.append(channel_id)
                sync_groups = []
        elif tag in gemini_model_by_tag:
            expected_model = gemini_model_by_tag[tag]
            normalized_groups = ",".join(channel_groups)
            if channel_models != [expected_model]:
                invalid_gemini_ddpapi_channels.append(channel_id)
                sync_groups = []
            elif normalized_groups == "internal":
                sync_groups = ["internal"]
            elif normalized_groups == GEMINI_DDPAPI_PUBLIC_CHANNEL_GROUPS:
                sync_groups = [
                    group
                    for group in groups
                    if group not in {DISCOUNT_TEXT_GROUP, SPECIAL_TEXT_GROUP, PLUS_TEXT_GROUP, GROK45_GROUP}
                    and group not in ISOLATED_CLAUDE_GROUPS
                ]
            else:
                invalid_gemini_ddpapi_channels.append(channel_id)
                sync_groups = []
        elif tag == GPT_IMAGE25_CHANNEL_TAG:
            normalized_groups = ",".join(channel_groups)
            if set(channel_models) != gpt_image25_model_set or len(channel_models) != len(gpt_image25_model_set):
                invalid_gpt_image25_channels.append(channel_id)
                sync_groups = []
            elif normalized_groups == "internal":
                sync_groups = ["internal"]
            elif normalized_groups == GPT_IMAGE25_PUBLIC_CHANNEL_GROUPS:
                sync_groups = [
                    group
                    for group in groups
                    if group not in {DISCOUNT_TEXT_GROUP, SPECIAL_TEXT_GROUP, PLUS_TEXT_GROUP, GROK45_GROUP}
                    and group != GPT6_ASTRA_GROUP
                    and group not in ISOLATED_CLAUDE_GROUPS
                ]
            else:
                invalid_gpt_image25_channels.append(channel_id)
                sync_groups = []
        elif tag in DEFAULT_CODEX_CHANNEL_TAGS:
            sync_groups = ["default"] if channel_groups == ["default"] else []
        elif tag in CLAUDE_DEDICATED_CHANNELS or tag == AIHUB_CLAUDE_TAG:
            # The activation transaction creates these abilities. The generic sync
            # must preserve an operator's or a circuit breaker's disabled state.
            sync_groups = []
        elif tag in CLAUDE_CHANNEL_GROUPS:
            expected_group = CLAUDE_CHANNEL_GROUPS[tag]
            if channel_groups != [expected_group]:
                invalid_claude_channels.append(channel_id)
                sync_groups = []
            else:
                sync_groups = channel_groups
        elif any(group in ISOLATED_CLAUDE_GROUPS for group in channel_groups):
            invalid_claude_channels.append(channel_id)
            sync_groups = []
        else:
            sync_groups = [
                group
                for group in groups
                if group not in {DISCOUNT_TEXT_GROUP, SPECIAL_TEXT_GROUP, PLUS_TEXT_GROUP, GROK45_GROUP}
                and group != GPT6_ASTRA_GROUP
                and group not in ISOLATED_CLAUDE_GROUPS
            ]
        for model in channel_models:
            if model in SEEDANCE26_VIDEO_MODELS or tag == SEEDANCE26_VIDEO_TAG:
                # Publication owns these ability rows and their operator state.
                continue
            if model.lower() in quna_image.MANAGED_NAMES:
                continue
            if model == FLUX31_MODEL and tag != FLUX31_CHANNEL_TAG:
                continue
            if model in ZWACA_GEMINI_MODELS or model in completion_only_models:
                continue
            if (model == SEEDREAM55_MODEL) != (tag == SEEDREAM55_CHANNEL_TAG):
                continue
            if (model == BANANA3_MODEL) != (tag == BANANA3_CHANNEL_TAG):
                continue
            if (model == BANANA3_SPECIAL_MODEL) != (tag == BANANA3_SPECIAL_TAG):
                continue
            if model in UPSCALE_MODELS and upscale_model_by_tag.get(tag) != model:
                continue
            if tag in upscale_model_by_tag and model != upscale_model_by_tag[tag]:
                continue
            if model == INTERNAL_DISCOUNT_IMAGE2_MODEL and tag not in DISCOUNT_IMAGE2_CHANNEL_TAGS:
                continue
            if tag in DISCOUNT_IMAGE2_CHANNEL_TAGS and model != INTERNAL_DISCOUNT_IMAGE2_MODEL:
                continue
            if model == INTERNAL_STABLE_IMAGE2_MODEL and tag not in STABLE_IMAGE2_CHANNEL_TAGS:
                continue
            if tag in STABLE_IMAGE2_CHANNEL_TAGS and model != INTERNAL_STABLE_IMAGE2_MODEL:
                continue
            if model in gemini_tag_by_model and tag != gemini_tag_by_model[model]:
                continue
            if tag in gemini_model_by_tag and model != gemini_model_by_tag[tag]:
                continue
            if model in gpt_image25_model_set and tag != GPT_IMAGE25_CHANNEL_TAG:
                continue
            if tag == GPT_IMAGE25_CHANNEL_TAG and model not in gpt_image25_model_set:
                continue
            if model in grok_text_models and grok_channel_model_by_tag.get(tag) != model:
                continue
            if tag in grok_channel_model_by_tag and model != grok_channel_model_by_tag[tag]:
                continue
            if model in grok46_media_model_tag_by_name and grok46_media_model_tag_by_name[model] != tag:
                continue
            if tag in grok46_media_channel_tags and model != grok46_media_channel_model_by_tag[tag]:
                continue
            if model == KIMI_K3_MODEL and tag != KIMI_K3_CHANNEL_TAG:
                continue
            if tag == KIMI_K3_CHANNEL_TAG and model != KIMI_K3_MODEL:
                continue
            if model in {GPT6_ASTRA_MODEL, GPT6_SOL_MODEL, GPT61_SOL_MODEL, *GPT6_RECENT_MODELS} and GPT6_MANAGED_CHANNEL_MODEL_BY_TAG.get(tag) != model:
                continue
            if tag in GPT6_MANAGED_CHANNEL_MODEL_BY_TAG and model != GPT6_MANAGED_CHANNEL_MODEL_BY_TAG[tag]:
                continue
            if not should_sync_ability_model(model):
                continue
            if model not in existing_models:
                continue
            if is_disabled_ability_pair(channel_id, model):
                continue
            for group in sync_groups:
                normalized_channel_id = str(int(channel_id))
                current_channel_conditions = [
                    "current_channel.id = " + normalized_channel_id,
                    "current_channel.status = 1",
                    "COALESCE(current_channel.tag, '') = " + sql_quote(tag),
                    "REPLACE(COALESCE(current_channel.`group`, ''), ' ', '') = "
                    + sql_quote(",".join(channel_groups)),
                ]
                if tag in grok46_media_channel_tags:
                    current_channel_conditions.append(
                        "COALESCE(current_channel.models, '') = " + sql_quote(model)
                    )
                else:
                    current_channel_conditions.append(
                        "FIND_IN_SET("
                        + sql_quote(model)
                        + ", REPLACE(COALESCE(current_channel.models, ''), ' ', '')) > 0"
                    )
                if tag in discount_channel_tags:
                    current_channel_conditions.append(
                        discount_text_models_allowed_sql("current_channel.models")
                    )
                elif tag in special_channel_tags:
                    current_channel_conditions.append(
                        special_text_models_allowed_sql("current_channel.models")
                    )
                elif tag in plus_channel_tags:
                    current_channel_conditions.append(
                        plus_text_models_allowed_sql("current_channel.models")
                    )
                elif tag in DISCOUNT_IMAGE2_CHANNEL_TAGS:
                    current_channel_conditions.append(
                        "REPLACE(COALESCE(current_channel.models, ''), ' ', '') = "
                        + sql_quote(INTERNAL_DISCOUNT_IMAGE2_MODEL)
                    )
                elif tag in STABLE_IMAGE2_CHANNEL_TAGS:
                    current_channel_conditions.append(
                        "REPLACE(COALESCE(current_channel.models, ''), ' ', '') = "
                        + sql_quote(INTERNAL_STABLE_IMAGE2_MODEL)
                    )
                elif tag == SEEDREAM55_CHANNEL_TAG:
                    current_channel_conditions.append("current_channel.models = " + sql_quote(SEEDREAM55_MODEL))
                elif tag == BANANA3_SPECIAL_TAG:
                    current_channel_conditions.append(banana3_special_route_conditions("current_channel"))
                elif tag == BANANA3_CHANNEL_TAG:
                    current_channel_conditions.append(banana3_public_route_conditions("current_channel"))
                elif tag in upscale_model_by_tag or tag in CLAUDE_CHANNEL_GROUPS or tag in DEFAULT_CODEX_CHANNEL_TAGS or tag in {KIMI_K3_CHANNEL_TAG, GPT6_ASTRA_CHANNEL_TAG, *GPT6_MANAGED_CHANNEL_TAGS} or tag in grok46_media_channel_tags:
                    pass
                elif tag not in grok_channel_tags:
                    current_channel_conditions.extend(
                        [
                            "COALESCE(current_channel.tag, '') NOT IN ("
                            + protected_channel_tags_sql
                            + ")",
                            "FIND_IN_SET("
                            + sql_quote(DISCOUNT_TEXT_GROUP)
                            + ", REPLACE(COALESCE(current_channel.`group`, ''), ' ', '')) = 0",
                            "FIND_IN_SET("
                            + sql_quote(SPECIAL_TEXT_GROUP)
                            + ", REPLACE(COALESCE(current_channel.`group`, ''), ' ', '')) = 0",
                            "FIND_IN_SET("
                            + sql_quote(PLUS_TEXT_GROUP)
                            + ", REPLACE(COALESCE(current_channel.`group`, ''), ' ', '')) = 0",
                            "FIND_IN_SET("
                            + sql_quote(GROK45_GROUP)
                            + ", REPLACE(COALESCE(current_channel.`group`, ''), ' ', '')) = 0",
                        ]
                    )
                duplicate_update = "enabled = 1, priority = VALUES(priority), weight = VALUES(weight), tag = VALUES(tag)"
                # Repair incidental drift, but leave monitor-owned open circuits
                # to the monitor's successful-probe/cooldown recovery gate.
                if tag in special_channel_tags:
                    duplicate_update = "priority = VALUES(priority), weight = VALUES(weight), tag = VALUES(tag)"
                circuit_open = (str(channel_id), model) in monitor_disabled
                if circuit_open:
                    duplicate_update = "enabled = 0, priority = VALUES(priority), weight = VALUES(weight), tag = VALUES(tag)"
                statements.append(
                    "INSERT INTO abilities (`group`, model, channel_id, enabled, priority, weight, tag) SELECT "
                    + ", ".join(
                        [
                            sql_quote(group),
                            sql_quote(model),
                            normalized_channel_id,
                            "0" if circuit_open else "1",
                            "COALESCE(current_channel.priority, 0)",
                            "COALESCE(current_channel.weight, 100)",
                            "COALESCE(NULLIF(current_channel.tag, ''), 'xingren-auto')",
                        ]
                    )
                    + " FROM channels AS current_channel WHERE "
                    + " AND ".join(current_channel_conditions)
                    + " ON DUPLICATE KEY UPDATE "
                    + duplicate_update
                    + ";"
                )
    statements.extend(
        [
            "UPDATE abilities AS a JOIN channels AS c ON c.id=a.channel_id SET a.enabled=0 WHERE c.tag IN ("
            + ",".join(sql_quote(tag) for tag in DEFAULT_CODEX_CHANNEL_TAGS)
            + ") AND (a.`group`<>'default' OR c.`group`<>'default' OR c.status<>1 OR FIND_IN_SET(a.model,c.models)=0);",
            "UPDATE abilities SET enabled = 0 WHERE `group` = "
            + sql_quote(DISCOUNT_TEXT_GROUP)
            + " AND channel_id NOT IN (SELECT id FROM channels WHERE tag IN ("
            + discount_channel_tags_sql
            + ")) AND NOT ((model = "
            + sql_quote(KIMI_K3_MODEL)
            + " AND channel_id IN ("
            + kimi_enabled_channel_sql
            + ")) OR (model = "
            + sql_quote(GPT6_ASTRA_MODEL)
            + " AND channel_id IN ("
            + astra_enabled_channel_sql
            + ")) OR (model = "
            + sql_quote(GPT6_SOL_MODEL)
            + " AND channel_id IN ("
            + sol_enabled_channel_sql
            + ")) OR (model = "
            + sql_quote(GPT61_SOL_MODEL)
            + " AND channel_id IN ("
            + sol61_enabled_channel_sql
            + ")) OR " + recent_gpt_enabled_predicate + " OR " + gemini_route_predicate + ");",
            "UPDATE abilities SET enabled = 0 WHERE channel_id IN "
            + "(SELECT id FROM channels WHERE tag IN ("
            + discount_channel_tags_sql
            + ")) AND `group` <> "
            + sql_quote(DISCOUNT_TEXT_GROUP)
            + ";",
            "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
            "SET ability.enabled = 0 WHERE channel.tag IN ("
            + discount_channel_tags_sql
            + ")"
            + " AND (ability.model NOT IN ("
            + discount_allowed_models_sql
            + ") OR NOT ("
            + discount_text_models_allowed_sql("channel.models")
            + ") OR FIND_IN_SET(ability.model, REPLACE(COALESCE(channel.models, ''), ' ', '')) = 0);",
            "UPDATE abilities SET enabled = 0 WHERE channel_id IN "
            + "(SELECT id FROM channels WHERE status <> 1 AND (tag IN ("
            + discount_channel_tags_sql
            + ") OR FIND_IN_SET("
            + sql_quote(DISCOUNT_TEXT_GROUP)
            + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0));",
            "UPDATE abilities SET enabled = 0 WHERE `group` = "
            + sql_quote(SPECIAL_TEXT_GROUP)
            + " AND channel_id NOT IN (SELECT id FROM channels WHERE tag IN ("
            + special_channel_tags_sql
            + ")) AND NOT ((model = "
            + sql_quote(KIMI_K3_MODEL)
            + " AND channel_id IN ("
            + kimi_enabled_channel_sql
            + ")) OR (model = "
            + sql_quote(GPT6_ASTRA_MODEL)
            + " AND channel_id IN ("
            + astra_enabled_channel_sql
            + ")) OR (model = "
            + sql_quote(GPT6_SOL_MODEL)
            + " AND channel_id IN ("
            + sol_enabled_channel_sql
            + ")) OR (model = "
            + sql_quote(GPT61_SOL_MODEL)
            + " AND channel_id IN ("
            + sol61_enabled_channel_sql
            + ")) OR " + recent_gpt_enabled_predicate + " OR " + gemini_route_predicate + ");",
            "UPDATE abilities SET enabled = 0 WHERE channel_id IN "
            + "(SELECT id FROM channels WHERE tag IN ("
            + special_channel_tags_sql
            + ")) AND `group` <> "
            + sql_quote(SPECIAL_TEXT_GROUP)
            + ";",
            "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
            "SET ability.enabled = 0 WHERE channel.tag IN ("
            + special_channel_tags_sql
            + ")"
            + " AND (ability.model NOT IN ("
            + special_allowed_models_sql
            + ") OR NOT ("
            + special_text_models_allowed_sql("channel.models")
            + ") OR FIND_IN_SET(ability.model, REPLACE(COALESCE(channel.models, ''), ' ', '')) = 0);",
            "UPDATE abilities SET enabled = 0 WHERE channel_id IN "
            + "(SELECT id FROM channels WHERE status <> 1 AND (tag IN ("
            + special_channel_tags_sql
            + ") OR FIND_IN_SET("
            + sql_quote(SPECIAL_TEXT_GROUP)
            + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0));",
            "UPDATE abilities SET enabled = 0 WHERE `group` = "
            + sql_quote(PLUS_TEXT_GROUP)
            + " AND channel_id NOT IN (SELECT id FROM channels WHERE tag IN ("
            + plus_channel_tags_sql
            + ")) AND NOT ((model = "
            + sql_quote(KIMI_K3_MODEL)
            + " AND channel_id IN ("
            + kimi_enabled_channel_sql
            + ")) OR (model = "
            + sql_quote(GPT6_ASTRA_MODEL)
            + " AND channel_id IN ("
            + astra_enabled_channel_sql
            + ")) OR (model = "
            + sql_quote(GPT6_SOL_MODEL)
            + " AND channel_id IN ("
            + sol_enabled_channel_sql
            + ")) OR (model = "
            + sql_quote(GPT61_SOL_MODEL)
            + " AND channel_id IN ("
            + sol61_enabled_channel_sql
            + ")) OR " + recent_gpt_enabled_predicate + " OR " + gemini_route_predicate + ");",
            "UPDATE abilities SET enabled = 0 WHERE channel_id IN "
            + "(SELECT id FROM channels WHERE tag IN ("
            + plus_channel_tags_sql
            + ")) AND `group` <> "
            + sql_quote(PLUS_TEXT_GROUP)
            + ";",
            "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
            "SET ability.enabled = 0 WHERE channel.tag IN ("
            + plus_channel_tags_sql
            + ")"
            + " AND (ability.model NOT IN ("
            + plus_allowed_models_sql
            + ") OR NOT ("
            + plus_text_models_allowed_sql("channel.models")
            + ") OR FIND_IN_SET(ability.model, REPLACE(COALESCE(channel.models, ''), ' ', '')) = 0);",
            "UPDATE abilities SET enabled = 0 WHERE channel_id IN "
            + "(SELECT id FROM channels WHERE status <> 1 AND (tag IN ("
            + plus_channel_tags_sql
            + ") OR FIND_IN_SET("
            + sql_quote(PLUS_TEXT_GROUP)
            + ", REPLACE(COALESCE(`group`, ''), ' ', '')) > 0));",
            "UPDATE abilities SET enabled = 0 WHERE `group` = "
            + sql_quote(GROK45_GROUP)
            + " AND channel_id NOT IN (SELECT id FROM channels WHERE tag IN ("
            + grok_channel_tags_sql
            + "));",
            *[
                "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
                "SET ability.enabled = 0 WHERE channel.tag = "
                + sql_quote(tag)
                + " AND (ability.`group` <> "
                + sql_quote(GROK45_GROUP)
                + " OR ability.model <> "
                + sql_quote(expected_model)
                + ");"
                for tag, expected_model in grok_channel_model_by_tag.items()
            ],
            "UPDATE abilities SET enabled = 0 WHERE model IN ("
            + grok_text_models_sql
            + ")"
            + " AND `group` <> "
            + sql_quote(GROK45_GROUP)
            + ";",
            "UPDATE abilities SET enabled = 0 WHERE channel_id IN "
            + "(SELECT id FROM channels WHERE status <> 1 AND tag IN ("
            + grok_channel_tags_sql
            + "));",
            "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
            "SET ability.enabled = 0 WHERE channel.tag = "
            + sql_quote(KIMI_K3_CHANNEL_TAG)
            + " AND (ability.model <> "
            + sql_quote(KIMI_K3_MODEL)
            + " OR REPLACE(COALESCE(channel.`group`, ''), ' ', '') <> "
            + sql_quote(KIMI_K3_GROUP)
            + ");",
            "UPDATE abilities SET enabled = 0 WHERE model = "
            + sql_quote(KIMI_K3_MODEL)
            + " AND channel_id NOT IN (SELECT id FROM channels WHERE status = 1 AND tag = "
            + sql_quote(KIMI_K3_CHANNEL_TAG)
            + ");",
            *[
                "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
                "SET ability.enabled = 0 WHERE channel.tag IN ("
                + ", ".join(sql_quote(tag) for tag in tags)
                + ") AND (ability.model <> "
                + sql_quote(model)
                + " OR ability.`group` <> REPLACE(COALESCE(channel.`group`, ''), ' ', '') "
                + " OR ability.tag <> channel.tag);"
                for model, tags in (
                    (GPT6_ASTRA_MODEL, GPT6_ASTRA_CHANNEL_TAGS),
                    (GPT6_SOL_MODEL, GPT6_SOL_CHANNEL_TAGS),
                    (GPT61_SOL_MODEL, GPT61_SOL_CHANNEL_TAGS),
                    *[(model, tuple(tag for tag, owned_model in GPT6_RECENT_CHANNEL_MODEL_BY_TAG.items() if owned_model == model)) for model in GPT6_RECENT_MODELS],
                )
            ],
            *[
                "UPDATE abilities SET enabled = 0 WHERE model = "
                + sql_quote(model)
                + " AND channel_id NOT IN (SELECT id FROM channels WHERE status = 1 AND tag IN ("
                + ", ".join(sql_quote(tag) for tag in tags)
                + "));"
                for model, tags in (
                    (GPT6_ASTRA_MODEL, GPT6_ASTRA_CHANNEL_TAGS),
                    (GPT6_SOL_MODEL, GPT6_SOL_CHANNEL_TAGS),
                    (GPT61_SOL_MODEL, GPT61_SOL_CHANNEL_TAGS),
                    *[(model, tuple(tag for tag, owned_model in GPT6_RECENT_CHANNEL_MODEL_BY_TAG.items() if owned_model == model)) for model in GPT6_RECENT_MODELS],
                )
            ],
            "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
            "SET ability.enabled = 0 WHERE channel.tag = "
            + sql_quote(PUBLIC_GROK15_1080_VIDEO_CHANNEL_TAG)
            + " AND REPLACE(COALESCE(channel.`group`, ''), ' ', '') = 'internal' "
            "AND ability.`group` <> 'internal';",
            "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
            "SET ability.enabled = 0 WHERE channel.tag IN ("
            + ", ".join(sql_quote(tag) for tag in DISCOUNT_IMAGE2_CHANNEL_TAGS)
            + ")"
            + " AND (ability.model <> "
            + sql_quote(INTERNAL_DISCOUNT_IMAGE2_MODEL)
            + " OR (REPLACE(COALESCE(channel.`group`, ''), ' ', '') = 'internal' "
            "AND ability.`group` <> 'internal'));",
            "UPDATE abilities SET enabled = 0 WHERE model = "
            + sql_quote(INTERNAL_DISCOUNT_IMAGE2_MODEL)
            + " AND channel_id NOT IN (SELECT id FROM channels WHERE status = 1 AND tag IN ("
            + ", ".join(sql_quote(tag) for tag in DISCOUNT_IMAGE2_CHANNEL_TAGS)
            + "));",
            "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
            "SET ability.enabled = 0 WHERE channel.tag IN ("
            + ", ".join(sql_quote(tag) for tag in STABLE_IMAGE2_CHANNEL_TAGS)
            + ")"
            + " AND (ability.model <> "
            + sql_quote(INTERNAL_STABLE_IMAGE2_MODEL)
            + " OR (REPLACE(COALESCE(channel.`group`, ''), ' ', '') = 'internal' "
            "AND ability.`group` <> 'internal'));",
            "UPDATE abilities SET enabled = 0 WHERE model = "
            + sql_quote(INTERNAL_STABLE_IMAGE2_MODEL)
            + " AND channel_id NOT IN (SELECT id FROM channels WHERE status = 1 AND tag IN ("
            + ", ".join(sql_quote(tag) for tag in STABLE_IMAGE2_CHANNEL_TAGS)
            + "));",
        ]
    )
    for name, spec in UPSCALE_MODEL_CONFIGS.items():
        tag = sql_quote(spec["tag"])
        literal = sql_quote(name)
        statements.extend([
            "UPDATE abilities AS a JOIN channels AS c ON c.id=a.channel_id SET a.enabled=0 WHERE c.tag=" + tag + " AND (c.status<>1 OR c.models<>" + literal + " OR a.model<>" + literal + " OR FIND_IN_SET(a.`group`,c.`group`)=0 OR c.`group` NOT IN ('internal'," + sql_quote(UPSCALE_PUBLIC_CHANNEL_GROUPS) + "));",
            "UPDATE abilities SET enabled=0 WHERE model=" + literal + " AND channel_id NOT IN (SELECT id FROM channels WHERE status=1 AND tag=" + tag + " AND models=" + literal + ");",
        ])
    for model, config in GEMINI_DDPAPI_MODEL_CONFIGS.items():
        channel_tag = str(config["channel_tag"])
        statements.extend(
            [
                "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
                "SET ability.enabled = 0 WHERE channel.tag = "
                + sql_quote(channel_tag)
                + " AND (ability.model <> "
                + sql_quote(model)
                + " OR (REPLACE(COALESCE(channel.`group`, ''), ' ', '') = 'internal' AND ability.`group` <> 'internal'));",
                "UPDATE abilities SET enabled = 0 WHERE model = "
                + sql_quote(model)
                + " AND channel_id NOT IN (SELECT id FROM channels WHERE status = 1 AND tag = "
                + sql_quote(channel_tag)
                + ");",
            ]
        )
    statements.extend(
        [
            "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
            "SET ability.enabled = 0 WHERE channel.tag = "
            + sql_quote(GPT_IMAGE25_CHANNEL_TAG)
            + " AND (ability.model NOT IN ("
            + ", ".join(sql_quote(model) for model in GPT_IMAGE25_MODELS)
            + ") OR (REPLACE(COALESCE(channel.`group`, ''), ' ', '') = 'internal' AND ability.`group` <> 'internal'));",
            "UPDATE abilities SET enabled = 0 WHERE model IN ("
            + ", ".join(sql_quote(model) for model in GPT_IMAGE25_MODELS)
            + ") AND channel_id NOT IN (SELECT id FROM channels WHERE status = 1 AND tag = "
            + sql_quote(GPT_IMAGE25_CHANNEL_TAG)
            + ");",
        ]
    )
    for claude_group, allowed_tags in CLAUDE_CHANNEL_TAGS_BY_GROUP.items():
        allowed_tags_sql = ", ".join(sql_quote(tag) for tag in allowed_tags)
        statements.extend(
            [
                "UPDATE abilities SET enabled = 0 WHERE `group` = "
                + sql_quote(claude_group)
                + " AND channel_id NOT IN (SELECT id FROM channels WHERE tag IN ("
                + allowed_tags_sql
                + ") AND REPLACE(COALESCE(`group`, ''), ' ', '') = "
                + sql_quote(claude_group)
                + ");",
                "UPDATE abilities SET enabled = 0 WHERE channel_id IN (SELECT id FROM channels WHERE tag IN ("
                + allowed_tags_sql
                + ") AND REPLACE(COALESCE(`group`, ''), ' ', '') <> "
                + sql_quote(claude_group)
                + ");",
                "UPDATE abilities AS ability JOIN channels AS channel ON channel.id = ability.channel_id "
                "SET ability.enabled = 0 WHERE channel.tag IN ("
                + allowed_tags_sql
                + ") AND REPLACE(COALESCE(channel.`group`, ''), ' ', '') = "
                + sql_quote(claude_group)
                + " AND FIND_IN_SET(ability.model, REPLACE(COALESCE(channel.models, ''), ' ', '')) = 0;",
                "UPDATE abilities SET enabled = 0 WHERE channel_id IN (SELECT id FROM channels WHERE status <> 1 AND tag IN ("
                + allowed_tags_sql
                + "));",
            ]
        )
    completion_only_models_sql = ", ".join(sql_quote(model) for model in sorted(completion_only_models))
    completion_tags_sql = ", ".join(
        sql_quote(tag) for tag in (*CLAUDE_COMPLETION_CHANNELS, *CLAUDE_VERIFIED_BACKUP_CHANNELS, AIHUB_CLAUDE_TAG)
    )
    statements.append(
        "UPDATE abilities SET enabled = 0 WHERE model IN ("
        + completion_only_models_sql
        + ") AND channel_id NOT IN (SELECT id FROM channels WHERE tag IN ("
        + completion_tags_sql
        + "));"
    )
    # One shared fallback serves the exact public IDs without model remapping.
    aihub_models = ", ".join(sql_quote(model) for model in AIHUB_CLAUDE_MODELS)
    statements.append(
        "UPDATE abilities AS a JOIN channels AS c ON c.id = a.channel_id SET a.enabled = 0 "
        f"WHERE c.tag = {sql_quote(AIHUB_CLAUDE_TAG)} AND NOT (c.status = 1 AND c.type = 1 "
        f"AND c.`group` = {sql_quote(CLAUDE_COMPLETION_GROUP)} AND a.`group` = c.`group` "
        f"AND BINARY COALESCE(a.tag, '') = BINARY c.tag AND BINARY a.model IN ({aihub_models}) "
        "AND FIND_IN_SET(BINARY a.model, REPLACE(COALESCE(c.models, ''), ' ', '')) > 0 "
        "AND TRIM(COALESCE(c.model_mapping, '')) IN ('', '{}'));"
    )
    for tag, (_, model, _) in CLAUDE_DEDICATED_CHANNELS.items():
        statements.append(
            "UPDATE abilities AS a JOIN channels AS c ON c.id = a.channel_id SET a.enabled = 0 "
            f"WHERE c.tag = {sql_quote(tag)} AND NOT ({claude_completion_route_conditions(tag)} "
            f"AND COALESCE(c.status, 0) = 1 AND a.model = {sql_quote(model)} "
            f"AND a.`group` = {sql_quote(CLAUDE_COMPLETION_GROUP)} "
            f"AND COALESCE(a.tag, '') = {sql_quote(tag)});"
        )
    statements.append(
        "UPDATE abilities SET enabled=0 WHERE (model IN (" + gemini_text_models_sql
        + ") OR channel_id IN (SELECT id FROM channels WHERE tag IN (" + gemini_text_tags_sql + ")))"
        " AND NOT ((`group` IN (" + ", ".join(sql_quote(group) for group in ZWACA_GROUPS)
        + ")) AND (" + gemini_route_predicate + "));"
    )
    statements.extend(quna_image.drift_statements())
    statements.append("COMMIT;")
    mysql_exec("\n".join(statements))
    if invalid_discount_channels:
        raise RuntimeError(
            "discount group isolation violation; disabled channel count: "
            + str(len(invalid_discount_channels))
        )
    if invalid_special_channels:
        raise RuntimeError(
            "special group isolation violation; disabled channel count: "
            + str(len(invalid_special_channels))
        )
    if invalid_plus_channels:
        raise RuntimeError(
            "Plus group isolation violation; disabled channel count: "
            + str(len(invalid_plus_channels))
        )
    if invalid_grok_channels:
        raise RuntimeError(
            "Grok group isolation violation; disabled channel count: "
            + str(len(invalid_grok_channels))
        )
    if invalid_grok46_media_channels:
        raise RuntimeError(
            "Grok 4.6 media channel isolation violation; invalid channel count: "
            + str(len(invalid_grok46_media_channels))
        )
    if invalid_kimi_channels:
        raise RuntimeError(
            "Kimi K3 group isolation violation; disabled channel count: "
            + str(len(invalid_kimi_channels))
        )
    if invalid_astra_channels:
        raise RuntimeError(
            "GPT-6 Astra group isolation violation; disabled channel count: "
            + str(len(invalid_astra_channels))
        )
    if invalid_grok1080_channels:
        raise RuntimeError(
            "Grok 1080P staging isolation violation; invalid channel count: "
            + str(len(invalid_grok1080_channels))
        )
    if invalid_discount_image2_channels:
        raise RuntimeError(
            "discount Image 2 staging isolation violation; invalid channel count: "
            + str(len(invalid_discount_image2_channels))
        )
    if invalid_stable_image2_channels:
        raise RuntimeError(
            "stable Image 2 channel isolation violation; invalid channel count: "
            + str(len(invalid_stable_image2_channels))
        )
    if invalid_gemini_ddpapi_channels:
        raise RuntimeError(
            "Gemini DDPAPI staging isolation violation; invalid channel count: "
            + str(len(invalid_gemini_ddpapi_channels))
        )
    if invalid_gpt_image25_channels:
        raise RuntimeError(
            "GPT Image 2.5 staging isolation violation; invalid channel count: "
            + str(len(invalid_gpt_image25_channels))
        )
    if invalid_claude_channels:
        raise RuntimeError(
            "managed Claude group isolation violation; disabled channel count: "
            + str(len(invalid_claude_channels))
        )


def prefer_aihub_routes(*, apply: bool) -> list[list[str]]:
    """Promote enabled AIHub routes without changing the order of other providers."""
    # The GPT channel reconciler handles these separately using fresh upstream probes.
    managed_gpt_models = ", ".join(
        sql_quote(model) for model in (GPT6_ASTRA_MODEL, GPT6_SOL_MODEL, GPT61_SOL_MODEL, *GPT6_RECENT_MODELS)
    )
    aihub_origin = "LOWER(TRIM(COALESCE(c.base_url, ''))) REGEXP '^https://aihub[.]top(:443)?([/?#]|$)'"
    sql = f"""
START TRANSACTION;
CREATE TEMPORARY TABLE aihub_route_priorities AS
WITH eligible_routes AS (
    SELECT c.id, a.`group`, a.model,
           COALESCE(c.priority, 0) AS channel_priority,
           COALESCE(a.priority, 0) AS ability_priority,
           {aihub_origin} AS is_aihub
    FROM abilities AS a
    JOIN channels AS c ON c.id = a.channel_id
    WHERE a.enabled = 1 AND c.status = 1
      AND COALESCE(c.tag, '') <> {sql_quote(AIHUB_CLAUDE_TAG)}
      AND a.model NOT IN ({managed_gpt_models})
      AND COALESCE(a.tag, '') = COALESCE(c.tag, '')
      AND FIND_IN_SET(a.`group`, REPLACE(c.`group`, ' ', '')) > 0
      AND FIND_IN_SET(a.model, c.models) > 0
),
fallback_priorities AS (
    SELECT `group`, model, MAX(GREATEST(channel_priority, ability_priority)) AS priority
    FROM eligible_routes
    WHERE NOT is_aihub
    GROUP BY `group`, model
)
SELECT hub.id, GREATEST(MAX(hub.channel_priority), MAX(hub.ability_priority), MAX(fallback.priority) + 1) AS priority
FROM eligible_routes AS hub
JOIN fallback_priorities AS fallback ON fallback.`group` = hub.`group` AND fallback.model = hub.model
WHERE hub.is_aihub
GROUP BY hub.id;
SELECT c.id, COALESCE(c.priority, 0), preferred.priority
FROM channels AS c
JOIN aihub_route_priorities AS preferred ON preferred.id = c.id
WHERE COALESCE(c.priority, 0) < preferred.priority
   OR EXISTS (
       SELECT 1 FROM abilities AS a
       WHERE a.channel_id = c.id AND a.enabled = 1
         AND a.model NOT IN ({managed_gpt_models})
         AND COALESCE(a.tag, '') = COALESCE(c.tag, '')
         AND FIND_IN_SET(a.`group`, REPLACE(c.`group`, ' ', '')) > 0
         AND FIND_IN_SET(a.model, c.models) > 0
         AND COALESCE(a.priority, 0) < preferred.priority
   )
ORDER BY c.id;
"""
    if not apply:
        return mysql(sql + "ROLLBACK;")
    return mysql(sql + f"""
UPDATE channels AS c
JOIN aihub_route_priorities AS preferred ON preferred.id = c.id
JOIN abilities AS a ON a.channel_id = c.id
SET c.priority = GREATEST(COALESCE(c.priority, 0), preferred.priority),
    a.priority = GREATEST(COALESCE(a.priority, 0), preferred.priority)
WHERE c.status = 1 AND a.enabled = 1
  AND a.model NOT IN ({managed_gpt_models})
  AND COALESCE(a.tag, '') = COALESCE(c.tag, '')
  AND FIND_IN_SET(a.`group`, REPLACE(c.`group`, ' ', '')) > 0
  AND FIND_IN_SET(a.model, c.models) > 0
  AND {aihub_origin}
  AND (COALESCE(c.priority, 0) < preferred.priority OR COALESCE(a.priority, 0) < preferred.priority);
COMMIT;
""")


def enforce_gpt_image2_db_guard() -> dict[str, int]:
    disabled_ability_counts: dict[str, int] = {}
    for channel_id, model in DISABLED_ABILITY_PAIRS:
        rows = mysql(
            "SELECT COUNT(*) FROM abilities WHERE enabled = 1 AND channel_id = "
            + sql_quote(channel_id)
            + " AND model = "
            + sql_quote(model)
            + ";"
        )
        disabled_ability_counts[f"channel_{channel_id}_{model}"] = int(rows[0][0]) if rows else 0
    supplier_ability_rows = mysql(
        "SELECT COUNT(*) FROM abilities WHERE enabled = 1 AND ("
        + supplier_exposed_model_name_predicate("model", exclude_public_alias_backing=True)
        + ");"
    )
    supplier_model_rows = mysql(
        "SELECT COUNT(*) FROM models WHERE deleted_at IS NULL AND status = 1 AND ("
        + supplier_exposed_model_name_predicate("model_name", exclude_public_alias_backing=True)
        + ");"
    )
    disabled_ability_counts["supplier_exposed_abilities"] = int(supplier_ability_rows[0][0]) if supplier_ability_rows else 0
    disabled_ability_counts["supplier_exposed_models"] = int(supplier_model_rows[0][0]) if supplier_model_rows else 0
    token_rows = mysql(
        "SELECT id, COALESCE(model_limits, ''), COALESCE(`key`, '') FROM tokens "
        "WHERE deleted_at IS NULL AND model_limits_enabled = 1 "
        "AND ("
        + supplier_exposed_model_limit_predicate()
        + ");"
    )
    token_updates: list[tuple[str, str, str]] = []
    for token_id, raw_limits, token_key in token_rows:
        next_limits = sanitize_model_limits(raw_limits)
        if next_limits != raw_limits:
            token_updates.append((token_id, next_limits, token_key))

    statements = ["START TRANSACTION;"]
    for channel_id, model in DISABLED_ABILITY_PAIRS:
        statements.append(
            "UPDATE abilities SET enabled = 0 WHERE channel_id = "
            + sql_quote(channel_id)
            + " AND model = "
            + sql_quote(model)
            + ";"
        )
    statements.append(
        "UPDATE abilities SET enabled = 0 WHERE "
        + supplier_exposed_model_name_predicate("model", exclude_public_alias_backing=True)
        + ";"
    )
    statements.append(
        "UPDATE models SET status = 0 WHERE deleted_at IS NULL AND "
        + supplier_exposed_model_name_predicate("model_name", exclude_public_alias_backing=True)
        + ";"
    )
    for token_id, next_limits, _token_key in token_updates:
        statements.append(
            "UPDATE tokens SET model_limits = "
            + sql_quote(next_limits)
            + " WHERE id = "
            + sql_quote(token_id)
            + ";"
        )
    statements.append("COMMIT;")
    commit_token_updates(statements, [token_key for _token_id, _next_limits, token_key in token_updates])
    disabled_ability_counts["tokens_rewritten"] = len(token_updates)
    return disabled_ability_counts


def update_env_line(lines: list[str], key: str, value: str) -> tuple[list[str], bool]:
    changed = False
    seen = False
    output: list[str] = []
    needle = f"{key}="
    for line in lines:
        if line.startswith(needle):
            seen = True
            next_line = f"{key}={value}"
            output.append(next_line)
            changed = changed or line != next_line
        else:
            output.append(line)
    if not seen:
        output.append(f"{key}={value}")
        changed = True
    return output, changed


def sync_codex_env(profiles: dict[str, list[str]]) -> bool:
    env_path = CODEX_ROOT / ".env"
    if not env_path.exists():
        return False
    lines = env_path.read_text(encoding="utf-8", errors="replace").splitlines()
    changed_any = False
    updates = {
        "DEFAULT_CHAT_MODEL": CODEX_DEFAULT_MODEL,
        "DEFAULT_CODE_MODEL": CODEX_DEFAULT_MODEL,
        "CODEX_CHAT_FALLBACK_MODEL": CODEX_CHAT_FALLBACK_MODEL,
        "CODEX_ALLOWED_MODELS": ",".join(profiles["codex"]),
        "CLAUDE_ALLOWED_MODELS": ",".join(
            claude_token_models_for_group(profiles["claude"], CLAUDE_PRODUCT_GROUP)
        ),
        "IMAGE_ALLOWED_MODELS": ",".join(
            model for model in profiles["image"] if model != DISCOUNT_IMAGE2_PUBLIC_MODEL
        ),
        "VIDEO_ALLOWED_MODELS": ",".join(profiles["video"]),
    }
    for key, value in updates.items():
        lines, changed = update_env_line(lines, key, value)
        changed_any = changed_any or changed
    if changed_any:
        backup = env_path.with_name(f".env.backup.model-sync.{os.environ.get('SYNC_TIMESTAMP', '')}".rstrip("."))
        if not backup.exists():
            backup.write_text(env_path.read_text(encoding="utf-8", errors="replace"), encoding="utf-8")
        env_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return changed_any


def refresh_codex() -> None:
    if not (CODEX_ROOT / "docker-compose.yml").exists():
        return
    env = os.environ.copy()
    env.pop("HOST_BIND_IP", None)
    env.pop("HOST_BIND_PORT", None)
    env.pop("NEW_API_CONTAINER_PORT", None)
    subprocess.run(
        ["docker", "compose", "up", "-d", "shenxiang-codex-workspace", "shenxiang-codex-worker-fast", "shenxiang-codex-worker-heavy"],
        cwd=CODEX_ROOT,
        env=env,
        check=True,
        stdout=subprocess.DEVNULL,
    )


def run_optional_reconcile(
    step: str,
    reconcile: Callable[[], None],
    failures: list[str],
) -> None:
    try:
        reconcile()
    except Exception as exc:
        failure = f"{step}:{type(exc).__name__}"
        failures.append(failure)
        print(
            f"warning: optional model reconcile failed step={step} error={type(exc).__name__}: {exc}",
            file=sys.stderr,
        )


def main() -> int:
    retry_pending_token_cache_deletes()
    optional_failures: list[str] = []
    run_optional_reconcile("grok46_media_channels", ensure_grok46_media_channels, optional_failures)
    ensure_public_video_models()
    ensure_grok46_image_model()
    ensure_discount_image2_backing_model()
    ensure_discount_image2_primary_and_fallback_channels()
    ensure_stable_image2_backing_model()
    ensure_stable_image2_channel_order()
    ensure_gemini_ddpapi_image_models()
    ensure_gpt_image25_models()
    ensure_upscale_models()
    sync_grok_image_metadata()
    ensure_public_openai_text_models()
    sync_public_video_pricing()
    sync_public_image_pricing()
    sync_public_openai_text_pricing()
    codex_text_channel_result = ensure_codex_text_channel_models()
    run_optional_reconcile(
        "claude_opus5_stable_model",
        ensure_claude_opus5_stable_model,
        optional_failures,
    )
    retired_codex_text_result = retire_codex_text_models()
    retired_claude_result = retire_claude_models()
    metadata_result = sync_supplier_safe_public_metadata()
    profiles = model_lists()
    missing = [name for name, values in profiles.items() if not values]
    if missing:
        print(f"refuse to sync empty model profiles: {', '.join(missing)}", file=sys.stderr)
        return 2
    sync_abilities()
    aihub_priority_updates = prefer_aihub_routes(apply=True)
    routable_codex_models = load_routable_codex_models_by_group()
    if not routable_codex_models:
        raise RuntimeError("no routable Codex models found after ability sync")
    system_token_result = sync_tokens(system_token_profiles(profiles), routable_codex_models)
    staged_media_token_result = ensure_admin_staged_media_access()
    codex_token_result = sync_user_codex_tokens(profiles, routable_codex_models)
    astra_token_result = sync_astra_access_for_target_user_tokens(routable_codex_models)
    codex_alias_token_result = sync_controlled_codex_alias_tokens(routable_codex_models)
    claude_token_result = sync_user_claude_tokens(profiles)
    image_token_result = sync_user_image_tokens(profiles)
    video_token_result = sync_user_video_tokens(profiles)
    guard_result = enforce_gpt_image2_db_guard()
    env_changed = sync_codex_env(profiles)
    if env_changed or os.environ.get("SYNC_FORCE_CODEX_REFRESH") == "1":
        refresh_codex()
    print(
        "synced model permissions: "
        + ", ".join(f"{name}={len(values)}" for name, values in profiles.items())
        + f", codex_env_changed={env_changed}, system_token_sync={system_token_result}, staged_media_token_sync={staged_media_token_result}, codex_token_sync={codex_token_result}, astra_token_sync={astra_token_result}, codex_alias_token_sync={codex_alias_token_result}, claude_token_sync={claude_token_result}, image_token_sync={image_token_result}, video_token_sync={video_token_result}, gpt_image2_guard={guard_result}"
        + f", supplier_safe_metadata={metadata_result}, codex_text_channel={codex_text_channel_result}"
        + f", retired_codex_text={retired_codex_text_result}"
        + f", retired_claude={retired_claude_result}"
        + f", aihub_priority_updates={len(aihub_priority_updates)}"
        + f", optional_failures={optional_failures}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
