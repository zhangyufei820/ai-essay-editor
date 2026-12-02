"""Shared Codex Claude channel eligibility for token permission writers."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import NamedTuple


CODEX_AUTO_TOKEN_NAME = "星人 Codex 自动令牌"
ROUTES_PATH = Path(__file__).resolve().parents[1] / "src-patch" / "model" / "codex_claude_routes.json"


class CodexClaudeRoute(NamedTuple):
    model: str
    group: str
    channel_tag: str
    channel_type: int
    protocol: str


def load_codex_claude_routes() -> tuple[CodexClaudeRoute, ...]:
    rows = json.loads(ROUTES_PATH.read_text(encoding="utf-8"))
    if not isinstance(rows, list):
        raise ValueError("Codex Claude routes must be a JSON array")
    routes = tuple(CodexClaudeRoute(**row) for row in rows)
    seen = set()
    groups = {}
    for route in routes:
        if (
            not re.fullmatch(r"claude-[a-z0-9-]+", route.model)
            or not re.fullmatch(r"[a-z0-9-]+", route.group)
            or not re.fullmatch(r"[a-z0-9-]+", route.channel_tag)
            or type(route.channel_type) is not int
            or (route.protocol, route.channel_type) not in {("chat", 1), ("messages", 1), ("messages", 14)}
            or (route.model, route.channel_tag) in seen
            or groups.get(route.model, route.group) != route.group
        ):
            raise ValueError(f"Invalid or duplicate Codex Claude route for {route.model!r}")
        seen.add((route.model, route.channel_tag))
        groups[route.model] = route.group
    return routes


CODEX_CLAUDE_ROUTES = load_codex_claude_routes()
CODEX_CLAUDE_MODELS = frozenset(route.model for route in CODEX_CLAUDE_ROUTES)


def codex_claude_route_condition() -> str:
    if not CODEX_CLAUDE_ROUTES:
        return "0 = 1"
    registered = " OR ".join(
        f"(BINARY ability.model = '{route.model}' AND BINARY ability.`group` = '{route.group}' "
        f"AND BINARY channel.tag = '{route.channel_tag}' AND channel.type = {route.channel_type})"
        for route in CODEX_CLAUDE_ROUTES
    )
    return (
        f"(({registered}) AND BINARY ability.tag = BINARY channel.tag "
        "AND FIND_IN_SET(BINARY ability.`group`, REPLACE(COALESCE(channel.`group`, ''), ' ', '')) > 0)"
    )


def codex_claude_route_filter() -> str:
    """Limit registered Claude models to their verified routes, alongside the existing GPT routes."""
    if not CODEX_CLAUDE_ROUTES:
        return ""
    models = ", ".join(f"'{route.model}'" for route in CODEX_CLAUDE_ROUTES)
    return f" AND (BINARY ability.model NOT IN ({models}) OR {codex_claude_route_condition()})"


def active_codex_claude_models(routable_by_group: dict[str, set[str]]) -> list[str]:
    return list(dict.fromkeys(
        route.model for route in CODEX_CLAUDE_ROUTES if route.model in routable_by_group.get(route.group, ())
    ))
