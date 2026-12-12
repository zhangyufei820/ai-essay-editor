import unittest
from unittest import mock

from test_gpt62_models import load


class Gpt63RoutingTests(unittest.TestCase):
    def setUp(self):
        self.module = load("gpt63_routing_test", "configure_gpt6_astra_channel.py", "astra63")
        self.sources = tuple(
            self.module.SourceChannel(tag, "synthetic-probe-key", "https://" + host, index)
            for index, (tag, host) in enumerate(zip(
                self.module.SOURCE_CHANNEL_TAGS,
                ("aihub.top", "zwaca.example", "wangwang.example", "pdhlzy.example"),
            ), 1)
        )

    def test_priority_in_every_group_and_stable_channel_identity(self):
        m = self.module
        reports = [
            {"tag": source.tag, "discount_healthy": True, "discount_ttft_ms": timing}
            for source, timing in zip(self.sources, (5000, 1500, 3500, 2500))
        ]
        for aihub_healthy in (True, False):
            verified = {source.tag for source in self.sources}
            if not aihub_healthy:
                verified.remove(self.sources[0].tag)
            sql = m.build_apply_sql(self.sources, verified, probe_results=reports)
            priorities = (40, 30, 10, 20) if aihub_healthy else (10, 40, 20, 30)
            for group in m.MANAGED_GROUPS:
                for index, (source, priority) in enumerate(zip(self.sources, priorities), 1):
                    enabled = int(source.tag in verified)
                    self.assertIn(f"@gpt63_astra_{group}_{index},{enabled},{priority},100,"
                                  f"'xingren-gpt63-astra-{group}-{index}'", sql)

    def test_median_and_two_tool_roundtrips(self):
        m = self.module
        samples = [{"ok": True, "first_token_ms": value} for value in (100, 20000, 120)]
        with mock.patch.object(m, "fetch_json", side_effect=[
            {"data": [{"id": m.MODEL_NAME}]}, {"choices": [{"message": {"content": "OK"}}]}
        ]), mock.patch.object(m.provider_monitor, "request_responses", side_effect=samples), \
                mock.patch.object(m, "probe_codex_tool_roundtrip", side_effect=[True, False]) as tools:
            report = m.probe_source(self.sources[0])
        self.assertEqual(report["discount_ttft_ms"], 120)
        self.assertFalse(report["discount_healthy"])
        self.assertEqual(tools.call_count, 2)
