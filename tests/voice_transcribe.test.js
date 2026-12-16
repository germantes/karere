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

  addEventListener(type, fn) {
    this._on = this._on || {};
    (this._on[type] = this._on[type] || []).push(fn);
  }

  dispatch(type) {
    const list = (this._on && this._on[type]) || [];
    for (const fn of list) fn({ preventDefault() {}, stopPropagation() {} });
  }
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

function duckBlob() {
  return { size: 8, type: "audio/ogg", slice() { return this; } };
}

function makeClock() {
  const queue = [];
  let now = 0;
  return {
    schedule(fn, ms) {
      queue.push({ at: now + (ms || 0), fn });
      queue.sort((a, b) => a.at - b.at);
      return queue.length;
    },
    async drain() {
      for (let n = 0; n < 100; n++) {
        for (let m = 0; m < 20; m++) await Promise.resolve();
        if (!queue.length) {
          for (let m = 0; m < 20; m++) await Promise.resolve();
          if (!queue.length) return;
        } else {
          const item = queue.shift();
          now = item.at;
          item.fn();
        }
      }
    },
  };
}

// Click path: a fresh page so the script's install guard does not skip it.
async function clickVoice(setup) {
  const parsed = parseHtml(html);
  const body = new El("body");
  const head = new El("head");
  for (const child of parsed.children) body.appendChild(child);
  const clock = makeClock();
  const sent = [];
  const errors = [];
  const modules = setup.modules || {};
  const messages = setup.messages || [];
  if (typeof setup.bind === "function") setup.bind(clock);
  const context = {
    window: {
      __karereVoice: {
        enabled: true,
        label: "Transcribe",
        noAudio: "Couldn't read this voice message.",
        viewOnce: "view-once",
        notVoice: "not-voice",
        tooBig: "too-big",
        notFound: "not-found",
      },
      karere_send(name, json) {
        sent.push({ name, payload: JSON.parse(json) });
      },
      importNamespace(name) {
        if (name === "WAWebMsgCollection") {
          return {
            MsgCollection: {
              getModelsArray() {
                return messages;
              },
              get(id) {
                return messages.find((message) => message.id && message.id.id === id) || null;
              },
            },
          };
        }
        return Object.prototype.hasOwnProperty.call(modules, name) ? modules[name] : null;
      },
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
    FileReader: class {
      readAsDataURL(blob) {
        this.result = "data:" + (blob.type || "application/octet-stream") + ";base64,QQ==";
        Promise.resolve().then(() => {
          if (this.onload) this.onload();
        });
      }
    },
    Promise,
    console: {
      error(msg) {
        errors.push(String(msg));
      },
    },
    setTimeout: clock.schedule,
    Blob: class Blob {
      constructor(parts, opts) {
        this.size = parts && parts[0] && parts[0].byteLength ? parts[0].byteLength : 1;
        this.type = (opts && opts.type) || "";
      }
      slice() {
        return this;
      }
    },
  };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: "95-voice-transcribe.js" });
  await clock.drain();
  const voice = body.querySelector("#voice");
  const host = voice.children[voice.children.length - 1];
  host.querySelector("button").dispatch("click");
  await clock.drain();
  const note = host.querySelector(".karere-voice-text");
  return { sent, errors, text: note ? note.textContent : "" };
}

(async () => {
  const blob = duckBlob();

  // Bytes only on mediaObject.mediaBlob (not mediaData.mediaBlob).
  {
    const result = await clickVoice({
      messages: [{
        id: { id: "AC12SYNTH0000000000000000000000" },
        type: "ptt",
        mimetype: "audio/ogg",
        mediaObject: { mediaBlob: blob },
      }],
    });
    assert.equal(result.sent.length, 1);
    assert.equal(result.sent[0].name, "TranscribeVoice");
    assert.equal(result.sent[0].payload.mime, "audio/ogg");
    assert.equal(result.sent[0].payload.audio_base64, "QQ==");
    assert.equal(result.errors.length, 0);
  }

  // Bytes only in the in-memory cache, keyed by filehash.
  {
    let lookedUp = "";
    const result = await clickVoice({
      messages: [{
        id: { id: "AC12SYNTH0000000000000000000000" },
        type: "ptt",
        mediaData: { filehash: "HASH_NOT_LOGGED" },
      }],
      modules: {
        WAWebMediaInMemoryBlobCache: {
          get(filehash) {
            lookedUp = filehash;
            return blob;
          },
        },
      },
    });
    assert.equal(lookedUp, "HASH_NOT_LOGGED");
    assert.equal(result.sent.length, 1);
    assert.equal(result.errors.length, 0);
  }

  // downloadMedia resolves before the bytes exist; a later retry sees them.
  {
    const message = {
      id: { id: "AC12SYNTH0000000000000000000000" },
      type: "ptt",
      mimetype: "audio/ogg",
      mediaData: { filehash: "later" },
    };
    const result = await clickVoice({
      messages: [message],
      bind(clock) {
        message.downloadMedia = function () {
          clock.schedule(() => {
            this.mediaObject = { mediaBlob: blob };
          }, 400);
          return Promise.resolve();
        };
      },
    });
    assert.equal(result.sent.length, 1, "blob that appears during the retry window");
    assert.equal(result.errors.length, 0);
  }

  // forceToBlob returns a wrapped decrypted blob, not a Blob instance.
  {
    const result = await clickVoice({
      messages: [{
        id: { id: "AC12SYNTH0000000000000000000000" },
        type: "ptt",
        mimetype: "audio/ogg",
        mediaObject: {
          mediaBlob: {
            forceToBlob() {
              return { decrypted: { blob } };
            },
          },
        },
      }],
    });
    assert.equal(result.sent.length, 1);
    assert.equal(result.sent[0].payload.audio_base64, "QQ==");
  }

  // Nothing readable: a console error with flags only, no id, hash, or key.
  {
    const result = await clickVoice({
      messages: [{
        id: { id: "AC12SYNTH0000000000000000000000" },
        type: "ptt",
        mediaData: { filehash: "SECRET_HASH", mediaKey: "SECRET_KEY", directPath: "/SECRET_PATH" },
      }],
    });
    assert.equal(result.sent.length, 0);
    assert.equal(result.text, "Couldn't read this voice message.");
    assert.equal(result.errors.length, 1);
    const line = result.errors[0];
    assert.match(line, /stage=/);
    assert.match(line, /mediaObject=no/);
    assert.match(line, /mediaData=no/);
    assert.match(line, /downloadMedia=no/);
    assert.match(line, /cache=no/);
    assert.equal(line.includes("SECRET_HASH"), false);
    assert.equal(line.includes("SECRET_KEY"), false);
    assert.equal(line.includes("SECRET_PATH"), false);
    assert.equal(line.includes("AC12SYNTH"), false);
  }

  // View-once is refused before downloadMedia runs.
  {
    let downloaded = false;
    const result = await clickVoice({
      messages: [{
        id: { id: "AC12SYNTH0000000000000000000000" },
        type: "ptt",
        isViewOnce: true,
        mediaObject: { mediaBlob: blob },
        downloadMedia() {
          downloaded = true;
          return Promise.resolve();
        },
      }],
    });
    assert.equal(downloaded, false);
    assert.equal(result.sent.length, 0);
    assert.equal(result.text, "view-once");
  }

  console.log("voice_transcribe.test.js ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
