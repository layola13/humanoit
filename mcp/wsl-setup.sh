#!/usr/bin/env bash
# Humanoit MCP pairing from inside WSL2 while the browser runs on Windows.
# Prints the exact server command and the networking options. Read-only.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$here")"
origin="${1:-http://localhost:5848}"

if grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; then
  echo "WSL detected: $(uname -r)"
else
  echo "Not running under WSL (kernel: $(uname -r)). Continuing anyway."
fi

if command -v node >/dev/null; then
  echo "node: $(command -v node) $(node --version)"
  node -e 'var v=process.versions.node.split(".");process.exit(+v[0]>22||+v[0]===22&&+v[1]>=12?0:1)' \
    || echo "WARNING: Humanoit needs Node.js 22.12 or newer inside WSL."
else
  echo "WARNING: node not found in WSL. Install Node.js 22.12+ (e.g. via nvm) inside the distro."
fi

# Mirrored networking shares loopback with Windows: no bind override needed.
# Detect it from the Windows-side .wslconfig when reachable.
mirrored=""
for cfg in /mnt/c/Users/*/.wslconfig; do
  [ -f "$cfg" ] && grep -qi 'networkingMode[[:space:]]*=[[:space:]]*mirrored' "$cfg" && mirrored=1
done

echo
if [ -n "$mirrored" ]; then
  echo "Mirrored networking detected in .wslconfig: loopback is shared with Windows."
  echo "Start the MCP server in WSL with:"
  echo "  node \"$here/server.mjs\" $origin"
else
  echo "NAT networking (default): Windows localhost forwarding reaches WSL only"
  echo "when the bridge binds beyond WSL loopback. Start the MCP server with:"
  echo "  HUMANOIT_MCP_BIND=0.0.0.0 node \"$here/server.mjs\" $origin"
  echo
  echo "Recommended instead: mirrored networking. Put this in %UserProfile%\\.wslconfig"
  echo "on Windows, then run 'wsl --shutdown' in PowerShell and reopen the distro:"
  echo "  [wsl2]"
  echo "  networkingMode=mirrored"
  echo "  localhostForwarding=true"
  echo "With mirrored mode the plain command works and nothing is exposed to the LAN:"
  echo "  node \"$here/server.mjs\" $origin"
  echo
  echo "NAT fallback diagnostics:"
  echo "  WSL IP (changes each boot): $(hostname -I 2>/dev/null | awk '{print $1}')"
  echo "  If Windows still cannot reach port 5867, allow node through Windows"
  echo "  Defender Firewall for the WSL virtual interface only, not public networks."
fi

echo
echo "Checkout (WSL path): $root"
if command -v wslpath >/dev/null; then
  echo "Checkout (Windows path): $(wslpath -w "$root" 2>/dev/null || echo 'n/a')"
fi
echo "Pairing: enable MCP in the editor (Settings > Integrations > AI assistant),"
echo "copy instructions, and call humanoit_pair within 5 minutes. The editor"
echo "connects to ws://127.0.0.1:5867; keep the tab open while paired."
