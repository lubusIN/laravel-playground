const stageNames = new Set(['package-download', 'runtime-load', 'vm-boot', 'node-entry', 'node-startup', 'npm-cli-startup', 'filesystem-shared-read', 'filesystem-local-read', 'npm-install', 'installed-verification']);

export function getProfilingOptions(parameters) {
    const engine = parameters.get('engine') ?? 'baseline';
    const profile = parameters.get('profile');
    const trace = parameters.get('trace');
    const compileCache = parameters.get('cache') ?? 'disabled';
    if (!['baseline', 'jitless'].includes(engine)) throw new Error('Unknown Node engine; choose baseline or jitless');
    if (profile !== null && profile !== '1') throw new Error('Profiling must use profile=1');
    if (trace !== null && trace !== '1') throw new Error('Tracing must use trace=1');
    if (!['prepared', 'disabled'].includes(compileCache)) throw new Error('Compile cache must be prepared or disabled');
    if ((engine !== 'baseline' || profile !== null || trace !== null || parameters.has('cache')) && parameters.get('task') !== 'install') throw new Error('Node profiling is supported only for the package-install probe');
    return { engine, profile: profile === '1', trace: trace === '1', compileCache, nodeOptions: engine === 'jitless' ? '--jitless' : '' };
}

export function createStageProfiler(now = () => performance.now()) {
    const pending = new Map();
    const results = [];
    return {
        begin(name) {
            if (!stageNames.has(name) || pending.has(name) || results.some(result => result.name === name)) throw new Error(`Invalid profiling stage: ${name}`);
            pending.set(name, now());
        },
        end(name, guestMilliseconds) {
            if (!pending.has(name)) throw new Error(`Profiling stage did not start: ${name}`);
            if (guestMilliseconds !== undefined && (!Number.isFinite(guestMilliseconds) || guestMilliseconds < 0)) throw new Error('Invalid guest profiling duration');
            const elapsed = now() - pending.get(name);
            if (!Number.isFinite(elapsed) || elapsed < 0) throw new Error('Invalid profiling clock');
            const result = { name, hostMilliseconds: Math.round(elapsed), ...(guestMilliseconds === undefined ? {} : { guestMilliseconds }) };
            pending.delete(name);
            results.push(result);
            return { ...result };
        },
        snapshot() {
            if (pending.size) throw new Error('Profiling finished with incomplete stages');
            return results.map(result => ({ ...result }));
        },
    };
}
