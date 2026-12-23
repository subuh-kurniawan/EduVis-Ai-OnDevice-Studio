const WORD_EXPORT_CSS = `
html, body {
  margin: 0;
  min-height: 0;
  background: #fff !important;
  color: #1d1d1f !important;
  font-family: Arial, Helvetica, sans-serif;
}
.ws-shell, .ws-main, .ws-feed {
  display: block !important;
  width: auto !important;
  height: auto !important;
  max-height: none !important;
  min-height: 0 !important;
  overflow: visible !important;
  background: #fff !important;
}
.ws-feed { padding: 0 !important; }
.ws-feed__inner { max-width: none !important; gap: 16px !important; }
.ws-print-title { display: block !important; }
.ws-msg { animation: none !important; }
.ws-msg-actions, .ws-msg-footer, .ws-visual-card__bar,
.ws-code-block__actions, .ws-alert, .ws-welcome,
.ws-mobile-backdrop, .ws-floating-toast, .ws-scroll-bottom-btn {
  display: none !important;
}
.ws-visual-card, .ws-mermaid-stage, .ws-doc-preview,
.ws-doc-svg, .ws-code-block, .ws-tool-card {
  max-width: 100%;
  break-inside: avoid;
  page-break-inside: avoid;
}
.ws-doc-preview img, .ws-doc-preview svg, .ws-doc-svg,
.ws-msg img, .ws-msg svg {
  max-width: 100%;
}
.ws-doc-preview { overflow: hidden; }
@page { size: A4; margin: 14mm; }
@media print {
  .ws-shell, .ws-main, .ws-feed { overflow: visible !important; }
}
`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeCss(css: string): string {
  return css
    .replace(/@import\s+(?:url\([^)]*\)|[^;]+);?/gi, "")
    .replace(/url\(\s*(["']?)(?!data:|#)[^)]*\)/gi, "none")
    .replace(/<\/style/gi, "<\\\\/style");
}

function sanitizeStaticPreview(preview: Document, doc: Document): HTMLElement {
  preview
    .querySelectorAll("script, iframe, object, embed, link, base, meta")
    .forEach((element) => element.remove());

  preview.querySelectorAll<HTMLElement>("*").forEach((element) => {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      if (name.startsWith("on")) {
        element.removeAttribute(attribute.name);
      } else if (name === "style") {
        element.setAttribute("style", sanitizeCss(value));
      } else if (
        ["src", "srcset", "poster"].includes(name) &&
        !/^data:image\//i.test(value)
      ) {
        element.removeAttribute(attribute.name);
      } else if (
        (name === "href" || name === "xlink:href") &&
        (/^javascript:/i.test(value) ||
          (element.tagName.toLowerCase() !== "a" &&
            !/^(?:#|data:image\/)/i.test(value)))
      ) {
        element.removeAttribute(attribute.name);
      }
    }
  });

  const container = doc.createElement("div");
  container.className = "ws-doc-preview";

  const onlySvg =
    preview.body.children.length === 1 &&
    preview.body.firstElementChild?.tagName.toLowerCase() === "svg";
  if (onlySvg && preview.body.firstElementChild) {
    container.classList.add("ws-doc-svg");
    container.appendChild(doc.importNode(preview.body.firstElementChild, true));
    return container;
  }

  for (const style of Array.from(preview.querySelectorAll("style"))) {
    const safeStyle = doc.createElement("style");
    safeStyle.textContent = sanitizeCss(style.textContent ?? "");
    container.appendChild(safeStyle);
  }
  for (const child of Array.from(preview.body.childNodes)) {
    container.appendChild(doc.importNode(child, true));
  }
  return container;
}

export function snapshotRenderedConversation(root: HTMLElement): string {
  const doc = root.ownerDocument;
  const clone = root.cloneNode(true) as HTMLElement;

  const sourceCanvases = Array.from(root.querySelectorAll<HTMLCanvasElement>("canvas"));
  const clonedCanvases = Array.from(clone.querySelectorAll<HTMLCanvasElement>("canvas"));
  clonedCanvases.forEach((canvas, index) => {
    const sourceCanvas = sourceCanvases[index];
    if (!sourceCanvas) throw new Error("Grafik kanvas tidak cocok dengan percakapan yang dirender.");
    const image = doc.createElement("img");
    image.src = sourceCanvas.toDataURL("image/png");
    image.alt = sourceCanvas.getAttribute("aria-label") || "Grafik";
    image.width = sourceCanvas.width;
    image.height = sourceCanvas.height;
    image.className = canvas.className;
    image.style.cssText = canvas.style.cssText;
    canvas.replaceWith(image);
  });

  clone
    .querySelectorAll(
      ".ws-alert, .ws-welcome, .ws-msg-actions, .ws-msg-footer, .ws-visual-card__bar, .ws-code-block__actions, .ws-mobile-backdrop, .ws-floating-toast, .ws-scroll-bottom-btn",
    )
    .forEach((element) => element.remove());

  clone.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
    const image = button.querySelector("img");
    if (image && button.querySelectorAll("img").length === 1) {
      button.replaceWith(image);
    } else {
      button.remove();
    }
  });

  clone.querySelectorAll<HTMLIFrameElement>("iframe").forEach((frame) => {
    const preview = new DOMParser().parseFromString(frame.srcdoc, "text/html");
    const hasActiveScript = Array.from(preview.querySelectorAll("script")).some(
      (script) => !script.textContent?.includes("__eduvisSandbox"),
    );
    const container = sanitizeStaticPreview(preview, doc);
    if (hasActiveScript) {
      const note = doc.createElement("p");
      note.className = "ws-doc-preview-note";
      note.textContent =
        "Catatan: skrip aktif tidak disertakan dalam ekspor Word; pratinjau ini hanya memuat konten HTML statis.";
      container.appendChild(note);
    }
    frame.replaceWith(container);
  });

  return clone.outerHTML;
}

export function collectExportStyles(documentRef: Document): string {
  const styles: string[] = [];
  for (const sheet of Array.from(documentRef.styleSheets)) {
    if (sheet.href) {
      const sheetUrl = new URL(sheet.href, documentRef.location.href);
      if (sheetUrl.origin !== documentRef.location.origin) continue;
    }
    try {
      const rules = Array.from(sheet.cssRules).filter(
        (rule) => rule.type !== CSSRule.IMPORT_RULE,
      );
      styles.push(rules.map((rule) => rule.cssText).join("\n"));
    } catch {
      // Ignore cross-origin or browser-extension stylesheets that block cssRules
      continue;
    }
  }
  return styles.join("\n");
}

export function buildWordCompatibleHtmlExport(
  title: string,
  conversationHtml: string,
  appCss: string,
  theme: "light" | "dark",
): string {
  return `<!DOCTYPE html>
<html lang="id" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
<meta charset="utf-8" />
<meta name="ProgId" content="Word.Document" />
<meta name="color-scheme" content="${theme}" />
<title>${escapeHtml(title)} — EduVis Chrome On-Device AI Studio</title>
<style>
${appCss.replace(/<\/style/gi, "<\\\\/style")}
${WORD_EXPORT_CSS}
</style>
</head>
<body>
<div class="ws-shell"><main class="ws-main"><section class="ws-feed">${conversationHtml}</section></main></div>
</body>
</html>`;
}
