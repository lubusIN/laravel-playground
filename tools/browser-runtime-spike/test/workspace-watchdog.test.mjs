import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canExtendWorkspaceBuild } from '../public/workspace-watchdog.mjs';

test('extends only a recently active workspace build', () => {
    assert.equal(canExtendWorkspaceBuild({ now: 900000, lastHeartbeatAt: 840000, lastCpuProgressAt: 840000 }), true);
    assert.equal(canExtendWorkspaceBuild({ now: 900000, lastHeartbeatAt: 780000, lastCpuProgressAt: 840000 }), true);
    assert.equal(canExtendWorkspaceBuild({ now: 900000, lastHeartbeatAt: 779999, lastCpuProgressAt: 840000 }), false);
    assert.equal(canExtendWorkspaceBuild({ now: 900000, lastHeartbeatAt: 840000, lastCpuProgressAt: 779999 }), false);
    assert.equal(canExtendWorkspaceBuild({ now: 900000, lastHeartbeatAt: 840000, lastCpuProgressAt: undefined }), false);
    assert.equal(canExtendWorkspaceBuild({ now: 900000, lastHeartbeatAt: 900001, lastCpuProgressAt: 840000 }), false);
});
