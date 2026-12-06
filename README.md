# Family Browser (work in progress)

Electron desktop browser prototype with a Persian home page, visual pins and recent pages. Enter a URL or search with Google. A screenshot of the page is saved locally after 30 seconds and can be disabled in settings. Screenshots may contain private information. Removing history does not remove pinned previews; remove pins separately.

## Network status — important

This prototype uses the operating system's ordinary network configuration. It does **not** implement or guarantee the router-bound connection from vpnshare-rs. Do not rely on it to bypass a VPN or proxy. The referenced vpnshare-rs selects a physical adapter and gateway, resolves names through the router, binds sockets with Windows IP_UNICAST_IF, and can add per-destination host routes as an administrator. It also warns that a VPN kill switch may block such traffic. A fail-closed, browser-wide integration and real Windows network tests are still needed.

## Development

Install Node.js 22, then `npm ci`, `npm test`, and `npm start`. `npm run dist` builds the Windows installer on Windows. The Windows workflow uploads the installer as a GitHub Actions artifact. This prototype is not yet a complete production browser.
