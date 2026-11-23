import React, { useEffect, useState } from "react";
import type { PlaygroundApi } from "../../php/client";
import { ModalTitle } from "./ModalTitle";

export type CapturedEmail = {
  id: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  body: string;
};

export function EmailModal({
  open,
  api,
  onClose
}: {
  open: boolean;
  api: PlaygroundApi | null;
  onClose: () => void;
}) {
  const [emails, setEmails] = useState<CapturedEmail[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function loadEmails() {
    if (!api) return;
    setLoading(true);
    try {
      let logText = "";
      try {
        logText = await api.readText("/workspace/storage/logs/laravel.log");
      } catch {
        // no log yet
      }

      // Parse emails from logText: Laravel logs emails when MAIL_MAILER=log
      const parsed: CapturedEmail[] = [];
      const blocks = logText.split(/\[\d{4}-\d{2}-\d{2}[^\]]+\]\s+(?:local|production)\.DEBUG:/g);

      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i].trim();
        if (b.includes("From:") || b.includes("Subject:") || b.includes("To:")) {
          const fromMatch = b.match(/From:\s*([^\r\n]+)/i);
          const toMatch = b.match(/To:\s*([^\r\n]+)/i);
          const subjectMatch = b.match(/Subject:\s*([^\r\n]+)/i);
          const dateMatch = b.match(/Date:\s*([^\r\n]+)/i);

          const from = fromMatch ? fromMatch[1].trim() : "Laravel <noreply@laravel-playground.test>";
          const to = toMatch ? toMatch[1].trim() : "developer@example.com";
          const subject = subjectMatch ? subjectMatch[1].trim() : "Notification";
          const date = dateMatch ? dateMatch[1].trim() : new Date().toLocaleTimeString();

          parsed.unshift({
            id: `email-${i}`,
            from,
            to,
            subject,
            date,
            body: b
          });
        }
      }

      setEmails(parsed);
      if (parsed.length && !selectedId) {
        setSelectedId(parsed[0].id);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      loadEmails().catch(() => {});
    }
  }, [open]);

  async function sendTestEmail() {
    if (!api) return;
    setSending(true);
    setStatusMessage(null);
    try {
      const code = `\\Illuminate\\Support\\Facades\\Mail::raw("Hello from Playground for Laravel!\\n\\nThis email was dispatched via Laravel Mail and captured by the log driver in the playground environment.\\n\\nHappy building!", function($m){ $m->to("developer@laravel-playground.test")->subject("Welcome to Playground for Laravel: Test Email #" . rand(100, 999)); }); echo "MAIL_SENT";`;
      const res = await api.runArtisan(["tinker", "--execute", code]);
      if (res.stdout.includes("MAIL_SENT") || res.exitCode === 0) {
        setStatusMessage("Test email sent!");
        await loadEmails();
      } else {
        setStatusMessage(`Error: ${res.stderr || res.stdout}`);
      }
    } catch (e) {
      setStatusMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
      setTimeout(() => setStatusMessage(null), 3500);
    }
  }

  const selectedEmail = emails.find((e) => e.id === selectedId) ?? emails[0];

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        className="mt-10 flex h-[80vh] w-full max-w-[920px] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#1e2028] text-slate-100 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect width="20" height="16" x="2" y="4" rx="2" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <ModalTitle className="text-white">Email Inbox</ModalTitle>
                <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                  {emails.length} {emails.length === 1 ? "email" : "emails"}
                </span>
              </div>
              <p className="text-xs text-slate-400">Captured outgoing emails from the Laravel mail system</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {statusMessage ? <span className="text-xs text-emerald-400 mr-2">{statusMessage}</span> : null}
            <button
              className="rounded-lg bg-[#ff2d20] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#e02619] disabled:opacity-50 transition"
              disabled={!api || sending}
              onClick={sendTestEmail}
            >
              {sending ? "Sending…" : "Send Test Email"}
            </button>
            <button
              className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white transition"
              onClick={loadEmails}
              title="Refresh inbox"
            >
              ↻ Refresh
            </button>
            <button
              className="rounded-lg border border-transparent p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
              onClick={onClose}
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* Email list */}
          <div className="w-[300px] shrink-0 border-r border-white/10 bg-[#191b22] overflow-auto">
            {!emails.length ? (
              <div className="p-6 text-center text-xs text-slate-400">
                <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-white/5 text-slate-500">
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <rect width="20" height="16" x="2" y="4" rx="2" />
                    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                  </svg>
                </div>
                <div className="font-medium text-slate-300">No emails captured yet</div>
                <div className="mt-1 leading-relaxed">
                  Send a test email above or trigger <code className="text-red-400">Mail::to()</code> from your code.
                </div>
              </div>
            ) : (
              emails.map((e) => (
                <div
                  key={e.id}
                  className={`cursor-pointer border-b border-white/5 p-3 text-left transition ${
                    e.id === selectedEmail?.id ? "bg-white/10" : "hover:bg-white/5"
                  }`}
                  onClick={() => setSelectedId(e.id)}
                >
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span className="truncate max-w-[150px] font-medium text-slate-200">{e.from}</span>
                    <span className="text-[10px] shrink-0">{e.date}</span>
                  </div>
                  <div className="truncate text-xs font-semibold text-white">{e.subject}</div>
                  <div className="truncate text-[11px] text-slate-400 mt-1">To: {e.to}</div>
                </div>
              ))
            )}
          </div>

          {/* Email preview */}
          <div className="flex min-h-0 flex-1 flex-col bg-[#16181f] overflow-auto p-5">
            {selectedEmail ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-white/10 bg-[#1e2028] p-4">
                  <h3 className="text-base font-semibold text-white">{selectedEmail.subject}</h3>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-400">
                    <div>
                      <span className="text-slate-500">From:</span> {selectedEmail.from}
                    </div>
                    <div>
                      <span className="text-slate-500">To:</span> {selectedEmail.to}
                    </div>
                    <div>
                      <span className="text-slate-500">Date:</span> {selectedEmail.date}
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-white/10 bg-[#1e2028] p-4">
                  <div className="mb-2 text-xs font-medium text-slate-400">Message Content</div>
                  <pre className="font-mono text-xs text-slate-300 whitespace-pre-wrap leading-relaxed">
                    {selectedEmail.body}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                Select an email from the left to view details
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
