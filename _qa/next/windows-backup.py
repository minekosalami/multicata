"""Exercise the Windows entry point offline. Only the two database CLIs are fixtures."""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path


def run(command, env, **kwargs):
    return subprocess.run(command, env=env, capture_output=True, text=True, **kwargs)


def check():
    with tempfile.TemporaryDirectory() as name:
        lab = Path(name)
        tools = lab / "bin"
        tools.mkdir()
        private = lab / "private"
        private.mkdir()
        remote = lab / "object-store"
        key = "creator-music/fixture/song.mp3"
        source = remote / key
        source.parent.mkdir(parents=True)
        source.write_bytes(b"hello")
        catalog = lab / "catalog.json"
        catalog.write_text(json.dumps({"objects": {key: 5}, "buckets": [],
                                       "versions": {key: {"version": "one"}}}))
        shim = tools / "fixture.py"
        shim.write_text("""import os, sys
from pathlib import Path
tool, *args = sys.argv[1:]
if tool == 'supabase':
    path = Path(args[args.index('-f') + 1])
    tables = ['auth.users','public.tracks','public.profiles','storage.buckets']
    path.write_text(''.join('COPY '+t+' (id) FROM stdin;\\n' for t in tables) if path.name == 'data.sql' else '-- fixture')
else:
    query = Path(args[args.index('-f') + 1]).name
    path = Path(args[args.index('-o') + 1])
    path.write_text(Path(os.environ['MC_FIXTURE_CATALOG']).read_text() if query == 'storage-inventory.sql' else '{}')
""")
        for program in ("psql", "supabase", "python"):
            args = f'"{shim}" {program} ' if program != "python" else ""
            (tools / (program + ".cmd")).write_text(f'@echo off\n"{sys.executable}" {args}%*\n')
        env = os.environ.copy()
        env.update(PATH=os.pathsep.join([str(tools), env["MC_AGE_BIN"], env["MC_RCLONE_BIN"], env["PATH"]]),
                   PGSERVICE="fixture", RCLONE_CONFIG=str(lab / "rclone.conf"),
                   RCLONE_CONFIG_FIXTURE_TYPE="alias", RCLONE_CONFIG_FIXTURE_REMOTE=str(remote),
                   MC_FIXTURE_CATALOG=str(catalog))
        age = Path(env["MC_AGE_BIN"])
        identity = lab / "identity"
        run([age / "age-keygen.exe", "-o", identity], env, check=True)
        recipient = run([age / "age-keygen.exe", "-y", identity], env, check=True).stdout.strip()
        command = ["powershell", "-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File", "ops/backup.ps1",
                   "-PrivateDirectory", str(private), "-ProjectRef", "a"*20, "-StorageRemote", "fixture",
                   "-Recipient", recipient]
        for expected in ("5 new object bytes", "0 new object bytes"):
            result = run(command, env)
            assert result.returncode == 0, result.stderr[-900:]
            assert expected in result.stdout
        archives = sorted(private.rglob("*.age"))
        assert len(archives) == 2
        tar = lab / "decrypted.tar"
        run([age / "age.exe", "-d", "-i", identity, "-o", tar, archives[-1]], env, check=True)
        assert subprocess.check_output(["tar", "-xOf", tar, "./media/" + key]) == b"hello"
        # A version change requires a fresh copy. Leave the source missing on purpose.
        catalog.write_text(catalog.read_text().replace('"one"', '"two"'))
        source.rename(source.with_suffix(".unavailable"))
        assert run(command, env).returncode != 0
        assert sorted(private.rglob("*.age")) == archives
        assert next(private.rglob("last-run.txt")).read_text().strip().endswith("failed")
        assert not list(private.rglob("payload.tar")) and not list(private.rglob("*.age.partial"))
        print("PASS Windows backup, repeat ACL setup, encrypted incremental copy and failed-source recovery")


if __name__ == "__main__":
    check()
