const fs = require('node:fs');
const Module = require('node:module');
const { performance } = require('node:perf_hooks');

if (process.env.LP_NPM_TRACE === '1') {
    const started = performance.now();
    const cpuStarted = process.cpuUsage();
    const counters = new Map();
    const stacks = new Map();
    const round = value => Math.round(value * 1000) / 1000;

    function begin(family, category) {
        const stack = stacks.get(family) ?? [];
        stacks.set(family, stack);
        const frame = { started: performance.now(), children: 0, category };
        stack.push(frame);
        return () => {
            const elapsed = performance.now() - frame.started;
            stack.pop();
            if (stack.length) stack[stack.length - 1].children += elapsed;
            const key = `${family}:${category}`;
            const counter = counters.get(key) ?? { calls: 0, milliseconds: 0, selfMilliseconds: 0 };
            counter.calls++;
            counter.milliseconds += elapsed;
            counter.selfMilliseconds += Math.max(0, elapsed - frame.children);
            counters.set(key, counter);
        };
    }

    function location(filename) {
        if (typeof filename !== 'string') return 'other';
        if (filename.startsWith('/incoming/')) return 'shared';
        if (filename.startsWith('/tmp/')) return 'temporary';
        if (filename.startsWith('/usr/local/') || filename.startsWith('/workspace/')) return 'image';
        return 'other';
    }

    const originalLoad = Module._load;
    Module._load = function (request, parent, ...rest) {
        const category = Module.isBuiltin(request) ? 'builtin' : parent?.filename?.startsWith('/usr/local/lib/node_modules/npm/') ? 'npm' : 'other';
        const end = begin('module-load', category);
        try { return originalLoad.call(this, request, parent, ...rest); }
        finally { end(); }
    };
    const originalCompile = Module.prototype._compile;
    Module.prototype._compile = function (contents, filename, ...rest) {
        const end = begin('module-compile-and-execute', location(filename));
        try { return originalCompile.call(this, contents, filename, ...rest); }
        finally { end(); }
    };

    for (const name of ['readFileSync', 'statSync', 'lstatSync', 'accessSync', 'realpathSync', 'readdirSync', 'openSync', 'writeFileSync', 'mkdirSync']) {
        const original = fs[name];
        const wrapped = function (...args) {
            const end = begin('filesystem-sync', `${name}:${location(args[0])}`);
            try { return original.apply(this, args); }
            finally { end(); }
        };
        Object.assign(wrapped, original);
        fs[name] = wrapped;
    }
    for (const name of ['readFile', 'stat', 'lstat', 'access', 'realpath', 'readdir', 'open', 'writeFile', 'mkdir', 'rename', 'unlink', 'rm']) {
        const original = fs.promises[name];
        fs.promises[name] = async function (...args) {
            const started = performance.now();
            try { return await original.apply(this, args); }
            finally {
                const key = `filesystem-promise:${name}:${location(args[0])}`;
                const counter = counters.get(key) ?? { calls: 0, milliseconds: 0 };
                counter.calls++;
                counter.milliseconds += performance.now() - started;
                counters.set(key, counter);
            }
        };
    }
    Module.syncBuiltinESMExports();
    process.once('exit', code => {
        const cpu = process.cpuUsage(cpuStarted);
        const report = {
            type: 'npm-diagnostics',
            version: 1,
            exitCode: code,
            wallMilliseconds: round(performance.now() - started),
            guestCpuMilliseconds: { user: round(cpu.user / 1000), system: round(cpu.system / 1000) },
            guestMaxRssKiB: process.resourceUsage().maxRSS,
            counters: Object.fromEntries(Array.from(counters, ([key, value]) => [key, Object.fromEntries(Object.entries(value).map(([name, number]) => [name, round(number)]))])),
        };
        process.stdout.write(`\nLP_SPIKE:${JSON.stringify(report)}\n`);
    });
}
