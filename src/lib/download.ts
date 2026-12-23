/**
 * Cross-environment file download helper.
 * Routes through the native macOS `eduvisNative` bridge (NSSavePanel) when running
 * inside EduVis On-Device.app's WKWebView, and falls back to DOM anchor downloads
 * on standard web browsers.
 */

interface EduVisNativeBridge {
  postMessage: (message: unknown) => void;
}

function getNativeBridge(): EduVisNativeBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (
    window as unknown as {
      webkit?: { messageHandlers?: { eduvisNative?: EduVisNativeBridge } };
    }
  ).webkit?.messageHandlers?.eduvisNative;
}

function triggerDomDownload(href: string, filename: string, revokeAfterMs?: number): void {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  if (revokeAfterMs && href.startsWith("blob:")) {
    window.setTimeout(() => URL.revokeObjectURL(href), revokeAfterMs);
  }
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const bridge = getNativeBridge();
  if (bridge) {
    const commaIdx = dataUrl.indexOf(",");
    if (dataUrl.startsWith("data:") && commaIdx !== -1) {
      const header = dataUrl.slice(5, commaIdx);
      const base64 = dataUrl.slice(commaIdx + 1);
      const mimeType = header.split(";")[0] || "application/octet-stream";
      if (header.includes(";base64")) {
        bridge.postMessage({
          action: "saveFile",
          filename,
          mimeType,
          base64,
        });
        return;
      }
    }
  }

  triggerDomDownload(dataUrl, filename);
}

export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const bridge = getNativeBridge();
  if (bridge) {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      if (commaIdx !== -1) {
        bridge.postMessage({
          action: "saveFile",
          filename,
          mimeType: blob.type || "application/octet-stream",
          base64: result.slice(commaIdx + 1),
        });
        return;
      }
      const fallbackUrl = URL.createObjectURL(blob);
      triggerDomDownload(fallbackUrl, filename, 10_000);
    };
    reader.onerror = () => {
      const fallbackUrl = URL.createObjectURL(blob);
      triggerDomDownload(fallbackUrl, filename, 10_000);
    };
    reader.readAsDataURL(blob);
    return;
  }

  const url = URL.createObjectURL(blob);
  triggerDomDownload(url, filename, 10_000);
}

export function downloadText(
  content: string,
  filename: string,
  mimeType = "text/plain;charset=utf-8",
): void {
  downloadBlob(new Blob([content], { type: mimeType }), filename);
}
