"use client";

export interface MermaidApi {
  initialize: (config: Record<string, unknown>) => void;
  parse?: (text: string) => Promise<unknown>;
  render: (
    id: string,
    definition: string,
    options?: Record<string, unknown>,
  ) => Promise<{ svg: string }>;
}

export interface KatexApi {
  renderToString: (
    tex: string,
    options?: {
      displayMode?: boolean;
      throwOnError?: boolean;
      strict?: boolean | string;
      trust?: boolean;
      maxSize?: number;
      maxExpand?: number;
    },
  ) => string;
}

export interface HighlightJsApi {
  highlight: (code: string, options: { language: string; ignoreIllegals?: boolean }) => { value: string };
  highlightAuto: (code: string) => { value: string; language?: string };
  getLanguage: (name: string) => unknown;
}

export interface ChartJsInstance {
  destroy: () => void;
  toBase64Image: (type?: string, quality?: number) => string;
}

export type ChartJsConstructor = new (
  ctx: HTMLCanvasElement | CanvasRenderingContext2D,
  config: Record<string, unknown>,
) => ChartJsInstance;

declare global {
  interface Window {
    mermaid?: MermaidApi;
    katex?: KatexApi;
    hljs?: HighlightJsApi;
    Chart?: ChartJsConstructor;
  }
}

const loadedScripts = new Map<string, Promise<void>>();
const loadedStyles = new Map<string, Promise<void>>();
let mermaidTaskQueue: Promise<void> = Promise.resolve();

export function runMermaidTask<T>(task: () => Promise<T>): Promise<T> {
  const result = mermaidTaskQueue.then(task, task);
  mermaidTaskQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function ensureStylesheet(href: string): Promise<void> {
  if (typeof document === "undefined") {
    return Promise.reject(new Error("Browser DOM tidak tersedia."));
  }
  const existingPromise = loadedStyles.get(href);
  if (existingPromise) return existingPromise;

  const promise = new Promise<void>((resolve, reject) => {
    const link = document.querySelector<HTMLLinkElement>(
      `link[rel="stylesheet"][href="${href}"]`,
    );
    if (link?.dataset.loaded === "true" || link?.sheet) {
      resolve();
      return;
    }

    const stylesheet = link ?? document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = href;
    stylesheet.addEventListener(
      "load",
      () => {
        stylesheet.dataset.loaded = "true";
        resolve();
      },
      { once: true },
    );
    stylesheet.addEventListener(
      "error",
      () => {
        stylesheet.remove();
        reject(new Error(`Gagal memuat stylesheet ${href}.`));
      },
      { once: true },
    );
    if (!link) document.head.appendChild(stylesheet);
  });

  loadedStyles.set(href, promise);
  void promise.catch(() => {
    if (loadedStyles.get(href) === promise) loadedStyles.delete(href);
  });
  return promise;
}

export function loadOfflineScript(src: string): Promise<void> {
  if (typeof document === "undefined") {
    return Promise.reject(new Error("Browser DOM tidak tersedia."));
  }
  const existing = loadedScripts.get(src);
  if (existing) return existing;

  const promise = new Promise<void>((resolve, reject) => {
    const already = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (already?.dataset.loaded === "true") {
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
      loadedScripts.delete(src);
      reject(new Error(`Gagal memuat modul offline ${src}.`));
    };
    document.head.appendChild(script);
  });

  loadedScripts.set(src, promise);
  return promise;
}

export async function ensureMermaid(): Promise<MermaidApi> {
  if (!window.mermaid) {
    await loadOfflineScript("/vendor/mermaid.min.js");
  }
  if (!window.mermaid) throw new Error("Mermaid offline tidak tersedia.");
  return window.mermaid;
}

export async function ensureKatex(): Promise<KatexApi> {
  await ensureStylesheet("/vendor/katex.min.css");
  if (!window.katex) {
    await loadOfflineScript("/vendor/katex.min.js");
  }
  if (!window.katex) throw new Error("KaTeX offline tidak tersedia.");
  return window.katex;
}

export async function ensureHighlightJs(): Promise<HighlightJsApi> {
  if (!window.hljs) {
    await loadOfflineScript("/vendor/highlight.min.js");
  }
  if (!window.hljs) throw new Error("Highlight.js offline tidak tersedia.");
  return window.hljs;
}

export async function ensureChartJs(): Promise<ChartJsConstructor> {
  if (!window.Chart) {
    await loadOfflineScript("/vendor/chart.min.js");
  }
  if (!window.Chart) throw new Error("Chart.js offline tidak tersedia.");
  return window.Chart;
}

/**
 * Rewrites common external CDN `<script>` URLs (Chart.js, Mermaid, KaTeX)
 * to local offline `/vendor/*` bundles so generated interactive HTML works 100% offline.
 */
function rewriteCdnScriptsToLocalVendor(html: string): string {
  return html
    .replace(
      /<script\b([^>]*?)\ssrc=["']https?:\/\/[^"']*(?:chart\.js|chart\.min\.js|chart\.umd)[^"']*["']([^>]*)>/gi,
      '<script$1 src="/vendor/chart.min.js"$2>',
    )
    .replace(
      /<script\b([^>]*?)\ssrc=["']https?:\/\/[^"']*mermaid(?:\.min|\.esm)?\.js[^"']*["']([^>]*)>/gi,
      '<script$1 src="/vendor/mermaid.min.js"$2>',
    )
    .replace(
      /<script\b([^>]*?)\ssrc=["']https?:\/\/[^"']*katex(?:\.min)?\.js[^"']*["']([^>]*)>/gi,
      '<script$1 src="/vendor/katex.min.js"$2>',
    );
}

/**
 * Builds an isolated HTML document for sandboxed <iframe> execution with a
 * postMessage bridge that captures console.log/warn/error & uncaught errors.
 */
export function buildSandboxedHtmlDoc(
  rawCode: string,
  sandboxId: string,
  theme: "light" | "dark" = "light",
): string {
  const bridgeScript = `<script>
(function(){
  var sid = ${JSON.stringify(sandboxId)};
  function fmt(args){
    return Array.prototype.slice.call(args).map(function(a){
      if (a instanceof Error) return a.stack || a.message;
      if (typeof a === 'object' && a !== null) {
        try { return JSON.stringify(a, null, 2); } catch(e) { return String(a); }
      }
      return String(a);
    }).join(' ');
  }
  function emit(level, text){
    try { parent.postMessage({ __litertSandbox: true, sandboxId: sid, level: level, text: text }, '*'); } catch(e){}
  }
  ['log','info','warn','error'].forEach(function(lvl){
    var orig = console[lvl];
    console[lvl] = function(){
      emit(lvl, fmt(arguments));
      if (orig) return orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function(e){
    emit('error', (e.message || 'Runtime Error') + (e.lineno ? ' (baris ' + e.lineno + ')' : ''));
  });
  window.addEventListener('unhandledrejection', function(e){
    emit('error', 'Unhandled Promise Rejection: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason)));
  });
})();
</script>`;

  const baseThemeCss =
    theme === "dark"
      ? "color: #e2e8f0; background: #0f172a;"
      : "color: #0f172a; background: #ffffff;";

  const rewritten = rewriteCdnScriptsToLocalVendor(rawCode);
  const trimmed = rewritten.trim();
  if (/<head[\s>]/i.test(trimmed)) {
    return trimmed.replace(/<head([^>]*)>/i, (_, attrs: string) => `<head${attrs}>${bridgeScript}`);
  }
  if (/<html[\s>]/i.test(trimmed)) {
    return trimmed.replace(/<html([^>]*)>/i, (_, attrs: string) => `<html${attrs}><head>${bridgeScript}</head>`);
  }
  return `<!doctype html>
<html lang="id" style="color-scheme: ${theme};">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; padding: 16px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; ${baseThemeCss} }
  </style>
  ${bridgeScript}
</head>
<body>
${rewritten}
</body>
</html>`;
}

/**
 * Builds a tiny isolated sandbox runner for JavaScript snippets.
 */
export function buildJsRunnerHtmlDoc(jsCode: string, sandboxId: string): string {
  const safeCode = jsCode.replace(/<\/script(?=[\s/>])/gi, "<\\/script");
  return buildSandboxedHtmlDoc(
    `<script>
(async function(){
  try {
    var __res = await (async function(){ ${safeCode} })();
    if (typeof __res !== 'undefined') console.log('=>', __res);
  } catch (err) {
    console.error(err && err.stack ? err.stack : String(err));
  }
})();
</script>`,
    sandboxId,
  );
}
