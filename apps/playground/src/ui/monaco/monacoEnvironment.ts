import * as monaco from "monaco-editor";
import { loader } from "@monaco-editor/react";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import cssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import tsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";

let initialized = false;

export function getWorkerTypeForLabel(label: string): "json" | "css" | "html" | "typescript" | "editor" {
  if (label === "json") return "json";
  if (label === "css" || label === "scss" || label === "less") return "css";
  if (label === "html" || label === "handlebars" || label === "razor") return "html";
  if (label === "typescript" || label === "javascript") return "typescript";
  return "editor";
}

export function createMonacoWorker(_workerId: string, label: string): Worker {
  const kind = getWorkerTypeForLabel(label);
  switch (kind) {
    case "json":
      return new jsonWorker();
    case "css":
      return new cssWorker();
    case "html":
      return new htmlWorker();
    case "typescript":
      return new tsWorker();
    case "editor":
    default:
      return new editorWorker();
  }
}

/**
 * Configure Monaco Editor to use the bundled local `monaco-editor` package
 * and same-origin language workers compatible with COOP/COEP headers.
 */
export function initMonacoEnvironment(): void {
  if (initialized || typeof window === "undefined") {
    return;
  }
  initialized = true;

  (self as any).MonacoEnvironment = {
    getWorker: createMonacoWorker
  };

  loader.config({ monaco });
}

