"""Check sealed archives and retain the most recent successfully restored archive."""
import argparse
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

NAME = re.compile(r"multicata-\d{8}-\d{6}-[a-f0-9]{8}\.age")


def checksum(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def sidecar(path):
    return path.with_suffix(".age.receipt.json")


def receipt(path):
    info = json.loads(sidecar(path).read_text(encoding="utf8"))
    if info["sha256"] != checksum(path):
        raise ValueError("Encrypted archive differs from its seal")
    return info


def save(path, info):
    temp = sidecar(path).with_suffix(".partial")
    temp.write_text(json.dumps(info), encoding="utf8")
    temp.replace(sidecar(path))


def prune(directory, days):
    if days < 1:
        raise ValueError("Retention must be positive")
    archives = sorted((p for p in directory.iterdir() if NAME.fullmatch(p.name) and
                       p.is_file() and not p.is_symlink() and sidecar(p).is_file()), reverse=True)
    verified = next((p for p in archives if json.loads(sidecar(p).read_text(encoding="utf8")).get("restored")), None)
    if not verified:
        print("Retention deferred until an archive passes a restore drill")
        return
    receipt(verified)
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).timestamp()
    for p in archives:
        if p not in (archives[0], verified) and p.stat().st_mtime < cutoff:
            p.unlink()
            sidecar(p).unlink()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["seal", "verify", "restored", "prune"])
    parser.add_argument("path", type=Path)
    parser.add_argument("--days", type=int, default=30)
    args = parser.parse_args()
    if args.action == "prune":
        prune(args.path, args.days)
    elif NAME.fullmatch(args.path.name):
        if args.action == "seal":
            if sidecar(args.path).exists():
                raise ValueError("Archive already sealed")
            save(args.path, {"sha256": checksum(args.path), "restored": False})
        else:
            info = receipt(args.path)
            if args.action == "restored":
                info["restored"] = datetime.now(timezone.utc).isoformat()
                save(args.path, info)
    else:
        parser.error("Expected a timestamped MultiCata archive")
