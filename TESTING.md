# Testing Gupt macOS

Run `cargo test --locked` at the workspace root for the dependency-light Rust core. Run `npm --prefix test test` for the migrated Node.js protocol, host lifecycle, relay lifecycle and WebRTC mock/golden-fixture tests. The cross-language fixture test only validates C++-generated fixtures when supplied; otherwise it checks JavaScript serialization and writes fixtures for later comparison.

For frontend build: `npm ci --prefix apps/gupt-desktop`, then `npm --prefix apps/gupt-desktop run build`.

On a Mac: `npm --prefix apps/gupt-desktop run tauri -- build`.
Verify host consent, native input, clipboard, screen capture permissions, reconnect and remote sessions with a compatible signaling service and peer. Windows-only build/test results cannot establish these macOS behaviors.

Protocol compatibility with the current Common/Windows branch is pending; see MIGRATION.md.
