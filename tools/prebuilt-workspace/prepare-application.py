"""Run the application's Playground setup with native, locked CI dependencies."""
import json
import subprocess
from pathlib import Path


def commands(steps):
    if not isinstance(steps, list) or not {"composer-install", "npm-install", "npm-build"} <= {
        step.get("type") for step in steps
    }:
        raise ValueError("Setup must include Composer install, npm install and npm build.")
    for step in steps:
        kind = step["type"]
        if kind == "composer-install":
            yield ["composer", "install", "--no-interaction", "--no-progress", "--prefer-dist"]
            yield ["composer", "check-platform-reqs"]
        elif kind == "composer-script":
            yield ["composer", "--no-interaction", "run-script", step["script"], *step.get("args", [])]
        elif kind == "artisan":
            yield ["php", "artisan", step["command"], "--no-interaction", *step.get("args", [])]
        elif kind == "npm-install":
            yield ["npm", "ci", "--no-audit", "--no-fund"]
        elif kind == "npm-build":
            yield ["npm", "run", step.get("script", "build")]
        elif kind == "storage-link":
            yield ["php", "artisan", "storage:link", "--no-interaction"]
        else:
            raise ValueError(f"Unsupported Playground setup step: {kind}")


if __name__ == "__main__":
    config = json.loads(Path("_playground/config.json").read_text())
    for command in list(commands(config["setup"]["steps"])):
        subprocess.run(command, check=True)
