export type ToolingJobKind = "composer" | "build";
export type ToolingJobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export type ToolingJobSummary = {
  id: string;
  kind: ToolingJobKind;
  status: ToolingJobStatus;
  phase: string;
  message: string;
  progress: number;
  createdAt: string;
  updatedAt: string;
  error: string | null;
  artifactReady: boolean;
};

export type ToolingJobEvent = {
  seq: number;
  at: string;
  type: "status" | "log" | "done";
  status?: ToolingJobStatus;
  phase?: string;
  message?: string;
  progress?: number;
  stream?: "stdout" | "stderr";
  chunk?: string;
  error?: string | null;
};

export type ToolingJobView = ToolingJobSummary & {
  logs: string;
};

export class ToolingRequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "ToolingRequestError";
  }
}

async function requestError(response: Response, fallback: string): Promise<ToolingRequestError> {
  const text = await response.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { error?: string };
    if (body.error) return new ToolingRequestError(body.error, response.status);
  } catch {}
  return new ToolingRequestError(text || `${fallback} (${response.status})`, response.status);
}

function jobUrl(base: URL, jobId: string, suffix = ""): string {
  return new URL(`/v1/jobs/${encodeURIComponent(jobId)}${suffix}`, base).toString();
}

export async function createToolingJob(
  base: URL,
  token: string,
  kind: ToolingJobKind,
  workspaceZip: ArrayBuffer,
  headers: Record<string, string> = {}
): Promise<ToolingJobSummary> {
  const response = await fetch(new URL(`/v1/jobs/${kind}`, base), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "content-type": "application/zip",
      ...headers
    },
    body: workspaceZip
  });
  if (!response.ok) throw await requestError(response, "Could not start tooling job");
  const payload = (await response.json()) as { job?: ToolingJobSummary };
  if (!payload.job?.id) throw new Error("Companion returned an invalid job response.");
  return payload.job;
}

export async function streamToolingJob(
  base: URL,
  token: string,
  jobId: string,
  onEvent: (event: ToolingJobEvent) => void
): Promise<ToolingJobEvent> {
  const response = await fetch(jobUrl(base, jobId, "/events"), {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) throw await requestError(response, "Could not read tooling job output");
  if (!response.body) throw new Error("Companion did not provide a job output stream.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminalEvent: ToolingJobEvent | null = null;

  const consumeLine = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as ToolingJobEvent;
    onEvent(event);
    if (event.type === "done") terminalEvent = event;
  };

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      consumeLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
    if (done) break;
  }
  if (buffer.trim()) consumeLine(buffer);
  if (!terminalEvent) throw new Error("Tooling job stream ended before completion.");
  return terminalEvent;
}

export async function downloadToolingArtifact(base: URL, token: string, jobId: string): Promise<ArrayBuffer> {
  const response = await fetch(jobUrl(base, jobId, "/artifact"), {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) throw await requestError(response, "Could not download tooling artifacts");
  return response.arrayBuffer();
}

export async function cancelToolingJob(base: URL, token: string, jobId: string): Promise<void> {
  const response = await fetch(jobUrl(base, jobId), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) throw await requestError(response, "Could not cancel tooling job");
}
