"""Offline incremental-copy, interruption, integrity and retention tests."""
import hashlib
import importlib.util
import os
import tempfile
import time
from pathlib import Path


def module(name):
    spec = importlib.util.spec_from_file_location(name, Path("ops") / (name + ".py"))
    imported = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(imported)
    return imported


cache_ops = module("media-cache")
sets = module("backup-sets")
with tempfile.TemporaryDirectory() as name:
    root = Path(name)
    cache = root / "cache"
    key = "creator-music/fixture/record.mp3"
    body = b"first"
    calls = []

    def run(label, interrupt=False):
        media = root / label
        media.mkdir()
        tag = hashlib.md5(body).hexdigest()
        catalog = {"objects": {key: len(body)}, "versions": {key: {"etag": tag}}}

        def fetch(k, dest):
            calls.append(k)
            if interrupt:
                raise InterruptedError("fixture interruption")
            dest.write_bytes(body)

        cache_ops.snapshot(catalog, cache, media, fetch, lambda *_: None)
        assert (media / key).read_bytes() == body

    run("first")
    run("unchanged")
    assert len(calls) == 1
    body = b"other"
    try:
        run("interrupted", True)
        raise AssertionError("Expected interruption")
    except InterruptedError:
        pass
    run("retry")
    assert len(calls) == 3
    (cache / hashlib.sha256(body).hexdigest()).write_bytes(b"wrong")
    run("repair")
    assert len(calls) == 4
    archives = []
    for i in range(3):
        p = root / f"multicata-2026010{i+1}-000000-00000000.age"
        p.write_bytes(bytes([i]))
        sets.save(p, {"sha256": sets.checksum(p), "restored": False})
        t = time.time() - 60*86400
        os.utime(p, (t,t))
        archives.append(p)
    sets.prune(root, 30)
    assert all(p.exists() for p in archives)
    oldest, middle, newest = archives
    info = sets.receipt(oldest)
    info["restored"] = True
    sets.save(oldest, info)
    sets.prune(root, 30)
    assert oldest.exists() and newest.exists() and not middle.exists()
    oldest.write_bytes(b"damaged")
    try:
        sets.prune(root, 30)
        raise AssertionError("Expected damaged seal")
    except ValueError:
        pass
print("PASS incremental reuse, changed content, interrupted retry, corrupt cache and last-restored retention")
