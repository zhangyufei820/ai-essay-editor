import unittest
from unittest.mock import patch

import configure_dragtokens_opus55 as drag
from codex_claude_routes import CODEX_CLAUDE_ROUTES, active_codex_claude_models
import provider_monitor


class ConfigureDragtokensOpus55Test(unittest.TestCase):
    def test_route_is_registered_and_monitored_by_its_actual_protocol(self):
        route, = (row for row in CODEX_CLAUDE_ROUTES if row.channel_tag == drag.TAG)
        self.assertEqual((route.model, route.group, route.channel_type, route.protocol),
                         (drag.MODEL, "kiro-stable", 1, "messages"))
        self.assertEqual(active_codex_claude_models({"kiro-stable": {route.model}}), [route.model])
        family = next(item for item in provider_monitor.TEXT_FAMILIES if item.name == "claude_completion_text")
        self.assertEqual(family.request_formats_by_tag[drag.TAG], "messages")
        self.assertEqual(family.probe_models_by_tag[drag.TAG], (drag.MODEL,))

    def test_stage_is_disabled_and_locks_the_exact_tag(self):
        with self.assertRaises(ValueError):
            drag.stage_statements("not a usable credential")
        sql = "\n".join(drag.stage_statements("sk-" + "a" * 42))
        self.assertIn("FOR UPDATE", sql)
        self.assertIn("2, 'Claude Opus 5.5'", sql)
        self.assertIn("@drag_id, 0, 30, 100", sql)
        self.assertNotIn("INSERT INTO options", sql)
        self.assertNotIn("enable", sql.replace("enabled", ""))

    def test_enable_guards_the_exact_route_and_keeps_other_prices(self):
        guard = "\n".join(drag.select_staged_statements())
        self.assertIn("c.status = 2", guard)
        self.assertIn("a.enabled = 0", guard)
        self.assertIn("c.base_url = 'https://dragtokens.com'", guard)
        with patch.object(drag.sync, "usd_exchange_rate", return_value=drag.sync.Decimal("7.3")):
            price = "\n".join(drag.publish_price_statements())
        self.assertIn("输入人民币 ¥5.2000/M Tokens", price)
        self.assertIn("输出人民币 ¥26.0000/M Tokens", price)
        self.assertIn("缓存读取人民币 ¥0.2600/M Tokens", price)
        self.assertIn("5分钟缓存写入人民币 ¥6.5000/M Tokens", price)
        self.assertIn("1小时缓存写入人民币 ¥10.4000/M Tokens", price)
        self.assertNotIn("claude-fable", price)
        enable = "\n".join(drag.enable_statements())
        self.assertEqual(enable.count("ROW_COUNT() <> 1"), 2)
        self.assertIn("a.enabled = 0", guard)


if __name__ == "__main__":
    unittest.main()
