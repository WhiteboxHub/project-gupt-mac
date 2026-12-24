# Migration record

## Current Mac source sync — 24 December 2026

The Mac desktop app and Rust workspace on branch mahi_dev_gupt were replaced
from WhiteboxHub/project-gupt-windows-app, branch mac-to-mac_dev, source commit
64766c3728c48cb2473c695d6de5942c7b2a2de3.

Only the CrossPlatform workspace was imported. Windows-specific C++ application
folders and the Windows repository's SignalingServer were not copied. The Mac
repository's CI/release workflows, local documentation and compatible tests
were retained and adjusted for the split repository layout.

The Mac frontend's protocol entry point re-exports the canonical codec from
project-gupt-common/js/remote-desktop.mjs and adds the relay server-version
helper required by the imported client. VITE_GUPT_SIGNALING_URL remains
supported by the frontend and CI workflow.

The pre-sync local state is preserved on branch
backup/mahi_dev_gupt_before_mac_to_mac_dev_20261224.

## Previous repository extraction

The initial Mac repository extraction came from
WhiteboxHub/project-gupt-windows-app, branch jatin_dev, commit
04fae89be51c40baabd901562d0bf3c6a3433fba. The CrossPlatform workspace was
flattened into the Mac repository root.

## Current integration contract

- The Mac app consumes shared message IDs and binary serialization from the
  Common repository instead of carrying a second independent codec.
- The imported Mac client supports the authenticated relay-v2 handshake and
  detects legacy server versions to select the legacy relay route.
- The current Common source branch contains both legacy /relay compatibility
  and authenticated /relay-v2 support. Its deployed production revision must
  still be verified separately before production rollout.
- Mac-to-Mac relay integration tests use the Common signaling server from the
  sibling repository. CI therefore checks out Common and installs its signaling
  service dependencies before running the Mac test suite.
- A passing test suite does not replace real-device checks for macOS screen
  capture, Accessibility permissions, native input, network traversal and DMG
  signing/notarization.

This migration record describes the local source sync. Publishing the Mac branch does not deploy the signaling service or modify cloud resources.
