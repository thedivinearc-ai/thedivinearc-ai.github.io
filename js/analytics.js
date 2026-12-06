/* もじのくに Google Analytics 計測の受け口 (instrumentation)
   測定IDは MEASUREMENT_ID の1か所だけに置く。空文字の間は gtag.js を読み込まず、
   track() は完全に無動作 (no-op)。ID を差し込めば即計測が始まる。
   個人情報は送らない: 送るのはイベント名と、数値・カテゴリだけのパラメータ
   (分野、★ランク、正解数、討伐成否、レベル等) のみ。プレイヤー名などは絶対に含めない。
   読み込みや送信に失敗してもゲーム本体には一切影響しない (全処理を try/catch で隔離)。 */
(function (global) {
  "use strict";

  /* ★ GA測定IDはここにだけ設定する (例: "G-XXXXXXXXXX")。空の間は計測しない */
  var MEASUREMENT_ID = "G-CF1XN0TBP6";

  var loaded = false;

  function enabled() {
    return typeof MEASUREMENT_ID === "string" && MEASUREMENT_ID.length > 0;
  }

  /* gtag.js を動的に読み込む (ID が空なら何もしない)。失敗しても例外を外に出さない */
  function load() {
    if (loaded || !enabled()) return;
    loaded = true;
    try {
      var doc = global.document;
      if (!doc || !doc.createElement || !doc.head) return;
      global.dataLayer = global.dataLayer || [];
      global.gtag = global.gtag || function () { global.dataLayer.push(arguments); };
      global.gtag("js", new Date());
      global.gtag("config", MEASUREMENT_ID);
      var s = doc.createElement("script");
      s.async = true;
      s.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(MEASUREMENT_ID);
      doc.head.appendChild(s);
    } catch (e) { /* 計測の失敗でゲームを止めない */ }
  }

  /* パラメータの無害化: 文字列・数値・真偽値だけを通し、それ以外は捨てる。
     文字列は短く切り、想定外の値 (名前など) が紛れ込まないようにする */
  function sanitize(params) {
    var out = {};
    if (!params || typeof params !== "object") return out;
    Object.keys(params).forEach(function (k) {
      var v = params[k];
      if (typeof v === "number" && isFinite(v)) out[k] = v;
      else if (typeof v === "boolean") out[k] = v;
      else if (typeof v === "string" && v.length > 0) out[k] = v.slice(0, 100);
    });
    return out;
  }

  /* イベント送信ヘルパー。ID が空の間は no-op */
  function track(eventName, params) {
    if (!enabled()) return;
    if (typeof eventName !== "string" || !eventName) return;
    try {
      load();
      if (typeof global.gtag === "function") {
        global.gtag("event", eventName, sanitize(params));
      }
    } catch (e) { /* 計測の失敗でゲームを止めない */ }
  }

  var Analytics = {
    MEASUREMENT_ID: MEASUREMENT_ID,
    enabled: enabled,
    track: track
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Analytics;
  global.MojiAnalytics = Analytics;

  /* ID が設定済みなら即読み込みを開始する (空なら何も起きない) */
  load();
})(typeof window !== "undefined" ? window : globalThis);
