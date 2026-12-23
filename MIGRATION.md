# Migration provenance and follow-up

Source: WhiteboxHub/project-gupt-windows-app, origin/jatin_dev.
Commit: 04fae89be51c40baabd901562d0bf3c6a3433fba.
Imported path: CrossPlatform/ (flattened into this repository root).
Imported 77 workspace files, including Cargo and npm locks, Tauri bundle configuration and binary icons; also 5 relevant tests from test/. Git archive provided a lossless byte-verified copy before local path/documentation adjustments.

The native C++ Windows tree, Windows CI pipeline, current Windows working-tree edits, and source branch signaling service were not transferred.
The Rust core currently contains cross-platform abstractions and stub native capture implementations; retain it with its Tauri consumer until language-neutral contracts are reconciled with project-gupt-common.

## Protocol reconciliation required
- Source Mac frontend defines types 1–21, including frame acknowledgments, audio, refresh, monitor, encrypted messages and WebRTC offer/answer/candidate; Common from mahi_dev defines 1–9.
- Source Mac host registers, gets hostSecret and expects relay_auth / relay_auth_ok. Earlier Common signaling service does not implement that handshake.
- Compare source branch protocol and signaling changes with Common, preserve consent/authentication semantics, add cross-language fixture tests, then integrate the two native clients and test on macOS.

No deployment or remote push is part of this migration.
