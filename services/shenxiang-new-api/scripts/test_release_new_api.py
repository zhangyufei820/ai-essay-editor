#!/usr/bin/env python3
from __future__ import annotations

import contextlib
import importlib.util
import io
import tempfile
import unittest
from pathlib import Path
from unittest import mock


MODULE_PATH = Path(__file__).with_name("release_new_api.py")
SPEC = importlib.util.spec_from_file_location("release_new_api", MODULE_PATH)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ReleaseNewApiTest(unittest.TestCase):
    def test_replace_compose_image_changes_only_application(self) -> None:
        source = """services:
  shenxiang-new-api:
    image: old-app
    environment:
      TZ: Asia/Shanghai
  shenxiang-new-api-mysql:
    image: mysql:8.2
"""
        result = MODULE.replace_compose_image(source, "new-app")
        self.assertIn("    image: new-app\n", result)
        self.assertIn("    image: mysql:8.2\n", result)
        self.assertNotIn("old-app", result)

    def test_replace_compose_image_rejects_missing_service(self) -> None:
        with self.assertRaises(MODULE.ReleaseError):
            MODULE.replace_compose_image("services:\n  mysql:\n    image: mysql:8.2\n", "new-app")

    def test_validate_sha_requires_full_commit(self) -> None:
        value = "a" * 40
        self.assertEqual(MODULE.validate_sha(value, "commit"), value)
        with self.assertRaises(MODULE.ReleaseError):
            MODULE.validate_sha("a" * 12, "commit")

    def test_validate_hash_requires_sha256(self) -> None:
        value = "b" * 64
        self.assertEqual(MODULE.validate_hash(value, "policy"), value)
        with self.assertRaises(MODULE.ReleaseError):
            MODULE.validate_hash("b" * 40, "policy")

    def test_atomic_write_replaces_content_and_mode(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "manifest.json"
            MODULE.atomic_write(target, b"one\n", 0o640)
            MODULE.atomic_write(target, b"two\n", 0o600)
            self.assertEqual(target.read_bytes(), b"two\n")
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)

    def test_parse_args_rejects_noncanonical_branch(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                MODULE.parse_args(["--branch", "feature/old", "--policy-ack", "a" * 64])

    def test_parse_args_uses_app_relative_state_directory(self) -> None:
        args = MODULE.parse_args(["--app-dir", "/tmp/new-api", "--policy-ack", "a" * 64])
        self.assertEqual(args.state_dir, Path("/tmp/new-api/release-state"))

    def test_load_test_contracts_validates_packages(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            contracts = Path(directory) / "contracts.json"
            contracts.write_text('[{"package":"./middleware","run":"^TestRoute$"}]', encoding="utf-8")
            self.assertEqual(
                MODULE.load_test_contracts(contracts),
                [{"package": "./middleware", "run": "^TestRoute$"}],
            )
            contracts.write_text('[{"package":"../../escape","run":""}]', encoding="utf-8")
            with self.assertRaises(MODULE.ReleaseError):
                MODULE.load_test_contracts(contracts)

    def test_release_syncs_manifest_pinned_model_permission_runner(self) -> None:
        self.assertIn("scripts/sync_app_model_permissions.sh", MODULE.GOVERNANCE_FILES)

        runner = MODULE_PATH.with_name("sync_app_model_permissions.sh").read_text(encoding="utf-8")
        self.assertIn('MANIFEST="$ROOT/release-manifest.json"', runner)
        self.assertIn('CHECKOUT="$ROOT/release-state/checkouts/$RELEASE_COMMIT"', runner)
        self.assertIn('python3 "$SYNC_SCRIPT"', runner)
        self.assertIn('run_optional_reconcile "kimi-k3"', runner)
        self.assertIn('run_optional_reconcile "gpt-6-astra"', runner)
        self.assertIn('GPT6_MODEL_PROFILE=sol GPT6_SOL_CHANNEL_SYNC_LOCK_HELD=1', runner)
        self.assertIn('"$GPT6_ASTRA_SCRIPT" --reconcile', runner)
        self.assertIn('run_optional_reconcile "grok-4.5"', runner)
        self.assertIn('run_optional_reconcile "grok-4.6"', runner)
        self.assertLess(
            runner.index('python3 "$SYNC_SCRIPT"'),
            runner.index('run_optional_reconcile "kimi-k3"'),
        )
        self.assertLess(
            runner.index('python3 "$SYNC_SCRIPT"'),
            runner.index('run_optional_reconcile "gpt-6-astra"'),
        )
        self.assertNotIn('python3 "$ROOT/scripts/sync_app_model_permissions.py"', runner)

        release_guard = MODULE_PATH.with_name("check-new-api-release-state.sh").read_text(encoding="utf-8")
        self.assertIn("release model-permission runner drift", release_guard)
        self.assertIn('cmp -s "${APP_DIR}/scripts/sync_app_model_permissions.sh"', release_guard)

    def test_release_enforces_media_image_model_contract(self) -> None:
        for relative in (
            "release/image-model-contract.json",
            "scripts/check-media-playground-image-params.mjs",
            "scripts/check-media-playground-runtime.mjs",
        ):
            self.assertIn(relative, MODULE.GOVERNANCE_FILES)

        release_core = MODULE_PATH.read_text(encoding="utf-8")
        self.assertIn('"candidate is missing media image contract checks"', release_core)
        self.assertIn('["node", str(image_contract_check), "--source-root", str(self.source_dir)]', release_core)

    def test_release_verifies_authenticated_responses_user_path(self) -> None:
        release_core = MODULE_PATH.read_text(encoding="utf-8")
        self.assertIn('scripts/smoke_test.sh', release_core)
        self.assertIn('"--mode",\n                "responses"', release_core)
        self.assertIn('PUBLIC_API_BASE_URL=https://api.aiphui.top', release_core)

    def test_release_runs_codex_onboarding_configuration_tests(self) -> None:
        release_core = MODULE_PATH.read_text(encoding="utf-8")
        self.assertIn("xingren-api-onboarding-assistant.test.cjs", release_core)
        self.assertIn('run(["node", "--test", str(onboarding_test)]', release_core)

    def test_release_syncs_manifest_pinned_codex_entry_guard(self) -> None:
        self.assertIn("scripts/codex_entry_guard.sh", MODULE.GOVERNANCE_FILES)

        runner = MODULE_PATH.with_name("codex_entry_guard.sh").read_text(encoding="utf-8")
        self.assertIn('MANIFEST="${NEW_API_RELEASE_MANIFEST:-${APP_DIR}/release-manifest.json}"', runner)
        self.assertIn('CHECKOUT="${APP_DIR}/release-state/checkouts/${RELEASE_COMMIT}"', runner)
        self.assertIn(
            'GUARD_SCRIPT="${CHECKOUT}/services/shenxiang-new-api/scripts/ensure_codex_entry.py"',
            runner,
        )
        self.assertIn('python3 "${GUARD_SCRIPT}"', runner)
        self.assertNotIn('python3 "${APP_DIR}/scripts/ensure_codex_entry.py"', runner)

        release_guard = MODULE_PATH.with_name("check-new-api-release-state.sh").read_text(encoding="utf-8")
        self.assertIn("release codex-entry guard runner drift", release_guard)
        self.assertIn('cmp -s "${APP_DIR}/scripts/codex_entry_guard.sh"', release_guard)

        release_core = MODULE_PATH.read_text(encoding="utf-8")
        self.assertIn('test_codex_entry_guard_runner.py', release_core)
        self.assertIn('test_codex_permission_writer_consistency.py', release_core)
        self.assertIn('test_release_new_api.py', release_core)

    def test_release_installs_manifest_pinned_provider_monitor(self) -> None:
        self.assertIn("scripts/provider_monitor.py", MODULE.GOVERNANCE_FILES)
        self.assertIn("scripts/provider_monitor.sh", MODULE.GOVERNANCE_FILES)
        self.assertIn("cron/shenxiang-new-api-provider-monitor", MODULE.GOVERNANCE_FILES)

        runner = MODULE_PATH.with_name("provider_monitor.sh").read_text(encoding="utf-8")
        self.assertIn('MANIFEST="$ROOT/release-manifest.json"', runner)
        self.assertIn('MONITOR="$CHECKOUT/services/shenxiang-new-api/scripts/provider_monitor.py"', runner)
        self.assertIn("--family discount_text --family plus_text", runner)
        self.assertIn("run_with_timeout", runner)
        self.assertIn("PROVIDER_MONITOR_FAST_TIMEOUT_SECONDS", runner)
        self.assertIn("timeout --signal=TERM --kill-after=15s", runner)
        self.assertNotIn('python3 "$ROOT/scripts/provider_monitor.py"', runner)

        cron = (MODULE_PATH.parent.parent / "cron" / "shenxiang-new-api-provider-monitor").read_text(encoding="utf-8")
        self.assertIn("0,30 8-23 * * * root", cron)
        self.assertIn("provider_monitor.sh --fast", cron)
        self.assertIn("15,45 8-23 * * * root", cron)
        self.assertIn("provider_monitor.sh --full", cron)
        self.assertNotIn("* * * * * root", cron)

        release_guard = MODULE_PATH.with_name("check-new-api-release-state.sh").read_text(encoding="utf-8")
        self.assertIn("release provider monitor runner or cron drift", release_guard)
        self.assertIn("release provider monitor bootstrap pending", release_guard)
        self.assertIn("legacy_provider_monitor_runner_sha256", release_guard)

        release_core = MODULE_PATH.read_text(encoding="utf-8")
        self.assertIn("test_provider_monitor.py", release_core)
        self.assertIn("candidate is missing required operations tests", release_core)

    def test_remote_head_is_rechecked_before_switch(self) -> None:
        release = object.__new__(MODULE.Release)
        release.candidate = "a" * 40
        release.args = mock.Mock(branch="production/new-api")
        release.git = mock.Mock(return_value="b" * 40 + "\trefs/heads/production/new-api")
        with self.assertRaisesRegex(MODULE.ReleaseError, "advanced"):
            release.validate_remote_head()

    def test_media_task_count_fails_closed_and_checks_recoverable_upscale(self) -> None:
        release = object.__new__(MODULE.Release)
        with mock.patch.object(MODULE, "run", return_value=mock.Mock(stdout="")) as run:
            with self.assertRaisesRegex(MODULE.ReleaseError, "count was not returned"):
                release.check_active_media_tasks()
        query = run.call_args.kwargs["input_text"]
        self.assertIn("platform = 'playground_image' AND status NOT IN ('FAILURE', 'SUCCESS', 'UNKNOWN')", query)
        self.assertIn("status = 'UNKNOWN'", query)
        self.assertIn("$.upstream_task_id", query)

    def test_media_admission_requires_capability_and_excludes_other_lock_holders(self) -> None:
        import fcntl

        release = object.__new__(MODULE.Release)
        with tempfile.TemporaryDirectory() as directory:
            release.app_dir = Path(directory)
            release.container = "synthetic-container"
            data_dir = release.app_dir / "data"
            data_dir.mkdir()
            mounts = [{"Type": "bind", "Destination": "/data", "Source": str(data_dir)}]
            release.media_admission_supported = mock.Mock(return_value=False)
            with self.assertRaisesRegex(MODULE.ReleaseError, "does not support"):
                with release.pause_media_admission():
                    self.fail("release ran without a media admission barrier")
            release.media_admission_supported.return_value = True
            lock_path = release.app_dir / "data" / MODULE.MEDIA_ADMISSION_LOCK
            with lock_path.open("a") as peer, mock.patch.object(
                MODULE, "output", return_value=MODULE.json.dumps(mounts),
            ):
                with release.pause_media_admission():
                    with self.assertRaises(BlockingIOError):
                        fcntl.flock(peer, fcntl.LOCK_SH | fcntl.LOCK_NB)
                fcntl.flock(peer, fcntl.LOCK_SH | fcntl.LOCK_NB)

    def test_active_release_reconciles_governance_before_returning(self) -> None:
        release = object.__new__(MODULE.Release)
        release.app_dir = Path("/tmp/test-new-api")
        release.sync_governance_files = mock.Mock()
        release.install_provider_monitor_cron = mock.Mock()
        with mock.patch.object(MODULE, "run") as run:
            release.reconcile_current_release_governance()

        release.sync_governance_files.assert_called_once_with()
        release.install_provider_monitor_cron.assert_called_once_with()
        run.assert_called_once_with(["/tmp/test-new-api/scripts/check-new-api-release-state.sh"])


if __name__ == "__main__":
    unittest.main()
