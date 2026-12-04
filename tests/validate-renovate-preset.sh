#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

jq empty default.json

npx --yes --package=renovate renovate-config-validator --strict --no-global default.json

RE2_MODULE_PATH="$(
  npm exec --yes --package=renovate -- node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const bin = process.env.PATH.split(path.delimiter)
      .map((dir) => path.join(dir, "renovate-config-validator"))
      .find((candidate) => fs.existsSync(candidate));
    if (!bin) process.exit(1);
    const pkgRoot = path.resolve(fs.realpathSync(bin), "../..");
    console.log(require.resolve("re2", { paths: [pkgRoot, path.dirname(pkgRoot)] }));
  '
)"
export RE2_MODULE_PATH

node --test tests/renovate-preset.test.mjs
