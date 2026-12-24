"""Managed Gemini text routes. Retail prices remain based on ZWACA costs."""

from decimal import Decimal

BASE_URL = "https://zwaca.cc"
PUBLIC_GROUPS = ("default", "standard", "pro", "code", "internal", "discount", "plus", "special")
MARKUP = Decimal("1.30")
# Input, output, cache creation (standard and 1 hour), cache read, per million.
COSTS = {
    "gemini-4-neon": ("1.80", "9.00", "1.80", "0.09"),
    "gemini-4-argon": ("1.20", "6.00", "1.20", "0.06"),
    "gemini-4-hydrogen": ("0.90", "4.50", "0.90", "0.048"),
    "gemini-3.8-flash": ("0.45", "2.25", "0", "0.048"),
    "gemini-3.7-flash": ("0.45", "2.25", "0", "0.048"),
    "gemini-3.6-flash": ("0.45", "2.25", "0", "0.048"),
}
CHANNEL_BY_MODEL = {model: f"xingren-zwaca-{model}" for model in COSTS}
MODEL_BY_CHANNEL = {tag: model for model, tag in CHANNEL_BY_MODEL.items()}

# Only identical, already priced public IDs can acquire an AIHub primary.
AIHUB_URL = "https://aihub.top"
AIHUB_PRIORITY = 60
AIHUB_CHANNEL_BY_MODEL = {
    model: f"xingren-aihub-{model}" for model in ("gemini-4-hydrogen", "gemini-4-neon")
}
TEXT_ROUTES = {
    **{tag: (model, BASE_URL) for model, tag in CHANNEL_BY_MODEL.items()},
    **{tag: (model, AIHUB_URL) for model, tag in AIHUB_CHANNEL_BY_MODEL.items()},
}


def retail_prices(model: str) -> tuple[Decimal, ...]:
    return tuple(Decimal(cost) * MARKUP for cost in COSTS[model])
