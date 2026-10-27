import { describe, expect, it } from "vitest";
import { unzipSync, zipSync } from "fflate";
import { createBrowserArtifactArchive, createBrowserBuildArchive } from "./browserBuild";

const encode = (value: string) => new TextEncoder().encode(value);

describe("browser build archive", () => {
  it("exports frontend sources without secrets, vendor, or old build output", () => {
    const workspace = zipSync({
      "package.json": encode('{"scripts":{"build":"vite build"}}'),
      "vite.config.js": encode("export default {}"),
      "resources/js/app.js": encode("console.log('hello')"),
      "public/logo.svg": encode("<svg/>"),
      "public/build/old.js": encode("old"),
      ".env": encode("APP_KEY=secret"),
      "resources/.env": encode("API_TOKEN=secret"),
      "database/database.sqlite": encode("private"),
      "vendor/autoload.php": encode("private")
    });
    const archive = createBrowserBuildArchive(workspace.buffer as ArrayBuffer);
    expect(Object.keys(unzipSync(archive)).sort()).toEqual(["package.json", "public/logo.svg", "resources/js/app.js", "vite.config.js"]);
  });

  it("rejects a workspace without package.json", () => {
    const workspace = zipSync({ "resources/js/app.js": encode("hello") });
    expect(() => createBrowserBuildArchive(workspace.buffer as ArrayBuffer)).toThrow("package.json");
  });

  it("imports only validated public/build artifacts", () => {
    const manifest = { "resources/css/app.css": { file: "assets/app.css" }, "resources/js/app.js": { file: "assets/app.js" } };
    const archive = createBrowserArtifactArchive({ files: [
      { path: "manifest.json", bytes: encode(JSON.stringify(manifest)) },
      { path: "assets/app.css", bytes: encode("body{}") },
      { path: "assets/app.js", bytes: encode("console.log('built')") }
    ] });
    expect(Object.keys(unzipSync(archive)).sort()).toEqual(["public/build/assets/app.css", "public/build/assets/app.js", "public/build/manifest.json"]);
  });

  it("rejects path traversal and missing outputs", () => {
    expect(() => createBrowserArtifactArchive({ files: [
      { path: "../.env", bytes: encode("secret") },
      { path: "manifest.json", bytes: encode("{}") }
    ] })).toThrow("Unsafe browser build path");
    expect(() => createBrowserArtifactArchive({ files: [
      { path: "manifest.json", bytes: encode("{}") },
      { path: "assets/app.js", bytes: encode("ok") }
    ] })).toThrow("missing resources/css/app.css");
  });
});
