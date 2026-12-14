"""Shared route contracts for the two GPT Image special aliases."""

from decimal import Decimal
from typing import NamedTuple


BASE_URL = "https://qunaapi.com"
PUBLIC_GROUPS = ("default", "standard", "pro", "code", "internal")
CHANNEL_TYPE = 1
PRICE_VERSION = "special-image-cny-v1"
PRICE_CNY = Decimal("0.12")
MODELS = ("gpt-image-2.5-special", "gpt-image-2.6-special")
ENDPOINTS = '{"image-generation":"/v1/images/generations","image-edit":"/v1/images/edits"}'
MODEL_TAGS = "image,openai"


class Route(NamedTuple):
    tag: str
    model: str
    upstream: str
    priority: int


ROUTES = tuple(
    Route(f"quna-image-v1-{version.replace('.', '')}{suffix}", model,
          f"gpt-image-{version}{suffix}-超分", priority)
    for version, model in zip(("2.5", "2.6"), MODELS)
    for suffix, priority in (("", 30), ("-flare", 20), ("-sunburst", 10))
)
UPSTREAM_MODELS = tuple(route.upstream for route in ROUTES)
MANAGED_NAMES = frozenset((*MODELS, *UPSTREAM_MODELS))
CHANNEL_TAGS = frozenset(route.tag for route in ROUTES)


def sql(value: str) -> str:
    return "'" + value.replace("\\", "\\\\").replace("'", "''") + "'"


def sql_list(values) -> str:
    return ",".join(sql(value) for value in sorted(values))


def description(model: str) -> str:
    version = model.removeprefix("gpt-image-").removesuffix("-special")
    return f"GPT Image {version} 特价版，支持 1K／2K／4K 超分、文生图与单参考图编辑，¥0.12／张。"


def channel_sql(alias: str, route: Route, *, staged: bool = False, unique: bool = True) -> str:
    tag = sql(route.tag)
    mapping = f"(CASE WHEN JSON_VALID({alias}.model_mapping) THEN {alias}.model_mapping ELSE '{{}}' END)"
    model_path = sql(f'$."{route.model}"')
    model = sql("" if staged else route.model)
    groups = sql("internal" if staged else ",".join(PUBLIC_GROUPS))
    return " AND ".join((
        f"COALESCE({alias}.tag,'')=BINARY {tag}",
        f"{alias}.type={CHANNEL_TYPE}",
        f"{alias}.status=1",
        f"COALESCE({alias}.base_url,'')=BINARY {sql(BASE_URL)}",
        f"COALESCE({alias}.models,'')=BINARY {model}",
        f"COALESCE({alias}.`group`,'')=BINARY {groups}",
        f"COALESCE({alias}.priority,0)={route.priority}",
        f"CHAR_LENGTH(COALESCE({alias}.`key`,''))>=20",
        f"JSON_LENGTH({mapping})=1",
        f"COALESCE(JSON_UNQUOTE(JSON_EXTRACT({mapping},{model_path})),'')=BINARY {sql(route.upstream)}",
        f"COALESCE({alias}.open_ai_organization,'')=''",
        f"COALESCE({alias}.status_code_mapping,'') IN ('','{{}}')",
        *(f"COALESCE({alias}.{field},'') IN ('','{{}}')"
          for field in ("setting", "settings", "param_override", "header_override")),
        f"COALESCE(JSON_UNQUOTE(JSON_EXTRACT(IF(JSON_VALID({alias}.channel_info),"
        f"{alias}.channel_info,'{{}}'),'$.is_multi_key')),'false')='false'",
        *((f"NOT EXISTS (SELECT 1 FROM channels AS duplicate WHERE duplicate.tag={tag} AND duplicate.id<>{alias}.id)",)
          if unique else ()),
    ))


def configured_sql(alias: str, *, staged: bool) -> str:
    return " OR ".join(f"({channel_sql(alias, route, staged=staged)})" for route in ROUTES)


def ability_sql(ability: str, channel: str, *, model: str | None = None) -> str:
    routes = " OR ".join(
        f"({ability}.model=BINARY {sql(route.model)} AND COALESCE({ability}.tag,'')=BINARY {sql(route.tag)} "
        f"AND {channel_sql(channel, route)})"
        for route in ROUTES if model is None or route.model == model
    )
    return f"({ability}.`group` IN ({sql_list(PUBLIC_GROUPS)}) AND ({routes}))"


def drift_statements() -> list[str]:
    """Remove stale access without activating a route during periodic sync."""
    return [
        "UPDATE abilities AS a LEFT JOIN channels AS c ON c.id=a.channel_id SET a.enabled=0 "
        f"WHERE a.enabled=1 AND (a.model IN ({sql_list(MANAGED_NAMES)}) "
        f"OR a.tag IN ({sql_list(CHANNEL_TAGS)}) OR c.tag IN ({sql_list(CHANNEL_TAGS)})) "
        f"AND (c.id IS NULL OR NOT ({ability_sql('a', 'c')}));",
        "UPDATE models SET status=0,updated_time=UNIX_TIMESTAMP() "
        f"WHERE deleted_at IS NULL AND status=1 AND model_name IN ({sql_list(UPSTREAM_MODELS)});",
        *(
            "UPDATE models SET status=0,updated_time=UNIX_TIMESTAMP() "
            f"WHERE deleted_at IS NULL AND status=1 AND model_name={sql(model)} "
            f"AND NOT EXISTS (SELECT 1 FROM abilities a JOIN channels c ON c.id=a.channel_id "
            f"WHERE a.enabled=1 AND {ability_sql('a', 'c', model=model)});"
            for model in MODELS
        ),
    ]


def price_statements(compatibility_price: str | None, *, condition: str = "TRUE") -> list[str]:
    """Write only the special aliases' option entries."""
    paths = [sql(f'$."{model}"') for model in MODELS]
    remove = ["ModelRatio", "CompletionRatio", "billing_setting.billing_mode", "billing_setting.billing_expr"]
    statements = []
    if compatibility_price is None:
        remove.append("ModelPrice")
    else:
        initial = ",".join(f"{sql(model)},{compatibility_price}" for model in MODELS)
        changes = ",".join(f"{path},{compatibility_price}" for path in paths)
        statements.append(
            "INSERT INTO options (`key`,`value`) "
            f"SELECT 'ModelPrice',JSON_OBJECT({initial}) WHERE {condition} ON DUPLICATE KEY UPDATE "
            f"`value`=JSON_SET(COALESCE(NULLIF(`value`,''),'{{}}'),{changes});"
        )
    statements.append(
        f"UPDATE options SET `value`=JSON_REMOVE(`value`,{','.join(paths)}) "
        f"WHERE `key` IN ({sql_list(remove)}) AND JSON_VALID(`value`) AND {condition};"
    )
    return statements
