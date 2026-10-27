import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));

async function run(engine) {
    await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['test-browser.mjs', '--install-only', '--profile'], { cwd: directory, stdio: 'inherit', env: { ...process.env, LP_NODE_ENGINE: engine } });
        child.once('error', reject);
        child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${engine} profile failed (${signal || code})`)));
    });
    return JSON.parse(await readFile(path.join(directory, `.cache/profile-${engine}.json`), 'utf8'));
}

try {
    const baseline = await run('baseline');
    const jitless = await run('jitless');
    assert.equal(baseline.browserVersion, jitless.browserVersion);
    assert.equal(baseline.runtimeAssetBytes, jitless.runtimeAssetBytes);
    assert.equal(baseline.timingBoundary, jitless.timingBoundary);
    const stages = baseline.stages.map(stage => {
        const alternate = jitless.stages.find(candidate => candidate.name === stage.name);
        assert.ok(alternate, `Missing alternate stage: ${stage.name}`);
        return { name: stage.name, baselineMilliseconds: stage.hostMilliseconds, jitlessMilliseconds: alternate.hostMilliseconds };
    });
    const comparison = { experimental: true, repeatsPerEngine: 1, timingBoundary: baseline.timingBoundary || 'preRun-v1', baselineTotalMilliseconds: baseline.totalMilliseconds, jitlessTotalMilliseconds: jitless.totalMilliseconds, stages };
    await writeFile(path.join(directory, '.cache/profile-comparison.json'), JSON.stringify(comparison, null, 2));
    console.table(stages);
    console.log('Paired profiling complete. These are single-run measurements, not a production performance guarantee.');
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
