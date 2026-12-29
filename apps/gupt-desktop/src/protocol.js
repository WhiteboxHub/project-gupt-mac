export * from "../../../../project-gupt-common/js/remote-desktop.mjs";

export function isV2ServerVersion(version) {
  if (typeof version !== "string") return false;
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length < 2 || parts.some((part) => Number.isNaN(part))) return false;
  return parts[0] > 1 || (parts[0] === 1 && parts[1] >= 3);
}
