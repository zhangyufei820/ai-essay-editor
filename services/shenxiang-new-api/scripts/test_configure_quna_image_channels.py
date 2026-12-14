import json
import unittest
from decimal import Decimal
from unittest import mock

import configure_quna_image_channels as config
import quna_image as catalog
import sync_app_model_permissions as permissions


IDS = {route.tag: index for index, route in enumerate(catalog.ROUTES, start=101)}
RECEIPTS = [f"{name}={index}" for index, name in enumerate(config.REQUIRED_RECEIPTS, start=51)]


class SpecialImageChannelTest(unittest.TestCase):
    def setUp(self):
        for name, value in (("usd_exchange_rate", Decimal("7.3")), ("option_value", "500000")):
            patch = mock.patch.object(permissions, name, return_value=value)
            patch.start()
            self.addCleanup(patch.stop)

    def test_each_series_has_three_isolated_ordered_routes(self):
        self.assertEqual(len(IDS), 6)
        for version, model in zip(("2.5", "2.6"), catalog.MODELS):
            routes = [route for route in catalog.ROUTES if route.model == model]
            self.assertEqual([route.priority for route in routes], [30, 20, 10])
            self.assertEqual([route.upstream for route in routes], [
                f"gpt-image-{version}-超分", f"gpt-image-{version}-flare-超分", f"gpt-image-{version}-sunburst-超分",
            ])
            self.assertIn("1K／2K／4K 超分", catalog.description(model))
        self.assertEqual(permissions.sanitize_token_models(list(catalog.MANAGED_NAMES)),
                         [name for name in catalog.MANAGED_NAMES if name in catalog.MODELS])

    def test_state_rejects_duplicate_missing_and_mixed_channels(self):
        rows = [[tag, str(channel_id), "staged"] for tag, channel_id in IDS.items()]
        with mock.patch.object(permissions, "mysql") as lookup:
            lookup.return_value = rows
            self.assertEqual(permissions.quna_image_channel_state(), (IDS, "staged"))
            self.assertIn("open_ai_organization", lookup.call_args.args[0])
            for invalid in (rows[:-1], rows + [rows[0]], rows[:-1] + [[rows[-1][0], "106", "published"]]):
                lookup.return_value = invalid
                self.assertEqual(permissions.quna_image_channel_state()[1], "drifted")

    def test_stage_keeps_all_routes_private_and_grants_only_the_admin_image_token(self):
        with (
            mock.patch.object(permissions, "quna_image_channel_state", side_effect=[({}, "absent"), (IDS, "staged")]),
            mock.patch.object(permissions, "mysql", return_value=[["1"]]),
            mock.patch.object(permissions, "mysql_exec") as write,
            mock.patch.object(permissions, "ensure_admin_staged_token_models") as grant,
        ):
            result = config.stage("x" * 30)
        self.assertEqual(result, {"state": "staged", "channel_ids": IDS})
        grant.assert_called_once_with("image", list(catalog.MODELS))
        sql = write.call_args.args[0]
        self.assertEqual(sql.count("INSERT INTO channels"), 6)
        self.assertEqual(sql.count("'','internal',"), 6)
        self.assertNotIn("INSERT INTO models", sql)
        self.assertNotIn("INSERT INTO abilities", sql)
        self.assertNotIn("UPDATE tokens", sql)
        self.assertIn("0.016438356164", sql)

    def test_restage_rejects_a_different_credential(self):
        with (
            mock.patch.object(permissions, "quna_image_channel_state", return_value=(IDS, "staged")),
            mock.patch.object(permissions, "mysql", return_value=[["a" * 64]]),
            mock.patch.object(permissions, "mysql_exec") as write,
        ):
            with self.assertRaises(ValueError):
                config.stage("x" * 30)
        write.assert_not_called()

    def test_receipts_must_cover_both_operations_for_each_model_without_reuse(self):
        for invalid in (RECEIPTS[:-1], [*RECEIPTS, RECEIPTS[0]], [*RECEIPTS[:-1], "26-edit=51"],
                        [*RECEIPTS[:-1], "26-edit=0"], [*RECEIPTS[:-1], "26-other=100"]):
            with self.assertRaises(ValueError):
                config.parse_receipts(invalid)

    def test_receipts_require_current_channel_admin_token_image_and_final_wallet_debit(self):
        receipts = config.parse_receipts(RECEIPTS)
        audits = [{
            "request_path": path, "billing_source": "wallet", "group_ratio": 1,
            "image_price_version": "special-image-cny-v1", "image_output_count": 1,
            "image_total_cny": 0.12, "image_width": 3840, "image_height": 2160, "charged_quota": 8219,
        } for model, path in config.REQUIRED_RECEIPTS.values()]
        with mock.patch.object(permissions, "mysql_raw") as lookup:
            lookup.side_effect = [[["8219", json.dumps(audit)]] for audit in audits]
            config.check_receipts(IDS, receipts)
            for index, call in enumerate(lookup.call_args_list):
                sql = call.args[0]
                self.assertIn("l.channel_id IN (101,102,103)" if index < 2 else "l.channel_id IN (104,105,106)", sql)
                for clause in ("l.user_id=1", "t.user_id=1", "l.type=2", "l.created_at>=c.created_time", config.TOKEN):
                    self.assertIn(clause, sql)
            for changed in ({"image_width": 512}, {"image_total_cny": 0.165}, {"image_output_count": 2},
                            {"billing_source": "subscription"}, {"charged_quota": 0}, {"request_path": "/v1/images/edits"},
                            {"billing_settlement": "image_task_refunded"}, {"billing_settlement": "image_delivery_pending"}):
                lookup.side_effect = [[["8219", json.dumps({**audits[0], **changed})]]]
                with self.assertRaises(ValueError):
                    config.check_receipts(IDS, receipts)

    def test_publish_materializes_only_exact_routes_and_managed_image_tokens(self):
        with (
            mock.patch.object(permissions, "quna_image_channel_state", side_effect=[(IDS, "staged"), (IDS, "published")]),
            mock.patch.object(config, "check_receipts") as check,
            mock.patch.object(permissions, "mysql_raw", return_value=[["fake-token"]]),
            mock.patch.object(permissions, "mysql", return_value=[["30"]]),
            mock.patch.object(permissions, "commit_token_updates", return_value=1) as commit,
        ):
            self.assertEqual(config.publish(RECEIPTS)["abilities"], 30)
        check.assert_called_once_with(IDS, config.parse_receipts(RECEIPTS))
        statements, keys = commit.call_args.args
        self.assertEqual(keys, ["fake-token"])
        sql = "\n".join(statements)
        self.assertNotIn("fake-token", sql)
        self.assertEqual(sql.count("INSERT INTO abilities"), 6)
        self.assertEqual(sql.count("INSERT INTO models"), 2)
        self.assertIn("default,standard,pro,code,internal", sql)
        updates = [s for s in statements if s.startswith("UPDATE tokens")]
        self.assertEqual(len(updates), 2)
        for update in updates:
            self.assertIn("canonical_image_tokens", update)
            self.assertIn("model_limits_enabled=1", update)
            self.assertIn("@publish_models", update)
            self.assertNotIn("超分", update)

    def test_profiles_only_include_public_routable_image_aliases(self):
        active = set()

        def lookup(query):
            if "SELECT id, model_name, COALESCE(tags" in query:
                return [[str(i), name, "image,openai"] for i, name in enumerate(sorted(catalog.MANAGED_NAMES))]
            if "SELECT DISTINCT a.model" in query:
                return [[name] for name in active]
            return []

        with mock.patch.object(permissions, "mysql", side_effect=lookup):
            for published in ([], [catalog.MODELS[0]], list(catalog.MODELS)):
                active.update(published)
                profiles = permissions.model_lists()
                self.assertEqual(set(profiles["image"]) & catalog.MANAGED_NAMES, active)
                for profile in ("codex", "claude", "video"):
                    self.assertTrue(set(profiles[profile]).isdisjoint(catalog.MANAGED_NAMES))

    def test_withdraw_keeps_admin_testing_and_only_revokes_the_two_public_aliases(self):
        with (
            mock.patch.object(permissions, "quna_image_channel_state", side_effect=[(IDS, "published"), (IDS, "staged")]),
            mock.patch.object(permissions, "mysql_raw", return_value=[]),
            mock.patch.object(permissions, "commit_token_updates") as commit,
        ):
            self.assertEqual(config.withdraw()["state"], "staged")
        sql = "\n".join(commit.call_args.args[0])
        self.assertIn("models='',`group`='internal'", sql)
        self.assertIn("canonical_image_tokens", sql)
        self.assertIn("user_id<>1", sql)
        self.assertNotIn("OR a.`group`=", sql)
        self.assertNotIn("DELETE FROM", sql)


if __name__ == "__main__":
    unittest.main()
