"use client";

import { useEffect } from "react";

// NEXT_EDITOR_BRIDGE_VERSION: 3
const EDITOR_ORIGINS = ["http://localhost:4300", "http://127.0.0.1:4300"];
const PROPERTIES = ["color", "background-color", "font-size", "font-weight", "width", "height", "padding", "margin", "gap", "border-radius", "opacity", "translate"];
const ATTRIBUTES = ["href", "src", "alt", "placeholder"];

function selectorFor(element) {
  const parts = [];
  let current = element;
  while (current && current !== document.documentElement) {
    const tag = current.tagName.toLowerCase();
    if (current === document.body) {
      parts.unshift("body");
      break;
    }
    const siblings = current.parentElement
      ? [...current.parentElement.children].filter((child) => child.tagName === current.tagName)
      : [];
    const index = siblings.indexOf(current) + 1;
    parts.unshift(index > 0 ? tag + ":nth-of-type(" + index + ")" : tag);
    current = current.parentElement;
  }
  return parts.join(" > ");
}

function editableTextFor(element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeValue?.trim()) textNodes.push(node);
  }
  return textNodes.length === 1 ? textNodes[0].nodeValue.trim().slice(0, 500) : null;
}

function isSafeAttributeValue(name, value) {
  if (name !== "href" && name !== "src") return true;
  try {
    const url = new URL(value, window.location.origin);
    return name === "href"
      ? ["http:", "https:", "mailto:", "tel:"].includes(url.protocol)
      : ["http:", "https:"].includes(url.protocol);
  } catch {
    return false;
  }
}

export function NextEditorBridge() {
  useEffect(() => {
    if (window.parent === window) return;

    const overlay = document.createElement("div");
    overlay.dataset.nextEditorOverlay = "true";
    Object.assign(overlay.style, {
      position: "fixed",
      zIndex: "2147483647",
      pointerEvents: "none",
      border: "2px solid #6c63ff",
      borderRadius: "3px",
      background: "rgba(108, 99, 255, 0.08)",
      display: "none",
      boxSizing: "border-box",
    });
    document.body.appendChild(overlay);

    let enabled = false;
    let parentOrigin = "";
    let target = null;
    let drag = null;
    const send = (message) => {
      const origins = parentOrigin ? [parentOrigin] : message.type === "NEXT_EDITOR_READY" ? EDITOR_ORIGINS : [];
      for (const origin of origins) window.parent.postMessage(message, origin);
    };
    const moveOverlay = (element) => {
      const rect = element.getBoundingClientRect();
      Object.assign(overlay.style, {
        display: "block",
        left: rect.left + "px",
        top: rect.top + "px",
        width: rect.width + "px",
        height: rect.height + "px",
      });
    };
    const select = (element) => {
      target = element;
      moveOverlay(element);
      const computed = getComputedStyle(element);
      const selector = selectorFor(element);
      send({
        type: "NEXT_EDITOR_SELECTION",
        selection: {
          selector,
          tag: element.tagName.toLowerCase(),
          text: (element.innerText || element.getAttribute("aria-label") || "").trim().slice(0, 500),
          editableText: editableTextFor(element),
          attributes: Object.fromEntries(ATTRIBUTES.filter((name) => element.hasAttribute(name)).map((name) => [name, element.getAttribute(name)])),
          computed: Object.fromEntries(PROPERTIES.filter((key) => key !== "translate").map((key) => [key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), computed.getPropertyValue(key)])),
        },
      });
    };
    const onMessage = (event) => {
      if (event.source !== window.parent || !EDITOR_ORIGINS.includes(event.origin) || !event.data) return;
      parentOrigin = event.origin;
      if (event.data.type === "NEXT_EDITOR_MODE") {
        enabled = Boolean(event.data.enabled);
        document.documentElement.style.cursor = enabled ? "crosshair" : "";
        overlay.style.display = "none";
      }
      if (event.data.type === "NEXT_EDITOR_UPDATE" && typeof event.data.selector === "string") {
        const element = document.querySelector(event.data.selector);
        if (!element || !event.data.style) return;
        for (const [property, value] of Object.entries(event.data.style)) {
          if (PROPERTIES.includes(property) && typeof value === "string") element.style.setProperty(property, value, "important");
        }
        if (element === target) moveOverlay(element);
      }
      if (event.data.type === "NEXT_EDITOR_UPDATE_TEXT" && typeof event.data.selector === "string" && typeof event.data.text === "string") {
        const element = document.querySelector(event.data.selector);
        if (!element) return;
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        let node;
        while ((node = walker.nextNode())) {
          if (node.nodeValue?.trim()) textNodes.push(node);
        }
        if (textNodes.length !== 1) return;
        const current = textNodes[0].nodeValue || "";
        const leading = current.match(/^\s*/)?.[0] || "";
        const trailing = current.match(/\s*$/)?.[0] || "";
        textNodes[0].nodeValue = leading + event.data.text + trailing;
        if (element === target) moveOverlay(element);
      }
      if (event.data.type === "NEXT_EDITOR_UPDATE_ATTRIBUTE" && typeof event.data.selector === "string" && typeof event.data.name === "string" && typeof event.data.value === "string") {
        const element = document.querySelector(event.data.selector);
        if (!element || !ATTRIBUTES.includes(event.data.name) || !isSafeAttributeValue(event.data.name, event.data.value)) return;
        element.setAttribute(event.data.name, event.data.value);
      }
    };
    const onPointerMove = (event) => {
      if (!enabled) return;
      if (drag && target) {
        const dx = drag.baseX + Math.round(event.clientX - drag.x);
        const dy = drag.baseY + Math.round(event.clientY - drag.y);
        target.style.setProperty("translate", dx + "px " + dy + "px", "important");
        moveOverlay(target);
        return;
      }
      const element = document.elementFromPoint(event.clientX, event.clientY);
      if (element && element !== overlay && !overlay.contains(element)) moveOverlay(element);
    };
    const onPointerDown = (event) => {
      if (!enabled) return;
      const element = document.elementFromPoint(event.clientX, event.clientY);
      if (!element || element === overlay || overlay.contains(element)) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      select(element);
      const computedTranslate = getComputedStyle(element).translate;
      let baseX = 0;
      let baseY = 0;
      if (computedTranslate && computedTranslate !== "none") {
        const parts = computedTranslate.trim().split(/\s+/);
        baseX = Number.parseFloat(parts[0]) || 0;
        baseY = Number.parseFloat(parts[1]) || 0;
      }
      drag = { x: event.clientX, y: event.clientY, baseX, baseY };
    };
    const onPointerUp = () => {
      if (drag && target) {
        const translate = getComputedStyle(target).translate;
        if (translate && translate !== "none") {
          send({ type: "NEXT_EDITOR_STYLE_CHANGED", selector: selectorFor(target), style: { translate } });
        }
      }
      drag = null;
    };
    const onScroll = () => target && moveOverlay(target);

    window.addEventListener("message", onMessage);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("scroll", onScroll, true);
    send({ type: "NEXT_EDITOR_READY" });
    const readyTimer = window.setTimeout(() => send({ type: "NEXT_EDITOR_READY" }), 300);
    return () => {
      window.clearTimeout(readyTimer);
      window.removeEventListener("message", onMessage);
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("scroll", onScroll, true);
      overlay.remove();
      document.documentElement.style.cursor = "";
    };
  }, []);

  return null;
}
