if (process.env.NODE_ENV === "development") {
  // Disable react-lang's automatic CDN widget; this app uses its local Inspect tab.
  Object.defineProperty(globalThis, Symbol.for("openui.devtools.autoMount"), {
    value: true,
  });
}
