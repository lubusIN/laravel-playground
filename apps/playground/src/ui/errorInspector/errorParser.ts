/**
 * Error parsing and normalization engine for Laravel Playground Error Inspector.
 */

export interface StackFrame {
  index: number;
  file: string; // project-relative path e.g. "app/Http/Controllers/PaymentController.php"
  rawFile: string; // full raw path e.g. "/workspace/app/Http/Controllers/PaymentController.php"
  line: number;
  column?: number;
  call?: string; // e.g. "App\Services\PaymentService->pay()"
  isVendor: boolean;
  isApplication: boolean;
  canOpenInEditor: boolean;
}

export interface LaravelErrorDetail {
  errorType: string; // e.g. "Class not found", "Database exception", "View exception", "Vite manifest not found", "Application error"
  exceptionClass?: string; // e.g. "Error", "Illuminate\Database\QueryException", "Illuminate\View\ViewException"
  message: string; // Clean, readable message without redundant stack traces
  sourceFile?: string; // Normalized relative project path e.g. "app/Http/Controllers/PaymentController.php"
  rawSourceFile?: string; // e.g. "/workspace/app/Http/Controllers/PaymentController.php"
  sourceLine?: number; // e.g. 42
  sourceColumn?: number;
  canOpenInEditor: boolean;
  stackFrames: StackFrame[];
  primaryApplicationFrame?: StackFrame;
  httpStatus?: number;
  requestPath?: string;
  timestamp: string;
  projectId?: string;
  rawText: string;
  isViteManifestError?: boolean;
  isDependencyError?: boolean;
}

/**
 * Normalizes a file path to be relative to the project workspace root.
 * Returns null if the path is internal (e.g. [internal function] or eval'd code).
 */
export function normalizeWorkspacePath(rawPath: string): string | null {
  if (!rawPath) return null;
  const cleaned = rawPath.trim();
  if (cleaned.startsWith("[") || cleaned.includes("eval()'d code") || cleaned === "{main}") {
    return null;
  }

  // Remove file:// scheme if present
  let path = cleaned.replace(/^file:\/\//, "");

  // Normalize /workspace/ or workspace/ prefix
  path = path.replace(/^\/?workspace\//, "");
  path = path.replace(/^\/+/, "");

  return path || null;
}

/**
 * Resolves a normalized path back to the workspace root path (/workspace/...).
 * Checks against path traversal.
 */
export function resolveWorkspaceFullPath(relPath: string): string | null {
  if (!relPath) return null;
  // If already absolute or starts with workspace/, strip leading /workspace
  let cleaned = relPath.trim();
  if (cleaned.startsWith("/workspace/")) {
    cleaned = cleaned.slice("/workspace/".length);
  } else if (cleaned.startsWith("workspace/")) {
    cleaned = cleaned.slice("workspace/".length);
  } else if (cleaned.startsWith("/")) {
    return null; // Absolute paths outside /workspace/ are forbidden
  }

  const parts = cleaned.split("/").filter(Boolean);
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) return null; // path traversal outside workspace
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return `/workspace/${resolved.join("/")}`;
}

/**
 * Masks sensitive tokens, passwords, cookies, and keys in error strings.
 */
export function maskSecrets(text: string): string {
  if (!text) return "";
  return text
    // Mask base64 APP_KEYs
    .replace(/(base64:[A-Za-z0-9+/=]{40,})/g, "base64:[MASKED]")
    // Mask Bearer tokens
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1[MASKED]")
    // Mask database passwords and auth tokens in connection strings / SQL queries / array config
    .replace(/(password\s*(?:=>|[:=]|\s+)\s*['"]?)[^\s,'"]+(['"]?)/gi, "$1[MASKED]$2")
    .replace(/(token\s*(?:=>|[:=]|\s+)\s*['"]?)[^\s,'"]+(['"]?)/gi, "$1[MASKED]$2")
    .replace(/(DB_PASSWORD\s*=\s*)[^\s]+/gi, "$1[MASKED]")
    .replace(/(identified\s+by\s+['"])[^'"]+(['"])/gi, "$1[MASKED]$2")
    // Mask session cookies and auth tokens
    .replace(/(laravel_session=)[^;\s]+/gi, "$1[MASKED]")
    .replace(/(XSRF-TOKEN=)[^;\s]+/gi, "$1[MASKED]")
    .replace(/(api_key|app_secret|secret_key|private_key)\s*[:=]\s*['"]?[^\s,'"]+['"]?/gi, "$1=[MASKED]");
}

/**
 * Parses raw stack trace lines into structured StackFrame objects.
 */
export function parseStackTrace(text: string): StackFrame[] {
  if (!text) return [];
  const frames: StackFrame[] = [];
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Pattern 1: Standard PHP stack trace line:
    // #0 /workspace/app/Http/Controllers/PaymentController.php(42): App\Services\PaymentService->pay()
    const phpTraceMatch = trimmed.match(/^#(\d+)\s+([^(:]+)(?:\((\d+)\))?:\s*(.*)$/);
    if (phpTraceMatch) {
      const idx = parseInt(phpTraceMatch[1], 10);
      const rawFile = phpTraceMatch[2].trim();
      const lineNum = phpTraceMatch[3] ? parseInt(phpTraceMatch[3], 10) : 1;
      const call = phpTraceMatch[4]?.trim() || undefined;

      const norm = normalizeWorkspacePath(rawFile);
      if (!norm) continue;

      const isVendor = norm.startsWith("vendor/") || norm.includes("/vendor/");
      frames.push({
        index: idx,
        file: norm,
        rawFile,
        line: lineNum,
        call,
        isVendor,
        isApplication: !isVendor,
        canOpenInEditor: true
      });
      continue;
    }

    // Pattern 2: Ignition / Spatie / Node style:
    // at app/Http/Controllers/PaymentController.php:42
    const atMatch = trimmed.match(/^(?:at\s+)?([^\s:]+\.php)(?::(\d+))?(?::(\d+))?/i);
    if (atMatch && !trimmed.startsWith("#")) {
      const rawFile = atMatch[1].trim();
      const lineNum = atMatch[2] ? parseInt(atMatch[2], 10) : 1;
      const norm = normalizeWorkspacePath(rawFile);
      if (!norm) continue;

      const isVendor = norm.startsWith("vendor/") || norm.includes("/vendor/");
      frames.push({
        index: frames.length,
        file: norm,
        rawFile,
        line: lineNum,
        isVendor,
        isApplication: !isVendor,
        canOpenInEditor: true
      });
    }
  }

  return frames;
}

/**
 * Strips HTML, scripts, and styles from HTML error pages (e.g. Laravel 500 pages)
 * to leave readable error text and stack traces.
 */
export function stripHtml(input: string): string {
  if (!input || (!input.includes("<") && !input.includes(">"))) {
    return input;
  }
  return input
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<svg[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n/g, "\n")
    .trim();
}

/**
 * Inspects raw text or HTML to extract structured Laravel error information.
 */
export function parseLaravelError(
  rawInput: string,
  context?: {
    httpStatus?: number;
    requestPath?: string;
    projectId?: string;
    timestamp?: string;
  }
): LaravelErrorDetail {
  const isHtml = typeof rawInput === "string" && (rawInput.includes("<html") || rawInput.includes("<!DOCTYPE") || rawInput.includes("<body"));
  const rawText = isHtml ? stripHtml(rawInput) : (rawInput || "");
  const timestamp = context?.timestamp || new Date().toISOString();
  const httpStatus = context?.httpStatus;
  const requestPath = context?.requestPath;
  const projectId = context?.projectId;

  let errorType = "Application Error";
  let exceptionClass: string | undefined;
  let message = "";
  let sourceFile: string | undefined;
  let rawSourceFile: string | undefined;
  let sourceLine: number | undefined;
  let sourceColumn: number | undefined;
  let isViteManifestError = false;
  let isDependencyError = false;

  // 1. Check for Vite Manifest error
  if (
    /ViteManifestNotFoundException/i.test(rawText) ||
    /Vite manifest not found/i.test(rawText)
  ) {
    isViteManifestError = true;
    errorType = "Vite manifest not found";
    exceptionClass = "Illuminate\\Foundation\\ViteManifestNotFoundException";
    const pathMatch = rawText.match(/Vite manifest not found at:\s*([^\s\n]+)/i);
    const manifestPath = pathMatch ? pathMatch[1] : "/workspace/public/build/manifest.json";
    message = `Vite manifest not found at ${manifestPath}. Frontend build assets are missing.`;
    sourceFile = "vite.config.js";
    sourceLine = 1;
  }

  // 2. Check for Blade View Exception
  else if (
    /ViewException/i.test(rawText) ||
    /View\s*\[[^\]]+\]\s*has error/i.test(rawText) ||
    /\(View:\s*([^\s)]+\.blade\.php)\)/i.test(rawText)
  ) {
    errorType = "Blade view error";
    exceptionClass = "Illuminate\\View\\ViewException";

    // Extract the original .blade.php file path (not the compiled cache file)
    const bladeMatch = rawText.match(/\(View:\s*([^\s)]+\.blade\.php)\)/i);
    if (bladeMatch) {
      rawSourceFile = bladeMatch[1].trim();
      sourceFile = normalizeWorkspacePath(rawSourceFile) || undefined;
    }

    // Extract specific Blade line if present, e.g. at /workspace/resources/views/welcome.blade.php:14
    if (sourceFile) {
      const linePattern = new RegExp(`${sourceFile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:(\\d+)`, "i");
      const lineMatch = rawText.match(linePattern);
      if (lineMatch) {
        sourceLine = parseInt(lineMatch[1], 10);
      }
    }

    // Extract view message
    const msgMatch = rawText.match(/ViewException:\s*([^(\n]+)/i) ||
      rawText.match(/has error:\s*([^(\n]+)/i) ||
      rawText.match(/Uncaught\s+([^\n(]+)\(View:/i);
    message = msgMatch ? msgMatch[1].trim() : "An error occurred while compiling or rendering the Blade template.";
  }

  // 3. Check for Database Query Exception
  else if (
    /QueryException/i.test(rawText) ||
    /SQLSTATE\[/i.test(rawText) ||
    /no such table/i.test(rawText)
  ) {
    errorType = "Database query exception";
    exceptionClass = "Illuminate\\Database\\QueryException";

    const sqlStateMatch = rawText.match(/(SQLSTATE\[[^\]]+\]:\s*[^(\n]+)/i);
    if (sqlStateMatch) {
      message = sqlStateMatch[1].trim();
    } else {
      const dbMsg = rawText.match(/QueryException:\s*([^(\n]+)/i);
      message = dbMsg ? dbMsg[1].trim() : "A database query error occurred.";
    }
  }

  // 4. Check for Class Not Found / ReflectionException
  else if (
    /Class ['"]?([^'"\s]+)['"]? not found/i.test(rawText) ||
    /Class ['"]?([^'"\s]+)['"]? does not exist/i.test(rawText) ||
    /ReflectionException:\s*Class\s*['"]?([^'"\s]+)['"]?/i.test(rawText)
  ) {
    errorType = "Class not found";
    const classMatch =
      rawText.match(/Class ['"]([^'"]+)['"] not found/i) ||
      rawText.match(/Class ['"]([^'"]+)['"] does not exist/i) ||
      rawText.match(/Class ([^\s]+) not found/i) ||
      rawText.match(/ReflectionException:\s*Class\s*['"]?([^'"\s]+)['"]?/i);

    const missingClass = classMatch ? classMatch[1] : "";
    if (missingClass === "view" || rawText.includes('Class "view" does not exist') || rawText.includes("Class 'view' does not exist")) {
      message = 'Class "view" does not exist';
    } else {
      message = missingClass;
    }
    exceptionClass = missingClass.includes("view") ? "ReflectionException" : "Error";

    if (
      missingClass.startsWith("Laravel\\") ||
      missingClass.startsWith("Filament\\") ||
      missingClass.startsWith("Livewire\\")
    ) {
      isDependencyError = true;
    }
  }

  // 5. Check for Call to Undefined Method
  else if (/Call to undefined method\s+/i.test(rawText)) {
    errorType = "Method not found";
    exceptionClass = "Error";
    const methodMatch = rawText.match(/Call to undefined method\s+([^\n]+?)(?:\s+in\s+|$)/i);
    message = methodMatch ? `Call to undefined method ${methodMatch[1].trim()}` : "Call to undefined method.";
  }

  // 6. Check for Syntax / Parse Error
  else if (/Parse error:\s*(syntax error[^\n]+)/i.test(rawText) || /syntax error/i.test(rawText)) {
    errorType = "Syntax error";
    exceptionClass = "ParseError";
    const syntaxMatch = rawText.match(/(?:Parse error:\s*)?(syntax error[^\n]+)/i);
    message = syntaxMatch ? syntaxMatch[1].trim() : "PHP syntax error detected.";
  }

  // 7. Check for Composer issues
  else if (/Composer detected issues/i.test(rawText) || /failed opening required/i.test(rawText)) {
    errorType = "Dependency error";
    exceptionClass = "ComposerError";
    isDependencyError = true;
    message = "Composer dependencies are incomplete or missing required packages.";
  }

  // 8. General fallback for other errors
  if (!message) {
    if (/internal server error/i.test(rawText) || /500\s*\|\s*server error/i.test(rawText)) {
      message = "500 Internal Server Error";
      errorType = "Internal Server Error";
    } else {
      const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const significant = lines.find((l) =>
        /exception/i.test(l) ||
        /error/i.test(l) ||
        /fatal/i.test(l) ||
        /uncaught/i.test(l)
      );
      message = significant || lines[0] || "An unhandled error occurred in the application.";
    }
  }

  // Clean message from redundant prefixes like "Fatal error: Uncaught Exception:"
  message = message
    .replace(/^PHP Fatal error:\s*(?:Uncaught\s+)?/i, "")
    .replace(/^Fatal error:\s*(?:Uncaught\s+)?/i, "")
    .replace(/^(?:Uncaught\s+)?[A-Za-z0-9_\\]+Exception:\s*/i, "")
    .replace(/^(?:Uncaught\s+)?Error:\s*/i, "")
    .trim();

  // If sourceFile is not yet resolved, try extracting from "in /workspace/... on line 42" or "...php:42"
  if (!sourceFile) {
    const fileLineMatch =
      rawText.match(/in\s+([^\s:]+\.php)(?:\s+on\s+line\s+|\:)(\d+)/i) ||
      rawText.match(/([^\s:()]+\.php)(?:\((\d+)\)|\:(\d+))/i);

    if (fileLineMatch) {
      rawSourceFile = fileLineMatch[1].trim();
      const norm = normalizeWorkspacePath(rawSourceFile);
      if (norm) {
        sourceFile = norm;
        sourceLine = parseInt(fileLineMatch[2] || fileLineMatch[3], 10);
      }
    }
  }

  // Parse all stack frames
  const stackFrames = parseStackTrace(rawText);

  // Identify the most relevant application frame
  let primaryApplicationFrame: StackFrame | undefined = stackFrames.find((f) => f.isApplication);

  // If the error occurred in a vendor file, but there is an application frame that initiated it:
  if (sourceFile?.startsWith("vendor/") && primaryApplicationFrame) {
    // Keep sourceFile as the primary application frame so Open in Editor takes the developer
    // to their code rather than deep vendor files!
    sourceFile = primaryApplicationFrame.file;
    sourceLine = primaryApplicationFrame.line;
    rawSourceFile = primaryApplicationFrame.rawFile;
  }

  const canOpenInEditor = Boolean(sourceFile && !sourceFile.startsWith("[") && sourceLine && sourceLine > 0);

  return {
    errorType,
    exceptionClass,
    message: maskSecrets(message),
    sourceFile,
    rawSourceFile,
    sourceLine,
    sourceColumn,
    canOpenInEditor,
    stackFrames,
    primaryApplicationFrame,
    httpStatus,
    requestPath,
    timestamp,
    projectId,
    rawText: maskSecrets(rawText),
    isViteManifestError,
    isDependencyError
  };
}
