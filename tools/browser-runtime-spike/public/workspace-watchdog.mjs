export function canExtendWorkspaceBuild({ now, lastHeartbeatAt, lastCpuProgressAt }) {
    const recent = timestamp => Number.isFinite(timestamp) && timestamp <= now && now - timestamp <= 120000;
    return recent(lastHeartbeatAt) && recent(lastCpuProgressAt);
}
