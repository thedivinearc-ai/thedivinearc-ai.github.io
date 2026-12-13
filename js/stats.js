/* もじのくに 訪問者数・冒険者数カウンター (Firestore REST API)
   置き場: プロジェクト futsuname-shindan のコレクション「mojistats」、
   ドキュメント「visits」「adventurers」(数値フィールド count のみ)。
   SDK は使わず REST で読み書きする。
   - 訪問者数 (visits): アプリを開いたら +1。ただし sessionStorage の印で
     同一セッション内の再読み込みでは重ねて数えない。
   - 冒険者数 (adventurers): ユニーク数。その端末で初めて冒険を始めた
     (名前入力を完了した) ときに localStorage の印で1回だけ +1 する。
   個人情報は送らない (送るのは +1 の変換と count の読み取りだけ)。
   読み書きに失敗しても (ルール未設定・オフライン等) 例外を外に出さず、
   呼び出し側は「表示しない」だけで済むようにする (ゲーム本体に影響なし)。 */
(function (global) {
  "use strict";

  var PROJECT = "futsuname-shindan";
  var BASE = "https://firestore.googleapis.com/v1/projects/" + PROJECT + "/databases/(default)/documents";
  var COLLECTION = "mojistats";
  var VISIT_SESSION_KEY = "mojinokuni-visit-counted";       // sessionStorage 用 (セッションに1回)
  var ADVENTURER_KEY = "mojinokuni-adventurer-counted";     // localStorage 用 (端末に1回)

  function fetchFn() {
    try { return typeof global.fetch === "function" ? global.fetch : null; } catch (e) { return null; }
  }
  function docName(id) {
    return "projects/" + PROJECT + "/databases/(default)/documents/" + COLLECTION + "/" + id;
  }
  function docUrl(id) { return BASE + "/" + COLLECTION + "/" + id; }

  /* count を原子的に +1 する。まず :commit の transform (increment) で増やし、
     ドキュメントが無いなどで失敗したら count=1 で新規作成する
     (currentDocument.exists=false の事前条件付きなので、既存の count を
     うっかり 1 に戻すことはない)。成功可否を boolean で返す (例外は出さない) */
  function increment(id) {
    var f = fetchFn();
    if (!f) return Promise.resolve(false);
    var commitBody = {
      writes: [{
        transform: {
          document: docName(id),
          fieldTransforms: [{ fieldPath: "count", increment: { integerValue: "1" } }]
        },
        currentDocument: { exists: true }
      }]
    };
    return f(BASE + ":commit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(commitBody)
    }).then(function (res) {
      if (res && res.ok) return true;
      throw new Error("commit not ok");
    }).catch(function () {
      return f(docUrl(id) + "?currentDocument.exists=false", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: { count: { integerValue: "1" } } })
      }).then(function (res) { return !!(res && res.ok); })
        .catch(function () { return false; });
    });
  }

  /* 1ドキュメントの count を読む。失敗・未作成なら null */
  function getCount(id) {
    var f = fetchFn();
    if (!f) return Promise.resolve(null);
    return f(docUrl(id), { method: "GET" }).then(function (res) {
      if (!res || !res.ok) return null;
      return res.json();
    }).then(function (doc) {
      if (!doc || !doc.fields || !doc.fields.count) return null;
      var n = parseInt(doc.fields.count.integerValue, 10);
      return isFinite(n) && n >= 0 ? n : null;
    }).catch(function () { return null; });
  }

  /* 両方の count を読む。どちらか読めなければ null (= 表示しない) */
  function fetchCounts() {
    return Promise.all([getCount("visits"), getCount("adventurers")]).then(function (r) {
      if (r[0] === null || r[1] === null) return null;
      return { visits: r[0], adventurers: r[1] };
    }).catch(function () { return null; });
  }

  /* 印を見て未カウントなら印を付けてから +1 する (印が先: 二重カウント防止)。
     storage が使えない環境では数えない (「1回だけ」の保証を優先する) */
  function recordOnce(store, key, docId) {
    try {
      if (!store || store.getItem(key) === "1") return Promise.resolve(false);
      store.setItem(key, "1");
    } catch (e) { return Promise.resolve(false); }
    return increment(docId);
  }
  function recordVisit(sessionStore) { return recordOnce(sessionStore, VISIT_SESSION_KEY, "visits"); }
  function recordAdventurer(localStore) { return recordOnce(localStore, ADVENTURER_KEY, "adventurers"); }

  /* 起動時の一括処理: 訪問 +1 → (冒険を始めている端末なら) 冒険者 +1 → 数を読み直す。
     自分の +1 を表示に含めるため、この順番で直列に実行する。
     失敗しても null が返るだけ (例外は出さない) */
  function boot(localStore, sessionStore, isAdventurer) {
    var chain;
    try { chain = recordVisit(sessionStore); } catch (e) { chain = Promise.resolve(false); }
    if (isAdventurer) {
      chain = chain.then(function () {
        try { return recordAdventurer(localStore); } catch (e) { return false; }
      });
    }
    return chain.then(function () { return fetchCounts(); })
      .catch(function () { return null; });
  }

  /* 3桁区切り (ロケールに依存しない自前実装) */
  function formatNumber(n) {
    return String(Math.max(0, Math.floor(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  /* トップ画面に出す世界観の一文 */
  function formatLine(counts) {
    return "これまで " + formatNumber(counts.visits) + "人の たびびとが この国を おとずれ、" +
      formatNumber(counts.adventurers) + "人が ぼうけんしゃに なった";
  }


  /* ---------- 遊んだ記録 (playlog, 3.670) ----------
     おうちの人が同意した端末だけ、クエスト・模試などの終了時に1件ずつ
     コレクション「mojinokuni_plays」へ記録を送る (名前・日時・級・結果)。
     同意はセーブとは別の端末単位キーで持ち、既定はOFF。OFFの間は
     通信自体を行わない。送信失敗 (ルール未許可の403・オフライン等) は
     握りつぶし、ゲーム本体に影響させない。再送はしない。 */
  var PLAYLOG_COLLECTION = "mojinokuni_plays";
  var PLAYLOG_CONSENT_KEY = "mojinokuni-playlog-consent";

  function playLogConsent(store) {
    try { return !!store && store.getItem(PLAYLOG_CONSENT_KEY) === "1"; }
    catch (e) { return false; }
  }
  function setPlayLogConsent(store, on) {
    try {
      if (!store) return false;
      if (on) store.setItem(PLAYLOG_CONSENT_KEY, "1");
      else store.removeItem(PLAYLOG_CONSENT_KEY);
      return true;
    } catch (e) { return false; }
  }
  function intField(n) { return { integerValue: String(Math.max(0, Math.floor(Number(n) || 0))) }; }
  function recordPlay(store, rec) {
    if (!playLogConsent(store)) return Promise.resolve(false);
    var f = fetchFn();
    if (!f || !rec) return Promise.resolve(false);
    var fields = {
      name: { stringValue: String(rec.name || "").slice(0, 50) },
      mode: { stringValue: String(rec.mode || "quest").slice(0, 30) },
      grade: intField(rec.grade),
      at: { timestampValue: new Date().toISOString() },
      appVersion: { stringValue: String(rec.appVersion || "").slice(0, 20) }
    };
    if (typeof rec.anonId === "string" && rec.anonId) fields.anonId = { stringValue: rec.anonId.slice(0, 64) };
    if (typeof rec.correct === "number" && isFinite(rec.correct)) fields.correct = intField(rec.correct);
    if (typeof rec.total === "number" && isFinite(rec.total)) fields.total = intField(rec.total);
    if (typeof rec.score === "number" && isFinite(rec.score)) fields.score = intField(rec.score);
    return f(BASE + "/" + PLAYLOG_COLLECTION, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: fields })
    }).then(function (res) { return !!(res && res.ok); })
      .catch(function () { return false; });
  }

  var Stats = {
    PROJECT: PROJECT, COLLECTION: COLLECTION,
    VISIT_SESSION_KEY: VISIT_SESSION_KEY, ADVENTURER_KEY: ADVENTURER_KEY,
    increment: increment, fetchCounts: fetchCounts,
    recordVisit: recordVisit, recordAdventurer: recordAdventurer,
    boot: boot, formatNumber: formatNumber, formatLine: formatLine,
    PLAYLOG_COLLECTION: PLAYLOG_COLLECTION, PLAYLOG_CONSENT_KEY: PLAYLOG_CONSENT_KEY,
    playLogConsent: playLogConsent, setPlayLogConsent: setPlayLogConsent, recordPlay: recordPlay
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Stats;
  global.MojiStats = Stats;
})(typeof window !== "undefined" ? window : globalThis);
