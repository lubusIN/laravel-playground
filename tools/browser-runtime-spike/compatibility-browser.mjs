import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpikeServer } from './server.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(new URL('../../apps/playground/package.json', import.meta.url));
const playwright = require('@playwright/test');
const server = createSpikeServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const results = [];

for (const name of ['chromium', 'firefox', 'webkit']) {
    let browser;
    try {
        const options = name === 'chromium' && process.env.CHROMIUM_EXECUTABLE
            ? { executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true }
            : { headless: true };
        browser = await playwright[name].launch(options);
        const page = await browser.newPage();
        await page.goto(origin);
        const capability = await page.evaluate(() => ({
            crossOriginIsolated,
            sharedArrayBuffer: typeof SharedArrayBuffer === 'function',
            userAgent: navigator.userAgent,
        }));
        assert.equal(capability.crossOriginIsolated, true);
        assert.equal(capability.sharedArrayBuffer, true);
        results.push({ name, status: 'passed', version: browser.version(), ...capability });
    } catch (error) {
        const missing = /Executable doesn't exist|browserType\.launch/.test(error.message);
        results.push({ name, status: missing ? 'not-installed' : 'failed', error: error.message.split('\n')[0] });
    } finally {
        await browser?.close();
    }
}

server.closeAllConnections();
await new Promise(resolve => server.close(resolve));
const report = {
    generatedAt: new Date().toISOString(),
    host: { platform: os.platform(), architecture: os.arch() },
    scope: 'Startup prerequisites only; this does not run the Linux VM or represent Safari.',
    browsers: results,
};
await mkdir(path.join(directory, '.cache'), { recursive: true });
await writeFile(path.join(directory, '.cache/compatibility.json'), JSON.stringify(report, null, 2));
console.table(results.map(({ name, status, version = '' }) => ({ browser: name, status, version })));
if (results.some(result => result.status === 'failed') || (process.env.REQUIRE_ALL_BROWSERS === '1' && results.some(result => result.status !== 'passed'))) process.exitCode = 1;
