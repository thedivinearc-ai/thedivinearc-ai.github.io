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


  /* ---------- ランキング (3.680) ----------
     図鑑に集めたモンスター数 (全級合計) のランキング。1匿名ID=1ドキュメント
     (ドキュメントID=匿名ID) でベストスコア1行を構造で保証する。
     掲載はおうちの人の同意制 (既定OFF、端末単位キー)。同意OFFでは送信しない。
     名前は「名前#識別コード (匿名ID先頭4文字)」で表示し、同名でも区別できる。
     名前を変えても匿名IDとスコアは引き継ぐ (同じドキュメントを更新する)。
     掲載をやめると hidden=true にして一覧から消す。
     ルール未許可・失敗時は例外を出さず false / null (ゲームに影響しない)。 */
  var RANKING_COLLECTION = "mojinokuni_ranking";
  var RANKING_CONSENT_KEY = "mojinokuni-ranking-consent";
  var RANKING_SUBMITTED_KEY = "mojinokuni-ranking-submitted";

  function rankingConsent(store) {
    try { return !!store && store.getItem(RANKING_CONSENT_KEY) === "1"; }
    catch (e) { return false; }
  }
  function setRankingConsent(store, on) {
    try {
      if (!store) return false;
      if (on) store.setItem(RANKING_CONSENT_KEY, "1");
      else store.removeItem(RANKING_CONSENT_KEY);
      return true;
    } catch (e) { return false; }
  }
  function shortCode(anonId) {
    return String(anonId || "").slice(0, 4);
  }
  /* 日替わり枠 (3.681): 今日ふえた数・今週ふえた数・通算の3ボード。
     日付は端末のローカル日付。週は月曜始まりで、週の月曜の日付をキーにする */
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function dayKeyOf(date) {
    var d = date instanceof Date ? date : new Date(date);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function weekKeyOf(date) {
    var d = date instanceof Date ? new Date(date.getTime()) : new Date(date);
    var dow = (d.getDay() + 6) % 7; // 月曜=0
    d.setDate(d.getDate() - dow);
    return dayKeyOf(d);
  }
  function monthKeyOf(date) {
    var d = date instanceof Date ? date : new Date(date);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  }
  function rankingDocUrl(anonId) {
    return BASE + "/" + RANKING_COLLECTION + "/" + encodeURIComponent(anonId);
  }
  /* スコア送信。同意OFF・匿名IDなし・前回送信から進歩なし (スコアも名前も同じ)
     なら通信しない。ベストスコアだけが残るよう、前回より低いスコアは送らない */
  function submitRanking(store, rec) {
    if (!rankingConsent(store)) return Promise.resolve(false);
    var f = fetchFn();
    if (!f || !rec || !rec.anonId) return Promise.resolve(false);
    var score = Math.max(0, Math.floor(Number(rec.score) || 0));
    var name = String(rec.name || "").slice(0, 50);
    var now = rec.now ? new Date(rec.now) : new Date();
    var todayKey = dayKeyOf(now);
    var thisWeekKey = weekKeyOf(now);
    var thisMonthKey = monthKeyOf(now);
    var last = null;
    try { last = JSON.parse(store.getItem(RANKING_SUBMITTED_KEY) || "null"); } catch (e) { last = null; }
    if (last && last.anonId !== rec.anonId) last = null;
    if (last && score <= last.score && name === last.name) {
      return Promise.resolve(false);
    }
    /* 今日・今週ふえた数。初回送信は基準作りで増加0 (いきなり今日の1番にしない) */
    var gain = last ? Math.max(0, score - last.score) : 0;
    var dayGain = (last && last.dayKey === todayKey ? (last.dayGain || 0) : 0) + gain;
    var weekGain = (last && last.weekKey === thisWeekKey ? (last.weekGain || 0) : 0) + gain;
    var monthGain = (last && last.monthKey === thisMonthKey ? (last.monthGain || 0) : 0) + gain;
    var fields = {
      name: { stringValue: name },
      anonId: { stringValue: String(rec.anonId).slice(0, 64) },
      score: intField(score),
      conquered: intField(rec.conquered),
      grade: intField(rec.grade),
      dayKey: { stringValue: todayKey },
      dayGain: intField(dayGain),
      weekKey: { stringValue: thisWeekKey },
      weekGain: intField(weekGain),
      monthKey: { stringValue: thisMonthKey },
      monthGain: intField(monthGain),
      hidden: { booleanValue: false },
      updatedAt: { timestampValue: new Date().toISOString() },
      appVersion: { stringValue: String(rec.appVersion || "").slice(0, 20) }
    };
    return f(rankingDocUrl(rec.anonId), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: fields })
    }).then(function (res) {
      if (res && res.ok) {
        try { store.setItem(RANKING_SUBMITTED_KEY, JSON.stringify({ anonId: rec.anonId, score: score, name: name, dayKey: todayKey, dayGain: dayGain, weekKey: thisWeekKey, weekGain: weekGain, monthKey: thisMonthKey, monthGain: monthGain })); } catch (e) {}
        return true;
      }
      return false;
    }).catch(function () { return false; });
  }
  /* 掲載をやめる: hidden=true にして一覧から消す */
  function withdrawRanking(store, anonId) {
    var f = fetchFn();
    if (!f || !anonId) return Promise.resolve(false);
    var fields = {
      name: { stringValue: "" },
      anonId: { stringValue: String(anonId).slice(0, 64) },
      score: { integerValue: "-1" },
      hidden: { booleanValue: true },
      updatedAt: { timestampValue: new Date().toISOString() }
    };
    return f(rankingDocUrl(anonId), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: fields })
    }).then(function (res) {
      if (res && res.ok) {
        try { store.removeItem(RANKING_SUBMITTED_KEY); } catch (e) {}
        return true;
      }
      return false;
    }).catch(function () { return false; });
  }
  function parseRankingDocs(data) {
    var docs = (data && data.documents) || [];
    return docs.map(function (d) {
      var fl = d.fields || {};
      function iv(k) { return fl[k] ? parseInt(fl[k].integerValue, 10) : 0; }
      function sv(k) { return fl[k] && fl[k].stringValue ? fl[k].stringValue : ""; }
      return {
        name: sv("name"), anonId: sv("anonId"),
        score: iv("score"), conquered: iv("conquered"), grade: iv("grade"),
        dayKey: sv("dayKey"), dayGain: iv("dayGain"),
        weekKey: sv("weekKey"), weekGain: iv("weekGain"),
        monthKey: sv("monthKey"), monthGain: iv("monthGain"),
        hidden: !!(fl.hidden && fl.hidden.booleanValue)
      };
    }).filter(function (r) { return !r.hidden && r.score >= 0 && r.name; });
  }
  function fetchRankingPage(orderField) {
    var f = fetchFn();
    if (!f) return Promise.resolve(null);
    var url = BASE + "/" + RANKING_COLLECTION + "?orderBy=" + encodeURIComponent(orderField + " desc") + "&pageSize=100";
    return f(url, { method: "GET" }).then(function (res) {
      if (!res || !res.ok) return null;
      return res.json();
    }).then(function (data) {
      return data ? parseRankingDocs(data) : null;
    }).catch(function () { return null; });
  }
  /* ランキング取得 (通算)。失敗・ルール未許可なら null (= 準備中表示) */
  function fetchRanking(limit) {
    return fetchRankingPage("score").then(function (rows) {
      if (!rows) return null;
      rows.sort(function (a, b) { return b.score - a.score || b.conquered - a.conquered; });
      return rows.slice(0, limit || 50);
    });
  }
  /* 4ボード取得 (今日/今週/今月/通算)。どれか失敗したら null */
  function fetchRankingBoards(limit, now) {
    var todayKey = dayKeyOf(now || new Date());
    var thisWeekKey = weekKeyOf(now || new Date());
    var thisMonthKey = monthKeyOf(now || new Date());
    var lim = limit || 50;
    return Promise.all([
      fetchRankingPage("dayGain"),
      fetchRankingPage("weekGain"),
      fetchRankingPage("monthGain"),
      fetchRankingPage("score")
    ]).then(function (r) {
      if (!r[0] || !r[1] || !r[2] || !r[3]) return null;
      var today = r[0].filter(function (x) { return x.dayKey === todayKey && x.dayGain > 0; });
      today.sort(function (a, b) { return b.dayGain - a.dayGain || b.score - a.score; });
      var week = r[1].filter(function (x) { return x.weekKey === thisWeekKey && x.weekGain > 0; });
      week.sort(function (a, b) { return b.weekGain - a.weekGain || b.score - a.score; });
      var month = r[2].filter(function (x) { return x.monthKey === thisMonthKey && x.monthGain > 0; });
      month.sort(function (a, b) { return b.monthGain - a.monthGain || b.score - a.score; });
      var total = r[3].slice();
      total.sort(function (a, b) { return b.score - a.score || b.conquered - a.conquered; });
      return { today: today.slice(0, lim), week: week.slice(0, lim), month: month.slice(0, lim), total: total.slice(0, lim) };
    }).catch(function () { return null; });
  }


  /* ---------- 規約同意とクラウドバックアップ ----------
     基本はローカルセーブ。なんかあったとき用に、おうちの人が規約に同意し
     暗証番号 (PIN) を設定した端末だけ、セーブを暗号化してサーバーへ
     バックアップする。ドキュメントID=匿名ID。中身は PIN から作る鍵で
     AES-GCM 暗号化するので、サーバー側に名前・進捗の平文は置かない。
     復旧は ID + PIN。PIN を忘れると復旧できない (その旨を画面に明記)。
     同意すると遊んだ記録の送信とランキング掲載も有効になる (同意の一本化)。
     失敗は握りつぶし、ゲーム本体に影響させない。 */
  var TERMS_KEY = "mojinokuni-terms";
  var TERMS_VERSION = 1;
  var CLOUD_COLLECTION = "mojinokuni_saves";
  var CLOUD_PIN_KEY = "mojinokuni-cloud-pin";
  var CLOUD_LAST_KEY = "mojinokuni-cloud-last";

  function termsState(store) {
    try {
      var v = JSON.parse(store.getItem(TERMS_KEY) || "null");
      if (v && typeof v.agreed === "boolean") return v;
    } catch (e) {}
    return null;
  }
  function setTerms(store, agreed) {
    try {
      store.setItem(TERMS_KEY, JSON.stringify({ v: TERMS_VERSION, agreed: !!agreed, at: new Date().toISOString() }));
      if (agreed) { setPlayLogConsent(store, true); setRankingConsent(store, true); }
      return true;
    } catch (e) { return false; }
  }
  function cloudPin(store) {
    try { return store.getItem(CLOUD_PIN_KEY) || ""; } catch (e) { return ""; }
  }
  function setCloudPin(store, pin) {
    try {
      if (pin) store.setItem(CLOUD_PIN_KEY, String(pin));
      else store.removeItem(CLOUD_PIN_KEY);
      return true;
    } catch (e) { return false; }
  }
  function subtle() {
    try { return (global.crypto && global.crypto.subtle) ? global.crypto.subtle : null; } catch (e) { return null; }
  }
  function b64encode(buf) {
    var bytes = new Uint8Array(buf), bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return global.btoa(bin);
  }
  function b64decode(str) {
    var bin = global.atob(str), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function deriveKey(pin, anonId) {
    var sc = subtle();
    if (!sc) return Promise.reject(new Error("no subtle"));
    var enc = new global.TextEncoder();
    return sc.importKey("raw", enc.encode(String(pin)), "PBKDF2", false, ["deriveKey"]).then(function (base) {
      return sc.deriveKey(
        { name: "PBKDF2", salt: enc.encode("mojinokuni:" + anonId), iterations: 100000, hash: "SHA-256" },
        base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    });
  }
  function encryptSave(pin, anonId, json) {
    var sc = subtle();
    if (!sc) return Promise.reject(new Error("no subtle"));
    var iv = global.crypto.getRandomValues(new Uint8Array(12));
    return deriveKey(pin, anonId).then(function (key) {
      return sc.encrypt({ name: "AES-GCM", iv: iv }, key, new global.TextEncoder().encode(json));
    }).then(function (buf) {
      return { iv: b64encode(iv.buffer), data: b64encode(buf) };
    });
  }
  function decryptSave(pin, anonId, ivB64, dataB64) {
    var sc = subtle();
    if (!sc) return Promise.reject(new Error("no subtle"));
    return deriveKey(pin, anonId).then(function (key) {
      return sc.decrypt({ name: "AES-GCM", iv: b64decode(ivB64) }, key, b64decode(dataB64));
    }).then(function (buf) {
      return new global.TextDecoder().decode(buf);
    });
  }
  function cloudDocUrl(anonId) {
    return BASE + "/" + CLOUD_COLLECTION + "/" + encodeURIComponent(anonId);
  }
  /* バックアップ送信。規約同意 + PIN 設定済みの端末だけ。前回と同じ中身なら送らない */
  function backupSave(store, anonId, saveJson, appVersion) {
    var t = termsState(store);
    if (!t || !t.agreed) return Promise.resolve(false);
    var pin = cloudPin(store);
    var f = fetchFn();
    if (!f || !pin || !anonId || !saveJson) return Promise.resolve(false);
    var hash = 0;
    for (var i = 0; i < saveJson.length; i++) { hash = ((hash << 5) - hash + saveJson.charCodeAt(i)) | 0; }
    var mark = anonId + ":" + saveJson.length + ":" + hash;
    try { if (store.getItem(CLOUD_LAST_KEY) === mark) return Promise.resolve(false); } catch (e) {}
    return encryptSave(pin, anonId, saveJson).then(function (enc) {
      var fields = {
        iv: { stringValue: enc.iv },
        data: { stringValue: enc.data },
        updatedAt: { timestampValue: new Date().toISOString() },
        appVersion: { stringValue: String(appVersion || "").slice(0, 20) }
      };
      return f(cloudDocUrl(anonId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: fields })
      });
    }).then(function (res) {
      if (res && res.ok) {
        try { store.setItem(CLOUD_LAST_KEY, mark); } catch (e) {}
        return true;
      }
      return false;
    }).catch(function () { return false; });
  }
  /* 復旧: ID + PIN でセーブJSON文字列を取り戻す。失敗・PIN違いは null */
  function restoreSave(anonId, pin) {
    var f = fetchFn();
    if (!f || !anonId || !pin) return Promise.resolve(null);
    return f(cloudDocUrl(anonId), { method: "GET" }).then(function (res) {
      if (!res || !res.ok) return null;
      return res.json();
    }).then(function (doc) {
      if (!doc || !doc.fields || !doc.fields.data || !doc.fields.iv) return null;
      return decryptSave(pin, anonId, doc.fields.iv.stringValue, doc.fields.data.stringValue);
    }).catch(function () { return null; });
  }
  /* バックアップ削除: 空データで上書きする (delete はルールで不許可) */
  function deleteCloudSave(store, anonId) {
    var f = fetchFn();
    if (!f || !anonId) return Promise.resolve(false);
    var fields = {
      iv: { stringValue: "" },
      data: { stringValue: "" },
      updatedAt: { timestampValue: new Date().toISOString() },
      appVersion: { stringValue: "" }
    };
    return f(cloudDocUrl(anonId), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: fields })
    }).then(function (res) {
      if (res && res.ok) {
        try { store.removeItem(CLOUD_LAST_KEY); } catch (e) {}
        return true;
      }
      return false;
    }).catch(function () { return false; });
  }

  /* ---------- 週次レポート送信先 ----------
     学習の週次レポートを本人・両親の最大3アドレスへ送るための設定。
     アドレスは個人情報なので、セーブ本体には入れず端末ローカルの
     専用キーにだけ保存する (引き継ぎコードにも含まれない)。
     ここでは通信を一切しない。実際の送信はサーバー側の仕組みが
     できてからで、その際も規約同意済み＋明示の登録操作をした
     端末だけが対象になる想定 (設計メモ research/weekly_report_design_2026-12-17.md)。
     GA4・ランキング・遊んだ記録へアドレスを送ることは絶対にしない。 */
  var WEEKLY_REPORT_KEY = "mojinokuni-weekly-report";
  var WEEKLY_REPORT_ROLES = ["self", "parent1", "parent2"];

  /* メール形式チェック。完全なRFC準拠ではなく、打ち間違いを止める実用範囲。
     空白・連続ドット・ドメインにドットなし等を弾く。日本語ドメインは
     punycode (xn--…) 表記のみ受け付ける */
  function validEmail(email) {
    if (typeof email !== "string") return false;
    var e = email.trim();
    if (!e || e.length > 254) return false;
    if (/[\s<>()\[\]\\,;:"']/.test(e)) return false;
    var parts = e.split("@");
    if (parts.length !== 2) return false;
    var local = parts[0], domain = parts[1];
    if (!local || local.length > 64) return false;
    if (local.charAt(0) === "." || local.charAt(local.length - 1) === ".") return false;
    if (local.indexOf("..") >= 0 || domain.indexOf("..") >= 0) return false;
    if (!/^[A-Za-z0-9.!#$%&'*+\-/=?^_`{|}~]+$/.test(local)) return false;
    var labels = domain.split(".");
    if (labels.length < 2) return false;
    for (var i = 0; i < labels.length; i++) {
      if (!/^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$/.test(labels[i])) return false;
    }
    if (!/^[A-Za-z]{2,}$/.test(labels[labels.length - 1])) return false;
    return true;
  }
  function emptyWeeklyRecipients() { return { self: "", parent1: "", parent2: "" }; }
  /* 保存値を読む。壊れていても空設定として扱い、例外を出さない */
  function weeklyRecipients(store) {
    var out = emptyWeeklyRecipients();
    try {
      var v = JSON.parse(store.getItem(WEEKLY_REPORT_KEY) || "null");
      if (v && v.recipients) {
        WEEKLY_REPORT_ROLES.forEach(function (role) {
          var e = v.recipients[role];
          if (typeof e === "string" && validEmail(e)) out[role] = e.trim();
        });
      }
    } catch (e) {}
    return out;
  }
  function saveWeeklyRecipients(store, recipients) {
    try {
      store.setItem(WEEKLY_REPORT_KEY, JSON.stringify({
        v: 1, recipients: recipients, updatedAt: new Date().toISOString()
      }));
      return true;
    } catch (e) { return false; }
  }
  /* 1件保存。空文字はその枠の削除として扱う。
     別枠と重複するアドレスは受け付けない (同じ人に2通送らないため) */
  function setWeeklyRecipient(store, role, email) {
    if (WEEKLY_REPORT_ROLES.indexOf(role) < 0) return { ok: false, error: "送信先の種類が正しくありません" };
    var e = typeof email === "string" ? email.trim() : "";
    var cur = weeklyRecipients(store);
    if (!e) {
      cur[role] = "";
      return saveWeeklyRecipients(store, cur) ? { ok: true, recipients: cur } : { ok: false, error: "保存できませんでした" };
    }
    if (!validEmail(e)) return { ok: false, error: "メールアドレスの形式を確認してください" };
    for (var i = 0; i < WEEKLY_REPORT_ROLES.length; i++) {
      var other = WEEKLY_REPORT_ROLES[i];
      if (other !== role && cur[other] && cur[other].toLowerCase() === e.toLowerCase()) {
        return { ok: false, error: "同じアドレスが別の送信先に登録されています" };
      }
    }
    cur[role] = e;
    return saveWeeklyRecipients(store, cur) ? { ok: true, recipients: cur } : { ok: false, error: "保存できませんでした" };
  }
  function clearWeeklyRecipient(store, role) { return setWeeklyRecipient(store, role, ""); }
  function clearWeeklyRecipients(store) {
    try { store.removeItem(WEEKLY_REPORT_KEY); return true; } catch (e) { return false; }
  }
  function weeklyRecipientList(store) {
    var r = weeklyRecipients(store);
    return WEEKLY_REPORT_ROLES.map(function (role) { return r[role]; }).filter(function (e) { return !!e; });
  }
  /* レポート本文の組み立て (送信側が使う想定の純粋関数)。
     アドレスは本文に入れない。数字は呼び出し側が実測値だけを渡すこと */
  function buildWeeklyReportText(data) {
    data = data || {};
    var lines = [];
    lines.push("もじのくに 週次レポート" + (data.playerName ? "（" + data.playerName + "さん）" : ""));
    if (data.weekLabel) lines.push("対象期間：" + data.weekLabel);
    if (typeof data.sessions === "number") lines.push("学習回数：" + data.sessions + "回");
    if (typeof data.total === "number" && typeof data.correct === "number") {
      var rate = data.total > 0 ? Math.round(data.correct / data.total * 100) : 0;
      lines.push("解答数：" + data.total + "問／正解：" + data.correct + "問（正解率 " + rate + "%）");
    }
    if (Array.isArray(data.weakFields) && data.weakFields.length) {
      lines.push("苦手かも知れない分野：" + data.weakFields.join("、"));
    }
    if (typeof data.streak === "number") lines.push("連続学習：" + data.streak + "日");
    lines.push("");
    lines.push("※このレポートは、おうちの人モードで登録された送信先へお送りしています。");
    lines.push("※配信の停止・送信先の変更は、おうちの人モードからいつでもできます。");
    return lines.join("\n");
  }

  var Stats = {
    PROJECT: PROJECT, COLLECTION: COLLECTION,
    VISIT_SESSION_KEY: VISIT_SESSION_KEY, ADVENTURER_KEY: ADVENTURER_KEY,
    increment: increment, fetchCounts: fetchCounts,
    recordVisit: recordVisit, recordAdventurer: recordAdventurer,
    boot: boot, formatNumber: formatNumber, formatLine: formatLine,
    PLAYLOG_COLLECTION: PLAYLOG_COLLECTION, PLAYLOG_CONSENT_KEY: PLAYLOG_CONSENT_KEY,
    playLogConsent: playLogConsent, setPlayLogConsent: setPlayLogConsent, recordPlay: recordPlay,
    RANKING_COLLECTION: RANKING_COLLECTION, RANKING_CONSENT_KEY: RANKING_CONSENT_KEY,
    rankingConsent: rankingConsent, setRankingConsent: setRankingConsent,
    shortCode: shortCode, submitRanking: submitRanking,
    withdrawRanking: withdrawRanking, fetchRanking: fetchRanking,
    fetchRankingBoards: fetchRankingBoards, dayKeyOf: dayKeyOf, weekKeyOf: weekKeyOf, monthKeyOf: monthKeyOf,
    TERMS_KEY: TERMS_KEY, termsState: termsState, setTerms: setTerms,
    CLOUD_COLLECTION: CLOUD_COLLECTION, cloudPin: cloudPin, setCloudPin: setCloudPin,
    encryptSave: encryptSave, decryptSave: decryptSave,
    backupSave: backupSave, restoreSave: restoreSave, deleteCloudSave: deleteCloudSave,
    WEEKLY_REPORT_KEY: WEEKLY_REPORT_KEY, WEEKLY_REPORT_ROLES: WEEKLY_REPORT_ROLES,
    validEmail: validEmail, weeklyRecipients: weeklyRecipients,
    setWeeklyRecipient: setWeeklyRecipient, clearWeeklyRecipient: clearWeeklyRecipient,
    clearWeeklyRecipients: clearWeeklyRecipients, weeklyRecipientList: weeklyRecipientList,
    buildWeeklyReportText: buildWeeklyReportText
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Stats;
  global.MojiStats = Stats;
})(typeof window !== "undefined" ? window : globalThis);
