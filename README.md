# GUPT macOS Desktop Application

This repository contains the macOS Tauri desktop client synced from the
WhiteboxHub/project-gupt-windows-app repository, branch mac-to-mac_dev,
source commit 64766c3728c48cb2473c695d6de5942c7b2a2de3 (18 December 2026).

## Components

- apps/gupt-desktop/src/main.js: host/client UI, session lifecycle, relay,
  WebRTC, frame streaming, remote input, clipboard and reconnect logic.
- apps/gupt-desktop/src/protocol.js: adapter over the shared binary protocol
  codec in the sibling project-gupt-common repository.
- apps/gupt-desktop/src-tauri: Tauri command bridge, native macOS capture,
  permissions, input injection, clipboard and diagnostics.
- crates/gupt-core: platform-neutral session engine and platform contracts.
- test: protocol, relay, WebRTC, lifecycle and Mac-to-Mac integration tests.

## Repository layout

The GUPT repositories should be checked out as siblings under the same folder:
project-gupt-common, project-gupt-windows-app, project-gupt-mac and
project-gupt-ai. The frontend imports the Common codec through this sibling
layout; keep the Common checkout available for tests and builds.

## Signaling configuration

Set VITE_GUPT_SIGNALING_URL to the base URL of the intended signaling service.
When unset, the client falls back to the existing GUPT Cloud Run URL. The UI
also supports a signalHost query parameter/local-storage override and an
explicit insecure local-development mode.

The client supports authenticated relay-v2 and legacy relay mode when the
server version requires it. The deployed server must implement the matching
relay contract.

## Development commands

- cargo test --locked
- npm ci --prefix apps/gupt-desktop
- npm --prefix apps/gupt-desktop run build
- npm ci --prefix ../project-gupt-common/services/signaling
- npm --prefix test test

Build the native application and DMG on macOS with:
npm --prefix apps/gupt-desktop run tauri:build

The imported code contains a Mac host path, native capture/permission commands,
host approval and Mac-to-Mac relay tests. Real-device verification is still
required for macOS permissions, native capture/input, WebRTC/TURN and packaging.
