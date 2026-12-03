"""Create or verify a SHA-256 manifest of an offline Storage copy."""
import argparse
import hashlib
import json
from pathlib import Path


def inventory(root):
    objects = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise ValueError("Media copy contains a symbolic link")
        if path.is_file():
            with path.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            objects[path.relative_to(root).as_posix()] = [path.stat().st_size, digest]
    return objects


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["create", "verify", "compare"])
    parser.add_argument("folder", type=Path)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--database-inventory", type=Path)
    parser.add_argument("--source-inventory", type=Path)
    args = parser.parse_args()
    if args.action == "compare":
        if json.loads(args.folder.read_text(encoding="utf-8-sig")) != json.loads(args.manifest.read_text(encoding="utf-8-sig")):
            raise SystemExit("Source media changed during backup. Retry in a quiet interval.")
        return
    if not args.folder.is_dir() or args.manifest.resolve().is_relative_to(args.folder.resolve()):
        parser.error("Use a media directory and a separate manifest path.")
    files = inventory(args.folder)
    if args.database_inventory:
        catalog = json.loads(args.database_inventory.read_text(encoding="utf-8-sig"))
        sizes = {key: entry[0] for key, entry in files.items()}
        if sizes != catalog["objects"]:
            raise SystemExit("Stored files differ from the database catalog. Keep writes paused and retry.")
        if args.source_inventory:
            source = json.loads(args.source_inventory.read_text(encoding="utf-8-sig"))
            if source["buckets"] != catalog["buckets"]:
                raise SystemExit("Restored bucket visibility, limits or media types differ from the source.")
            for key, original in source.get("versions", {}).items():
                restored = catalog.get("versions", {}).get(key, {})
                if any(original.get(k) and original[k] != restored.get(k) for k in ("type", "cache")):
                    raise SystemExit("Restored object serving metadata differs from the source.")
                if any(k in original and original[k] != restored.get(k) for k in ("owner_id", "owner")):
                    raise SystemExit("Restored object ownership differs from the source.")
    if args.action == "create":
        with args.manifest.open("x", encoding="utf-8") as output:
            json.dump(files, output, sort_keys=True)
    elif files != json.loads(args.manifest.read_text(encoding="utf-8")):
        raise SystemExit("Media inventory or checksum mismatch")
    print(f"{len(files)} objects, {sum(v[0] for v in files.values())} bytes verified locally")


if __name__ == "__main__":
    main()
