/* 漢検タウン⇔もじのくに 学習記録共有 (Ver 0.12.1 / もじのくに 3.730)
   渡すのは問題ID・正誤・日付・重複排除用イベントIDだけ。名前等の個人情報は含めない。
   URLはクエリ (?data=) を使わずフラグメント (#import=) を使う (サーバーログ・リファラに残らない)。
   形式: payload JSON {v:1,src:"town",at:"YYYY-MM-DD",events:[{e,q,ok,d}]}
         符号化 "g."+base64url(gzip(JSON)) / gzip不可環境は "p."+base64url(JSON)
         引き継ぎコードは "TOWN1." + 同じ符号化 */
(function (global) {
  "use strict";
  var MAX_EVENTS = 3000;
  function isDate(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function cleanEvent(ev) {
    if (!ev || typeof ev !== "object") return null;
    var q = String(ev.q || ""), e = String(ev.e || "");
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(q) || !/^[A-Za-z0-9_.@-]{1,64}$/.test(e)) return null;
    if (!isDate(ev.d)) return null;
    return { e: e, q: q, ok: ev.ok ? 1 : 0, d: ev.d };
  }
  function buildPayload(events, at) {
    var seen = {}, out = [];
    (events || []).forEach(function (ev) {
      var c = cleanEvent(ev);
      if (c && !seen[c.e]) { seen[c.e] = 1; out.push(c); }
    });
    return { v: 1, src: "town", at: isDate(at) ? at : null, events: out.slice(-MAX_EVENTS) };
  }
  function validatePayload(p) {
    if (!p || p.v !== 1 || !Array.isArray(p.events)) throw new Error("共有データの形式がちがいます");
    return buildPayload(p.events, p.at);
  }
  function bytesToB64url(bytes) {
    var bin = "";
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function b64urlToBytes(s) {
    s = String(s).replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function utf8Encode(s) { return new TextEncoder().encode(s); }
  function utf8Decode(b) { return new TextDecoder().decode(b); }
  async function gzip(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function gunzip(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function encodePayload(payload) {
    var json = JSON.stringify(validatePayload(payload));
    if (typeof CompressionStream !== "undefined") {
      try { return "g." + bytesToB64url(await gzip(utf8Encode(json))); } catch (e) { /* plainへ */ }
    }
    return "p." + bytesToB64url(utf8Encode(json));
  }
  async function decodePayload(str) {
    str = String(str || "").trim();
    if (str.indexOf("TOWN1.") === 0) str = str.slice(6);
    var kind = str.slice(0, 2), body = str.slice(2);
    if (!body || (kind !== "g." && kind !== "p.")) throw new Error("共有データの形式がちがいます");
    var bytes = b64urlToBytes(body);
    if (kind === "g.") bytes = await gunzip(bytes);
    return validatePayload(JSON.parse(utf8Decode(bytes)));
  }
  function encodePlain(payload) { // テスト・旧環境用 (圧縮なし)
    return "p." + bytesToB64url(utf8Encode(JSON.stringify(validatePayload(payload))));
  }
  /* 既存イベント列へ新規分だけ足す。戻り値 {events, added:[新規イベント]} */
  function mergeEvents(existing, incoming) {
    var seen = {}, out = [];
    (existing || []).forEach(function (ev) { var c = cleanEvent(ev); if (c && !seen[c.e]) { seen[c.e] = 1; out.push(c); } });
    var added = [];
    (incoming || []).forEach(function (ev) {
      var c = cleanEvent(ev);
      if (c && !seen[c.e]) { seen[c.e] = 1; out.push(c); added.push(c); }
    });
    return { events: out.slice(-MAX_EVENTS), added: added };
  }
  /* 問題IDごとの集計 {qid:{ok,ng,lastAt}}。未知の問題IDも捨てずに保持する */
  function summarize(events) {
    var records = {};
    (events || []).forEach(function (ev) {
      var c = cleanEvent(ev); if (!c) return;
      var r = records[c.q] || (records[c.q] = { ok: 0, ng: 0, lastAt: null });
      if (c.ok) r.ok++; else r.ng++;
      if (!r.lastAt || c.d > r.lastAt) r.lastAt = c.d;
    });
    return records;
  }
  /* ---- アカウント (まなびの星で付けた名前+ID) 受け取り (3.750) ----
     形式: #account=<base64url(JSON {v:1,name,id})>。フラグメントのみで渡し、
     端末内キー mojinokuni-account-v1 にだけ保存する。外部送信はしない。
     既存セーブ (mojinokuni-save-v1) には一切触らない (合流は親ゲート確認後)。 */
  var ACCOUNT_KEY = "mojinokuni-account-v1";
  var ACCOUNT_NAME_MAX = 24, ACCOUNT_ID_MAX = 64;
  function cleanAccountText(s, max) {
    if (typeof s !== "string") return null;
    var t = s.replace(/[\u0000-\u001F\u007F]/g, "").trim();
    if (!t || t.length > max) return null;
    return t;
  }
  function validateAccount(a) {
    if (!a || typeof a !== "object" || a.v !== 1) return null;
    var name = cleanAccountText(a.name, ACCOUNT_NAME_MAX);
    var id = cleanAccountText(a.id, ACCOUNT_ID_MAX);
    if (!name || !id || /[\s<>"'&]/.test(id)) return null;
    return { v: 1, name: name, id: id };
  }
  function encodeAccount(a) {
    var v = validateAccount(a);
    if (!v) throw new Error("アカウントの形式がちがいます");
    return bytesToB64url(utf8Encode(JSON.stringify(v)));
  }
  function decodeAccount(str) {
    try { return validateAccount(JSON.parse(utf8Decode(b64urlToBytes(String(str || ""))))); }
    catch (e) { return null; }
  }
  /* フラグメント文字列から account / import を取り出す。
     優先順位: account を先に確定し、import はその後に処理する (両方ある場合も両方処理)。
     account が壊れていても import 自体は止めないが、アカウントは保存されずゲートのまま。 */
  function parseFragment(hash) {
    var h = String(hash || "");
    var am = /(?:^#|&)account=([^&]+)/.exec(h);
    var im = /(?:^#|&)import=([^&]+)/.exec(h);
    var account = null;
    if (am) { try { account = decodeAccount(decodeURIComponent(am[1])); } catch (e) { account = null; } }
    return { hasAccount: !!am, account: account,
             importEncoded: im ? decodeURIComponent(im[1]) : null };
  }
  function loadAccount(storage) {
    try { return validateAccount(JSON.parse(storage.getItem(ACCOUNT_KEY) || "null")); }
    catch (e) { return null; }
  }
  function storeAccount(storage, a) {
    var v = validateAccount(a);
    if (!v) return null;
    try { storage.setItem(ACCOUNT_KEY, JSON.stringify(v)); } catch (e) { return null; }
    return v;
  }
  var api = { MAX_EVENTS: MAX_EVENTS, buildPayload: buildPayload, validatePayload: validatePayload,
    encodePayload: encodePayload, decodePayload: decodePayload, encodePlain: encodePlain,
    mergeEvents: mergeEvents, summarize: summarize, cleanEvent: cleanEvent,
    ACCOUNT_KEY: ACCOUNT_KEY, validateAccount: validateAccount, encodeAccount: encodeAccount,
    decodeAccount: decodeAccount, parseFragment: parseFragment,
    loadAccount: loadAccount, storeAccount: storeAccount };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.KankenShare = api;
})(typeof window !== "undefined" ? window : globalThis);

/* ---- もじのくに側: #import= 受け取りマージ (ブラウザでのみ動く) ----
   - インポート前に現在のセーブ生JSONを別キーへスナップショット (ロールバック用)
   - イベントIDで重複排除し、新規イベントだけ SRS (recordAnswer) へ反映
   - 未知の問題ID・未知フィールドは townImport.records に保持し、既存セーブの
     他フィールドには触らない (後方互換。セーブキー・住所は変更しない)
   - 処理後はフラグメントを消して1回だけ再読み込み (履歴・共有に残さない) */
(function () {
  "use strict";
  if (typeof window === "undefined" || typeof document === "undefined") return;
  var frag = window.KankenShare.parseFragment(window.location.hash || "");
  function clearHash() {
    try { history.replaceState(null, "", window.location.pathname + window.location.search); } catch (e) {}
  }
  /* アカウントを先に確定する (同期)。壊れた account では保存せずゲートのまま。
     import がある場合はフラグメント消去を import 側に任せる (名前を履歴に残さない)。 */
  if (frag.hasAccount) {
    if (frag.account) window.KankenShare.storeAccount(window.localStorage, frag.account);
    if (!frag.importEncoded) clearHash();
  }
  if (!frag.importEncoded) return;
  var encoded = frag.importEncoded;
  window.KankenShare.decodePayload(encoded).then(function (payload) {
    var Core = window.MojiCore;
    if (!Core) { clearHash(); return; }
    var storage = window.localStorage;
    var rawBefore = null;
    try { rawBefore = storage.getItem(Core.SAVE_KEY); } catch (e) {}
    if (rawBefore) { // インポート前スナップショット
      try { storage.setItem(Core.SAVE_KEY + ".import-backup", rawBefore); } catch (e) {}
    }
    var save = Core.loadSave(storage);
    var prev = (save.townImport && typeof save.townImport === "object") ? save.townImport : {};
    var merged = window.KankenShare.mergeEvents(prev.events || [], payload.events);
    var byId = {};
    (typeof QUESTIONS !== "undefined" ? QUESTIONS : []).forEach(function (q) { byId[q.id] = q; });
    merged.added.forEach(function (ev) {
      var writing = /w$/.test(ev.q);
      var q = byId[writing ? ev.q.slice(0, -1) : ev.q];
      if (!q || !Array.isArray(q.targetKanji)) return; // 未知IDは records 保持のみ
      var field = writing ? "書き取り" : q.field;
      var stamp = writing ? "shape" : (q.stamp || null);
      q.targetKanji.forEach(function (kanji) {
        Core.recordAnswer(save, kanji, field, ev.ok ? "○" : "×", stamp, ev.d);
      });
    });
    save.townImport = Object.assign({}, prev, {
      events: merged.events,
      records: window.KankenShare.summarize(merged.events),
      importedAt: Core.todayStr(),
      lastAdded: merged.added.length
    });
    Core.storeSave(storage, save);
    clearHash();
    if (merged.added.length && !sessionStorage.getItem("town-import-done")) {
      sessionStorage.setItem("town-import-done", "1");
      window.location.reload();
    }
  }).catch(function () { clearHash(); /* 壊れた共有データではセーブに触らない */ });
})();
