printf '\nLP_SPIKE:{"type":"guest-boot"}\n'
exec node "${LP_PROBE_PATH:-/incoming/install-probe.mjs}"
