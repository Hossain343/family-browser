// Keep the latest request made while the router is starting, without ever
// navigating through a system/VPN fallback. The caller starts navigation only
// after the router proxy has been configured successfully.
class NavigationGate {
  constructor() { this.pending = null; }
  defer(input) { this.pending = input; }
  take() { const input = this.pending; this.pending = null; return input; }
  clear() { this.pending = null; }
}
module.exports = { NavigationGate };
