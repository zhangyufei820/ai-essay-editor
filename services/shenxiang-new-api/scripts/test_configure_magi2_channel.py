import json
import sqlite3
import unittest
from unittest import mock

import configure_magi2_channel as cfg


def matching_catalog_row():
    return [
        cfg.DESCRIPTION,
        "",
        "video,magi",
        "13",
        '{"openai-video":"/v1/videos"}',
        "1",
        "0",
        "0",
    ]


def isolation_results(catalog_rows):
    return [[ ["0"] ], [["0"]], [["0"]], catalog_rows]


class Magi2ChannelTests(unittest.TestCase):
    def test_stage_keeps_channel_private_and_only_extends_admin_video_token(self):
        def mysql_rows(query):
            if "FROM models" in query:
                return [matching_catalog_row()]
            return [["0"]]

        with (
            mock.patch.object(cfg.permissions, "magi2_video_channel_state", side_effect=[(0, "absent"), (92, "staged")]),
            mock.patch.object(cfg.permissions, "mysql", side_effect=mysql_rows),
            mock.patch.object(cfg.permissions, "mysql_exec") as channel_write,
            mock.patch.object(cfg.permissions, "ensure_admin_staged_token_models", return_value=1) as token_write,
        ):
            result = cfg.stage("sk-test-only-placeholder-credential")
        self.assertEqual(result, {"state": "staged", "channel_id": 92, "admin_token_caches_deleted": 1})
        self.assertIn(",'','internal','{}'", channel_write.call_args.args[0])
        self.assertNotIn("INSERT INTO models", channel_write.call_args.args[0])
        self.assertNotIn("INSERT INTO abilities", channel_write.call_args.args[0])
        token_write.assert_called_once_with("video", [cfg.MODEL])

    def test_isolation_reuses_exact_catalog_entry_or_allows_missing_entry(self):
        legacy = [cfg.LEGACY_DESCRIPTION, *matching_catalog_row()[1:]]
        for catalog_rows in ([matching_catalog_row()], [legacy], []):
            with self.subTest(catalog_rows=bool(catalog_rows)):
                with mock.patch.object(
                    cfg.permissions, "mysql", side_effect=isolation_results(catalog_rows),
                ):
                    cfg.ensure_isolated(92, staged=True)

    def test_isolation_rejects_mismatched_or_duplicate_catalog_rows(self):
        for index, replacement in ((0, "unexpected description"), (3, "99"), (4, "{}"), (5, "0")):
            row = matching_catalog_row()
            row[index] = replacement
            with self.subTest(field=index):
                with mock.patch.object(
                    cfg.permissions, "mysql", side_effect=isolation_results([row]),
                ):
                    with self.assertRaises(cfg.ConfigurationError):
                        cfg.ensure_isolated(92, staged=True)

        duplicate_rows = [matching_catalog_row(), matching_catalog_row()]
        with mock.patch.object(
            cfg.permissions, "mysql", side_effect=isolation_results(duplicate_rows),
        ):
            with self.assertRaises(cfg.ConfigurationError):
                cfg.ensure_isolated(92, staged=True)

    def test_isolation_rejects_channel_and_ability_conflicts(self):
        for query_index in range(3):
            responses = [[["0"]] for _ in range(query_index)] + [[ ["1"] ]]
            with self.subTest(query_index=query_index):
                with mock.patch.object(cfg.permissions, "mysql", side_effect=responses):
                    with self.assertRaises(cfg.ConfigurationError):
                        cfg.ensure_isolated(92, staged=True)

    def test_public_refresh_requires_expanded_receipt_and_preserves_active_routes(self):
        for expanded in (False, True):
            with (
                self.subTest(expanded=expanded),
                mock.patch.object(cfg.permissions, "magi2_video_channel_state", return_value=(92, "published")),
                mock.patch.object(cfg, "ensure_isolated"),
                mock.patch.object(cfg, "check_receipt", return_value=expanded),
                mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=cfg.Decimal("7.3")),
                mock.patch.object(cfg.permissions, "mysql_exec") as write,
                mock.patch.object(cfg.permissions, "model_lists", return_value={"video": [cfg.MODEL]}),
                mock.patch.object(cfg.permissions, "sync_user_video_tokens", return_value={}),
            ):
                self.assertEqual(cfg.publish(3302), {"state": "published"})
                if expanded:
                    sql = write.call_args.args[0]
                    self.assertIn(cfg.DESCRIPTION, sql)
                    self.assertIn(cfg.permissions.decimal_to_expr_literal(cfg.Decimal("0.616") / cfg.Decimal("7.3")), sql)
                    self.assertNotIn("UPDATE channels", sql)
                    self.assertNotIn("INSERT INTO abilities", sql)
                else:
                    write.assert_not_called()

    def test_first_publication_sets_the_price_and_copy_from_the_receipt(self):
        for expanded, description, price in (
            (False, cfg.LEGACY_DESCRIPTION, "2.464"),
            (True, cfg.DESCRIPTION, "0.616"),
        ):
            with (
                self.subTest(expanded=expanded),
                mock.patch.object(cfg.permissions, "magi2_video_channel_state",
                                  side_effect=[(92, "staged"), (92, "published")]),
                mock.patch.object(cfg, "ensure_isolated"),
                mock.patch.object(cfg, "check_receipt", return_value=expanded) as verify,
                mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=cfg.Decimal("7.3")),
                mock.patch.object(cfg.permissions, "mysql_exec") as write,
                mock.patch.object(cfg.permissions, "model_lists", return_value={"video": [cfg.MODEL]}),
                mock.patch.object(cfg.permissions, "sync_user_video_tokens", return_value={}),
            ):
                cfg.publish(3302)
                verify.assert_called_once_with(92, 3302)
                sql = write.call_args.args[0]
                self.assertIn(description, sql)
                self.assertIn(cfg.permissions.decimal_to_expr_literal(cfg.Decimal(price) / cfg.Decimal("7.3")), sql)
                self.assertIn("INSERT INTO abilities", sql)

    def test_receipt_rejects_refunds_duplicate_charges_and_wrong_tokens(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.create_function("JSON_UNQUOTE", 1, lambda value: value)
        db.create_function("IF", 3, lambda condition, a, b: a if condition else b)
        db.executescript("""
            CREATE TABLE tokens (id, user_id, name, status, deleted_at);
            CREATE TABLE channels (id, created_time);
            INSERT INTO channels VALUES (92, 1);
            CREATE TABLE logs (id, token_id, user_id, channel_id, type, model_name, quota, other, created_at);
            CREATE TABLE tasks (task_id, user_id, channel_id, quota, status, private_data, data, created_at);
        """)
        db.execute("INSERT INTO tokens VALUES (55, 1, ?, 1, NULL)", (cfg.TOKEN_NAME,))
        other = {
            "task_id": "completed", "billing_source": "wallet", "group_ratio": 1,
            "magi2_price_version": cfg.PRICE_VERSION, "video_seconds": 6, "video_aspect_ratio": "9:16",
            "video_resolution": "1080P", "request_path": "/v1/videos",
        }
        metadata = {"width": 1080, "height": 1920, "output_verified": "true", "actual_bytes": 12000, "duration": 6}
        db.execute("INSERT INTO tasks VALUES ('completed', 1, 92, 253151, 'SUCCESS', ?, ?, 2)", (
            json.dumps({"billing_source": "wallet", "result_url": "/files/test.mp4", "token_id": 55}),
            json.dumps({"playground_media": {"item": {"metadata": metadata}}}),
        ))
        db.execute("INSERT INTO logs VALUES (3312, 55, 1, 92, 2, ?, 253151, ?, 2)", (cfg.MODEL, json.dumps(other)))
        db.execute("INSERT INTO logs VALUES (3313, 55, 1, 92, 6, ?, 253151, ?, 3)",
                   (cfg.MODEL, json.dumps({"task_id": "another"})))
        db.execute("INSERT INTO logs VALUES (3314, 55, 1, 92, 2, ?, 0, ?, 4)", (cfg.MODEL, json.dumps(other)))

        def query(sql):
            return [list(map(str, row)) for row in db.execute(sql)]

        with (
            mock.patch.object(cfg.permissions, "mysql_raw", side_effect=query),
            mock.patch.object(cfg.permissions, "option_value", return_value="500000"),
            mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=cfg.Decimal("7.3")),
        ):
            self.assertTrue(cfg.check_receipt(92, 3312))
            for log_type in (6, 2):
                db.execute("UPDATE logs SET type=?, other=? WHERE id=3313", (log_type, json.dumps(other)))
                with self.assertRaises(cfg.ConfigurationError):
                    cfg.check_receipt(92, 3312)
            db.execute("DELETE FROM logs WHERE id=3313")
            db.execute("UPDATE tasks SET private_data=json_set(private_data,'$.token_id',56)")
            with self.assertRaises(cfg.ConfigurationError):
                cfg.check_receipt(92, 3312)
            db.execute("UPDATE tasks SET private_data=json_set(private_data,'$.token_id',55)")
            db.execute("INSERT INTO tokens VALUES (54, 1, ?, 1, NULL)", (cfg.TOKEN_NAME,))
            with self.assertRaises(cfg.ConfigurationError):
                cfg.check_receipt(92, 3312)

    def test_receipt_requires_exact_price_and_verified_mp4_metadata(self):
        quota = "168767"
        other = json.dumps({
            "billing_source": "wallet",
            "group_ratio": 1,
            "magi2_price_version": cfg.PRICE_VERSION,
            "video_seconds": 4,
            "video_aspect_ratio": "16:9",
            "video_resolution": "1080P",
            "request_path": "/v1/videos",
        })
        success = [quota, other, quota, "SUCCESS", "wallet", "/pg/media/files/u-1/test.mp4",
                   "1920", "1080", "true", "1000000", "4"]
        with (
            mock.patch.object(cfg.permissions, "option_value", return_value="500000"),
            mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=cfg.Decimal("7.3")),
            mock.patch.object(cfg.permissions, "mysql_raw", return_value=[success]) as read,
        ):
            cfg.check_receipt(92, 3301)
            self.assertIn("l.channel_id=92", read.call_args.args[0])
            self.assertIn("tokens.user_id=1", read.call_args.args[0])
        portrait = list(success)
        portrait[0] = portrait[2] = "253151"
        portrait[1] = json.dumps({**json.loads(other), "video_seconds": 6, "video_aspect_ratio": "9:16"})
        portrait[6:8] = ["1080", "1920"]
        portrait[10] = "6"
        with (
            mock.patch.object(cfg.permissions, "option_value", return_value="500000"),
            mock.patch.object(cfg.permissions, "usd_exchange_rate", return_value=cfg.Decimal("7.3")),
            mock.patch.object(cfg.permissions, "mysql_raw", return_value=[portrait]),
        ):
            self.assertTrue(cfg.check_receipt(92, 3312))
            portrait[2] = "168767"
            with self.assertRaises(cfg.ConfigurationError):
                cfg.check_receipt(92, 3312)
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
