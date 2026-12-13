"""Loopback preview with range reads from a local or SSH-hosted police ZIP."""
import argparse
import json
import re
import shlex
import subprocess
import tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

SITE = Path(__file__).resolve().parents[1]
META = json.loads((SITE / "police.json").read_text())
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--police-zip", required=True)
parser.add_argument("--ssh-host")
parser.add_argument("--base-release-dir", type=Path, help="Directory holding the three base ZIPs")
parser.add_argument("--port", type=int, default=8765)
args = parser.parse_args()


archives = {"/base/v2.2.5.2/police.zip": (args.police_zip, META["zipSize"])}
if args.base_release_dir:
    paths = [args.base_release_dir / name for name in ("base.zip", "radio.zip", "radio-update.zip")]
    if args.ssh_host:
        stat = shlex.join(["stat", "-c", "%s", "--", *map(str, paths)])
        sizes = subprocess.check_output(["ssh", "-oBatchMode=yes", "-oConnectTimeout=8",
                                         args.ssh_host, stat], text=True).splitlines()
    else:
        sizes = [path.stat().st_size for path in paths]
    for path, size in zip(paths, sizes, strict=True):
        archives["/base/v2.2.5.2/" + path.name] = (str(path), int(size))


class Preview(SimpleHTTPRequestHandler):
    def send_head(self):
        entry = archives.get(urlsplit(self.path).path)
        if entry is None:
            return super().send_head()
        archive_path, size = entry
        header = self.headers.get("Range")
        start, end = 0, size - 1
        if header:
            match = re.fullmatch(r"bytes=(\d+)-(\d*)", header)
            if not match:
                self.send_error(416)
                return
            start = int(match[1])
            end = int(match[2]) if match[2] else size - 1
            if start > end or end >= size:
                self.send_error(416)
                return
        self.send_response(206 if header else 200)
        self.send_header("Content-Type", "application/zip")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if header:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if self.command == "HEAD":
            return
        remaining = end - start + 1
        if args.ssh_host:
            command = shlex.join(["dd", "if=" + archive_path, "bs=1M",
                                  "iflag=skip_bytes,count_bytes", f"skip={start}",
                                  f"count={remaining}", "status=none"])
            ssh = ["ssh", "-oBatchMode=yes", "-oConnectTimeout=8", "-oServerAliveInterval=10",
                   "-oServerAliveCountMax=2", "-oControlMaster=auto", "-oControlPersist=30",
                   "-S", socket_dir + "/ssh", args.ssh_host, command]
            with subprocess.Popen(ssh,
                                  stdout=subprocess.PIPE) as proc:
                try:
                    self.copyfile(proc.stdout, self.wfile)
                finally:
                    proc.stdout.close()
        else:
            with open(archive_path, "rb") as stream:
                stream.seek(start)
                while remaining:
                    block = stream.read(min(remaining, 1024 * 1024))
                    if not block:
                        raise EOFError("Incomplete police archive")
                    self.wfile.write(block)
                    remaining -= len(block)


with tempfile.TemporaryDirectory(prefix="gamesub-preview-") as socket_dir:
    ThreadingHTTPServer(("127.0.0.1", args.port), partial(Preview, directory=SITE)).serve_forever()
