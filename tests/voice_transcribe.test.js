// The Transcribe button must attach to a real WhatsApp voice row, where
// data-id lives on a descendant of div[role="row"], not on the row itself.
// Uses only Node built-ins.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("data/js/95-voice-transcribe.js", "utf8");
const html = fs.readFileSync("tests/fixtures/voice-row.html", "utf8");

class El {
  constructor(tag) {
    this.tagName = String(tag || "div").toUpperCase();
    this.attrs = {};
    this.children = [];
    this.parent = null;
    this.disabled = false;
    this.type = "";
    this._text = "";
  }

  get className() {
    return this.attrs.class || "";
  }

  set className(value) {
    this.attrs.class = String(value);
  }

  get classList() {
    const el = this;
    return {
      contains(name) {
        return el.className.split(/\s+/).includes(name);
      },
    };
  }

  get textContent() {
    return this._text;
  }

  set textContent(value) {
    this._text = String(value);
  }

  get firstElementChild() {
    return this.children[0] || null;
  }

  get nextElementSibling() {
    if (!this.parent) return null;
    const index = this.parent.children.indexOf(this);
    return this.parent.children[index + 1] || null;
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }

  appendChild(child) {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) {
      this.children.splice(index, 1);
      child.parent = null;
    }
  }

  remove() {
    if (this.parent) this.parent.removeChild(this);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (matches(child, selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  addEventListener() {}
}

function matches(el, selector) {
  if (selector.startsWith("#")) return el.getAttribute("id") === selector.slice(1);
  if (selector.startsWith(".")) return el.classList.contains(selector.slice(1));
  const quoted = selector.match(/^\[([^\s=\]]+)="([^"]*)"\]$/);
  if (quoted) return el.getAttribute(quoted[1]) === quoted[2];
  const bare = selector.match(/^\[([^\s=\]]+)\]$/);
  if (bare) return el.getAttribute(bare[1]) !== null;
  return el.tagName === selector.toUpperCase();
}

function parseHtml(html) {
  const root = new El("div");
  const stack = [root];
  const re = /<\/([a-zA-Z0-9]+)>|<([a-zA-Z0-9]+)([^>]*?)(\/?)>|[ \t\r\n]+/g;
  let match;
  while ((match = re.exec(html))) {
    if (match[1]) {
      const tag = match[1].toUpperCase();
      while (stack.length > 1 && stack[stack.length - 1].tagName !== tag) stack.pop();
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (!match[2]) continue;
    const el = new El(match[2]);
    const attrs = match[3] || "";
    const attrRe = /([:@a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
    let attr;
    while ((attr = attrRe.exec(attrs))) {
      el.setAttribute(attr[1], attr[2] === undefined ? "" : attr[2]);
    }
    stack[stack.length - 1].appendChild(el);
    if (!match[4]) stack.push(el);
  }
  return root;
}

const parsed = parseHtml(html);
const body = new El("body");
const head = new El("head");
for (const child of parsed.children) body.appendChild(child);

const timers = [];
const context = {
  window: {
    __karereVoice: { enabled: true, label: "Transcribe" },
    addEventListener() {},
  },
  document: {
    head,
    body,
    documentElement: new El("html"),
    getElementById(id) {
      const all = body.querySelectorAll(`[id="${id}"]`).concat(head.querySelectorAll(`[id="${id}"]`));
      return all[0] || null;
    },
    createElement(tag) {
      return new El(tag);
    },
    querySelector(selector) {
      return body.querySelector(selector);
    },
    querySelectorAll(selector) {
      return body.querySelectorAll(selector);
    },
  },
  MutationObserver: class {
    observe() {}
    disconnect() {}
  },
  setTimeout(callback) {
    timers.push(callback);
    return timers.length;
  },
};
vm.createContext(context);
vm.runInContext(source, context, { filename: "95-voice-transcribe.js" });
for (const callback of timers) callback();

const voice = body.querySelector("#voice");
const host = voice.children[voice.children.length - 1];
assert.equal(host.className, "karere-voice");
assert.equal(host.getAttribute("data-karere-id"), "AC12SYNTH0000000000000000000000");
assert.equal(host.querySelector("button").textContent, "Transcribe");
assert.equal(
  voice.querySelectorAll(".karere-voice").length,
  1,
  "the quoted message's data-id must not grow a second button",
);

const legacy = body.querySelector("#legacy");
assert.equal(legacy.children[legacy.children.length - 1].getAttribute("data-karere-id"), "LEGACYHASH000000000000000000000");

const text = body.querySelector("#text");
assert.equal(text.querySelector(".karere-voice"), null);

console.log("voice_transcribe.test.js ok");
