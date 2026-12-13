"""Generate the browser integrity manifest from the converted police release."""
import hashlib
import json
import sys
from pathlib import Path


def describe(path):
    full = hashlib.sha256()
    blocks = []
    with path.open("rb") as source:
        while block := source.read(4 * 1024 * 1024):
            full.update(block)
            blocks.append(hashlib.sha256(block).hexdigest())
    return dict(size=path.stat().st_size, sha256=full.hexdigest(), blocks=blocks)


root = Path(sys.argv[1])
archive = describe(root / "police_pack.zip")
files = [dict(path="police/" + file.name, **describe(file))
         for file in sorted((root / "police_pack").iterdir()) if file.is_file()]
print(json.dumps(dict(zipSize=archive["size"], zipDigest=archive["sha256"],
                      ranges=archive["blocks"], chunkSize=4 * 1024 * 1024,
                      version="police-v2.2.5.2", url="./base/v2.2.5.2/police.zip",
                      source="https://github.com/liusihang/Veyra-LocalizationPlus/releases/tag/v2.2.5.2",
                      files=files)))
