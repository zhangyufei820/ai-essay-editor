import json
import unittest
from unittest import mock

import configure_flux31_channel as flux


class Flux31ChannelTest(unittest.TestCase):
    def test_stage_only_updates_price_and_isolated_channel(self):
        with mock.patch.object(flux.permissions, "flux31_channel_state", side_effect=[(0, "absent"), (42, "staged")]), \
             mock.patch.object(flux, "ensure_isolated"), \
             mock.patch.object(flux.permissions, "ensure_admin_staged_token_models") as token_access, \
             mock.patch.object(flux.permissions, "usd_exchange_rate", return_value=flux.Decimal("7.3")), \
             mock.patch.object(flux.permissions, "mysql_exec") as write:
            result = flux.stage("sk-" + "x" * 24)
        self.assertEqual(result, {"state": "staged", "channel_id": 42})
        token_access.assert_called_once_with("image", [flux.MODEL])
        sql = write.call_args.args[0]
        self.assertIn("'','internal','{}'", sql)
        for statement in ("INSERT INTO models", "INSERT INTO abilities", "UPDATE tokens"):
            self.assertNotIn(statement, sql)

    def test_receipt_requires_wallet_charge_and_verified_output(self):
        audit = {
            "request_path": flux.PATH, "billing_source": "wallet", "group_ratio": 1,
            "flux31_price_version": flux.PRICE_VERSION, "image_output_count": 1,
            "image_width": 1024, "image_height": 1024, "charged_quota": 11301,
        }
        with mock.patch.object(flux.permissions, "usd_exchange_rate", return_value=flux.Decimal("7.3")), \
             mock.patch.object(flux.permissions, "option_value", return_value="500000"), \
             mock.patch.object(flux.permissions, "mysql_raw") as query:
            query.return_value = [["11301", json.dumps(audit)]]
            flux.check_receipt(42, 91)
            sql = query.call_args.args[0]
            for clause in ("l.id=91", "l.channel_id=42", "l.user_id=1", "t.user_id=1", "l.created_at>=c.created_time"):
                self.assertIn(clause, sql)
            query.return_value = [["11301", json.dumps({**audit, "image_width": 512})]]
            with self.assertRaises(ValueError):
                flux.check_receipt(42, 91)

    def test_refresh_edit_requires_edit_receipt_and_only_changes_listing(self):
        with mock.patch.object(flux.permissions, "flux31_channel_state", return_value=(42, "published")), \
             mock.patch.object(flux, "ensure_isolated"), mock.patch.object(flux, "check_receipt") as receipt, \
             mock.patch.object(flux.permissions, "mysql_exec") as write:
            self.assertEqual(flux.refresh_edit(92)["verified_edit_receipt"], 92)
        receipt.assert_called_once_with(42, 92, edit=True)
        sql = write.call_args.args[0]
        self.assertIn("UPDATE models", sql)
        self.assertIn("/v1/images/edits", sql)
        self.assertNotIn("UPDATE tokens", sql)

    def test_publish_changes_only_canonical_tokens_after_receipt(self):
        with mock.patch.object(flux.permissions, "flux31_channel_state", side_effect=[(42, "staged"), (42, "published")]), \
             mock.patch.object(flux, "ensure_isolated"), \
             mock.patch.object(flux, "check_receipt") as receipt, \
             mock.patch.object(flux.permissions, "usd_exchange_rate", return_value=flux.Decimal("7.3")), \
             mock.patch.object(flux.permissions, "mysql_raw", return_value=[]), \
             mock.patch.object(flux.permissions, "commit_token_updates", return_value=0) as write:
            self.assertEqual(flux.publish(91), {"state": "published", "token_caches_deleted": 0})
        receipt.assert_called_once_with(42, 91)
        sql = "\n".join(write.call_args.args[0])
        self.assertIn("canonical_image_tokens", sql)
        self.assertIn("model_limits_enabled=1", sql)
        self.assertIn("default,standard,pro,code,internal", sql)
        self.assertIn("INSERT INTO models", sql)
        self.assertIn("INSERT INTO abilities", sql)


if __name__ == "__main__":
    unittest.main()
