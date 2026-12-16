#!/usr/bin/env bash
set -euo pipefail

root="${ROOT_DIR:-/opt/shenxiang-new-api}"
cache="${PLAYGROUND_MEDIA_CACHE_DIR:-${root}/data/media-cache}"
case "$cache" in
  "$root"/data/media-cache|/data/media-cache) ;;
  *) echo 'Unexpected media cache directory' >&2; exit 1 ;;
esac

python3 - "$cache" "${PLAYGROUND_MEDIA_KEEP_MINUTES:-4320}" "${1:---apply}" <<'PY'
import datetime
import json
import re
import sys
import time
from pathlib import Path

root = Path(sys.argv[1])
requested_minutes = int(sys.argv[2])
if requested_minutes < 1:
    raise SystemExit('Media cache retention must be positive')
retention_seconds = max(requested_minutes, 4320) * 60
dry_run = sys.argv[3] == '--dry-run'
if not dry_run and sys.argv[3] != '--apply':
    raise SystemExit('Expected --apply or --dry-run')
if root.is_symlink():
    raise SystemExit('Media cache directory cannot be a symbolic link')

now = time.time()
ready = 0
kept = 0
name_pattern = re.compile(r'(?:[a-f0-9]{24}|[a-f0-9]{32})\.(?:png|jpe?g|webp|gif|mp4|mov|m4v|webm|mp3|m4a|aac|wav)')
if root.is_dir():
    user_directories = [
        directory for directory in root.iterdir()
        if re.fullmatch(r'u-\d+', directory.name) and not directory.is_symlink() and directory.is_dir()
    ]
    for directory in [root, *user_directories]:
        for media in directory.iterdir():
            if not name_pattern.fullmatch(media.name) or media.is_symlink() or not media.is_file():
                continue
            metadata = media.with_name(media.name + '.json')
            if metadata.is_symlink():
                continue
            try:
                expiry = media.stat().st_mtime + retention_seconds
                try:
                    recorded = json.loads(metadata.read_text())['expiresAt']
                    stamp = datetime.datetime.fromisoformat(recorded.replace('Z', '+00:00'))
                    if stamp.tzinfo is not None:
                        expiry = stamp.timestamp()
                except (OSError, AttributeError, KeyError, TypeError, ValueError):
                    pass
                if now < expiry:
                    kept += 1
                    continue
                if not dry_run:
                    media.unlink()
                    metadata.unlink(missing_ok=True)
                ready += 1
            except FileNotFoundError:
                continue
print(f'media cache cleanup: dry_run={dry_run} expired={ready} retained={kept} fallback_minutes={retention_seconds // 60}')
PY
