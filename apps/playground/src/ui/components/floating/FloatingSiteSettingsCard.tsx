import React, { useState } from "react";
import type { PhpPlatform, PlaygroundStatus } from "../../../php/client";

export function FloatingSiteSettingsCard({
  status,
  phpPlatform,
  onClose,
  onApply,
  onReset,
  onClearData,
  onOpenComposer,
  onOpenCompanion
}: {
  status: PlaygroundStatus | null;
  phpPlatform: PhpPlatform | null;
  onClose: () => void;
  onApply: () => void;
  onReset: () => void;
  onClearData: () => void;
  onOpenComposer: () => void;
  onOpenCompanion: () => void;
}) {
  const [laravelVersion, setLaravelVersion] = useState("12.x");
  const [includeOlder, setIncludeOlder] = useState(false);
  const [phpVersion, setPhpVersion] = useState("8.3");
  const [language, setLanguage] = useState("en_US");
  const [allowNetwork, setAllowNetwork] = useState(true);
  const [debugMode, setDebugMode] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [appliedNotice, setAppliedNotice] = useState(false);

  function handleApply() {
    setAppliedNotice(true);
    setTimeout(() => {
      setAppliedNotice(false);
      onApply();
    }, 400);
  }

  return (
    <div
      className="fixed bottom-[156px] left-1/2 -translate-x-1/2 z-40 w-[420px] max-w-[94vw] max-h-[calc(100vh-190px)] bg-white text-slate-900 rounded-2xl shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 overflow-visible flex flex-col animate-in fade-in zoom-in-95 duration-150 p-6 select-auto"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Header matching Config title */}
      <div>
        <h2 className="text-base font-bold text-slate-900 tracking-tight">Config</h2>
        <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5">
          <span className="font-medium text-slate-700">Confident Old State</span>
          <button className="text-slate-400 hover:text-slate-700 transition" title="Edit environment name">
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
            </svg>
          </button>
        </div>
      </div>

      {/* 2-column Form Grid matching Image 1 */}
      <div className="mt-5 space-y-3.5 text-xs">
        {/* Laravel Version */}
        <div className="grid grid-cols-[135px_1fr] items-start gap-3">
          <label className="font-normal text-slate-700 pt-1.5">Laravel Version</label>
          <div>
            <select
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-2xs"
              value={laravelVersion}
              onChange={(e) => setLaravelVersion(e.target.value)}
            >
              <option value="12.x">12.x</option>
              <option value="11.x">11.x</option>
              {includeOlder ? (
                <>
                  <option value="10.x">10.x</option>
                  <option value="9.x">9.x</option>
                </>
              ) : null}
            </select>
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                className="rounded border-slate-300 text-red-600 accent-[#ff2d20]"
                checked={includeOlder}
                onChange={(e) => setIncludeOlder(e.target.checked)}
              />
              <span>Include older versions</span>
            </label>
          </div>
        </div>

        {/* PHP Version */}
        <div className="grid grid-cols-[135px_1fr] items-center gap-3">
          <label className="font-normal text-slate-700">PHP Version</label>
          <select
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-2xs"
            value={phpVersion}
            onChange={(e) => setPhpVersion(e.target.value)}
          >
            <option value="8.3">PHP {phpPlatform?.version ?? "8.3"}</option>
            <option value="8.4">PHP 8.4</option>
            <option value="8.2">PHP 8.2</option>
          </select>
        </div>

        {/* Language */}
        <div className="grid grid-cols-[135px_1fr] items-center gap-3">
          <label className="font-normal text-slate-700">Language</label>
          <select
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-2xs"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            <option value="en_US">English (United States)</option>
            <option value="en_GB">English (UK)</option>
            <option value="es_ES">Español</option>
            <option value="de_DE">Deutsch</option>
            <option value="fr_FR">Français</option>
            <option value="ja_JP">日本語</option>
          </select>
        </div>

        {/* Checkboxes: empty left column, right column checkboxes */}
        <div className="grid grid-cols-[135px_1fr] items-start gap-3 pt-1">
          <div />
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                className="rounded border-slate-300 text-red-600 accent-[#ff2d20]"
                checked={allowNetwork}
                onChange={(e) => setAllowNetwork(e.target.checked)}
              />
              <span>Allow network access</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                className="rounded border-slate-300 text-red-600 accent-[#ff2d20]"
                checked={debugMode}
                onChange={(e) => setDebugMode(e.target.checked)}
              />
              <span>Create a multisite network</span>
            </label>
          </div>
        </div>
      </div>

      {/* Split Action Button matching Image 1 */}
      <div className="mt-6 relative">
        <div className="flex">
          <button
            className="flex-1 rounded-l-md bg-[#ff2d20] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#e02619] active:bg-[#c71e14] transition flex items-center justify-center gap-2"
            onClick={handleApply}
          >
            {appliedNotice ? "Applied!" : "Apply to this Playground"}
          </button>
          <div className="relative">
            <button
              className="rounded-r-md border-l border-red-500/60 bg-[#ff2d20] px-2.5 py-2 text-white hover:bg-[#e02619] transition flex items-center justify-center h-full"
              onClick={() => setMenuOpen((v) => !v)}
              title="More actions"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
              </svg>
            </button>

            {menuOpen ? (
              <div
                className="absolute right-0 bottom-full mb-2 w-52 rounded-xl border border-slate-200 bg-white p-1 text-slate-700 shadow-xl z-50 text-xs animate-in zoom-in-95 duration-150"
                onMouseDown={(e) => e.stopPropagation()}
              >
                <button
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-slate-50 text-slate-700"
                  onClick={() => {
                    setMenuOpen(false);
                    onApply();
                  }}
                >
                  Apply & Reload
                </button>
                <button
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-slate-50 text-slate-700"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenComposer();
                  }}
                >
                  Composer Packages ↗
                </button>
                <button
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-slate-50 text-slate-700"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenCompanion();
                  }}
                >
                  Local Companion ↗
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-slate-50 text-red-600"
                  onClick={() => {
                    setMenuOpen(false);
                    onClose();
                    onReset();
                  }}
                >
                  Reset to Default State
                </button>
                <button
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-slate-50 text-red-600"
                  onClick={() => {
                    setMenuOpen(false);
                    onClose();
                    onClearData();
                  }}
                >
                  Clear All Stored Data
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
