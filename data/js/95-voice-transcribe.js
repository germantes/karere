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

  // A markup change must not throw out of this script and break WhatsApp Web.
  try {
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
    try {
      decorateRow(row);
    } catch (e) {}
  }

  function decorateRow(row) {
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
      try {
        stop(ev);
        ev.preventDefault();
        onClick(row, host);
      } catch (e) {}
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
    try {
      scanRows();
    } catch (e) {}
  }

  function scanRows() {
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
    // WAWebMsgCollection.MsgCollection is the stable path on current builds;
    // WAWebCollections only sometimes exposes it.
    var names = ["WAWebCollections", "WAWebMsgCollection", "WAWebMsgStore"];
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
    if (!message) return false;
    if (message.isViewOnce) return true;
    if (message.mediaData && message.mediaData.isViewOnce) return true;
    if (message.mediaObject && message.mediaObject.isViewOnce) return true;
    return false;
  }

  function isAudioMessage(message) {
    if (!message || isViewOnce(message)) return false;
    var type = message.type;
    if (!type) return true;
    if (type === "ptt" || type === "audio") return true;
    var mime = message.mimetype || (message.mediaData && message.mediaData.mimetype) || "";
    return type === "document" && /^audio\//i.test(String(mime));
  }

  // Real client (late 2025): decrypted bytes live on msg.mediaObject.mediaBlob,
  // not mediaData.mediaBlob, and also in the filehash caches. They can show up
  // a moment after downloadMedia resolves. Nothing here is logged.
  var BLOB_PATHS = [
    ["mediaObject", "mediaBlob"],
    ["mediaData", "mediaBlob"],
    ["mediaData", "file"],
    ["mediaObject", "mediaBlob", "blob"],
    ["_data", "mediaData", "mediaBlob"],
    ["mediaBlob"],
  ];
  var UNWRAP_KEYS = ["decrypted", "blob", "data", "buffer", "file", "mediaBlob"];
  var CACHE_MODULES = [
    "WAWebMediaInMemoryBlobCache",
    "WAWebMediaBlobCache",
    "WAWebInMemoryMediaBlobCache",
    "WAWebLruMediaStore",
    "WAWebMediaLruStore",
    "WAWebMediaStore",
    "WAWebLruStore",
  ];
  var RETRY_MS = [150, 300, 500];

  function mimeOf(message) {
    return (
      (message && message.mimetype) ||
      (message && message.mediaData && message.mediaData.mimetype) ||
      (message && message.mediaObject && message.mediaObject.mimetype) ||
      "audio/ogg"
    );
  }

  function nested(obj, path) {
    var cur = obj;
    for (var i = 0; i < path.length; i++) {
      if (!cur || (typeof cur !== "object" && typeof cur !== "function")) return undefined;
      cur = cur[path[i]];
    }
    return cur;
  }

  function looksLikeBlob(value) {
    if (!value || (typeof value !== "object" && typeof value !== "function")) return false;
    try {
      if (typeof Blob === "function" && value instanceof Blob) return true;
      if (typeof File === "function" && value instanceof File) return true;
    } catch (e) {}
    return typeof value.size === "number" && typeof value.type === "string" && typeof value.slice === "function";
  }

  function isBinary(value) {
    try {
      if (typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) return true;
      if (ArrayBuffer.isView && ArrayBuffer.isView(value)) return true;
    } catch (e) {}
    return false;
  }

  // Duck-typed Blob/File, ArrayBuffer, typed arrays, or up to two layers of
  // {decrypted|blob|data|buffer|file|mediaBlob}.
  function toBlob(value, mime, depth) {
    return Promise.resolve(value).then(
      function (resolved) {
        if (looksLikeBlob(resolved)) return resolved;
        if (isBinary(resolved)) {
          try {
            return new Blob([resolved], { type: mime || "audio/ogg" });
          } catch (e) {
            return null;
          }
        }
        if (depth >= 2 || !resolved || typeof resolved !== "object") return null;
        var chain = Promise.resolve(null);
        for (var i = 0; i < UNWRAP_KEYS.length; i++) {
          (function (key) {
            chain = chain.then(function (found) {
              if (found) return found;
              if (!Object.prototype.hasOwnProperty.call(resolved, key)) return null;
              var inner = resolved[key];
              if (inner == null || inner === resolved) return null;
              return toBlob(inner, mime, depth + 1);
            });
          })(UNWRAP_KEYS[i]);
        }
        return chain;
      },
      function () {
        return null;
      }
    );
  }

  function attachedBlob(message, mime) {
    var chain = Promise.resolve(null);
    for (var p = 0; p < BLOB_PATHS.length; p++) {
      (function (path) {
        chain = chain.then(function (found) {
          if (found) return found;
          var candidate = nested(message, path);
          if (candidate == null) return null;
          var force = candidate && typeof candidate.forceToBlob === "function" ? candidate.forceToBlob : null;
          var read = force
            ? Promise.resolve()
                .then(function () {
                  return force.call(candidate);
                })
                .then(
                  function (value) {
                    return toBlob(value, mime, 0);
                  },
                  function () {
                    return null;
                  }
                )
            : Promise.resolve(null);
          return read.then(function (blob) {
            if (blob) return blob;
            return toBlob(candidate, mime, 0);
          });
        });
      })(BLOB_PATHS[p]);
    }
    return chain;
  }

  function filehashOf(message) {
    var paths = [
      ["mediaData", "filehash"],
      ["mediaObject", "filehash"],
      ["_data", "mediaData", "filehash"],
    ];
    for (var i = 0; i < paths.length; i++) {
      var value = nested(message, paths[i]);
      if (typeof value === "string" && value) return value;
    }
    return "";
  }

  function cacheGet(mod, filehash) {
    if (!mod) return Promise.resolve(null);
    var fn = null;
    if (typeof mod.getBlob === "function") fn = mod.getBlob;
    else if (typeof mod.get === "function") fn = mod.get;
    else if (typeof mod.getMedia === "function") fn = mod.getMedia;
    else if (typeof mod.fetch === "function") fn = mod.fetch;
    if (!fn) return Promise.resolve(null);
    return Promise.resolve()
      .then(function () {
        return fn.call(mod, filehash);
      })
      .then(
        function (value) {
          return value;
        },
        function () {
          return null;
        }
      );
  }

  function cacheBlob(message, mime, diag) {
    var filehash = filehashOf(message);
    if (!filehash) return Promise.resolve(null);
    var chain = Promise.resolve(null);
    for (var i = 0; i < CACHE_MODULES.length; i++) {
      (function (name) {
        chain = chain.then(function (found) {
          if (found) return found;
          var mod = requireModule(name);
          if (!mod) return null;
          return cacheGet(mod, filehash).then(function (value) {
            if (value == null) return null;
            return toBlob(value, mime, 0).then(function (blob) {
              if (blob) diag.cacheHit = true;
              return blob;
            });
          });
        });
      })(CACHE_MODULES[i]);
    }
    return chain;
  }

  function fromModel(message, mime, diag) {
    return attachedBlob(message, mime).then(function (blob) {
      if (blob) {
        diag.stage = "attached";
        return blob;
      }
      diag.stage = "cache";
      return cacheBlob(message, mime, diag);
    });
  }

  function requestDownload(message, diag) {
    diag.downloadMedia = typeof message.downloadMedia === "function";
    if (!diag.downloadMedia) return Promise.resolve();
    return Promise.resolve()
      .then(function () {
        return message.downloadMedia({
          downloadEvenIfExpensive: true,
          rmrReason: 1,
          isUserInitiated: true,
        });
      })
      .then(
        function () {},
        function () {
          diag.downloadThrew = true;
        }
      );
  }

  function downloadWithManager(message, mime, diag) {
    var mod = requireModule("WAWebDownloadManager");
    diag.manager = !!(
      mod &&
      (typeof mod.downloadAndMaybeDecrypt === "function" || typeof mod.downloadAndDecrypt === "function")
    );
    if (!diag.manager) return Promise.resolve(null);
    var mediaData = (message && message.mediaData) || {};
    var params = {};
    var keys = [
      "directPath",
      "encFilehash",
      "filehash",
      "mediaKey",
      "mediaKeyTimestamp",
      "fileEncSha256",
      "fileSha256",
    ];
    for (var i = 0; i < keys.length; i++) {
      var value = mediaData[keys[i]];
      if (value == null && message) value = message[keys[i]];
      if (value != null) params[keys[i]] = value;
    }
    if (params.directPath == null || params.filehash == null) return Promise.resolve(null);
    params.type = mediaData.type || (message && message.type) || "ptt";
    params.mimetype = mime;
    var names = ["downloadAndMaybeDecrypt", "downloadAndDecrypt"];
    var chain = Promise.resolve(null);
    for (var n = 0; n < names.length; n++) {
      (function (name) {
        chain = chain.then(function (found) {
          if (found) return found;
          if (typeof mod[name] !== "function") return null;
          return Promise.resolve()
            .then(function () {
              return mod[name].call(mod, params);
            })
            .then(
              function (result) {
                return toBlob(result, mime, 0);
              },
              function () {
                return null;
              }
            );
        });
      })(names[n]);
    }
    return chain;
  }

  function wait(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function yes(value) {
    return value ? "yes" : "no";
  }

  // Stage plus yes/no flags only. No message id, text, filehash, or keys.
  function reportNoBlob(message, diag) {
    var mediaObject = !!(message && message.mediaObject && message.mediaObject.mediaBlob);
    var mediaData = !!(message && message.mediaData && message.mediaData.mediaBlob);
    try {
      console.error(
        "karere voice: no audio blob" +
          " stage=" + (diag.stage || "none") +
          " mediaObject=" + yes(mediaObject) +
          " mediaData=" + yes(mediaData) +
          " downloadMedia=" + yes(diag.downloadMedia) +
          " downloadThrew=" + yes(diag.downloadThrew) +
          " cache=" + yes(diag.cacheHit) +
          " manager=" + yes(diag.manager)
      );
    } catch (e) {}
  }

  function readAudio(message) {
    var mime = mimeOf(message);
    var diag = {
      stage: "attached",
      downloadMedia: typeof message.downloadMedia === "function",
      downloadThrew: false,
      cacheHit: false,
      manager: false,
    };
    return fromModel(message, mime, diag)
      .then(function (blob) {
        if (blob) return blob;
        diag.stage = "download";
        return requestDownload(message, diag).then(function () {
          return fromModel(message, mime, diag);
        });
      })
      .then(function (blob) {
        if (blob) return blob;
        diag.stage = "retry";
        var chain = Promise.resolve(null);
        for (var i = 0; i < RETRY_MS.length; i++) {
          (function (delay) {
            chain = chain.then(function (found) {
              if (found) return found;
              return wait(delay).then(function () {
                return fromModel(message, mime, diag);
              });
            });
          })(RETRY_MS[i]);
        }
        return chain;
      })
      .then(function (blob) {
        if (blob) return { blob: blob, diag: diag };
        diag.stage = "manager";
        return downloadWithManager(message, mime, diag).then(function (managed) {
          return { blob: managed, diag: diag };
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
    readAudio(message)
      .then(function (result) {
        var blob = result && result.blob;
        if (!blob) {
          reportNoBlob(message, (result && result.diag) || {});
          throw new Error("no-blob");
        }
        var maxBytes = c.maxBytes || 8 * 1024 * 1024;
        if (blob.size > maxBytes) {
          fail(host, id, c.tooBig);
          return null;
        }
        return blobToBase64(blob).then(function (b64) {
          return { b64: b64, mime: blob.type || mimeOf(message) };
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
    try {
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
    } catch (e) {}
  });

  window.addEventListener("karere:voice-config", applyConfig);
  applyConfig();
  } catch (e) {
    try {
      console.error("karere voice: script stopped");
    } catch (e2) {}
  }
})();
