#!/usr/bin/env python3
"""Reproduce Playground's patched npm and pnpm assets for Vivari 1.1.3."""
import argparse
import base64
from collections import Counter
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import struct
import tarfile

REVISION = "r2"
BASE_PACKS = {
    "npm": "9cc4fdc47b130b415b2587fce0e9e24980f56fc406b510af3ba9dbcc6e72b5e0",
    "pnpm": "13a7eb4675441411f53014b9334df32533a5cef5999b517d8018d14d00f6a091",
}
# Exact SHA-512 integrities published for these npm registry tarballs.
TARBALLS = {
    "brace-expansion-1.1.20": "5/qk29RyvatwgzNMrvGjkIhKYzpJ0OUnPK+9TU+zS/CMJqzmb+UD0irWu42JfpUvO636fxd8IstgiydZRM/76A==",
    "brace-expansion-2.1.6": "pi/WFpBvCBmB/NsURt7hW5sDvuOqvJaDMDai7CrlT9xoehzWRzo/dhQRKqOhpPvlnicVaTzHCbzGnnTgpvMTFw==",
    "minimatch-3.1.4": "twmL+S8+7yIsE9wsqgzU3E8/LumN3M3QELrBZ20OdmQ9jB2JvW5oZtBEmft84k/Gs5CG9mqtWc6Y9vW+JEzGxw==",
    "minimatch-5.1.8": "7RN35vit8DeBclkofOVmBY0eDAZZQd1HzmukRdSyz95CRh8FT54eqnbj0krQr3mrHR6sfRyYkyhwBWjoV5uqlQ==",
    "minimatch-9.0.9": "OBwBN9AL4dqmETlpS2zasx+vTeWclWzkblfZk7KTA5j3jeOONz/tRCnZomUyvNg83wL5Zv9Ss6HMJXAgL8R2Yg==",
    "picomatch-2.3.2": "V7+vQEJ06Z+c5tSye8S+nHUfI51xoXIXjHQ99cQtKUkQqqO1kO/KCJUfZXuB47h/YBlDhah2H3hdUGXn8ie0oA==",
    "lodash-4.18.1": "dMInicTPVE8d1e5otfwmmjlxkZoUpiVLwyeTdUsi/Caj/gfzzblBcCE5sRHV/AsjuCmxWrte2TNGSYuCeCq+0Q==",
    "concat-map-0.0.1": "/Srv4dswyQNBfohGpz9o6Yb3Gz3SrUDqBH5rTuhGR7ahtlbYKnVxw2bCFMRljaA7EXHaXZ8wsHdodFvbkhKmqg==",
}
# The pinned esbuild bundle has exactly these CommonJS module factories.
INLINE = {
    "brace-expansion@1.1.11": ("playground-patches/brace-expansion-1.1.20", 1),
    "brace-expansion@2.0.1": ("node_modules/brace-expansion", 1),
    "minimatch@3.1.2": ("playground-patches/minimatch-3.1.4", 1),
    "minimatch@5.1.6": ("playground-patches/minimatch-5.1.8", 2),
    "picomatch@2.3.1": ("playground-patches/picomatch-2.3.2", 6),
    "lodash@4.17.21": ("playground-patches/lodash-4.18.1", 160),
}
MODULE = re.compile(
    r'^// (?P<label>[^\n]+)\n'
    r'(?P<declaration>var require_\w+ = __commonJS\(\{)\n'
    r'  "(?P=label)"\([^\n]*\) \{\n.*?^\}\);$',
    re.MULTILINE | re.DOTALL,
)
PNPM_LABEL = re.compile(r"^\.\./node_modules/\.pnpm/([^/]+)/node_modules/[^/]+/(.+)$")


def decode_pack(data):
    raw = gzip.decompress(data)
    length, = struct.unpack_from("<I", raw)
    blob_start = 4 + length
    header = json.loads(raw[4:blob_start])
    files = {}
    for item in header["files"]:
        name, offset, size = item["p"], item["o"], item["l"]
        if name in files or not 0 <= offset <= offset + size <= len(raw) - blob_start:
            raise ValueError(f"Invalid pack entry: {name}")
        files[name] = raw[blob_start + offset : blob_start + offset + size]
    return header, files


def encode_pack(version, files):
    entries = []
    offset = 0
    for name, data in files.items():
        entries.append({"p": name, "o": offset, "l": len(data)})
        offset += len(data)
    header = json.dumps(
        {"version": version, "revision": REVISION, "files": entries},
        separators=(",", ":"),
    ).encode()
    compressed = io.BytesIO()
    with gzip.GzipFile(fileobj=compressed, mode="wb", mtime=0) as stream:
        stream.write(struct.pack("<I", len(header)))
        stream.write(header)
        for data in files.values():
            stream.write(data)
    return compressed.getvalue()


def load_package(directory, package):
    data = (directory / f"{package}.tgz").read_bytes()
    if base64.b64encode(hashlib.sha512(data).digest()).decode() != TARBALLS[package]:
        raise ValueError(f"Registry integrity mismatch for {package}")
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        for member in archive:
            if member.isdir():
                continue
            path = PurePosixPath(member.name)
            if not member.isfile() or path.parts[0] != "package" or ".." in path.parts:
                raise ValueError(f"Unexpected tar entry: {member.name}")
            name = path.relative_to("package").as_posix()
            if name in files:
                raise ValueError(f"Duplicate tar entry: {name}")
            files[name] = archive.extractfile(member).read()
    meta = json.loads(files["package.json"])
    if package != f'{meta["name"]}-{meta["version"]}':
        raise ValueError(f"Unexpected package metadata for {package}")
    return files


def copy_tree(files, root, package):
    prefix = root + "/"
    for path in list(files):
        if path.startswith(prefix):
            del files[path]
    files.update((prefix + path, data) for path, data in package.items())


def redirect_inline(files):
    counts = Counter()
    bundle = files["dist/pnpm.cjs"].decode()

    def redirect(match):
        label = PNPM_LABEL.fullmatch(match["label"])
        if label is None or label[1] not in INLINE:
            return match[0]
        root, _ = INLINE[label[1]]
        target = f"./{root}/{label[2]}"
        if "dist/" + target[2:] not in files:
            raise ValueError(f"Missing patched module for {match['label']}")
        counts[label[1]] += 1
        return (
            f'{match["declaration"]}\n'
            f'  {json.dumps(target)}(exports2, module2) {{\n'
            f'    module2.exports = require({json.dumps(target)});\n'
            '  }\n});'
        )

    bundle = MODULE.sub(redirect, bundle)
    if counts != Counter({name: item[1] for name, item in INLINE.items()}):
        raise ValueError(f"Unexpected pnpm module counts: {counts}")
    if any(f"/{name}/" in bundle for name in INLINE):
        raise ValueError("Old pnpm module labels remain")
    files["dist/pnpm.cjs"] = bundle.encode()


def refresh(base, tarballs, output):
    packages = {name: load_package(tarballs, name) for name in TARBALLS}
    output.mkdir(parents=True, exist_ok=True)
    for tool, checksum in BASE_PACKS.items():
        data = (base / f"{tool}-pack.bin").read_bytes()
        if hashlib.sha256(data).hexdigest() != checksum:
            raise ValueError(f"Unexpected baseline {tool} pack")
        header, files = decode_pack(data)
        modules = "node_modules" if tool == "npm" else "dist/node_modules"
        for name, patched in (("brace-expansion", "2.1.6"), ("minimatch", "9.0.9")):
            copy_tree(files, f"{modules}/{name}", packages[f"{name}-{patched}"])
        if tool == "pnpm":
            patch_root = "dist/playground-patches"
            for package in ("brace-expansion-1.1.20", "minimatch-3.1.4", "minimatch-5.1.8", "picomatch-2.3.2", "lodash-4.18.1"):
                copy_tree(files, f"{patch_root}/{package}", packages[package])
            copy_tree(files, f"{patch_root}/minimatch-3.1.4/node_modules/brace-expansion", packages["brace-expansion-1.1.20"])
            copy_tree(files, f"{patch_root}/node_modules/concat-map", packages["concat-map-0.0.1"])
            redirect_inline(files)
        path = output / f"{tool}-pack-{REVISION}.bin"
        path.write_bytes(encode_pack(header["version"], files))
        print(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("tarballs", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    refresh(args.baseline, args.tarballs, args.output)
