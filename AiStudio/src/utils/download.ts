const LOCAL_DOWNLOAD_PREFIXES = [
  "/api/files/",
  "/api/artifacts/",
  "/api/pdf/file/",
  "/api/tools/image/",
];

/**
 * Returns true if the URL points to a local generated file, document, or image
 * served by our backend API that should download via blob instead of navigating.
 */
export function isLocalDownloadUrl(url: string | undefined): url is string {
  if (!url) return false;
  if (url.startsWith("blob:") || url.startsWith("data:")) return true;
  if (LOCAL_DOWNLOAD_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return true;
  }
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.origin !== window.location.origin) return false;
    return LOCAL_DOWNLOAD_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix));
  } catch {
    return false;
  }
}

/**
 * Extracts a clean fallback filename from a file/image URL.
 */
export function filenameFromUrl(url: string, fallback = "download"): string {
  const clean = url.split("?")[0].split("#")[0];
  const segment = clean.split("/").pop()?.trim();
  return segment || fallback;
}

/**
 * Triggers a file/image download using an in-memory Blob object URL so the
 * browser never navigates away from the active React app window.
 */
export async function triggerSafeDownload(url: string, fileName?: string): Promise<void> {
  const resolvedName = fileName || filenameFromUrl(url);

  if (url.startsWith("blob:") || url.startsWith("data:")) {
    const link = document.createElement("a");
    link.href = url;
    link.download = resolvedName;
    link.rel = "noopener noreferrer";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    return;
  }

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = resolvedName;
    link.rel = "noopener noreferrer";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
