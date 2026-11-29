import json
from pathlib import Path
import runpy
import sqlite3
import tempfile
import unittest

TOOLS = Path(__file__).resolve().parent
commands = runpy.run_path(TOOLS / "prepare-application.py")["commands"]
pack = runpy.run_path(TOOLS / "pack-linux.py")


class ApplicationContractTest(unittest.TestCase):
    def test_caller_configs_produce_locked_native_commands(self):
        examples = TOOLS / "examples"
        gymie = json.loads((examples / "gymie/_playground/config.fragment.json").read_text())
        laravel = json.loads((examples / "laravel/_playground/config.json").read_text())
        gymie_commands = list(commands(gymie["setup"]["steps"]))
        laravel_commands = list(commands(laravel["setup"]["steps"]))
        self.assertEqual(gymie_commands[:2], laravel_commands[:2])
        self.assertEqual(gymie_commands[2:4], [
            ["composer", "--no-interaction", "run-script", "setup-demo"],
            ["php", "artisan", "filament:assets", "--no-interaction"],
        ])
        self.assertEqual(laravel_commands[2], ["php", "artisan", "migrate", "--no-interaction", "--seed"])
        for argv in (gymie_commands, laravel_commands):
            self.assertEqual(argv[-2:], [["npm", "ci", "--no-audit", "--no-fund"], ["npm", "run", "build"]])

    def test_sanitizer_is_confined_to_packaged_application_files(self):
        select = pack["configured_sanitizer"]
        sanitizer = TOOLS / "examples/gymie/_playground/sanitize.sql"
        files = {"_playground/sanitize.sql": sanitizer}
        self.assertIsNone(select({}, files))
        self.assertEqual(select({"prebuilt": {"sanitizeSql": "sanitize.sql"}}, files), sanitizer)
        for path in ("../sanitize.sql", "/sanitize.sql", "sub/../sanitize.sql", "missing.sql"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                select({"prebuilt": {"sanitizeSql": path}}, files)

    def test_sanitize_database_keeps_seed_and_changes_only_the_copy(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.sqlite"
            output = Path(directory) / "clean.sqlite"
            sql = Path(directory) / "sanitize.sql"
            sql.write_text("DELETE FROM activity_log;")
            with sqlite3.connect(source) as db:
                for table in ("members", "activity_log", "sessions"):
                    db.execute(f"CREATE TABLE {table} (id INTEGER)")
                    db.execute(f"INSERT INTO {table} VALUES (1)")
            self.assertEqual(pack["sanitize_database"](source, output, sql),
                             {"activity_log": 0, "members": 1, "sessions": 0})
            with sqlite3.connect(source) as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM activity_log").fetchone(), (1,))


if __name__ == "__main__":
    unittest.main()
