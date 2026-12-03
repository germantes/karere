// Narrow-layout archived chats: opening the list or a chat must not re-enter
// showchatWindow() forever, and Back must return to the list it came from.
// Node built-ins only, same as the other injected-script tests.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("data/js-deferred/mobile_responsive.js", "utf8");

function createDom() {
  let uid = 0;
  const listeners = { document: {}, window: {} };

  class Style {
    constructor() { this._ = Object.create(null); }
    getPropertyValue(name) { return this._[name] || ""; }
  }
  // style.transform = "..." and style.display reads.
  const styleHandler = {
    get(target, prop) {
      if (prop === "_" || prop === "getPropertyValue") {
        if (prop === "_") return target._;
        return (name) => target._[name] || "";
      }
      return target._[prop] || "";
    },
    set(target, prop, value) {
      target._[prop] = String(value);
      return true;
    },
  };

  class El {
    constructor(tag) {
      this.tagName = String(tag || "div").toUpperCase();
      this.nodeType = 1;
      this.children = [];
      this.parentElement = null;
      this.parentNode = null;
      this.attrs = Object.create(null);
      this.style = new Proxy(new Style(), styleHandler);
      this.classList = {
        _c: new Set(),
        add: (c) => this.classList._c.add(c),
        remove: (c) => this.classList._c.delete(c),
        toggle: (c, on) => (on ? this.classList._c.add(c) : this.classList._c.delete(c)),
        contains: (c) => this.classList._c.has(c),
      };
      this._listeners = Object.create(null);
      this.id = "";
      this.className = "";
      this.textContent = "";
      this._html = "";
      this.ownerDocument = null;
    }
    get childNodes() { return this.children; }
    get firstChild() { return this.children[0] || null; }
    get firstElementChild() { return this.children.find((n) => n.nodeType === 1) || null; }
    setAttribute(name, value) {
      this.attrs[name] = String(value);
      if (name === "id") this.id = String(value);
      if (name === "class") this.className = String(value);
    }
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; }
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name); }
    addEventListener(type, fn) {
      (this._listeners[type] || (this._listeners[type] = [])).push(fn);
    }
    dispatch(type) {
      const event = { target: this, preventDefault() {}, stopPropagation() {} };
      for (const fn of this._listeners[type] || []) fn(event);
      return event;
    }
    append(...nodes) { for (const n of nodes) this._attach(n); }
    appendChild(n) { this._attach(n); return n; }
    prepend(n) { this._attach(n, true); }
    replaceChildren() { for (const c of this.children) { c.parentElement = null; c.parentNode = null; } this.children = []; }
    remove() {
      const p = this.parentElement;
      if (!p) return;
      p.children = p.children.filter((c) => c !== this);
      this.parentElement = null;
      this.parentNode = null;
    }
    _attach(n, front) {
      if (n.parentElement) n.remove();
      n.parentElement = this;
      n.parentNode = this;
      front ? this.children.unshift(n) : this.children.push(n);
    }
    set innerHTML(html) {
      this._html = html;
      this.children = [];
      const re = /<([a-zA-Z0-9]+)([^>]*)>/g;
      let match;
      const created = [];
      while ((match = re.exec(html))) {
        const child = new El(match[1]);
        child.ownerDocument = this.ownerDocument;
        const id = /id=['"]([^'"]+)['"]/.exec(match[2]);
        if (id) child.setAttribute("id", id[1]);
        const role = /role=['"]([^'"]+)['"]/.exec(match[2]);
        if (role) child.setAttribute("role", role[1]);
        const icon = /data-icon=['"]([^'"]+)['"]/.exec(match[2]);
        if (icon) child.setAttribute("data-icon", icon[1]);
        created.push(child);
      }
      // Nest by a trivial stack using the source order only as siblings of this node
      // except an id'd span stays findable: attach all as descendants in order,
      // each inside the previous element so querySelector walks them.
      let parent = this;
      for (const child of created) {
        parent._attach(child);
        parent = child;
      }
    }
    get innerHTML() { return this._html; }
    contains(node) {
      let n = node;
      while (n) {
        if (n === this) return true;
        n = n.parentElement;
      }
      return false;
    }
    closest(sel) {
      let n = this;
      while (n) {
        if (n.nodeType === 1 && matches(n, sel)) return n;
        n = n.parentElement;
      }
      return null;
    }
    querySelector(sel) { return queryAll(this, sel)[0] || null; }
    querySelectorAll(sel) { return queryAll(this, sel); }
    get isContentEditable() { return this.attrs.contenteditable === "true"; }
    set contentEditable(v) { this.attrs.contenteditable = v ? "true" : "false"; }
    focus() {
      if (this.ownerDocument) this.ownerDocument.activeElement = this;
      if (this._onFocus) this._onFocus();
    }
    blur() {
      if (this._onBlur) this._onBlur();
    }
  }

  function matches(el, sel) {
    sel = sel.trim();
    if (!sel) return false;
    if (sel.includes(",")) return sel.split(",").some((part) => matches(el, part.trim()));
    const simple = sel.split(/\s+/);
    if (simple.length !== 1) return false;
    return matchSimple(el, simple[0]);
  }
  function matchSimple(el, sel) {
    if (sel === "*") return true;
    const id = sel.match(/#([a-zA-Z0-9_-]+)/);
    const classes = [...sel.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    const attrs = [...sel.matchAll(/\[([^\]]+)\]/g)];
    const tag = sel.match(/^([a-zA-Z0-9-]+)/);
    if (!tag && !id && classes.length === 0 && attrs.length === 0) return false;
    if (tag && el.tagName.toLowerCase() !== tag[1].toLowerCase()) return false;
    if (id && el.id !== id[1]) return false;
    for (const c of classes) {
      const name = c[1];
      if (!(el.className.split(/\s+/).includes(name) || el.classList._c.has(name))) return false;
    }
    for (const a of attrs) {
      if (!matchAttr(el, `[${a[1]}]`)) return false;
    }
    return true;
  }
  function matchAttr(el, expr) {
    const parts = expr.match(/\[([^\]]+)\]/g) || [expr];
    return parts.every((part) => {
      const body = part.slice(1, -1);
      const eq = body.match(/^([^=]+)=["']?([^"']+)["']?$/);
      if (!eq) return el.hasAttribute(body);
      return el.getAttribute(eq[1]) === eq[2];
    });
  }
  function queryAll(root, selector) {
    const groups = selector.split(",").map((s) => s.trim()).filter(Boolean);
    const out = [];
    for (const group of groups) {
      const steps = group.split(/\s+/);
      let level = [root];
      for (const step of steps) {
        const next = [];
        const walk = (el) => {
          for (const child of el.children || []) {
            if (child.nodeType === 1 && matchSimple(child, step)) next.push(child);
            walk(child);
          }
        };
        for (const el of level) walk(el);
        level = next;
      }
      for (const el of level) if (!out.includes(el)) out.push(el);
    }
    return out;
  }

  const doc = new El("document");
  doc.nodeType = 9;
  const html = new El("html");
  const head = new El("head");
  const body = new El("body");
  doc.ownerDocument = doc;
  html.ownerDocument = doc;
  head.ownerDocument = doc;
  body.ownerDocument = doc;
  doc.append(html);
  html.append(head, body);
  doc.activeElement = body;
  doc.documentElement = html;
  doc.head = head;
  doc.body = body;
  doc.createElement = (tag) => {
    const el = new El(tag);
    el.ownerDocument = doc;
    return el;
  };
  doc.getElementById = (id) => {
    const walk = (el) => {
      if (el.id === id) return el;
      for (const c of el.children) {
        const found = walk(c);
        if (found) return found;
      }
      return null;
    };
    return walk(doc);
  };
  doc.getElementsByTagName = (tag) => {
    const want = tag.toLowerCase();
    const acc = [];
    const walk = (el) => {
      if (el.tagName && el.tagName.toLowerCase() === want) acc.push(el);
      for (const c of el.children) walk(c);
    };
    walk(doc);
    return acc;
  };
  doc.querySelector = (sel) => queryAll(doc, sel)[0] || null;
  doc.querySelectorAll = (sel) => queryAll(doc, sel);
  doc.addEventListener = (type, fn, capture) => {
    (listeners.document[type] || (listeners.document[type] = [])).push({ fn, capture });
  };
  doc.createRange = () => ({});

  function el(tag, attrs, parent) {
    const node = doc.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (parent) parent.append(node);
    return node;
  }

  const app = el("div", { id: "app" }, body);
  const two = el("div", null, app);
  two.className = "two";
  el("div", null, two);
  el("div", null, two);
  const unk = el("div", null, two);
  el("div", null, unk);
  const overlay = el("div", null, two);
  const panel = el("div", null, overlay);
  el("div", null, overlay);
  const chatList = el("div", null, two);
  const listHeader = el("header", null, chatList);
  const listHeaderInner = el("header", null, listHeader);
  el("div", null, listHeaderInner);
  const pane = el("div", { id: "pane-side" }, chatList);
  const archivedBtn = el("button", { "aria-label": "Archived " }, pane);
  el("span", { "data-icon": "archived" }, archivedBtn).textContent = "Archived";
  const grid = el("div", { role: "grid", "aria-label": "Chat list" }, pane);
  const row = el("div", { role: "row", id: "chat-row" }, grid);
  el("div", { role: "gridcell" }, row);
  const chatWindow = el("div", null, two);
  el("div", null, two);
  el("div", null, two);
  listHeader.style._.display = "none";

  const sandbox = {
    console,
    document: doc,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    Notification: { requestPermission() { return Promise.resolve("granted"); } },
    navigator: { maxTouchPoints: 0 },
    HTMLMediaElement: { prototype: { play() {} } },
    Audio: function Audio() { return { addEventListener() {}, currentSrc: "", src: "" }; },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe() {}
      disconnect() {}
    },
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    requestAnimationFrame(fn) { sandbox._rafs.push(fn); return sandbox._rafs.length; },
    setTimeout(fn, delay) {
      if (typeof fn === "function" && (!delay || delay < 1)) fn();
      return 0;
    },
    setInterval() { return 0; },
    clearInterval() {},
    clearTimeout() {},
    getSelection: () => ({ rangeCount: 0, toString: () => "" }),
    event: null,
    _rafs: [],
    _listeners: listeners,
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = (type, fn, capture) => {
    (listeners.window[type] || (listeners.window[type] = [])).push({ fn, capture });
  };
  sandbox.Audio.prototype = sandbox.Audio.prototype || {};
  doc.defaultView = sandbox;

  vm.runInNewContext(source, sandbox, { filename: "mobile_responsive.js" });

  function fire(target, type) {
    sandbox.event = { target, preventDefault() {}, stopPropagation() {} };
    const list = (type === "mousedown" ? listeners.document.mousedown : listeners.window.click) || [];
    for (const entry of list) entry.fn(sandbox.event);
    for (const fn of target._listeners[type] || []) fn(sandbox.event);
  }
  function flushRaf() {
    const queued = sandbox._rafs.splice(0);
    for (const fn of queued) fn();
  }

  return { sandbox, doc, pane, panel, grid, chatList, chatWindow, archivedBtn, row, fire, flushRaf, el, listeners };
}

const calls = { show: 0 };
function countShow(sandbox) {
  const orig = sandbox.showchatWindow;
  sandbox.showchatWindow = function () {
    calls.show++;
    if (calls.show > 30) throw new Error("showchatWindow re-entered without bound");
    return orig.apply(this, arguments);
  };
}

// Archived control, outside the conversation grid: do not slide the list away.
{
  calls.show = 0;
  const ctx = createDom();
  countShow(ctx.sandbox);
  ctx.fire(ctx.archivedBtn, "mousedown");
  ctx.fire(ctx.archivedBtn, "click");
  ctx.flushRaf();
  assert.equal(calls.show, 0, "archived control must not open a chat");
  assert.notEqual(ctx.chatList.style._.transform, "translateX(-100%)");
}

// Same control rendered inside the grid (archive icon on the button).
{
  calls.show = 0;
  const ctx = createDom();
  countShow(ctx.sandbox);
  ctx.grid.prepend(ctx.archivedBtn);
  ctx.fire(ctx.archivedBtn, "mousedown");
  ctx.fire(ctx.archivedBtn, "click");
  ctx.flushRaf();
  assert.equal(calls.show, 0, "in-grid archived control must not open a chat");
  assert.notEqual(ctx.chatList.style._.transform, "translateX(-100%)");
}

// A normal chat row still opens, once per click plus the mousedown frame.
{
  calls.show = 0;
  const ctx = createDom();
  countShow(ctx.sandbox);
  ctx.fire(ctx.row, "mousedown");
  ctx.fire(ctx.row, "click");
  ctx.flushRaf();
  assert.equal(calls.show, 2, "a conversation row still opens the chat");
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)");
  assert.equal(ctx.sandbox.karereChatOpenedFromArchived, false);
}

// Archived chat in the left overlay: composer refocus must not loop, and Back
// returns to that overlay rather than leaving it display:none.
{
  calls.show = 0;
  const ctx = createDom();
  countShow(ctx.sandbox);
  const archivedRow = ctx.el("div", { role: "row", id: "archived-row" }, null);
  const grid = ctx.el("div", { role: "grid" }, ctx.panel);
  grid.append(archivedRow);
  const header = ctx.el("header", null, ctx.panel);
  ctx.panel.prepend(header);
  const main = ctx.el("div", { id: "main" }, ctx.chatWindow);
  const convHeader = ctx.el("header", null, main);
  const composer = ctx.el("div", null, main);
  composer.contentEditable = "true";
  composer._onBlur = () => composer.focus();
  composer._onFocus = () => {
    const focusin = (ctx.listeners.document.focusin || []).map((e) => e.fn);
    const event = { target: composer };
    for (const fn of focusin) fn(event);
  };
  ctx.doc.activeElement = composer;
  ctx.sandbox.lastClickEl = archivedRow;
  ctx.sandbox.lastFocusEl = composer;
  ctx.fire(archivedRow, "mousedown");
  ctx.fire(archivedRow, "click");
  ctx.flushRaf();
  composer.focus();
  assert.ok(calls.show >= 1 && calls.show <= 4, `archived chat opened ${calls.show} times`);
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)");
  assert.equal(ctx.panel.style._.display, "none");
  assert.equal(ctx.chatWindow.style._.position, "fixed");
  assert.equal(ctx.chatWindow.style._.left, "0");
  assert.equal(ctx.chatWindow.style._.width, "100%");
  assert.equal(ctx.panel.parentElement.style._.visibility, "hidden");
  assert.equal(ctx.sandbox.karereChatOpenedFromArchived, true);
  ctx.sandbox.showchatlist();
  assert.equal(ctx.chatList.style._.transform, "translateX(0)");
  assert.equal(ctx.panel.style._.display, "");
  assert.equal(ctx.sandbox.karereChatOpenedFromArchived, false);
  // The conversation header can take the chat back button; absence of #main
  // must not throw while the list is being restored.
  assert.doesNotThrow(() => ctx.sandbox.addBackButtonToChatView());
  void convHeader;
}

// Overlay with no native back control gets one, and it leaves the archived list.
{
  calls.show = 0;
  const ctx = createDom();
  const grid = ctx.el("div", { role: "grid" }, ctx.panel);
  const header = ctx.el("header", null, ctx.panel);
  ctx.panel.prepend(header);
  void grid;
  ctx.sandbox.karereEnsureArchivedBack();
  const back = ctx.doc.getElementById("karere_archived_back");
  assert.ok(back, "archived overlay without a back control gets one");
  back.dispatch("click");
  assert.equal(ctx.panel.style._.display, "none");
  assert.equal(ctx.chatList.style._.transform, "translateX(0)");
  // A second pass must not stack buttons.
  ctx.panel.style._.display = "";
  ctx.sandbox.karereArchivedBackAttempts = 0;
  header.append(back);
  ctx.sandbox.karereEnsureArchivedBack();
  assert.equal(ctx.doc.querySelectorAll("#karere_archived_back").length, 1);
}

// A header that drops the injected chat back button must not be fought forever.
{
  const ctx = createDom();
  const main = ctx.el("div", { id: "main" }, ctx.chatWindow);
  const header = ctx.el("header", null, main);
  const realPrepend = header.prepend.bind(header);
  header.prepend = (node) => {
    realPrepend(node);
    node.remove();
  };
  ctx.chatList.style._.transform = "translateX(-100%)";
  for (let i = 0; i < 20; i++) ctx.sandbox.backupBackButton();
  assert.ok(ctx.sandbox.karereBackButtonAttempts <= 5);
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)");
}

// Archivados is full-bleed: the nav rail stays hidden and the pane is not the
// 85% Settings width. A populated #main must not slide over the list.
{
  calls.show = 0;
  const ctx = createDom();
  countShow(ctx.sandbox);
  const rail = ctx.doc.querySelector("header");
  rail.style._.display = "block";
  const main = ctx.el("div", { id: "main" }, ctx.chatWindow);
  const convHeader = ctx.el("header", null, main);
  const composer = ctx.el("div", null, main);
  composer.contentEditable = "true";
  composer._onBlur = () => composer.focus();
  composer._onFocus = () => {
    for (const entry of ctx.listeners.document.focusin || []) entry.fn({ target: composer });
  };
  ctx.doc.activeElement = composer;
  ctx.fire(ctx.archivedBtn, "mousedown");
  ctx.fire(ctx.archivedBtn, "click");
  composer.focus();
  assert.equal(calls.show, 0, "opening Archivados must not reveal the chat behind it");
  assert.equal(ctx.chatList.style._.transform, "translateX(0)");
  assert.equal(ctx.sandbox.karereArchivedListActive, true);
  assert.equal(rail.style._.display, "none");
  assert.equal(ctx.panel.style._.width, "100%");
  assert.equal(ctx.panel.style._.minWidth, "100%");
  assert.equal(ctx.panel.style._.maxWidth, "100%");
  // The left-panel observer used to open the Settings rail. It must not.
  rail.style._.display = "none";
  ctx.panel.style._.minWidth = "85%";
  ctx.sandbox.karereOnLeftPanelMutation();
  assert.equal(rail.style._.display, "none");
  assert.equal(ctx.panel.style._.minWidth, "100%");
  assert.notEqual(ctx.panel.style._.maxWidth, "85%");
  void convHeader;
}

// Back from an archived chat returns to that list, not to some earlier chat,
// and Back from the list returns to the main list without opening #main.
{
  calls.show = 0;
  const ctx = createDom();
  countShow(ctx.sandbox);
  const grid = ctx.el("div", { role: "grid" }, ctx.panel);
  const row = ctx.el("div", { role: "row", id: "roomies" }, grid);
  ctx.el("div", { role: "gridcell" }, row);
  const main = ctx.el("div", { id: "main" }, ctx.chatWindow);
  ctx.el("header", null, main);
  ctx.sandbox.karereArchivedListActive = true;
  ctx.fire(row, "mousedown");
  ctx.fire(row, "click");
  ctx.flushRaf();
  assert.ok(calls.show >= 1);
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)");
  assert.equal(ctx.sandbox.karereArchivedListActive, false);
  const opened = calls.show;
  ctx.sandbox.showchatlist();
  assert.equal(calls.show, opened, "Back must not open another chat");
  assert.equal(ctx.chatList.style._.transform, "translateX(0)");
  assert.equal(ctx.sandbox.karereArchivedListActive, true);
  assert.equal(ctx.panel.style._.minWidth, "100%");
  assert.equal(ctx.doc.querySelector("header").style._.display, "none");
  const back = ctx.el("button", { "aria-label": "Back" }, ctx.panel.querySelector("header") || ctx.el("header", null, ctx.panel));
  ctx.fire(back, "click");
  assert.equal(ctx.sandbox.karereArchivedListActive, false);
  assert.equal(ctx.sandbox.karereSuppressChatOpen, true);
  ctx.sandbox.showchatWindow();
  assert.equal(ctx.chatList.style._.transform, "translateX(0)");
  assert.equal(ctx.chatWindow.style._.position, "");
}

// WhatsApp replaces #main after the row click, often on a later turn, and
// re-renders the row as selected. Neither may slide the list back over the chat.
function swapMain(ctx) {
  const old = ctx.doc.getElementById("main");
  if (old) old.remove();
  ctx.sandbox.backupBackButton();
  ctx.sandbox.karereOnLeftPanelMutation();
  const main = ctx.el("div", { id: "main" }, ctx.chatWindow);
  const header = ctx.el("header", null, main);
  ctx.el("span", null, header).textContent = "opened";
  ctx.sandbox.backupBackButton();
  ctx.sandbox.karereOnLeftPanelMutation();
  return main;
}

{
  calls.show = 0;
  const ctx = createDom();
  countShow(ctx.sandbox);
  const stale = ctx.el("div", { id: "main" }, ctx.chatWindow);
  ctx.el("header", null, stale);
  ctx.fire(ctx.archivedBtn, "click");
  assert.equal(ctx.chatList.style._.transform, "translateX(0)");
  const grid = ctx.panel.querySelector('[role="grid"]') || ctx.el("div", { role: "grid" }, ctx.panel);
  const row = ctx.el("div", { role: "row", id: "lc" }, grid);
  const cell = ctx.el("div", { role: "gridcell" }, row);
  cell.setAttribute("aria-selected", "false");
  ctx.fire(row, "mousedown");
  cell.setAttribute("aria-selected", "true");
  ctx.sandbox.karereOnLeftPanelMutation();
  ctx.fire(row, "click");
  ctx.flushRaf();
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)", "archived row click must slide the chat in");
  assert.equal(ctx.chatWindow.style._.left, "0");
  assert.equal(ctx.chatWindow.style._.position, "fixed");
  assert.equal(ctx.panel.parentElement.style._.visibility, "hidden");
  swapMain(ctx);
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)", "#main swap must not restore the archived list");
  assert.equal(ctx.chatWindow.style._.position, "fixed");
  assert.equal(ctx.panel.style._.display, "none");
  ctx.sandbox.showchatlist();
  assert.equal(ctx.chatList.style._.transform, "translateX(0)");
  assert.equal(ctx.sandbox.karereArchivedListActive, true);
  assert.equal(ctx.doc.querySelector("header").style._.display, "none");
}

{
  calls.show = 0;
  const ctx = createDom();
  countShow(ctx.sandbox);
  ctx.fire(ctx.row, "mousedown");
  ctx.fire(ctx.row, "click");
  ctx.flushRaf();
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)", "a main-list chat must still open");
  swapMain(ctx);
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)", "#main swap must not restore the main list");
  ctx.sandbox.showchatlist();
  assert.equal(ctx.chatList.style._.transform, "translateX(0)");
  assert.equal(ctx.sandbox.karereArchivedListActive, false);
  assert.equal(ctx.chatWindow.style._.position, "");
}

// Archivados rows are in the left drawer and are not the main chat grid.
// A click must still open the chat and keep the drawer from covering #main,
// including when #main's conversation arrives afterwards.
{
  calls.show = 0;
  const ctx = createDom();
  countShow(ctx.sandbox);
  const stale = ctx.el("div", { id: "main" }, ctx.chatWindow);
  const staleHeader = ctx.el("header", null, stale);
  ctx.el("span", { title: "Old chat" }, staleHeader);
  ctx.sandbox.karereArchivedListActive = true;
  ctx.sandbox.karerePresentArchivedList();
  const row = ctx.el("div", { role: "listitem", id: "drawer-chat" }, ctx.panel);
  ctx.el("span", { title: "B'roomies" }, row);
  assert.equal(ctx.row.closest('[role="grid"]') != null, true);
  assert.equal(row.closest('[role="grid"]'), null);
  ctx.fire(row, "mousedown");
  ctx.fire(row, "click");
  ctx.flushRaf();
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)");
  assert.equal(ctx.chatWindow.style._.position, "fixed");
  assert.equal(ctx.chatWindow.style._.zIndex, "20");
  assert.equal(ctx.panel.style._.display, "none");
  assert.equal(ctx.panel.parentElement.style._.visibility, "hidden");
  assert.equal(ctx.panel.parentElement.style._.width, "0");
  staleHeader.querySelector("span").setAttribute("title", "B'roomies");
  ctx.sandbox.karereOnMainMaybeChanged();
  assert.equal(ctx.panel.style._.display, "none");
  assert.equal(ctx.chatWindow.style._.position, "fixed");
  assert.equal(ctx.chatList.style._.transform, "translateX(-100%)");
  ctx.sandbox.showchatlist();
  assert.equal(ctx.panel.style._.visibility, "visible");
  assert.equal(ctx.panel.parentElement.style._.visibility, "visible");
  assert.equal(ctx.panel.style._.minWidth, "100%");
  assert.equal(ctx.chatList.style._.transform, "translateX(0)");
  ctx.sandbox.localStorage = { getItem: (key) => (key === "karere-mobile-debug" ? "1" : null) };
  assert.doesNotThrow(() => ctx.sandbox.karereLog("click", "archived-row"));
}

console.log("mobile_archived: ok");
