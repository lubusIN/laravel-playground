import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStageProfiler, getProfilingOptions } from '../public/profiling.mjs';

test('allows only fixed profiling options for install probes', () => {
    assert.deepEqual(getProfilingOptions(new URLSearchParams()), { engine: 'baseline', profile: false, trace: false, compileCache: 'disabled', nodeOptions: '' });
    assert.deepEqual(getProfilingOptions(new URLSearchParams('task=install&engine=jitless&profile=1')), { engine: 'jitless', profile: true, trace: false, compileCache: 'disabled', nodeOptions: '--jitless' });
    assert.deepEqual(getProfilingOptions(new URLSearchParams('task=install&trace=1&cache=disabled')), { engine: 'baseline', profile: false, trace: true, compileCache: 'disabled', nodeOptions: '' });
    for (const parameters of ['task=install&engine=--eval', 'task=install&profile=yes', 'engine=jitless', 'profile=1', 'trace=1', 'task=install&trace=yes', 'task=install&cache=other', 'cache=disabled']) assert.throws(() => getProfilingOptions(new URLSearchParams(parameters)));
});

test('measures host durations separately from guest clocks without exposing mutable results', () => {
    let clock = 100;
    const profiler = createStageProfiler(() => clock);
    profiler.begin('npm-install');
    clock = 225;
    const result = profiler.end('npm-install', 87);
    assert.deepEqual(result, { name: 'npm-install', hostMilliseconds: 125, guestMilliseconds: 87 });
    result.name = 'modified';
    assert.equal(profiler.snapshot()[0].name, 'npm-install');
    const snapshot = profiler.snapshot();
    snapshot[0].name = 'modified';
    assert.equal(profiler.snapshot()[0].name, 'npm-install');
});

test('rejects unknown, incomplete, duplicate and out-of-order stages and invalid durations', () => {
    const profiler = createStageProfiler(() => 10);
    assert.throws(() => profiler.begin('arbitrary'), /Invalid profiling stage/);
    assert.throws(() => profiler.end('vm-boot'), /did not start/);
    profiler.begin('vm-boot');
    assert.throws(() => profiler.snapshot(), /incomplete/);
    assert.throws(() => profiler.begin('vm-boot'), /Invalid profiling stage/);
    assert.throws(() => profiler.end('vm-boot', NaN), /duration/);
    profiler.end('vm-boot');
    assert.throws(() => profiler.begin('vm-boot'), /Invalid profiling stage/);
    const invalid = createStageProfiler(() => NaN);
    invalid.begin('npm-install');
    assert.throws(() => invalid.end('npm-install'), /clock/);
});
