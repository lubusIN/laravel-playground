import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.css': 'text/css' };

function acceptsGzip(header = '') {
    return header.split(',').some(entry => {
        const [coding, ...parameters] = entry.trim().split(';').map(part => part.trim());
        if (coding.toLowerCase() !== 'gzip') return false;
        const quality = parameters.find(parameter => /^q\s*=/i.test(parameter));
        const value = quality ? Number(quality.slice(quality.indexOf('=') + 1)) : 1;
        return Number.isFinite(value) && value > 0 && value <= 1;
    });
}

export function createSpikeServer({ runtimeDirectory = path.join(directory, '.cache/runtime') } = {}) {
    return createServer(async (request, response) => {
        response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
        response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        response.setHeader('Cache-Control', 'no-store');
        if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return; }
        try {
            const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
            let root = path.join(directory, 'public');
            let relativePath = pathname === '/' ? 'index.html' : pathname.slice(1);
            if (pathname.startsWith('/runtime/')) {
                root = runtimeDirectory;
                relativePath = pathname.slice('/runtime/'.length);
            } else if (pathname === '/vendor/pty.mjs') {
                root = path.dirname(require.resolve('xterm-pty'));
                relativePath = 'index.mjs';
            } else if (!['/main.mjs', '/protocol.mjs', '/profiling.mjs', '/package-plan.mjs', '/transitive-fixture.mjs', '/runtime-state.mjs', '/workspace-archive.mjs', '/workspace-watchdog.mjs', '/boot-probe.sh', '/package-download.mjs', '/install-probe.mjs', '/workspace-probe.mjs', '/npm-trace.cjs', '/styles.css'].includes(pathname) && pathname !== '/') {
                response.writeHead(404).end(); return;
            }
            if (!relativePath || relativePath.includes('\\') || relativePath.includes('\0') || relativePath.split('/').some(part => part === '..' || part === '.')) {
                response.writeHead(400).end(); return;
            }
            const resolvedRoot = await realpath(root);
            let filename = await realpath(path.join(root, relativePath));
            if (!filename.startsWith(resolvedRoot + path.sep)) { response.writeHead(403).end(); return; }
            const extension = path.extname(filename);
            if (pathname.startsWith('/runtime/') && ['.wasm', '.data'].includes(extension)) {
                response.setHeader('Vary', 'Accept-Encoding');
                if (acceptsGzip(request.headers['accept-encoding'])) {
                    try {
                        const compressed = await realpath(filename + '.gz');
                        if (!compressed.startsWith(resolvedRoot + path.sep)) { response.writeHead(403).end(); return; }
                        if ((await stat(compressed)).isFile()) {
                            filename = compressed;
                            response.setHeader('Content-Encoding', 'gzip');
                        }
                    } catch (error) {
                        if (error.code !== 'ENOENT') throw error;
                    }
                }
            }
            const info = await stat(filename);
            if (!info.isFile()) { response.writeHead(404).end(); return; }
            response.setHeader('Content-Type', mimeTypes[extension] ?? 'application/octet-stream');
            response.setHeader('Content-Length', info.size);
            if (request.method === 'HEAD') { response.end(); return; }
            createReadStream(filename).on('error', () => response.destroy()).pipe(response);
        } catch (error) {
            response.writeHead(error instanceof URIError ? 400 : error.code === 'ENOENT' ? 404 : 500).end();
        }
    });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const port = Number(process.env.PORT ?? 5499);
    const server = createSpikeServer();
    server.on('error', error => { console.error(error.message); process.exitCode = 1; });
    server.listen(port, '127.0.0.1', () => console.log(`Experimental browser runtime: http://127.0.0.1:${port}`));
}
