"""Restore files through a loopback Storage S3 endpoint with their serving metadata."""
import argparse
import json
import runpy
import subprocess
from pathlib import Path


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("inventory", type=Path)
    p.add_argument("media", type=Path)
    p.add_argument("port", type=int, choices=range(1024, 65536), metavar="PORT")
    p.add_argument("--ownership-sql", type=Path)
    args = p.parse_args()
    safe_path = runpy.run_path(str(Path(__file__).with_name("media-cache.py")))["local_path"]
    catalog = json.loads(args.inventory.read_text(encoding="utf-8-sig"))
    endpoint = f"http://127.0.0.1:{args.port}/storage/v1/s3"
    owners = []
    for key in catalog["objects"]:
        source = safe_path(args.media, key)
        meta = catalog.get("versions", {}).get(key, {})
        command = ["rclone", "copyto", str(source), ":s3:"+key, "--s3-provider", "Other",
                   "--s3-env-auth", "--s3-region", "local", "--s3-endpoint", endpoint, "--retries", "2", "--metadata"]
        for field, header in [("type","content-type"), ("cache","cache-control")]:
            if meta.get(field):
                command.extend(["--metadata-set", header+"="+meta[field]])
        subprocess.run(command, check=True)
        if "owner_id" in meta or "owner" in meta:
            bucket, name = key.split("/", 1)
            owners.append((bucket, name, meta.get("owner_id"), meta.get("owner")))

    if args.ownership_sql:
        def sql_text(value):
            if value is None:
                return "NULL::text"
            encoded = value.encode("utf-8").hex()
            return f"convert_from(decode('{encoded}', 'hex'), 'UTF8')"

        with args.ownership_sql.open("x", encoding="utf8") as output:
            for bucket, name, owner_id, owner in owners:
                output.write(
                    f"UPDATE storage.objects SET owner_id={sql_text(owner_id)},"
                    f" owner=({sql_text(owner)})::uuid"
                    f" WHERE bucket_id={sql_text(bucket)} AND name={sql_text(name)};\n"
                )
