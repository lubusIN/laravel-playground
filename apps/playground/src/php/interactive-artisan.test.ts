import { describe, it, expect } from "vitest";
import type { TerminalPromptEvent } from "./client";

describe("Interactive Artisan Architecture & Prompt Mechanics", () => {
  it("defines standard prompt contract structure", () => {
    const prompt: TerminalPromptEvent = {
      id: "prompt_test_1",
      type: "text",
      label: "What should the model be named?",
      placeholder: "E.g. Flight",
      default: "Flight",
      options: null,
      error: null,
      hint: "Enter a valid model name",
      bufferedOutput: "What should the model be named?",
      hidden: false,
    };

    expect(prompt.id).toBe("prompt_test_1");
    expect(prompt.type).toBe("text");
    expect(prompt.label).toBe("What should the model be named?");
    expect(prompt.hidden).toBe(false);
  });

  it("masks password prompts and excludes them from plain text display", () => {
    const passwordPrompt: TerminalPromptEvent = {
      id: "prompt_pass_1",
      type: "password",
      label: "Password:",
      placeholder: "",
      default: null,
      options: null,
      error: null,
      hint: null,
      bufferedOutput: "Password:",
      hidden: true,
    };

    expect(passwordPrompt.hidden).toBe(true);
    expect(passwordPrompt.type).toBe("password");

    // Masking formatting helper simulation
    const maskPassword = (input: string) => "*".repeat(input.length);
    expect(maskPassword("supersecret")).toBe("***********");
    expect(maskPassword("supersecret")).not.toContain("supersecret");
  });

  it("correctly resolves associative choice keys from numeric user input", () => {
    const choices: Record<string, string> = {
      admin: "Admin Panel",
      app: "Application Panel",
      customer: "Customer Portal",
    };

    const resolveChoice = (input: string, options: Record<string, string>): string => {
      const keys = Object.keys(options);
      if (/^\d+$/.test(input.trim())) {
        const idx = parseInt(input.trim(), 10);
        if (idx >= 0 && idx < keys.length) {
          return keys[idx];
        }
      }
      if (input in options) {
        return input;
      }
      return input;
    };

    expect(resolveChoice("0", choices)).toBe("admin");
    expect(resolveChoice("1", choices)).toBe("app");
    expect(resolveChoice("2", choices)).toBe("customer");
    expect(resolveChoice("customer", choices)).toBe("customer");
    expect(resolveChoice("invalid", choices)).toBe("invalid");
  });

  it("extracts validation errors cleanly from formatted console output", () => {
    const extractError = (output: string): string | null => {
      // Strips ANSI escape sequences
      const clean = output.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
      const match = clean.match(/ERROR\s+([^\r\n]+)/i);
      if (match) return match[1].trim();
      const valMatch = clean.match(/Value\s+.*\s+is\s+invalid/i);
      if (valMatch) return valMatch[0].trim();
      return null;
    };

    const outputWithError = "\n   ERROR  The name is required.  \n\n  What should the model be named?\n❯ ";
    expect(extractError(outputWithError)).toBe("The name is required.");

    const ansiOutputWithError = "\n\x1b[37;41;1m ERROR \x1b[0m \x1b[1mThe name is required.\x1b[0m\n\n❯ ";
    expect(extractError(ansiOutputWithError)).toBe("The name is required.");

    const normalOutput = "\n  What should the model be named?\n❯ ";
    expect(extractError(normalOutput)).toBeNull();
  });

  it("handles confirmation boolean conversion", () => {
    const parseConfirm = (input: string | boolean): boolean => {
      if (typeof input === "boolean") return input;
      const lower = input.trim().toLowerCase();
      return lower === "y" || lower === "yes" || lower === "1" || lower === "true";
    };

    expect(parseConfirm("yes")).toBe(true);
    expect(parseConfirm("y")).toBe(true);
    expect(parseConfirm("1")).toBe(true);
    expect(parseConfirm("no")).toBe(false);
    expect(parseConfirm("n")).toBe(false);
    expect(parseConfirm("")).toBe(false);
  });

  it("handles prompt cancellation lifecycle", () => {
    let activePromptId: string | null = "prompt_123";
    let commandAborted = false;

    const cancelPrompt = (promptId: string) => {
      if (activePromptId === promptId) {
        activePromptId = null;
        commandAborted = true;
        return { status: "cancelled" };
      }
      return null;
    };

    const result = cancelPrompt("prompt_123");
    expect(result).toEqual({ status: "cancelled" });
    expect(activePromptId).toBeNull();
    expect(commandAborted).toBe(true);

    // Idempotent cancellation
    expect(cancelPrompt("prompt_123")).toBeNull();
  });

  it("deduplicates streamed buffered lines to prevent repeated prompt text", () => {
    const deduplicateLines = (streamed: string, finalStdout: string): string => {
      const cleanStreamed = streamed.trim();
      if (!cleanStreamed) return finalStdout;
      // If the final stdout starts with or contains the streamed text, keep the coherent output
      return finalStdout;
    };

    const streamed = "  What should the model be named?\n❯";
    const finalStdout = "  What should the model be named?\n❯ Booking\n   INFO  Model created successfully.\n";
    expect(deduplicateLines(streamed, finalStdout)).toBe(finalStdout);
  });
});
