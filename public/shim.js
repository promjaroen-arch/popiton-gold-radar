/* Popiton Gold Radar: runtime adapter.
   The page was written for claude.ai, where `window.claude.use("mcp")` calls the viewer's connectors and
   `window.claude.use("db")` is a shared database. Outside claude.ai this file provides the same two interfaces:
   - mcp  -> GET /api/tool   (server holds the FMP / Twelve Data keys, results are CDN-cached)
   - db   -> localStorage for the viewer's own notes/history; snapshots come from /api/snap and /data/*.json
   Inside claude.ai (window.claude already present) it does nothing. */
(function () {
  "use strict";
  if (window.claude && typeof window.claude.use === "function") return;

  var LS = "popiton.gold-radar.db.v1";
  function load() { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; } }
  function save(m) { try { localStorage.setItem(LS, JSON.stringify(m)); } catch (e) {} }
  function getJSON(url) {
    return fetch(url, { headers: { Accept: "application/json" } }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  // ---------------- mcp ----------------
  var watches = [];
  var MCP = {
    watchTool: function (srv, tool, input, handler, opts) {
      var w = { srv: srv, tool: tool, input: input, h: handler, dead: false, timer: null };
      var qs = "srv=" + encodeURIComponent(srv) + "&tool=" + encodeURIComponent(tool) + "&input=" + encodeURIComponent(JSON.stringify(input || {}));
      w.run = function () {
        fetch("/api/tool?" + qs).then(function (r) {
          return r.json().then(function (j) { return { ok: r.ok, j: j }; }, function () { return { ok: false, j: null }; });
        }).then(function (x) {
          if (w.dead) return;
          if (x.ok && x.j && x.j.payload !== undefined) handler({ type: "data", result: x.j.stale ? { payload: x.j.payload, cache: { storedAt: x.j.storedAt } } : { payload: x.j.payload } });
          else handler({ type: "error", error: (x.j && x.j.error) || { code: "tool_error", message: "ไม่มีข้อมูล" } });
        })["catch"](function (e) {
          if (!w.dead) handler({ type: "error", error: { code: "server_unavailable", message: String(e && e.message || e), retryable: true } });
        });
      };
      w.run();
      var every = opts && opts.refetchInterval;
      if (every) w.timer = setInterval(w.run, Math.max(30000, every));
      watches.push(w);
      return function () { w.dead = true; if (w.timer) clearInterval(w.timer); };
    },
    invalidate: function () { watches.forEach(function (w) { if (!w.dead) w.run(); }); return Promise.resolve(); }
  };

  // ---------------- db ----------------
  var listeners = {};            // collection -> [fn]
  var seeds = { events: null };  // bundled starting values
  function colData(name) {
    var all = load(), local = all[name] || {}, out = {}, seed = seeds[name] || {};
    Object.keys(seed).forEach(function (k) { out[k] = seed[k]; });
    Object.keys(local).forEach(function (k) { out[k] = local[k]; });
    return out;
  }
  function snapOf(name, data) {
    return { docs: Object.keys(data).map(function (id) { return { id: id, exists: true, data: function () { return data[id]; } }; }) };
  }
  function emit(name) { (listeners[name] || []).forEach(function (fn) { try { fn(snapOf(name, colData(name))); } catch (e) {} }); }
  function write(path, patch, merge) {
    var p = path.split("/"), c = p[0], id = p[1];
    var all = load(); all[c] = all[c] || {};
    var cur = merge ? Object.assign({}, colData(c)[id] || {}, patch) : patch;
    // plain JSON only, so a stored object can never carry anything but data
    all[c][id] = JSON.parse(JSON.stringify(cur));
    save(all);
    emit(c);
    push(c, id, cur, merge ? patch : null);
    return Promise.resolve();
  }

  // ---- shared copy on the server (history, saved consensus, geo settings) ----
  // The browser copy stays the working copy; the server copy lets it survive a cleared browser and appear on every device.
  // Every call is best-effort: when /api/store is unavailable the page behaves exactly as before.
  var SYNC = { history: 1, events: 1, settings: 1 };
  var TSK = "popiton.gold-radar.ts.v1";
  function tsLoad() { try { return JSON.parse(localStorage.getItem(TSK)) || {}; } catch (e) { return {}; } }
  function tsSave(m) { try { localStorage.setItem(TSK, JSON.stringify(m)); } catch (e) {} }
  var storeOff = false;
  function push(c, id, full, patch) {
    if (!SYNC[c] || storeOff || typeof fetch !== "function") return;
    var t = tsLoad(); t[c + "/" + id] = Date.now(); tsSave(t);
    try {
      fetch("/api/store", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: c + "/" + id, data: patch || full, merge: !!patch }) })
        .then(function (r) { if (r.status === 503 || r.status === 404) storeOff = true; }, function () {});
    } catch (e) {}
  }
  function pullStore() {
    if (typeof fetch !== "function") return;
    Object.keys(SYNC).forEach(function (c) {
      getJSON("/api/store?c=" + c).then(function (d) {
        if (!d || !d.docs) return;
        var all = load(), t = tsLoad(), changed = false;
        all[c] = all[c] || {};
        Object.keys(d.docs).forEach(function (id) {
          var rec = d.docs[id], k = c + "/" + id;
          if (!all[c][id] || (rec.ts || 0) > (t[k] || 0)) { all[c][id] = rec.data; t[k] = rec.ts || Date.now(); changed = true; }
        });
        // anything only this browser has goes up, so a device that already collected history shares it
        Object.keys(all[c]).forEach(function (id) { if (!d.docs[id]) push(c, id, all[c][id], null); });
        if (changed) { save(all); tsSave(t); emit(c); }
      }, function () {});
    });
  }
  setTimeout(pullStore, 600);
  setInterval(pullStore, 5 * 60000);

  var snaps = {};                // snapshots collection, filled from the network
  var snapSub = [];
  function emitSnaps() { var s = snapOf("snapshots", snaps); snapSub.forEach(function (fn) { try { fn(s); } catch (e) {} }); }
  function loadSnaps() {
    var jobs = [
      ["fred", "/api/snap?name=fred"], ["calendar", "/api/snap?name=calendar"],
      ["gdelt", "/api/snap?name=gdelt"], ["releases", "/data/releases.json"]
    ];
    return Promise.all(jobs.map(function (j) {
      return getJSON(j[1]).then(function (d) { snaps[j[0]] = d; emitSnaps(); }, function () {
        // live call failed or timed out: show the bundled copy (its own fetchedAt tells how old it is) rather than nothing
        if (j[1].indexOf("/api/snap") !== 0) return;
        return getJSON("/data/" + j[0] + ".json").then(function (d) { if (!snaps[j[0]]) { snaps[j[0]] = d; emitSnaps(); } }, function () {});
      });
    })).then(emitSnaps);
  }
  var started = false;
  function startSnaps() {
    if (started) return; started = true;
    loadSnaps();
    setInterval(loadSnaps, 10 * 60000);
  }

  var DB = {
    collection: function (name) {
      return {
        onSnapshot: function (next) {
          if (name === "snapshots") { snapSub.push(next); startSnaps(); if (Object.keys(snaps).length) setTimeout(function () { next(snapOf("snapshots", snaps)); }, 0); return function () {}; }
          listeners[name] = listeners[name] || []; listeners[name].push(next);
          if (name === "events" && seeds.events === null) {
            getJSON("/data/events.json").then(function (d) { seeds.events = d || {}; }, function () { seeds.events = {}; }).then(function () { emit("events"); });
          } else setTimeout(function () { next(snapOf(name, colData(name))); }, 0);
          return function () { listeners[name] = (listeners[name] || []).filter(function (f) { return f !== next; }); };
        }
      };
    },
    doc: function (path) {
      return {
        set: function (v) { return write(path, v, false); },
        update: function (v) { return write(path, v, true); },
        onSnapshot: function (next) {
          var p = path.split("/");
          setTimeout(function () {
            var d = colData(p[0])[p[1]];
            next({ exists: !!d, data: function () { return d; } });
          }, 0);
          return function () {};
        }
      };
    }
  };

  window.claude = { use: function (name) { return Promise.resolve(name === "mcp" ? MCP : (name === "db" ? DB : null)); } };
})();
