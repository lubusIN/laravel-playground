import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SiteSettingsModal } from "./SiteSettingsModal";
import type { EffectiveNetworkPolicy, NetworkLogEntry } from "../../networking/networkPolicy";

const samplePolicy: EffectiveNetworkPolicy = {
  mode: "restricted",
  approved: true,
  effectiveMode: "restricted",
  allowedOrigins: ["https://api.example.com"],
  writeApproved: false,
  needsPermissionPrompt: false,
  requestedMode: "restricted",
  requestedOrigins: ["https://api.example.com"],
  source: "project-remembered",
};

const sampleLogs: NetworkLogEntry[] = [
  {
    id: "1",
    ts: new Date().toISOString(),
    source: "php",
    method: "GET",
    url: "https://api.example.com/v1/health",
    status: 200,
    blocked: false,
    message: "200 OK",
  },
  {
    id: "2",
    ts: new Date().toISOString(),
    source: "php",
    method: "POST",
    url: "https://blocked.example.net/hook",
    blocked: true,
    reason: "origin-not-allowed",
    message: "Blocked by policy",
  },
];

describe("SiteSettingsModal", () => {
  it("renders a focused Network Access modal in network mode with only permissions, rules, and request logs", () => {
    const html = renderToStaticMarkup(
      React.createElement(SiteSettingsModal, {
        open: true,
        mode: "network",
        status: null,
        phpPlatform: null,
        swControlled: true,
        swStale: false,
        swActiveByPing: true,
        networkPolicy: samplePolicy,
        networkLogs: sampleLogs,
        isDedicatedMode: false,
        onUpdateNetworkPolicy: vi.fn(),
        onRevokeNetworkPermission: vi.fn(),
        onClose: vi.fn(),
        onOpenCompanion: vi.fn(),
        onClearData: vi.fn(),
      })
    );

    expect(html).toContain(">Network Access<");
    expect(html).toContain("Permissions &amp; Rules");
    expect(html).toContain("https://api.example.com");
    expect(html).toContain("Recent Outbound Requests");
    expect(html).toContain("GET https://api.example.com/v1/health");
    expect(html).toContain("origin-not-allowed");
    expect(html).toContain("bg-[var(--brand-primary)]");
    expect(html).not.toContain("bg-blue-600");

    // Must not render runtime, composer, branding, or storage sections in network mode
    expect(html).not.toContain("Environment Details");
    expect(html).not.toContain("Service Worker Diagnostics");
    expect(html).not.toContain("Loaded PHP Extensions");
    expect(html).not.toContain("Local Companion");
    expect(html).not.toContain("Composer Packages");
    expect(html).not.toContain("Powered by Playground for Laravel");
  });

  it("renders dedicated network controls in network mode without exposing standard mode selectors", () => {
    const html = renderToStaticMarkup(
      React.createElement(SiteSettingsModal, {
        open: true,
        mode: "network",
        status: null,
        phpPlatform: null,
        swControlled: true,
        swStale: false,
        swActiveByPing: true,
        networkPolicy: { ...samplePolicy, source: "dedicated-deployment" },
        networkLogs: [],
        isDedicatedMode: true,
        onRevokeNetworkPermission: vi.fn(),
        onClose: vi.fn(),
        onOpenCompanion: vi.fn(),
        onClearData: vi.fn(),
      })
    );

    expect(html).toContain("Outbound networking is approved by this dedicated deployment.");
    expect(html).toContain("Revoke Permission");
    expect(html).toContain("No outbound requests recorded in this session.");
    expect(html).not.toContain("Outbound Network Mode");
  });

  it("consolidates environment details, Service Worker diagnostics, PHP extensions, and Local Companion in runtime mode", () => {
    const html = renderToStaticMarkup(
      React.createElement(SiteSettingsModal, {
        open: true,
        mode: "runtime",
        status: null,
        phpPlatform: { version: "8.4.17", extensions: ["pdo_sqlite", "intl"] },
        swControlled: true,
        swStale: false,
        swActiveByPing: true,
        networkPolicy: samplePolicy,
        networkLogs: sampleLogs,
        onClose: vi.fn(),
        onOpenCompanion: vi.fn(),
        onReset: vi.fn(),
        onClearData: vi.fn(),
      })
    );

    expect(html).toContain(">Runtime Info<");
    expect(html).toContain("Environment Details");
    expect(html).toContain("Service Worker Diagnostics");
    expect(html).toContain("Loaded PHP Extensions");
    expect(html).toContain("PHP 8.4.17 (Wasm)");
    expect(html).toContain("intl");
    expect(html).toContain("Local Companion");
    expect(html).toContain("Clear All Stored Data");

    // Must not duplicate Composer Packages or branding/attribution
    expect(html).not.toContain("Composer Packages");
    expect(html).not.toContain("Powered by Playground for Laravel");
    expect(html).not.toContain("Permissions &amp; Rules");
  });
});
