# Gupt Common integration

Check out `project-gupt-common` next to `project-gupt-mac`. The frontend imports its wire codec directly via `apps/gupt-desktop/src/protocol.js`; no copied implementation is maintained here. Vite allows that sibling directory during development.

Run:
```sh
cd apps/gupt-desktop
npm ci
npm run build
cd ../..
node test/test_common_codec_integration.js
```

Both roles authenticate on Common's `/relay-v2` before application messages. A peer disconnect retires the relay pair and clears approval and WebRTC state. Reconnection requires a new host approval. Deploy the matching Common signaling service before using these clients against the hosted endpoint.

The frontend build and JavaScript tests can run on Windows; packaging and native screen/input permission tests require macOS.
