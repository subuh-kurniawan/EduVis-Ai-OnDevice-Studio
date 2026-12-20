# Offline browser assets

These pinned browser bundles are served locally from `/vendor/`.

| Asset | Version | Source |
| --- | --- | --- |
| KaTeX and fonts | 0.19.1 | [npm: katex](https://www.npmjs.com/package/katex) |
| Mermaid | 13.0.0 | [npm: mermaid](https://www.npmjs.com/package/mermaid) |
| Chart.js | 4.6.3 | [npm: chart.js](https://www.npmjs.com/package/chart.js) |
| Highlight.js | 11.13.0 | [npm: @highlightjs/cdn-assets](https://www.npmjs.com/package/@highlightjs/cdn-assets) |
| PDF.js and worker | 6.5.438 | [npm: pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist) |
| Mammoth.js | 1.13.1 | [npm: mammoth](https://www.npmjs.com/package/mammoth) |
| JSZip | 3.10.2 | [npm: jszip](https://www.npmjs.com/package/jszip) |
| SheetJS | 0.20.3 | [Official SheetJS package](https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz) |

PDF.js is loaded as an ES module through `pdfjs-bridge.mjs`; keep its worker
bundle at the matching version. KaTeX fonts are kept in `fonts/` as referenced
by `katex.min.css`. `jsonrepair` 3.15.0 is a pinned npm dependency used as a
local fallback before Chart.js configuration validation.
