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
        self.assertIn(f"WHERE name={cfg.q(cfg.TOKEN_NAME)} AND deleted_at IS NULL AND model_limits_enabled=1", sql)
        for group in cfg.PUBLIC_GROUPS:
            self.assertIn(f"SELECT '{group}',{cfg.q(cfg.MODEL)},c.id,", sql)
        self.assertNotIn("UPDATE users", sql)
        self.assertNotIn("subscription", sql)
        self.assertNotIn("'special'", sql)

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


if __name__ == "__main__":
    unittest.main()
