"""Package a reviewed, prepared Laravel checkout for the version 1 Playground importer."""
import hashlib
import json
import os
import re
import shutil
import sqlite3
import stat
import sys
import tempfile
import zipfile
from contextlib import closing
from pathlib import Path

ARCHIVE_LIMIT = 64 * 1024 * 1024
EXPANDED_LIMIT = 256 * 1024 * 1024
ENTRY_LIMIT = 25_000
DATABASE = "database/database.sqlite"
RUNTIME_DIRS = ("bootstrap/cache/", "storage/logs/", "storage/framework/")
HOUSEKEEPING = (
    "sessions", "personal_access_tokens", "password_reset_tokens", "jobs", "failed_jobs",
    "job_batches", "cache", "cache_locks", "notifications",
)
REQUIRED = {
    "artisan", "composer.json", "composer.lock", "vendor/autoload.php",
    "vendor/composer/installed.json", "package.json", "package-lock.json", "public/index.php",
    DATABASE, "_playground/config.json",
}


def excluded(path):
    parts = path.split("/")
    name = parts[-1].lower()
    if set(parts) & {".git", ".github", ".composer", "node_modules"}:
        return True
    if path.startswith(RUNTIME_DIRS) and name != ".gitignore":
        return True
    if path == "public/hot":
        return True
    return (
        (name == ".env" or name.startswith(".env.")) and name != ".env.example"
        or name in {"auth.json", ".npmrc", ".netrc", ".git-credentials", ".ds_store"}
        or name.endswith((".log", ".sqlite-wal", ".sqlite-shm", ".sqlite-journal", ".pem", ".key", ".p12"))
        or (name.endswith((".sqlite", ".sqlite3", ".db")) and path != DATABASE)
    )


def sanitize_database(source, destination, extra_sql):
    with closing(sqlite3.connect(f"{source.as_uri()}?mode=ro", uri=True)) as original:
        with closing(sqlite3.connect(destination)) as clean:
            original.backup(clean)
            clean.execute("PRAGMA secure_delete=ON")
            tables = {row[0] for row in clean.execute("SELECT name FROM sqlite_schema WHERE type = 'table'")}
            commands = [f'DELETE FROM "{table}";' for table in HOUSEKEEPING if table in tables]
            if "users" in tables and any(row[1] == "remember_token" for row in clean.execute("PRAGMA table_info(users)")):
                commands.append("UPDATE users SET remember_token=NULL;")
            if extra_sql:
                commands.append(extra_sql.read_text())
            clean.executescript("BEGIN;\n" + "\n".join(commands) + "\nCOMMIT;\nVACUUM;")
            mode = clean.execute("PRAGMA journal_mode=DELETE").fetchone()[0]
            if mode != "delete" or clean.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("Prepared SQLite database failed integrity checks.")
            if clean.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("Prepared SQLite database contains invalid foreign keys.")
            return {table: clean.execute('SELECT COUNT(*) FROM "' + table.replace('"', '""') + '"').fetchone()[0]
                    for table in sorted(tables) if not table.startswith("sqlite_")}


def workspace_files(root):
    files = {}
    for directory, folders, names in os.walk(root):
        relative = Path(directory).relative_to(root)
        for name in folders[:]:
            item = relative / name
            if excluded(item.as_posix() + "/") or item.as_posix() == "public/storage" and (root / item).is_symlink():
                folders.remove(name)
            elif (root / item).is_symlink():
                raise ValueError(f"Unsupported directory symlink: {item}")
        for name in names:
            item = relative / name
            path = item.as_posix()
            if excluded(path) or path == "public/storage" and (root / item).is_symlink():
                continue
            if "\\" in path or any(ord(character) < 32 for character in path):
                raise ValueError(f"Unsupported archive path: {path!r}")
            mode = (root / item).lstat().st_mode
            if not stat.S_ISREG(mode):
                raise ValueError(f"Unsupported filesystem entry: {path}")
            files[path] = root / item
    if missing := REQUIRED - files.keys():
        raise ValueError(f"Missing prepared files: {', '.join(sorted(missing))}")
    if "_playground/prebuilt.json" in files:
        raise ValueError("The reviewed source must not supply generated bundle metadata.")
    return files


def validate_manifest(files):
    path = files.get("public/build/manifest.json") or files.get("public/build/.vite/manifest.json")
    manifest = json.loads(path.read_text()) if path else {}
    if not manifest or not isinstance(manifest, dict):
        raise ValueError("Build did not produce a Vite manifest.")
    for entry in manifest.values():
        for asset in [entry["file"], *entry.get("css", []), *entry.get("assets", [])]:
            file = files.get(f"public/build/{asset}")
            if not file or not file.stat().st_size:
                raise ValueError(f"Manifest references a missing or empty asset: {asset}")
        if any(dependency not in manifest for dependency in entry.get("imports", []) + entry.get("dynamicImports", [])):
            raise ValueError("Manifest references a missing entry.")


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def configured_sanitizer(config, files):
    relative = config.get("prebuilt", {}).get("sanitizeSql")
    if relative is None:
        return None
    if not isinstance(relative, str) or not re.fullmatch(r"(?:[\w.-]+/)*[\w.-]+\.sql", relative) or any(
        part in {".", ".."} for part in relative.split("/")
    ):
        raise ValueError("prebuilt.sanitizeSql must be a relative SQL file under _playground.")
    path = files.get(f"_playground/{relative}")
    if path is None:
        raise ValueError("The configured prebuilt sanitizer was not found.")
    return path


def package(root, output, repository, commit, platform):
    files = workspace_files(root)
    validate_manifest(files)
    config = json.loads(files["_playground/config.json"].read_text())
    runtime = config["runtime"]
    target = runtime["php"]
    extensions = sorted({name.lower() for name in runtime["extensions"]})
    if target not in {"8.3", "8.4"} or not 1 <= len(extensions) <= 32 or any(
        not re.fullmatch(r"[a-z0-9_-]{1,40}", name) for name in extensions
    ):
        raise ValueError("Unsupported PHP target or extension list in the Playground configuration.")
    if not platform["php"].startswith(target + ".") or set(extensions) - set(platform["extensions"]):
        raise ValueError("The preparation platform does not satisfy the configured PHP target.")
    if not re.fullmatch(r"[a-z0-9_.-]+/[a-z0-9_.-]+", repository, re.I) or not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("A repository and full commit SHA are required.")
    metadata = {
        "version": 1, "repository": repository, "commit": commit,
        "php": target, "extensions": extensions, "prepared": {"database": True, "frontend": True},
    }
    with tempfile.TemporaryDirectory(dir=output) as staging:
        stage = Path(staging)
        clean = stage / "database.sqlite"
        counts = sanitize_database(files[DATABASE], clean, configured_sanitizer(config, files))
        files[DATABASE] = clean
        internal = stage / "prebuilt.json"
        internal.write_text(json.dumps(metadata, separators=(",", ":")) + "\n")
        files["_playground/prebuilt.json"] = internal
        expanded = sum(file.stat().st_size for file in files.values())
        if len(files) > ENTRY_LIMIT or expanded > EXPANDED_LIMIT:
            raise ValueError("Prepared bundle exceeds the Playground archive entry or expanded size limit.")
        archive = stage / "workspace.zip"
        inventory = {}
        with zipfile.ZipFile(archive, "w", allowZip64=False) as result:
            for path, file in sorted(files.items()):
                mode = 0o755 if file.stat().st_mode & 0o111 else 0o644
                entry = zipfile.ZipInfo(path, date_time=(1980, 1, 1, 0, 0, 0))
                entry.create_system = 3
                entry.external_attr = (stat.S_IFREG | mode) << 16
                # ZipFile.open() reads this field from the entry when choosing compression.
                entry.compress_type = zipfile.ZIP_DEFLATED
                with file.open("rb") as source, result.open(entry, "w") as destination:
                    shutil.copyfileobj(source, destination)
                inventory[path] = {"bytes": file.stat().st_size, "sha256": sha256(file), "mode": oct(mode)}
        size = archive.stat().st_size
        if size > ARCHIVE_LIMIT:
            raise ValueError("Prepared bundle exceeds the Playground compressed size limit.")
        # The importer counts the larger of compressed and original size for each entry.
        with zipfile.ZipFile(archive) as completed:
            if sum(max(info.compress_size, info.file_size) for info in completed.infolist()) > EXPANDED_LIMIT:
                raise ValueError("Prepared bundle exceeds the Playground expanded size limit.")
        release = {
            **metadata,
            "archive": {"url": "./workspace.zip", "bytes": size, "sha256": sha256(archive),
                        "expandedBytes": expanded, "entries": len(files)},
            "lockfiles": {name: inventory[name]["sha256"] for name in ("composer.lock", "package-lock.json")},
            "preparation": platform,
        }
        (stage / "workspace.json").write_text(json.dumps(release, indent=2) + "\n")
        (stage / "inventory.json").write_text(json.dumps({"files": inventory, "databaseRows": counts}, indent=2) + "\n")
        for name in ("workspace.zip", "workspace.json", "inventory.json"):
            os.link(stage / name, output / name)
        print(json.dumps(release, indent=2))


if __name__ == "__main__":
    root, output, repository, commit, platform = sys.argv[1:]
    package(Path(root).resolve(), Path(output).resolve(), repository, commit, json.loads(platform))
