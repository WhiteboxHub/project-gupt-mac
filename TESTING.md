# Testing GUPT macOS

Run from the repository root with the sibling Common checkout available.

- cargo test --locked
- npm ci --prefix ../project-gupt-common/services/signaling
- npm --prefix test test
- npm ci --prefix apps/gupt-desktop
- npm --prefix apps/gupt-desktop run build

The Node suite validates Common codec parity, server-version compatibility,
host approval, relay lifecycle, WebRTC signaling/control and a Mac-to-Mac relay
session against the local Common signaling server.

On macOS, also run npm --prefix apps/gupt-desktop run tauri:build.

Real-device validation remains necessary for Screen Recording and Accessibility
permissions, native capture, input injection, multi-monitor behavior, clipboard,
reconnects, WebRTC direct/TURN-relayed paths and DMG packaging/signing.
