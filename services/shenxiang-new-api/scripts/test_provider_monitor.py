import importlib.util
import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock


SCRIPT_PATH = Path(__file__).with_name("provider_monitor.py")


def load_module():
    spec = importlib.util.spec_from_file_location("provider_monitor_model_circuit", SCRIPT_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError("failed to load provider_monitor.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


class FakeResponsesStream:
    def __init__(self, completed_padding: int = 0) -> None:
        completed = {"type": "response.completed", "response": {"status": "completed"}}
        if completed_padding:
            completed["response"]["metadata"] = "x" * completed_padding
        self.completed_line = b"data: " + json.dumps(completed).encode("utf-8") + b"\n"
        self.lines = [
            b"event: response.created\n",
            b'data: {"type":"response.created"}\n',
            b'data: {"type":"response.output_text.delta","delta":"OK"}\n',
            b"event: response.completed\n",
            self.completed_line,
        ]
        self.pending = b""

    def __enter__(self):
        return self

    def __exit__(self, _exc_type, _exc, _traceback) -> None:
        return None

    def getcode(self) -> int:
        return 200

    def readline(self, _limit: int) -> bytes:
        if self.pending:
            line = self.pending
            self.pending = b""
        elif self.lines:
            line = self.lines.pop(0)
        else:
            return b""
        if _limit >= 0 and len(line) > _limit:
            self.pending = line[_limit:]
            return line[:_limit]
        return line


class FakeChatStream:
    def __init__(self, with_output: bool = True) -> None:
        self.lines = [b'data: {"choices":[{"index":0,"delta":{"role":"assistant"}}]}\n']
        if with_output:
            self.lines.append(b'data: {"choices":[{"index":0,"delta":{"content":"OK"}}]}\n')
        self.lines.append(b"data: [DONE]\n")

    def __enter__(self):
        return self

    def __exit__(self, _exc_type, _exc, _traceback) -> None:
        return None

    def getcode(self) -> int:
        return 200

    def readline(self, _limit: int) -> bytes:
        return self.lines.pop(0) if self.lines else b""


class ProviderMonitorModelCircuitTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.module = load_module()

    def managed_family(self):
        return self.module.TextFamily(
            name="test_managed",
            models=("gpt-test",),
            channel_ids=(43,),
            baseline_priorities={43: 20},
            allow_disable=False,
            standalone=True,
            request_format="responses",
            expected_tags={43: "test-plus-tag"},
            ability_group="plus",
            manage_model_abilities=True,
        )

    def managed_channel(self, enabled_status: int = 1):
        return {
            43: {
                "id": 43,
                "status": enabled_status,
                "priority": 20,
                "weight": 100,
                "group": "plus",
                "models": "gpt-test",
                "model_mapping": '{"gpt-test":"upstream-test"}',
                "tag": "test-plus-tag",
                "key": "test-secret-value",
                "base_url": "https://example.invalid",
            }
        }

    def test_discount_and_plus_families_use_responses_model_circuits(self) -> None:
        families = {family.name: family for family in self.module.TEXT_FAMILIES}

        self.assertEqual(families["discount_text"].channel_ids, ())
        self.assertEqual(
            families["discount_text"].models,
            ("gpt-5.4-mini", "gpt-5.6-sol", "gpt-5.6-terra"),
        )
        self.assertEqual(
            families["discount_text"].managed_tag_priorities,
            (
                ("xingren-discount-text-wangwang-codex", 50),
                ("xingren-discount-text-wangwang", 40),
                ("xingren-discount-text-aihub", 30),
                ("xingren-discount-text-pdhlzy", 20),
                ("xingren-discount-text-geek2api", 10),
            ),
        )
        self.assertEqual(
            families["discount_text"].managed_tag_fallback,
            (
                ("xingren-discount-text-aihub", 28, 30),
                ("xingren-discount-text-pdhlzy", 42, 20),
                ("xingren-discount-text-geek2api", 68, 10),
            ),
        )
        self.assertIsNone(families["discount_text"].probe_models_by_tag)
        self.assertEqual(families["discount_text"].ability_group, "discount")
        self.assertIsNone(families["discount_text"].request_formats_by_channel)
        self.assertEqual(
            families["discount_text"].request_formats_by_tag,
            {"xingren-discount-text-pdhlzy": "chat"},
        )
        self.assertEqual(families["plus_text"].channel_ids, ())
        self.assertEqual(
            families["plus_text"].managed_tag_priorities,
            (
                ("xingren-plus-text-aihub-codex", 25),
                ("xingren-plus-text-wangwang-fallback", 35),
                ("xingren-plus-text-aihub", 30),
                ("xingren-plus-text-pdhlzy", 20),
                ("xingren-plus-text-wangwang", 10),
            ),
        )
        self.assertEqual(families["plus_text"].ability_group, "plus")
        self.assertEqual(families["plus_text"].request_format, "responses")
        self.assertIsNone(families["plus_text"].probe_models_by_tag)
        self.assertTrue(families["discount_text"].manage_model_abilities)
        self.assertTrue(families["plus_text"].manage_model_abilities)

    def test_aihub_probe_override_does_not_reduce_other_channel_models(self) -> None:
        family = self.module.TextFamily(
            name="test_aihub_override",
            models=("gpt-5.5", "gpt-5.6-sol"),
            channel_ids=(43, 44),
            baseline_priorities={43: 20, 44: 10},
            allow_disable=False,
            standalone=True,
            request_format="responses",
            expected_tags={43: "test-aihub", 44: "test-fallback"},
            ability_group="plus",
            manage_model_abilities=True,
            probe_models_by_tag={"test-aihub": ("gpt-5.6-sol",)},
        )
        channels = {
            43: {
                "id": 43,
                "status": 1,
                "priority": 20,
                "weight": 100,
                "group": "plus",
                "models": "gpt-5.5,gpt-5.6-sol",
                "model_mapping": "{}",
                "tag": "test-aihub",
                "key": "test-aihub-key",
                "base_url": "https://aihub.invalid",
            },
            44: {
                "id": 44,
                "status": 1,
                "priority": 10,
                "weight": 100,
                "group": "plus",
                "models": "gpt-5.5,gpt-5.6-sol",
                "model_mapping": "{}",
                "tag": "test-fallback",
                "key": "test-fallback-key",
                "base_url": "https://fallback.invalid",
            },
        }
        abilities = {
            (channel_id, model): {"enabled": 1, "tag": channels[channel_id]["tag"]}
            for channel_id in (43, 44)
            for model in family.models
        }
        with (
            mock.patch.object(self.module, "load_abilities", return_value=abilities),
            mock.patch.object(
                self.module,
                "request_responses",
                return_value={"ok": True, "status": 200, "first_token_ms": 10, "reason": "ok"},
            ) as request,
            mock.patch.object(self.module, "set_model_ability_enabled") as update,
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.evaluate_managed_model_family(
                family, channels, {}, {}, False, False
            )

        probed = {(call.args[0], call.args[2]) for call in request.call_args_list}
        self.assertEqual(
            probed,
            {
                ("https://aihub.invalid", "gpt-5.6-sol"),
                ("https://fallback.invalid", "gpt-5.5"),
                ("https://fallback.invalid", "gpt-5.6-sol"),
            },
        )
        self.assertNotIn("gpt-5.5:43", result["routes"])
        self.assertIn("gpt-5.6-sol:43", result["routes"])
        update.assert_not_called()

    def test_plus_family_resolves_channel_ids_by_managed_tags(self) -> None:
        family = next(family for family in self.module.TEXT_FAMILIES if family.name == "plus_text")
        rows = [
            {"id": 44, "tag": "xingren-plus-text-pdhlzy"},
            {"id": 143, "tag": "xingren-plus-text-aihub"},
            {"id": 43, "tag": "xingren-plus-text-wangwang"},
        ]

        with mock.patch.object(self.module, "mysql_json", return_value=rows):
            resolved = self.module.resolve_dynamic_text_families({}, (family,))[0]

        self.assertEqual(resolved.channel_ids, (143, 44, 43))
        self.assertEqual(resolved.baseline_priorities, {143: 30, 44: 20, 43: 10})
        self.assertEqual(resolved.expected_tags[143], "xingren-plus-text-aihub")
        self.assertEqual(
            self.module.probe_models_for_channel(resolved, 143),
            resolved.models,
        )
        self.assertEqual(
            self.module.probe_models_for_channel(resolved, 43),
            resolved.models,
        )

    def test_plus_family_resolution_fails_closed_on_missing_or_duplicate_tags(self) -> None:
        family = next(family for family in self.module.TEXT_FAMILIES if family.name == "plus_text")
        cases = (
            ([{"id": 43, "tag": "xingren-plus-text-wangwang"}], "missing tags"),
            (
                [
                    {"id": 143, "tag": "xingren-plus-text-aihub"},
                    {"id": 144, "tag": "xingren-plus-text-aihub"},
                    {"id": 43, "tag": "xingren-plus-text-wangwang"},
                    {"id": 44, "tag": "xingren-plus-text-pdhlzy"},
                ],
                "duplicate tags",
            ),
        )
        for rows, message in cases:
            with self.subTest(message=message), mock.patch.object(
                self.module, "mysql_json", return_value=rows
            ):
                with self.assertRaisesRegex(RuntimeError, message):
                    self.module.resolve_dynamic_text_families({}, (family,))

    def test_responses_probe_uses_native_request(self) -> None:
        with mock.patch.object(self.module.urllib.request, "urlopen", return_value=FakeResponsesStream()) as urlopen:
            result = self.module.request_responses("https://example.invalid", "test-secret", "gpt-5.6-sol")

        request = urlopen.call_args.args[0]
        headers = {key.lower(): value for key, value in request.header_items()}
        body = json.loads(request.data.decode("utf-8"))
        self.assertEqual(request.full_url, "https://example.invalid/v1/responses")
        self.assertEqual(headers["authorization"], "Bearer test-secret")
        self.assertEqual(body["model"], "gpt-5.6-sol")
        self.assertEqual(body["input"], [{"role": "user", "content": [{"type": "input_text", "text": "OK?"}]}])
        self.assertEqual(body["instructions"], "Reply exactly OK.")
        self.assertTrue(body["stream"])
        self.assertFalse(body["store"])
        self.assertGreaterEqual(body["max_output_tokens"], 256)
        self.assertEqual(body["reasoning"], {"effort": "low"})
        self.assertTrue(result["ok"])

    def test_responses_probe_accepts_large_completed_event(self) -> None:
        stream = FakeResponsesStream(completed_padding=24_000)
        self.assertGreater(len(stream.completed_line), 8192)
        with mock.patch.object(self.module.urllib.request, "urlopen", return_value=stream):
            result = self.module.request_responses("https://example.invalid", "test-secret", "gpt-5.5")

        self.assertTrue(result["ok"])

    def test_chat_probe_requires_visible_output_and_completion(self) -> None:
        with mock.patch.object(self.module.urllib.request, "urlopen", return_value=FakeChatStream()) as urlopen:
            result = self.module.request_chat("https://example.invalid", "test-secret", "gpt-5.6-sol")

        request = urlopen.call_args.args[0]
        self.assertEqual(request.full_url, "https://example.invalid/v1/chat/completions")
        self.assertTrue(result["ok"])

        with mock.patch.object(
            self.module.urllib.request, "urlopen", return_value=FakeChatStream(with_output=False)
        ):
            empty = self.module.request_chat("https://example.invalid", "test-secret", "gpt-5.6-sol")
        self.assertFalse(empty["ok"])
        self.assertEqual(empty["reason"], "chat_not_completed")

    def test_discount_family_resolves_primary_and_fallbacks_by_tag(self) -> None:
        family = next(family for family in self.module.TEXT_FAMILIES if family.name == "discount_text")
        rows = [
            {"id": 42, "tag": "xingren-discount-text-pdhlzy"},
            {"id": 68, "tag": "xingren-discount-text-geek2api"},
            {"id": 28, "tag": "xingren-discount-text-aihub"},
            {"id": 41, "tag": "xingren-discount-text-wangwang"},
        ]
        with mock.patch.object(self.module, "mysql_json", return_value=rows):
            resolved = self.module.resolve_dynamic_text_families({}, (family,))[0]

        self.assertEqual(resolved.channel_ids, (41, 28, 42, 68))
        self.assertEqual(resolved.baseline_priorities, {41: 40, 28: 30, 42: 20, 68: 10})
        self.assertEqual(resolved.expected_tags[42], "xingren-discount-text-pdhlzy")
        self.assertEqual(resolved.request_format, "responses")

    def test_discount_pdhlzy_uses_chat_while_other_routes_use_responses(self) -> None:
        family = self.module.TextFamily(
            name="test_discount_wire_protocol",
            models=("gpt-test",),
            channel_ids=(42, 43),
            baseline_priorities={42: 20, 43: 10},
            allow_disable=False,
            standalone=True,
            request_format="responses",
            expected_tags={42: "xingren-discount-text-pdhlzy", 43: "responses-route"},
            ability_group="discount",
            manage_model_abilities=True,
            request_formats_by_tag={"xingren-discount-text-pdhlzy": "chat"},
        )
        channels = {
            channel_id: {
                "id": channel_id,
                "status": 1,
                "priority": family.baseline_priorities[channel_id],
                "weight": 100,
                "group": "discount",
                "models": "gpt-test",
                "model_mapping": "{}",
                "tag": family.expected_tags[channel_id],
                "key": "test-secret-value",
                "base_url": f"https://route-{channel_id}.invalid",
            }
            for channel_id in family.channel_ids
        }
        abilities = {
            (channel_id, "gpt-test"): {"enabled": 1, "tag": family.expected_tags[channel_id]}
            for channel_id in family.channel_ids
        }
        success = {"ok": True, "status": 200, "first_token_ms": 10, "reason": "ok"}
        with (
            mock.patch.object(self.module, "load_abilities", return_value=abilities),
            mock.patch.object(self.module, "request_chat", return_value=success) as request_chat,
            mock.patch.object(self.module, "request_responses", return_value=success) as request_responses,
            mock.patch.object(self.module, "set_model_ability_enabled"),
            mock.patch.object(self.module, "write_event"),
        ):
            self.module.evaluate_managed_model_family(family, channels, {}, {}, False, False)

        request_chat.assert_called_once_with("https://route-42.invalid", "test-secret-value", "gpt-test")
        request_responses.assert_called_once_with("https://route-43.invalid", "test-secret-value", "gpt-test")

    def test_discount_family_uses_original_routes_when_new_primary_tag_is_missing(self) -> None:
        family = next(family for family in self.module.TEXT_FAMILIES if family.name == "discount_text")
        rows = [
            {"id": 68, "tag": "xingren-discount-text-geek2api"},
            {"id": 28, "tag": "xingren-discount-text-aihub"},
            {"id": 42, "tag": "xingren-discount-text-pdhlzy"},
        ]
        with mock.patch.object(self.module, "mysql_json", return_value=rows):
            resolved = self.module.resolve_dynamic_text_families({}, (family,))[0]

        self.assertEqual(resolved.channel_ids, (28, 42, 68))
        self.assertEqual(resolved.baseline_priorities, {28: 30, 42: 20, 68: 10})

    def test_codex_auto_review_maps_to_gpt_55(self) -> None:
        mapping = self.module.parse_model_mapping(
            {"model_mapping": '{"codex-auto-review":"gpt-5.5","gpt-5.6-sol":"gpt-5.6-sol"}'}
        )
        self.assertEqual(mapping["codex-auto-review"], "gpt-5.5")

    def test_managed_family_does_not_probe_or_recover_unpublished_model(self) -> None:
        family = self.managed_family()
        channel = self.managed_channel()
        channel[43]["models"] = "other-model"
        state = {
            "managed_abilities": {
                "test_managed:gpt-test:43": {
                    "auto_disabled": True,
                    "disabled_at": 0,
                }
            }
        }
        with (
            mock.patch.object(
                self.module,
                "load_abilities",
                return_value={(43, "gpt-test"): {"enabled": 0, "tag": "test-plus-tag"}},
            ),
            mock.patch.object(self.module, "request_responses") as request,
            mock.patch.object(self.module, "set_model_ability_enabled") as update,
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.evaluate_managed_model_family(
                family, channel, state, {}, False, False
            )

        request.assert_not_called()
        update.assert_not_called()
        self.assertEqual(
            result["channels"][43]["models"]["gpt-test"]["action"],
            "not_published",
        )

    def test_managed_family_disables_enabled_unpublished_model(self) -> None:
        family = self.managed_family()
        channel = self.managed_channel()
        channel[43]["models"] = "other-model"
        with (
            mock.patch.object(
                self.module,
                "load_abilities",
                return_value={(43, "gpt-test"): {"enabled": 1, "tag": "test-plus-tag"}},
            ),
            mock.patch.object(self.module, "request_responses") as request,
            mock.patch.object(
                self.module, "set_model_ability_enabled", return_value=True
            ) as update,
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.evaluate_managed_model_family(
                family, channel, {}, {}, False, False
            )

        request.assert_not_called()
        update.assert_called_once_with(
            {},
            family,
            43,
            "gpt-test",
            True,
            False,
            "test_managed_model_not_published",
            False,
        )
        self.assertEqual(
            result["channels"][43]["models"]["gpt-test"]["action"],
            "disabled_not_published",
        )

    def test_model_ability_update_has_exact_identity_guards(self) -> None:
        captured: list[str] = []
        family = self.managed_family()
        with (
            mock.patch.object(
                self.module,
                "execute_guarded_update",
                side_effect=lambda _env, sql, _dry_run: captured.append(sql) or True,
            ),
            mock.patch.object(self.module, "write_event"),
        ):
            updated = self.module.set_model_ability_enabled(
                {}, family, 43, "gpt-test", True, False, "test_open", False
            )

        self.assertTrue(updated)
        sql = captured[0]
        self.assertIn("ability.channel_id = 43", sql)
        self.assertIn("ability.`group` = 'plus'", sql)
        self.assertIn("ability.model = 'gpt-test'", sql)
        self.assertIn("ability.tag = 'test-plus-tag'", sql)
        self.assertIn("ability.enabled = 1", sql)
        self.assertIn("channel.status = 1", sql)
        self.assertIn("channel.tag = 'test-plus-tag'", sql)

    def test_two_failures_open_only_the_failed_model_ability(self) -> None:
        family = self.managed_family()
        state = {
            "routes": {
                "test_managed:gpt-test:43": {
                    "samples": [
                        {
                            "ts": self.module.now_ts(),
                            "ok": False,
                            "status": 503,
                            "first_token_ms": 10,
                            "reason": "upstream_5xx",
                            "source": "canary",
                        }
                    ]
                }
            }
        }
        updates: list[tuple[bool, bool]] = []
        with (
            mock.patch.object(
                self.module,
                "load_abilities",
                return_value={(43, "gpt-test"): {"enabled": 1, "tag": "test-plus-tag"}},
            ),
            mock.patch.object(
                self.module,
                "request_responses",
                return_value={"ok": False, "status": 503, "first_token_ms": 12, "reason": "upstream_5xx"},
            ),
            mock.patch.object(
                self.module,
                "set_model_ability_enabled",
                side_effect=lambda _env, _family, _channel, _model, current, target, _reason, _dry: updates.append(
                    (current, target)
                )
                or True,
            ),
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.evaluate_managed_model_family(
                family, self.managed_channel(), state, {}, False, False
            )

        self.assertEqual(updates, [(True, False)])
        self.assertEqual(result["channels"][43]["models"]["gpt-test"]["action"], "circuit_open")
        self.assertTrue(state["managed_abilities"]["test_managed:gpt-test:43"]["auto_disabled"])

    def test_slow_success_does_not_open_model_circuit(self) -> None:
        summary = {
            "state": "open",
            "p95_ms": self.module.P95_OPEN_MS + 1,
            "consecutive_failures": 0,
            "consecutive_successes": 3,
        }
        self.assertFalse(self.module.should_open_managed_model_circuit(summary))

    def test_recovery_reenables_only_monitor_owned_ability(self) -> None:
        family = self.managed_family()
        state = {
            "routes": {
                "test_managed:gpt-test:43": {
                    "samples": [
                        {
                            "ts": self.module.now_ts(),
                            "ok": True,
                            "status": 200,
                            "first_token_ms": 10,
                            "reason": "ok",
                            "source": "canary",
                        }
                    ]
                }
            },
            "managed_abilities": {
                "test_managed:gpt-test:43": {
                    "auto_disabled": True,
                    "disabled_at": self.module.now_ts() - self.module.RECOVER_COOLDOWN_SECONDS - 1,
                }
            },
        }
        updates: list[tuple[bool, bool]] = []
        with (
            mock.patch.object(
                self.module,
                "load_abilities",
                return_value={(43, "gpt-test"): {"enabled": 0, "tag": "test-plus-tag"}},
            ),
            mock.patch.object(
                self.module,
                "request_responses",
                return_value={"ok": True, "status": 200, "first_token_ms": 12, "reason": "ok"},
            ),
            mock.patch.object(
                self.module,
                "set_model_ability_enabled",
                side_effect=lambda _env, _family, _channel, _model, current, target, _reason, _dry: updates.append(
                    (current, target)
                )
                or True,
            ),
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.evaluate_managed_model_family(
                family, self.managed_channel(), state, {}, False, False
            )

        self.assertEqual(updates, [(False, True)])
        self.assertEqual(result["channels"][43]["models"]["gpt-test"]["action"], "recovered")
        self.assertFalse(state["managed_abilities"]["test_managed:gpt-test:43"]["auto_disabled"])

    def test_manual_disabled_ability_is_not_reenabled(self) -> None:
        family = self.managed_family()
        with (
            mock.patch.object(
                self.module,
                "load_abilities",
                return_value={(43, "gpt-test"): {"enabled": 0, "tag": "test-plus-tag"}},
            ),
            mock.patch.object(
                self.module,
                "request_responses",
                return_value={"ok": True, "status": 200, "first_token_ms": 12, "reason": "ok"},
            ),
            mock.patch.object(self.module, "set_model_ability_enabled") as update,
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.evaluate_managed_model_family(
                family, self.managed_channel(), {}, {}, False, False
            )

        update.assert_not_called()
        self.assertEqual(result["channels"][43]["models"]["gpt-test"]["action"], "manual_disabled_noop")

    def test_family_filter_rejects_unknown_names(self) -> None:
        selected = self.module.select_text_families(["discount_text,plus_text"])
        self.assertEqual([family.name for family in selected], ["discount_text", "plus_text"])
        with self.assertRaises(ValueError):
            self.module.select_text_families(["unknown"])

    def test_events_redact_keys_and_supplier_urls(self) -> None:
        bearer = "Bearer " + "test-secret-value"
        value = self.module.sanitize_for_event(
            {
                "key": "test-secret-value",
                "base_url": "https://supplier.example/v1",
                "error": f"Authorization: {bearer} request to https://supplier.example/v1 failed",
            }
        )
        encoded = json.dumps(value)
        self.assertNotIn("supplier.example", encoded)
        self.assertNotIn("test-secret-value", encoded)

    def test_docker_log_scan_is_tail_bounded(self) -> None:
        completed = subprocess.CompletedProcess(args=[], returncode=0, stdout="ok\n")
        with mock.patch.object(self.module.subprocess, "run", return_value=completed) as run:
            self.assertEqual(self.module.docker_logs_since(300), "ok\n")

        command = run.call_args.args[0]
        self.assertEqual(command[:4], ["docker", "logs", "--since", "300s"])
        self.assertIn("--tail", command)
        self.assertEqual(command[-1], "shenxiang-new-api")

    def test_docker_mysql_forces_utf8mb4_for_chinese_token_names(self) -> None:
        completed = subprocess.CompletedProcess(args=[], returncode=0, stdout="{}\n", stderr="")
        env = {"MYSQL_ROOT_PASSWORD": "test-password", "MYSQL_DATABASE": "test-db"}
        with mock.patch.object(self.module.subprocess, "run", return_value=completed) as run:
            self.module.docker_mysql(["--batch", "-e", "SELECT 1"], env)

        command = run.call_args.args[0]
        self.assertIn("--default-character-set=utf8mb4", command)
        self.assertLess(command.index("--default-character-set=utf8mb4"), command.index("-uroot"))

    def test_managed_codex_tokens_prune_unroutable_models_and_invalidate_cache(self) -> None:
        state = {}
        token = {
            "token_id": 12,
            "api_key": "test-token-secret",
            "group_name": "default",
            "model_limits": "gpt-5.5,gpt-5.6",
        }
        captured_sql: list[str] = []
        with (
            mock.patch.object(
                self.module,
                "load_routable_models_by_group",
                return_value={"default": {"gpt-5.5"}},
            ),
            mock.patch.object(self.module, "load_managed_codex_tokens", return_value=[token]),
            mock.patch.object(
                self.module,
                "execute_sql",
                side_effect=lambda _env, sql, _dry: captured_sql.append(sql),
            ),
            mock.patch.object(self.module, "delete_token_caches", return_value=1) as delete_cache,
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.reconcile_managed_codex_token_routes({}, state, False)

        self.assertTrue(result["ok"])
        self.assertEqual(result["tokens_updated"], 1)
        self.assertEqual(result["models_suppressed"], 1)
        self.assertIn("SET model_limits = 'gpt-5.5'", captured_sql[0])
        self.assertIn("BINARY 'gpt-5.5,gpt-5.6'", captured_sql[0])
        delete_cache.assert_called_once_with(["test-token-secret"], {})
        self.assertEqual(
            state["managed_token_routes"]["12"],
            {"last_applied_limits": "gpt-5.5", "suppressed_models": ["gpt-5.6"]},
        )
        self.assertEqual(state["managed_token_cache_pending"], [])

    def test_codex_auto_sonnet_route_is_independent_of_gpt_group(self) -> None:
        token = {
            "token_id": 12, "token_name": "星人 Codex 自动令牌",
            "api_key": "test-token", "group_name": "discount",
            "model_limits": "gpt-6.1-sol,claude-sonnet-5-5",
        }
        with (
            mock.patch.object(self.module, "load_routable_models_by_group", return_value={
                "discount": {"gpt-6.1-sol"}, "kiro-stable": {"claude-sonnet-5-5"},
            }),
            mock.patch.object(self.module, "load_managed_codex_tokens", return_value=[token]),
            mock.patch.object(self.module, "load_active_codex_claude_models", return_value={"claude-sonnet-5-5"}) as active,
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.reconcile_managed_codex_token_routes({}, {}, True)
            self.assertEqual(result["models_suppressed"], 0)
            active.return_value = set()
            result = self.module.reconcile_managed_codex_token_routes({}, {}, True)
            self.assertEqual(result["models_suppressed"], 1)
            active.return_value = {"claude-sonnet-5-5"}
            token["token_name"] = "星人 Codex 文本令牌"
            result = self.module.reconcile_managed_codex_token_routes({}, {}, True)
            self.assertEqual(result["models_suppressed"], 1)

    def test_managed_codex_tokens_restore_only_monitor_suppressed_models(self) -> None:
        state = {
            "managed_token_routes": {
                "12": {
                    "last_applied_limits": "gpt-5.5",
                    "suppressed_models": ["gpt-5.6"],
                }
            },
            "managed_token_cache_pending": [],
        }
        token = {
            "token_id": 12,
            "api_key": "test-token-secret",
            "group_name": "default",
            "model_limits": "gpt-5.5",
        }
        captured_sql: list[str] = []
        with (
            mock.patch.object(
                self.module,
                "load_routable_models_by_group",
                return_value={"default": {"gpt-5.5", "gpt-5.6"}},
            ),
            mock.patch.object(self.module, "load_managed_codex_tokens", return_value=[token]),
            mock.patch.object(
                self.module,
                "execute_sql",
                side_effect=lambda _env, sql, _dry: captured_sql.append(sql),
            ),
            mock.patch.object(self.module, "delete_token_caches", return_value=1),
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.reconcile_managed_codex_token_routes({}, state, False)

        self.assertTrue(result["ok"])
        self.assertEqual(result["models_restored"], 1)
        self.assertIn("SET model_limits = 'gpt-5.5,gpt-5.6'", captured_sql[0])
        self.assertNotIn("12", state["managed_token_routes"])

    def test_external_token_change_discards_stale_suppression_state(self) -> None:
        state = {
            "managed_token_routes": {
                "12": {
                    "last_applied_limits": "gpt-5.5",
                    "suppressed_models": ["gpt-5.6"],
                }
            }
        }
        token = {
            "token_id": 12,
            "api_key": "test-token-secret",
            "group_name": "default",
            "model_limits": "gpt-5.5,gpt-5.4",
        }
        with (
            mock.patch.object(
                self.module,
                "load_routable_models_by_group",
                return_value={"default": {"gpt-5.5", "gpt-5.4", "gpt-5.6"}},
            ),
            mock.patch.object(self.module, "load_managed_codex_tokens", return_value=[token]),
            mock.patch.object(self.module, "execute_sql") as execute_sql,
            mock.patch.object(self.module, "delete_token_caches") as delete_cache,
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.reconcile_managed_codex_token_routes({}, state, False)

        self.assertTrue(result["ok"])
        self.assertEqual(result["models_restored"], 0)
        execute_sql.assert_not_called()
        delete_cache.assert_not_called()
        self.assertNotIn("12", state["managed_token_routes"])

    def test_cache_failure_is_persisted_and_retried_without_another_db_update(self) -> None:
        state = {}
        first_token = {
            "token_id": 12,
            "api_key": "test-token-secret",
            "group_name": "default",
            "model_limits": "gpt-5.5,gpt-5.6",
        }
        second_token = {**first_token, "model_limits": "gpt-5.5"}
        with (
            mock.patch.object(
                self.module,
                "load_routable_models_by_group",
                return_value={"default": {"gpt-5.5"}},
            ),
            mock.patch.object(self.module, "load_managed_codex_tokens", return_value=[first_token]),
            mock.patch.object(self.module, "execute_sql"),
            mock.patch.object(
                self.module,
                "delete_token_caches",
                side_effect=RuntimeError("redis unavailable"),
            ),
            mock.patch.object(self.module, "write_event"),
        ):
            first = self.module.reconcile_managed_codex_token_routes({}, state, False)

        self.assertFalse(first["ok"])
        self.assertEqual(state["managed_token_cache_pending"], [12])

        with (
            mock.patch.object(
                self.module,
                "load_routable_models_by_group",
                return_value={"default": {"gpt-5.5"}},
            ),
            mock.patch.object(self.module, "load_managed_codex_tokens", return_value=[second_token]),
            mock.patch.object(self.module, "execute_sql") as execute_sql,
            mock.patch.object(self.module, "delete_token_caches", return_value=1) as delete_cache,
            mock.patch.object(self.module, "write_event"),
        ):
            second = self.module.reconcile_managed_codex_token_routes({}, state, False)

        self.assertTrue(second["ok"])
        execute_sql.assert_not_called()
        delete_cache.assert_called_once_with(["test-token-secret"], {})
        self.assertEqual(state["managed_token_cache_pending"], [])

    def test_token_route_reconciliation_dry_run_never_mutates_database_or_cache(self) -> None:
        state = {}
        token = {
            "token_id": 12,
            "api_key": "test-token-secret",
            "group_name": "default",
            "model_limits": "gpt-5.5,gpt-5.6",
        }
        with (
            mock.patch.object(
                self.module,
                "load_routable_models_by_group",
                return_value={"default": {"gpt-5.5"}},
            ),
            mock.patch.object(self.module, "load_managed_codex_tokens", return_value=[token]),
            mock.patch.object(self.module, "execute_sql") as execute_sql,
            mock.patch.object(self.module, "delete_token_caches") as delete_cache,
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.reconcile_managed_codex_token_routes({}, state, True)

        self.assertTrue(result["ok"])
        self.assertEqual(result["tokens_updated"], 1)
        execute_sql.assert_not_called()
        delete_cache.assert_not_called()
        self.assertEqual(state["managed_token_routes"], {})

    def test_token_route_reconciliation_fails_closed_when_token_has_no_route(self) -> None:
        token = {
            "token_id": 12,
            "api_key": "test-token-secret",
            "group_name": "default",
            "model_limits": "gpt-5.6",
        }
        with (
            mock.patch.object(
                self.module,
                "load_routable_models_by_group",
                return_value={"default": {"gpt-5.5"}},
            ),
            mock.patch.object(self.module, "load_managed_codex_tokens", return_value=[token]),
            mock.patch.object(self.module, "execute_sql") as execute_sql,
            mock.patch.object(self.module, "delete_token_caches") as delete_cache,
            mock.patch.object(self.module, "write_event"),
        ):
            result = self.module.reconcile_managed_codex_token_routes({}, {}, False)

        self.assertFalse(result["ok"])
        self.assertEqual(result["tokens_without_routes"], 1)
        execute_sql.assert_not_called()
        delete_cache.assert_not_called()

    def test_token_cache_invalidation_hashes_keys_and_hides_redis_password(self) -> None:
        env = {"CRYPTO_SECRET": "test-crypto", "REDIS_PASSWORD": "test-redis"}
        with mock.patch.object(self.module.subprocess, "run") as run:
            deleted = self.module.delete_token_caches(["raw-token", "raw-token"], env)

        self.assertEqual(deleted, 1)
        command = run.call_args.args[0]
        self.assertNotIn("test-redis", command)
        self.assertIn("REDISCLI_AUTH", command)
        self.assertNotIn(b"raw-token", run.call_args.kwargs["input"])

    def test_monitor_stdout_summary_does_not_embed_route_payloads(self) -> None:
        summary = self.module.summarize_monitor_results(
            {
                "discount_text": {
                    "routes": {"gpt-test:42": {"result": {"preview": "secret-output"}}},
                    "channels": {42: {"models": {"gpt-test": {"reason": "secret-error"}}}},
                }
            }
        )

        encoded = json.dumps(summary)
        self.assertEqual(summary["discount_text"], {"route_count": 1, "channel_count": 1})
        self.assertNotIn("secret-output", encoded)
        self.assertNotIn("secret-error", encoded)

    def test_gateway_canary_failure_makes_monitor_fail_closed(self) -> None:
        self.assertTrue(self.module.monitor_results_ok({"discount_text": {"ok": False}}))
        self.assertTrue(
            self.module.monitor_results_ok({"gateway_responses_canary": {"ok": True}})
        )
        self.assertFalse(
            self.module.monitor_results_ok({"gateway_responses_canary": {"ok": False}})
        )
        self.assertTrue(
            self.module.monitor_results_ok({"managed_codex_token_routes": {"ok": True}})
        )
        self.assertFalse(
            self.module.monitor_results_ok({"managed_codex_token_routes": {"ok": False}})
        )

    def test_gateway_canary_uses_admin_token_without_logging_key(self) -> None:
        token_row = {
            "token_id": 77,
            "user_id": 1,
            "status": 1,
            "api_key": "test-admin-secret",
            "group_name": "default",
            "model_limits": "gpt-5.4-mini,gpt-5.5",
        }
        success = {"ok": True, "status": 200, "first_token_ms": 12, "reason": "ok"}
        with (
            mock.patch.object(self.module, "mysql_json", return_value=[token_row]) as mysql_json,
            mock.patch.object(self.module, "request_responses", return_value=success) as request,
            mock.patch.object(self.module, "write_event") as write_event,
        ):
            result = self.module.evaluate_gateway_responses_canary({})

        query = mysql_json.call_args.args[0]
        self.assertIn("user_id = 1", query)
        self.assertIn("LIMIT 2", query)
        request.assert_called_once_with(
            "https://api.aiphui.top",
            "sk-test-admin-secret",
            "gpt-5.4-mini",
        )
        event = write_event.call_args.args[0]
        self.assertTrue(result["ok"])
        self.assertNotIn("api_key", event)
        self.assertNotIn("test-admin-secret", json.dumps(event))


if __name__ == "__main__":
    unittest.main()
