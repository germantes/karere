// 95-voice-transcribe.js — Transcribe button on WhatsApp voice notes.
//
// Bytes come from WhatsApp's own media download (msg.downloadMedia via
// importNamespace), which fetches and decrypts without playing the note, so
// it is not marked as played. The module names follow the research in
// arthurdorigueto/whatsapp-transcribe (MIT), docs/research/whatsapp-web.md.
// This file is original. If the modules are missing, the button reports an
// error and does not press play.
//
// The host pushes window.__karereVoice (see src/voice). While that flag is
// off, this script adds nothing to the page.
(function () {
  "use strict";

  if (window.__karereVoiceInstalled) return;
  window.__karereVoiceInstalled = true;

  var cache = {};
  var observer = null;
  var scanTimer = null;

  function cfg() {
    return window.__karereVoice || { enabled: false };
  }

  function send(name, payload) {
    try {
      var body = JSON.stringify(payload);
      if (window.karere && typeof window.karere.send === "function") {
        window.karere.send(name, body);
      } else if (typeof window.karere_send === "function") {
        window.karere_send(name, body);
      } else {
        return false;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function ensureStyle() {
    if (document.getElementById("karere-voice-style")) return;
    var style = document.createElement("style");
    style.id = "karere-voice-style";
    style.textContent =
      ".karere-voice{margin:6px 8px 8px;color:inherit;font-size:13px;line-height:1.35;}" +
      ".karere-voice button{appearance:none;border:0;border-radius:999px;padding:3px 10px;" +
      "background:color-mix(in srgb, currentColor 14%, transparent);color:inherit;font:inherit;cursor:pointer;}" +
      ".karere-voice button:disabled{opacity:.65;cursor:progress;}" +
      ".karere-voice-text{margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere;}" +
      ".karere-voice-text:empty{display:none;}";
    (document.head || document.documentElement).appendChild(style);
  }

  function stop(ev) {
    ev.stopPropagation();
  }

  function hostOf(row) {
    var child = row.firstElementChild;
    while (child) {
      if (child.classList && child.classList.contains("karere-voice")) return child;
      child = child.nextElementSibling;
    }
    return null;
  }

  // Real WhatsApp Web does not put data-id on div[role="row"]. The hash sits
  // on a descendant (div[role="row"] > div > div[data-id] > … > [role="slider"]).
  // The first [data-id] in tree order is this row's message; a quoted message
  // nested in the bubble carries its own data-id later.
  function messageIdOf(row) {
    if (!row || typeof row.getAttribute !== "function") return "";
    var own = row.getAttribute("data-id");
    if (own) return own;
    var nodes = row.querySelectorAll ? row.querySelectorAll("[data-id]") : [];
    for (var i = 0; i < nodes.length; i++) {
      var id = nodes[i].getAttribute("data-id");
      if (id) return id;
    }
    return "";
  }

  function isVoiceRow(row) {
    if (!row || row.getAttribute("role") !== "row") return false;
    if (!row.querySelector('[role="slider"]')) return false;
    // The play control is a <button> on the current client, and some skins
    // expose it as role="button" instead.
    return !!(row.querySelector("button") || row.querySelector('[role="button"]'));
  }

  function setText(host, text) {
    var node = host.querySelector(".karere-voice-text");
    if (node) node.textContent = text || "";
  }

  function setBusy(host, label) {
    var button = host.querySelector("button");
    if (!button) return;
    button.disabled = true;
    button.textContent = label;
  }

  function setIdle(host) {
    var button = host.querySelector("button");
    if (!button) return;
    button.disabled = false;
    button.textContent = cfg().label || "Transcribe";
  }

  function decorate(row) {
    var id = messageIdOf(row);
    var existing = hostOf(row);
    if (!cfg().enabled || !isVoiceRow(row) || !id) {
      if (existing) existing.remove();
      return;
    }
    if (existing && existing.getAttribute("data-karere-id") === id) return;
    if (existing) existing.remove();

    ensureStyle();
    var host = document.createElement("div");
    host.className = "karere-voice";
    host.setAttribute("data-karere-id", id);
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = cfg().label || "Transcribe";
    var text = document.createElement("div");
    text.className = "karere-voice-text";
    host.appendChild(button);
    host.appendChild(text);

    button.addEventListener("click", function (ev) {
      stop(ev);
      ev.preventDefault();
      onClick(row, host);
    });
    ["pointerdown", "mousedown", "mouseup", "pointerup"].forEach(function (type) {
      host.addEventListener(type, stop);
    });

    var saved = cache[id];
    if (saved) setText(host, saved);
    row.appendChild(host);
  }

  function scan() {
    scanTimer = null;
    if (!cfg().enabled) {
      removeAll();
      return;
    }
    var root = document.getElementById("main") || document.body;
    if (!root) return;
    var rows = root.querySelectorAll('[role="row"]');
    for (var i = 0; i < rows.length; i++) decorate(rows[i]);
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(scan, 200);
  }

  function removeAll() {
    var nodes = document.querySelectorAll(".karere-voice");
    for (var i = 0; i < nodes.length; i++) nodes[i].remove();
  }

  function ensureObserver() {
    if (observer) return;
    var root = document.getElementById("main") || document.body;
    if (!root) return;
    observer = new MutationObserver(scheduleScan);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-id"],
    });
  }

  function applyConfig() {
    if (!cfg().enabled) {
      removeAll();
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      return;
    }
    ensureObserver();
    scheduleScan();
  }

  // importNamespace wraps a CommonJS module as { default: exports }.
  function unwrap(mod) {
    var value = mod;
    for (var hop = 0; hop < 2; hop++) {
      if (!value || (typeof value !== "object" && typeof value !== "function")) break;
      var inner = value.default;
      if (!inner || (typeof inner !== "object" && typeof inner !== "function")) break;
      var keys = 0;
      try {
        keys = Object.keys(value).length;
      } catch (e) {
        break;
      }
      if (keys > 3) break;
      value = inner;
    }
    return value;
  }

  function requireModule(name) {
    var mod = null;
    try {
      if (typeof window.importNamespace === "function") mod = window.importNamespace(name);
    } catch (e) {}
    if (!mod) {
      try {
        if (typeof window.require === "function") mod = window.require(name);
      } catch (e2) {}
    }
    return mod ? unwrap(mod) : null;
  }

  function messageCollection() {
    var names = ["WAWebCollections", "WAWebMsgStore"];
    for (var i = 0; i < names.length; i++) {
      var mod = requireModule(names[i]);
      if (!mod) continue;
      var msg = mod.MsgCollection || mod.Msg;
      if (msg && typeof msg.getModelsArray === "function") return msg;
      if (typeof mod.getModelsArray === "function") return mod;
    }
    return null;
  }

  function serializedId(message) {
    if (!message || !message.id) return "";
    if (typeof message.id._serialized === "string" && message.id._serialized) {
      return message.id._serialized;
    }
    var remote = "";
    if (message.id.remote) {
      if (typeof message.id.remote._serialized === "string") remote = message.id.remote._serialized;
      else if (message.id.remote.user && message.id.remote.server) {
        remote = message.id.remote.user + "@" + message.id.remote.server;
      }
    }
    if (remote && message.id.id) {
      return (message.id.fromMe ? "true" : "false") + "_" + remote + "_" + message.id.id;
    }
    return message.id.id || "";
  }

  function findMessage(domId) {
    var Msg = messageCollection();
    if (!Msg) return null;
    var models = [];
    try {
      models = Msg.getModelsArray() || [];
    } catch (e) {
      return null;
    }
    for (var i = 0; i < models.length; i++) {
      var message = models[i];
      if (!message || !message.id) continue;
      if (message.id.id === domId || serializedId(message) === domId) return message;
    }
    if (typeof Msg.get === "function") {
      try {
        var direct = Msg.get(domId);
        if (direct) return direct;
      } catch (e2) {}
    }
    return null;
  }

  function isViewOnce(message) {
    return !!(message && (message.isViewOnce || (message.mediaData && message.mediaData.isViewOnce)));
  }

  function isAudioMessage(message) {
    if (!message || isViewOnce(message)) return false;
    var type = message.type;
    if (!type) return true;
    if (type === "ptt" || type === "audio") return true;
    var mime = message.mimetype || (message.mediaData && message.mediaData.mimetype) || "";
    return type === "document" && /^audio\//i.test(String(mime));
  }

  function asBlob(value, mime) {
    if (!value) return null;
    if (typeof Blob === "function" && value instanceof Blob) return value;
    try {
      if (value instanceof ArrayBuffer) return new Blob([value], { type: mime || "audio/ogg" });
      if (ArrayBuffer.isView && ArrayBuffer.isView(value)) {
        return new Blob([value], { type: mime || "audio/ogg" });
      }
    } catch (e) {}
    return null;
  }

  function forceBlob(message) {
    var holder = message && message.mediaData && message.mediaData.mediaBlob;
    if (!holder || typeof holder.forceToBlob !== "function") return Promise.resolve(null);
    try {
      var ret = holder.forceToBlob();
      if (ret && typeof ret.then === "function") {
        return ret.then(function (value) {
          return asBlob(value, message.mimetype);
        }, function () {
          return null;
        });
      }
      return Promise.resolve(asBlob(ret, message.mimetype));
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  function callDownload(message) {
    function attempt(fn) {
      try {
        var ret = fn();
        if (ret && typeof ret.then === "function") return ret;
        return Promise.resolve(ret);
      } catch (e) {
        return Promise.reject(e);
      }
    }
    if (typeof message.downloadMedia !== "function") return Promise.reject(new Error("no-download"));
    return attempt(function () {
      return message.downloadMedia({
        downloadEvenIfExpensive: true,
        rmrReason: 1,
        isUserInitiated: true,
      });
    }).catch(function () {
      return attempt(function () {
        return message.downloadMedia();
      });
    });
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var data = String(reader.result || "");
        var comma = data.indexOf(",");
        resolve(comma >= 0 ? data.slice(comma + 1) : data);
      };
      reader.onerror = function () {
        reject(reader.error || new Error("read"));
      };
      reader.readAsDataURL(blob);
    });
  }

  function fail(host, id, message) {
    setIdle(host);
    setText(host, message || "");
    if (id && message) cache[id] = message;
  }

  function onClick(row, host) {
    var id = messageIdOf(row) || (host && host.getAttribute("data-karere-id")) || "";
    var c = cfg();
    if (!id) return;
    setBusy(host, c.working || "Transcribing…");
    setText(host, "");
    var message = findMessage(id);
    if (!message) {
      fail(host, id, c.notFound);
      return;
    }
    if (isViewOnce(message)) {
      fail(host, id, c.viewOnce);
      return;
    }
    if (!isAudioMessage(message)) {
      fail(host, id, c.notVoice);
      return;
    }
    var requestId = id + ":" + Date.now();
    host.setAttribute("data-karere-request", requestId);
    forceBlob(message)
      .then(function (cached) {
        if (cached) return cached;
        return callDownload(message).then(function (result) {
          var direct = asBlob(result, message.mimetype);
          if (direct) return direct;
          return forceBlob(message);
        });
      })
      .then(function (blob) {
        if (!blob) throw new Error("no-blob");
        var maxBytes = c.maxBytes || 8 * 1024 * 1024;
        if (blob.size > maxBytes) {
          fail(host, id, c.tooBig);
          return null;
        }
        return blobToBase64(blob).then(function (b64) {
          return { b64: b64, mime: blob.type || message.mimetype || "audio/ogg" };
        });
      })
      .then(function (payload) {
        if (!payload) return;
        var ok = send("TranscribeVoice", {
          request_id: requestId,
          message_id: id,
          mime: payload.mime,
          audio_base64: payload.b64,
        });
        if (!ok) fail(host, id, c.noAudio);
      })
      .catch(function () {
        fail(host, id, c.noAudio);
      });
  }

  function findHost(requestId, messageId) {
    var nodes = document.querySelectorAll(".karere-voice");
    var i;
    for (i = 0; i < nodes.length; i++) {
      if (requestId && nodes[i].getAttribute("data-karere-request") === requestId) return nodes[i];
    }
    for (i = 0; i < nodes.length; i++) {
      if (messageId && nodes[i].getAttribute("data-karere-id") === messageId) return nodes[i];
    }
    return null;
  }

  window.addEventListener("karere:voice-transcript", function (ev) {
    var detail = (ev && ev.detail) || {};
    var host = findHost(detail.requestId, detail.messageId);
    var c = cfg();
    if (detail.phase === "done") {
      var text = detail.text || "";
      if (detail.messageId) cache[detail.messageId] = text;
      if (!host) return;
      setIdle(host);
      setText(host, text);
      return;
    }
    if (detail.phase === "error") {
      var err = detail.error || c.noAudio || "";
      if (detail.messageId) cache[detail.messageId] = err;
      if (!host) return;
      setIdle(host);
      setText(host, err);
      return;
    }
    if (!host) return;
    var label = c.working || "Transcribing…";
    if (detail.phase === "downloading") label = c.downloading || label;
    else if (detail.phase === "loading") label = c.loading || label;
    setBusy(host, label);
  });

  window.addEventListener("karere:voice-config", applyConfig);
  applyConfig();
})();
