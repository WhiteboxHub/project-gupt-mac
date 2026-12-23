# GUPT macOS

GUPT macOS is the macOS desktop application repository in the four-repository GUPT architecture. It contains a Tauri 2 desktop shell, a JavaScript user interface and session/transport orchestration layer, and a Rust core intended to isolate platform-independent remote-desktop behavior from operating-system integration.

> **Current implementation status:** This repository is a migrated Tauri workspace and cross-platform foundation, not a completed native macOS remote-desktop backend. The JavaScript shell contains host/viewer, relay and WebRTC flows. Rust provides Tauri commands for input, clipboard, diagnostics and platform capability reporting. The Rust macOS screen-capture backend remains a scaffold and must be implemented and validated on a real Mac before claiming full native host capability.

## 1. Role in the GUPT ecosystem

| Repository | Responsibility |
|---|---|
| `project-gupt-windows-app` | Native Windows host/viewer and Windows-specific capture/input/networking |
| **`project-gupt-mac`** | macOS desktop shell, macOS platform integration and viewer/host experience |
| `project-gupt-ai` | AI interview workflow, LLM/STT providers and session memory |
| `project-gupt-common` | Shared wire protocol, schemas, C++/JavaScript codecs and signaling/relay service |

This repository owns the macOS user experience and platform-specific capabilities. It should consume the shared contracts from Common rather than defining an independent binary protocol. AI business logic should remain in the AI repository.

## 2. Architecture

```mermaid
flowchart TB
    USER[macOS user]
    subgraph APP[GUPT Tauri desktop]
      UI[HTML / CSS / JavaScript UI]
      SESSION[Host / viewer session controller]
      RTC[WebRTC peer connection and data channels]
      RELAY[WebSocket relay client]
      CODEC[Common JavaScript protocol codec]
      TAURI[Tauri invoke bridge]
      RUST[Rust command layer]
      CORE[gupt-core Rust crate]
      OS[macOS platform APIs / permissions]
    end
    COMMON[project-gupt-common signaling and contracts]
    WIN[Windows GUPT client]
    AI[project-gupt-ai FastAPI service]
    USER --> UI
    UI --> SESSION
    SESSION --> RTC
    SESSION --> RELAY
    SESSION --> CODEC
    UI <--> TAURI
    TAURI --> RUST
    RUST --> CORE
    RUST --> OS
    RELAY <--> COMMON
    RTC <--> WIN
    UI -->|future / configured integration| AI
```

### Main runtime responsibilities

- **Frontend:** Presents launcher and viewer UI, host/client modes, session controls, approval dialog, remote canvas, connection status, reconnect controls, clipboard settings and diagnostics.
- **Session controller:** Coordinates host/client lifecycle, WebSocket relay, WebRTC negotiation, frame handling, input events, reconnects and peer cleanup.
- **Protocol codec:** Imports the JavaScript codec from the sibling `project-gupt-common` checkout via `src/protocol.js`. The shared codec owns message IDs and binary serialization.
- **Tauri/Rust bridge:** Exposes native commands for platform capabilities, keyboard/mouse injection, clipboard access, diagnostic logs and error reports.
- **gupt-core:** Defines platform-neutral session state, frame/input types, protocol types and a backend trait so the desktop shell can eventually use native capture/transport implementations behind a stable interface.
- **Platform backend:** Owns screen capture, OS permission checks and input injection. macOS-specific capture is not yet complete in the current Rust core.

## 3. Connection and data flow

### Host / remote-control session

1. The user selects Host mode and starts a session.
2. The client obtains a session registration from the shared signaling service and receives a session ID and host secret.
3. The host connects to the authenticated relay endpoint and sends a `relay_auth` message containing its role, session ID and host secret.
4. The viewer connects as the client role and authenticates its session admission.
5. The host receives a connection request and must obtain explicit user approval before enabling remote input or sharing protected data.
6. The peers exchange WebRTC offer/answer and ICE candidates through the signaling relay. The application can use the relay transport when direct peer connectivity is unavailable or not selected.
7. Desktop frames flow from host to viewer. The viewer decodes and renders frames to the canvas. Mouse and keyboard events flow in the reverse direction after approval.
8. Clipboard messages are synchronized when the feature is enabled.
9. On disconnect or peer change, WebRTC resources, relay sockets, queued frames and consent state must be cleaned up.

The exact signaling route and message formats must match the versioned contract in `project-gupt-common`. Never bypass authentication or host approval to make two incompatible branches connect.

### WebRTC transport

The JavaScript session layer creates an `RTCPeerConnection`, exchanges SDP offers/answers and ICE candidates, manages data channels and records connection diagnostics. It tracks connection generations to avoid stale callbacks from an earlier connection modifying a newer session. It also tracks selected ICE pair type and data-channel/relay activity for diagnostics.

A STUN server is currently configured in the frontend. A production deployment that requires TURN relay fallback must configure and validate TURN infrastructure; STUN alone does not guarantee connectivity through every NAT/firewall.

### Frame delivery and rendering

The host-side browser capture path obtains video frames, encodes them as JPEG and sends protocol-framed data. The viewer receives messages, decodes frame metadata and JPEG payloads, and renders to a canvas. The current frontend uses bounded pending-frame behavior and relay-buffer thresholds to avoid unbounded latency buildup. Hardware-accelerated/native capture and video encoding remain platform-backend work.

### Input and clipboard

- Viewer mouse coordinates are normalized before being encoded into the shared protocol.
- Keyboard events use Windows virtual-key identifiers as the cross-platform input representation and are mapped to native macOS key events by the Rust layer.
- Rust uses the Enigo and Core Graphics integrations present in the current implementation for input handling.
- Clipboard read/write operations are exposed through Tauri commands and the frontend sends/receives shared clipboard text messages.
- Host approval must gate input injection, and clipboard synchronization must respect the user's selected setting.

## 4. Rust core design

The crate at `crates/gupt-core/` is a dependency-light foundation for platform-neutral behavior.

| Module | Responsibility |
|---|---|
| `engine.rs` | `GuptEngine` and session states such as Idle, Hosting, Viewing, Reconnecting and Stopped |
| `protocol.rs` | Session IDs, frame packets and control-event abstractions |
| `types.rs` | Desktop frames, pixel formats, dirty regions and normalized input event types |
| `platform/mod.rs` | Platform backend trait, capabilities and backend factory |
| `platform/macos.rs` | macOS backend adapter scaffold |
| `platform/windows.rs` | Windows backend adapter scaffold |

The engine validates session IDs, starts capture through the backend abstraction, returns frames while hosting, and applies remote input only while in the hosting state. Unit tests use a fake backend to validate the engine independently of real OS capture.

The Tauri application crate is currently excluded from the root Cargo workspace and has its own Cargo manifest/lockfile. The root workspace tests the portable core; the Tauri app is built from its own directory/CLI.

## 5. Tauri native command bridge

The Rust Tauri entry point (`apps/gupt-desktop/src-tauri/src/main.rs`) currently exposes commands including:

- `platform_capabilities`: reports OS and capability flags.
- `inject_input_preview`, `inject_mouse`, `inject_keyboard`: validate/translate and inject input through the native input adapter.
- `read_clipboard`, `write_clipboard`: native clipboard operations.
- `append_diag_logs`: persist bounded diagnostic log batches.
- Error-report and diagnostic output helpers.

The bridge is the boundary for privileged OS operations. Keep those operations out of arbitrary frontend code, validate all command inputs, and use least-privilege OS permissions.

## 6. Repository layout

```text
project-gupt-mac/
├── apps/
│   └── gupt-desktop/
│       ├── index.html
│       ├── package.json
│       ├── src/
│       │   ├── main.js       # UI, session, relay, WebRTC, frames, input, clipboard
│       │   ├── protocol.js   # Re-export of Common JavaScript codec
│       │   └── styles.css
│       └── src-tauri/
│           ├── Cargo.toml
│           ├── tauri.conf.json
│           ├── Info.plist
│           ├── build.rs
│           ├── icons/
│           └── src/main.rs   # Native Tauri commands and OS integrations
├── crates/
│   └── gupt-core/
│       └── src/
│           ├── engine.rs
│           ├── protocol.rs
│           ├── types.rs
│           └── platform/
├── test/                     # Node.js protocol, WebRTC and lifecycle tests
├── Cargo.toml                # Root workspace for gupt-core
├── MIGRATION.md
├── NEXT_STEPS.md
├── TESTING.md
└── README.md
```

## 7. Development requirements

Build the native macOS application on macOS. Required tools:
- Rust toolchain (stable; edition 2021).
- Node.js and npm.
- Xcode Command Line Tools.
- macOS SDK and the permission environment required by the native integrations.

### Test the Rust core

From the repository root:

```sh
cargo test --locked
```

### Install frontend dependencies and build the Tauri app

```sh
npm ci --prefix apps/gupt-desktop
npm --prefix apps/gupt-desktop run build
npm --prefix apps/gupt-desktop run tauri -- build
```

Or run the Tauri development app:

```sh
npm --prefix apps/gupt-desktop run tauri:dev
```

Expected bundle outputs are under `apps/gupt-desktop/src-tauri/target/release/bundle/`. A successful compile does not prove that macOS screen recording, Accessibility permissions, capture, input injection or cross-platform interoperability work; these require real-device validation.

## 8. Tests and validation

The `test/` directory contains Node.js harnesses for:
- Common codec integration.
- Cross-platform WebRTC signaling.
- macOS host lifecycle and relay lifecycle.
- WebRTC control channel behavior.
- WebRTC signaling state transitions.

Run the Node test files with Node.js from the test directory (or the package's configured test command). Keep fixtures aligned with Common and add end-to-end tests with the Windows app for both host/viewer directions.

Before release, validate:
1. First-run permissions and denial/retry flows for Screen Recording and Accessibility.
2. Host approval and consent reset after peer disconnect/reconnect.
3. Windows-to-Mac and Mac-to-Windows mouse/keyboard mapping.
4. Multi-monitor selection and display scaling.
5. Clipboard synchronization and opt-out.
6. WebRTC direct path and relay fallback under restrictive networks.
7. Frame latency, reconnect behavior, CPU/GPU usage and memory stability.
8. Signed/notarized macOS packaging on supported macOS versions.

## 9. Security and privacy

- Treat session IDs as locators, not as proof of user identity.
- Protect host secrets and never log or commit them.
- Require explicit host consent before enabling remote control, capture sharing or clipboard transfer.
- Reset approval and tear down the peer pair after a peer disconnect; a replacement peer must not inherit prior approval.
- Validate all remote input and protocol payloads before native injection.
- Request only the macOS permissions required for the selected feature and explain why they are needed.
- Use TLS for signaling and relay connections. Configure TURN securely if deployed.
- Avoid logging transcripts, clipboard contents, screenshots or credentials in diagnostic logs.

## 10. Migration and interoperability status

This repository was migrated from the Windows repository's `jatin_dev` branch at commit `04fae89be51c40baabd901562d0bf3c6a3433fba`. The migration provenance and omitted source components are documented in `MIGRATION.md`.

The frontend expects the newer extended remote-desktop protocol and authenticated `/relay-v2` handshake. The current Common branch contains extended message IDs and the authenticated relay-v2 server, but all desktop adapters must be verified against the exact same contract. The Windows native C++ app remains the production Windows implementation; the Rust Windows backend in this repository is not a replacement yet.

Recommended implementation sequence:
1. Stabilize Common contracts and cross-language fixtures.
2. Keep `gupt-core` independent of Tauri and OS APIs.
3. Complete and validate the macOS viewer path first.
4. Implement ScreenCaptureKit-based macOS host capture and explicit permission UX.
5. Validate Windows/Mac interoperability in both directions.
6. Add robust TURN fallback and measured low-latency video paths.
7. Only then consider replacing the current Windows native backend with the Rust implementation.


## 11. Development update — 23 December 2026

This section records the Mac repository changes committed to `mahi_dev_gupt` during the current integration work.

### Shared Common checkout and configurable signaling endpoint

Commit: `0dcbabf` — `fix: align desktop clients with deployable signaling config`

- Both CI and release workflows now check out `WhiteboxHub/project-gupt-common` at `mahi_dev_gupt` alongside the Mac repository.
- The workflow creates a sibling-path symbolic link to that checkout because the desktop frontend imports the shared JavaScript protocol codec through the sibling Common repository path. This makes the CI/release workspace match the expected multi-repository local layout.
- The workflows use Node.js 20 with npm caching and the desktop package lockfile. Dependency installation now uses `npm ci` for reproducible lockfile-based installs instead of a general `npm install`.
- Both frontend and Tauri build steps receive the optional GitHub repository variable `GUPT_SIGNALING_URL` as `VITE_GUPT_SIGNALING_URL`.
- In `apps/gupt-desktop/src/main.js`, the hard-coded signaling host was replaced by a URL read from `import.meta.env.VITE_GUPT_SIGNALING_URL`, with the existing Cloud Run URL retained as the default. The HTTP origin and WebSocket `/relay-v2` URL are derived from the configured URL; HTTPS maps to WSS and HTTP maps to WS.

### macOS CI and release runner update

Commit: `86c336a` — `fix: migrate macOS workflows to supported runner`

- Changed the runner for both the CI/build workflow and the release workflow from `macos-14` to `macos-15`.
- Added a 60-minute job timeout to each workflow to provide a bounded execution window for Rust, frontend and Tauri packaging steps.
- This addresses the workflow's obsolete runner selection. It does not prove that the Tauri build, DMG packaging, signing or notarization has succeeded. The new workflow run must complete successfully to verify the build.

### Integration and packaging implications

- The Mac app now obtains its signaling endpoint from build-time configuration, while the Common repository remains the source of the shared JavaScript protocol codec and relay contract.
- Set the GitHub repository variable `GUPT_SIGNALING_URL` to the intended base signaling URL for CI/release builds. If it is absent, the frontend falls back to the currently configured Cloud Run URL.
- The app uses authenticated `/relay-v2`; the target server must return the matching registration fields and support the relay-v2 authentication handshake. The current deployed older service is not yet confirmed compatible.
- The macOS native screen-capture backend remains incomplete/scaffolded. A successful frontend or Tauri build does not establish full native host functionality. Screen Recording and Accessibility permission flows, real-device capture/input, cross-platform sessions and signed/notarized DMG packaging still require validation.

### Validation status

Previously recorded local validation passed for the Mac Node.js tests and Vite production frontend build. Rust/Tauri packaging could not be validated on the local Windows development machine. The GitHub Actions run on `macos-15` must finish before reporting a successful native build or DMG artifact.

## 12. Architecture review and expanded test coverage

The Rust `gupt-core` boundary is a useful platform-neutral foundation, but the frontend's large `src/main.js` still combines UI, session orchestration, WebRTC, relay and frame/input behavior. Split it incrementally into focused modules while preserving the Common codec boundary. The Tauri `main.rs` should likewise delegate diagnostics, clipboard, input and platform capabilities to separate modules. Native macOS screen capture remains incomplete and needs real-device implementation and validation.

The default Node test command now includes the Common codec integration test as well as the existing host lifecycle, relay lifecycle, WebRTC control, signaling-state and cross-platform tests. Rust core tests were expanded to cover invalid session IDs, capture startup failure, operations outside hosting, input forwarding while hosting and stop-state cleanup. Rust tests run in macOS CI; local Rust/Tauri execution was unavailable in the Windows development environment during this review.

See [Architecture quality review and test strategy](https://github.com/WhiteboxHub/project-gupt-common/blob/mahi_dev_gupt/docs/architecture-quality-review.md) for the cross-repository assessment and remaining hardware, security and packaging gaps.


## 9. Internal module boundaries

The desktop entry points have been reduced into clearer composition layers.

### JavaScript frontend modules

| Module | Responsibility |
|---|---|
| `main.js` | DOM composition, UI events and top-level session wiring |
| `webrtc.js` | PeerConnection lifecycle, SDP/ICE signaling and data-channel handling |
| `clipboard.js` | Clipboard read/write fallback, deduplication and synchronization |
| `diagnostics.js` | Bounded diagnostic queue and batched log flushing |
| `nativeBridge.js` | Optional Tauri invoke boundary for native commands |
| `utils.js` | Small pure formatting and browser utility functions |
| `protocol.js` | Compatibility entry point to Common's JavaScript codec |

The modules use explicit dependencies for mutable session state and platform calls. The WebRTC controller receives a state object and callbacks rather than importing DOM globals or owning the whole application. The remaining `main.js` is still substantial because relay lifecycle, session UI, frame rendering/streaming and input event routing are coupled to the current DOM. These should be extracted in later test-backed steps rather than moved into generic abstractions.

### Rust/Tauri command modules

| Module | Responsibility |
|---|---|
| `src-tauri/src/main.rs` | Tauri application composition and command registration |
| `src-tauri/src/input.rs` | Native mouse/keyboard injection and virtual-key mapping |
| `src-tauri/src/clipboard.rs` | macOS clipboard read/write commands |
| `src-tauri/src/diagnostics.rs` | Diagnostic logs, error reports and report-file helpers |
| `crates/gupt-core` | Platform-neutral protocol, session engine and backend contracts |

The command modules are kept separate from the platform-neutral core. ScreenCaptureKit capture and permission handling remain unfinished and are not made complete by this refactor.
