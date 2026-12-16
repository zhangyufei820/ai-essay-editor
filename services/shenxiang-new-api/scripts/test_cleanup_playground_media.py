import datetime
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import unittest


class MediaCleanupTest(unittest.TestCase):
    def test_preserves_recorded_expiry_and_enforces_legacy_retention(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            user = root / "data/media-cache/u-1"
            user.mkdir(parents=True)
            now = datetime.datetime.now(datetime.timezone.utc)

            def media(index, age_hours, expires=None):
                path = user / f"{index:032x}.png"
                path.write_bytes(b"image")
                mtime = time.time() - age_hours * 3600
                os.utime(path, (mtime, mtime))
                if expires is not None:
                    path.with_suffix(".png.json").write_text(
                        json.dumps({"expiresAt": expires.isoformat()})
                    )
                return path

            live = media(1, 80, now + datetime.timedelta(hours=1))
            expired = media(2, 70, now - datetime.timedelta(hours=1))
            legacy_live = media(3, 60)
            legacy_expired = media(4, 80)
            script = Path(__file__).with_name("cleanup_playground_media.sh")
            env = {**os.environ, "ROOT_DIR": str(root), "PLAYGROUND_MEDIA_KEEP_MINUTES": "1440"}
            env.pop("PLAYGROUND_MEDIA_CACHE_DIR", None)
            result = subprocess.run(["bash", script, "--dry-run"], env=env, capture_output=True, text=True, check=True)
            self.assertIn("expired=2 retained=2 fallback_minutes=4320", result.stdout)
            self.assertTrue(all(path.exists() for path in (live, expired, legacy_live, legacy_expired)))

            subprocess.run(["bash", script, "--apply"], env=env, capture_output=True, check=True)
            self.assertTrue(live.exists())
            self.assertTrue(live.with_suffix(".png.json").exists())
            self.assertTrue(legacy_live.exists())
            self.assertFalse(expired.exists())
            self.assertFalse(expired.with_suffix(".png.json").exists())
            self.assertFalse(legacy_expired.exists())
