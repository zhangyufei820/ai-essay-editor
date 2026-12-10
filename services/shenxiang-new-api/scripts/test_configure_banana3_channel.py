from decimal import Decimal, ROUND_HALF_UP
import json
from pathlib import Path
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import configure_banana3_channel as cfg


class Banana3CatalogTests(unittest.TestCase):
    def test_stage_has_no_model_abilities_or_token_updates(self):
        with (
            mock.patch.object(cfg.permissions, "banana3_channel_state", side_effect=[(0, "absent"), (90, "staged")]),
            mock.patch.object(cfg.permissions, "mysql", return_value=[["0"]]),
            mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=Decimal("7.3")),
            mock.patch.object(cfg.permissions, "mysql_exec") as write,
        ):
            result = cfg.stage("sk-synthetic-channel-credential")
        sql = write.call_args.args[0]
        self.assertEqual(result, {"state": "staged"})
        self.assertIn(f"({cfg.CHANNEL_TYPE},", sql)
        self.assertIn(f"{cfg.q(cfg.BASE_URL)},'','internal'", sql)
        for forbidden in ("INSERT INTO abilities", "INSERT INTO models", "UPDATE tokens"):
            self.assertNotIn(forbidden, sql)

    def test_receipts_have_distinct_ids_and_match_audited_tier(self):
        names = list(cfg.RECEIPTS)
        receipts = cfg.parse_receipts([f"{name}={index}" for index, name in enumerate(names, 1)])
        with self.assertRaises(cfg.ConfigurationError):
            cfg.parse_receipts([f"{name}=1" for name in names])
        with self.assertRaises(cfg.ConfigurationError):
            cfg.parse_receipts([f"{name}={index}" for index, name in enumerate(names[1:], 1)])

        read_rows = []
        for endpoint, resolution in cfg.RECEIPTS.values():
            quota = int((cfg.OUTPUT_CNY[resolution] * Decimal("500000") / Decimal("7.3"))
                        .quantize(Decimal("1"), ROUND_HALF_UP))
            read_rows.append([[str(quota), json.dumps({
                "request_path": cfg.ENDPOINTS[endpoint],
                "billing_source": "wallet",
                "banana3_price_version": cfg.PRICE_VERSION,
                "image_resolution": resolution,
                "image_output_count": 1,
                "charged_quota": quota,
            })]])
        with (
            mock.patch.object(cfg.permissions, "option_value", return_value="500000"),
            mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=Decimal("7.3")),
            mock.patch.object(cfg.permissions, "mysql_raw", side_effect=read_rows) as read,
        ):
            cfg.check_receipts(90, receipts)
            for call in read.call_args_list:
                self.assertIn("l.channel_id=90", call.args[0])
                self.assertIn("t.user_id=1", call.args[0])
            read.reset_mock(side_effect=True)
            recorded = json.loads(read_rows[-1][0][1])
            recorded["billing_source"] = "subscription"
            read_rows[-1][0][1] = json.dumps(recorded)
            read.side_effect = read_rows
            with self.assertRaisesRegex(cfg.ConfigurationError, "chat-1k"):
                cfg.check_receipts(90, receipts)

    def test_publish_only_changes_managed_image_profile(self):
        with mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=Decimal("7.3")):
            statements = cfg.publish_statements(90)
        sql = "\n".join(statements)
        self.assertEqual(statements[0], "START TRANSACTION;")
        self.assertEqual(statements[-1], "COMMIT;")
        self.assertIn(f"UPDATE tokens {cfg.permissions.canonical_image_token_join()}", sql)
        self.assertIn(f"WHERE {cfg.image_tokens_missing_model()}", sql)
        for group in cfg.PUBLIC_GROUPS:
            self.assertIn(f"SELECT '{group}',{cfg.q(cfg.MODEL)},c.id,", sql)
        self.assertNotIn("UPDATE users", sql)
        self.assertNotIn("subscription", sql)
        self.assertNotIn("'special'", sql)

    def test_publish_eight_k_requires_verified_output_and_wallet_receipt(self):
        audit = {
            "request_path": cfg.ENDPOINTS["image-generation"],
            "billing_source": "wallet",
            "banana3_price_version": cfg.EIGHT_K_PRICE_VERSION,
            "image_resolution": "8K",
            "image_output_count": 1,
            "charged_quota": 17329,
            "image_width": 8192,
            "image_height": 8192,
            "image_format": "jpeg",
        }
        with (
            mock.patch.object(cfg.permissions, "banana3_channel_state", return_value=(90, "published")),
            mock.patch.object(cfg.permissions, "mysql", side_effect=[[["0"]], [["0"]], [["1"]]] * 2),
            mock.patch.object(cfg.permissions, "option_value", side_effect=lambda key: (
                "true" if key == cfg.EIGHT_K_PUBLIC_OPTION else "500000"
            )),
            mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=Decimal("7.3")),
            mock.patch.object(cfg.permissions, "mysql_raw", side_effect=[
                [["17329", json.dumps({**audit, "image_width": 4096})]],
                [["17329", json.dumps(audit)]],
            ]) as read,
            mock.patch.object(cfg.permissions, "mysql_exec") as write,
        ):
            with self.assertRaisesRegex(cfg.ConfigurationError, "产物"):
                cfg.publish_eight_k(["generate-8k=123"])
            write.assert_not_called()
            self.assertEqual(cfg.publish_eight_k(["generate-8k=124"]), {"state": "published", "eight_k": "enabled"})
        self.assertIn("l.id=124 AND l.channel_id=90", read.call_args.args[0])
        self.assertIn("t.user_id=1", read.call_args.args[0])
        self.assertIn("'NanoBanana3Public8K','true'", write.call_args.args[0])

    def test_publish_cache_invalidation_uses_same_token_selection_as_update(self):
        receipts = {name: index for index, name in enumerate(cfg.RECEIPTS, 1)}
        with (
            mock.patch.object(cfg.permissions, "banana3_channel_state", side_effect=[(90, "staged"), (90, "published")]),
            mock.patch.object(cfg.permissions, "mysql", return_value=[["0"]]),
            mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=Decimal("7.3")),
            mock.patch.object(cfg.permissions, "mysql_raw", return_value=[["canonical-key"]]) as read,
            mock.patch.object(cfg.permissions, "commit_token_updates", return_value=1) as commit,
            mock.patch.object(cfg, "check_receipts"),
        ):
            self.assertEqual(cfg.publish(receipts), {"state": "published", "token_caches_deleted": 1})
        token_selection = f"tokens {cfg.permissions.canonical_image_token_join()}"
        self.assertIn(f"FROM {token_selection} WHERE {cfg.image_tokens_missing_model()}", read.call_args.args[0])
        statements, cache_keys = commit.call_args.args
        token_write = next(sql for sql in statements if sql.startswith("UPDATE tokens "))
        self.assertIn(f"UPDATE {token_selection}", token_write)
        self.assertIn(f"WHERE {cfg.image_tokens_missing_model()}", token_write)
        self.assertEqual(cache_keys, ["canonical-key"])

    def test_sync_only_repairs_the_published_provider_route(self):
        rows = [
            ["90", cfg.MODEL, "0", "100", cfg.TAG, ",".join(cfg.PUBLIC_GROUPS)],
            ["91", cfg.MODEL, "0", "100", "foreign-route", "default"],
        ]

        def read(query):
            if "FROM channels" in query and "ORDER BY id" in query:
                return rows
            if "SELECT model_name FROM models" in query:
                return [[cfg.MODEL]]
            return []

        with (
            mock.patch.object(cfg.permissions, "mysql", side_effect=read),
            mock.patch.object(cfg.permissions, "banana3_channel_state", side_effect=[(90, "published"), (90, "staged")]),
            mock.patch.object(cfg.permissions, "active_groups", return_value=["default", "special"]),
            mock.patch.object(cfg.permissions, "monitor_disabled_ability_pairs", return_value=set()),
            mock.patch.object(cfg.permissions, "mysql_exec") as write,
        ):
            cfg.permissions.sync_abilities()
            published = write.call_args.args[0]
            cfg.permissions.sync_abilities()
            staged = write.call_args.args[0]
        for group in cfg.PUBLIC_GROUPS:
            ability = f"SELECT '{group}', '{cfg.MODEL}', 90,"
            self.assertIn(ability, published)
            self.assertNotIn(ability, staged)
        self.assertNotIn(f"'{cfg.MODEL}', 91,", published)
        self.assertNotIn(f"SELECT 'special', '{cfg.MODEL}',", published)

    def test_catalog_keeps_shared_gemini_path_parameterized(self):
        self.assertEqual(cfg.CATALOG_ENDPOINTS["gemini"], "/v1beta/models/{model}:generateContent")
        self.assertEqual(cfg.ENDPOINTS["gemini"], f"/v1beta/models/{cfg.MODEL}:generateContent")
        with mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=Decimal("7.3")):
            statements = cfg.publish_statements(90)
        self.assertIn(cfg.CATALOG_ENDPOINTS["gemini"], "\n".join(statements))


if __name__ == "__main__":
    unittest.main()
