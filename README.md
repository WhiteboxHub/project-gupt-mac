# Gupt macOS

Standalone macOS desktop application workspace, migrated from WhiteboxHub/project-gupt-windows-app branch `jatin_dev` at `04fae89be51c40baabd901562d0bf3c6a3433fba`.

- `apps/gupt-desktop/`: Tauri 2 desktop shell (JavaScript frontend, Rust backend, macOS bundle metadata and icons).
- `crates/gupt-core/`: Rust session, protocol and platform abstraction foundation.
- `test/`: migrated Node.js protocol and lifecycle harnesses.

## Build on macOS

Install Rust, Node.js and the Xcode command-line tools, then from the repository root:

```sh
cargo test --locked
npm ci --prefix apps/gupt-desktop
npm --prefix apps/gupt-desktop run tauri -- build
```

Expected native outputs are under `apps/gupt-desktop/src-tauri/target/release/bundle/`. Actual macOS capture, input, screen recording and Accessibility permissions must be verified on a Mac.

## Architecture and compatibility

This is a faithful import of the existing Tauri workspace, not a rewrite in Swift. The original platform adapters remain intact; the Rust macOS capture backend is a scaffold, while the Tauri shell includes browser screen sharing, Quartz input and clipboard integrations. The legacy Windows code and signaling service remain outside this repository.

The imported JavaScript protocol contains message types 1–21, host relay-auth events, and WebRTC signaling. The current Common migration from `mahi_dev` covers the earlier V1 types 1–9 and does not implement this newer authenticated relay contract. Do not deploy or downgrade either leg to force interoperability; reconcile Common, Windows and Mac protocols first.

See TESTING.md and MIGRATION.md.
