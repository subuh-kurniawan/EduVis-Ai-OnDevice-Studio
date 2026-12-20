"use client";

import type { AttachmentItem } from "./types";
import { createBrowserUUID } from "./browser-session-client";

interface PdfJsPage {
  getTextContent: () => Promise<{ items: Array<{ str?: string }> }>;
  getViewport: (opts: { scale: number }) => { width: number; height: number };
  render: (opts: {
    canvasContext: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
  }) => { promise: Promise<void> };
}

interface PdfJsDoc {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfJsPage>;
}

interface PdfJsLib {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: { data: Uint8Array }) => { promise: Promise<PdfJsDoc> };
}

interface MammothLib {
  extractRawText: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }>;
}

interface XlsxLib {
  read: (
    data: Uint8Array,
    opts: { type: "array" },
  ) => { SheetNames: string[]; Sheets: Record<string, unknown> };
  utils: { sheet_to_csv: (sheet: unknown) => string };
}

interface JsZipFile {
  async: (type: "string") => Promise<string>;
}

interface JsZipInstance {
  files: Record<string, JsZipFile>;
}

interface JsZipStatic {
  loadAsync: (data: ArrayBuffer) => Promise<JsZipInstance>;
}

declare global {
  interface Window {
    pdfjsLib?: PdfJsLib;
    mammoth?: MammothLib;
    XLSX?: XlsxLib;
    JSZip?: JsZipStatic;
  }
}

const scriptLoadPromises = new Map<string, Promise<void>>();

function loadVendorScript(src: string): Promise<void> {
  const existing = scriptLoadPromises.get(src);
  if (existing) return existing;

  const promise = new Promise<void>((resolve, reject) => {
    const already = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (already && already.dataset.loaded === "true") {
      resolve();
      return;
    }

    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => {
      scriptLoadPromises.delete(src);
      reject(new Error(`Gagal memuat modul offline ${src}.`));
    };
    document.head.appendChild(script);
  });

  scriptLoadPromises.set(src, promise);
  return promise;
}

function loadVendorModule(src: string): Promise<void> {
  const existing = scriptLoadPromises.get(src);
  if (existing) return existing;

  const promise = new Promise<void>((resolve, reject) => {
    const already = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (already && already.dataset.loaded === "true") {
      resolve();
      return;
    }

    const script = document.createElement("script");
    script.type = "module";
    script.src = src;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => {
      scriptLoadPromises.delete(src);
      reject(new Error(`Gagal memuat modul offline ${src}.`));
    };
    document.head.appendChild(script);
  });

  scriptLoadPromises.set(src, promise);
  return promise;
}

async function ensurePdfJs(): Promise<PdfJsLib> {
  if (!window.pdfjsLib) {
    await loadVendorModule("/vendor/pdfjs-bridge.mjs");
  }
  if (!window.pdfjsLib) throw new Error("PDF.js offline tidak tersedia.");
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
  return window.pdfjsLib;
}

async function ensureMammoth(): Promise<MammothLib> {
  if (!window.mammoth) {
    await loadVendorScript("/vendor/mammoth.browser.min.js");
  }
  if (!window.mammoth) throw new Error("Mammoth.js (Word) offline tidak tersedia.");
  return window.mammoth;
}

async function ensureXlsx(): Promise<XlsxLib> {
  if (!window.XLSX) {
    await loadVendorScript("/vendor/xlsx.full.min.js");
  }
  if (!window.XLSX) throw new Error("SheetJS (Excel) offline tidak tersedia.");
  return window.XLSX;
}

async function ensureJsZip(): Promise<JsZipStatic> {
  if (!window.JSZip) {
    await loadVendorScript("/vendor/jszip.min.js");
  }
  if (!window.JSZip) throw new Error("JSZip (PPTX) offline tidak tersedia.");
  return window.JSZip;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Gagal membaca data gambar."));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Format gambar tidak dapat didekode oleh browser."));
    img.src = src;
  });
}

/**
 * Compresses & downscales an HTMLCanvasElement ONCE directly to a Vision JPEG
 * AttachmentItem, eliminating double-JPEG compression loss.
 */
export function optimizeCanvasToAttachment(
  sourceCanvas: HTMLCanvasElement,
  name: string,
  opts: {
    maxDimension?: number;
    quality?: number;
    preset?: "standard" | "document-ocr";
    metaLabel?: string;
  } = {},
): AttachmentItem {
  const preset = opts.preset ?? "standard";
  const maxDimension = opts.maxDimension ?? (preset === "document-ocr" ? 1536 : 1152);
  const quality = opts.quality ?? (preset === "document-ocr" ? 0.9 : 0.86);

  const origW = sourceCanvas.width || 1;
  const origH = sourceCanvas.height || 1;
  const scale = Math.min(1, maxDimension / Math.max(origW, origH, 1));
  const targetW = Math.max(1, Math.round(origW * scale));
  const targetH = Math.max(1, Math.round(origH * scale));

  const outCanvas = document.createElement("canvas");
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const ctx = outCanvas.getContext("2d");
  if (!ctx) {
    const fallbackUrl = sourceCanvas.toDataURL("image/jpeg", quality);
    const bytes = Math.round(((fallbackUrl.length - fallbackUrl.indexOf(",") - 1) * 3) / 4);
    return {
      id: createBrowserUUID(),
      name,
      mimeType: "image/jpeg",
      size: bytes,
      kind: "image",
      metaLabel: opts.metaLabel ?? `${origW}×${origH} · Vision`,
      dataUrl: fallbackUrl,
    };
  }

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (preset === "document-ocr") {
    ctx.filter = "contrast(1.14) saturate(0.85)";
  }
  ctx.drawImage(sourceCanvas, 0, 0, targetW, targetH);

  const dataUrl = outCanvas.toDataURL("image/jpeg", quality);
  const approxBytes = Math.round(((dataUrl.length - dataUrl.indexOf(",") - 1) * 3) / 4);
  return {
    id: createBrowserUUID(),
    name,
    mimeType: "image/jpeg",
    size: approxBytes,
    kind: "image",
    metaLabel: opts.metaLabel ?? `${targetW}×${targetH} · ${preset === "document-ocr" ? "OCR Vision" : "Vision"}`,
    dataUrl,
  };
}

/**
 * Compresses & downscales large images onto a canvas (max 1152px longest edge)
 * so LiteRT-LM vision encoders process them rapidly without overflowing context/KV cache.
 */
export async function optimizeImageFile(
  file: Blob,
  name: string,
  maxDimension = 1152,
): Promise<AttachmentItem> {
  const rawUrl = await readBlobAsDataUrl(file);
  try {
    const img = await loadImageElement(rawUrl);
    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDimension / Math.max(origW, origH, 1));
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas tidak tersedia.");

    // White background ensures transparent PNGs remain clearly readable for vision OCR
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    const approxBytes = Math.round(((dataUrl.length - dataUrl.indexOf(",") - 1) * 3) / 4);

    return {
      id: createBrowserUUID(),
      name,
      mimeType: "image/jpeg",
      size: approxBytes,
      kind: "image",
      metaLabel: `${targetW}×${targetH} · Vision`,
      dataUrl,
    };
  } catch {
    return {
      id: createBrowserUUID(),
      name,
      mimeType: file.type || "image/png",
      size: file.size,
      kind: "image",
      metaLabel: "Gambar · Vision",
      dataUrl: rawUrl,
    };
  }
}

export interface ProcessedFileResult {
  attachments: AttachmentItem[];
  indexableDocument?: {
    name: string;
    mimeType: string;
    content: string;
    metaLabel: string;
  };
  notice?: string;
}

const MAX_PDF_TEXT_PAGES = 40;
const MAX_SCANNED_PDF_VISION_PAGES = 3;

async function processPdfFile(file: File): Promise<ProcessedFileResult> {
  const pdfjsLib = await ensurePdfJs();
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;

  try {
  const pageCount = pdf.numPages;
  const maxRead = Math.min(pageCount, MAX_PDF_TEXT_PAGES);
  const pageTexts: string[] = [];

  for (let i = 1; i <= maxRead; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = "";
    let lastY: number | null = null;

    for (const rawItem of content.items) {
      const item = rawItem as { str?: string; hasEOL?: boolean; transform?: number[] };
      const str = item.str ?? "";
      const y = Array.isArray(item.transform) && typeof item.transform[5] === "number" ? item.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = str;
      } else {
        currentLine = currentLine && str ? `${currentLine} ${str}` : currentLine || str;
      }
      if (item.hasEOL) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = "";
      }
      if (y !== null) lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    const text = lines
      .join("\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (text) {
      pageTexts.push(`[Halaman ${i}]\n${text}`);
    }
  }

  const combinedText = pageTexts.join("\n\n").trim();

  // If PDF has a valid text layer, return as structured document
  if (combinedText.length >= 40) {
    const metaLabel =
      pageCount > maxRead
        ? `${maxRead}/${pageCount} hal · PDF`
        : `${pageCount} hal · PDF`;
    return {
      attachments: [
        {
          id: createBrowserUUID(),
          name: file.name,
          mimeType: "application/pdf",
          size: file.size,
          kind: "document",
          metaLabel,
          textContent: combinedText.slice(0, 24_000),
        },
      ],
      indexableDocument: {
        name: file.name,
        mimeType: "application/pdf",
        content: combinedText.slice(0, 350_000),
        metaLabel,
      },
      notice: `PDF "${file.name}" diekstrak (${metaLabel}).`,
    };
  }

  // Scanned PDF fallback: render pages to Vision JPEG images for LiteRT-LM visual OCR!
  const visionPages = Math.min(pageCount, MAX_SCANNED_PDF_VISION_PAGES);
  const imageAttachments: AttachmentItem[] = [];

  for (let i = 1; i <= visionPages; i++) {
    const page = await pdf.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetScale = Math.min(2, 1152 / Math.max(baseViewport.width, baseViewport.height, 1));
    const viewport = page.getViewport({ scale: targetScale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;

    const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    const approxBytes = Math.round(((dataUrl.length - dataUrl.indexOf(",") - 1) * 3) / 4);
    imageAttachments.push({
      id: createBrowserUUID(),
      name: `${file.name} (Hal. ${i})`,
      mimeType: "image/jpeg",
      size: approxBytes,
      kind: "image",
      metaLabel: `Scan PDF → Vision (${i}/${pageCount})`,
      dataUrl,
    });
  }

  if (imageAttachments.length === 0) {
    throw new Error("PDF kosong dan tidak dapat dirender menjadi gambar.");
  }

  return {
    attachments: imageAttachments,
    notice: `PDF scan terdeteksi — ${visionPages} halaman dikonversi ke mode Vision OCR LiteRT-LM.`,
  };
  } finally {
    await (pdf as { destroy?: () => Promise<void> }).destroy?.();
  }
}

async function processDocxFile(file: File): Promise<ProcessedFileResult> {
  const mammoth = await ensureMammoth();
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  const text = result.value.trim();
  if (!text) {
    throw new Error("Dokumen Word (.docx) kosong atau tidak memiliki teks.");
  }
  const metaLabel = `Word · ${Math.max(1, Math.round(text.split(/\s+/).length))} kata`;
  return {
    attachments: [
      {
        id: createBrowserUUID(),
        name: file.name,
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: file.size,
        kind: "document",
        metaLabel,
        textContent: text.slice(0, 24_000),
      },
    ],
    indexableDocument: {
      name: file.name,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      content: text.slice(0, 350_000),
      metaLabel,
    },
    notice: `Word "${file.name}" diekstrak (${metaLabel}).`,
  };
}

async function processExcelFile(file: File): Promise<ProcessedFileResult> {
  const XLSX = await ensureXlsx();
  const data = new Uint8Array(await file.arrayBuffer());
  const workbook = XLSX.read(data, { type: "array" });
  const parts: string[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const csv = XLSX.utils.sheet_to_csv(sheet).trim();
    if (csv) {
      parts.push(`[Sheet: ${sheetName}]\n${csv}`);
    }
  }

  const combined = parts.join("\n\n").trim();
  if (!combined) {
    throw new Error("File Excel kosong atau tidak memiliki data sel.");
  }
  const metaLabel = `${workbook.SheetNames.length} sheet · Excel`;
  return {
    attachments: [
      {
        id: createBrowserUUID(),
        name: file.name,
        mimeType: file.type || "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        size: file.size,
        kind: "document",
        metaLabel,
        textContent: combined.slice(0, 24_000),
      },
    ],
    indexableDocument: {
      name: file.name,
      mimeType: file.type || "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      content: combined.slice(0, 350_000),
      metaLabel,
    },
    notice: `Excel "${file.name}" diekstrak (${metaLabel}).`,
  };
}

async function processPptxFile(file: File): Promise<ProcessedFileResult> {
  const JSZip = await ensureJsZip();
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const slideKeys = Object.keys(zip.files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });

  if (slideKeys.length === 0) {
    throw new Error("Tidak ditemukan slide teks dalam file PowerPoint (.pptx).");
  }

  const parser = new DOMParser();
  const slides: string[] = [];

  for (let i = 0; i < slideKeys.length; i++) {
    const xml = await zip.files[slideKeys[i]!]!.async("string");
    const doc = parser.parseFromString(xml, "application/xml");
    const paragraphs = Array.from(doc.getElementsByTagName("*"))
      .filter((el) => el.localName === "p")
      .map((pEl) =>
        Array.from(pEl.getElementsByTagName("*"))
          .filter((el) => el.localName === "t")
          .map((el) => el.textContent?.trim() ?? "")
          .filter(Boolean)
          .join(" "),
      )
      .filter(Boolean);
    const slideBody =
      paragraphs.length > 0
        ? paragraphs.join("\n")
        : Array.from(doc.getElementsByTagName("*"))
            .filter((el) => el.localName === "t")
            .map((el) => el.textContent?.trim() ?? "")
            .filter(Boolean)
            .join(" ");
    if (slideBody.trim()) {
      slides.push(`[Slide ${i + 1}]\n${slideBody.trim()}`);
    }
  }

  const combined = slides.join("\n\n").trim();
  if (!combined) {
    throw new Error("Slide PowerPoint tidak berisi teks yang dapat diekstrak.");
  }

  const metaLabel = `${slideKeys.length} slide · PPTX`;
  return {
    attachments: [
      {
        id: createBrowserUUID(),
        name: file.name,
        mimeType:
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        size: file.size,
        kind: "document",
        metaLabel,
        textContent: combined.slice(0, 24_000),
      },
    ],
    indexableDocument: {
      name: file.name,
      mimeType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      content: combined.slice(0, 350_000),
      metaLabel,
    },
    notice: `PowerPoint "${file.name}" diekstrak (${metaLabel}).`,
  };
}

async function processTextFile(file: File): Promise<ProcessedFileResult> {
  const text = (await file.text()).replace(/\u0000/g, "").trim();
  if (!text) {
    throw new Error(`File "${file.name}" kosong.`);
  }
  const ext = file.name.split(".").pop()?.toUpperCase() || "TXT";
  const lineCount = text.split("\n").length;
  const metaLabel = `${lineCount} baris · ${ext}`;
  return {
    attachments: [
      {
        id: createBrowserUUID(),
        name: file.name,
        mimeType: file.type || "text/plain",
        size: file.size,
        kind: "document",
        metaLabel,
        textContent: text.slice(0, 24_000),
      },
    ],
    indexableDocument: {
      name: file.name,
      mimeType: file.type || "text/plain",
      content: text.slice(0, 350_000),
      metaLabel,
    },
    notice: `Dokumen "${file.name}" siap dianalisis (${metaLabel}).`,
  };
}

export async function processUploadedFile(
  file: File,
  options?: { allowImages?: boolean },
): Promise<ProcessedFileResult> {
  const lower = file.name.toLowerCase();

  if (file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower)) {
    if (options?.allowImages === false) {
      throw new Error(
        "Knowledge Base RAG hanya mengindeks dokumen (PDF, DOCX, XLSX, PPTX, TXT, MD, CSV, JSON, kode). Unggah gambar langsung di kotak chat.",
      );
    }
    if (file.size > 15 * 1024 * 1024) {
      throw new Error(`Gambar "${file.name}" melebihi batas 15 MB.`);
    }
    const imgAttachment = await optimizeImageFile(file, file.name);
    return {
      attachments: [imgAttachment],
      notice: `Gambar "${file.name}" dioptimalkan (${imgAttachment.metaLabel}).`,
    };
  }

  if (file.size > 20 * 1024 * 1024) {
    throw new Error(`Dokumen "${file.name}" melebihi batas 20 MB.`);
  }

  if (file.type === "application/pdf" || lower.endsWith(".pdf")) {
    return processPdfFile(file);
  }
  if (
    lower.endsWith(".docx") ||
    file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return processDocxFile(file);
  }
  if (
    lower.endsWith(".xlsx") ||
    lower.endsWith(".xls") ||
    file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    file.type === "application/vnd.ms-excel"
  ) {
    return processExcelFile(file);
  }
  if (
    lower.endsWith(".pptx") ||
    file.type === "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  ) {
    return processPptxFile(file);
  }

  return processTextFile(file);
}
