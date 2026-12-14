import re
import unittest
from unittest.mock import patch

from codex_claude_routes import CODEX_CLAUDE_ROUTES
import configure_claude_completion as completion


class ConfigureClaudeCompletionTest(unittest.TestCase):
    def test_aihub_fallback_is_preserved_without_promotion_or_reactivation(self) -> None:
        sync = completion.sync
        tag = sync.AIHUB_CLAUDE_TAG
        models = sync.AIHUB_CLAUDE_MODELS
        self.assertEqual(len(models), 8)
        self.assertEqual(set(models), set(sync.CLAUDE_STABLE_PRICES))
        self.assertTrue(set(models).issubset(sync.CLAUDE_ALLOWED_MODELS))
        self.assertIn(tag, sync.CLAUDE_CHANNEL_TAGS_BY_GROUP["kiro-stable"])
        for route in CODEX_CLAUDE_ROUTES:
            if route.channel_tag == tag:
                self.assertEqual((route.group, route.channel_type, route.protocol), ("kiro-stable", 1, "messages"))

        channels = [["280", ",".join(models), "-20", "100", tag, "kiro-stable"]]
        with (
            patch.object(sync, "active_groups", return_value=["default", "kiro-stable"]),
            patch.object(sync, "monitor_disabled_ability_pairs", return_value=set()),
            patch.object(sync, "banana3_channel_state", return_value=(0, "absent")),
            patch.object(sync, "flux31_channel_state", return_value=(0, "absent")),
            patch.object(sync, "mysql", side_effect=[channels, [[model] for model in models], []]) as query,
            patch.object(sync, "mysql_exec") as write,
        ):
            sync.sync_abilities()
            sync.prefer_aihub_routes(apply=True)

        sql = write.call_args.args[0]
        self.assertNotIn("SELECT 'kiro-stable', 'claude-", sql)
        guard = next(line for line in sql.splitlines() if f"WHERE c.tag = '{tag}' AND NOT (" in line)
        self.assertIn("c.type = 1", guard)
        self.assertIn("c.model_mapping", guard)
        for model in models:
            self.assertIn(f"'{model}'", guard)
        exclusive = next(line for line in sql.splitlines() if line.startswith("UPDATE abilities SET enabled = 0 WHERE model IN (") and "claude-opus-5-5" in line)
        self.assertIn(tag, exclusive)
        eligible = query.call_args.args[0].split("fallback_priorities AS", 1)[0]
        self.assertIn(f"COALESCE(c.tag, '') <> '{tag}'", eligible)

    def test_route_selection_contains_only_approved_model_sources(self) -> None:
        tags = completion.selected_routes([])
        self.assertEqual(
            {completion.sync.CLAUDE_COMPLETION_CHANNELS[tag][1] for tag in tags},
            {"claude-fable-5-1", "claude-opus-5", "claude-opus-5-5", "claude-sonnet-5-5"},
        )
        self.assertEqual(len(tags), 4)

    def test_activation_uses_existing_credentials_and_atomic_pricing(self) -> None:
        tags = completion.selected_routes(["claude-sonnet-5-5"])
        source = "xingren-claude-geek2api-primary"
        with patch.object(completion.sync, "claude_model_publish_statements", return_value=["UPDATE test_price;"]) as pricing:
            sql = completion.build_activation_sql(tags, {source: (42, "f" * 64)})

        self.assertIn("START TRANSACTION;", sql)
        self.assertIn("FROM channels WHERE id = 42 FOR UPDATE;", sql)
        self.assertIn("SHA2(CONCAT(base_url, 0x00, `key`), 256)", sql)
        self.assertIn("source.`key`", sql)
        self.assertIn(
            f"REGEXP_REPLACE(source.base_url, {completion.sync.sql_quote(completion.ROUTE_BASE_URL_SUFFIX)}, '', 1, 1, 'c')",
            sql,
        )
        self.assertIn("INSERT INTO abilities", sql)
        self.assertIn("UPDATE test_price;\nCOMMIT;", sql)
        self.assertNotIn("UPDATE channels SET", sql)
        self.assertNotIn("moonapix", sql)
        self.assertNotIn("https://", sql)
        pricing.assert_called_once_with(
            {"claude-sonnet-5-5": completion.sync.CLAUDE_COMPLETION_PRICES["claude-sonnet-5-5"]},
        )

    def test_legacy_staging_matches_codex_route_registry(self) -> None:
        routes = {route.channel_tag: route for route in CODEX_CLAUDE_ROUTES}
        for tag, (_, model, _) in completion.sync.CODEX_LEGACY_CLAUDE_CHANNELS.items():
            with self.subTest(model=model):
                route = routes[tag]
                self.assertEqual(route.model, model)
                self.assertEqual(route.group, completion.sync.CLAUDE_COMPLETION_GROUP)
                self.assertEqual(route.channel_type, 1)

    def test_legacy_activation_adds_only_a_low_priority_route_with_existing_pricing(self) -> None:
        model = "claude-opus-4-6"
        tag, = completion.selected_routes([model], codex_legacy=True)
        source = "xingren-claude-expanded-pdhlzy-fable-5-1"
        with patch.object(completion.sync, "claude_model_publish_statements") as pricing:
            sql = completion.build_activation_sql((tag,), {source: (42, "f" * 64)})

        self.assertIn("FROM channels WHERE id = 42 FOR UPDATE;", sql)
        self.assertIn("AND status = 1 AND COALESCE(channels.type, 0) = 1", sql)
        self.assertIn("SHA2(CONCAT(base_url, 0x00, `key`), 256)", sql)
        self.assertIn("WHERE `key` = 'ModelRatio' FOR UPDATE", sql)
        self.assertIn("FROM models WHERE model_name = 'claude-opus-4-6' AND status = 1", sql)
        self.assertIn(f"VALUES ('kiro-stable', '{model}', @claude_channel_id, 1, -10, 100, '{tag}')", sql)
        self.assertNotIn("UPDATE channels", sql)
        self.assertNotIn("UPDATE options", sql)
        self.assertNotIn("INSERT INTO models", sql)
        self.assertNotIn("UPDATE models", sql)
        self.assertTrue(sql.endswith("COMMIT;\n"))
        pricing.assert_not_called()

    def test_legacy_source_requires_active_verified_channel(self) -> None:
        tags = completion.selected_routes(["claude-fable-5"], codex_legacy=True)
        source = "xingren-claude-expanded-pdhlzy-fable-5-1"
        with patch.object(completion.sync, "mysql", return_value=[["42", "f" * 64]]) as read:
            self.assertEqual(completion.source_identities(tags), {source: (42, "f" * 64)})
        sql = read.call_args.args[0]
        self.assertIn(f"FROM channels WHERE tag = '{source}'", sql)
        self.assertIn(f"AND status = 1 AND COALESCE(channels.type, 0) = 1 AND channels.tag = '{source}'", sql)

        with patch.object(completion.sync, "mysql", return_value=[["42", ""]]):
            with self.assertRaisesRegex(RuntimeError, "existing Claude source"):
                completion.source_identities(tags)

    def test_legacy_abilities_are_isolated_without_pruning_original_model(self) -> None:
        model = "claude-opus-4-6"
        tag, = completion.selected_routes([model], codex_legacy=True)
        channels = [
            ["611", model, "-10", "100", tag, "kiro-stable"],
            ["9", model, "30", "50", "xingren-claude-moonapix-fallback", "kiro-stable"],
        ]
        with (
            patch.object(completion.sync, "active_groups", return_value=["default", "kiro-stable"]),
            patch.object(completion.sync, "monitor_disabled_ability_pairs", return_value=set()),
            patch.object(completion.sync, "banana3_channel_state", return_value=(0, "absent")),
            patch.object(completion.sync, "flux31_channel_state", return_value=(0, "absent")),
            patch.object(completion.sync, "mysql", side_effect=[channels, [[model]]]),
            patch.object(completion.sync, "mysql_exec") as write,
        ):
            completion.sync.sync_abilities()

        sql = write.call_args.args[0]
        self.assertTrue(any(f"SELECT 'kiro-stable', '{model}', 9, 1," in line for line in sql.splitlines()))
        self.assertFalse(any(f"SELECT 'kiro-stable', '{model}', 611," in line for line in sql.splitlines()))
        self.assertIn(f"WHERE c.tag = '{tag}' AND NOT (", sql)
        self.assertIn(f"AND a.model = '{model}' AND a.`group` = 'kiro-stable'", sql)

    def test_route_base_url_keeps_origin_and_non_version_path(self) -> None:
        for source, expected in (
            ("https://example.invalid", "https://example.invalid"),
            ("https://example.invalid/", "https://example.invalid"),
            ("https://example.invalid/v1", "https://example.invalid"),
            ("https://example.invalid/v1/", "https://example.invalid"),
            ("https://example.invalid/proxy/v1///", "https://example.invalid/proxy"),
            ("https://example.invalid/v10/", "https://example.invalid/v10"),
            ("https://example.invalid/v1/proxy/", "https://example.invalid/v1/proxy"),
        ):
            with self.subTest(source=source):
                self.assertEqual(re.sub(completion.ROUTE_BASE_URL_SUFFIX, "", source, count=1), expected)

    def test_dry_run_and_manually_disabled_route_leave_configuration_alone(self) -> None:
        tags = completion.selected_routes(["claude-opus-5"])
        with (
            patch.object(completion, "inspect_routes", return_value={tags[0]: "pending"}),
            patch.object(completion, "source_identities", return_value={}),
            patch.object(completion, "build_activation_sql", return_value="sql"),
            patch.object(completion.sync, "parse_json_option", return_value={"kiro-stable": 0.22}),
            patch.object(completion.sync, "mysql_exec") as write,
        ):
            report = completion.run(tags, apply=False)
            self.assertEqual(report["routes"], [{"model": "claude-opus-5", "state": "pending"}])
            write.assert_not_called()

        with (
            patch.object(completion, "inspect_routes", return_value={tags[0]: "disabled"}),
            patch.object(completion, "source_identities") as source,
            patch.object(completion.sync, "mysql_exec") as write,
        ):
            report = completion.run(tags, apply=True)
            self.assertEqual(report["routes"], [{"model": "claude-opus-5", "state": "disabled"}])
            source.assert_not_called()
            write.assert_not_called()

    def test_periodic_sync_cannot_create_or_enable_completion_abilities(self) -> None:
        model = "claude-fable-5-1"
        tag, = completion.selected_routes([model])
        channels = [
            ["611", model, "20", "100", tag, "kiro-stable"],
            ["9", model, "10", "100", "xingren-claude-moonapix-fallback", "kiro-stable"],
        ]
        with (
            patch.object(completion.sync, "active_groups", return_value=["default", "kiro-stable"]),
            patch.object(completion.sync, "monitor_disabled_ability_pairs", return_value=set()),
            patch.object(completion.sync, "banana3_channel_state", return_value=(0, "absent")),
            patch.object(completion.sync, "flux31_channel_state", return_value=(0, "absent")),
            patch.object(completion.sync, "mysql", side_effect=[channels, [[model]]]),
            patch.object(completion.sync, "mysql_exec") as write,
        ):
            completion.sync.sync_abilities()

        sql = write.call_args.args[0]
        self.assertNotIn(f"SELECT 'kiro-stable', '{model}'", sql)
        self.assertIn(f"WHERE c.tag = '{tag}' AND NOT (", sql)
        self.assertIn(f"AND a.model = '{model}' AND a.`group` = 'kiro-stable'", sql)

    def test_repricing_updates_only_existing_route_price_options(self) -> None:
        tags = completion.selected_routes([])
        with (
            patch.object(completion, "inspect_routes", return_value=dict.fromkeys(tags, "enabled")),
            patch.object(completion.sync, "parse_json_option", return_value={"kiro-stable": 0.22}),
            patch.object(completion.sync, "usd_exchange_rate", return_value=completion.sync.Decimal("7.3")),
            patch.object(completion.sync, "mysql_exec") as write,
        ):
            preview = completion.run(tags, apply=False, pricing_only=True)
            write.assert_not_called()
            self.assertEqual(completion.run(tags, apply=True, pricing_only=True)["prices_cny_per_million"], preview["prices_cny_per_million"])

        sql = write.call_args.args[0]
        self.assertIn("FOR UPDATE", sql)
        self.assertIn("billing_setting.billing_expr", sql)
        self.assertIn("UPDATE models SET description", sql)
        self.assertNotIn("INSERT INTO models", sql)
        self.assertNotIn("INSERT INTO channels", sql)
        self.assertNotIn("UPDATE channels", sql)
        self.assertNotIn("abilities", sql)
        self.assertTrue(sql.endswith("COMMIT;"))
