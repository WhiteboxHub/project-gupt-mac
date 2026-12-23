export function createClipboardSync({
  isEnabled,
  getRelay,
  sendInput,
  reportError,
  encodeClipboardText,
  decodeClipboardText,
  hasNativeBridge,
  invokeNative,
  navigatorRef = navigator,
  consoleRef = console,
}) {
  let lastLocalClipboardText = "";
  let lastRemoteClipboardText = "";
  let isPolling = false;

  async function readLocalClipboard() {
    if (hasNativeBridge()) {
      try {
        return await invokeNative("read_clipboard");
      } catch (error) {
        consoleRef.warn("Tauri read_clipboard failed:", error);
      }
    }
    if (navigatorRef.clipboard?.readText) {
      try {
        return await navigatorRef.clipboard.readText();
      } catch {
        // Clipboard permission may be unavailable in a normal browser.
      }
    }
    return null;
  }

  async function writeLocalClipboard(text) {
    if (hasNativeBridge()) {
      try {
        await invokeNative("write_clipboard", { text });
        return true;
      } catch (error) {
        consoleRef.warn("Tauri write_clipboard failed:", error);
      }
    }
    if (navigatorRef.clipboard?.writeText) {
      try {
        await navigatorRef.clipboard.writeText(text);
        return true;
      } catch (error) {
        consoleRef.warn("navigator.clipboard.writeText failed:", error);
      }
    }
    return false;
  }

  function sendClipboardTextValue(text) {
    lastLocalClipboardText = text;
    sendInput(encodeClipboardText(text));
  }

  async function receiveClipboardText(payload) {
    try {
      const { text } = decodeClipboardText(payload);
      if (!isEnabled() || !text) return;
      if (text === lastRemoteClipboardText || text === lastLocalClipboardText) return;

      lastRemoteClipboardText = text;
      lastLocalClipboardText = text;
      await writeLocalClipboard(text);
      consoleRef.log("[CLIPBOARD] Synced from remote, length:", text.length);
    } catch (error) {
      reportError("clipboard-receive", error);
    }
  }

  async function pollClipboardSync(options = {}) {
    if (!isEnabled() || isPolling || getRelay()?.readyState !== WebSocket.OPEN) return;

    isPolling = true;
    try {
      const text = await readLocalClipboard();
      if (text !== null && text !== "" && text !== lastLocalClipboardText && text !== lastRemoteClipboardText) {
        lastLocalClipboardText = text;
        sendClipboardTextValue(text);
        consoleRef.log("[CLIPBOARD] Sent local clipboard to remote, length:", text.length);
      }
    } catch (error) {
      if (options.reportBlocked) reportError("clipboard-sync-poll", error);
    } finally {
      isPolling = false;
    }
  }

  return { readLocalClipboard, writeLocalClipboard, sendClipboardTextValue, receiveClipboardText, pollClipboardSync };
}
