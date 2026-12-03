"""Materialize a complete offline media set using a verified, project-specific cache."""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path, PureWindowsPath


def digest(path, algorithm):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, algorithm).hexdigest()


def local_path(root, key):
    # Legacy names that Windows cannot represent must fail the backup explicitly.
    parts = key.split("/")
    if any(not p or p in (".", "..") or p.endswith((" ", ".")) or
           re.search(r'[<>:"\\|?*\x00-\x1f]', p) or PureWindowsPath(p).is_reserved() for p in parts):
        raise ValueError("Storage key cannot be safely represented on Windows")
    return root.joinpath(*parts)


def snapshot(catalog, cache, media, fetch, verify):
    cache.mkdir(exist_ok=True)
    index = cache / "index.json"
    previous = json.loads(index.read_text(encoding="utf8")) if index.exists() else {}
    current = {}
    fetched = 0
    seen = set()
    def checkpoint(entries):
        temp = index.with_suffix(".partial")
        temp.write_text(json.dumps(entries), encoding="utf8")
        os.replace(temp, index)

    for key, size in catalog["objects"].items():
        destination = local_path(media, key)
        if key.casefold() in seen or destination.exists():
            raise ValueError("Storage keys collide in the backup folder")
        seen.add(key.casefold())
        record = catalog["versions"][key]
        tag = (record.get("etag") or "").strip('"').lower()
        stamp = [record.get("version"), tag, size]
        old = previous.get(key, {})
        sha = old.get("sha", "")
        cached = cache / sha if re.fullmatch("[a-f0-9]{64}", sha) else None
        reuse = ((stamp[0] or tag) and old.get("stamp") == stamp and cached and
                 cached.is_file() and cached.stat().st_size == size and digest(cached, "sha256") == sha)
        destination.parent.mkdir(parents=True, exist_ok=True)
        if reuse:
            shutil.copyfile(cached, destination)
        else:
            fetch(key, destination)
            if destination.stat().st_size != size:
                raise ValueError("Storage object changed size during copy")
            if re.fullmatch("[a-f0-9]{32}", tag):
                if digest(destination, "md5") != tag:
                    raise ValueError("Downloaded file differs from the source ETag")
            else:
                verify(key, destination)
            sha = digest(destination, "sha256")
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as file:
                tmp = Path(file.name)
            shutil.copyfile(destination, tmp)
            os.replace(tmp, cache / sha)
            fetched += size
        current[key] = {"stamp": stamp, "sha": sha}
        if not reuse:
            # Reuse independently verified bytes if the copy is interrupted.
            previous[key] = current[key]
            checkpoint(previous)
    checkpoint(current)
    # This cache is reproducible. Keep only active content-addressed blobs.
    active = {row["sha"] for row in current.values()}
    for entry in cache.iterdir():
        if re.fullmatch("[a-f0-9]{64}", entry.name) and entry.name not in active:
            entry.unlink()
    print(f"{len(current)} objects materialized; {fetched} new object bytes, excluding verification and retries")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("inventory", type=Path)
    p.add_argument("cache", type=Path)
    p.add_argument("media", type=Path)
    source = p.add_mutually_exclusive_group(required=True)
    source.add_argument("remote", nargs="?")
    source.add_argument("--project-ref")
    args = p.parse_args()
    if args.remote and not re.fullmatch("[a-zA-Z0-9_-]+", args.remote):
        p.error("Expected a named source remote")
    if args.project_ref and not re.fullmatch("[a-z0-9]{20}", args.project_ref):
        p.error("Expected a Supabase project reference")

    def fetch(key, destination):
        if args.project_ref:
            cli = shutil.which("supabase")
            if not cli:
                raise RuntimeError("Cannot find the linked Supabase CLI")
            command = [cli, "--experimental", "storage", "cp",
                       f"--remote={args.project_ref}", "ss:///" + key, "./object"]
            # Use a relative target on Windows and keep CLI state outside the media tree.
            with tempfile.TemporaryDirectory(dir=args.cache) as scratch:
                subprocess.run(command, cwd=scratch, check=True)
                os.replace(Path(scratch) / "object", destination)
        else:
            command = ["rclone", "copyto", args.remote + ":" + key, str(destination),
                       "--retries", "2", "--low-level-retries", "2"]
            subprocess.run(command, check=True)

    def verify(key, destination):
        with tempfile.TemporaryDirectory(dir=args.cache) as scratch:
            independent = Path(scratch) / "check"
            fetch(key, independent)
            if digest(independent, "sha256") != digest(destination, "sha256"):
                raise ValueError("Independent Storage copy differs")

    snapshot(json.loads(args.inventory.read_text(encoding="utf-8-sig")), args.cache, args.media, fetch, verify)


if __name__ == "__main__":
    main()
