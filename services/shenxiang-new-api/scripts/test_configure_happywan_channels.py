from decimal import Decimal
import json
import unittest
from unittest import mock

import configure_happywan_channels as cfg


class HappyWanChannelTests(unittest.TestCase):
    def test_stage_has_no_public_models_or_abilities(self):
        with (
            mock.patch.object(cfg.permissions, "happywan_video_channel_state", side_effect=[
                (0, "absent"), (0, "absent"), (101, "staged"), (102, "staged"),
            ]),
            mock.patch.object(cfg.permissions, "mysql", return_value=[["0"]]),
            mock.patch.object(cfg.permissions, "mysql_exec") as write,
            mock.patch.object(cfg.permissions, "ensure_admin_staged_token_models", return_value=3) as access,
        ):
            result = cfg.stage("sk-test-only-placeholder-credential")
        self.assertEqual(result, {
            "state": "staged",
            "channels": {"happywan": 101, "happywan-prime": 102},
            "token_caches_deleted": 3,
        })
        access.assert_called_once_with("video", list(cfg.MODELS))
        sql = write.call_args.args[0]
        self.assertEqual(sql.count("INSERT INTO channels"), 2)
        self.assertIn(f"{cfg.q(cfg.BASE_URL)},'','internal'", sql)
        for forbidden in ("INSERT INTO abilities", "INSERT INTO models", "UPDATE tokens"):
            self.assertNotIn(forbidden, sql)

    def test_publish_requires_independent_receipts_for_both_public_models(self):
        keys = [f"{model}/480P" for model in cfg.MODELS]
        good = [f"{key}={idx}" for idx, key in enumerate(keys, 1)]
        self.assertEqual(len(cfg.parse_receipts(good)), 2)
        with self.assertRaises(cfg.ConfigurationError):
            cfg.parse_receipts(good[:-1])
        with self.assertRaises(cfg.ConfigurationError):
            cfg.parse_receipts([f"{key}=1" for key in keys])

    def test_receipt_rejects_failed_task_wrong_cost_and_no_result(self):
        quota = "67808"  # ¥0.990 at 500000 quota/CNY intermediary and exchange 7.3
        other = json.dumps({
            "video_seconds": 2,
            "billing_source": "wallet",
            "group_ratio": 1,
            "happywan_price_version": cfg.PRICE_VERSION,
            "video_resolution": "480P",
            "request_path": "/v1/videos",
        })
        with (
            mock.patch.object(cfg.permissions, "option_value", return_value="500000"),
            mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=Decimal("7.3")),
            mock.patch.object(cfg.permissions, "mysql_raw") as read,
        ):
            read.return_value = [[quota, other, quota, "SUCCESS", "wallet", "128"]]
            cfg.check_receipt("happywan-prime", "480P", 102, 3301)
            self.assertIn("l.channel_id=102", read.call_args.args[0])
            self.assertIn("tok.user_id=1", read.call_args.args[0])
            for row in [
                [quota, other, quota, "FAILURE", "wallet", "128"],
                ["1", other, quota, "SUCCESS", "wallet", "128"],
                [quota, other, quota, "SUCCESS", "wallet", "0"],
            ]:
                read.return_value = [row]
                with self.assertRaises(cfg.ConfigurationError):
                    cfg.check_receipt("happywan-prime", "480P", 102, 3301)


if __name__ == "__main__":
    unittest.main()
