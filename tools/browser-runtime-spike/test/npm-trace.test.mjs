import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const preload = fileURLToPath(new URL('../public/npm-trace.cjs', import.meta.url));

test('npm preload is inert unless explicitly enabled', () => {
    const result = spawnSync(process.execPath, ['--require', preload, '-e', 'process.stdout.write("unchanged")'], { encoding: 'utf8', env: { ...process.env, LP_NPM_TRACE: '0' } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'unchanged');
});

test('npm preload aggregates module and sync/promise IO without exposing paths or contents', () => {
    const code = `
        const fs = require('node:fs');
        const filename = ${JSON.stringify(preload)};
        fs.readFileSync(filename);
        try { fs.statSync('/private-missing-probe-file'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        require(filename);
        import('node:fs/promises').then(async promises => {
            const contents = await promises.readFile(filename, 'utf8');
            if (!contents.includes('LP_NPM_TRACE')) throw new Error('Read behavior changed');
        });
    `;
    const result = spawnSync(process.execPath, ['--require', preload, '-e', code], { encoding: 'utf8', env: { ...process.env, LP_NPM_TRACE: '1' } });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout.trim().replace(/^LP_SPIKE:/, ''));
    assert.equal(report.type, 'npm-diagnostics');
    assert.equal(report.exitCode, 0);
    assert.ok(report.counters['module-load:builtin'].calls >= 1);
    assert.equal(report.counters['filesystem-sync:readFileSync:other'].calls, 1);
    assert.equal(report.counters['filesystem-sync:statSync:other'].calls, 1);
    assert.equal(report.counters['filesystem-promise:readFile:other'].calls, 1);
    for (const counter of Object.values(report.counters)) {
        assert.ok(counter.calls >= 1);
        assert.ok(counter.milliseconds >= 0);
        if (counter.selfMilliseconds !== undefined) assert.ok(counter.selfMilliseconds <= counter.milliseconds);
    }
    assert.ok(report.wallMilliseconds >= 0);
    assert.ok(report.guestCpuMilliseconds.user >= 0);
    assert.ok(report.guestMaxRssKiB > 0);
    assert.ok(result.stdout.length < 16384);
    assert.equal(result.stdout.includes(preload), false);
    assert.equal(result.stdout.includes('private-missing'), false);
});
