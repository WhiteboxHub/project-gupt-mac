export function classifyIcePairType(localType, remoteType) {
  let cls = "unknown";
  if (localType === "relay" || remoteType === "relay") cls = "TURN-relayed";
  else if (localType === "srflx" || remoteType === "srflx" || localType === "prflx" || remoteType === "prflx") {
    cls = "srflx";
  } else if (localType === "host" && remoteType === "host") {
    cls = "host-to-host";
  }
  return `${cls}(${localType || "unknown"}->${remoteType || "unknown"})`;
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function errorMessage(err) {
  if (err instanceof Error) return `${err.name}: ${err.message}\n${err.stack || ""}`;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}
