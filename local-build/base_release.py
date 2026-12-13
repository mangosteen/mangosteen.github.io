"""Build the browser archives from an imported radio pack and the shipped base chunks."""
import argparse
import base64
import hashlib
import json
import subprocess
import tempfile
import zipfile
import zlib
from pathlib import Path

SOURCE = "https://github.com/liusihang/Veyra-LocalizationPlus/releases/tag/v2.2.5.2"
SITE = Path(__file__).resolve().parents[1]
OLD = SITE / "packs/base"
OUT = SITE / "base/v2.2.5.2"
BLOCK = 4 * 1024 * 1024


def sha(data):
    return hashlib.sha256(data).hexdigest()


def delta(old, new):
    with tempfile.TemporaryDirectory() as directory:
        a, b = (Path(directory) / name for name in ("old", "new"))
        a.write_bytes(old)
        b.write_bytes(new)
        result = subprocess.run(
            ["git", "diff", "--no-index", "--binary", "--no-ext-diff", "--", a, b],
            capture_output=True,
        )
        if result.returncode != 1:
            raise ValueError(result.stderr)
        sections = result.stdout.split(b"GIT binary patch\n", 1)
        if len(sections) == 1 or not sections[1].startswith(b"delta "):
            return b"L" + new
        header, *lines = sections[1].split(b"\n\n", 1)[0].splitlines()
        data = zlib.decompress(b"".join(base64.b85decode(line[1:]) for line in lines))
        if len(data) != int(header.split()[1]):
            raise ValueError("Invalid Git delta")
        return b"D" + data


def put(archive, path, data):
    entry = zipfile.ZipInfo(path)
    archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)


def build(radio):
    old = json.loads((OLD / "manifest.json").read_text())
    files = []
    OUT.mkdir(parents=True, exist_ok=True)
    with (zipfile.ZipFile(OUT / "base.zip", "w") as full,
          zipfile.ZipFile(OUT / "radio.zip", "w") as repair,
          zipfile.ZipFile(OUT / "radio-update.zip", "w") as patch):
        for file in old["files"]:
            path = file["path"]
            previous = b"".join((OLD / c["sha256"]).read_bytes() for c in file["chunks"])
            if sha(previous) != file["sha256"]:
                raise ValueError(path)
            data = previous
            if path.startswith("radio/"):
                data = (radio / Path(path).name).read_bytes()
                put(repair, path, data)
                if data != previous:
                    put(patch, path, delta(previous, data))
            put(full, path, data)
            chunks = [dict(offset=i, size=len(data[i:i + BLOCK]), sha256=sha(data[i:i + BLOCK]))
                      for i in range(0, len(data), BLOCK)]
            files.append(dict(path=path, size=len(data), sha256=sha(data), chunks=chunks))
    patch_bytes = (OUT / "radio-update.zip").read_bytes()
    manifest = dict(format=1, version=sha(json.dumps(files, sort_keys=True).encode()),
                    files=files, source=SOURCE, archiveUrl="base.zip", radioUrl="radio.zip",
                    patch=dict(version=old["version"], url="radio-update.zip",
                               size=len(patch_bytes), sha256=sha(patch_bytes)))
    (OUT / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("converted_radio", type=Path)
    build(parser.parse_args().converted_radio)
