import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { evaluateAuditDirectory } from "./audit-summary.mjs";

test("evaluateAuditDirectory passes when both composer and npm audits exit 0", async () => {
  const dir = await mkdtemp(join(tmpdir(), "audit-pass-"));
  await writeFile(join(dir, "audit-status.json"), JSON.stringify({ composer: 0, npm: 0 }));
  const result = evaluateAuditDirectory(dir);
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines, []);
});

test("evaluateAuditDirectory formats composer advisories, npm vulnerabilities, fixes, and execution errors", async () => {
  const dir = await mkdtemp(join(tmpdir(), "audit-fail-"));
  await writeFile(join(dir, "audit-status.json"), JSON.stringify({ composer: 1, npm: 1 }));
  await writeFile(join(dir, "composer-audit.json"), JSON.stringify({
    advisories: {
      "laravel/framework": [{
        advisoryId: "PKSA-123",
        packageName: "laravel/framework",
        affectedVersions: ">=13.0,<13.33.0",
        title: "Example framework advisory",
        cve: "CVE-2026-0001",
        link: "https://github.com/advisories/GHSA-example",
        severity: "high",
      }],
    },
    abandoned: { "old/pkg": "new/pkg" },
  }));
  await writeFile(join(dir, "npm-audit.json"), JSON.stringify({
    metadata: { vulnerabilities: { critical: 1, high: 0, moderate: 1, low: 0, info: 0, total: 2 } },
    vulnerabilities: {
      "shell-quote": {
        name: "shell-quote",
        severity: "critical",
        isDirect: false,
        range: "<1.10.1",
        via: [{ title: "Command injection", url: "https://github.com/advisories/GHSA-pqg4-j6r4-53mv" }],
        fixAvailable: { name: "concurrently", version: "9.0.0", isSemVerMajor: true },
      },
      "postcss": {
        name: "postcss",
        severity: "moderate",
        isDirect: true,
        range: "<8.4.31",
        via: ["other-pkg"],
        fixAvailable: false,
      },
    },
  }));
  const result = evaluateAuditDirectory(dir);
  assert.equal(result.ok, false);
  const text = result.lines.join("\n");
  assert.match(text, /\[high\] laravel\/framework \(CVE-2026-0001, affected: >=13\.0,<13\.33\.0\): Example framework advisory/);
  assert.match(text, /Abandoned package\(s\) \(1\):/);
  assert.match(text, /old\/pkg — replace with new\/pkg/);
  assert.match(text, /Summary: 1 critical, 1 moderate \(2 total\)/);
  assert.match(text, /\[critical\] shell-quote \(transitive, range: <1\.10\.1\): Command injection .* update concurrently to 9\.0\.0 \(breaking\/major\)/);
  assert.match(text, /\[moderate\] postcss \(direct, range: <8\.4\.31\): via other-pkg — fix: no automatic fix available/);
});

test("evaluateAuditDirectory reports audit execution errors and missing reports clearly", async () => {
  const dir = await mkdtemp(join(tmpdir(), "audit-err-"));
  await writeFile(join(dir, "audit-status.json"), JSON.stringify({ composer: 2, npm: 1 }));
  await writeFile(join(dir, "npm-audit.json"), JSON.stringify({
    error: { code: "ENOTFOUND", summary: "request to registry.npmjs.org failed" },
  }));
  const result = evaluateAuditDirectory(dir);
  assert.equal(result.ok, false);
  const text = result.lines.join("\n");
  assert.match(text, /Composer audit \(exit code 2\):\n  - Audit execution error: report file missing\./);
  assert.match(text, /npm audit \(exit code 1\):\n  - Audit execution error: ENOTFOUND: request to registry\.npmjs\.org failed/);
});
