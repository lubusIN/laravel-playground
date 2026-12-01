import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SEVERITY_RANK = { critical: 0, high: 1, moderate: 2, medium: 2, low: 3, info: 4, unknown: 5 };
const rank = value => SEVERITY_RANK[String(value || "unknown").toLowerCase()] ?? 5;
const trimText = (value, max = 240) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function readOptionalJson(filePath) {
  let raw;
  try {
    raw = readFileSync(filePath, "utf8").trim();
  } catch (error) {
    return { ok: false, reason: error?.code === "ENOENT" ? "report file missing" : "report file unreadable" };
  }
  if (!raw) return { ok: false, reason: "report file is empty" };
  try {
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false, reason: "report output is not valid JSON" };
  }
}

export function formatComposerAudit(statusCode, report) {
  const lines = [`Composer audit (exit code ${statusCode}):`];
  if (!report.ok) {
    lines.push(`  - Audit execution error: ${report.reason}.`);
    return lines;
  }
  const data = report.data;
  if (data?.error || data?.message) {
    lines.push(`  - Audit execution error: ${trimText(data.error?.message || data.error || data.message)}`);
    return lines;
  }
  const advisoriesObj = data?.advisories && typeof data.advisories === "object" ? data.advisories : {};
  const entries = [];
  for (const [pkg, list] of Object.entries(advisoriesObj)) {
    const items = Array.isArray(list) ? list : [list];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      entries.push({
        pkg: item.packageName || pkg,
        severity: String(item.severity || "unknown").toLowerCase(),
        id: item.cve || item.advisoryId || "advisory",
        affected: item.affectedVersions || "unknown range",
        title: trimText(item.title || "Security advisory"),
        link: trimText(item.link || ""),
      });
    }
  }
  entries.sort((a, b) => rank(a.severity) - rank(b.severity) || a.pkg.localeCompare(b.pkg));
  if (entries.length) {
    lines.push(`  - Found ${entries.length} advisory record(s):`);
    for (const item of entries) {
      const linkPart = item.link ? ` (${item.link})` : "";
      lines.push(
        `    * [${item.severity}] ${item.pkg} (${item.id}, affected: ${item.affected}): ${item.title}${linkPart} — fix: update ${item.pkg} in composer.lock`,
      );
    }
  }
  const abandoned = data?.abandoned && typeof data.abandoned === "object" ? Object.entries(data.abandoned) : [];
  if (abandoned.length) {
    lines.push(`  - Abandoned package(s) (${abandoned.length}):`);
    for (const [pkg, replacement] of abandoned) {
      lines.push(`    * ${pkg} — ${replacement ? `replace with ${replacement}` : "no replacement specified"}`);
    }
  }
  if (!entries.length && !abandoned.length) {
    lines.push("  - Audit exited non-zero without advisory details (possible execution or network error).");
  }
  return lines;
}

function formatNpmFix(fixAvailable) {
  if (fixAvailable === true) return "fix available (npm audit fix)";
  if (fixAvailable && typeof fixAvailable === "object") {
    const major = fixAvailable.isSemVerMajor ? " (breaking/major)" : "";
    return `update ${fixAvailable.name} to ${fixAvailable.version}${major}`;
  }
  return "no automatic fix available";
}

export function formatNpmAudit(statusCode, report) {
  const lines = [`npm audit (exit code ${statusCode}):`];
  if (!report.ok) {
    lines.push(`  - Audit execution error: ${report.reason}.`);
    return lines;
  }
  const data = report.data;
  if (data?.error) {
    const code = data.error.code ? `${data.error.code}: ` : "";
    lines.push(`  - Audit execution error: ${code}${trimText(data.error.summary || data.error.detail || "unknown error")}`);
    return lines;
  }
  const counts = data?.metadata?.vulnerabilities;
  if (counts && typeof counts === "object") {
    const parts = ["critical", "high", "moderate", "low", "info"]
      .filter(level => Number(counts[level]) > 0)
      .map(level => `${counts[level]} ${level}`);
    if (parts.length) lines.push(`  - Summary: ${parts.join(", ")} (${counts.total ?? 0} total)`);
  }
  const vulns = data?.vulnerabilities && typeof data.vulnerabilities === "object"
    ? Object.values(data.vulnerabilities) : [];
  vulns.sort((a, b) => rank(a?.severity) - rank(b?.severity) || String(a?.name || "").localeCompare(String(b?.name || "")));
  if (vulns.length) {
    for (const vuln of vulns) {
      if (!vuln || typeof vuln !== "object") continue;
      const severity = String(vuln.severity || "unknown").toLowerCase();
      const via = Array.isArray(vuln.via) ? vuln.via : [];
      const directAdvisories = via.filter(item => item && typeof item === "object");
      const viaNames = via.filter(item => typeof item === "string");
      const detail = directAdvisories.length
        ? directAdvisories.map(item => `${trimText(item.title || "Advisory")}${item.url ? ` (${trimText(item.url)})` : ""}`).join("; ")
        : viaNames.length ? `via ${viaNames.join(", ")}` : "see npm-audit.json";
      const scope = vuln.isDirect ? "direct" : "transitive";
      lines.push(
        `    * [${severity}] ${vuln.name} (${scope}, range: ${vuln.range || "*"}): ${detail} — fix: ${formatNpmFix(vuln.fixAvailable)}`,
      );
    }
  } else {
    lines.push("  - Audit exited non-zero without vulnerability details (possible execution or network error).");
  }
  return lines;
}

export function evaluateAuditDirectory(directory) {
  const statusReport = readOptionalJson(join(directory, "audit-status.json"));
  if (!statusReport.ok) {
    return {
      ok: false,
      lines: [`Automatic publication blocked: audit-status.json is unavailable (${statusReport.reason}).`],
    };
  }
  const composerCode = Number(statusReport.data?.composer);
  const npmCode = Number(statusReport.data?.npm);
  if (!Number.isInteger(composerCode) || !Number.isInteger(npmCode)) {
    return {
      ok: false,
      lines: ["Automatic publication blocked: audit-status.json contains invalid exit codes."],
    };
  }
  if (composerCode === 0 && npmCode === 0) {
    return { ok: true, lines: [] };
  }
  const lines = [
    `Automatic publication blocked: dependency audits failed (composer=${composerCode}, npm=${npmCode}).`,
  ];
  if (composerCode !== 0) {
    lines.push(...formatComposerAudit(composerCode, readOptionalJson(join(directory, "composer-audit.json"))));
  }
  if (npmCode !== 0) {
    lines.push(...formatNpmAudit(npmCode, readOptionalJson(join(directory, "npm-audit.json"))));
  }
  lines.push("Resolve the reported advisories in lockfiles, or use the manual approval workflow (prebuilt-workspace.yml + prebuilt-release.yml).");
  return { ok: false, lines };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("Usage: audit-summary.mjs <prebuilt-output-dir>");
    process.exitCode = 1;
  } else {
    const result = evaluateAuditDirectory(dir);
    if (!result.ok) {
      for (const line of result.lines) console.error(line);
      process.exitCode = 1;
    }
  }
}
