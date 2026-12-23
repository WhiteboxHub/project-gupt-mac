export function hasNativeBridge() {
  return typeof window !== "undefined" && typeof window.__TAURI__?.core?.invoke === "function";
}

export function invokeNative(command, payload = undefined) {
  if (!hasNativeBridge()) {
    return Promise.reject(new Error("Native desktop bridge is unavailable"));
  }
  return payload === undefined
    ? window.__TAURI__.core.invoke(command)
    : window.__TAURI__.core.invoke(command, payload);
}

export function appendDiagnosticLogs(entries) {
  if (!hasNativeBridge()) return Promise.resolve();
  return invokeNative("append_diag_logs", { entries });
}
