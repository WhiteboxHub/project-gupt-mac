export function createDiagnostics({ append, maxBuffer = 100, flushDelayMs = 1000, consoleRef = console }) {
  let queue = [];
  let timer = null;

  function flush() {
    timer = null;
    if (queue.length === 0) return;
    const batch = queue.splice(0, queue.length);
    Promise.resolve(append(batch)).catch(() => {});
  }

  function log(level, tag, message, flushImmediately = false) {
    const line = `[${new Date().toISOString()}] [${level}] [${tag}] ${message}`;
    if (level === "ERROR") consoleRef.error(line);
    else if (level === "WARN") consoleRef.warn(line);
    else consoleRef.log(line);

    if (queue.length >= maxBuffer) queue.shift();
    queue.push(line);

    if (flushImmediately) {
      if (timer) clearTimeout(timer);
      timer = null;
      flush();
    } else if (!timer) {
      timer = setTimeout(flush, flushDelayMs);
    }
  }

  return { log, flush };
}
