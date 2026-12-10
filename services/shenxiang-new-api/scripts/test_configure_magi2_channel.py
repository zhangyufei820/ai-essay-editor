import json
import unittest
from unittest import mock

import configure_magi2_channel as cfg


class Magi2ChannelTests(unittest.TestCase):
    def test_stage_keeps_channel_private_and_only_extends_admin_video_token(self):
        with (
            mock.patch.object(cfg.permissions, "magi2_video_channel_state", side_effect=[(0, "absent"), (92, "staged")]),
            mock.patch.object(cfg.permissions, "mysql", return_value=[["0"]]),
            mock.patch.object(cfg.permissions, "mysql_exec") as channel_write,
            mock.patch.object(cfg.permissions, "ensure_admin_staged_token_models", return_value=1) as token_write,
        ):
            result = cfg.stage("sk-test-only-placeholder-credential")
        self.assertEqual(result, {"state": "staged", "channel_id": 92, "admin_token_caches_deleted": 1})
        self.assertIn(",'','internal','{}'", channel_write.call_args.args[0])
        self.assertNotIn("INSERT INTO models", channel_write.call_args.args[0])
        self.assertNotIn("INSERT INTO abilities", channel_write.call_args.args[0])
        token_write.assert_called_once_with("video", [cfg.MODEL])

    def test_receipt_requires_exact_price_and_verified_mp4_metadata(self):
        quota = "168767"
        other = json.dumps({
            "billing_source": "wallet",
            "group_ratio": 1,
            "magi2_price_version": cfg.PRICE_VERSION,
            "video_seconds": 4,
            "video_resolution": "1080P",
            "request_path": "/v1/videos",
        })
        success = [quota, other, quota, "SUCCESS", "wallet", "/pg/media/files/u-1/test.mp4",
                   "1920", "1080", "true", "1000000"]
        with (
            mock.patch.object(cfg.permissions, "option_value", return_value="500000"),
            mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=cfg.Decimal("7.3")),
            mock.patch.object(cfg.permissions, "mysql_raw", return_value=[success]) as read,
        ):
            cfg.check_receipt(92, 3301)
            self.assertIn("l.channel_id=92", read.call_args.args[0])
            self.assertIn("tok.user_id=1", read.call_args.args[0])
        for field, replacement in ((0, "1"), (3, "FAILURE"), (7, "720"), (8, "false"), (9, "0")):
            row = list(success)
            row[field] = replacement
            with (
                mock.patch.object(cfg.permissions, "option_value", return_value="500000"),
                mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=cfg.Decimal("7.3")),
                mock.patch.object(cfg.permissions, "mysql_raw", return_value=[row]),
            ):
                with self.assertRaises(cfg.ConfigurationError):
                    cfg.check_receipt(92, 3301)


if __name__ == "__main__":
    unittest.main()
