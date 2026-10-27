import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('patches GLib callbacks with typed adapters and refuses unexpected sources', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'runtime-link-'));
    const script = fileURLToPath(new URL('../patches/glib.py', import.meta.url));
    const fixture = name => `/**\n * g_${name}_free_full:\n */\ng_${name}_foreach (list, (GFunc) free_func, NULL);\ng_${name}_insert_sorted_real (list, data, (GFunc) func, NULL);\ng_${name}_sort_real (list, (GFunc) compare_func, NULL);\n`;
    try {
        for (const name of ['list', 'slist']) await writeFile(path.join(directory, `g${name}.c`), fixture(name));
        assert.equal(spawnSync('python3', [script, directory]).status, 0);
        const patched = await readFile(path.join(directory, 'gslist.c'), 'utf8');
        assert.match(patched, /return \(\*compare\) \(first, second\)/);
        assert.match(patched, /spike_slist_compare, &compare_func/);
        assert.match(patched, /spike_slist_destroy, &free_func/);
        assert.notEqual(spawnSync('python3', [script, directory]).status, 0);
        await writeFile(path.join(directory, 'glist.c'), 'unexpected source');
        assert.notEqual(spawnSync('python3', [script, directory]).status, 0);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('uses the three-argument GLib API for the pinned ARM comparator', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'runtime-arm-'));
    const filename = path.join(directory, 'target/arm/helper.c');
    const script = fileURLToPath(new URL('../patches/qemu.py', import.meta.url));
    try {
        await mkdir(path.dirname(filename), { recursive: true });
        await writeFile(filename, 'keys = g_list_sort(keys, (GCompareFunc)cpreg_key_compare);');
        assert.equal(spawnSync('python3', [script, directory]).status, 0);
        assert.equal(await readFile(filename, 'utf8'), 'keys = g_list_sort_with_data(keys, cpreg_key_compare, NULL);');
        assert.notEqual(spawnSync('python3', [script, directory]).status, 0);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
