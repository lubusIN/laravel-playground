import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('prepares a persistent Node compile cache in the browser fixture image', async () => {
    const dockerfile = await readFile(new URL('../Dockerfile', import.meta.url), 'utf8');
    assert.match(dockerfile, /^ENV NODE_COMPILE_CACHE=\/opt\/node-compile-cache$/m);
    assert.match(dockerfile, /find \/opt\/node-compile-cache -type f/);
    assert.doesNotMatch(dockerfile, /NODE_DISABLE_COMPILE_CACHE/);
});
