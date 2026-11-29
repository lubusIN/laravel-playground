import { readFile, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { preparedDescriptor, RELEASE_PATH, releaseAssetPath } from "../../functions/_prebuilt_releases.mjs";
import { handleReleaseRequest } from "../../functions/_prebuilt_release_delivery.mjs";

// Test-only bridge. The real Function handles versioned requests with a local, reviewed ZIP
// replacing GitHub upstream. Everything else comes from an existing loopback Playground server.
const [preview, rawPort, bundleDirectory] = process.argv.slice(2);
const vite = new URL(preview);
const port = Number(rawPort);
if (!["localhost", "127.0.0.1"].includes(vite.hostname) || vite.protocol !== "http:" ||
    vite.origin !== preview || !Number.isInteger(port) || port < 1024 || port > 65535 || !bundleDirectory) {
  throw new Error("Usage: local-release-preview.mjs LOOPBACK_VITE_ORIGIN PORT BUNDLE_DIRECTORY");
}
const bundle = join(bundleDirectory, "workspace.zip");
const source = preparedDescriptor(JSON.parse(await readFile(join(bundleDirectory, "workspace.json"), "utf8")));
if ((await stat(bundle)).size !== source.archive.bytes) throw new Error("The fixture size differs from its descriptor.");
const key = `playground-${source.commit}-1`;
const release = { ...source, key, tag: key, releaseRepository: "fixture/playground", releaseId: 1, assetId: 1, filename: "workspace.zip" };
const env = { PLAYGROUND_PREBUILT_RELEASES: JSON.stringify({ version: 1, active: key, previous: null, releases: [release] }) };
const origin = `http://127.0.0.1:${port}`;
const serveFixture = (url, options) => {
  if (url.origin !== "https://api.github.com" || url.pathname !== releaseAssetPath(release)) throw new Error("Unexpected fixture target.");
  const body = Readable.toWeb(createReadStream(bundle, { signal: options.signal }));
  return new Response(body, { headers: { "Content-Length": String(source.archive.bytes), "Content-Type": "application/zip" } });
};
createServer(async (req, res) => {
  const abort = new AbortController();
  res.once("close", () => { if (!res.writableFinished) abort.abort(); });
  try {
    const url = new URL(req.url, origin);
    if (url.origin !== origin) throw new Error("Invalid loopback request.");
    const headers = new Headers(req.headers);
    const dispatch = { method: req.method, signal: abort.signal, headers };
    if (!["GET", "HEAD"].includes(req.method)) {
      dispatch.body = Readable.toWeb(req);
      dispatch.duplex = "half";
    }
    const releases = url.pathname === RELEASE_PATH || url.pathname.startsWith(RELEASE_PATH + "/");
    let response;
    if (releases) {
      response = await handleReleaseRequest({ request: new Request(url, dispatch), env }, serveFixture);
    } else {
      headers.delete("host");
      headers.set("Accept-Encoding", "identity");
      response = await fetch(new URL(url.pathname + url.search, vite), { ...dispatch, redirect: "manual" });
    }
    const outgoing = new Headers(response.headers);
    outgoing.delete("transfer-encoding");
    res.writeHead(response.status, Object.fromEntries(outgoing));
    if (response.body) await pipeline(Readable.fromWeb(response.body), res, { signal: abort.signal });
    else res.end();
  } catch {
    if (!res.headersSent) res.writeHead(502).end();
    else res.destroy();
  }
}).listen(port, "127.0.0.1", () => console.log(JSON.stringify({ origin, key, upstream: "local bundle fixture" })));
