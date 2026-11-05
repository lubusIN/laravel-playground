import React, { useEffect, useMemo, useRef, useState } from "react";
import type { PlaygroundApi, SqliteQueryResult } from "../../php/client";

function asString(v: unknown): string {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export function DbPanel({ api }: { api: PlaygroundApi }) {
  const [tables, setTables] = useState<string[] | null>(null);
  const [selectedTable, setSelectedTable] = useState<string>("");
  const [sql, setSql] = useState<string>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SqliteQueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [adminerState, setAdminerState] = useState<"checking" | "missing" | "incomplete" | "ready">("checking");
  const sqlRef = useRef<HTMLTextAreaElement | null>(null);

  const tableOptions = useMemo(() => (tables ?? []).slice().sort((a, b) => a.localeCompare(b)), [tables]);

  async function refreshTables() {
    setBusy(true);
    setError(null);
    try {
      const t = await api.sqliteListTables();
      setTables(t);
      setSelectedTable((prev) => (prev && t.includes(prev) ? prev : t[0] ?? ""));
    } catch (e) {
      setTables([]);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function runQuery(nextSql: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await api.sqliteQuery(nextSql, { maxRows: 200 });
      setResult(res);
      if (!res.ok) setError(res.error);
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    refreshTables().catch(() => {});
    api
      .getPreviewUrl()
      .then((u) => setPreviewUrl(String(u ?? "")))
      .catch(() => setPreviewUrl(""));

    // Detect Adminer presence in the current workspace, auto-installing if missing.
    const checkAdminer = async () => {
      try {
        let entries = await api.list("/workspace/public/__tools__").catch(() => []);
        let names = new Set((entries ?? []).map((e) => e.name));
        let hasWrapper = names.has("adminer.php");
        let hasCore = names.has("adminer-core.php");
        if ((!hasWrapper || !hasCore) && typeof (api as any).ensureAdminerTools === "function") {
          await (api as any).ensureAdminerTools().catch(() => {});
          entries = await api.list("/workspace/public/__tools__").catch(() => []);
          names = new Set((entries ?? []).map((e) => e.name));
          hasWrapper = names.has("adminer.php");
          hasCore = names.has("adminer-core.php");
        }
        setAdminerState(hasWrapper && hasCore ? "ready" : hasWrapper ? "incomplete" : "missing");
      } catch {
        setAdminerState("missing");
      }
    };
    checkAdminer();

    const onArtisanRan = (ev: Event) => {
      const detail = (ev as CustomEvent).detail as any;
      const exitCode = Number(detail?.exitCode ?? 0);
      if (!Number.isFinite(exitCode) || exitCode !== 0) return;
      // After successful artisan runs (migrate/seed/etc), refresh table list automatically.
      refreshTables().catch(() => {});
    };
    window.addEventListener("lp:artisan-ran", onArtisanRan as EventListener);
    return () => window.removeEventListener("lp:artisan-ran", onArtisanRan as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedTable) return;
    const safe = selectedTable.replace(/"/g, '""');
    setSql(`SELECT * FROM "${safe}" LIMIT 50;`);
    runQuery(`SELECT * FROM "${safe}" LIMIT 50;`).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTable]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <div className="text-xs text-muted">Database (SQLite)</div>
        <div className="flex items-center gap-2">
          <button
            className="rounded-lg border border-border bg-black/5 px-2 py-1 text-xs hover:border-slate-300 disabled:opacity-50"
            disabled={!previewUrl || adminerState !== "ready"}
            onClick={() => {
              if (api && typeof (api as any).ensureAdminerTools === "function") {
                (api as any).ensureAdminerTools().catch(() => {});
              }
              const base = previewUrl.replace(/\/+$/, "");
              const db = "/workspace/database/database.sqlite";
              // Adminer selects SQLite driver via the `sqlite` param, but opens the file via the `db` param.
              // Provide both so the page works even if some SAPIs don't populate `$_GET` reliably.
              const href = `${base}/__tools__/adminer.php?sqlite=${encodeURIComponent(db)}&db=${encodeURIComponent(db)}&_ts=${Date.now()}`;
              window.open(href, "_blank", "noopener,noreferrer");
            }}
            title={
              adminerState === "ready"
                ? "Open Adminer"
                : adminerState === "incomplete"
                  ? "Adminer is incomplete in this workspace. Rebuild rootfs.zip (pnpm base-image -- --clean) and Reset."
                  : adminerState === "missing"
                    ? "Adminer is not bundled. Rebuild rootfs.zip (pnpm base-image) and Reset."
                    : "Checking Adminer…"
            }
          >
            Adminer
          </button>
          <button
            className="rounded-lg border border-border bg-black/5 px-2 py-1 text-xs hover:border-slate-300 disabled:opacity-50"
            disabled={busy}
            onClick={() => refreshTables().catch(() => {})}
            title="Refresh tables"
          >
            Refresh
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="w-[220px] shrink-0 border-r border-border bg-slate-50">
          <div className="px-3 py-2">
            <div className="text-[11px] font-semibold text-muted">Tables</div>
            <select
              className="mt-2 w-full rounded-md border border-border bg-panel px-2 py-1 text-xs outline-none focus:border-brand/60"
              value={selectedTable}
              disabled={busy || !tableOptions.length}
              onChange={(e) => setSelectedTable(e.target.value)}
            >
              {!tableOptions.length ? <option value="">(none)</option> : null}
              {tableOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <div className="mt-2 text-[11px] text-muted">
              {tables === null ? "Loading…" : `${tableOptions.length} table${tableOptions.length === 1 ? "" : "s"}`}
            </div>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          <div className="border-b border-border bg-panel px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-muted">SQL</div>
              <div className="flex items-center gap-2">
                <button
                  className="rounded-lg border border-border bg-black/5 px-2 py-1 text-xs hover:border-slate-300 disabled:opacity-50"
                  disabled={busy}
                  onClick={() => {
                    const t = "SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name;";
                    setSql(t);
                    runQuery(t).catch(() => {});
                    sqlRef.current?.focus();
                  }}
                  title="Show schema from sqlite_master"
                >
                  Schema
                </button>
                <button
                  className="rounded-lg border border-brand/50 bg-brand/10 px-2 py-1 text-xs text-brand hover:border-brand/70 disabled:opacity-50"
                  disabled={busy || !sql.trim()}
                  onClick={() => runQuery(sql).catch(() => {})}
                >
                  Run
                </button>
              </div>
            </div>
            <textarea
              ref={sqlRef}
              className="mono mt-2 h-[88px] w-full resize-none rounded-md border border-border bg-black/5 px-2 py-2 text-[13px] outline-none focus:border-brand/60"
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              spellCheck={false}
              placeholder="SELECT * FROM users LIMIT 50;"
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "enter") {
                  e.preventDefault();
                  runQuery(sql).catch(() => {});
                }
              }}
            />
            <div className="mt-1 text-[11px] text-muted">
              Tip: <span className="mono">Ctrl/⌘+Enter</span> to run. Results are capped to 200 rows.
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto bg-bg px-3 py-3">
            {busy ? <div className="text-xs text-muted">Running…</div> : null}
            {error ? <div className="mb-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700">{error}</div> : null}
            {!result ? <div className="text-xs text-muted">Run a query to see results.</div> : null}

            {result && result.ok && result.kind === "changes" ? (
              <div className="text-xs">
                Changes: <span className="mono">{result.changes}</span>
              </div>
            ) : null}

            {result && result.ok && result.kind === "rows" ? (
              result.rows.length ? (
                <div className="overflow-hidden rounded-md border border-border bg-panel">
                  <div className="overflow-auto">
                    <table className="w-full text-[13px]">
                      <thead className="bg-slate-50 text-muted">
                        <tr>
                          {result.columns.map((c) => (
                            <th key={c} className="whitespace-nowrap border-b border-border px-2 py-1 text-left font-semibold">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {result.rows.map((row, idx) => (
                          <tr key={idx} className="odd:bg-white even:bg-slate-50/60">
                            {result.columns.map((c) => (
                              <td key={`${idx}_${c}`} className="whitespace-nowrap border-b border-border px-2 py-1 font-normal">
                                {asString((row as any)[c])}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {result.truncated ? (
                    <div className="border-t border-border bg-slate-50 px-2 py-1 text-[11px] text-muted">
                      Showing first 200 rows.
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="text-xs text-muted">No rows.</div>
              )
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
