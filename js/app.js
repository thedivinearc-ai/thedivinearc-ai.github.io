/* もじのくに 第1弾 メインアプリ */
(function () {
  "use strict";
  var Core = window.MojiCore;
  var Gacha = window.MojiGacha; // プロトタイプ3: ガチャ + サポート編成
  var storage = window.localStorage;
  var save = Core.loadSave(storage);
  /* アカウントゲート (3.750): まなびの星で付けた名前+ID が無いと詳細版へ直接入れない。
     受け取り・保存は share-import.js (#account= フラグメント→端末内キー) が担当し、
     ここでは保存済みアカウントを読むだけ。既存セーブには触らない。 */
  var ACCOUNT_KEY = "mojinokuni-account-v1";
  function loadAccount() {
    try {
      if (window.KankenShare && window.KankenShare.loadAccount) return window.KankenShare.loadAccount(storage);
      var a = JSON.parse(storage.getItem(ACCOUNT_KEY) || "null");
      if (!a || a.v !== 1 || typeof a.name !== "string" || typeof a.id !== "string") return null;
      var name = a.name.replace(/[\u0000-\u001F\u007F]/g, "").trim();
      var id = a.id.replace(/[\u0000-\u001F\u007F]/g, "").trim();
      if (!name || name.length > 24 || !id || id.length > 64 || /[\s<>"'&]/.test(id)) return null;
      return { v: 1, name: name, id: id };
    } catch (e) { return null; }
  }
  var account = loadAccount();
  var today = Core.todayStr();
  /* 管理者設定 (端末内・別キー保存)。既定値は「プレミアムゲートOFF・全機能表示」。
     プレミアムゲートの実体はこの設定で、Core.PREMIUM_ENFORCED は同期用の一括フラグ */
  var adminSettings = Core.loadAdminSettings(storage);
  Core.syncPremiumFlag(adminSettings);
  function adminOn(id) { return Core.featureEnabled(adminSettings, id); }
  function storeAdmin() {
    Core.storeAdminSettings(storage, adminSettings);
    Core.syncPremiumFlag(adminSettings);
  }

  var KANJI = {};   // char -> entry
  KANJI_DATA.forEach(function (e) { KANJI[e.k] = e; });
  var FIELDS6 = ["書き取り", "読み", "熟語", "部首", "総画数", "送り仮名", "同音・同訓", "対義語・類義語"];
  /* 五級の分野構成 (検品済み): 三字熟語は六級だけの形式なので入れない。
     四字熟語・誤字訂正を加え、熟語の構成と音と訓は「熟語」分野に寄せる (六級の熟語分野と同じ枠) */
  var FIELDS5 = ["書き取り", "読み", "部首", "総画数", "送り仮名", "同音・同訓", "対義語・類義語", "四字熟語", "誤字訂正", "熟語"];
  var DIFF_RANK = { "易": 1, "中": 2, "難": 3 };

  /* ================= 級 (漢検の級) ================= */
  // 選択中の漢検の級: 6=六級 (累計835字・小5まで) / 5=五級 (累計1,026字・小6まで) /
  // 9=九級 (累計240字・小2まで、3.640で本実装)。7級・8級・10級は順次追加する
  var IMPLEMENTED_GRADES = [6, 5, 9, 7, 8, 10]; // 冒険モードで選べる級 (本実装済み)
  var GRADE_SCHOOL_YEAR = { 10: 1, 9: 2, 8: 3, 7: 4, 6: 5, 5: 6 }; // 級 -> その級の新規学年 (= 累計の上限学年)
  var GRADE_LABELS = { 10: "十級", 9: "九級", 8: "八級", 7: "七級", 6: "六級", 5: "五級" };
  function currentKankenGrade() { return IMPLEMENTED_GRADES.indexOf(save.grade) >= 0 ? save.grade : 6; }
  // 級ごとの分野 (公式の出題分野に準拠。九級・十級は 読み/書き取り/筆順・画数 のみ)
  var FIELDS9 = ["書き取り", "読み", "総画数"];
  var FIELDS10 = ["書き取り", "読み", "総画数"];
  var FIELDS8 = ["書き取り", "読み", "部首", "総画数", "送り仮名", "対義語・類義語"];
  var FIELDS7 = ["書き取り", "読み", "部首", "総画数", "送り仮名", "同音・同訓", "対義語・類義語", "熟語"];
  var FIELDS_BY_GRADE = { 6: FIELDS6, 5: FIELDS5, 9: FIELDS9, 8: FIELDS8, 7: FIELDS7, 10: FIELDS10 };
  function fieldsForGrade() { return FIELDS_BY_GRADE[currentKankenGrade()] || FIELDS6; }
  /* 受検予定日 "YYYY-MM-DD" を "M/D" 表記にする (ホームのカウントダウン用) */
  function examMonthDay(s) {
    var p = String(s || "").split("-");
    return p.length === 3 ? (+p[1]) + "/" + (+p[2]) : String(s || "");
  }
  function maxSchoolGrade() { return GRADE_SCHOOL_YEAR[currentKankenGrade()] || 5; }
  // 現在の級の対象範囲の漢字 (六級=学年1〜5 / 五級=学年1〜6)。進捗は漢字単位で共通なので、切替で消えることはない
  function entriesForGrade() {
    var m = maxSchoolGrade();
    return KANJI_DATA.filter(function (e) { return e.g <= m; });
  }
  function questionsForGrade() {
    var g = currentKankenGrade();
    return QUESTIONS.filter(function (q) { return q.grade === g; });
  }
  // 物語の導入文は「835体」固定だったので、現在の級の総数に差し替える (六級では従来どおり835体)
  function storyIntro() {
    return STORY.intro.replace("835体", entriesForGrade().length + "体");
  }

  /* ================= テーマ帯とチョコの成長段階 =================
     選択中の級の「帯」で、画面テーマ (CSS変数) と案内役チョコの成長段階が切り替わる土台。
     帯: elem=小学生 (六級・五級) / junior=中学生 (四級・三級・準二級) /
         senior=高校・一般 (二級・準一級) / legend=一級。
     テーマと段階は grade から導出するだけなので、セーブに新しい項目は持たない (旧セーブ互換を維持)。
     将来の級追加では、帯のテーマ (CSS) と段階の絵を足すだけで済む構造にする */
  var GRADE_BANDS = { "6": "elem", "5": "elem", "4": "junior", "3": "junior", "jun2": "junior", "2": "senior", "jun1": "senior", "1": "legend" };
  var BAND_CHOCO_STAGE = { elem: "kitten", junior: "adult", senior: "elder", legend: "nekomata" };
  var CHOCO_STAGE_NAMES = { kitten: "子猫", adult: "大人猫", elder: "老猫", nekomata: "猫又" };
  function bandForGrade(id) { return GRADE_BANDS[String(id)] || "elem"; }
  /* 利用者設定 (3.580)。プロフィールごとの設定オブジェクトを安全に引く */
  function userSettings() { return (save && save.settings) || {}; }
  function currentBand() {
    var manual = userSettings().themeBand; // テーマ帯の手動切替 (auto 以外が選ばれていたらそちらを優先)
    if (manual && manual !== "auto" && BAND_CHOCO_STAGE[manual]) return manual;
    return bandForGrade(currentKankenGrade());
  }
  function chocoStageForGrade(id) { return BAND_CHOCO_STAGE[bandForGrade(id)]; }
  function currentChocoStage() { return BAND_CHOCO_STAGE[currentBand()]; }
  // <html> と <body> に data-theme-band を付け、CSS変数でテーマを切り替える (DOMが無い環境では何もしない)
  function applyThemeBand() {
    try {
      var band = currentBand();
      var de = document.documentElement;
      if (de) {
        if (de.dataset) de.dataset.themeBand = band;
        else if (de.setAttribute) de.setAttribute("data-theme-band", band);
      }
      if (document.body && document.body.setAttribute) document.body.setAttribute("data-theme-band", band);
    } catch (e) { /* テーマ適用の失敗でゲームを止めない */ }
  }
  /* ================= ダーク/ライト切り替え (自動/ライト/ダークの3状態) =================
     端末ローカル保存のみ (セーブ本体に入れない)。自動は端末の prefers-color-scheme に従う。
     実効がダークのとき html/body に data-dark="1" を付け、CSS変数で暗色化する */
  var COLOR_MODE_KEY = "mojinokuni-colormode";
  function colorMode() {
    try { var v = storage.getItem(COLOR_MODE_KEY); return (v === "light" || v === "dark") ? v : "auto"; }
    catch (e) { return "auto"; }
  }
  function colorModeDark(mode, prefersDark) { return mode === "dark" || (mode === "auto" && !!prefersDark); }
  function applyColorMode() {
    try {
      var m = colorMode();
      var pd = false;
      try { pd = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); } catch (e) { pd = false; }
      var dark = colorModeDark(m, pd);
      var de = document.documentElement;
      if (de && de.setAttribute) { de.setAttribute("data-color-mode", m); de.setAttribute("data-dark", dark ? "1" : "0"); }
      if (document.body && document.body.setAttribute) { document.body.setAttribute("data-color-mode", m); document.body.setAttribute("data-dark", dark ? "1" : "0"); }
    } catch (e) { /* 表示切替の失敗でゲームを止めない */ }
  }

  /* ================= 効果音 (3.580) =================
     音源アセットは持たず、WebAudio の短いトーンで「正解・不正解・クリア」を鳴らす。
     設定 (settings.sound) が OFF の時は何もしない。音が出ない環境・失敗時は無音で続行する */
  var seCtx = null;
  function playSE(kind) {
    try {
      if (!userSettings().sound) return;
      var AC = (typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext)) || null;
      if (!AC) return;
      if (!seCtx) seCtx = new AC();
      if (seCtx.state === "suspended" && seCtx.resume) seCtx.resume();
      var notes = kind === "good" ? [660, 880] : kind === "clear" ? [523, 659, 784] : kind === "mid" ? [440] : [180];
      var t0 = seCtx.currentTime;
      notes.forEach(function (freq, i) {
        var osc = seCtx.createOscillator(), gain = seCtx.createGain();
        osc.type = kind === "bad" ? "square" : "sine";
        osc.frequency.value = freq;
        var start = t0 + i * 0.09, end = start + 0.12;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(kind === "bad" ? 0.05 : 0.12, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);
        osc.connect(gain); gain.connect(seCtx.destination);
        osc.start(start); osc.stop(end + 0.02);
      });
    } catch (e) { /* 効果音の失敗でゲームを止めない */ }
  }
  /* ふりがな (3.580): 読みが分かっている表示 (お手本など) だけに ruby を付ける。
     設定 OFF の時は従来どおりプレーンなテキスト */
  function furiHTML(text, reading) {
    if (userSettings().furigana && reading) return "<ruby>" + esc(text) + "<rt>" + esc(reading) + "</rt></ruby>";
    return esc(text);
  }

  /* 今日の目標 (利用者設定の dailyGoal) の進捗表示 (3.580)。ホームの今日のクエスト欄に出す */
  function goalLineHTML() {
    var goal = userSettings().dailyGoal || 30;
    var done = Core.todayAnswerCount(save, today);
    if (done >= goal) return '<p class="goalline done">🎉 今日の目標 ' + goal + '問 たっせい！（' + done + '問 こたえたよ）</p>';
    return '<p class="goalline">🎯 今日の目標： あと <b>' + (goal - done) + '</b> 問（' + done + ' / ' + goal + ' 問）</p>';
  }

  function persist() { Core.storeSave(storage, save); }
  /* GA計測フック (analytics.js)。未読込・ID未設定なら無動作。個人情報は送らない */
  function trackEvent(name, params) {
    try {
      if (window.MojiAnalytics) window.MojiAnalytics.track(name, params);
    } catch (e) { /* 計測の失敗でゲームを止めない */ }
  }
  /* 遊んだ記録の送信 (3.670)。おうちの人モードで同意した端末だけ送る。
     同意OFF・未読込・送信失敗のいずれでもゲームには影響しない */
  function recordPlayLog(mode, grade, correct, total, score) {
    try {
      if (window.MojiStats && window.MojiStats.recordPlay) {
        var hadAnonId = typeof save.anonId === "string" && !!save.anonId;
        var anonId = Core.ensureAnonId ? Core.ensureAnonId(save) : "";
        if (!hadAnonId && anonId) persist();
        window.MojiStats.recordPlay(storage, {
          name: Core.playerName(save), anonId: anonId, mode: mode, grade: grade,
          correct: correct, total: total, score: score, appVersion: Core.APP_VERSION
        });
        /* クラウドバックアップ (なんかあったとき用)。規約同意+PIN設定済みの
           端末だけ、暗号化して送る。基本はローカルセーブが正 */
        if (window.MojiStats.backupSave) {
          persist();
          window.MojiStats.backupSave(storage, anonId, storage.getItem(Core.SAVE_KEY) || "", Core.APP_VERSION);
        }
      }
    } catch (e) { /* 記録の失敗でゲームを止めない */ }
  }
  /* ランキング (3.680): 図鑑に集めたモンスター数 (全級合計) がスコア。
     掲載はおうちの人モードの同意制 (既定OFF)。同意OFFでは何も送らない */
  function zukanCounts() {
    var d = 0, c = 0;
    Object.keys(save.monsters || {}).forEach(function (k) {
      var st = Core.monsterStatus(save, k);
      if (st === "defeated" || st === "conquered") d++;
      if (st === "conquered") c++;
    });
    return { defeated: d, conquered: c };
  }
  function maybeSubmitRanking() {
    try {
      if (!window.MojiStats || !window.MojiStats.submitRanking) return;
      if (!window.MojiStats.rankingConsent(storage)) return;
      var hadAnonId = typeof save.anonId === "string" && !!save.anonId;
      var anonId = Core.ensureAnonId ? Core.ensureAnonId(save) : "";
      if (!hadAnonId && anonId) persist();
      var counts = zukanCounts();
      window.MojiStats.submitRanking(storage, {
        name: Core.playerName(save), anonId: anonId,
        score: counts.defeated, conquered: counts.conquered,
        grade: currentKankenGrade(), appVersion: Core.APP_VERSION
      });
    } catch (e) { /* ランキングの失敗でゲームを止めない */ }
  }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function entryOf(k) { return KANJI[k]; }

  /* ================= モンスターSVG (部首タイプ×色×飾り) ================= */
  var SHAPES = {
    drop: '<path d="M50 4 C50 4 19 46 19 66 a31 31 0 0 0 62 0 C81 46 50 4 50 4 Z"/>',
    leaf: '<path d="M50 6 C79 18 89 47 77 71 C65 93 35 93 23 71 C11 47 21 18 50 6 Z"/>',
    flame: '<path d="M50 3 C59 22 75 33 75 58 a25 25 0 0 1 -50 0 C25 33 41 22 50 3 Z"/>',
    rock: '<polygon points="18,82 27,40 50,24 74,37 83,82"/>',
    hex: '<polygon points="50,7 87,28 87,72 50,93 13,72 13,28"/>',
    round: '<circle cx="50" cy="55" r="39"/>',
    bubble: '<rect x="13" y="20" width="74" height="57" rx="18"/><polygon points="38,74 34,93 55,77"/>',
    cloud: '<path d="M26 80 a17 17 0 0 1 1-33 a21 21 0 0 1 39-9 a16 16 0 0 1 13 42 Z"/>',
    oval: '<ellipse cx="50" cy="57" rx="37" ry="31"/>',
    heart: '<path d="M50 86 C19 61 15 38 30 25 C42 15 50 25 50 33 C50 25 58 15 70 25 C85 38 81 61 50 86 Z"/>',
    apple: '<circle cx="50" cy="60" r="32"/><path d="M50 30 C50 20 56 14 64 12" stroke-width="5" fill="none"/>',
    spool: '<rect x="27" y="24" width="46" height="54" rx="8"/><line x1="27" y1="42" x2="73" y2="42"/><line x1="27" y1="60" x2="73" y2="60"/>',
    eye: '<circle cx="50" cy="52" r="40"/>',
    blob: '<path d="M50 12 C74 12 88 32 88 55 C88 79 72 90 50 90 C28 90 12 79 12 55 C12 32 26 12 50 12 Z"/>'
  };
  var DECOS = [
    '<polygon points="30,16 22,2 40,8" fill="#fff" opacity="0.85"/><polygon points="70,16 78,2 60,8" fill="#fff" opacity="0.85"/>',
    '<path d="M50 10 C44 0 32 -2 26 4 C34 10 44 12 50 10 Z" fill="#3f9e4d"/>',
    '<polygon points="50,0 53,7 61,7 55,12 57,19 50,15 43,19 45,12 39,7 47,7" fill="#ffd94d"/>',
    '<line x1="50" y1="12" x2="50" y2="2" stroke="#fff" stroke-width="3"/><circle cx="50" cy="4" r="4" fill="#ffd94d"/>',
    ''
  ];
  /* 輪郭の特徴 (突起): 本体の後ろに敷き、シルエットでも輪郭で見分けがつくようにする。
     塗りは親グループから継承する (カラー版=グラデーション / シルエット=グレー単色) ため、
     カラー版とシルエットで輪郭が完全一致する。<g class="ol"> で包むのはテスト検証用 */
  var OUTLINE_PATHS = {
    ears: '<polygon points="26,32 15,7 43,17"/><polygon points="74,32 85,7 57,17"/>',
    spikes: '<polygon points="28,20 33,3 43,13"/><polygon points="44,13 51,1 58,13"/><polygon points="59,13 69,3 74,20"/>',
    tail: '<path d="M83 58 C95 55 99 66 93 76 C88 71 83 66 83 58 Z"/>',
    wings: '<path d="M17 46 C4 37 1 50 8 58 C3 61 8 70 17 65 Z"/><path d="M83 46 C96 37 99 50 92 58 C97 61 92 70 83 65 Z"/>',
    antennae: '<polygon points="33,16 37,16 35,4 31,4"/><circle cx="33" cy="5" r="4.5"/><polygon points="63,16 67,16 69,4 65,4"/><circle cx="67" cy="5" r="4.5"/>',
    tuft: '<path d="M40 14 C40 4 48 0 51 7 C55 1 62 5 59 13 C53 8 47 8 40 14 Z"/>',
    fin: '<polygon points="19,50 3,40 8,63"/><polygon points="81,50 97,40 92,63"/>',
    horns2: '<path d="M24 28 C13 25 9 12 17 3 C19 12 23 19 29 22 Z"/><path d="M76 28 C87 25 91 12 83 3 C81 12 77 19 71 22 Z"/>'
  };
  function outlineSVG(look) {
    var p = OUTLINE_PATHS[look.outline];
    return p ? '<g class="ol">' + p + "</g>" : "";
  }
  /* 色を明るく (pct>0) / 暗く (pct<0) する。グラデーション用 */
  function shade(hex, pct) {
    var n = parseInt(hex.slice(1), 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    var t = pct < 0 ? 0 : 255, p = Math.abs(pct) / 100;
    r = Math.round((t - r) * p) + r; g = Math.round((t - g) * p) + g; b = Math.round((t - b) * p) + b;
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }
  /* 模様タイル (25x25)。白・黒の半透明で重ね、お腹の白文字の読みやすさを落とさない */
  var PATTERN_TILES = {
    dots: '<circle cx="6" cy="6" r="3.2" fill="#fff" opacity="0.26"/><circle cx="18" cy="18" r="3.2" fill="#fff" opacity="0.26"/>',
    stripe: '<rect x="0" y="1" width="25" height="6" fill="#fff" opacity="0.18"/><rect x="0" y="14" width="25" height="6" fill="#fff" opacity="0.18"/>',
    wave: '<path d="M0 7 Q6 0 12 7 T25 7" stroke="#fff" stroke-width="3" fill="none" opacity="0.30"/><path d="M0 20 Q6 13 12 20 T25 20" stroke="#fff" stroke-width="3" fill="none" opacity="0.30"/>',
    flame: '<path d="M12 2 C15 7 19 9.5 19 14.5 a7 7 0 0 1 -14 0 C5 9.5 9 7 12 2 Z" fill="#fff" opacity="0.24"/>',
    crack: '<path d="M3 1 L10 9 L7 15 L14 24" stroke="#000" stroke-width="2" fill="none" opacity="0.16"/><path d="M20 0 L16 7 L21 13" stroke="#000" stroke-width="2" fill="none" opacity="0.16"/>',
    sparkle: '<path d="M7 2 L8.6 5.4 L12 7 L8.6 8.6 L7 12 L5.4 8.6 L2 7 L5.4 5.4 Z" fill="#fff" opacity="0.5"/><path d="M18 14 L19.2 16.8 L22 18 L19.2 19.2 L18 22 L16.8 19.2 L14 18 L16.8 16.8 Z" fill="#fff" opacity="0.5"/>',
    none: ""
  };
  function sparklePath(cx, cy, s) {
    return '<path d="M' + cx + " " + (cy - s) + " L" + (cx + s * 0.28) + " " + (cy - s * 0.28) + " L" + (cx + s) + " " + cy +
      " L" + (cx + s * 0.28) + " " + (cy + s * 0.28) + " L" + cx + " " + (cy + s) + " L" + (cx - s * 0.28) + " " + (cy + s * 0.28) +
      " L" + (cx - s) + " " + cy + " L" + (cx - s * 0.28) + " " + (cy - s * 0.28) + ' Z" fill="#ffd94d" stroke="#d99a16" stroke-width="0.8"/>';
  }
  /* 目 (look.eyes: 0 丸目 / 1 ひとつ目 / 2 にっこり閉じ目 / 3 つり目 / 4 半目 / 5 大きな目 / 6 細目) */
  function eyesSVG(kind) {
    if (kind === 1) return '<circle cx="50" cy="46" r="10" fill="#fff"/><circle cx="50" cy="47" r="5" fill="#333"/>';
    if (kind === 2) return '<path d="M32 46 q6 -7 12 0" stroke="#333" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M56 46 q6 -7 12 0" stroke="#333" stroke-width="3" fill="none" stroke-linecap="round"/>';
    if (kind === 3) return '<path d="M28 43 L45 49" stroke="#333" stroke-width="4" stroke-linecap="round"/><path d="M72 43 L55 49" stroke="#333" stroke-width="4" stroke-linecap="round"/>';
    if (kind === 4) return '<circle cx="36" cy="46" r="6" fill="#fff"/><circle cx="36" cy="48" r="3" fill="#333"/><path d="M29 42 q7 -3 14 0" stroke="#333" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="64" cy="46" r="6" fill="#fff"/><circle cx="64" cy="48" r="3" fill="#333"/><path d="M57 42 q7 -3 14 0" stroke="#333" stroke-width="3" fill="none" stroke-linecap="round"/>';
    if (kind === 5) return '<circle cx="35" cy="45" r="8.5" fill="#fff"/><circle cx="35" cy="46" r="3" fill="#333"/><circle cx="37.5" cy="42" r="1.8" fill="#fff"/><circle cx="65" cy="45" r="8.5" fill="#fff"/><circle cx="65" cy="46" r="3" fill="#333"/><circle cx="67.5" cy="42" r="1.8" fill="#fff"/>';
    if (kind === 6) return '<path d="M29 46 h14 M57 46 h14" stroke="#333" stroke-width="3.5" stroke-linecap="round"/>';
    return '<circle cx="36" cy="45" r="6" fill="#fff"/><circle cx="36" cy="46" r="3" fill="#333"/><circle cx="64" cy="45" r="6" fill="#fff"/><circle cx="64" cy="46" r="3" fill="#333"/>';
  }
  /* 眉 (look.brow: 0 なし / 1 上がり眉 (びっくり) / 2 怒り眉) */
  function browSVG(kind) {
    if (kind === 1) return '<path d="M28 33 q8 -6 16 -2 M56 31 q8 -4 16 2" stroke="#333" stroke-width="3" fill="none" stroke-linecap="round" opacity="0.7"/>';
    if (kind === 2) return '<path d="M27 33 L45 39 M73 33 L55 39" stroke="#333" stroke-width="3.5" stroke-linecap="round" opacity="0.85"/>';
    return "";
  }
  /* 口 (look.mouth: 0 笑い / 1 ほほえみ / 2 ニヤリ / 3 開いた口 / 4 への字 / 5 小さい丸口) */
  function mouthSVG(kind) {
    if (kind === 1) return '<path d="M45 62 q5 4 10 0" stroke="#333" stroke-width="2.5" fill="none" stroke-linecap="round"/>';
    if (kind === 2) return '<path d="M40 60 q10 9 21 0" stroke="#333" stroke-width="3" fill="none" stroke-linecap="round"/><polygon points="54,63.5 57.5,63.8 55.8,67.5" fill="#fff"/>';
    if (kind === 3) return '<ellipse cx="50" cy="63" rx="6" ry="7.5" fill="#7a2d2d"/><ellipse cx="50" cy="66.5" rx="4" ry="3.2" fill="#e56b6f"/>';
    if (kind === 4) return '<path d="M42 66 q8 -6 16 0" stroke="#333" stroke-width="3" fill="none" stroke-linecap="round"/>';
    if (kind === 5) return '<circle cx="50" cy="63" r="3.5" fill="#7a2d2d"/>';
    return '<path d="M42 62 q8 6 16 0" stroke="#333" stroke-width="3" fill="none" stroke-linecap="round"/>';
  }
  /* ランク装飾: ★2=角、★3=角+オーラ+王冠 (王冠が出るランクでは通常の飾りは重ねない) */
  var HORNS = '<polygon points="27,21 18,3 39,10" fill="#fff6dd" stroke="rgba(0,0,0,0.18)" stroke-width="1.5"/><polygon points="73,21 82,3 61,10" fill="#fff6dd" stroke="rgba(0,0,0,0.18)" stroke-width="1.5"/>';
  var CROWN = '<g><polygon points="32,16 32,4 42,11 50,1 58,11 68,4 68,16" fill="#ffd94d" stroke="#d99a16" stroke-width="1.5"/><rect x="32" y="15" width="36" height="4.5" fill="#ffd94d" stroke="#d99a16" stroke-width="1.2"/><circle cx="50" cy="11" r="2.6" fill="#ff6b6b"/><circle cx="36.5" cy="12" r="1.9" fill="#6fd3ff"/><circle cx="63.5" cy="12" r="1.9" fill="#6fd3ff"/></g>';
  var AURA = '<circle cx="50" cy="52" r="47" fill="#ffd94d" opacity="0.28"/><circle cx="50" cy="52" r="47" fill="none" stroke="#ffb52e" stroke-width="2.5" opacity="0.85"/>';
  /* 3.570 見た目ブラッシュアップ: 額のマーク (look.mark: 1 ほし / 2 つき / 3 ほうせき)。
     王冠 (y1〜19.5) の下・眉 (y31〜) の上に収まる位置に置く */
  var MARK_SVGS = [
    "",
    '<g class="mk"><polygon points="50,20 51.8,24.2 56.3,24.2 52.7,27 54,31.5 50,28.8 46,31.5 47.3,27 43.7,24.2 48.2,24.2" fill="#fff" opacity="0.85"/></g>',
    '<g class="mk"><circle cx="50" cy="25" r="4.6" fill="#ffe066" stroke="#fff" stroke-width="1" opacity="0.95"/></g>',
    '<g class="mk"><polygon points="50,20 55,25 50,31 45,25" fill="#7ef0d4" stroke="#fff" stroke-width="1" opacity="0.95"/></g>'
  ];
  /* ほっぺ (look.cheek: 1 ほんのり / 2 そばかす) */
  var CHEEK_SVGS = [
    "",
    '<g class="ck"><ellipse cx="27" cy="56" rx="6" ry="3.5" fill="#ff9db0" opacity="0.55"/><ellipse cx="73" cy="56" rx="6" ry="3.5" fill="#ff9db0" opacity="0.55"/></g>',
    '<g class="ck"><circle cx="24" cy="54" r="1.3" fill="#8a5a2b" opacity="0.6"/><circle cx="28" cy="57" r="1.3" fill="#8a5a2b" opacity="0.6"/><circle cx="23" cy="58" r="1.3" fill="#8a5a2b" opacity="0.6"/><circle cx="76" cy="54" r="1.3" fill="#8a5a2b" opacity="0.6"/><circle cx="72" cy="57" r="1.3" fill="#8a5a2b" opacity="0.6"/><circle cx="77" cy="58" r="1.3" fill="#8a5a2b" opacity="0.6"/></g>'
  ];
  /* お腹の白い模様 (look.belly)。めタイプ (eye) には敷かない */
  var BELLY = '<ellipse class="bl" cx="50" cy="74" rx="16" ry="10" fill="#fff" opacity="0.35"/>';
  /* ランク2の銀の輪 / 色違いの金の輪 / ★3オーラの四隅の星 / ボスの黒紫オーラ */
  var RANK_RING = '<circle class="rkring" cx="50" cy="52" r="48.5" fill="none" stroke="#b0bec5" stroke-width="1.5" opacity="0.5"/>';
  var SHINY_RING = '<circle class="shring" cx="50" cy="52" r="48" fill="none" stroke="#ffd94d" stroke-width="2.5" opacity="0.9"/>';
  var BOSS_AURA = '<g class="bossaura"><circle cx="50" cy="52" r="47" fill="#2a0a3a" opacity="0.25"/><circle cx="50" cy="52" r="47" fill="none" stroke="#6a1b9a" stroke-width="3" opacity="0.8"/></g>';

  function monsterSVG(entry, size, silhouette, shiny, boss) {
    var look = Core.monsterLook(entry, shiny);
    var shape = SHAPES[look.shape] || SHAPES.blob;
    var label = silhouette ? "？" : entry.k;
    var head = '<svg width="' + size + '" height="' + size + '" viewBox="0 0 100 100" aria-label="' + esc(label) + '">';
    var face = browSVG(look.brow) + eyesSVG(look.eyes) + mouthSVG(look.mouth);
    var text = '<text x="50" y="86" text-anchor="middle" font-size="24" font-weight="bold" fill="#fff" stroke="rgba(0,0,0,0.25)" stroke-width="0.6">' + esc(label) + "</text>";
    if (silhouette) {
      // 未遭遇はグレー単色+「？」の従来仕様を維持 (模様・装飾・色違いは出さない)。
      // ただし輪郭の特徴 (突起) はカラー版と同じものを敷き、輪郭で見分けがつくようにする
      var silShape = shape.replace('stroke-width="5"', 'stroke="#9aa0a6" stroke-width="5"');
      return head + '<g fill="#9aa0a6">' + outlineSVG(look) + silShape + "</g>" + face + text + "</svg>";
    }
    var base = look.color;
    var gid = "mg" + entry.k.charCodeAt(0) + (shiny ? "s" : "n");
    var defs = '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + shade(base, 30) + '"/><stop offset="0.55" stop-color="' + base + '"/>' +
      '<stop offset="1" stop-color="' + shade(base, -14) + '"/></linearGradient>';
    var patternOverlay = "";
    if (look.pattern && PATTERN_TILES[look.pattern]) {
      var pid = "mp" + look.pattern;
      defs += '<pattern id="' + pid + '" width="25" height="25" patternUnits="userSpaceOnUse">' + PATTERN_TILES[look.pattern] + "</pattern>";
      patternOverlay = '<g fill="url(#' + pid + ')">' + shape + "</g>";
    }
    defs += "</defs>";
    var bodyShape = shape.replace('stroke-width="5"', 'stroke="' + base + '" stroke-width="5"');
    var rankDeco = "";
    if (look.rank >= 2) rankDeco += HORNS;
    if (look.rank >= 3 || boss) rankDeco += CROWN;
    var deco = (look.rank >= 3 || boss) ? "" : DECOS[look.deco];
    var belly = (look.belly && look.shape !== "eye") ? BELLY : "";
    var mark = look.mark ? MARK_SVGS[look.mark] : "";
    var cheek = look.cheek ? CHEEK_SVGS[look.cheek] : "";
    var extras = "";
    if (look.mood === 2) extras += '<text x="75" y="27" font-size="13" font-weight="bold" fill="#5b7fa6">Z</text><text x="84" y="16" font-size="10" font-weight="bold" fill="#5b7fa6">Z</text>';
    if (shiny) extras += sparklePath(15, 30, 7) + sparklePath(85, 62, 6) + sparklePath(80, 16, 5) + sparklePath(8, 55, 5) + sparklePath(92, 38, 5.5);
    var auraStars = look.rank >= 3 ? '<g class="aurastar">' + sparklePath(8, 10, 4) + sparklePath(92, 10, 4) + sparklePath(8, 94, 4) + sparklePath(92, 94, 4) + "</g>" : "";
    return head + defs +
      (look.rank >= 3 ? AURA + auraStars : "") +
      (look.rank === 2 ? RANK_RING : "") +
      (shiny ? SHINY_RING : "") +
      (boss ? BOSS_AURA : "") +
      '<g fill="url(#' + gid + ')">' + outlineSVG(look) + bodyShape + "</g>" + patternOverlay + belly +
      rankDeco + deco + mark + cheek + face + extras + text + "</svg>";
  }

  /* ================= 隠し強敵「いぬ〇きち」専用SVG (さんずい/酒モチーフ) =================
     通常の自動生成とは一目で違う見た目: 濃い青のしずく型ボディ (さんずい) + 金色の輪 +
     お酒の瓶 (徳利) の飾り + 体には「酒」の字。未討伐の図鑑ではシルエットで「？」表示。 */
  function secretSVG(size, silhouette) {
    var fill = silhouette ? "#9aa0a6" : "#2b50aa";
    var ring = '<circle cx="50" cy="52" r="46" fill="none" stroke="' + (silhouette ? "#c3c9d1" : "#ffb52e") + '" stroke-width="3" opacity="0.85"/>';
    var bottle = silhouette ? "" :
      '<g><path d="M77 4 h6 v6 c3 2 5 5 5 9 v8 a4.5 4.5 0 0 1 -4.5 4.5 h-7 A4.5 4.5 0 0 1 72 27 v-8 c0 -4 2 -7 5 -9 Z" fill="#3f9e4d" stroke="#2c6e35" stroke-width="1.5"/>' +
      '<rect x="75" y="10" width="10" height="5" fill="#ffd94d"/></g>';
    var eyes = '<circle cx="36" cy="45" r="6" fill="#fff"/><circle cx="36" cy="46" r="3" fill="#333"/><circle cx="64" cy="45" r="6" fill="#fff"/><circle cx="64" cy="46" r="3" fill="#333"/>' +
      (silhouette ? "" : '<path d="M29 36 l13 -4 M71 36 l-13 -4" stroke="#1d3565" stroke-width="3" stroke-linecap="round"/>');
    var mouth = '<path d="M42 62 q8 6 16 0" stroke="#333" stroke-width="3" fill="none" stroke-linecap="round"/>';
    var label = silhouette ? "？" : "酒";
    var sparkles = silhouette ? "" : sparklePath(14, 20, 6) + sparklePath(88, 84, 5);
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 100 100" aria-label="' + (silhouette ? "？？？" : "いぬ〇きち") + '">' +
      ring + '<g fill="' + fill + '">' + SHAPES.drop + '</g>' + bottle + eyes + mouth + sparkles +
      '<text x="50" y="86" text-anchor="middle" font-size="24" font-weight="bold" fill="#fff" stroke="rgba(0,0,0,0.25)" stroke-width="0.6">' + label + '</text></svg>';
  }

  /* ================= 案内キャラ「チョコ」 (ふっくら茶トラ猫・専用SVG) =================
     デザイン言語は全段階で統一: 茶トラ・クリーム色のお腹と口元・頭と尻尾の縞模様・
     ピンクの頬・小さな牙・片手を上げて手を振るポーズ (老猫のみ座り姿)。
     成長段階は選択級の帯で切り替わる (子猫=小学生帯／大人猫=中学生帯／老猫=高校・一般帯／猫又=一級)。
     子猫はマスター提供の実物の茶トラ子猫写真が基準: 頭・耳・目が体に対して大きく、
     体は小さく丸く、大きな瞳で見上げる あどけない表情にする。
     小さい表示でも輪郭が潰れないよう、太めの輪郭線と整理した要素で描く。 */
  var CHOCO_OL = "#6e4520";    // 輪郭 (温かみのある焦げ茶)
  var CHOCO_FUR = "#f6a83b";   // 毛色 (オレンジ)
  var CHOCO_STRIPE = "#c05f14"; // 縞模様
  var CHOCO_CREAM = "#fff3da"; // お腹・口元・手足
  var CHOCO_DK = "#5b3a1e";    // 目・口の線

  /* 子猫 (小学生帯): 頭・耳・目が大きく、体は小さく丸い。大きな瞳で見上げる */
  function chocoKittenSVG(size, label) {
    var OL = CHOCO_OL, FUR = CHOCO_FUR, STRIPE = CHOCO_STRIPE, CREAM = CHOCO_CREAM, DK = CHOCO_DK;
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 120 120" aria-label="' + label + '">' +
      // しっぽ (短く太く、右下からくるん)
      '<path d="M86 102 C102 100 108 88 103 74" stroke="' + OL + '" stroke-width="13" fill="none" stroke-linecap="round"/>' +
      '<path d="M86 102 C102 100 108 88 103 74" stroke="' + FUR + '" stroke-width="9" fill="none" stroke-linecap="round"/>' +
      '<path d="M100 92 l8 -3 M104 80 l7 -4" stroke="' + STRIPE + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      // 体 (小さく丸い)
      '<path d="M60 116 C42 116 33 103 34 88 C35 74 45 66 60 66 C75 66 85 74 86 88 C87 103 78 116 60 116 Z" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      // お腹 (体に対して大きめのクリーム色)
      '<ellipse cx="60" cy="94" rx="14" ry="16" fill="' + CREAM + '"/>' +
      // 体の縞
      '<path d="M36 84 q4 3 9 3 M38 104 q5 2 9 1 M73 105 q5 1 9 -1" stroke="' + STRIPE + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      // 右腕 (下ろした小さな腕) と手
      '<path d="M84 76 C88 82 89 88 88 94" stroke="' + OL + '" stroke-width="11" fill="none" stroke-linecap="round"/>' +
      '<path d="M84 76 C88 82 89 88 88 94" stroke="' + FUR + '" stroke-width="7.5" fill="none" stroke-linecap="round"/>' +
      '<circle cx="88" cy="96" r="5" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.2"/>' +
      // 左腕 (上げて手を振る) と縞
      '<path d="M38 70 C28 60 23 50 22 41" stroke="' + OL + '" stroke-width="13" fill="none" stroke-linecap="round"/>' +
      '<path d="M38 70 C28 60 23 50 22 41" stroke="' + FUR + '" stroke-width="9" fill="none" stroke-linecap="round"/>' +
      '<path d="M29 55 l8 3 M32 63 l8 2" stroke="' + STRIPE + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      // 振る手 (肉球が見えるクリーム色の手)
      '<circle cx="21" cy="33" r="9.5" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.8"/>' +
      '<ellipse cx="21" cy="36.5" rx="4.2" ry="3.4" fill="#f78fb0"/>' +
      '<circle cx="15" cy="27.5" r="1.9" fill="#f78fb0"/><circle cx="21" cy="25" r="2.1" fill="#f78fb0"/><circle cx="27" cy="27.5" r="1.9" fill="#f78fb0"/>' +
      // 足 (クリーム色・つま先の線入り)
      '<ellipse cx="47" cy="113" rx="8.5" ry="4.6" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.4"/>' +
      '<ellipse cx="73" cy="113" rx="8.5" ry="4.6" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.4"/>' +
      '<path d="M44 110.5 v4 M50 110.5 v4 M70 110.5 v4 M76 110.5 v4" stroke="' + OL + '" stroke-width="1.4" stroke-linecap="round"/>' +
      // 耳 (大きめ・内耳はピンク)
      '<polygon points="34,26 28,2 56,12" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<polygon points="86,26 92,2 64,12" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<polygon points="37,20 34,8 51,13" fill="#ffc4cf"/><polygon points="83,20 86,8 69,13" fill="#ffc4cf"/>' +
      // 頭 (体に対して大きな丸)
      '<circle cx="60" cy="42" r="31" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3"/>' +
      // 額の縞 (3本)
      '<path d="M51 17 v8 M60 15 v10 M69 17 v8" stroke="' + STRIPE + '" stroke-width="4.2" stroke-linecap="round"/>' +
      // 頬の縞
      '<path d="M31 40 l7 2 M31 47 l7 1 M89 40 l-7 2 M89 47 l-7 1" stroke="' + STRIPE + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      // 口元 (クリーム色)
      '<ellipse cx="60" cy="53" rx="17" ry="10.5" fill="' + CREAM + '"/>' +
      // ほっぺ (ピンク)
      '<ellipse cx="36" cy="52" rx="6" ry="3.8" fill="#ffabbc" opacity="0.85"/>' +
      '<ellipse cx="84" cy="52" rx="6" ry="3.8" fill="#ffabbc" opacity="0.85"/>' +
      // 目 (大きな瞳で見上げる: 大きな濃い目に上のハイライト)
      '<ellipse cx="47" cy="40" rx="6" ry="8.5" fill="#4a2c14"/>' +
      '<ellipse cx="73" cy="40" rx="6" ry="8.5" fill="#4a2c14"/>' +
      '<circle cx="44.5" cy="35" r="2.8" fill="#fff"/><circle cx="70.5" cy="35" r="2.8" fill="#fff"/>' +
      '<circle cx="49.5" cy="44.5" r="1.4" fill="#fff" opacity="0.9"/><circle cx="75.5" cy="44.5" r="1.4" fill="#fff" opacity="0.9"/>' +
      // 小さな上がり眉 (あどけなさ)
      '<path d="M40 27 q6 -4 12 -2 M68 25 q6 -2 12 2" stroke="#b06f28" stroke-width="2.2" fill="none" stroke-linecap="round" opacity="0.8"/>' +
      // 鼻と口 (ω型) と小さな牙
      '<polygon points="56.5,49.5 63.5,49.5 60,53.5" fill="#ef6f7f"/>' +
      '<path d="M60 54 q-2.6 3.8 -6 2.8 M60 54 q2.6 3.8 6 2.8" stroke="' + DK + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
      '<polygon points="64.8,56 68,56.3 66.2,60.2" fill="#ffffff" stroke="' + DK + '" stroke-width="1.1" stroke-linejoin="round"/>' +
      // ひげ (控えめに2本ずつ)
      '<path d="M32 50 L21 48 M33 55 L22 55.5 M88 50 L99 48 M87 55 L98 55.5" stroke="#d8b98a" stroke-width="1.8" stroke-linecap="round"/>' +
      '</svg>';
  }

  /* 大人猫 (中学生帯): 凛々しい立ち姿。体はすらりと、目はシャープに、青いスカーフ */
  function chocoAdultSVG(size, label) {
    var OL = CHOCO_OL, FUR = CHOCO_FUR, STRIPE = CHOCO_STRIPE, CREAM = CHOCO_CREAM, DK = CHOCO_DK;
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 120 120" aria-label="' + label + '">' +
      // しっぽ (まっすぐ気味に立ち上がる)
      '<path d="M86 92 C104 88 110 70 105 54" stroke="' + OL + '" stroke-width="15" fill="none" stroke-linecap="round"/>' +
      '<path d="M86 92 C104 88 110 70 105 54" stroke="' + FUR + '" stroke-width="10.5" fill="none" stroke-linecap="round"/>' +
      '<path d="M98 84 l10 -2 M104 70 l9 -3 M105 57 l8 -4" stroke="' + STRIPE + '" stroke-width="3.4" fill="none" stroke-linecap="round"/>' +
      // 体 (すらりとした立ち姿)
      '<path d="M58 117 C40 117 31 100 33 79 C35 61 44 51 58 51 C72 51 81 61 83 79 C85 100 76 117 58 117 Z" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      // お腹 (クリーム色)
      '<ellipse cx="58" cy="89" rx="16" ry="22" fill="' + CREAM + '"/>' +
      // 体の縞
      '<path d="M35 71 q5 4 10 4 M38 101 q5 3 10 2 M68 102 q6 1 10 -2" stroke="' + STRIPE + '" stroke-width="3.4" fill="none" stroke-linecap="round"/>' +
      // スカーフ (凛々しさの目印)
      '<path d="M35 57 Q58 67 81 57 L81 65 Q58 75 35 65 Z" fill="#4f83cc" stroke="#2c5aa0" stroke-width="2"/>' +
      '<polygon points="72,63 81,63 76.5,77" fill="#4f83cc" stroke="#2c5aa0" stroke-width="1.6" stroke-linejoin="round"/>' +
      // 右腕 (体の横に下ろす) と右手
      '<path d="M83 64 C89 74 90 84 87 93" stroke="' + OL + '" stroke-width="13" fill="none" stroke-linecap="round"/>' +
      '<path d="M83 64 C89 74 90 84 87 93" stroke="' + FUR + '" stroke-width="9" fill="none" stroke-linecap="round"/>' +
      '<circle cx="87" cy="96" r="6" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.4"/>' +
      // 左腕 (上げて手を振る) と縞
      '<path d="M34 62 C26 50 20 38 18 28" stroke="' + OL + '" stroke-width="15.5" fill="none" stroke-linecap="round"/>' +
      '<path d="M34 62 C26 50 20 38 18 28" stroke="' + FUR + '" stroke-width="11" fill="none" stroke-linecap="round"/>' +
      '<path d="M24 44 l9 4 M28 53 l9 3" stroke="' + STRIPE + '" stroke-width="3.4" fill="none" stroke-linecap="round"/>' +
      // 振る手 (肉球が見える)
      '<circle cx="16" cy="20" r="10.5" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.8"/>' +
      '<ellipse cx="16" cy="23.5" rx="4.8" ry="3.8" fill="#f78fb0"/>' +
      '<circle cx="9.5" cy="14.5" r="2.1" fill="#f78fb0"/><circle cx="16" cy="12" r="2.3" fill="#f78fb0"/><circle cx="22.5" cy="14.5" r="2.1" fill="#f78fb0"/>' +
      // 足
      '<ellipse cx="44" cy="113" rx="9.5" ry="5.2" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.6"/>' +
      '<ellipse cx="72" cy="113" rx="9.5" ry="5.2" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.6"/>' +
      '<path d="M40 110 v5 M48 110 v5 M68 110 v5 M76 110 v5" stroke="' + OL + '" stroke-width="1.6" stroke-linecap="round"/>' +
      // 耳 (内耳はピンク)
      '<polygon points="37,20 33,3 55,11" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<polygon points="79,20 83,3 61,11" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<polygon points="39,16 37,7 50,11" fill="#ffc4cf"/><polygon points="77,16 79,7 66,11" fill="#ffc4cf"/>' +
      // 頭
      '<circle cx="58" cy="36" r="26" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3"/>' +
      // 額の縞 (3本)
      '<path d="M50 14 v8 M58 12.5 v10 M66 14 v8" stroke="' + STRIPE + '" stroke-width="4.2" stroke-linecap="round"/>' +
      // 頬の縞
      '<path d="M33 33 l7 2 M33 40 l7 1 M83 33 l-7 2 M83 40 l-7 1" stroke="' + STRIPE + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      // 口元 (クリーム色)
      '<ellipse cx="58" cy="46" rx="15.5" ry="9.5" fill="' + CREAM + '"/>' +
      // ほっぺ (控えめ)
      '<ellipse cx="37" cy="46" rx="5.5" ry="3.4" fill="#ffabbc" opacity="0.7"/>' +
      '<ellipse cx="79" cy="46" rx="5.5" ry="3.4" fill="#ffabbc" opacity="0.7"/>' +
      // 目 (シャープな開いた目: つり気味のまぶた線+瞳)
      '<ellipse cx="46" cy="37" rx="5.5" ry="6.5" fill="#fff" stroke="' + DK + '" stroke-width="2.2"/>' +
      '<ellipse cx="70" cy="37" rx="5.5" ry="6.5" fill="#fff" stroke="' + DK + '" stroke-width="2.2"/>' +
      '<circle cx="46" cy="38" r="3" fill="' + DK + '"/><circle cx="70" cy="38" r="3" fill="' + DK + '"/>' +
      '<path d="M38.5 31.5 L53.5 35 M77.5 31.5 L62.5 35" stroke="' + DK + '" stroke-width="3" stroke-linecap="round"/>' +
      // 鼻と口 (自信のあるニヤリ) と小さな牙
      '<polygon points="55,43 61,43 58,46.8" fill="#ef6f7f"/>' +
      '<path d="M51 48.5 q7 4.5 13 .5" stroke="' + DK + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
      '<polygon points="62,49.8 65.2,50.2 63.6,54.2" fill="#ffffff" stroke="' + DK + '" stroke-width="1.1" stroke-linejoin="round"/>' +
      // ひげ
      '<path d="M30 44 L19 42 M31 49 L20 49.5 M86 44 L97 42 M85 49 L96 49.5" stroke="#d8b98a" stroke-width="1.8" stroke-linecap="round"/>' +
      '</svg>';
  }

  /* 老猫 (高校・一般帯): 座り姿。口元と眉が白く、穏やかな垂れ目で貫禄を出す */
  function chocoElderSVG(size, label) {
    var OL = CHOCO_OL, FUR = CHOCO_FUR, STRIPE = CHOCO_STRIPE, CREAM = CHOCO_CREAM, DK = CHOCO_DK;
    var GRAY = "#a08b74"; // 年を重ねた縞・耳の色
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 120 120" aria-label="' + label + '">' +
      // しっぽ (体の横に巻く)
      '<path d="M86 104 C102 102 108 92 104 80" stroke="' + OL + '" stroke-width="12" fill="none" stroke-linecap="round"/>' +
      '<path d="M86 104 C102 102 108 92 104 80" stroke="' + FUR + '" stroke-width="8.5" fill="none" stroke-linecap="round"/>' +
      '<path d="M99 95 l8 -3 M104 84 l7 -4" stroke="' + GRAY + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      // 体 (どっしりした座り姿)
      '<path d="M59 117 C37 117 27 103 29 86 C31 70 43 62 59 62 C75 62 87 70 89 86 C91 103 81 117 59 117 Z" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      // お腹 (クリーム色)
      '<ellipse cx="59" cy="94" rx="15" ry="17" fill="' + CREAM + '"/>' +
      // 体の縞
      '<path d="M33 82 q5 3 10 3 M36 103 q5 2 10 1 M72 104 q5 1 10 -1" stroke="' + STRIPE + '" stroke-width="3.2" fill="none" stroke-linecap="round"/>' +
      // 前足 (前にそろえる)
      '<ellipse cx="48" cy="112" rx="7.5" ry="4.4" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.2"/>' +
      '<ellipse cx="70" cy="112" rx="7.5" ry="4.4" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.2"/>' +
      '<path d="M45 109.5 v4 M51 109.5 v4 M67 109.5 v4 M73 109.5 v4" stroke="' + OL + '" stroke-width="1.3" stroke-linecap="round"/>' +
      // 耳 (少し垂れて、内耳は灰色がかった色)
      '<polygon points="34,25 26,7 54,13" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<polygon points="84,25 92,7 64,13" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<polygon points="36,20 32,11 49,14" fill="#e8e2d8"/><polygon points="82,20 86,11 69,14" fill="#e8e2d8"/>' +
      // 頭
      '<circle cx="59" cy="39" r="27" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3"/>' +
      // 額の縞 (灰色がかった3本)
      '<path d="M51 16 v7 M59 14.5 v9 M67 16 v7" stroke="' + GRAY + '" stroke-width="4" stroke-linecap="round"/>' +
      // 頬の縞 (灰色がかり)
      '<path d="M32 36 l7 2 M32 43 l7 1 M86 36 l-7 2 M86 43 l-7 1" stroke="' + GRAY + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      // 口元 (白い: 年を重ねた証)
      '<ellipse cx="59" cy="49" rx="16" ry="10" fill="#ffffff"/>' +
      // ほっぺ (淡く)
      '<ellipse cx="36" cy="49" rx="5.5" ry="3.4" fill="#ffc9d2" opacity="0.7"/>' +
      '<ellipse cx="82" cy="49" rx="5.5" ry="3.4" fill="#ffc9d2" opacity="0.7"/>' +
      // 白い眉
      '<path d="M40 29 q6.5 -4.5 13 -1.5 M65 27.5 q6.5 -3 13 1.5" stroke="#ffffff" stroke-width="3.6" fill="none" stroke-linecap="round"/>' +
      // 目 (穏やかな垂れ目: 下向きの弧で閉じる)
      '<path d="M41 39 q5.5 5 11 0 M66 39 q5.5 5 11 0" stroke="' + DK + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      // 鼻と口 (穏やかなω型) と小さな牙
      '<polygon points="56,45.5 62,45.5 59,49" fill="#ef6f7f"/>' +
      '<path d="M59 50 q-2.4 3.2 -5.5 2.4 M59 50 q2.4 3.2 5.5 2.4" stroke="' + DK + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
      '<polygon points="63.5,52 66.5,52.3 64.9,55.8" fill="#ffffff" stroke="' + DK + '" stroke-width="1" stroke-linejoin="round"/>' +
      // ひげ (白く長く)
      '<path d="M31 47 L17 44 M32 52 L18 53 M87 47 L101 44 M86 52 L100 53" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>' +
      '</svg>';
  }

  /* 猫又 (一級): 尻尾が2本に分かれる最強形態。赤い首輪と金の鈴、金と紫のオーラ */
  function chocoNekomataSVG(size, label) {
    var OL = CHOCO_OL, FUR = CHOCO_FUR, STRIPE = CHOCO_STRIPE, CREAM = CHOCO_CREAM, DK = CHOCO_DK;
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 120 120" aria-label="' + label + '">' +
      // しっぽ (2本に分かれる: 猫又の証)
      '<path d="M87 92 C103 88 109 72 104 56" stroke="' + OL + '" stroke-width="14" fill="none" stroke-linecap="round"/>' +
      '<path d="M87 92 C103 88 109 72 104 56" stroke="' + FUR + '" stroke-width="10" fill="none" stroke-linecap="round"/>' +
      '<path d="M89 97 C106 97 114 85 112 68" stroke="' + OL + '" stroke-width="14" fill="none" stroke-linecap="round"/>' +
      '<path d="M89 97 C106 97 114 85 112 68" stroke="' + FUR + '" stroke-width="10" fill="none" stroke-linecap="round"/>' +
      '<path d="M99 82 l9 -2 M105 66 l8 -3 M108 88 l8 -1 M112 76 l7 -3" stroke="' + STRIPE + '" stroke-width="3.2" fill="none" stroke-linecap="round"/>' +
      // 体 (大人猫と同じ立ち姿)
      '<path d="M58 117 C40 117 31 100 33 79 C35 61 44 51 58 51 C72 51 81 61 83 79 C85 100 76 117 58 117 Z" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<ellipse cx="58" cy="89" rx="16" ry="22" fill="' + CREAM + '"/>' +
      '<path d="M35 71 q5 4 10 4 M38 101 q5 3 10 2 M68 102 q6 1 10 -2" stroke="' + STRIPE + '" stroke-width="3.4" fill="none" stroke-linecap="round"/>' +
      // 赤い首輪と金の鈴
      '<path d="M34 56 Q58 66 82 56 L82 63 Q58 73 34 63 Z" fill="#d35450" stroke="#8e2f2f" stroke-width="1.8"/>' +
      '<circle cx="58" cy="69" r="6.5" fill="#ffd94d" stroke="#d99a16" stroke-width="1.8"/>' +
      '<path d="M52.5 68.5 h11" stroke="#d99a16" stroke-width="1.6"/><circle cx="58" cy="72" r="1.5" fill="#8e2f2f"/>' +
      // 右腕と右手
      '<path d="M83 64 C89 74 90 84 87 93" stroke="' + OL + '" stroke-width="13" fill="none" stroke-linecap="round"/>' +
      '<path d="M83 64 C89 74 90 84 87 93" stroke="' + FUR + '" stroke-width="9" fill="none" stroke-linecap="round"/>' +
      '<circle cx="87" cy="96" r="6" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.4"/>' +
      // 左腕 (上げて手を振る) と縞
      '<path d="M34 62 C26 50 20 38 18 28" stroke="' + OL + '" stroke-width="15.5" fill="none" stroke-linecap="round"/>' +
      '<path d="M34 62 C26 50 20 38 18 28" stroke="' + FUR + '" stroke-width="11" fill="none" stroke-linecap="round"/>' +
      '<path d="M24 44 l9 4 M28 53 l9 3" stroke="' + STRIPE + '" stroke-width="3.4" fill="none" stroke-linecap="round"/>' +
      '<circle cx="16" cy="20" r="10.5" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.8"/>' +
      '<ellipse cx="16" cy="23.5" rx="4.8" ry="3.8" fill="#f78fb0"/>' +
      '<circle cx="9.5" cy="14.5" r="2.1" fill="#f78fb0"/><circle cx="16" cy="12" r="2.3" fill="#f78fb0"/><circle cx="22.5" cy="14.5" r="2.1" fill="#f78fb0"/>' +
      // 足
      '<ellipse cx="44" cy="113" rx="9.5" ry="5.2" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.6"/>' +
      '<ellipse cx="72" cy="113" rx="9.5" ry="5.2" fill="' + CREAM + '" stroke="' + OL + '" stroke-width="2.6"/>' +
      '<path d="M40 110 v5 M48 110 v5 M68 110 v5 M76 110 v5" stroke="' + OL + '" stroke-width="1.6" stroke-linecap="round"/>' +
      // 耳 (房毛つき・内耳はピンク)
      '<polygon points="37,20 33,3 55,11" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<polygon points="79,20 83,3 61,11" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<polygon points="37,7 34,0 42,4" fill="' + FUR + '" stroke="' + OL + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<polygon points="79,7 82,0 74,4" fill="' + FUR + '" stroke="' + OL + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<polygon points="39,16 37,7 50,11" fill="#ffc4cf"/><polygon points="77,16 79,7 66,11" fill="#ffc4cf"/>' +
      // 頭
      '<circle cx="58" cy="36" r="26" fill="' + FUR + '" stroke="' + OL + '" stroke-width="3"/>' +
      // 額の縞 (両脇) と中央の紫の宝石
      '<path d="M49 14 v8 M67 14 v8" stroke="' + STRIPE + '" stroke-width="4.2" stroke-linecap="round"/>' +
      '<polygon points="58,9 62.5,14.5 58,20 53.5,14.5" fill="#8f6fd8" stroke="#5b3f96" stroke-width="1.4" stroke-linejoin="round"/>' +
      // 頬の縞
      '<path d="M33 33 l7 2 M33 40 l7 1 M83 33 l-7 2 M83 40 l-7 1" stroke="' + STRIPE + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
      // 口元と頬
      '<ellipse cx="58" cy="46" rx="15.5" ry="9.5" fill="' + CREAM + '"/>' +
      '<ellipse cx="37" cy="46" rx="5.5" ry="3.4" fill="#ffabbc" opacity="0.8"/>' +
      '<ellipse cx="79" cy="46" rx="5.5" ry="3.4" fill="#ffabbc" opacity="0.8"/>' +
      // 目 (金の虹彩と縦長の瞳孔: 神秘的にシャープ)
      '<ellipse cx="46" cy="37" rx="5.5" ry="7" fill="#fff" stroke="' + DK + '" stroke-width="2.2"/>' +
      '<ellipse cx="70" cy="37" rx="5.5" ry="7" fill="#fff" stroke="' + DK + '" stroke-width="2.2"/>' +
      '<circle cx="46" cy="37.5" r="3.6" fill="#ffb52e"/><circle cx="70" cy="37.5" r="3.6" fill="#ffb52e"/>' +
      '<ellipse cx="46" cy="37.5" rx="1.5" ry="3" fill="#3a2410"/><ellipse cx="70" cy="37.5" rx="1.5" ry="3" fill="#3a2410"/>' +
      '<path d="M38.5 31 L53.5 34.5 M77.5 31 L62.5 34.5" stroke="' + DK + '" stroke-width="3" stroke-linecap="round"/>' +
      // 鼻と口 (ニヤリ) と牙
      '<polygon points="55,43 61,43 58,46.8" fill="#ef6f7f"/>' +
      '<path d="M51 48.5 q7 4.5 13 .5" stroke="' + DK + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
      '<polygon points="62,49.8 65.6,50.2 63.8,55" fill="#ffffff" stroke="' + DK + '" stroke-width="1.1" stroke-linejoin="round"/>' +
      // ひげ
      '<path d="M30 44 L19 42 M31 49 L20 49.5 M86 44 L97 42 M85 49 L96 49.5" stroke="#d8b98a" stroke-width="1.8" stroke-linecap="round"/>' +
      // オーラのキラキラ (金と紫)
      '<polygon points="13,20 14.7,24.3 19,26 14.7,27.7 13,32 11.3,27.7 7,26 11.3,24.3" fill="#b48ec7"/>' +
      '<polygon points="106,15 107.4,18.6 111,20 107.4,21.4 106,25 104.6,21.4 101,20 104.6,18.6" fill="#ffd94d"/>' +
      '<polygon points="110,86.5 111.5,90.5 115.5,92 111.5,93.5 110,97.5 108.5,93.5 104.5,92 108.5,90.5" fill="#b48ec7"/>' +
      '</svg>';
  }

  /* チョコのSVGディスパッチャ: stage を省略すると現在の級の帯の段階になる。
     label は級セレクターの予告アイコン等で aria-label を変えるためのもの */
  function chocoSVG(size, stage, label) {
    var st = stage || currentChocoStage();
    var aria = label || "チョコ";
    if (st === "adult") return chocoAdultSVG(size, aria);
    if (st === "elder") return chocoElderSVG(size, aria);
    if (st === "nekomata") return chocoNekomataSVG(size, aria);
    return chocoKittenSVG(size, aria);
  }
  function chocoHTML(text, size) {
    return '<div class="choco-row">' + chocoSVG(size || 92) +
      '<div class="bubble"><span class="choco-name">チョコ</span><p>' + esc(text) + '</p></div></div>';
  }

  /* ================= サポートキャラSVG (キャラ専用の動物アート) =================
     10体それぞれ専用デザインの動物ポートレート (完全オリジナル)。
     男の子向けの かっこよさ (ライオン/リュウ/キツネ/フクロウ) と
     女の子向けの 可愛さ・綺麗さ (ウサギ/ネコ/パンダ/星) を両系統そろえ、
     レアリティで枠と装飾の豪華さを変える (★5=金の二重枠+冠、★4=紫枠+キラキラ、★3=水色枠)。
     未入手 (silhouette) は真っグレーにせず、藍色の色付きシルエット+レアリティ色の枠+「？」で見せる。 */
  function supStar4(cx, cy, r, fill) {
    var q = (r * 0.28).toFixed(1);
    return '<polygon points="' + cx + ',' + (cy - r) + ' ' + (cx + q) + ',' + (cy - q) + ' ' + (cx + r) + ',' + cy + ' ' + (cx + q) + ',' + (cy + q) + ' ' + cx + ',' + (cy + r) + ' ' + (cx - q) + ',' + (cy + q) + ' ' + (cx - r) + ',' + cy + ' ' + (cx - q) + ',' + (cy - q) + '" fill="' + fill + '"/>';
  }
  function supEyes(P, cy) {
    return '<circle cx="40" cy="' + cy + '" r="4.6" fill="' + P.line + '"/><circle cx="60" cy="' + cy + '" r="4.6" fill="' + P.line + '"/>' +
      '<circle cx="41.6" cy="' + (cy - 1.6) + '" r="1.6" fill="#fff" opacity="0.9"/><circle cx="61.6" cy="' + (cy - 1.6) + '" r="1.6" fill="#fff" opacity="0.9"/>';
  }
  function supCheeks(P) {
    return '<ellipse cx="29" cy="64" rx="5.2" ry="3.2" fill="' + P.cheek + '" opacity="0.75"/><ellipse cx="71" cy="64" rx="5.2" ry="3.2" fill="' + P.cheek + '" opacity="0.75"/>';
  }
  function supMouth(P) {
    return '<path d="M46 65 q4 3.4 8 0" stroke="' + P.line + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>';
  }
  var SUP_SIL = { bg: "#e8e9f7", body: "#5d63a8", dark: "#43477f", face: "#7d82c4", accent: "#9aa0e0", accent2: "#878cd0", line: "#2f3260", cheek: "#7d82c4" };
  var SUPPORT_ART = {
    /* ホシエ: 星読みフクロウ (★5・そら) — 藍色+金の冠と三日月 */
    hoshie: { p: { bg: "#e3e7fb", body: "#46539e", dark: "#2f386e", face: "#f6ecd4", accent: "#ffb52e", accent2: "#ffd94d", line: "#26243e", cheek: "#e8a2b4" },
      draw: function (P) {
        return '<ellipse cx="17" cy="63" rx="7" ry="14" fill="' + P.dark + '" transform="rotate(12 17 63)"/><ellipse cx="83" cy="63" rx="7" ry="14" fill="' + P.dark + '" transform="rotate(-12 83 63)"/>' +
          '<path d="M28 36 L23 17 L41 27 Z" fill="' + P.body + '"/><path d="M72 36 L77 17 L59 27 Z" fill="' + P.body + '"/>' +
          '<circle cx="50" cy="57" r="27" fill="' + P.body + '"/>' +
          '<path d="M50 76 C36 68 31 56 34 47 C37 38 46 37 50 43 C54 37 63 38 66 47 C69 56 64 68 50 76 Z" fill="' + P.face + '"/>' +
          '<circle cx="41" cy="54" r="6.4" fill="' + P.accent2 + '" opacity="0.5"/><circle cx="59" cy="54" r="6.4" fill="' + P.accent2 + '" opacity="0.5"/>' +
          supEyes(P, 54) +
          '<polygon points="46,61 54,61 50,67" fill="' + P.accent + '"/>' +
          supStar4(50, 15, 6.5, P.accent) +
          '<circle cx="80" cy="17" r="6" fill="' + P.accent2 + '"/><circle cx="83" cy="15" r="5" fill="' + P.bg + '"/>' +
          supStar4(19, 22, 3.6, P.accent2);
      } },
    /* オウゴ: 黄金ライオン (★5・かね) — 金のたてがみ+王冠 */
    ougo: { p: { bg: "#fdf0d5", body: "#e07a3f", dark: "#b3541e", face: "#ffe9c4", accent: "#ffb52e", accent2: "#ef6461", line: "#33302e", cheek: "#ffb7a5" },
      draw: function (P) {
        var mane = "";
        for (var i = 0; i < 12; i++) {
          var a = Math.PI * 2 * i / 12, mx = 50 + 28 * Math.cos(a), my = 55 + 28 * Math.sin(a);
          mane += '<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="9.5" fill="' + P.body + '"/>';
        }
        return mane + '<circle cx="50" cy="55" r="30" fill="' + P.body + '"/><circle cx="50" cy="55" r="25" fill="#f2a541"/>' +
          '<circle cx="33" cy="39" r="5.6" fill="' + P.dark + '"/><circle cx="67" cy="39" r="5.6" fill="' + P.dark + '"/>' +
          '<circle cx="50" cy="56" r="21" fill="' + P.face + '"/>' +
          supEyes(P, 53) + supCheeks(P) +
          '<ellipse cx="50" cy="66" rx="10" ry="7" fill="#fff3e0"/><polygon points="46.6,62.6 53.4,62.6 50,66.4" fill="' + P.line + '"/>' +
          '<path d="M50 66.4 q0 3 -4.4 3.6 M50 66.4 q0 3 4.4 3.6" stroke="' + P.line + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
          '<path d="M37 24 L41 12 L47.5 19 L52 9 L57.5 19 L62 12 L65 24 Z" fill="' + P.accent + '" stroke="#d9930d" stroke-width="1.4"/>' +
          '<circle cx="51" cy="18" r="2.8" fill="' + P.accent2 + '"/>';
      } },
    /* モリゾー: 森のクマ (★4・もり) — 葉っぱ帽子 */
    morizo: { p: { bg: "#e6f4e0", body: "#a5713f", dark: "#7c4f27", face: "#f3ddba", accent: "#3f9e4d", accent2: "#7bc96f", line: "#33302e", cheek: "#ffb7a5" },
      draw: function (P) {
        return '<circle cx="27" cy="34" r="9.5" fill="' + P.body + '"/><circle cx="73" cy="34" r="9.5" fill="' + P.body + '"/>' +
          '<circle cx="27" cy="34" r="4.6" fill="' + P.face + '"/><circle cx="73" cy="34" r="4.6" fill="' + P.face + '"/>' +
          '<circle cx="50" cy="58" r="26" fill="' + P.body + '"/>' +
          '<path d="M25 46 C29 31 71 31 75 46 C62 37 38 37 25 46 Z" fill="' + P.accent + '"/>' +
          '<path d="M51 29 C45 20 35 17 28 21 C34 28 45 31 51 29 Z" fill="' + P.accent2 + '"/>' +
          supEyes(P, 55) + supCheeks(P) +
          '<ellipse cx="50" cy="67" rx="11" ry="8" fill="' + P.face + '"/><ellipse cx="50" cy="62.4" rx="4.2" ry="3" fill="' + P.line + '"/>' +
          '<path d="M50 65.4 q0 3.4 -4 4.2 M50 65.4 q0 3.4 4 4.2" stroke="' + P.line + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>';
      } },
    /* ヒバナ: 炎キツネ (★4・ひ) — 額の炎マーク+凛々しい眉 */
    hibana: { p: { bg: "#fdeeda", body: "#e07a3f", dark: "#b3541e", face: "#fff1de", accent: "#ef6461", accent2: "#ffd94d", line: "#33302e", cheek: "#ffb7a5" },
      draw: function (P) {
        return '<polygon points="27,42 19,11 45,27" fill="' + P.body + '"/><polygon points="73,42 81,11 55,27" fill="' + P.body + '"/>' +
          '<polygon points="25,30 22,17 36,25" fill="' + P.dark + '"/><polygon points="75,30 78,17 64,25" fill="' + P.dark + '"/>' +
          '<polygon points="28,36 25,22 38,29" fill="' + P.face + '"/><polygon points="72,36 75,22 62,29" fill="' + P.face + '"/>' +
          '<circle cx="50" cy="59" r="25" fill="' + P.body + '"/>' +
          '<circle cx="32" cy="68" r="10" fill="' + P.face + '"/><circle cx="68" cy="68" r="10" fill="' + P.face + '"/><ellipse cx="50" cy="70" rx="10" ry="7" fill="' + P.face + '"/>' +
          '<path d="M50 27 C54.5 32.5 56.5 35.8 56.5 40 a6.5 6.5 0 1 1 -13 0 C43.5 35.8 45.5 32.5 50 27 Z" fill="' + P.accent + '"/>' +
          '<path d="M50 34 C52 36.6 53 38.2 53 40.6 a3 3 0 1 1 -6 0 C47 38.2 48 36.6 50 34 Z" fill="' + P.accent2 + '"/>' +
          '<path d="M33.5 48.5 L45 45.5 M66.5 48.5 L55 45.5" stroke="' + P.dark + '" stroke-width="2.6" stroke-linecap="round"/>' +
          supEyes(P, 55) + supCheeks(P) +
          '<polygon points="47,65 53,65 50,68.6" fill="' + P.line + '"/>' + supMouth(P);
      } },
    /* ミズチ: 清流リュウ (★4・みず) — 金の角+ひれ+額の雫宝石 */
    mizuchi: { p: { bg: "#e0f4f1", body: "#3fa7a3", dark: "#2b7a76", face: "#d9f2ec", accent: "#ffd94d", accent2: "#4f83cc", line: "#22343a", cheek: "#ffb7a5" },
      draw: function (P) {
        return '<path d="M35 36 C28 30 26 21 30 13 C36 20 39 27 39 34 Z" fill="' + P.accent + '" stroke="#d9930d" stroke-width="1.2"/>' +
          '<path d="M65 36 C72 30 74 21 70 13 C64 20 61 27 61 34 Z" fill="' + P.accent + '" stroke="#d9930d" stroke-width="1.2"/>' +
          '<polygon points="25,50 11,43 15,61 25,63" fill="' + P.dark + '"/><polygon points="75,50 89,43 85,61 75,63" fill="' + P.dark + '"/>' +
          '<ellipse cx="50" cy="58" rx="26" ry="24" fill="' + P.body + '"/>' +
          '<path d="M43 35 C45 28 55 28 57 35 C53 32 47 32 43 35 Z" fill="' + P.dark + '"/>' +
          '<path d="M50 36 C52.6 39.4 54 41.6 54 44 a4 4 0 1 1 -8 0 C46 41.6 47.4 39.4 50 36 Z" fill="' + P.accent2 + '"/>' +
          supEyes(P, 55) + supCheeks(P) +
          '<path d="M27 65 C19 63 15 59 13 54 M73 65 C81 63 85 59 87 54" stroke="' + P.dark + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
          '<ellipse cx="50" cy="69" rx="12" ry="8" fill="' + P.face + '"/>' +
          '<circle cx="45.6" cy="66.6" r="1.5" fill="' + P.dark + '"/><circle cx="54.4" cy="66.6" r="1.5" fill="' + P.dark + '"/>' +
          '<path d="M45 72.4 q5 3 10 0" stroke="' + P.line + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
          '<polygon points="41.6,74.4 44.6,74.4 43.1,78.4" fill="#fff"/>';
      } },
    /* コトハ: 歌うたいウサギ (★3・ことば) — 花の髪飾り+音符 */
    kotoha: { p: { bg: "#fdeef6", body: "#fdf7f2", dark: "#e3d0c2", face: "#ffffff", accent: "#f28bb4", accent2: "#d96fb0", line: "#4a3b42", cheek: "#ffc7dd" },
      draw: function (P) {
        var flower = "";
        for (var i = 0; i < 5; i++) {
          var a = Math.PI * 2 * i / 5 - Math.PI / 2;
          flower += '<circle cx="' + (68 + 4.6 * Math.cos(a)).toFixed(1) + '" cy="' + (38 + 4.6 * Math.sin(a)).toFixed(1) + '" r="3.1" fill="' + P.accent + '"/>';
        }
        return '<g transform="rotate(-9 37 22)"><ellipse cx="37" cy="22" rx="7.4" ry="16" fill="' + P.body + '" stroke="' + P.dark + '" stroke-width="1.6"/><ellipse cx="37" cy="24" rx="3.6" ry="10.5" fill="' + P.cheek + '"/></g>' +
          '<g transform="rotate(11 63 22)"><ellipse cx="63" cy="22" rx="7.4" ry="16" fill="' + P.body + '" stroke="' + P.dark + '" stroke-width="1.6"/><ellipse cx="63" cy="24" rx="3.6" ry="10.5" fill="' + P.cheek + '"/></g>' +
          '<circle cx="50" cy="61" r="24" fill="' + P.body + '" stroke="' + P.dark + '" stroke-width="1.6"/>' +
          flower + '<circle cx="68" cy="38" r="2.5" fill="' + P.accent2 + '"/>' +
          supEyes(P, 59) + supCheeks(P) +
          '<polygon points="47.4,63.4 52.6,63.4 50,66.8" fill="' + P.accent2 + '"/>' +
          '<path d="M50 66.8 q-2.8 3 -5.8 0 M50 66.8 q2.8 3 5.8 0" stroke="' + P.line + '" stroke-width="2" fill="none" stroke-linecap="round"/>' +
          '<circle cx="83" cy="68" r="3.4" fill="' + P.accent2 + '"/><path d="M86.4 68 V53 M86.4 53 C90 54 92.4 56.4 93 59.6" stroke="' + P.accent2 + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>';
      } },
    /* テッタ: 働き者イヌ (★3・て) — バンダナ+舌ペロ */
    tetta: { p: { bg: "#eef3e4", body: "#d9a05f", dark: "#a5713f", face: "#f7e3c3", accent: "#4f83cc", accent2: "#ffffff", line: "#33302e", cheek: "#ffb7a5" },
      draw: function (P) {
        return '<ellipse cx="23" cy="53" rx="8" ry="16.5" fill="' + P.dark + '" transform="rotate(14 23 53)"/><ellipse cx="77" cy="53" rx="8" ry="16.5" fill="' + P.dark + '" transform="rotate(-14 77 53)"/>' +
          '<circle cx="50" cy="57" r="25" fill="' + P.body + '"/>' +
          '<circle cx="63" cy="49" r="8.6" fill="' + P.dark + '" opacity="0.3"/>' +
          supEyes(P, 55) + supCheeks(P) +
          '<ellipse cx="50" cy="68" rx="11" ry="8" fill="' + P.face + '"/><ellipse cx="50" cy="63.4" rx="4.6" ry="3.4" fill="#4a3428"/>' +
          '<path d="M50 66.8 q0 3 -3.6 3.8" stroke="' + P.line + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
          '<path d="M49.4 70.6 h6.4 v3.6 a3.2 3.2 0 0 1 -6.4 0 Z" fill="#f28bb4"/>' +
          '<path d="M29 84 L71 84 L50 97 Z" fill="' + P.accent + '"/>' +
          '<circle cx="44" cy="87.4" r="1.5" fill="' + P.accent2 + '"/><circle cx="54" cy="87.4" r="1.5" fill="' + P.accent2 + '"/><circle cx="49" cy="91" r="1.5" fill="' + P.accent2 + '"/>';
      } },
    /* ココロ: 応援ネコ (★3・こころ) — 額のハート+リボン */
    kokoro: { p: { bg: "#fdf3e3", body: "#f7e3c3", dark: "#e0b989", face: "#fdf3e3", accent: "#ef6461", accent2: "#f28bb4", line: "#4a3b2e", cheek: "#ffb7a5" },
      draw: function (P) {
        return '<polygon points="29,42 24,17 47,29" fill="' + P.body + '"/><polygon points="71,42 76,17 53,29" fill="' + P.body + '"/>' +
          '<polygon points="30,35 28,24 40,30" fill="' + P.cheek + '"/><polygon points="70,35 72,24 60,30" fill="' + P.cheek + '"/>' +
          '<circle cx="50" cy="59" r="25" fill="' + P.body + '"/>' +
          '<path d="M50 47.6 C44.2 42.2 41.6 38.8 43.8 35.8 C45.6 33.3 49.1 34 50 37 C50.9 34 54.4 33.3 56.2 35.8 C58.4 38.8 55.8 42.2 50 47.6 Z" fill="' + P.accent + '"/>' +
          '<polygon points="71,27 62,21 63,32" fill="' + P.accent2 + '"/><polygon points="71,27 79,20 80,31" fill="' + P.accent2 + '"/><circle cx="71" cy="27" r="3" fill="' + P.accent + '"/>' +
          supEyes(P, 57) + supCheeks(P) +
          '<path d="M50 66 q-3 3.2 -6.2 0 M50 66 q3 3.2 6.2 0" stroke="' + P.line + '" stroke-width="2.1" fill="none" stroke-linecap="round"/>' +
          '<path d="M26 58 L15 55.6 M27 63 L16.4 63.6 M74 58 L85 55.6 M73 63 L83.6 63.6" stroke="' + P.dark + '" stroke-width="1.8" stroke-linecap="round" opacity="0.8"/>';
      } },
    /* パンタ: パンダ (★3・たべもの) — 食パン帽子+笹の葉 */
    panta: { p: { bg: "#eef6ee", body: "#ffffff", dark: "#3a3a3a", face: "#ffffff", accent: "#3f9e4d", accent2: "#f2a541", line: "#33302e", cheek: "#ffb7a5" },
      draw: function (P) {
        return '<circle cx="28" cy="35" r="9.5" fill="' + P.dark + '"/><circle cx="72" cy="35" r="9.5" fill="' + P.dark + '"/>' +
          '<circle cx="50" cy="59" r="25" fill="' + P.body + '" stroke="#ddd6cc" stroke-width="1.6"/>' +
          '<path d="M39 33 a11 9 0 0 1 22 0 Z" fill="' + P.accent2 + '" stroke="#d9930d" stroke-width="1.4"/>' +
          '<path d="M43.4 28.6 v3.4 M50 27.4 v3.6 M56.6 28.6 v3.4" stroke="#d9930d" stroke-width="1.4" stroke-linecap="round"/>' +
          '<ellipse cx="40" cy="56" rx="6.2" ry="8.4" fill="' + P.dark + '" transform="rotate(-16 40 56)"/><ellipse cx="60" cy="56" rx="6.2" ry="8.4" fill="' + P.dark + '" transform="rotate(16 60 56)"/>' +
          '<circle cx="40.6" cy="55" r="2.9" fill="#fff"/><circle cx="59.4" cy="55" r="2.9" fill="#fff"/>' +
          '<circle cx="40.6" cy="55.6" r="1.5" fill="' + P.line + '"/><circle cx="59.4" cy="55.6" r="1.5" fill="' + P.line + '"/>' +
          supCheeks(P) +
          '<ellipse cx="50" cy="64.6" rx="3.2" ry="2.3" fill="' + P.line + '"/>' +
          '<path d="M46.6 70.4 q3.4 2.6 6.8 0" stroke="' + P.line + '" stroke-width="2.1" fill="none" stroke-linecap="round"/>' +
          '<path d="M63 72 C58 66 58 60 61 56 C65 60 66 66 63 72 Z" fill="' + P.accent + '" transform="rotate(24 63 72)"/>';
      } },
    /* イワオ: 岩カメ (★3・つち) — 甲羅ドーム+凛々しい眉 */
    iwao: { p: { bg: "#f0ead9", body: "#7bc96f", dark: "#5b8c5a", face: "#cdeebc", accent: "#8a6642", accent2: "#6b4a2c", line: "#2e4030", cheek: "#ffb7a5" },
      draw: function (P) {
        return '<circle cx="50" cy="59" r="25" fill="' + P.body + '"/>' +
          '<path d="M23.6 54 C23.6 32 76.4 32 76.4 54 C63 45 37 45 23.6 54 Z" fill="' + P.accent + '"/>' +
          '<path d="M37 38.6 L37.6 46 M50 35.4 L50 44.6 M63 38.6 L62.4 46" stroke="' + P.accent2 + '" stroke-width="2" opacity="0.55" stroke-linecap="round"/>' +
          '<path d="M33.5 51.5 L45 54 M66.5 51.5 L55 54" stroke="' + P.dark + '" stroke-width="2.6" stroke-linecap="round"/>' +
          supEyes(P, 58) + supCheeks(P) +
          '<path d="M43.6 70 q6.4 4.2 12.8 0" stroke="' + P.line + '" stroke-width="2.3" fill="none" stroke-linecap="round"/>' +
          '<circle cx="50" cy="80" r="2.2" fill="' + P.face + '"/><circle cx="41" cy="77" r="1.7" fill="' + P.face + '"/><circle cx="59" cy="77" r="1.7" fill="' + P.face + '"/>';
      } }
  };
  function supportSVG(chara, size, silhouette) {
    var art = SUPPORT_ART[chara.id] || SUPPORT_ART.kokoro;
    var P = silhouette ? SUP_SIL : art.p;
    var ring = chara.rarity >= 5 ? "#ffb52e" : (chara.rarity === 4 ? "#8f7fe0" : "#a9c6de");
    var deco = "";
    if (chara.rarity >= 5) {
      deco = '<circle cx="50" cy="50" r="43.2" fill="none" stroke="' + (silhouette ? "#9aa0e0" : "#ffd94d") + '" stroke-width="1.4" stroke-dasharray="3 4" opacity="0.9"/>' +
        supStar4(15, 17, 4.6, ring) + supStar4(86, 14, 3.6, ring) + supStar4(88, 84, 4.2, ring);
    } else if (chara.rarity === 4) {
      deco = supStar4(15, 18, 4, ring) + supStar4(86, 82, 3.6, ring);
    }
    var unknown = silhouette
      ? '<text x="50" y="74" text-anchor="middle" font-size="32" font-weight="bold" fill="#ffffff" stroke="rgba(47,50,96,0.6)" stroke-width="1">？</text>'
      : "";
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 100 100" aria-label="' + esc(silhouette ? "？？？" : chara.name) + '">' +
      '<circle cx="50" cy="50" r="47" fill="' + P.bg + '"/>' +
      art.draw(P) + deco + unknown +
      '<circle cx="50" cy="50" r="46.4" fill="none" stroke="' + ring + '" stroke-width="3"/></svg>';
  }
  function partyPanelHTML() {
    var members = Gacha.formationMembers(save);
    var cards = members.length ? members.map(function (c) {
      return '<span class="supchip">' + supportSVG(c, 44, false) + '<span>' + esc(c.name) + '</span><small>' + esc(Gacha.effectLabel(c)) + '</small></span>';
    }).join("") : '<p class="note">まだ編成していないよ。「なかま」からサポートを選ぼう！</p>';
    return '<section class="panel"><h2>なかま（サポート編成）</h2><div class="suprow">' + cards + '</div>' +
      '<button class="rankbtn" data-goto="party">なかま・編成</button> ' +
      '<button class="rankbtn" data-goto="gacha">ガチャ（石' + Gacha.GACHA_COST + '個）</button></section>';
  }
  // あいさつ種別 (Core.chocoGreeting の戻り値) からセリフ本文を引く。バリエーションは種別+節目キーで安定選択
  function chocoText(g) {
    var name = Core.playerName(save);
    var cat, value, seed;
    var params = { name: name, days: null, level: null, count: null };
    if (g.kind === "milestone") {
      var ms = g.milestone;
      cat = ms.category; value = ms.value; seed = ms.key;
      if (cat === "exam") { params.days = ms.days; if (ms.days !== ms.value) value = "default"; }
      else if (cat === "comeback") params.days = ms.value;
      else if (cat === "levelup") params.level = ms.value;
      else if (cat === "zukan") { params.count = ms.value; if (ms.total && ms.value >= ms.total) value = "full"; } // 級の総数に届いたら完コンプリート用セリフ (3.571 G-29)
      else params.count = ms.value; // streak
    } else if (g.kind === "alldone") {
      cat = "alldone"; seed = g.key;
    } else { // first / repeat
      cat = g.kind; seed = today + ":" + g.kind;
    }
    var bank = CHOCO.lines[cat];
    var arr = null;
    if (bank) arr = Array.isArray(bank) ? bank : (bank[String(value)] || bank["default"]);
    if (!arr || !arr.length) return "";
    var h = 0, s = String(seed);
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return arr[h % arr.length]
      .replace(/\{name\}/g, name)
      .replace(/\{days\}/g, params.days != null ? params.days : "")
      .replace(/\{level\}/g, params.level != null ? params.level : "")
      .replace(/\{count\}/g, params.count != null ? params.count : "");
  }
  // 紙に書くリスト用のチョコのセリフ (CHOCO.lines.paper から日替わりで安定選択)
  function paperChocoText() {
    var bank = CHOCO.lines.paper;
    if (!bank || !bank.length) return "";
    var h = 0, s = "paper:" + today;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return bank[h % bank.length].replace(/\{name\}/g, Core.playerName(save));
  }
  // ホーム用: チョコ+吹き出しパネル。consume=true の時だけ「表示済み」を記録する (モーダル表示中は消費しない)
  function chocoPanelHTML(consume) {
    var g = Core.chocoGreeting(save, entriesForGrade(), today, { loginGap: sessionLoginGap });
    var text = chocoText(g);
    if (consume) { Core.chocoMarkShown(save, g, today); persist(); }
    // 右下の隅から隠し強敵がいぬ〇きちが「チラッと」覗く演出 (装飾のみ・操作対象にしない)。
    // マスター指示で未討伐でもシルエットにせず、常にカラー版で出す
    var peek = '<span class="choco-peek" aria-hidden="true">' + secretSVG(56, false) + '</span>';
    return '<section class="panel choco-panel">' + chocoHTML(text, 92) + peek + '</section>';
  }

  /* ================= 自動生成問題 ================= */
  var autoSeq = 0;
  function readingChoices(entry, kind) {
    var ans = kind === "on" ? entry.on.split("・")[0] : entry.kun.split("・")[0];
    if (!ans) return null;
    /* 対象漢字の全読み (音・訓の全要素) を選択肢から除外する (3.571 A-2)。
       代表読みだけを避けると、対象の第2・第3の読みが「不正解の選択肢」に混入する */
    var own = {};
    (entry.on || "").split("・").forEach(function (r) { if (r) own[r] = true; });
    (entry.kun || "").split("・").forEach(function (r) { if (r) own[r] = true; });
    var pool = shuffle(entriesForGrade().filter(function (e) {
      if (e.k === entry.k) return false;
      var v = kind === "on" ? e.on.split("・")[0] : e.kun.split("・")[0];
      return v && !own[v];
    }));
    var ch = [ans], seen = { };
    seen[ans] = true;
    for (var i = 0; i < pool.length && ch.length < 4; i++) {
      var v = kind === "on" ? pool[i].on.split("・")[0] : pool[i].kun.split("・")[0];
      if (!seen[v]) { seen[v] = true; ch.push(v); }
    }
    if (ch.length < 4) return null;
    return { answer: ans, choices: shuffle(ch) };
  }
  function genReadingQ(entry, kind) {
    if (!entry.v) return null; // 未確認 (v:0) の読みは正解にしない。部首の生成と扱いを揃える (3.571 B-2)
    var r = readingChoices(entry, kind);
    if (!r) return null;
    autoSeq += 1;
    return {
      id: "auto-r" + autoSeq, field: "読み", type: "choice", stamp: kind,
      question: "「" + entry.k + "」の" + (kind === "on" ? "音読み" : "訓読み") + "をえらぼう",
      answer: r.answer, answerKanji: entry.k,
      reading: (entry.on || "") + (entry.kun ? " / " + entry.kun : ""),
      targetKanji: [entry.k], difficulty: entry.g >= 5 ? "中" : "易",
      explanation: entry.k + "は" + entry.g + "年生の漢字。部首は「" + entry.rad + "」だよ。",
      choices: r.choices, grade: currentKankenGrade(), auto: true
    };
  }
  function genRadicalQ(entry) {
    if (!entry.v || entry.rad === "阝") return null;
    var ansName = Core.radicalName(entry);
    var pool = shuffle(entriesForGrade().filter(function (e) { return e.v && e.rad !== "阝" && e.k !== entry.k; }));
    var ch = [ansName], seen = {}; seen[ansName] = true;
    for (var i = 0; i < pool.length && ch.length < 4; i++) {
      var n = Core.radicalName(pool[i]);
      if (!seen[n]) { seen[n] = true; ch.push(n); }
    }
    if (ch.length < 4) return null;
    autoSeq += 1;
    return {
      id: "auto-b" + autoSeq, field: "部首", type: "choice", stamp: null,
      question: "「" + entry.k + "」の部首をえらぼう",
      answer: ansName, answerKanji: entry.k, reading: (entry.on || "") + (entry.kun ? " / " + entry.kun : ""),
      targetKanji: [entry.k], difficulty: entry.g >= 4 ? "中" : "易",
      explanation: entry.k + "の部首は「" + entry.rad + "（" + ansName + "）」だよ。",
      choices: shuffle(ch), grade: currentKankenGrade(), auto: true
    };
  }
  function genStrokeQ(entry) {
    if (!entry.st) return null;
    var cand = [entry.st, entry.st + 1, entry.st - 1, entry.st + 2].filter(function (n) { return n > 0; });
    cand = Array.from(new Set(cand));
    if (cand.length < 4) cand.push(entry.st + 3);
    autoSeq += 1;
    return {
      id: "auto-s" + autoSeq, field: "総画数", type: "choice", stamp: "shape",
      question: "「" + entry.k + "」は何画かな",
      answer: entry.st + "画", answerKanji: entry.k, reading: (entry.on || "") + (entry.kun ? " / " + entry.kun : ""),
      targetKanji: [entry.k], difficulty: "中",
      explanation: entry.k + "は" + entry.st + "画だよ。",
      choices: shuffle(cand.map(function (n) { return n + "画"; })), grade: currentKankenGrade(), auto: true
    };
  }
  function autoForField(field, difficulty, excludeIds, opts) {
    // 難易度ごとの学年プール。五級では新規の6年生を中心にしつつ下級も混ぜる (六級の従来プールは不変)。
    // 九級など上限学年が小さい級では、その級の範囲内で学年プールを組み直す (3.640)
    var g5mode = currentKankenGrade() === 5;
    var maxG = maxSchoolGrade();
    var grades;
    if (maxG <= 4) {
      grades = difficulty === "難" ? [maxG]
        : difficulty === "中" ? [maxG, maxG - 1, maxG - 2].filter(function (y) { return y >= 1; })
        : [1, 2, 3, 4].filter(function (y) { return y <= maxG; });
    } else {
      grades = difficulty === "難" ? (g5mode ? [6, 5] : [5])
        : difficulty === "中" ? (g5mode ? [6, 4, 5, 3] : [4, 5, 3])
        : (g5mode ? [1, 2, 3, 5, 6] : [1, 2, 3, 5]);
    }
    var entries = shuffle(entriesForGrade().filter(function (e) { return grades.indexOf(e.g) >= 0; }));
    // 未出会いの漢字を優先する (3.600): 分野クエストの自動生成は、まだ出会っていない漢字から先に作る
    if (opts && opts.preferUnseen) {
      entries = entries.map(function (e, i) { return { e: e, i: i, u: Core.monsterStatus(save, e.k) === "unseen" ? 0 : 1 }; })
        .sort(function (a, b) { return a.u - b.u || a.i - b.i; })
        .map(function (x) { return x.e; });
    }
    var out = [];
    for (var i = 0; i < entries.length; i++) {
      var q = null;
      if (field === "読み") q = genReadingQ(entries[i], Math.random() < 0.6 ? "on" : "kun");
      else if (field === "部首") q = genRadicalQ(entries[i]);
      else if (field === "総画数") q = genStrokeQ(entries[i]);
      if (q && !excludeIds[q.id]) { out.push(q); if (out.length >= 12) break; }
    }
    return out;
  }

  /* ================= 難易度 (冒険モード, 3.60) ================= */
  function questDifficulty() {
    var d = save.questDifficulty;
    return (d === "easy" || d === "hard") ? d : "normal";
  }
  /* 難易度で使う級プール: かんたん=下の級 / むずかしい=上の級 (プールがある場合だけ。無ければ現在の級) */
  function poolQuestionsForDifficulty() {
    var g = currentKankenGrade(), d = questDifficulty();
    if (d === "easy" && g === 5) return QUESTIONS.filter(function (q) { return q.grade === 6; });
    if (d === "hard" && g === 6) return QUESTIONS.filter(function (q) { return q.grade === 5; });
    return questionsForGrade();
  }
  /* 並びの寄せ: かんたん=倒したことのある漢字の問題を先に / むずかしい=弱い・未遭遇の漢字を先に (同点は元の順序を維持) */
  function biasOrder(qs) {
    var d = questDifficulty();
    if (d === "normal") return qs;
    function score(q) {
      var s = 0;
      (q.targetKanji || []).forEach(function (k) {
        var st = Core.monsterStatus(save, k);
        var m = save.monsters[k];
        if (d === "easy") {
          if (st === "conquered") s += 3; else if (st === "defeated") s += 2; else if (st === "seen") s += 1;
        } else {
          if (st === "unseen") s += 3; else if (m && m.lastResult === "×") s += 3; else if (m && m.due) s += 2; else if (st === "seen") s += 1;
        }
      });
      return s;
    }
    return qs.map(function (q, i) { return { q: q, s: score(q), i: i }; })
      .sort(function (a, b) { return b.s - a.s || a.i - b.i; })
      .map(function (x) { return x.q; });
  }

  /* ================= セッション内の重複防止 (3.521) =================
     1セッション (クエスト/対戦) の中で同じ問題を二度出さないための選出器。
     問題IDで重複を弾くのに加え、自動生成問題は「対象漢字×分野」の組み合わせでも
     重複させない (自動生成はIDが毎回新規なので、IDだけでは守れない)。
     作問済み問題の漢字×分野も登録し、後から来る自動生成との衝突も防ぐ。
     分野プールが小さい場合は、呼び出し側が他分野や級プール全体から補充する
     (重複させるくらいなら他分野を混ぜる、というのが確定仕様) */
  function makeSessionPicker(limit) {
    var usedIds = {}, usedKF = {}, out = [];
    function take(q) {
      if (!q || usedIds[q.id] || out.length >= limit) return false;
      // 先頭の対象漢字×分野の重複は、自動生成・作問済みの区別なく弾く (3.571 A-5)
      if (q.targetKanji && q.targetKanji.length && usedKF[q.targetKanji[0] + "|" + q.field]) return false;
      usedIds[q.id] = true;
      (q.targetKanji || []).forEach(function (k) { usedKF[k + "|" + q.field] = true; });
      out.push(q);
      return true;
    }
    return { take: take, out: out, usedIds: usedIds, usedKF: usedKF };
  }

  /* ================= クエスト出題ローテーション (3.600) =================
     前回のクエストで出た問題を後回しにする (安定ソート。同点は元の順序を維持)。
     プールが足りない分野では後回しにされた分もそのまま使うので、被りは許容される */
  function rotDefer(qs) {
    var last = Core.questLastKeySet(save);
    if (!Object.keys(last).length) return qs;
    var fresh = [], stale = [];
    qs.forEach(function (q) { (last[Core.questKeyOf(q)] ? stale : fresh).push(q); });
    return fresh.concat(stale);
  }
  function hasUnseenTarget(q) {
    return (q.targetKanji || []).some(function (k) { return Core.monsterStatus(save, k) === "unseen"; });
  }
  /* 未出会いの漢字を含む問題を前に寄せる (安定ソート) */
  function unseenFirstSort(qs) {
    var withU = [], without = [];
    qs.forEach(function (q) { (hasUnseenTarget(q) ? withU : without).push(q); });
    return withU.concat(without);
  }

  /* ================= クエスト構築 ================= */
  function buildFieldQuest(field, rank, opts) {
    var diffs = rank === 1 ? ["易", "中"] : rank === 2 ? ["中", "易", "難"] : ["難", "中"];
    var pool = poolQuestionsForDifficulty().filter(function (q) { return q.field === field; });
    var ordered = [];
    diffs.forEach(function (d) { ordered = ordered.concat(shuffle(pool.filter(function (q) { return q.difficulty === d; }))); });
    ordered = ordered.concat(shuffle(pool));
    ordered = biasOrder(ordered);
    ordered = rotDefer(ordered); // 前回出た問題は後回し (3.600)
    if (opts && opts.unseenFirst) ordered = unseenFirstSort(ordered); // デイリーの新規比率を寄せる (3.600)
    var picker = makeSessionPicker(10);
    ordered.forEach(function (q) { picker.take(q); });
    if (picker.out.length < 10) {
      autoForField(field, rank === 1 ? "易" : rank === 2 ? "中" : "難", picker.usedIds, { preferUnseen: true }).forEach(function (q) { picker.take(q); });
    }
    // 分野プールが尽きたら、重複させる代わりに級プール全体 (他分野) → 自動生成で補充する
    if (picker.out.length < 10) {
      rotDefer(shuffle(poolQuestionsForDifficulty().slice())).forEach(function (q) { picker.take(q); });
    }
    if (picker.out.length < 10) {
      ["読み", "部首", "総画数"].forEach(function (f) {
        autoForField(f, "中", picker.usedIds, { preferUnseen: true }).forEach(function (q) { picker.take(q); });
      });
    }
    return shuffle(picker.out);
  }
  /* 章ボス戦の問題 (3.590): その章の分野から ★3 相当 (難しめ) で10問。
     分野プール→その分野の自動生成の順で集め、尽きた場合だけ級プール全体で補充する
     (重複させるくらいなら他分野を混ぜる、という既存仕様に合わせる) */
  function buildBossQuestions(field) {
    var pool = poolQuestionsForDifficulty().filter(function (q) { return q.field === field; });
    var ordered = [];
    ["難", "中", "易"].forEach(function (d) { ordered = ordered.concat(shuffle(pool.filter(function (q) { return q.difficulty === d; }))); });
    ordered = ordered.concat(shuffle(pool));
    var picker = makeSessionPicker(10);
    ordered.forEach(function (q) { picker.take(q); });
    if (picker.out.length < 10) autoForField(field, "難", picker.usedIds).forEach(function (q) { picker.take(q); });
    if (picker.out.length < 10) {
      shuffle(poolQuestionsForDifficulty().slice()).forEach(function (q) { picker.take(q); });
    }
    if (picker.out.length < 10) {
      ["読み", "部首", "総画数"].forEach(function (f) {
        autoForField(f, "中", picker.usedIds).forEach(function (q) { picker.take(q); });
      });
    }
    return shuffle(picker.out);
  }
  /* 章ボスへの挑戦: ボスの姿は、その分野の問題に出てくる一番格上の漢字モンスター */
  function startChapterBoss(field) {
    var qs = buildBossQuestions(field);
    if (!qs.length) return;
    var bossEntry = null;
    qs.forEach(function (q) {
      (q.targetKanji || []).forEach(function (k) {
        var e = entryOf(k);
        if (!e) return;
        if (!bossEntry || e.g > bossEntry.g || (e.g === bossEntry.g && (e.st || 0) > (bossEntry.st || 0))) bossEntry = e;
      });
    });
    var chName = (STORY.chapters[field] || {}).name || field + "の章";
    startQuest(qs, {
      field: field, label: chName + " ボス",
      boss: { field: field, kanji: bossEntry ? bossEntry.k : null },
      rates: { shiny: 0, secret: 0 }, // 章ボス戦では色違い・隠れ強敵は出ない
      battleOpts: { hpPerQuestion: Core.CHAPTER_BOSS_HP_PER_QUESTION, damageScale: Core.CHAPTER_BOSS_DAMAGE_SCALE }
    });
  }

  function buildKanjiQuest(entry) {
    // 現在の級の問題プールを優先し、無ければ全プールから拾う (下級の字の復習など)
    var qs = questionsForGrade().filter(function (q) { return q.targetKanji.indexOf(entry.k) >= 0; });
    if (!qs.length) qs = QUESTIONS.filter(function (q) { return q.targetKanji.indexOf(entry.k) >= 0; });
    var extra = [genReadingQ(entry, "on"), genReadingQ(entry, "kun"), genRadicalQ(entry), genStrokeQ(entry)];
    extra.forEach(function (q) { if (q) qs.push(q); });
    qs = shuffle(qs);
    var field = qs.length && qs[0].field === "部首" ? "部首" : "読み";
    var fill = autoForField("読み", entry.g >= 5 ? "中" : "易", {});
    var picker = makeSessionPicker(10);
    qs.forEach(function (q) { picker.take(q); });
    fill.forEach(function (q) { picker.take(q); });
    return { questions: picker.out, field: field };
  }
  function questionsForKanji(k, preferWrite) {
    var e = entryOf(k); if (!e) return null;
    var qs = questionsForGrade().filter(function (q) { return q.targetKanji.indexOf(k) >= 0; });
    if (!qs.length) qs = QUESTIONS.filter(function (q) { return q.targetKanji.indexOf(k) >= 0; });
    if (preferWrite) {
      var w = qs.filter(function (q) { return q.type === "write"; });
      if (w.length) return w[0];
    }
    if (qs.length) return qs[0];
    return genReadingQ(e, "on") || genReadingQ(e, "kun") || genRadicalQ(e);
  }
  function buildReviewQuest() {
    var due = Core.dueMonsters(save, today);
    var ks = due.map(function (d) { return d.kanji; });
    if (!ks.length) {
      var seen = Object.keys(save.monsters).filter(function (k) { return save.monsters[k].seen && save.monsters[k].correct < Core.CONQUER_COUNT; });
      seen.sort(function (a, b) { return save.monsters[a].correct - save.monsters[b].correct; });
      ks = seen.slice(0, 10);
    }
    if (!ks.length) return []; // 復習対象が0体 (初回など) の時はクエスト自体を作らない
    var picker = makeSessionPicker(10);
    ks.forEach(function (k) { var q = questionsForKanji(k, true); if (q) picker.take(q); });
    if (picker.out.length < 10) {
      autoForField("読み", "中", picker.usedIds).forEach(function (q) { picker.take(q); });
    }
    return shuffle(picker.out);
  }
  function buildNewQuest() {
    var unseenQ = rotDefer(shuffle(poolQuestionsForDifficulty().filter(function (q) {
      return q.targetKanji.some(function (k) { return Core.monsterStatus(save, k) === "unseen"; });
    })));
    var picker = makeSessionPicker(10);
    unseenQ.forEach(function (q) { picker.take(q); });
    if (picker.out.length < 10) {
      var unseenEntries = shuffle(entriesForGrade().filter(function (e) { return Core.monsterStatus(save, e.k) === "unseen"; }));
      for (var i = 0; i < unseenEntries.length && picker.out.length < 10; i++) {
        var q = genReadingQ(unseenEntries[i], "on") || genReadingQ(unseenEntries[i], "kun");
        if (q) picker.take(q);
      }
    }
    return shuffle(picker.out);
  }
  function buildStrongQuest(unseenFirst) {
    var acc = Core.fieldAccuracy(save);
    var fields = fieldsForGrade(); // 得意分野は現在の級の分野からだけ選ぶ (級が違う分野の履歴に引っ張られない)
    var best = "読み", bestRate = -1;
    Object.keys(acc).forEach(function (f) {
      if (fields.indexOf(f) < 0) return;
      if (acc[f].total >= 5) { var r = acc[f].ok / acc[f].total; if (r > bestRate) { bestRate = r; best = f; } }
    });
    return { field: best, questions: buildFieldQuest(best, 2, unseenFirst ? { unseenFirst: true } : null) };
  }
  /* ================= チャレンジ (エンドレス/ハードコア, 3.60) ================= */
  var hcDifficulty = "normal"; // ハードコアの難易度選択 (画面上の選択状態。記録は難易度ごとにセーブ/端末へ)
  /* むずかしい用のプール: 上の級 (あれば) を、難の問題を先にして返す */
  function hardPoolQuestions() {
    var g = currentKankenGrade();
    var pool = g === 6 ? QUESTIONS.filter(function (q) { return q.grade === 5; }) : questionsForGrade();
    return shuffle(pool.slice()).sort(function (a, b) { return (DIFF_RANK[b.difficulty] || 2) - (DIFF_RANK[a.difficulty] || 2); });
  }
  /* チャレンジ用の問題バッチ (選択式のみ)。used = {ids, kf} の使用済み集合を
     バッチ間で引き継ぎ、同じ問題・同じ漢字×分野の自動生成を繰り返さない */
  function buildChallengeBatch(used, poolOverride) {
    var picker = makeSessionPicker(10);
    Object.keys(used.ids || {}).forEach(function (id) { picker.usedIds[id] = true; });
    Object.keys(used.kf || {}).forEach(function (k) { picker.usedKF[k] = true; });
    var pool = shuffle((poolOverride || poolQuestionsForDifficulty()).filter(function (q) { return q.type === "choice"; }));
    pool.forEach(function (q) { picker.take(q); });
    if (picker.out.length < 10) {
      ["読み", "部首", "総画数"].forEach(function (f) {
        autoForField(f, "中", picker.usedIds).forEach(function (q) { picker.take(q); });
      });
    }
    used.ids = picker.usedIds; used.kf = picker.usedKF;
    return picker.out;
  }
  /* ================= 下の級ラッシュ (3.610 新設 → 3.611 確定仕様) =================
     マスター発案: 飛び級で上の級から始めた子は、下の級の漢字 (六級なら小1〜小4の642字) と
     ほぼ出会えないまま図鑑が埋まらない。その未出会いの漢字だけを高速で回収するモード。
     確定仕様 (2026-12-08 マスター決定):
       - 対象は選択式: 級ごと (下位級バンド) または「全部まとめて」。入口で残り体数を表示
       - 進み方も選択式: 区切りモード (20問1セット) / 連続モード (区切りなし・やめた所まで記録)
       - 正解は通常どおり1回分だけ数える (制覇=5回正解のルール不変。出会いの高速化に専念)
       - 出題はランダムミックス: 自動生成 (読み音・訓/部首/総画数) + その字の作問 (選択式) があれば混ぜる
       - ご褒美は石+バッジ: コンボ節目 (10コンボ+5石/20コンボ+15石/以降10ごとに+10石ずつ増),
         区切り20問完走 +20石, 級バンド全回収で制覇バッジ+100石, 連続モード自己ベスト更新 +10石。
         基本報酬 (正解ごとの石・お金) は通常クエストと同じで、インフレさせない
     記録は通常クエストと同じ (SRS・図鑑・スタンプに反映し、間違えた字は復習対象に入る) */
  var RUSH_QUESTION_COUNT = 20;
  var RUSH_GRADE_LABELS = { 1: "十級", 2: "九級", 3: "八級", 4: "七級", 5: "六級" }; // 学年 -> その学年が新規になる級
  var rushModeSel = "set"; // ラッシュ設定画面の選択状態 (区切り=set / 連続=continuous)
  function rushBandOf(e) { return e.g; } // バンド = 学年 (その学年の字が新規になる級と対応)
  function rushBandEntries(band) {
    var maxG = maxSchoolGrade();
    return entriesForGrade().filter(function (e) {
      return e.g < maxG && (band === "all" || e.g === band) && Core.monsterStatus(save, e.k) === "unseen";
    });
  }
  function rushTargetEntries() { return rushBandEntries("all"); }
  function rushBandBeforeCounts() {
    var maxG = maxSchoolGrade(), out = {};
    for (var y = 1; y < maxG; y++) out[y] = rushBandEntries(y).length;
    return out;
  }
  /* ラッシュ1問分の生成: その字の作問 (選択式のみ) と自動生成をランダムに混ぜる */
  function rushQuestionFor(e, state) {
    var gens = [];
    // 作問は「その字が主対象 (targetKanji[0]) のもの」だけを混ぜる (ラッシュはその字との出会いが目的)
    var authoredMain = QUESTIONS.filter(function (q) {
      return q.type === "choice" && (q.targetKanji || [])[0] === e.k && !state.usedIds[q.id];
    });
    if (authoredMain.length) gens.push(function () { return authoredMain[Math.floor(Math.random() * authoredMain.length)]; });
    gens.push(function () { return genReadingQ(e, "on"); });
    gens.push(function () { return genReadingQ(e, "kun"); });
    gens.push(function () { return genRadicalQ(e); });
    gens.push(function () { return genStrokeQ(e); });
    var order = shuffle(gens.slice());
    for (var i = 0; i < order.length; i++) {
      var q = order[i]();
      if (q && !state.usedIds[q.id] && !state.usedKF[q.targetKanji[0] + "|" + q.field]) return q;
    }
    return null;
  }
  function buildRushQuestions(state, count) {
    var entries = shuffle(rushBandEntries(state.target).filter(function (e) { return !state.usedKanji[e.k]; }));
    var out = [];
    for (var i = 0; i < entries.length && out.length < count; i++) {
      var q = rushQuestionFor(entries[i], state);
      if (!q) continue;
      state.usedIds[q.id] = true;
      (q.targetKanji || []).forEach(function (k) { state.usedKF[k + "|" + q.field] = true; });
      state.usedKanji[entries[i].k] = true;
      out.push(q);
    }
    return out;
  }
  function startRush(target, mode) {
    var state = { target: target, mode: mode, usedKanji: {}, usedIds: {}, usedKF: {}, milestonePaid: 0, bonusStones: 0, note: null, exhausted: false };
    var qs = buildRushQuestions(state, RUSH_QUESTION_COUNT);
    if (!qs.length) { alert("下の級の漢字は 全部 出会えたよ！"); return; }
    trackEvent("rush_start", { grade: currentKankenGrade(), target: String(target), mode: mode, count: qs.length });
    startQuest(qs, {
      label: "⚡ 下の級ラッシュ", field: "読み", rush: state,
      battleQuestions: mode === "continuous" ? 10000 : qs.length
    });
  }
  function viewRushSetup() {
    var maxG = maxSchoolGrade();
    var total = rushTargetEntries().length;
    var modeBtns = [["set", "✂️ 区切りモード（20問で ひと区切り）"], ["continuous", "🔁 連続モード（やめるまで つづく）"]]
      .map(function (m) {
        return '<button class="rankbtn' + (rushModeSel === m[0] ? " on" : "") + '" data-rushmode="' + m[0] + '">' + m[1] + '</button> ';
      }).join("");
    var rows = "";
    for (var y = 1; y < maxG; y++) {
      var left = rushBandEntries(y).length;
      var label = RUSH_GRADE_LABELS[y] || (y + "年生");
      var cleared = !!(save.rushClears && save.rushClears[y]);
      rows += '<p class="rushrow">' + (left > 0
        ? '<button class="bigbtn" data-rushtarget="' + y + '">' + label + '（あと ' + left + '体）</button>'
        : '<button class="bigbtn" disabled>' + label + '（全部 出会えたよ' + (cleared ? " 🏆制覇済み" : "") + '）</button>') + '</p>';
    }
    app.innerHTML = '<h1 class="ptitle">⚡ 下の級ラッシュ</h1>' +
      '<section class="panel"><h2>すすみ方を えらぼう</h2><div>' + modeBtns + '</div>' +
      '<p class="note">区切りモード： 20問 おわると 結果が出るよ（完走で 💎石 +20）。連続モード： どんどん つづくよ。やめた所まで 記録されるし、コンボが 伸びつづけるよ。</p></section>' +
      '<section class="panel"><h2>どの級を うめる？</h2>' +
      (total > 0
        ? rows + '<p class="rushrow"><button class="bigbtn" data-rushtarget="all">全部まとめて（あと ' + total + '体）</button></p>'
        : '<p>🎉 下の級の 漢字は 全部 出会えたよ！</p>') +
      '<p class="note">正解は ふつうの クエストと 同じく 1回分だけ 数えるよ。まちがえた 漢字は ふくしゅうに 出るよ。</p>' +
      '<button class="rankbtn" data-nav="quests">クエストに もどる</button></section>' + nav("quests");
    bindNav();
  }

  function startEndless() {
    var used = { ids: {}, kf: {} };
    var qs = buildChallengeBatch(used, null);
    if (!qs.length) { alert("問題が足りないみたいです"); return; }
    trackEvent("endless_start", { grade: currentKankenGrade(), difficulty: questDifficulty() });
    startQuest(qs, { label: "♾️ エンドレス", field: "読み", battleQuestions: 10000,
      endless: { lives: Core.ENDLESS_LIVES_SOLO, used: used } });
  }
  function startHardcore() {
    var def = Core.hardcoreDifficultyDef(hcDifficulty);
    var used = { ids: {}, kf: {} };
    var qs = buildChallengeBatch(used, def.id === "hard" ? hardPoolQuestions() : null);
    if (!qs.length) { alert("問題が足りないみたいです"); return; }
    trackEvent("hardcore_start", { grade: currentKankenGrade(), difficulty: def.id });
    startQuest(qs, { label: "💀 ハードコア（" + def.name + "）", field: "読み", battleQuestions: 10000,
      rates: { shiny: def.shinyRate, secret: def.secretRate },
      hardcore: { difficulty: def.id, lives: def.lives, goal: Core.HARDCORE_GOAL, used: used, depth: 0 } });
  }

  function ensureTodayQuests() {
    // 級を切り替えたら、その日のクエストは新しい級で作り直す (save.today.grade で判定)
    if (save.today.date === today && save.today.list.length === 3 && save.today.grade === currentKankenGrade()) {
      // 生成済みでも、復習対象0体なのに復習枠のままなら差し替える (旧生成分の修復)
      var slot = save.today.list[1];
      if (slot && slot.kind === "review" && !slot.done && Core.reviewTargetCount(save) === 0) {
        save.today.list[1] = { kind: "new2", label: STORY.daily.new2, done: false, questions: buildNewQuest() };
        persist();
      }
      return;
    }
    // 復習対象が0体の間 (初回など) は、復習枠を「新規のつづき」に差し替える (まだ起きていない再戦を前提にしない)
    var second = Core.reviewTargetCount(save) > 0
      ? { kind: "review", label: STORY.daily.review, done: false, questions: buildReviewQuest() }
      : { kind: "new2", label: STORY.daily.new2, done: false, questions: buildNewQuest() };
    // 復習枠がある日は、新規枠だけでは全体の1/3に届きにくいので、得意分野枠でも
    // 未出会いの漢字の問題を前に寄せて、デイリー全体で未出会い比率を確保する (3.600)
    var strong = buildStrongQuest(second.kind === "review");
    save.today = {
      date: today,
      grade: currentKankenGrade(),
      list: [
        { kind: "new", label: STORY.daily["new"], done: false, questions: buildNewQuest() },
        second,
        { kind: "strong", label: STORY.daily.strong + "（" + strong.field + "）", field: strong.field, done: false, questions: strong.questions }
      ]
    };
    persist();
  }

  /* ================= バッジ ================= */
  var BADGES = [
    { id: "first", name: "初討伐！", test: function (s) { return Core.zukanSummary(s)(entriesForGrade()).defeated >= 1; } },
    { id: "z50", name: "図鑑50体", test: function (s) { return Core.zukanSummary(s)(entriesForGrade()).defeated >= 50; } },
    { id: "z100", name: "図鑑100体", test: function (s) { return Core.zukanSummary(s)(entriesForGrade()).defeated >= 100; } },
    { id: "z200", name: "図鑑200体", test: function (s) { return Core.zukanSummary(s)(entriesForGrade()).defeated >= 200; } },
    { id: "z400", name: "図鑑400体", test: function (s) { return Core.zukanSummary(s)(entriesForGrade()).defeated >= 400; } },
    // コンプリート判定は現在の級の母数 (六級835 / 五級1,026)。バッジIDは旧セーブ互換のため z835 のまま
    { id: "z835", name: "図鑑コンプリート！", test: function (s) { var es = entriesForGrade(); return Core.zukanSummary(s)(es).defeated >= es.length; } },
    { id: "conq1", name: "初めての制覇", test: function (s) { return Core.zukanSummary(s)(entriesForGrade()).conquered >= 1; } },
    { id: Core.HIDDEN_MONSTER.badgeId, name: Core.HIDDEN_MONSTER.badgeName, test: function (s) { return Core.secretState(s).defeats >= 1; } },
    { id: "hardcorehard", name: "一問入魂・真の制覇者", test: function (s) { return Core.challengeState(s).hardcoreBest.hard >= Core.HARDCORE_GOAL; } },
    { id: "streak7", name: "7日連続！", test: function (s) { return s.streak.count >= 7; } },
    { id: "streak30", name: "30日連続！", test: function (s) { return s.streak.count >= 30; } }
  ];
  /* 章ボス討伐バッジ (3.590): 章 (分野) ごとに1つ。章立ては STORY.chapters が正本 */
  Object.keys(STORY.chapters).forEach(function (f) {
    BADGES.push({ id: "boss:" + f, name: STORY.chapters[f].name + "のボス討伐！", test: function (s) { return !!(s.bossClears && s.bossClears[f]); } });
  });
  /* ラッシュ制覇バッジ (3.611): 下位級バンド (学年) ごとに1つ。rushClears が正本 */
  [1, 2, 3, 4, 5].forEach(function (y) {
    BADGES.push({ id: "rush:" + y, name: RUSH_GRADE_LABELS[y] + "ラッシュ制覇！", test: function (s) { return !!(s.rushClears && s.rushClears[y]); } });
  });
  function checkBadges() {
    var got = [];
    BADGES.forEach(function (b) {
      if (!save.badges[b.id] && b.test(save)) { save.badges[b.id] = today; got.push(b.name); }
    });
    return got;
  }

  /* ================= 画面描画 ================= */
  var app = document.getElementById("app");
  var session = null;
  var updateNotice = null; // 起動時に検出した「アプリが新しくなった」通知 {from, to} (3.522)。ホームで1回だけ出す
  var SEEN_VERSION_KEY = "mojinokuni-seen-version"; // 端末で最後に見た版数 (プロフィールとは別に端末単位)
  var gachaResult = null; // プロトタイプ3: 直近のガチャ結果
  var pendingLoginGot = 0; // 名前入力を挟んだ場合に、後で見せるログインボーナス
  // ログインボーナス通知を取り出す (取り出したら消える。お受験モードから始めても
  // 最初にホームへ戻った時に必ず見せるための受け渡し。3.571 G-14)
  function takePendingLoginGot() { var g = pendingLoginGot; pendingLoginGot = 0; return g; }
  var sessionLoginGap = null; // 今回の起動で、前回ログインから空いた日数 (初回/同日は null)。チョコの復帰あいさつ判定用

  /* トップ画面 (最初の画面)。初回は名前入力＋2入口、プロフィールがある端末では
     名前入力は出さず、2入口がそのままモード切替として働く。
     冒険モードのホーム／お受験モード入口の「トップへ もどる」(data-gotop) の戻り先でもある */
  /* 規約同意 (おうちの人向け)。初回だけ出す。同意すると遊んだ記録・
     ランキング・クラウドバックアップ (PIN設定時) が有効になる。
     同意しなくても端末内だけで遊べる (復旧はできない) */
  /* アカウントゲート画面 (3.750)。名前+ID が無い間は通常画面へ入らせず、
     まなびの星入口で名前を付けてから戻る動線にする。既存データは消さず・合流せず、
     おうちの人モードで確認できる道を残す。 */
  function viewAccountGate(loginGot) {
    pendingLoginGot = loginGot || 0;
    var existing = (save.player && save.player.nameSet)
      ? '<p class="note">この端末には、まえの ぼうけんしゃ「' + esc(Core.playerName(save)) + '」の 記録が あるよ。記録は 消えないよ。おうちの人が 確かめてから つなげるね。</p>'
      : "";
    app.innerHTML = '<header class="hero" data-band="' + currentBand() + '"><h1>もじのくに</h1>' +
      '<p class="subtitle">漢検アプリ（詳細版）</p></header>' +
      '<section class="panel accountgate"><h2>🌟 まず まなびの星で なまえを つけよう</h2>' +
      '<p>ここ「もじのくに」は、模試や 復習を しっかりやる 詳細版だよ。</p>' +
      '<p>あそぶ前に、まなびの星で なまえを つけてね。なまえを つけたら、ここへ もどってこられるよ。</p>' +
      existing +
      '<a class="bigbtn" href="https://manabi-town.pages.dev/?from=mojinokuni">まなびの星へ行って名前をつける</a>' +
      '<p class="note">なまえは 本名じゃなくて 大丈夫だよ。</p></section>' +
      '<section class="panel parentlink"><button class="rankbtn" data-parentgate="1">🏠 おうちの人へ（まえの記録の確認・セーブの引き継ぎ）</button></section>' +
      footerHTML();
  }
  function viewTerms(loginGot) {
    app.innerHTML = '<h1 class="ptitle">🏠 おうちの人へ</h1>' +
      '<section class="panel"><h2>利用規約・プライバシーについて</h2>' +
      '<p>「もじのくに」は、進み具合（セーブデータ）を基本この端末の中に保存します。</p>' +
      '<p>同意いただくと、次のことができるようになります。</p>' +
      '<ul><li>遊んだ記録（プレイヤー名・日時・級・結果）の送信と集計</li>' +
      '<li>ランキングへの名前とモンスター数の掲載</li>' +
      '<li>セーブデータのクラウドバックアップ（暗証番号で暗号化して保存します。端末が壊れた・買い替えたときに、IDと暗証番号で復旧できます）</li></ul>' +
      '<p>集めた情報は、復旧・集計・アプリ改善のためだけに使い、第三者へ売ったり渡したりしません。バックアップの中身は暗証番号で暗号化されるため、運営側でも中身は読めません。暗証番号を忘れると復旧できませんので、メモしておいてください。</p>' +
      '<p>同意しなくても、端末内だけでそのまま遊べます。ただし端末のデータが消えた場合、進み具合は復旧できません。設定はあとからおうちの人モードでいつでも変えられます。</p>' +
      '<p>クラウドバックアップ用の暗証番号（数字4〜8桁。あとからでも設定できます）<br>' +
      '<input id="terms-pin" inputmode="numeric" autocomplete="off" maxlength="8" style="font-size:1.2em;width:10em" placeholder="例：1234"></p>' +
      '<p><button class="bigbtn" id="terms-agree">同意して始める</button></p>' +
      '<p><button class="rankbtn" id="terms-decline">同意しないで遊ぶ（端末内のみ）</button></p></section>';
    document.getElementById("terms-agree").addEventListener("click", function () {
      var pin = (document.getElementById("terms-pin").value || "").trim();
      if (pin && !/^[0-9]{4,8}$/.test(pin)) { alert("暗証番号は数字4〜8桁で入力してください（空欄でも始められます）"); return; }
      if (window.MojiStats) {
        window.MojiStats.setTerms(storage, true);
        if (pin) window.MojiStats.setCloudPin(storage, pin);
      }
      if (save.player && save.player.nameSet) viewHome(loginGot); else viewName(loginGot);
    });
    document.getElementById("terms-decline").addEventListener("click", function () {
      if (window.MojiStats) window.MojiStats.setTerms(storage, false);
      if (save.player && save.player.nameSet) viewHome(loginGot); else viewName(loginGot);
    });
  }
  function viewName(loginGot) {
    pendingLoginGot = loginGot || 0;
    var head = '<header class="hero" data-band="' + currentBand() + '"><h1>もじのくに</h1>' +
      '<p class="subtitle">漢検アプリ</p>' +
      '<p class="storyline">図鑑を取り戻す旅に出よう！</p></header>';
    if (save.player && save.player.nameSet) {
      // プロフィール保持のまま戻ってきた場合: 名前は再要求しない (セーブには一切触れない)
      app.innerHTML = head +
        '<section class="panel nameform"><h2>おかえり、' + esc(Core.playerName(save)) + '！</h2>' +
        chocoHTML(CHOCO.nameIntro, 92) +
        '<p class="intro">どちらのモードで あそぶ？進み具合（学習データ）は どちらのモードでも 共通だよ。</p></section>' +
        modeEntryHTML() +
        parentInfoHTML() +
        footerHTML();
      return;
    }
    app.innerHTML = head +
      '<section class="panel nameform"><h2>ぼうけんしゃの なまえを おしえてね</h2>' +
      chocoHTML(CHOCO.nameIntro, 92) +
      '<p class="intro">' + esc(storyIntro()) + '</p>' +
      '<input type="text" id="player-name" maxlength="' + Core.NAME_MAX + '" placeholder="なまえ（' + Core.NAME_MAX + '文字まで）" autocomplete="off">' +
      '<p class="note">名前は後から「設定」で変えられます。入力しなくても、仮名「' + esc(Core.DEFAULT_NAME) + '」で始められます。名前はこの端末の中だけに保存されます。</p></section>' +
      modeEntryHTML() +
      parentInfoHTML() +
      footerHTML();
  }

  /* はじめの一歩 (3.660, P1-1): 名前を入れて冒険モードを選んだ直後、初めての人だけに
     3枚の短い案内を出す。save.introSeen に見たことを記録し、2回目以降は出さない。
     お受験モードから始めた場合は出さない (シリアス入口が別フロー)。 */
  function viewIntro() {
    app.innerHTML = '<header class="hero" data-band="' + currentBand() + '"><h1>もじのくに</h1>' +
      '<p class="subtitle">漢検アプリ</p></header>' +
      '<h1 class="ptitle">' + esc(Core.playerName(save)) + '、はじめの 一歩</h1>' +
      '<section class="panel"><h2>① 今日のクエストを 1回 やってみよう</h2>' +
      '<p>ホームの「今日のクエスト」から、1回だけ やってみよう。10問だよ。</p></section>' +
      '<section class="panel"><h2>② 正解すると 石が もらえるよ</h2>' +
      '<p>正解すると 💎石が もらえるよ。石が 100個 たまると、ガチャが 引けるよ。</p></section>' +
      '<section class="panel"><h2>③ 分からなくなったら「あそびかた」を見てね</h2>' +
      '<p>ホームの「❓ あそびかた」に、モンスターや 石の ことが 書いてあるよ。</p></section>' +
      '<button class="bigbtn" data-intro-done="1">わかった！</button>' + footerHTML();
  }

  /* 入口画面下部の保護者向け説明ブロック。子供向けのひらがな文面とは字面を分け、
     大人向けの通常の日本語 (漢字・敬体) で書く (マスター指示「課金するなら保護者を口説かないと」)。
     お受験モードの説明を含むため、シリアスOFFのときはブロック自体を出さない。
     表記ルール: 「全級を網羅」とは書かない (現在は六級・五級のみ実装のため) */
  function parentInfoHTML() {
    if (!adminOn("serious")) return "";
    return '<section class="panel parentinfo"><h2>利用者様・保護者様へ</h2>' +
      '<p>冒険モードは、漢字をモンスターに見立て、クエストを進めながら楽しく学ぶゲーム形式です。まずは楽しく、毎日続けたいお子さまはこちらをご利用ください。</p>' +
      '<p>本番の練習（模試）は、本番に近い形式の模擬試験で学ぶモードです。分野ごとの弱点や、合格目安までの距離が分かります。本番対策として真剣に取り組みたい方はこちらをご利用ください。</p>' +
      '<p>どちらのモードも出題範囲は同じで、漢字検定の各級の配当漢字にもとづいています（現在ご利用いただけるのは' + IMPLEMENTED_GRADES.slice().sort(function (a, b) { return b - a; }).map(function (g) { return GRADE_LABELS[g]; }).join("・") + 'です。他の級も順次追加します）。</p>' +
      '<p>進み具合（学習データ）は両モードで共通です。気分や目的に合わせて行き来できます。</p></section>';
  }

  /* 最初の画面の2つの入口 (系列店モデル: 問題プール・学習データ・プロフィールは両モードで完全共有し、
     入口と顔だけが2つ)。お受験モードは管理者設定でシリアスがOFFなら出さない (その場合は従来どおり1入口)。
     文面はマスター指定の3段構成 (キャッチコピー＋モード名＋括弧の補足) */
  function modeEntryHTML() {
    var html = '<section class="panel modeentry"><p class="modecatch">楽しく学ぶ</p>' +
      '<h2 class="modename">🎮 冒険モード</h2><p class="modesub">（ゲーム形式で学ぶ）</p>' +
      '<p>モンスターを たおして 漢字を あつめる ぼうけん。チョコが 案内するよ。</p>' +
      '<button class="bigbtn" data-namestart="1">冒険モードではじめる</button></section>';
    if (adminOn("serious")) {
      html += '<section class="panel modeentry exam"><p class="modecatch">真剣に遊ぶ</p>' +
        '<h2 class="modename">📝 本番の練習（模試）</h2><p class="modesub">（模擬試験で学ぶ）</p>' +
        '<p>紙のノートみたいな画面で、本番そっくりにテストする場所。モンスターは出ない、集中する場所だよ。</p>' +
        '<p class="note">おうちの人へ：本番形式の模試（模擬・お試し・ガチ）と学習の記録は、こちらのモードで見られます。</p>' +
        '<button class="bigbtn exambtn" data-nameexam="1">本番の練習（模試）ではじめる</button></section>';
    }
    return html;
  }

  function nav(active) {
    function btn(v, label) { return '<button class="navbtn' + (active === v ? " on" : "") + '" data-nav="' + v + '">' + label + '</button>'; }
    return '<nav class="tabbar">' + btn("home", "ホーム") + btn("quests", "クエスト") + btn("forge", "鍛冶屋") + btn("zukan", "図鑑") + btn("party", "なかま") + btn("review", "ふくしゅう") + btn("settings", "設定") + '</nav>';
  }
  function walletHTML() {
    var matTotal = Object.keys(save.wallet.materials).reduce(function (a, k) { return a + save.wallet.materials[k]; }, 0);
    return '<div class="wallet"><span>💎 石 ' + save.wallet.stones + '</span><span>🪙 お金 ' + save.wallet.money + '</span><span>🧩 素材 ' + matTotal + '</span></div>';
  }

  /* ================= トップ画面: シェア / いいね / 更新内容 / フッター ================= */
  var SITE_URL = "https://thedivinearc-ai.github.io/"; // シェア・X投稿・URLコピー・Web Share API の共通住所 (3.660: 旧Firebase住所から現行の GitHub Pages へ)
  var SHARE_TEXT = "漢検アプリ『もじのくに』モンスターを倒して漢字を覚えるクエスト";
  var LIKE_KEY = "mojinokuni-like"; // いいね状態の保存キー (端末内のみ。第1段階方式: 全体カウントは表示しない)
  var shareFallbackOpen = false; // Web Share API が使えない環境向けの代替表示 (URLコピー + X投稿リンク)
  var updatesOpen = false;       // 更新内容の折りたたみ状態
  function likeOn() {
    try { return storage.getItem(LIKE_KEY) === "1"; } catch (e) { return false; }
  }
  function setLike(on) {
    try { if (on) storage.setItem(LIKE_KEY, "1"); else storage.removeItem(LIKE_KEY); } catch (e) { /* 保存できなくても遊びは止めない */ }
  }
  function sharePanelHTML() {
    var liked = likeOn();
    var fb = "";
    if (shareFallbackOpen) {
      var xurl = "https://twitter.com/intent/tweet?text=" + encodeURIComponent(SHARE_TEXT) + "&url=" + encodeURIComponent(SITE_URL);
      fb = '<div class="sharefallback">' +
        '<button class="rankbtn" data-copyurl="1">🔗 URLをコピーする</button>' +
        '<a class="rankbtn xlink" href="' + xurl + '" target="_blank" rel="noopener">Xでポストする</a>' +
        '<p class="note">' + SITE_URL + '</p></div>';
    }
    return '<section class="panel sharelike"><div class="slrow">' +
      '<button class="sharebtn" data-share="1">📤 シェアする</button>' +
      '<button class="likebtn' + (liked ? " on" : "") + '" data-like="1" aria-pressed="' + liked + '">' + (liked ? "❤️ いいね！" : "🤍 いいね") + '</button>' +
      '</div>' + fb + '</section>';
  }
  function updatesPanelHTML() {
    var items = "";
    if (updatesOpen) {
      items = '<ul class="updateslist">' + UPDATES.map(function (u) {
        return '<li><span class="udate">' + esc(u.date) + '</span><span class="utext">' + esc(u.text) + '</span></li>';
      }).join("") + '</ul>';
    }
    return '<section class="panel updates"><button class="updatesbtn" data-updates="1" aria-expanded="' + updatesOpen + '">📢 更新内容 ' + (updatesOpen ? "▲ とじる" : "▼ ひらく") + '</button>' + items + '</section>';
  }
  function footerHTML() {
    // Since 表記は管理者設定ページへの隠し入口も兼ねる (5回タップで入室ゲートへ。通常はただの表記)
    // 商標・非公式の注記は全画面のフッターに常時表示する (親も読む前提の正確な文面)
    return '<footer class="sitefooter"><span data-since="1">Since 2026/12/02 ｜ Web公開日 2026/12/02 21:26 ｜ バージョン ' + Core.APP_VERSION + '</span>' +
      '<p class="tmnote">「漢検」「漢字検定」は、公益財団法人 日本漢字能力検定協会の登録商標です。このアプリは同協会が開発・承認したものではありません（非公式の学習アプリです）。</p>' +
      '<p class="tmnote">© 2026 たーくす</p></footer>';
  }

  /* ================= 訪問者数・冒険者数カウンター (js/stats.js) =================
     読み込みに失敗したら表示自体を出さない (プレースホルダは hidden のまま)。
     カウンターの失敗でゲームを止めないよう、利用側も全て try/catch で隔離する */
  var statsCache = null; // {visits, adventurers} (読み取り成功時のみ)
  function statsLineHTML() {
    if (!adminOn("stats")) return ""; // 管理者設定で表示OFFなら入口自体を出さない (集計は継続)
    if (statsCache && window.MojiStats) {
      return '<section class="panel visitorline" id="visitor-line"><p>🏰 ' + esc(window.MojiStats.formatLine(statsCache)) + '</p></section>';
    }
    return '<section class="panel visitorline" id="visitor-line" hidden></section>';
  }
  function fillStatsLine() {
    try {
      if (!adminOn("stats")) return;
      if (!statsCache || !window.MojiStats) return;
      var el = document.getElementById("visitor-line");
      if (el) {
        el.innerHTML = '<p>🏰 ' + esc(window.MojiStats.formatLine(statsCache)) + '</p>';
        el.hidden = false;
        if (el.removeAttribute) el.removeAttribute("hidden");
      }
    } catch (e) { /* 表示できなくても遊びは止めない */ }
  }
  function initStats() {
    try {
      if (!window.MojiStats) return;
      var sessionStore = null;
      try { sessionStore = window.sessionStorage; } catch (e) { sessionStore = null; }
      var isAdventurer = !!(save.player && save.player.nameSet);
      window.MojiStats.boot(storage, sessionStore, isAdventurer).then(function (counts) {
        if (counts) { statsCache = counts; fillStatsLine(); }
      });
    } catch (e) { /* カウンターの失敗でゲームを止めない */ }
  }

  /* 級セレクター: 六級と五級が選択可 (選択はセーブの grade に保存)。ほかは「工事中」で選べない。
     切替時は今日のクエストを作り直す (ensureTodayQuests が grade の不一致を検出する)。進捗は漢字単位で共通なので消えない。 */
  var GRADE_OPTIONS = [
    { id: 10, label: "十級", sub: "小学1年生" }, { id: 9, label: "九級", sub: "小学2年生" }, { id: 8, label: "八級", sub: "小学3年生" }, { id: 7, label: "七級", sub: "小学4年生" },
    { id: 6, label: "六級", sub: "小学5年生" }, { id: 5, label: "五級", sub: "小学6年生" }, { id: 4, label: "四級", sub: "中学1年生" }, { id: 3, label: "三級", sub: "中学2年生" },
    { id: "jun2", label: "準二級", sub: "中学3年生" }, { id: 2, label: "二級", sub: "高校生（常用漢字）" }, { id: "jun1", label: "準一級", sub: "大学・一般" }, { id: 1, label: "一級", sub: "大学・一般" }
  ];
  var lastMainView = "home"; // 級切替後の再描画先 (ホーム or クエスト画面)
  function gradeSelectorHTML() {
    var cur = currentKankenGrade();
    var btns = GRADE_OPTIONS.map(function (g) {
      // 予告表示: その級の帯の色味 (data-band) と、その級でのチョコの段階 (小さなアイコン+段階名) を出す。
      // 級を上げる前に「雰囲気とチョコが育つ」ことが分かるようにする (工事中の級も同様)
      var band = bandForGrade(g.id);
      var stage = chocoStageForGrade(g.id);
      var preview = '<span class="gchoco">' + chocoSVG(30, stage, "チョコ・" + CHOCO_STAGE_NAMES[stage]) + '</span>' +
        '<span class="gstage">' + CHOCO_STAGE_NAMES[stage] + 'チョコ</span>';
      if (IMPLEMENTED_GRADES.indexOf(g.id) >= 0) {
        var on = g.id === cur;
        return '<button class="gradebtn' + (on ? " on" : "") + '" data-grade="' + g.id + '" data-band="' + band + '" aria-pressed="' + on + '"><span>' + g.label + '</span><span class="gschool">' + g.sub + '</span><span class="gsub">' + (on ? "✓ あそべる" : "あそべる") + '</span>' + preview + '</button>';
      }
      return '<button class="gradebtn wip" data-band="' + band + '" disabled><span>' + g.label + '</span><span class="gschool">' + g.sub + '</span><span class="wipbadge">工事中</span>' + preview + '</button>';
    }).join("");
    var playable = GRADE_OPTIONS.filter(function (g) { return IMPLEMENTED_GRADES.indexOf(g.id) >= 0; })
      .map(function (g) { return g.label + "（" + g.sub + "）"; }).join("と ");
    return '<section class="panel grades-panel"><h2>級を えらぶ</h2><div class="grades">' + btns + '</div>' +
      '<p class="note">いま あそべるのは ' + playable + '。ほかの級は 工事中！</p>' +
      '<p class="note">級が 上がると、画面の 雰囲気と チョコの 姿も 育っていくよ（子猫 → 大人猫 → 老猫 → 猫又）。</p></section>';
  }

  // 今日のクエストの説明文 (種類ごとに STORY.dailyDesc から引く。strong は分野名を差し込む)
  function todayQuestDesc(t) {
    var d = (STORY.dailyDesc && STORY.dailyDesc[t.kind]) || "";
    if (t.kind === "strong") d = d.replace("{field}", t.field || "読み");
    return d;
  }

  /* アプリ更新通知 (3.522): 端末に残した「最後に見た版数」と起動中の版数が違えば、
     新しくなったことをホームで1回だけ知らせる。確認したら現在の版数を記録する */
  function checkUpdateNotice() {
    try {
      var seen = storage.getItem(SEEN_VERSION_KEY);
      if (seen && seen !== Core.APP_VERSION) updateNotice = { from: seen, to: Core.APP_VERSION };
      storage.setItem(SEEN_VERSION_KEY, Core.APP_VERSION);
    } catch (e) { /* 通知が出なくても遊びは止めない */ }
  }
  function updateNoticeHTML() {
    if (!updateNotice) return "";
    return '<section class="panel updatenotice"><p>🎉 アプリが 新しくなったよ！<br>バージョン <b>' + esc(updateNotice.to) + '</b> に なったよ（前は ' + esc(updateNotice.from) + '）。</p>' +
      '<button class="bigbtn" data-updatenotice="1">わかった！</button></section>';
  }
  /* キャッシュ上書きモード (3.522): 既存のアプリキャッシュを消し、最新の
     サービスワーカーとファイルを取り直してから開き直す。古い画面が残る端末向け */
  function forceUpdateApp() {
    var reloaded = false;
    function reload() {
      if (reloaded) return;
      reloaded = true;
      try { if (typeof location !== "undefined" && typeof location.reload === "function") location.reload(); } catch (e) { /* テスト環境など */ }
    }
    try {
      var jobs = [];
      if (typeof navigator !== "undefined" && navigator.serviceWorker) {
        var sw = navigator.serviceWorker;
        if (typeof sw.addEventListener === "function") sw.addEventListener("controllerchange", reload);
        if (typeof sw.getRegistrations === "function") {
          jobs.push(sw.getRegistrations().then(function (regs) {
            return Promise.all(regs.map(function (r) {
              var upd = typeof r.update === "function" ? r.update().catch(function () {}) : Promise.resolve();
              return upd.then(function () {
                if (r.waiting && typeof r.waiting.postMessage === "function") r.waiting.postMessage({ type: "SKIP_WAITING" });
              });
            }));
          }).catch(function () {}));
        }
      }
      if (typeof caches !== "undefined" && typeof caches.keys === "function") {
        jobs.push(caches.keys().then(function (keys) {
          return Promise.all(keys.map(function (k) { return caches.delete(k); }));
        }).catch(function () {}));
      }
      if (typeof Promise !== "undefined" && jobs.length) {
        Promise.all(jobs).then(function () { if (typeof setTimeout === "function") setTimeout(reload, 400); });
      }
    } catch (e) { /* 失敗しても開き直しは試みる */ }
    if (typeof setTimeout === "function") setTimeout(reload, 3500); // 保険: 何があっても開き直す
  }

  function viewHome(loginGot) {
    if (!account) { viewAccountGate(loginGot); return; } // 名前+IDが無い間は詳細版へ直接入れない (3.750)
    lastMainView = "home";
    var sum = Core.zukanSummary(save)(entriesForGrade());
    var lv = Core.levelInfo(save);
    var myName = Core.playerName(save);
    var days = Core.diffDays(today, save.examDate);
    var tq = save.today.list.map(function (t, i) {
      return '<button class="questcard" data-today="' + i + '"' + (t.done ? " disabled" : "") + '>' +
        '<span class="qmain"><span class="qkind">' + esc(t.label) + '</span>' +
        '<span class="qdesc">' + esc(todayQuestDesc(t)) + '</span></span>' +
        '<span class="qstate">' + (t.done ? "✅ クリア済み" : "10問") + '</span></button>';
    }).join("");
    var lastField = Object.keys(save.chapterClears).slice(-1)[0];
    var chapterName = lastField || null; // 章クリア前は「旅の始まり」(まだ入っていない章を現在地にしない)
    app.innerHTML =
      '<header class="hero" data-band="' + currentBand() + '"><h1>もじのくに</h1>' +
      '<p class="subtitle">漢検アプリ</p>' +
      '<p class="countdown">' + (days > 0
        ? '大討伐（本番 ' + examMonthDay(save.examDate) + '）まで あと <b>' + days + '</b> 日'
        : days === 0 ? '大討伐（本番）は 今日だよ！がんばろう！' : '大討伐（本番）は 終わったよ。おつかれさま！') + '</p>' +
      '<p class="storyline">' + esc(myName) + ' のぼうけん 〜 現在地：' + esc(chapterName ? (STORY.chapters[chapterName] || {}).name || "旅の始まり" : "旅の始まり") + '</p></header>' +
      chocoPanelHTML(!(loginGot > 0)) +
      statsLineHTML() +
      updateNoticeHTML() +
      '<section class="panel stats">' +
      '<div>⭐ <b>Lv.' + lv.level + ' ' + esc(myName) + '</b>（経験値 ' + lv.xp + '）</div>' +
      equipLineHTML() +
      '<div class="xpbar"><span style="width:' + Math.floor(lv.progress / lv.span * 100) + '%"></span></div>' +
      '<div class="note">つぎのレベルまで あと ' + lv.toNext + ' 経験値</div>' +
      '<div>📖 図鑑 <b>' + sum.defeated + ' / ' + sum.total + '</b> 体（制覇 ' + sum.conquered + '）</div>' +
      '<div>🔥 <b>' + save.streak.count + '</b> 日連続！ 🎫 お休み券 ' + save.streak.tickets + ' 枚</div>' +
      walletHTML() + '<div class="note">💎石→ガチャ　🪙お金＋🧩素材→鍛冶屋</div></section>' +
      // 今日のクエストはホームの主行動 (3.523): ステータスのすぐ下に置き、スクロールなしで届くようにする
      '<section class="panel"><h2>今日のクエスト</h2>' + tq +
      '<p class="note">1件クリアで今日の学習成立（ストリーク）。全部やると30問！</p>' +
      goalLineHTML() + '</section>' +
      finalPanelHTML() +
      townLinkPanelHTML() +
      // ガチャの入口 (3.660, P1-4): 石が100個に届く前からガチャの存在が分かるように
      '<section class="panel gachaline"><p>💎石が100個たまったら、ガチャが引けるよ（いま' + save.wallet.stones + '個）</p>' +
      '<button class="bigbtn" data-goto="gacha">ガチャを引く</button></section>' +
      '<section class="panel versionrow"><div>📱 アプリのバージョン <b>' + esc(Core.APP_VERSION) + '</b></div>' +
      '<button class="rankbtn" data-reload="1">🔄 最新版に更新（キャッシュを上書き）</button>' +
      '<p class="note">画面が 古いままのときに 押してね。最新のアプリを 取り直して 開き直すよ。更新しても セーブ（進み具合）は 消えないよ。</p></section>' +
      '<section class="panel"><h2>🏆 ランキング</h2><p>図鑑に あつめた モンスターの 数で ならんでるよ。</p>' +
      '<button class="bigbtn" data-ranking="1">ランキングを 見る</button></section>' +
      '<section class="panel"><h2>❓ あそびかた</h2><p>モンスターの見た目の意味や、装備・石・なかまのことを まとめたよ。</p>' +
      '<button class="bigbtn" data-howto="1">あそびかたを 見る</button></section>' +
      // おうちの人モードへの小さな入口 (3.660, P2-5): ホームからも入れるように
      '<section class="panel parentlink"><button class="rankbtn" data-parentgate="1">🏠 おうちの人モード（学習の記録・プレミアム・セーブの引き継ぎ）</button></section>' +
      partyPanelHTML() +
      profilePanelHTML() +
      gradeSelectorHTML() +
      simpleEntryHTML() +
      examPanelHTML() +
      seriousPanelHTML() +
      partyQuizPanelHTML() +
      '<section class="panel topback"><button class="rankbtn" data-gotop="1">🏠 トップへ もどる（モードを えらび直す）</button></section>' +
      // シェア・更新内容・ものがたりはホームの一番下にまとめる (3.660, P3-1)
      sharePanelHTML() +
      updatesPanelHTML() +
      '<section class="panel story"><h2>' + esc(myName) + ' のものがたり</h2><p>' + esc(storyIntro()) + '</p></section>' +
      footerHTML() +
      nav("home") +
      (loginGot ? '<div class="modal"><div class="modalbox"><h2>' + (save.history.length === 0 ? 'ようこそ、' : 'おかえり、') + esc(myName) + '！</h2><p>ログインボーナス：💎 石を ' + loginGot + ' 個もらった！</p><button class="bigbtn" data-close="1">やった！</button></div></div>' : "");
  }

  /* ================= 装備アイコン (武器・防具の専用SVG) =================
     アイテムごとに専用デザイン (タイプと名前から見分けがつくように)。
     強化段階 (level 0..5) で見た目が育つ: +1からキラキラ、+2で色が深く、
     +3で金のオーラ、+5で金のリング+星の数で段階が分かる。
     塗りは段階で深くする分だけ shade() で調整し、形そのものは変えない */
  var ITEM_ART = {
    /* みずの剣: 水色の剣。刃に雫、鍔は波の形 */
    "mizu-sword": { c1: "#a8dcff", c2: "#4f9fd8", c3: "#2b5f8a", metal: "#ffd94d", accent: "#ffffff",
      draw: function (P) {
        return '<polygon points="50,5 57,19 54,57 46,57 43,19" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="2"/>' +
          '<polygon points="50,5 54,19 52,57 50,57" fill="' + P.c1 + '" opacity="0.8"/>' +
          '<path d="M50 26 C53 31 54.5 33.8 54.5 37 a4.5 4.5 0 1 1 -9 0 C45.5 33.8 47 31 50 26 Z" fill="#fff" opacity="0.75"/>' +
          '<path d="M27 63 Q38.5 55 50 63 Q61.5 71 73 63 L73 69 Q61.5 77 50 69 Q38.5 61 27 69 Z" fill="' + P.metal + '" stroke="#d99a16" stroke-width="1.4"/>' +
          '<rect x="46.5" y="69" width="7" height="14" rx="2.5" fill="' + P.c3 + '"/>' +
          '<circle cx="50" cy="88" r="5" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="1.6"/>';
      } },
    /* ひの剣: 炎をまとう剣。刃は炎の形、両脇に炎 */
    "hi-sword": { c1: "#ffb37a", c2: "#ef6a3a", c3: "#8f2f16", metal: "#5b4a42", accent: "#ffd94d",
      draw: function (P) {
        return '<path d="M37 46 C30 37 32 24 40 17 C41 29 43 37 45 44 Z" fill="' + P.c2 + '" opacity="0.85"/>' +
          '<path d="M63 46 C70 37 68 24 60 17 C59 29 57 37 55 44 Z" fill="' + P.c2 + '" opacity="0.85"/>' +
          '<path d="M50 3 C59 17 61 35 55 58 L45 58 C40 36 42 17 50 3 Z" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="2"/>' +
          '<path d="M50 12 C54 21 55 33 52 50 L49 50 C47 33 47 21 50 12 Z" fill="' + P.accent + '" opacity="0.9"/>' +
          '<rect x="33" y="58" width="34" height="8" rx="4" fill="' + P.metal + '" stroke="#33261f" stroke-width="1.4"/>' +
          '<rect x="46.5" y="66" width="7" height="15" rx="2.5" fill="' + P.c3 + '"/>' +
          '<path d="M50 82 C52.6 85.4 54 87.6 54 90.4 a4 4 0 1 1 -8 0 C46 87.6 47.4 85.4 50 82 Z" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="1.4"/>';
      } },
    /* かねのおの: 金属の斧。両刃の大きな斧頭 */
    "kane-axe": { c1: "#e8edf2", c2: "#b9c4cf", c3: "#5f6d7a", metal: "#ffd94d", accent: "#8a6642",
      draw: function (P) {
        return '<g transform="rotate(14 50 52)">' +
          '<rect x="46.5" y="28" width="7" height="62" rx="3" fill="' + P.accent + '" stroke="#6b4a2c" stroke-width="1.6"/>' +
          '<path d="M50 4 C73 5 86 20 84 42 C71 31 61 27 50 28 Z" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="2"/>' +
          '<path d="M50 4 C39 8 32 17 32 29 C39 24 44 24 50 26 Z" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="2"/>' +
          '<path d="M78 36 C74 25 66 16 56 11" stroke="#fff" stroke-width="2.6" fill="none" opacity="0.8" stroke-linecap="round"/>' +
          '<circle cx="50" cy="28" r="4.6" fill="' + P.metal + '" stroke="#d99a16" stroke-width="1.4"/></g>';
      } },
    /* ことばの杖: 星の杖+吹き出し (ことばのモチーフ) */
    "kotoba-wand": { c1: "#d9c6ff", c2: "#8f6fd8", c3: "#5b3f96", metal: "#ffd94d", accent: "#ffffff",
      draw: function (P) {
        return '<g transform="rotate(-14 50 60)"><rect x="47" y="34" width="6.5" height="58" rx="3" fill="' + P.c3 + '"/></g>' +
          '<rect x="60" y="6" width="30" height="20" rx="7" fill="' + P.accent + '" stroke="' + P.c2 + '" stroke-width="2"/>' +
          '<polygon points="65,26 60,35 76,26" fill="' + P.accent + '" stroke="' + P.c2 + '" stroke-width="1.6"/>' +
          '<circle cx="68" cy="16" r="2.2" fill="' + P.c2 + '"/><circle cx="75" cy="16" r="2.2" fill="' + P.c2 + '"/><circle cx="82" cy="16" r="2.2" fill="' + P.c2 + '"/>' +
          supStar4(44, 22, 13, P.metal) +
          '<circle cx="44" cy="22" r="3" fill="' + P.c2 + '"/>' +
          sparklePath(24, 40, 5) + sparklePath(66, 52, 4.5);
      } },
    /* てのナックル: 拳のグローブ+金属のナックル */
    "te-knuckle": { c1: "#ffd9a8", c2: "#e8a34f", c3: "#9c6420", metal: "#c8d3e4", accent: "#4f83cc",
      draw: function (P) {
        return '<rect x="30" y="72" width="40" height="14" rx="5" fill="' + P.accent + '" stroke="#33507a" stroke-width="1.6"/>' +
          '<path d="M28 76 L28 48 C28 36 36 30 44 31 L58 31 C68 31 73 38 73 48 L73 76 Z" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="2"/>' +
          '<path d="M38 34 L38 52 M50 32 L50 52 M62 34 L62 52" stroke="' + P.c3 + '" stroke-width="2.4" stroke-linecap="round" opacity="0.65"/>' +
          '<circle cx="37" cy="29" r="5.6" fill="' + P.metal + '" stroke="' + P.c3 + '" stroke-width="1.6"/>' +
          '<circle cx="50" cy="26.5" r="5.6" fill="' + P.metal + '" stroke="' + P.c3 + '" stroke-width="1.6"/>' +
          '<circle cx="63" cy="29" r="5.6" fill="' + P.metal + '" stroke="' + P.c3 + '" stroke-width="1.6"/>' +
          '<ellipse cx="70" cy="60" rx="6" ry="9" fill="' + P.c1 + '" stroke="' + P.c3 + '" stroke-width="1.8" transform="rotate(-18 70 60)"/>';
      } },
    /* つちのよろい: 土の胸当て。ひび模様+肩当て */
    "tsuchi-armor": { c1: "#d9b98c", c2: "#b0824f", c3: "#6e4a26", metal: "#8a8f96", accent: "#5b3a1e",
      draw: function (P) {
        return '<rect x="14" y="20" width="24" height="14" rx="7" fill="' + P.c1 + '" stroke="' + P.c3 + '" stroke-width="2"/>' +
          '<rect x="62" y="20" width="24" height="14" rx="7" fill="' + P.c1 + '" stroke="' + P.c3 + '" stroke-width="2"/>' +
          '<path d="M50 12 C63 18 72 20 77 22 L77 52 C77 71 66 83 50 91 C34 83 23 71 23 52 L23 22 C28 20 37 18 50 12 Z" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="2.2"/>' +
          '<path d="M50 16 L50 86" stroke="' + P.c3 + '" stroke-width="2" opacity="0.5"/>' +
          '<path d="M32 34 L40 44 L36 54 L44 66" stroke="' + P.accent + '" stroke-width="2" fill="none" opacity="0.45" stroke-linecap="round"/>' +
          '<path d="M68 30 L62 40 L67 50" stroke="' + P.accent + '" stroke-width="2" fill="none" opacity="0.45" stroke-linecap="round"/>' +
          '<circle cx="36" cy="26" r="2.6" fill="' + P.metal + '"/><circle cx="64" cy="26" r="2.6" fill="' + P.metal + '"/>' +
          '<path d="M38 74 Q50 68 62 74" stroke="' + P.c1 + '" stroke-width="3" fill="none" opacity="0.8" stroke-linecap="round"/>';
      } },
    /* もりのマント: 緑のマント。葉っぱの留め具 */
    "mori-mantle": { c1: "#a5dd8f", c2: "#58b368", c3: "#2f7a3e", metal: "#ffd94d", accent: "#e8f7d8",
      draw: function (P) {
        return '<path d="M50 10 C67 16 78 33 79 55 C80 74 71 89 50 93 C29 89 20 74 21 55 C22 33 33 16 50 10 Z" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="2.2"/>' +
          '<path d="M50 14 C58 30 60 55 56 88 M50 14 C42 30 40 55 44 88" stroke="' + P.c3 + '" stroke-width="2" fill="none" opacity="0.4"/>' +
          '<path d="M31 24 C35 12 65 12 69 24 C60 18 40 18 31 24 Z" fill="' + P.c1 + '" stroke="' + P.c3 + '" stroke-width="1.8"/>' +
          '<path d="M50 30 C43 22 32 20 25 25 C31 33 43 35 50 30 Z" fill="' + P.c1 + '" stroke="' + P.c3 + '" stroke-width="1.6"/>' +
          '<path d="M50 30 C50 26 51 23 53 20" stroke="' + P.c3 + '" stroke-width="2" fill="none" stroke-linecap="round"/>' +
          '<circle cx="50" cy="33" r="3.4" fill="' + P.metal + '" stroke="#d99a16" stroke-width="1.2"/>';
      } },
    /* そらのはねマント: 空色のマント+両脇の羽 */
    "sora-mantle": { c1: "#cfeaff", c2: "#7db9e8", c3: "#3f74a8", metal: "#ffd94d", accent: "#ffffff",
      draw: function (P) {
        return '<path d="M22 38 C10 32 4 40 9 49 C4 52 8 61 16 60 C12 66 20 72 27 66 Z" fill="' + P.accent + '" stroke="' + P.c3 + '" stroke-width="1.8"/>' +
          '<path d="M78 38 C90 32 96 40 91 49 C96 52 92 61 84 60 C88 66 80 72 73 66 Z" fill="' + P.accent + '" stroke="' + P.c3 + '" stroke-width="1.8"/>' +
          '<path d="M50 10 C65 16 74 32 75 53 C76 72 68 87 50 91 C32 87 24 72 25 53 C26 32 35 16 50 10 Z" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="2.2"/>' +
          '<path d="M34 84 Q42 78 50 84 Q58 90 66 84" stroke="' + P.accent + '" stroke-width="3" fill="none" opacity="0.85" stroke-linecap="round"/>' +
          '<g fill="' + P.accent + '"><circle cx="41" cy="26" r="6.5"/><circle cx="51" cy="22" r="8"/><circle cx="60" cy="26" r="6.5"/><rect x="41" y="24" width="19" height="7"/></g>' +
          '<circle cx="50" cy="38" r="3.4" fill="' + P.metal + '" stroke="#d99a16" stroke-width="1.2"/>';
      } },
    /* こころのローブ: 白ピンクのローブ。胸にハートのブローチ */
    "kokoro-robe": { c1: "#fff2f7", c2: "#f7c3d9", c3: "#c47ba0", metal: "#ef6461", accent: "#e05656",
      draw: function (P) {
        return '<polygon points="30,20 14,52 30,56" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="1.8"/>' +
          '<polygon points="70,20 86,52 70,56" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="1.8"/>' +
          '<path d="M37 14 L63 14 L69 44 L77 90 L23 90 L31 44 Z" fill="' + P.c1 + '" stroke="' + P.c3 + '" stroke-width="2.2"/>' +
          '<rect x="33" y="52" width="34" height="8" rx="3" fill="' + P.accent + '"/>' +
          '<path d="M50 45 C43 36 32 40 34.5 48.5 C36.5 55 50 62 50 62 C50 62 63.5 55 65.5 48.5 C68 40 57 36 50 45 Z" fill="' + P.metal + '" stroke="#b83a3a" stroke-width="1.8"/>' +
          '<path d="M40 90 L40 60 M60 90 L60 60" stroke="' + P.c2 + '" stroke-width="2.4" opacity="0.9"/>';
      } },
    /* みちのブーツ: 一対のブーツ+スピード線 */
    "michi-boots": { c1: "#ffcf87", c2: "#e8933a", c3: "#9c5a1e", metal: "#c8d3e4", accent: "#4f83cc",
      draw: function (P) {
        return '<path d="M6 34 H22 M3 50 H19 M6 66 H22" stroke="' + P.accent + '" stroke-width="3.4" stroke-linecap="round" opacity="0.85"/>' +
          '<path d="M33 14 L49 14 L49 54 L63 66 L63 82 L31 82 C29 66 30 54 33 44 Z" fill="' + P.c2 + '" stroke="' + P.c3 + '" stroke-width="2.2"/>' +
          '<path d="M56 14 L72 14 L72 54 L86 66 L86 82 L54 82 C53 72 53 62 54 54 Z" fill="' + P.c1 + '" stroke="' + P.c3 + '" stroke-width="2.2" transform="translate(-8 4)"/>' +
          '<rect x="31" y="80" width="32" height="6" rx="3" fill="' + P.c3 + '"/>' +
          '<rect x="46" y="84" width="32" height="6" rx="3" fill="' + P.c3 + '"/>' +
          '<rect x="33" y="30" width="16" height="7" rx="3" fill="' + P.metal + '" stroke="' + P.c3 + '" stroke-width="1.4"/>';
      } }
  };
  /* 強化段階でパレットを深くする (+2から)。形は変えず色の深さと装飾で段階を出す */
  function itemPalette(art, lv) {
    var d = lv >= 2 ? -12 : 0;
    return {
      c1: shade(art.c1, d), c2: shade(art.c2, d), c3: shade(art.c3, d),
      metal: shade(art.metal, d), accent: shade(art.accent, d)
    };
  }
  function itemSVG(item, level, size) {
    var art = ITEM_ART[item.id];
    if (!art) return "";
    var lv = Math.max(0, Math.min(Core.FORGE_MAX_LEVEL, level || 0));
    var P = itemPalette(art, lv);
    var deco = "";
    if (lv >= 3) deco += '<circle cx="50" cy="50" r="45" fill="#ffd94d" opacity="0.30"/>';
    if (lv >= 5) deco += '<circle cx="50" cy="50" r="47.5" fill="none" stroke="#ffb52e" stroke-width="3.5"/>';
    var sparks = "";
    var sparkPos = [[15, 18], [86, 30], [80, 82]];
    var nSpark = lv >= 5 ? 3 : lv >= 3 ? 2 : lv >= 1 ? 1 : 0;
    for (var i = 0; i < nSpark; i++) sparks += sparklePath(sparkPos[i][0], sparkPos[i][1], 5.5);
    var pips = "";
    for (var j = 0; j < lv; j++) {
      pips += '<circle cx="' + (50 + (j - (lv - 1) / 2) * 9) + '" cy="95.5" r="2.1" fill="#ffb52e" stroke="#d99a16" stroke-width="0.7"/>';
    }
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 100 100" aria-label="' + esc(item.name) + (lv > 0 ? " +" + lv : "") + '">' +
      deco + art.draw(P) + sparks + pips + "</svg>";
  }

  /* ================= 鍛冶屋・装備 (プロトタイプ2) ================= */
  function equipName(id) {
    var item = id && Core.EQUIPMENT_BY_ID[id];
    if (!item) return "なし";
    var lv = Core.equipmentState(save).owned[id] || 0;
    return item.name + (lv > 0 ? " +" + lv : "");
  }
  // 装備1枠分の表示 (アイコン+名前)。未装備は従来どおり「なし」だけ
  function equipSlotHTML(eq, slot, emoji, label) {
    var id = eq.equipped[slot];
    var item = id && Core.EQUIPMENT_BY_ID[id];
    if (!item) return emoji + " " + label + "：" + "なし";
    var lv = eq.owned[id] || 0;
    return emoji + " " + label + "：" + '<span class="itemicon">' + itemSVG(item, lv, 30) + "</span>" + esc(equipName(id));
  }
  function equipLineInner(eq) {
    return equipSlotHTML(eq, "weapon", "⚔️", "武器") + " ／ " + equipSlotHTML(eq, "armor", "🛡️", "防具");
  }
  // ホームのアバター表示 (名前・レベルの下): 装備名と合計ステータス
  function equipLineHTML() {
    var eq = Core.equipmentState(save);
    var st = Core.equipmentStats(save);
    return '<div>' + equipLineInner(eq) + '</div>' +
      '<div>こうげき <b>' + st.atk + '</b>（バトルのダメージ +' + st.atk + '）／ まもり <b>' + st.def + '</b>（盾 ' + Core.defShields(save) + '枚） <span class="note">（装備は「鍛冶屋」で作れるよ）</span></div>';
  }
  function forgeCardHTML(item) {
    var eq = Core.equipmentState(save);
    var owned = item.id in eq.owned;
    var lv = owned ? eq.owned[item.id] : 0;
    var equipped = eq.equipped[item.slot] === item.id;
    var statLabel = item.stat === "atk" ? "こうげき" : "まもり";
    var cost = Core.forgeCost(save, item.id);
    var haveMat = save.wallet.materials[item.type] || 0;
    var html = '<section class="panel forgeitem"><h3><span class="itemicon">' + itemSVG(item, lv, 42) + "</span>" + esc(item.name) + (owned && lv > 0 ? ' <span class="flv">+' + lv + '</span>' : '') +
      ' <small>(' + (item.slot === "weapon" ? "武器" : "防具") + ')</small>' + (equipped ? ' <span class="cleared">装備中</span>' : '') + '</h3>' +
      '<p>' + statLabel + ' <b>' + (owned ? Core.itemStat(item, lv) : item.base) + '</b>' +
      (owned && lv < Core.FORGE_MAX_LEVEL ? '（強化で +' + item.per + '）' : '') +
      (item.stat === "atk" ? ' <span class="note">バトルのダメージに +' + (owned ? Core.itemStat(item, lv) : item.base) + ' されるよ</span>'
        : ' <span class="note">エンドレスなどで ミスを防ぐ盾 ' + Math.ceil((owned ? Core.itemStat(item, lv) : item.base) / 6) + '枚分だよ</span>') +
      ' ／ 材料：' + esc(item.type) + '素材（モンスターのタイプ「' + esc(item.type) + '」から手に入る）</p>';
    if (!cost) {
      html += '<p class="cleared">最大まで強化した！</p>';
    } else {
      var chk = Core.canForge(save, item.id);
      html += '<p>つぎの' + (cost.kind === "craft" ? "作成" : "強化") + '：🧩 ' + esc(cost.type) + '素材 ×' + cost.materials + '（持っている：' + haveMat + '個） ／ 🪙 お金 ' + cost.money + '（持っている：' + save.wallet.money + '）</p>';
      if (chk.ok) {
        html += '<button class="bigbtn" data-forge="' + esc(item.id) + '">' + (cost.kind === "craft" ? "作る！" : "強化する！") + '</button>';
      } else {
        var lacks = [];
        if (chk.lackMat > 0) lacks.push(esc(cost.type) + '素材が あと ' + chk.lackMat + ' 個たりない');
        if (chk.lackMoney > 0) lacks.push('お金が あと ' + chk.lackMoney + ' たりない');
        html += '<button class="bigbtn" disabled>' + (cost.kind === "craft" ? "作る！" : "強化する！") + '</button>' +
          '<p class="warn">' + lacks.join(" ／ ") + '（クエストで集めよう）</p>';
      }
    }
    if (owned && !equipped) html += ' <button class="rankbtn" data-forge-equip="' + esc(item.id) + '">装備する</button>';
    if (equipped) html += ' <button class="rankbtn" data-forge-unequip="' + esc(item.slot) + '">外す</button>';
    return html + '</section>';
  }
  /* あそびかたへの小さな入口 (3.660, P1-2): 困ったその場から飛べるよう、クエスト・
     鍛冶屋・ガチャの各画面の上の方にも置く。ホームのパネルはそのまま残す */
  function howtoLinkHTML() {
    return '<p class="howtolink"><button class="rankbtn" data-howto="1">❓ あそびかたを見る</button></p>';
  }
  /* ================= あそびかた (3.650 新設) =================
     実プレイヤーの声「武器防具や石の使い方が分からない/説明がない」への回答。
     子供向けに、項目ごとに短い文+アイコンでまとめる */
  function viewHowTo() {
    app.innerHTML = '<h1 class="ptitle">❓ あそびかた</h1>' +
      '<section class="panel"><h2>👾 モンスターの見た目</h2>' +
      '<p>・色や形は、その漢字の「部首のタイプ」で決まるよ（みず・ひ・もり など）。</p>' +
      '<p>・✨ <b>色ちがい</b>：たまに 色のちがう レアなモンスターが出るよ。倒すと 図鑑に記録がつくよ。</p>' +
      '<p>・額のマーク（ほし・つき・ほうせき）や ほっぺは、その子の個性だよ。強さには関係ないよ。</p>' +
      '<p>・上の学年の漢字ほど、顔つきが強そうになっていくよ。</p></section>' +
      '<section class="panel"><h2>⚔️ 装備（武器・防具）</h2>' +
      '<p>・作り方：🔨鍛冶屋で「🧩素材」と「🪙お金」を使って作るよ。素材は、モンスターを倒すと そのタイプの素材が 1個 もらえるよ。</p>' +
      '<p>・<b>こうげき</b>：バトルのダメージに そのまま 足されるよ。正解したときに「そうび +○」と出るよ。</p>' +
      '<p>・<b>まもり</b>：エンドレスと 一問入魂で、ミスしても ライフが減らない「🛡盾」になるよ（まもり 6 ごとに 盾 1枚）。</p>' +
      '<p>・作っただけでは 身につかないよ。「そうびする」を押してね。強化すると 数字が上がるよ。</p></section>' +
      '<section class="panel"><h2>💎 石</h2>' +
      '<p>・集め方：クエストの正解で +1個、クリアで +10個。今日のクエストを 全部クリアすると +20個。ラッシュのコンボや完走でも もらえるよ。</p>' +
      '<p>・使い道：ガチャ（100個で 1回）だけだよ。石は お金では買えないよ。</p></section>' +
      '<section class="panel"><h2>🤝 サポート（なかま）</h2>' +
      '<p>・ガチャで出たキャラを「なかま」で編成すると（3人まで）、クエストの ごほうびが増えるよ。</p>' +
      '<p>・効果は キャラごとに ちがうよ（石が増える・お金が増える・素材が増える）。全部 本当に効くよ。</p>' +
      '<p>・効いた分は、結果の画面で「🤝 なかまの応援ボーナス」と出るよ。</p></section>' +
      '<section class="panel"><h2>🎰 ガチャと 🔨 鍛冶屋のちがい</h2>' +
      '<p>・ガチャ：💎石で引く。サポートキャラが 出るよ（何が出るかは 運しだい）。</p>' +
      '<p>・鍛冶屋：🧩素材と🪙お金で、欲しい装備を <b>確実に</b> 作れるよ（運じゃない）。</p></section>' +
      chocoTipsListHTML() +
      '<button class="bigbtn" data-goback="1">ホームへ もどる</button>' + nav("home");
    bindNav();
  }

  function viewForge() {
    var eq = Core.equipmentState(save);
    var st = Core.equipmentStats(save);
    // チョコのアドバイス (3.530): 初めての鍛冶屋では基本を、装備を持っていれば装備の仕方を (各1回だけ)
    var forgeTip = null;
    if (!tipSeen("forge-first")) {
      markTip("forge-first");
      forgeTip = { id: "forge-first", text: FORGE_FIRST_TEXT };
      persist();
    } else {
      forgeTip = pickEquipTip();
      if (forgeTip) persist();
    }
    var mats = Object.keys(save.wallet.materials).filter(function (t) { return save.wallet.materials[t] > 0; })
      .map(function (t) { return '<span class="duechip small">🧩 ' + esc(t) + '素材 ×' + save.wallet.materials[t] + '</span>'; }).join("");
    var weapons = Core.EQUIPMENT.filter(function (i) { return i.slot === "weapon"; }).map(forgeCardHTML).join("");
    var armors = Core.EQUIPMENT.filter(function (i) { return i.slot === "armor"; }).map(forgeCardHTML).join("");
    app.innerHTML = '<h1 class="ptitle">🔨 鍛冶屋</h1>' + howtoLinkHTML() +
      chocoTipHTML(forgeTip) +
      '<section class="panel"><h2>いまの装備</h2>' +
      '<p>' + equipLineInner(eq) + '</p>' +
      '<p>こうげき <b>' + st.atk + '</b> ／ まもり <b>' + st.def + '</b></p>' +
      walletHTML() +
      '<div class="mats">' + (mats || '<span class="note">素材はまだないよ。モンスターを倒すと、そのタイプの素材が手に入る。</span>') + '</div>' +
      '<p class="note">こうげきは バトルのダメージに そのまま 足されるよ（正解のたびに「そうび +○」と出る）。まもりは エンドレスと 一問入魂で、ミスしても ライフが 減らない「盾」になるよ（まもり 6 ごとに 盾 1枚）。</p></section>' +
      '<h2 class="ptitle">武器を作る・強化する</h2>' + weapons +
      '<h2 class="ptitle">防具を作る・強化する</h2>' + armors +
      nav("forge");
  }

  /* ★1〜★3の違い (3.660, P2-2): 実装は buildFieldQuest で、★が変えるのは難易度の
     配分だけ (★1=易・中 / ★2=中・易・難 / ★3=難・中)。問題数はどれも10問 */
  function starNoteHTML() {
    return '<p class="note">★1は やさしい もんだいが 多いよ。★2は ふつう、★3は いちばん むずかしいよ。どれも 10問だよ</p>';
  }
  function viewQuests() {
    lastMainView = "quests";
    var diffBtns = Core.QUEST_DIFFICULTIES.map(function (d) {
      return '<button class="rankbtn pq-count' + (questDifficulty() === d.id ? " on" : "") + '" data-diff="' + d.id + '">' + esc(d.name) + '</button> ';
    }).join("");
    var diffPanel = '<section class="panel"><h2>⚙️ 冒険の むずかしさ</h2><div>' + diffBtns + '</div>' +
      '<p class="note">かんたん： 下の級と、もう倒した漢字が 多めに出るよ。ふつう： いままで通り。むずかしい： 上の級と 苦手な漢字が 多めに出て、✨色ちがいや レアな素材が 出やすくなるよ！</p></section>';
    var ch = Core.challengeState(save);
    var hcBtns = Core.HARDCORE_DIFFICULTIES.map(function (d) {
      return '<button class="rankbtn pq-count' + (hcDifficulty === d.id ? " on" : "") + '" data-hcdiff="' + d.id + '">' + esc(d.name) + '（ベスト ' + (ch.hardcoreBest[d.id] || 0) + '歩）</button> ';
    }).join("");
    var challengePanel = '<section class="panel"><h2>🔥 チャレンジ</h2>' +
      '<h3>♾️ エンドレス</h3><p>問題が どんどん 出てくるよ。まちがい3回で 終わり。とちゅうで やめることも できるよ。</p>' +
      '<p class="note">ベスト記録： ' + ch.endlessBest.score + '点（' + ch.endlessBest.count + '問）</p>' +
      '<button class="bigbtn" data-endless="1">エンドレスに ちょうせん</button>' +
      '<h3>💀 一問入魂ハードコア</h3><p>正解で 1歩すすむ。' + Core.HARDCORE_GOAL + '歩で ゴール！まちがえたら 終わり（かんたんは 1回だけ ゆるされるよ）。むずかしいで ゴールすると 最高レアの ごほうび！</p>' +
      '<div>' + hcBtns + '</div>' +
      '<button class="bigbtn" data-hcstart="1">ハードコアに ちょうせん</button>' +
      '<p class="note">まちがえても、図鑑や 石は へらないよ。何回でも ちょうせん できるよ。</p></section>';
    // 下の級ラッシュ (3.610/3.611): 入口は設定画面 (級と進み方を選ぶ) へつなぐ
    var rushPanel = "";
    if (adminOn("rush")) {
      var rushLeft = rushTargetEntries().length;
      rushPanel = '<section class="panel"><h2>⚡ 下の級ラッシュ</h2>' +
        '<p>下の級の、まだ 出会っていない 漢字だけが どんどん 出てくるよ。級を えらんで、サクサク すすんで 図鑑を うめよう！コンボや 完走で 石も もらえるよ。</p>' +
        (rushLeft > 0
          ? '<p class="note">下の級で まだ 出会っていない 漢字： ' + rushLeft + '字</p><button class="bigbtn" data-rushsetup="1">ラッシュの じゅんびへ</button>'
          : '<p class="note">🎉 下の級の 漢字は 全部 出会えたよ！</p>') +
        '</section>';
    }
    // 章ボス (3.590): 次に倒すべき章ボス (挑戦可能で未討伐の最初の章) を目立たせる
    var nextBossField = null;
    fieldsForGrade().forEach(function (f) {
      if (nextBossField) return;
      var st = Core.chapterBossState(save, f);
      if (st.unlocked && !st.cleared) nextBossField = f;
    });
    var cards = fieldsForGrade().map(function (f) {
      var ch = STORY.chapters[f];
      var cleared = save.chapterClears[f];
      var ranks = [1, 2, 3].map(function (r) {
        var key = f + "★" + r;
        var c = save.questClears[key];
        return '<button class="rankbtn" data-field="' + esc(f) + '" data-rank="' + r + '">★' + r + (c ? ' <small>クリア' + c.count + '回</small>' : '') + '</button>';
      }).join("");
      var bs = Core.chapterBossState(save, f);
      var bossHTML;
      if (bs.cleared) {
        bossHTML = '<p class="bossline done">👹 章ボス討伐済み！ <button class="rankbtn" data-boss="' + esc(f) + '">もう一度 ちょうせん</button></p>';
      } else if (bs.unlocked) {
        bossHTML = '<p class="bossline">👹 <b>章ボスに ちょうせん できるよ！</b> <button class="rankbtn" data-boss="' + esc(f) + '">章ボスに ちょうせん</button></p>';
      } else {
        bossHTML = '<p class="bossline locked">👹 章ボスまで： この分野のクエストを あと ' + bs.remaining + ' 回 クリア</p>';
      }
      return '<section class="panel chapter' + (f === nextBossField ? ' bossnext' : '') + '"><h3>' + esc(ch ? ch.name : f) + '（' + esc(f) + '）' + (cleared ? ' <span class="cleared">章クリア済み</span>' : '') + '</h3>' +
        (f === nextBossField ? '<p class="bossline next">▶ つぎの章ボスは ここ！</p>' : '') +
        (f === "書き取り" ? '<p class="warn">書き取りは本番でいちばん大きい40点！</p>' : '') +
        '<p class="intro">' + esc(ch ? ch.intro : "") + '</p><div class="ranks">' + ranks + '</div>' + bossHTML + '</section>';
    }).join("");
    app.innerHTML = '<h1 class="ptitle">クエストをえらぶ</h1>' + howtoLinkHTML() + gradeSelectorHTML() + diffPanel + examPanelHTML() + challengePanel + rushPanel + starNoteHTML() + cards + nav("quests");
  }

  /* ---------- ランキング画面 (3.680、3.681で今日/今週/通算) ---------- */
  var rankingTab = "today";
  var rankingBoards = null;
  function viewRanking() {
    lastMainView = "ranking";
    var counts = zukanCounts();
    var myAnonId = (typeof save.anonId === "string" && save.anonId) ? save.anonId : "";
    var head = '<h1 class="ptitle">🏆 ランキング</h1>' +
      '<section class="panel"><p>図鑑に あつめた モンスターの 数で ならんでるよ。' +
      'おうちの人が OKした 人だけ のってるよ。</p>' +
      '<p>きみの モンスター：<b>' + counts.defeated + '体</b>（制覇 ' + counts.conquered + '体）</p></section>';
    function tabsHTML() {
      function tab(id, label) {
        return '<button class="rankbtn' + (rankingTab === id ? " on" : "") + '" data-ranktab="' + id + '">' + label + '</button>';
      }
      return '<section class="panel ranktabs">' + tab("today", "今日の1番") + tab("week", "今週") + tab("month", "今月") + tab("total", "通算") + '</section>';
    }
    function render(boards) {
      rankingBoards = boards;
      var body;
      if (!boards) {
        body = '<section class="panel"><p>ランキングは まだ 準備中だよ。もう少し まってね。</p></section>';
      } else {
        var rows = boards[rankingTab] || [];
        if (!rows.length) {
          body = '<section class="panel"><p>' +
            (rankingTab === "today" ? "今日は まだ だれも ふえてないよ。クエストで モンスターを あつめると ここに のるよ。"
              : rankingTab === "week" ? "今週は まだ だれも ふえてないよ。"
              : rankingTab === "month" ? "今月は まだ だれも ふえてないよ。"
              : "まだ だれも のってないよ。おうちの人モードで「ランキングに のせる」を ONにすると、きみが 1番目に なれるかも。") +
            '</p></section>';
        } else {
          var medals = ["🥇", "🥈", "🥉"];
          body = '<section class="panel">' + rows.map(function (r, i) {
            var code = window.MojiStats && window.MojiStats.shortCode ? window.MojiStats.shortCode(r.anonId) : "";
            var mine = myAnonId && r.anonId === myAnonId;
            var val = rankingTab === "today" ? "+" + r.dayGain + "体"
              : rankingTab === "week" ? "+" + r.weekGain + "体"
              : rankingTab === "month" ? "+" + r.monthGain + "体"
              : r.score + "体";
            return '<div class="rankrow' + (mine ? " mine" : "") + '">' +
              '<span class="rankpos">' + (medals[i] || (i + 1) + "位") + '</span> ' +
              '<span class="rankname">' + esc(r.name) + (code ? '<span class="rankcode">#' + esc(code) + '</span>' : "") + (mine ? "（きみ）" : "") + '</span> ' +
              '<span class="rankscore">' + val + '</span>' +
              (rankingTab !== "total" ? '<span class="ranksub">ぜんぶで' + r.score + '体</span>'
                : r.conquered ? '<span class="ranksub">制覇' + r.conquered + '</span>' : "") +
              '</div>';
          }).join("") + '</section>';
        }
      }
      app.innerHTML = head + tabsHTML() + body + nav("home") + footerHTML();
    }
    if (rankingBoards) { render(rankingBoards); return; }
    app.innerHTML = head + tabsHTML() + '<section class="panel"><p>よみこみ中…</p></section>' + nav("home") + footerHTML();
    try {
      if (window.MojiStats && window.MojiStats.fetchRankingBoards) {
        window.MojiStats.fetchRankingBoards(50).then(render).catch(function () { render(null); });
      } else render(null);
    } catch (e) { render(null); }
  }

  function viewZukan(filter) {
    filter = filter || { grade: 0, status: "all", type: "all" };
    var entries = entriesForGrade();
    var sum = Core.zukanSummary(save)(entries);
    var types = ["all"].concat(Array.from(new Set(entries.map(function (e) { return Core.typeOf(e); }))));
    var list = entries.filter(function (e) {
      if (filter.grade && e.g !== filter.grade) return false;
      if (filter.type !== "all" && Core.typeOf(e) !== filter.type) return false;
      if (filter.status !== "all" && Core.monsterStatus(save, e.k) !== filter.status) return false;
      return true;
    });
    var cards = list.map(function (e) {
      var st = Core.monsterStatus(save, e.k);
      var label = st === "conquered" ? "👑 制覇" : st === "defeated" ? "たおした！" : st === "seen" ? "遭遇済み" : "？？？";
      var shinyMark = Core.hasShiny(save, e.k) ? ' <span class="shinymark">✨色ちがい</span>' : '';
      return '<button class="moncard" data-kanji="' + esc(e.k) + '">' + monsterSVG(e, 64, st === "unseen", Core.hasShiny(save, e.k)) +
        '<span class="monk">' + (st === "unseen" ? "？" : esc(e.k)) + '</span><span class="monst">' + label + shinyMark + '</span></button>';
    }).join("");
    app.innerHTML = '<h1 class="ptitle">モンスター図鑑</h1>' +
      '<section class="panel">倒した <b>' + sum.defeated + '</b> / ' + sum.total + ' 体 ・ 制覇 <b>' + sum.conquered + '</b> 体 ・ 達成率 ' + Math.floor(sum.defeated / sum.total * 100) + '%' +
      '<p class="note">制覇＝日にちを あけて もう一度 正解できた 漢字</p></section>' +
      '<section class="panel filters">' +
      '<label>学年 <select id="f-grade">' + [0, 1, 2, 3, 4, 5, 6].slice(0, maxSchoolGrade() + 1).map(function (g) { return '<option value="' + g + '"' + (filter.grade === g ? " selected" : "") + '>' + (g === 0 ? "全部" : g + "年") + '</option>'; }).join("") + '</select></label>' +
      '<label>状態 <select id="f-status">' + [["all", "全部"], ["unseen", "未遭遇"], ["seen", "遭遇済み"], ["defeated", "倒した"], ["conquered", "制覇"]].map(function (o) { return '<option value="' + o[0] + '"' + (filter.status === o[0] ? " selected" : "") + '>' + o[1] + '</option>'; }).join("") + '</select></label>' +
      '<label>タイプ <select id="f-type">' + types.map(function (t) { return '<option value="' + esc(t) + '"' + (filter.type === t ? " selected" : "") + '>' + (t === "all" ? "全部" : esc(t)) + '</option>'; }).join("") + '</select></label>' +
      '</section><section class="grid">' + (cards || '<p>条件に合うモンスターがいないよ。</p>') + '</section>' + secretZukanHTML() + nav("zukan");
    ["grade", "status", "type"].forEach(function (key) {
      document.getElementById("f-" + key).addEventListener("change", function (ev) {
        filter[key] = key === "grade" ? +ev.target.value : ev.target.value;
        viewZukan(filter);
      });
    });
  }

  /* 図鑑の隠し枠 (835体の母数には含めない別枠)。未討伐はシルエット+ヒントのみ、名前は出さない */
  function secretZukanHTML() {
    var st = Core.secretState(save);
    if (st.defeats >= 1) {
      var prof = Core.SECRET_PROFILE;
      // 二つ名: 討伐のたびに授け直される。title 未記録の旧セーブは代表二つ名を表示
      var title = st.title || prof.titles[0];
      var tokuiHTML = prof.tokui.map(function (t) {
        return '<p class="secret-tokui"><b>' + esc(t.name) + '</b><br>' + esc(t.desc) + '</p>';
      }).join("");
      return '<section class="panel secret-card found"><h2>かくれ強敵</h2>' + secretSVG(96, false) +
        '<p class="secret-name">' + esc(Core.HIDDEN_MONSTER.name) + '</p>' +
        '<p class="secret-title">二つ名「' + esc(title) + '」</p>' +
        '<p>' + esc(prof.elementLabel) + ' ／ ' + esc(prof.trait) + '</p>' +
        '<p>初めて倒した日 ' + esc(st.firstDefeated || "") + ' ／ 倒した回数 ' + st.defeats + ' 回</p>' +
        '<p>🏅 バッジ「' + esc(Core.HIDDEN_MONSTER.badgeName) + '」を 持っている！</p>' +
        '<div class="secret-detail"><h3>とくいわざ</h3>' + tokuiHTML +
        '<h3>じゃくてん</h3><p class="secret-weak"><b>' + esc(prof.weak) + '</b><br>' + esc(prof.weakText) + '</p></div></section>';
    }
    return '<section class="panel secret-card"><h2>？？？</h2>' + secretSVG(96, true) +
      '<p class="secret-name">？？？</p>' +
      '<p>どこかに 潜んでいるらしい…</p></section>';
  }

  function viewMonsterDetail(k) {
    var e = entryOf(k); if (!e) return viewZukan();
    var st = Core.monsterStatus(save, k);
    var m = save.monsters[k];
    var look = Core.monsterLook(e);
    var stamps = [["on", "音"], ["kun", "訓"], ["shape", "形"]].map(function (s) {
      return '<span class="stamp' + (m && m.stamps[s[0]] ? " got" : "") + '">' + s[1] + (m && m.stamps[s[0]] ? " ✓" : "") + '</span>';
    }).join("");
    app.innerHTML = '<button class="backbtn" data-nav="zukan">← 図鑑にもどる</button>' +
      '<section class="panel detail">' + monsterSVG(e, 140, st === "unseen", Core.hasShiny(save, k)) +
      '<h2>' + (st === "unseen" ? "？？？" : esc(k)) + ' <small>(' + e.g + '年生 / ' + esc(look.type) + 'タイプ)</small></h2>' +
      (st === "unseen" ? '<p>まだ出会っていないモンスター。クエストで探しに行こう！</p>' :
        (Core.hasShiny(save, k) ? '<p class="shinyline">✨ 色ちがいを たおしたことがある！</p>' : '') +
        '<p>読み：音「' + esc(e.on || "―") + '」 訓「' + esc(e.kun || "―") + '」</p>' +
        '<p>部首：' + esc(e.rad) + '（' + esc(Core.radicalName(e)) + '）' + (e.v ? "" : ' <span class="unv">※読み・部首は未確認データ</span>') + '</p>' +
        (e.st ? '<p>画数：' + e.st + '画</p>' : '') +
        '<p>部分スタンプ：' + stamps + '</p>' +
        '<p>討伐：' + (m && m.firstDefeated ? '初めて倒した日 ' + m.firstDefeated + ' ／ 倒した回数 ' + m.defeats + ' 回' : 'まだ倒していない') + '</p>' +
        '<p>制覇まで：あと ' + Math.max(0, Core.CONQUER_COUNT - (m ? m.correct : 0)) + ' 回正解' + (m && m.due ? ' ／ 次の再登場 ' + m.due : '') + '</p>' +
        '<button class="bigbtn" data-challenge="' + esc(k) + '">この字の問題に挑戦</button>') +
      '</section>' + nav("zukan");
  }

  function deferredHTML() {
    var list = (save.deferredWrites || []);
    if (!list.length) return "";
    return '<h3>📝 あとで書くリスト（' + list.length + '問）</h3>' +
      '<p class="note">外で保留した書き取りだよ。紙に書いてから答え合わせしてね。</p>' +
      list.map(function (d) {
        return '<div class="paperitem"><div class="paperinfo"><div class="paperread">' + esc(d.question) + '</div>' +
          '<div class="paperdo">読み：' + esc(d.reading) + '　<span data-deferred-answer="' + esc(d.qid) + '" hidden>答え：' + esc(d.answer) + '</span></div>' +
          '<button class="rankbtn" data-deferred-reveal="' + esc(d.qid) + '">答え合わせ</button> ' +
          '<button class="rankbtn" data-deferred-done="' + esc(d.qid) + '">書いた！</button></div></div>';
      }).join("");
  }
  function bindDeferred() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-deferred-reveal]"), function (b) {
      b.addEventListener("click", function () {
        var el = document.querySelector('[data-deferred-answer="' + b.getAttribute("data-deferred-reveal") + '"]');
        if (el) el.hidden = false;
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-deferred-done]"), function (b) {
      b.addEventListener("click", function () {
        Core.doneDeferred(save, b.getAttribute("data-deferred-done")); persist(); viewReview();
      });
    });
  }
  function viewReview() {
    var due = Core.dueMonsters(save, today);
    var hasTargets = Core.reviewTargetCount(save) > 0; // 出会ったモンスターがいるか (初回は false)
    var upcoming = Object.keys(save.monsters).filter(function (k) {
      var m = save.monsters[k]; return m.due && m.due > today && m.correct < Core.CONQUER_COUNT;
    }).map(function (k) { return { kanji: k, due: save.monsters[k].due }; }).sort(function (a, b) { return a.due < b.due ? -1 : 1; });
    var dueHTML = due.length ? due.map(function (d) {
      return '<span class="duechip">' + monsterSVG(entryOf(d.kanji), 40, false, Core.hasShiny(save, d.kanji)) + esc(d.kanji) + '（' + d.due + '）</span>';
    }).join("") : (hasTargets
      ? '<p>今日の再登場はないよ。よく覚えられているね！</p>'
      : '<p>逃げたモンスターは まだいないよ。クエストで モンスターに 出会うと、間違えたモンスターが ここに あらわれるよ。</p>');
    var paper = Core.paperList(save, today);
    var paperHTML;
    if (paper.length) {
      paperHTML = chocoHTML(paperChocoText(), 64) + '<div class="paperlist">' + paper.map(function (p) {
        var e = entryOf(p.kanji);
        var reading = e ? '音「' + esc(e.on || "―") + '」 訓「' + esc(e.kun || "―") + '」' : "";
        var mark = p.lastResult === "×" ? '<span class="papermark ng">×だった字</span>'
          : (p.lastResult === "△" ? '<span class="papermark mid">△だった字</span>' : '<span class="papermark due">ふくしゅうの字</span>');
        return '<div class="paperitem"><div class="paperk">' + esc(p.kanji) + '</div>' +
          '<div class="paperinfo"><div class="paperread">' + reading + '</div>' +
          '<div class="paperdo">紙に ' + p.times + '回 書こう ' + mark + '</div></div></div>';
      }).join("") + '</div>';
    } else {
      paperHTML = '<p>紙に書く漢字は ないよ。その調子！</p>';
    }
    app.innerHTML = '<h1 class="ptitle">ふくしゅう</h1>' +
      '<section class="panel"><h2>再登場モンスター（' + due.length + '体）</h2>' + dueHTML +
      (due.length ? '<button class="bigbtn" data-review="1">ふくしゅうクエストへ（10問）</button>' : '') + '</section>' +
      '<section class="panel paper-panel"><h2>紙に書くリスト（' + paper.length + '字）</h2>' + paperHTML + deferredHTML() + '</section>' +
      '<section class="panel"><h2>これからの再登場</h2><p class="note">日にちを あけて もう一度 出てくる 漢字だよ。思い出せたら 制覇に 近づくよ</p>' + (upcoming.length ? upcoming.slice(0, 30).map(function (u) { return '<span class="duechip small">' + esc(u.kanji) + '（' + u.due + '）</span>'; }).join("") : '<p>' + (hasTargets ? '予定はないよ。' : '予定は まだないよ。') + '</p>') + '</section>' + nav("review");
    bindDeferred();
  }

  /* ================= プロトタイプ3: ガチャ画面 ================= */
  function viewGacha() {
    var stones = save.wallet.stones;
    // チョコのアドバイス (3.530): 初めてのガチャでは基本を1回だけ
    var gachaTip = null;
    if (!tipSeen("gacha-first")) {
      markTip("gacha-first");
      gachaTip = { id: "gacha-first", text: gachaFirstTipText() };
      persist();
    }
    var canDraw = stones >= Gacha.GACHA_COST;
    var rates = Gacha.RATES.map(function (r) {
      var names = Gacha.pool(r.rarity).map(function (c) { return esc(c.name); }).join("、");
      return '<tr><th>' + Gacha.stars(r.rarity) + '</th><td>' + r.pct + '%</td><td>' + names + '</td></tr>';
    }).join("");
    var result = "";
    if (gachaResult && gachaResult.ok) {
      var c = gachaResult.chara;
      result = '<section class="panel gacha-result"><h2>' + (gachaResult.isNew ? "✨ 新しいなかま！" : "また会えた！") + '</h2>' +
        supportSVG(c, 120, false) +
        '<p class="supname">' + Gacha.stars(c.rarity) + ' ' + esc(c.name) + '</p>' +
        '<p class="suptitle">' + esc(c.title || "") + '</p>' +
        '<p>' + esc(c.intro) + '</p><p>効果：' + esc(Gacha.effectLabel(c)) + '</p>' +
        '<p class="note">' + (gachaResult.isNew ? '「なかま」画面で編成できるよ。' : '所持数が ' + gachaResult.count + ' になったよ（ダブりは所持数として数えるだけです）。') + '</p></section>';
    } else if (gachaResult && !gachaResult.ok) {
      result = '<section class="panel"><p>石が あと ' + gachaResult.need + ' 個 たりないよ。クエストで集めよう！</p></section>';
    }
    app.innerHTML = '<h1 class="ptitle">ガチャ</h1>' + howtoLinkHTML() +
      chocoTipHTML(gachaTip) +
      walletHTML() +
      '<section class="panel"><h2>サポートガチャ</h2>' +
      '<p>石 <b>' + Gacha.GACHA_COST + '</b> 個で1回。もっている石：<b>' + stones + '</b> 個</p>' +
      (canDraw
        ? '<button class="bigbtn" data-gacha-draw="1">ガチャを引く（石' + Gacha.GACHA_COST + '個）</button>'
        : '<button class="bigbtn" disabled>ガチャを引く（石' + Gacha.GACHA_COST + '個）</button><p class="warn">石が あと ' + (Gacha.GACHA_COST - stones) + ' 個 たりないよ。クエストで もらえるから、まず勉強しよう！</p>') +
      '<p class="note">石はクエストのごほうびで貯まるものだけです。お金で買うことはできません。</p></section>' +
      result +
      '<section class="panel"><h2>排出率</h2><table class="ratetable"><tr><th>レアリティ</th><th>確率</th><th>なかま</th></tr>' + rates + '</table>' +
      '<p class="note">確率は1回ごとに独立しています。天井（回数による保証）はありません。同じなかまが重なっても、組み合わせで別の景品がもらえる仕組み（コンプガチャ）はありません。</p></section>' +
      nav("party");
  }

  /* ================= プロトタイプ3: 編成画面 ================= */
  function viewParty() {
    var members = Gacha.formationMembers(save);
    var slots = [0, 1, 2].map(function (i) {
      var c = members[i];
      return '<div class="supslot">' + (c
        ? supportSVG(c, 64, false) + '<span>' + esc(c.name) + '</span><small>' + Gacha.stars(c.rarity) + '</small>'
        : '<span class="emptyslot">あき</span>') + '</div>';
    }).join("");
    var bonus = Gacha.supportBonuses(save, { money: 100, stones: 0, materials: {} });
    var matBonus = Object.keys(bonus.materials).map(function (t) { return t + '素材 +' + bonus.materials[t]; }).join("、");
    var cards = Gacha.CHARACTERS.map(function (c) {
      var n = Gacha.ownedCount(save, c.id);
      var formed = Gacha.isFormed(save, c.id);
      if (!n) {
        return '<div class="supcard locked r' + c.rarity + '">' + supportSVG(c, 56, true) + '<span class="supname">？？？</span><small>' + Gacha.stars(c.rarity) + ' ／ まだ出会っていない</small></div>';
      }
      return '<div class="supcard r' + c.rarity + (formed ? " formed" : "") + '">' + supportSVG(c, 56, false) +
        '<span class="supname">' + esc(c.name) + (n > 1 ? ' <small>×' + n + '</small>' : '') + '</span>' +
        '<small class="suptitle">' + esc(c.title || "") + '</small>' +
        '<small>' + Gacha.stars(c.rarity) + ' ／ ' + esc(c.type) + 'タイプ</small>' +
        '<small>効果：' + esc(Gacha.effectLabel(c)) + '</small>' +
        '<small>' + esc(c.intro) + '</small>' +
        '<button class="rankbtn" data-support-toggle="' + c.id + '">' + (formed ? "編成から外す" : "編成に入れる") + '</button></div>';
    }).join("");
    app.innerHTML = '<h1 class="ptitle">なかま・編成</h1>' +
      '<section class="panel"><h2>いまの編成（最大' + Gacha.FORMATION_MAX + '人）</h2><div class="suprow">' + slots + '</div>' +
      '<p class="note">編成中の効果（クエストクリアごと）：お金 +' + bonus.moneyPct + '%／石 +' + bonus.stones + '個／' + (matBonus || '素材ボーナスなし') + '</p>' +
      '<button class="bigbtn" data-goto="gacha">ガチャを引く（石' + Gacha.GACHA_COST + '個）</button></section>' +
      '<section class="panel"><h2>サポート一覧</h2><div class="supgrid">' + cards + '</div></section>' +
      nav("party");
  }

  function viewSettings() {
    var unv = KANJI_DATA.filter(function (e) { return !e.v; }).length;
    app.innerHTML = '<h1 class="ptitle">設定</h1>' +
      // おうちの人モードの入口は設定の上の方にも出す (3.660, P2-5)
      '<section class="panel"><h2>🏠 おうちの人モード（学習の記録・プレミアム・セーブの引き継ぎ）</h2><p>学習の記録・プレイヤーの管理・プレミアムの案内・セーブの引き継ぎは「おうちの人モード」で見られます。</p>' +
      '<button class="rankbtn" data-parentgate="1">おうちの人モードを開く</button></section>' +
      '<section class="panel"><h2>ぼうけんしゃの名前</h2>' +
      '<input type="text" id="player-name-setting" maxlength="' + Core.NAME_MAX + '" value="' + esc(Core.playerName(save)) + '" autocomplete="off"> <button class="rankbtn" id="name-save">変更する</button>' +
      '<p class="note">名前はホーム画面や物語の呼びかけに使われます（この端末の中だけに保存）。</p></section>' +
      '<section class="panel"><h2>本番の日付（カウントダウン）</h2>' +
      '<input type="date" id="exam-date" value="' + esc(save.examDate) + '"> <button class="rankbtn" id="exam-save">保存</button>' +
      '<p class="note">塾の準会場の日程が決まったら、ここで合わせてください（今は 2027/02/14 で仮設定）。</p></section>' +
      '<section class="panel"><h2>お休み券</h2><p>所持数：' + save.streak.tickets + ' 枚（上限 ' + Core.TICKET_MAX + ' 枚）</p>' +
      '<label><input type="checkbox" id="ticket-auto" ' + (save.settings.ticketAuto ? "checked" : "") + '> 休んだ日に自動で使う</label></section>' +
      '<section class="panel"><h2>音と表示</h2>' +
      '<label><input type="checkbox" id="set-sound" ' + (userSettings().sound ? "checked" : "") + '> 効果音を鳴らす（正解・不正解の音）</label><br>' +
      '<label><input type="checkbox" id="set-furigana" ' + (userSettings().furigana ? "checked" : "") + '> お手本に ふりがなを付ける</label>' +
      '<p class="note">このプレイヤーの設定です。音は「正解・不正解」のときに短く鳴ります。</p></section>' +
      '<section class="panel"><h2>1日の目標問題数</h2>' +
      '<p>今日の目標（ホームに出ます）：</p><p>' +
      [10, 20, 30, 40].map(function (n) {
        return '<button class="rankbtn" data-goal="' + n + '">' + n + '問' + ((userSettings().dailyGoal || 30) === n ? " ✓" : "") + '</button> ';
      }).join("") + '</p></section>' +
      '<section class="panel"><h2>テーマ（見た目）</h2>' +
      '<p>画面の色合いと、案内役チョコの姿のテーマです。「おまかせ」は級に合わせて自動で変わります。</p><p>' +
      [["auto", "おまかせ"], ["elem", "小学生"], ["junior", "中学生"], ["senior", "高校・一般"], ["legend", "一級"]].map(function (pair) {
        var cur = (userSettings().themeBand || "auto") === pair[0];
        return '<button class="rankbtn" data-bandset="' + pair[0] + '">' + pair[1] + (cur ? " ✓" : "") + '</button> ';
      }).join("") + '</p></section>' +
      '<section class="panel"><h2>画面の明るさ</h2>' +
      '<p>自動は端末の設定に合わせます。この端末だけの設定です。</p><p>' +
      [["auto", "自動"], ["light", "ライト"], ["dark", "ダーク"]].map(function (pair) {
        var cur = colorMode() === pair[0];
        return '<button class="rankbtn" data-colormode="' + pair[0] + '">' + pair[1] + (cur ? " ✓" : "") + '</button> ';
      }).join("") + '</p></section>' +
      // データの初期化ボタンは日常の設定画面から外し、おうちの人モードの中に移した (3.660, P3-2)
      '<section class="panel"><h2>データ</h2><p>セーブはこの端末の中だけに保存されます（アカウント不要・外部送信なし）。アプリを更新してもセーブは消えません。</p>' +
      '<p class="note">データの初期化（このプレイヤーだけ／端末ぜんぶ）は、おうちの人モードの中にあります。</p></section>' +
      '<section class="panel note"><h2>このアプリについて</h2>' +
      '<p>「漢検」は公益財団法人 日本漢字能力検定協会の登録商標です。本アプリは非公式の学習用アプリで、協会とは関係ありません。問題文はすべてオリジナルです。</p>' +
      '<p>© 2026 たーくす</p>' +
      '<p>図鑑データ：学年別漢字配当表（1〜6年・1,026字）をもとに作成。' + (unv > 0 ? '読み・部首のうち ' + unv + ' 件は未確認フラグ付きで収録しています（図鑑の詳細画面で表示）。' : '読み・部首は全件、辞書・配当表で確認済みです。') + '</p></section>' + nav("settings");
    document.getElementById("name-save").addEventListener("click", function () {
      var inp = document.getElementById("player-name-setting");
      Core.setPlayerName(save, inp && typeof inp.value === "string" ? inp.value : "");
      persist(); alert("名前を「" + Core.playerName(save) + "」に変更しました");
    });
    document.getElementById("exam-save").addEventListener("click", function () {
      var v = document.getElementById("exam-date").value;
      if (v) { save.examDate = v; persist(); alert("本番の日付を保存しました"); }
    });
    document.getElementById("ticket-auto").addEventListener("change", function (ev) {
      save.settings.ticketAuto = ev.target.checked; persist();
    });
    document.getElementById("set-sound").addEventListener("change", function (ev) {
      save.settings.sound = ev.target.checked; persist();
      if (save.settings.sound) playSE("good"); // ON にした時だけ確認の音を鳴らす
    });
    document.getElementById("set-furigana").addEventListener("change", function (ev) {
      save.settings.furigana = ev.target.checked; persist();
    });
  }

  /* ================= おうちの人モード / 管理者設定 / プロフィール / 模試 (マネタイズ第1波) =================
     こどもモード (通常の画面) と おうちの人モードを分け、親モードへの入室には
     簡単な計算ゲートを通す。管理者設定ページはさらに隠した入口 (フッター5回タップ or
     URLパラメータ ?admin=1) + 少し強めの計算ゲート。プレミアムゲートの実体は
     管理者設定 (adminSettings.premiumEnforced) で、既定はOFF = 全開放 */
  var parentUnlocked = false; // この画面を開いている間だけ有効 (保存しない)
  var adminUnlocked = false;
  var sinceTapCount = 0;
  var gateKind = "parent";
  var gateChallenge = null;
  var gateError = "";
  var examPhase = "ask"; // 模試の書き取り問題の段階: ask (書く) -> score (自己採点)
  var examPhaseIdx = -1;
  var seriousPhase = "ask"; // シリアスモードの書き取り問題の段階 (ask -> score)
  var seriousPhaseIdx = -1;
  var seriousSectionMsg = null; // 大問が切り替わった直後の控えめな進捗表示 (終わった大問名)
  var seriousLastRecord = null; // 直近のシリアス結果 (弱点復習への接続で使う)
  var seriousTimer = null; // 本番チャレンジの残り時間表示用タイマー (ブラウザ環境でのみ動く)

  function ri(n) { return Math.floor(Math.random() * n); }
  /* 計算ゲートの問題。おうちの人用は九九 or 2桁の足し算、管理者用は少し強め (3桁±2桁 / 2桁×2桁) */
  function makeGate(kind) {
    if (kind === "admin") {
      var t = ri(3);
      if (t === 0) { var a1 = 100 + ri(900), b1 = 10 + ri(90); return { text: a1 + " ＋ " + b1, answer: a1 + b1 }; }
      if (t === 1) { var a2 = 11 + ri(9), b2 = 11 + ri(9); return { text: a2 + " × " + b2, answer: a2 * b2 }; }
      var a3 = 200 + ri(800), b3 = 10 + ri(90); return { text: a3 + " － " + b3, answer: a3 - b3 };
    }
    if (ri(2) === 0) { var a = 2 + ri(8), b = 2 + ri(8); return { text: a + " × " + b, answer: a * b }; }
    var c = 10 + ri(90), d = 10 + ri(90); return { text: c + " ＋ " + d, answer: c + d };
  }
  function showGate(kind) {
    gateKind = kind;
    gateChallenge = makeGate(kind);
    gateError = "";
    viewGate();
  }
  function viewGate() {
    var isAdmin = gateKind === "admin";
    app.innerHTML = '<h1 class="ptitle">' + (isAdmin ? "⚙ 管理者設定" : "🏠 おうちの人モード") + '</h1>' +
      '<section class="panel"><h2>大人の方への かくにんです</h2>' +
      '<p>子どもが 入らないように、かんたんな 計算を してもらうよ。こたえを 入れてね。</p>' +
      '<p class="gateq">' + esc(gateChallenge.text) + ' ＝ ？</p>' +
      '<input type="number" id="gate-answer" inputmode="numeric" autocomplete="off"> <button class="rankbtn" id="gate-submit">すすむ</button>' +
      (gateError ? '<p class="warn">' + esc(gateError) + '</p>' : '') +
      '<p class="note">この確認は、この画面を開いている間だけ有効です。</p></section>' +
      '<button class="bigbtn" data-goback="1">もどる</button>';
    document.getElementById("gate-submit").addEventListener("click", function () {
      var inp = document.getElementById("gate-answer");
      var v = inp && typeof inp.value === "string" ? parseInt(inp.value, 10) : NaN;
      if (v === gateChallenge.answer) {
        if (gateKind === "admin") { adminUnlocked = true; viewAdmin(); }
        else { parentUnlocked = true; viewParent(); }
      } else {
        gateError = "答えが ちがうみたいです。もう一度 考えてみてください。";
        viewGate();
      }
    });
  }

  /* プレミアムのロック表示部品 (ゲートON・未購入のときだけ出る) */
  function premiumLockHTML(label) {
    return '<section class="panel lockpanel"><h2>🔒 ' + esc(label) + '</h2>' +
      '<p>この機能は プレミアムで ひらけるよ。</p>' +
      '<p class="note">くわしくは おうちの人モードで 見てね。</p>' +
      '<button class="bigbtn" data-parentgate="1">おうちの人モードへ</button></section>';
  }

  /* ---------- プロフィール (きょうだい・家族) ---------- */
  function profilePanelHTML() {
    if (!adminOn("profiles")) return ""; // 管理者設定でOFFなら入口自体を出さない
    var list = Core.profileList(save);
    var chips = list.map(function (p) {
      return p.active
        ? '<span class="profchip on">👤 ' + esc(p.name) + '</span>'
        : '<button class="profchip" data-pswitch="' + p.index + '">👤 ' + esc(p.name) + '</button>';
    }).join("");
    var addBtn = list.length < Core.PROFILE_MAX ? '<button class="profchip add" data-pnew="1">＋ プレイヤーを ついか</button>' : "";
    return '<section class="panel profiles-panel"><h2>プレイヤー</h2><div class="profchips">' + chips + addBtn + '</div>' +
      '<p class="note">きょうだいや家族と交代で遊べます（最大' + Core.PROFILE_MAX + '人）。進捗・図鑑・装備は一人ずつ別々に保存されます。</p></section>';
  }
  function doSwitchProfile(i) {
    if (i === Core.activeProfileIndex(save)) return;
    var next = Core.switchProfile(save, i);
    if (next === save) return;
    save = next;
    // 復帰あいさつの判定は切り替えた先のプレイヤーの前回ログインで再計算する (3.571 G-13)
    var prevLogin = save.streak && save.streak.lastLogin;
    sessionLoginGap = (prevLogin && prevLogin !== today) ? Core.diffDays(prevLogin, today) : null;
    var got = Core.loginBonus(save, today); // 切り替えたプレイヤーにも、その日のログインボーナスを付ける
    persist();
    ensureTodayQuests();
    applyThemeBand();
    if (save.player && save.player.nameSet) viewHome(got);
    else viewName(got);
  }
  function viewProfileNew() {
    var chk = Core.canAddProfile(save, adminSettings);
    if (!chk.allowed) {
      app.innerHTML = '<h1 class="ptitle">プレイヤーを ついか</h1>' +
        (chk.locked ? premiumLockHTML("あたらしい プレイヤー") : '<section class="panel"><p>プレイヤーは ' + Core.PROFILE_MAX + '人までだよ。</p></section>') +
        '<button class="bigbtn" data-goback="1">もどる</button>' + nav("home");
      return;
    }
    app.innerHTML = '<h1 class="ptitle">プレイヤーを ついか</h1>' +
      '<section class="panel"><h2>あたらしい ぼうけんしゃの なまえ</h2>' +
      '<input type="text" id="new-profile-name" maxlength="' + Core.NAME_MAX + '" placeholder="なまえ（' + Core.NAME_MAX + '文字まで）" autocomplete="off"> ' +
      '<button class="rankbtn" data-pcreate="1">ついかする</button>' +
      '<p class="note">進捗・図鑑・装備はプレイヤーごとに別々に保存されます。名前はこの端末の中だけに保存されます。</p></section>' +
      '<button class="bigbtn" data-goback="1">もどる</button>' + nav("home");
  }

  /* ---------- おうちの人モード (親向け機能の受け皿。第2波の機能はここに集約する) ---------- */
  function viewParent() {
    if (!parentUnlocked) { showGate("parent"); return; }
    var lv = Core.levelInfo(save);
    var sum = Core.zukanSummary(save)(entriesForGrade());
    var acc = Core.fieldAccuracy(save);
    var accRows = Object.keys(acc).map(function (f) {
      return { f: f, total: acc[f].total, ok: acc[f].ok, rate: acc[f].total ? acc[f].ok / acc[f].total : 0 };
    }).sort(function (a, b) { return b.rate - a.rate; });
    var accHTML = accRows.length
      ? accRows.map(function (r) { return '<div>' + esc(r.f) + '：正解率 ' + Math.round(r.rate * 100) + '%（' + r.ok + ' / ' + r.total + '問）</div>'; }).join("")
      : '<p class="note">まだ学習の記録がありません。</p>';
    // 模試の記録
    var examHTML = "";
    if (adminOn("exam")) {
      var latest = Core.latestExam(save);
      var cur = Core.examState(save).current;
      examHTML = '<section class="panel"><h2>📝 模試の記録</h2>' +
        (latest
          ? '<p>最新の結果（' + esc(latest.date) + '・' + (latest.grade === 5 ? "五級" : "六級") + '）：<b>' + latest.total + ' / ' + latest.maxScore + '点</b> ― ' +
            (latest.pass ? '🎉 目安のライン（' + latest.passLine + '点）以上' : '目安のライン（' + latest.passLine + '点）まで あと ' + (latest.passLine - latest.total) + '点') +
            (latest.weakest ? '／ 苦手かも：' + esc(latest.weakest) + '分野' : '') + '</p>'
          : '<p class="note">まだ模試を受けていません。</p>') +
        (cur ? '<p>模試の途中データがあります（ホーム画面から再開できます）。</p>'
          : (Core.canStartExam(save, adminSettings).allowed ? '<button class="rankbtn" data-examstart="1">模試をはじめる</button>' : '<p>🔒 無料体験分の模試は終了しました。続きはプレミアムで開けます。</p>')) +
        '</section>';
    }
    // プレイヤー管理
    var profHTML = "";
    if (adminOn("profiles")) {
      var list = Core.profileList(save);
      var rows = list.map(function (p) {
        return '<div class="profrow"><span class="profname">' + (p.active ? "▶ " : "") + esc(p.name) + (p.active ? "（いま遊んでいる人）" : "") + '</span>' +
          (p.active ? "" : '<button class="rankbtn" data-pswitch="' + p.index + '">この人で遊ぶ</button>') +
          '<span class="profrename"><input type="text" id="pname-' + p.index + '" maxlength="' + Core.NAME_MAX + '" value="' + esc(p.name) + '"> <button class="rankbtn" data-prename="' + p.index + '">名前を変更</button></span></div>';
      }).join("");
      var addArea = "";
      if (list.length < Core.PROFILE_MAX) {
        var chk = Core.canAddProfile(save, adminSettings);
        addArea = chk.allowed
          ? '<div class="profrow"><input type="text" id="pnew-name" maxlength="' + Core.NAME_MAX + '" placeholder="あたらしいプレイヤーの名前"> <button class="rankbtn" data-padd="1">プレイヤーを追加</button></div>'
          : '<p>🔒 2人目以降のプロフィールはプレミアムで開けます（下の案内をご覧ください）。</p>';
      } else {
        addArea = '<p class="note">プレイヤーは最大' + Core.PROFILE_MAX + '人までです。</p>';
      }
      profHTML = '<section class="panel"><h2>👥 プレイヤー管理</h2>' + rows + addArea +
        '<p class="note">進捗・図鑑・装備・級の選択はプレイヤーごとに別々です。名前はこの端末の中だけに保存されます。</p></section>';
    }
    // プレミアム案内枠 (購入導線はここまで。決済は未接続)
    var prem = Core.isPremium(save);
    var premHTML = '<section class="panel"><h2>💎 プレミアム（買い切りDLC）</h2>' +
      (prem
        ? '<p>✅ プレミアムは解放済みです。対象機能はすべてお使いいただけます。</p>'
        : '<p>こどもモード（ゲーム側）は無料です。本番そっくりの試験形式「本番の練習（短いテスト）」は、買い切りDLCとして販売予定です。</p>' +
          '<p class="note">販売開始までは、すべての機能を無料でお使いいただけます（プレミアムゲートは管理者設定で有効化できます）。購入の受付が始まったら、ここから手続きできるようになります。</p>' +
          '<button class="rankbtn" disabled>購入手続き（販売開始後にここから）</button>') +
      '</section>';
    // 報告カード (3.550): 最新の模試・模擬の結果を保護者向けカードで見せる導線
    var card = Core.reportCardData(save);
    var reportHTML = '<section class="panel"><h2>📋 報告カード</h2>' +
      (card
        ? '<p>最新の結果（' + esc(card.date) + '・' + esc(card.gradeName) + '・' + esc(card.kindLabel) + '）：<b>' + card.total + ' / ' + card.maxScore + '点</b> ― ' +
          (card.pass ? '目安のライン（' + card.passLine + '点）に到達しています' : '目安のライン（' + card.passLine + '点）まで あと ' + card.gap + '点') + '</p>' +
          '<button class="rankbtn" data-reportcard="1">おうちの人にみせる報告カードを開く</button>'
        : '<p class="note">まだ模試・模擬の結果がありません。結果が出ると、ここから報告カードを開けます。</p>') +
      '</section>';
    // 受検予定日 (3.550): プロフィールごとに設定し、ホームのカウントダウンと連動する
    var offer = Core.nextGradeOffer(save, today);
    var examDateHTML = '<section class="panel"><h2>🗓 受検予定日</h2>' +
      '<p>現在の設定：<b>' + esc(save.examDate) + '</b>' + (save.examDone ? '（本番は終了済みとして記録されています）' : '（本番まで あと ' + Core.diffDays(today, save.examDate) + ' 日）') + '</p>' +
      '<input type="date" id="parent-exam-date" value="' + esc(save.examDate) + '"> <button class="rankbtn" id="parent-exam-save">保存</button>' +
      '<p class="note">塾の準会場の日程に合わせて変更してください。ホーム画面のカウントダウンにも反映されます。</p>' +
      (save.examDone ? '' : '<button class="rankbtn" data-examdone="1">本番が終わったことを記録する</button>') +
      '</section>';
    // 次級パスの案内 (3.550): 本番が終わったら次の級を 20%オフで案内 (決済は未接続のため案内表示まで)
    var offerHTML = offer
      ? '<section class="panel"><h2>🎫 次の級のご案内</h2>' +
        '<p>本番おつかれさまでした。次の目標は <b>' + esc(offer.gradeName) + '</b> です。</p>' +
        '<p>' + esc(offer.gradeName) + 'の級別パス（本番フル模試の受け放題・分野別分析・弱点復習・模試履歴・印刷し放題・保護者レポート・広告非表示／購入から1年間）は、通常 ' + offer.price + '円のところ、<b>次級応援の20%オフで ' + offer.offPrice + '円</b> でご案内します。</p>' +
        '<p class="note">販売の受付が始まったら、この画面から手続きできるようになります（現在は案内表示のみです）。</p></section>'
      : "";
    // セーブ引き継ぎコード (3.660): 別の端末・ブラウザへセーブをまるごと移す。親モード限定
    var transferHTML = '<section class="panel"><h2>💾 セーブの引き継ぎ</h2>' +
      '<p>別の端末（べつのブラウザ）へ、進み具合をまるごと移すためのコードです。コードを出す／入れる、どちらもここでできます。</p>' +
      '<h3>コードを出す</h3>' +
      '<p><button class="rankbtn" id="transfer-export">セーブのコードを出す</button></p>' +
      '<div id="transfer-out" style="display:none"><textarea id="transfer-code-out" readonly rows="4" style="width:100%"></textarea>' +
      '<p><button class="rankbtn" id="transfer-copy">コードをコピーする</button> <span id="transfer-copy-msg"></span></p>' +
      '<p class="warn">⚠️ このコードには、進み具合と名前が ぜんぶ 入っています。ほかの人に見せたり、インターネットに貼ったりしないでください。</p></div>' +
      '<h3>コードを入れる（別の端末のセーブを戻す）</h3>' +
      '<p><textarea id="transfer-code-in" rows="4" style="width:100%" placeholder="ここにコードを貼り付けてください"></textarea></p>' +
      '<p><button class="rankbtn" id="transfer-check">コードを確認する</button></p>' +
      '<div id="transfer-preview"></div>' +
      '<p class="note">コードを入れると、今この端末にあるセーブは上書きされて消えます。コードが壊れている場合は、今のセーブはそのまま残ります。</p></section>';
    // 遊んだ記録の送信同意 (3.670): 既定OFF。名前が含まれるため親モード限定
    var playlogOn = !!(window.MojiStats && window.MojiStats.playLogConsent && window.MojiStats.playLogConsent(storage));
    var playlogHTML = '<section class="panel"><h2>📈 遊んだ記録の送信</h2>' +
      '<p>クエストや模試を終えたときに、プレイヤー名・日時・級・結果（正解数や得点）をサーバーへ1件ずつ送り、遊んだ人数や時間帯を集計できるようにする設定です。</p>' +
      '<p>既定では送りません。「送る」にした場合だけ送信します。いつでも止められます。名前が含まれるため、この設定はおうちの人だけが決めてください。</p>' +
      '<p>現在の設定：<b>' + (playlogOn ? '送る' : '送らない（既定）') + '</b></p>' +
      '<p><button class="rankbtn" id="playlog-toggle">' + (playlogOn ? '送らないにする' : '送るにする') + '</button></p></section>';
    // ランキング掲載の同意 (3.680): 既定OFF。名前が公開されるため親モード限定
    var rankingOn = !!(window.MojiStats && window.MojiStats.rankingConsent && window.MojiStats.rankingConsent(storage));
    var rankingHTML = '<section class="panel"><h2>🏆 ランキングへの掲載</h2>' +
      '<p>図鑑に集めたモンスター数（全級合計）のランキングに、プレイヤー名と識別コード（名前の後ろの #英数字）を載せる設定です。同名の人がいても識別コードで区別できます。</p>' +
      '<p>既定では載せません。「載せる」にした場合だけ、名前・モンスター数・級が送信されます。いつでも止められ、止めると一覧から消えます。名前が公開されるため、この設定はおうちの人だけが決めてください。</p>' +
      '<p>現在の設定：<b>' + (rankingOn ? '載せる' : '載せない（既定）') + '</b></p>' +
      '<p><button class="rankbtn" id="ranking-toggle">' + (rankingOn ? '載せないにする' : '載せるにする') + '</button></p></section>';
    // 週次レポート送信先: 本人・両親の最大3件。アドレスは端末内だけに保存し、
    // この画面 (計算ゲートの先) 以外では表示しない。送信の仕組みは準備中で、
    // 登録しただけではまだメールは送られないことを明記する
    var weeklyRec = (window.MojiStats && window.MojiStats.weeklyRecipients)
      ? window.MojiStats.weeklyRecipients(storage) : { self: "", parent1: "", parent2: "" };
    var weeklyRows = [["self", "本人"], ["parent1", "保護者1"], ["parent2", "保護者2"]].map(function (pair) {
      var role = pair[0];
      return '<p>' + pair[1] + ' <input type="email" id="weekly-' + role + '" autocomplete="email" ' +
        'placeholder="メールアドレス" style="width:18em;max-width:90%" value="' + esc(weeklyRec[role] || "") + '"> ' +
        '<button class="rankbtn" data-weekly-save="' + role + '">保存</button> ' +
        (weeklyRec[role] ? '<button class="rankbtn" data-weekly-clear="' + role + '">削除</button>' : '') + '</p>';
    }).join("");
    var weeklyHTML = '<section class="panel"><h2>✉️ 週次レポートの送信先</h2>' +
      '<p>1週間の学習のまとめ（学習回数・正解率・苦手な分野など）を、本人と保護者の方へメールでお送りする機能の送信先です。最大3件まで登録できます。</p>' +
      '<p>アドレスはこの端末の中だけに保存され、セーブの引き継ぎコードには含まれません。子供向けの画面には表示されません。</p>' +
      weeklyRows +
      '<p class="note">メールの送信機能は現在準備中です。登録しただけでは、まだメールは送られません。送信が始まる際は、規約への同意と合わせて改めてご案内します。</p>' +
      (weeklyRec.self || weeklyRec.parent1 || weeklyRec.parent2
        ? '<p><button class="dangerbtn" id="weekly-clear-all">送信先をすべて削除する</button></p>' : '') +
      '</section>';
    // クラウドバックアップ (なんかあったとき用): 基本ローカル、同意+PINで暗号化バックアップ
    var termsNow = (window.MojiStats && window.MojiStats.termsState) ? window.MojiStats.termsState(storage) : null;
    var cloudId = (typeof save.anonId === "string" && save.anonId) ? save.anonId : "";
    var cloudPinSet = !!(window.MojiStats && window.MojiStats.cloudPin && window.MojiStats.cloudPin(storage));
    var cloudHTML = '<section class="panel"><h2>☁️ クラウドバックアップ</h2>' +
      '<p>進み具合は基本この端末に保存されます。規約に同意し暗証番号を設定すると、クエスト終了のたびに暗号化したバックアップをサーバーへ送ります。端末が壊れた・買い替えたときは、IDと暗証番号で復旧できます。</p>' +
      '<p>規約の同意：<b>' + (termsNow ? (termsNow.agreed ? '同意済み' : '同意しない（端末内のみ）') : '未確認') + '</b>' +
      (termsNow && termsNow.agreed ? '' : ' <button class="rankbtn" id="cloud-agree">同意する</button>') + '</p>' +
      '<p>このプレイヤーのID：<code>' + esc(cloudId || '（まだ発行されていません。1回遊ぶと発行されます）') + '</code></p>' +
      '<p>暗証番号：<b>' + (cloudPinSet ? '設定済み' : '未設定') + '</b>（忘れると復旧できません。メモしておいてください）</p>' +
      '<p><input id="cloud-pin-in" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="数字4〜8桁" style="width:10em"> ' +
      '<button class="rankbtn" id="cloud-pin-set">暗証番号を設定する</button></p>' +
      '<h3>バックアップから復旧する</h3>' +
      '<p>ID <input id="cloud-restore-id" autocomplete="off" style="width:16em" placeholder="復旧したいID"></p>' +
      '<p>暗証番号 <input id="cloud-restore-pin" inputmode="numeric" autocomplete="off" maxlength="8" style="width:10em"> ' +
      '<button class="rankbtn" id="cloud-restore">復旧する</button></p>' +
      '<p class="note">復旧すると、今この端末にあるセーブは上書きされて消えます。</p>' +
      '<p><button class="dangerbtn" id="cloud-delete">サーバーのバックアップを消す</button></p></section>';
    var inviteHTML = '<section class="panel"><h2>🎁 Muse 招待コード</h2>' +
      '<p>このアプリを作っているAI「Muse」の招待コードです。コードをコピーして、Museの登録画面で入力すると使えます。</p>' +
      ["WXIZEJ", "5PX8WJ", "XDFPYY"].map(function (c) {
        return '<p><code>' + c + '</code> <button class="rankbtn" data-invite="' + c + '">コピーする</button></p>';
      }).join("") + '</section>';
    app.innerHTML = '<h1 class="ptitle">🏠 おうちの人モード</h1>' +
      '<section class="panel"><h2>📊 学習サマリー（' + esc(Core.playerName(save)) + '）</h2>' +
      '<div>Lv.' + lv.level + '（経験値 ' + lv.xp + '）／ 図鑑 ' + sum.defeated + ' / ' + sum.total + ' 体（制覇 ' + sum.conquered + '）／ ' + save.streak.count + '日連続</div>' +
      '<h3>分野別の正解率</h3>' + accHTML + '</section>' +
      examHTML + reportHTML + examDateHTML + offerHTML + profHTML + premHTML + transferHTML + cloudHTML + playlogHTML + rankingHTML + weeklyHTML + inviteHTML +
      '<section class="panel"><h2>🖨 復習プリント</h2><p>最近まちがえた漢字・苦手な漢字を集めた、A4判の復習プリントを作れます。問題のページと答えのページに分かれて印刷されます。</p>' +
      (Core.weakKanjiForPrint(save, today, 10).length
        ? '<button class="rankbtn" data-printsheet="1">復習プリントを作る（苦手な漢字 ' + Core.weakKanjiForPrint(save, today, 10).length + '件）</button>'
        : '<p class="note">まだ間違えた記録がありません。クエストで遊ぶと、苦手な漢字がここに集まります。</p>') + '</section>' +
      // データの初期化 (3.660, P3-2): 日常の設定画面から移した。誤タップ防止のため親モード限定
      '<section class="panel"><h2>🗑 データの初期化</h2><p>間違えて押さないよう、初期化のボタンはおうちの人モードの中だけに置いてあります。</p>' +
      '<p><button class="dangerbtn" id="reset-profile">このプレイヤーのデータだけ初期化する</button></p>' +
      '<p class="note">今あそんでいるプレイヤー（' + esc(Core.playerName(save)) + '）の進み具合だけを消します。他のプレイヤーのデータは消えません。</p>' +
      '<p><button class="dangerbtn" id="reset-data">端末のデータを全部初期化する</button></p></section>' +
      '<button class="bigbtn" data-parentexit="1">こどもモードに もどる</button>' + footerHTML();
    var pes = document.getElementById("parent-exam-save");
    if (pes) pes.addEventListener("click", function () {
      var inp = document.getElementById("parent-exam-date");
      var v = inp && typeof inp.value === "string" ? inp.value : "";
      if (v) { save.examDate = v; persist(); alert("受検予定日を保存しました"); viewParent(); }
    });
    // セーブ引き継ぎコード (3.660) の操作
    var tex = document.getElementById("transfer-export");
    if (tex) tex.addEventListener("click", function () {
      var code = Core.makeTransferCode(storage);
      var out = document.getElementById("transfer-out");
      var ta = document.getElementById("transfer-code-out");
      if (!code) { alert("まだセーブがありません。少し遊んでから、もう一度お試しください。"); return; }
      if (ta) ta.value = code;
      if (out) out.style.display = "block";
      var msg = document.getElementById("transfer-copy-msg");
      if (msg) msg.textContent = "";
    });
    var tcp = document.getElementById("transfer-copy");
    if (tcp) tcp.addEventListener("click", function () {
      var ta = document.getElementById("transfer-code-out");
      var msg = document.getElementById("transfer-copy-msg");
      if (!ta || !ta.value) return;
      ta.select();
      var done = false;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(ta.value).then(function () { if (msg) msg.textContent = "コピーしました"; }, function () { if (msg) msg.textContent = "コピーできませんでした（長押しで選んでコピーしてください）"; });
        done = true;
      }
      if (!done) {
        try { document.execCommand("copy"); if (msg) msg.textContent = "コピーしました"; }
        catch (e) { if (msg) msg.textContent = "コピーできませんでした（長押しで選んでコピーしてください）"; }
      }
    });
    var tch = document.getElementById("transfer-check");
    if (tch) tch.addEventListener("click", function () {
      var inp = document.getElementById("transfer-code-in");
      var prev = document.getElementById("transfer-preview");
      if (!inp || !prev) return;
      var r = Core.parseTransferCode(inp.value || "");
      if (!r.ok) {
        prev.innerHTML = '<p class="warn">⚠️ ' + esc(r.error) + '（今のセーブはそのまま残っています）</p>';
        return;
      }
      var names = r.info.profiles.map(function (p) { return esc(p.name); }).join("、");
      var at = "不明";
      if (r.info.exportedAt) {
        var expD = new Date(r.info.exportedAt);
        at = isNaN(expD.getTime()) ? esc(r.info.exportedAt.slice(0, 10)) : esc(Core.todayStr(expD));
      }
      prev.innerHTML = '<p>このコードの中身：</p>' +
        '<p>プレイヤー：<b>' + names + '</b>（' + r.info.profiles.length + '人）／ コードを出した日：<b>' + at + '</b>' + (r.info.premium ? '／ プレミアム：あり' : '／ プレミアム：なし') + '</p>' +
        '<p class="warn">⚠️ 「上書きして戻す」を押すと、今この端末にあるセーブは消えて、このコードの内容に置き換わります。元には戻せません。</p>' +
        '<p><button class="dangerbtn" id="transfer-apply">上書きして戻す</button></p>';
      var tap = document.getElementById("transfer-apply");
      if (tap) tap.addEventListener("click", function () {
        var a = Core.applyTransferCode(storage, inp.value || "");
        if (!a.ok) { alert("戻せませんでした：" + a.error + "（今のセーブはそのまま残っています）"); return; }
        save = Core.loadSave(storage); // 入れ替えたセーブを読み直す
        alert("セーブを戻しました（" + a.info.profiles.map(function (p) { return p.name; }).join("、") + "）。ホームに戻ります。");
        viewParent();
      });
    });
    var plt = document.getElementById("playlog-toggle");
    if (plt) plt.addEventListener("click", function () {
      if (window.MojiStats && window.MojiStats.setPlayLogConsent) {
        window.MojiStats.setPlayLogConsent(storage, !playlogOn);
      }
      viewParent();
    });
    var cag = document.getElementById("cloud-agree");
    if (cag) cag.addEventListener("click", function () {
      if (window.MojiStats) window.MojiStats.setTerms(storage, true);
      viewParent();
    });
    var cps = document.getElementById("cloud-pin-set");
    if (cps) cps.addEventListener("click", function () {
      var pin = (document.getElementById("cloud-pin-in").value || "").trim();
      if (!/^[0-9]{4,8}$/.test(pin)) { alert("暗証番号は数字4〜8桁で入力してください"); return; }
      if (window.MojiStats) {
        window.MojiStats.setCloudPin(storage, pin);
        var aid = Core.ensureAnonId ? Core.ensureAnonId(save) : "";
        persist();
        window.MojiStats.backupSave(storage, aid, storage.getItem(Core.SAVE_KEY) || "", Core.APP_VERSION).then(function (ok) {
          alert(ok ? "暗証番号を設定し、バックアップを送りました" : "暗証番号を設定しました（バックアップ送信は次回クエスト終了時に行われます）");
          viewParent();
        });
      }
    });
    var crt = document.getElementById("cloud-restore");
    if (crt) crt.addEventListener("click", function () {
      var rid = (document.getElementById("cloud-restore-id").value || "").trim();
      var rpin = (document.getElementById("cloud-restore-pin").value || "").trim();
      if (!rid || !rpin || !window.MojiStats) { alert("IDと暗証番号を入力してください"); return; }
      window.MojiStats.restoreSave(rid, rpin).then(function (json) {
        if (!json) { alert("復旧できませんでした。IDと暗証番号を確認してください（今のセーブはそのまま残っています）"); return; }
        var parsed = null;
        try { parsed = JSON.parse(json); } catch (e) { parsed = null; }
        if (!parsed || (!parsed.profiles && !parsed.player)) { alert("バックアップの中身が壊れていました（今のセーブはそのまま残っています）"); return; }
        if (!confirm("今この端末にあるセーブを上書きして復旧します。よろしいですか？")) return;
        storage.setItem(Core.SAVE_KEY, json);
        save = Core.loadSave(storage);
        alert("復旧しました。ホームに戻ります。");
        viewHome(0);
      });
    });
    var cdel = document.getElementById("cloud-delete");
    if (cdel) cdel.addEventListener("click", function () {
      var aid = (typeof save.anonId === "string" && save.anonId) ? save.anonId : "";
      if (!aid || !window.MojiStats) { alert("IDがまだ発行されていません"); return; }
      if (!confirm("サーバーのバックアップを消します。端末内のセーブは消えません。よろしいですか？")) return;
      window.MojiStats.deleteCloudSave(storage, aid).then(function (ok) {
        alert(ok ? "バックアップを消しました" : "消せませんでした（通信を確認してください）");
        viewParent();
      });
    });
    var rkt = document.getElementById("ranking-toggle");
    if (rkt) rkt.addEventListener("click", function () {
      if (window.MojiStats && window.MojiStats.setRankingConsent) {
        window.MojiStats.setRankingConsent(storage, !rankingOn);
        if (!rankingOn) maybeSubmitRanking();
        else if (window.MojiStats.withdrawRanking && save.anonId) {
          window.MojiStats.withdrawRanking(storage, save.anonId);
        }
      }
      viewParent();
    });
    // 週次レポート送信先 (保存・削除)。端末ローカルのみ、通信なし
    ["self", "parent1", "parent2"].forEach(function (role) {
      var saveBtn = document.querySelector && document.querySelector('[data-weekly-save="' + role + '"]');
      if (saveBtn) saveBtn.addEventListener("click", function () {
        var inp = document.getElementById("weekly-" + role);
        var v = inp ? (inp.value || "").trim() : "";
        if (!window.MojiStats || !window.MojiStats.setWeeklyRecipient) return;
        var r = window.MojiStats.setWeeklyRecipient(storage, role, v);
        if (!r.ok) { alert(r.error); return; }
        alert(v ? "送信先を保存しました" : "送信先を削除しました");
        viewParent();
      });
      var clearBtn = document.querySelector && document.querySelector('[data-weekly-clear="' + role + '"]');
      if (clearBtn) clearBtn.addEventListener("click", function () {
        if (!confirm("この送信先を削除しますか？")) return;
        if (window.MojiStats && window.MojiStats.clearWeeklyRecipient) {
          window.MojiStats.clearWeeklyRecipient(storage, role);
        }
        viewParent();
      });
    });
    var wca = document.getElementById("weekly-clear-all");
    if (wca) wca.addEventListener("click", function () {
      if (!confirm("週次レポートの送信先をすべて削除しますか？")) return;
      if (window.MojiStats && window.MojiStats.clearWeeklyRecipients) {
        window.MojiStats.clearWeeklyRecipients(storage);
      }
      viewParent();
    });
    // データの初期化 (3.660, P3-2): 設定画面から移した。確認2段のまま
    var rp = document.getElementById("reset-profile");
    if (rp) rp.addEventListener("click", function () {
      var nm = Core.playerName(save);
      if (!confirm(nm + " さんのデータを初期化しますか？ このプレイヤーの進み具合がすべて消えます。（他のプレイヤーは消えません）")) return;
      if (!confirm("本当に消しますか？ 元には戻せません。")) return;
      var fresh = Core.defaultSave();
      fresh.profileMeta = save.profileMeta; // コンテナ情報 (他のプレイヤー・アクティブ位置) は引き継ぐ
      fresh.premium = save.premium;
      save = fresh;
      persist(); ensureTodayQuests(); applyThemeBand(); viewName(0);
    });
    var rd = document.getElementById("reset-data");
    if (rd) rd.addEventListener("click", function () {
      if (confirm("本当にデータを初期化しますか？ 進捗がすべて消えます。")) {
        storage.removeItem(Core.SAVE_KEY);
        save = Core.defaultSave(); persist(); ensureTodayQuests(); applyThemeBand(); viewName(0);
      }
    });
  }

  /* ---------- 報告カード (3.550: 計算ゲートなしで保護者に見せる結果カード) ---------- */
  function viewReportCard() {
    var card = Core.reportCardData(save);
    var offer = Core.nextGradeOffer(save, today);
    if (!card) {
      app.innerHTML = '<h1 class="ptitle">📋 報告カード</h1>' +
        '<section class="panel"><p>まだ模試・模擬の結果がありません。テストを受けると、ここに結果のカードが表示されます。</p>' +
        '<button class="bigbtn" data-goback="1">ホームへ もどる</button></section>' + footerHTML();
      return;
    }
    var weakRows = card.fields.filter(function (f) { return f.total > 0 && f.rate < 1; }).slice(0, 3).map(function (f) {
      return '<div>' + esc(f.name) + '：正解率 ' + Math.round(f.rate * 100) + '%（' + f.score + ' / ' + f.max + '点）</div>';
    }).join("");
    var days = Core.diffDays(today, save.examDate);
    app.innerHTML = '<h1 class="ptitle">📋 報告カード</h1>' +
      '<section class="panel reportcard">' +
      '<p>' + esc(Core.playerName(save)) + ' さんの学習結果です。</p>' +
      '<div>対象級：' + esc(card.gradeName) + '　／　テストの種類：' + esc(card.kindLabel) + '　／　実施日：' + esc(card.date) + '（' + card.count + '問）</div>' +
      '<div class="examscore"><b>' + card.total + '</b> / ' + card.maxScore + '点</div>' +
      (card.pass
        ? '<p class="judge">合格の目安（' + card.passLine + '点）に到達しています。この調子で本番に臨みましょう。</p>'
        : '<p class="judge">合格の目安（' + card.passLine + '点）まで、あと <b>' + card.gap + '点</b> です。苦手な分野を少しずつ埋めていけば届きます。</p>') +
      '<h3>苦手な分野</h3>' + (weakRows || '<p>全分野よくできています。</p>') +
      '<h3>本番まで</h3><p>受検予定日：' + esc(save.examDate) + (save.examDone || days < 0 ? '（本番は終了しました）' : days === 0 ? '（本番は今日です）' : '（あと ' + days + ' 日）') + '</p>' +
      (offer
        ? '<h3>次の級のご案内</h3><p>次の目標は ' + esc(offer.gradeName) + ' です。' + esc(offer.gradeName) + 'の級別パスは通常 ' + offer.price + '円のところ、次級応援の20%オフで <b>' + offer.offPrice + '円</b> でご案内します（販売開始後にこの画面から手続きできます）。</p>'
        : '') +
      '<p class="note">※ この点数は目安です。画面で答えるテストは、本番（紙に手書きするテスト）より少し甘めに出やすい傾向があります。本番前は紙に書く練習もおすすめです。</p>' +
      '<p class="note">このカードは、この端末の中だけで作られています（外部には送信されません）。</p>' +
      '<button class="bigbtn" data-parentgate="1">おうちの人モードへ</button> ' +
      '<button class="rankbtn" data-goback="1">ホームへ</button></section>' + footerHTML();
  }

  /* ---------- 復習プリント (3.540: おうちの人モードから印刷する A4 学習プリント) ----------
     苦手漢字 (Core.weakKanjiForPrint) から、問題のページ (読み + 書き取り) と
     答えのページを分けて作る。印刷時は @media print でボタン類を隠し、答えは改ページする */
  function printPromptReading(e) {
    if (e.kun) return String(e.kun).split("・")[0];
    if (e.on) return String(e.on).split("・")[0].replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });
    return "";
  }
  function viewPrintSheet() {
    var items = Core.weakKanjiForPrint(save, today, 10);
    var gname = GRADE_LABELS[currentKankenGrade()] || "六級";
    if (!items.length) {
      app.innerHTML = '<h1 class="ptitle">🖨 復習プリント</h1>' +
        '<section class="panel"><p>まだ間違えた記録がありません。クエストで遊ぶと、苦手な漢字がここに集まって、プリントを作れるようになります。</p>' +
        '<button class="bigbtn" data-parentgate="1">おうちの人モードへ もどる</button></section>';
      return;
    }
    var rows = items.map(function (it) { return { it: it, e: entryOf(it.kanji) }; }).filter(function (r) { return !!r.e; });
    var readQ = rows.map(function (r, i) {
      return '<li><span class="ps-num">' + (i + 1) + '.</span><span class="ps-kanji">' + esc(r.it.kanji) + '</span><span class="ps-blank"></span></li>';
    }).join("");
    var writeQ = rows.map(function (r, i) {
      return '<li><span class="ps-num">' + (i + 1) + '.</span><span class="ps-prompt">よみ：' + esc(printPromptReading(r.e)) + '（部首：' + esc(Core.radicalName(r.e)) + '）</span><span class="ps-box"></span></li>';
    }).join("");
    var answers = rows.map(function (r, i) {
      var reads = [];
      if (r.e.on) reads.push("音：" + r.e.on);
      if (r.e.kun) reads.push("訓：" + r.e.kun);
      return '<div class="ps-ansrow"><span class="ps-num">' + (i + 1) + '.</span><span class="ps-kanji">' + esc(r.it.kanji) + '</span><span class="ps-reads">' + esc(reads.join("　")) + '</span></div>';
    }).join("");
    app.innerHTML =
      '<div class="noprint"><button class="rankbtn" data-parentgate="1">← おうちの人モードへ もどる</button></div>' +
      '<div class="printsheet">' +
      '<div class="ps-head"><h1>もじのくに ふくしゅうプリント</h1>' +
      '<p>なまえ：' + esc(Core.playerName(save)) + '　／　' + gname + '　／　' + esc(today) + '</p></div>' +
      '<h2>もんだい１：よみかたを かこう</h2><ol class="ps-list">' + readQ + '</ol>' +
      '<h2>もんだい２：かんじを かこう</h2><ol class="ps-list">' + writeQ + '</ol>' +
      '<div class="print-answers"><h2>こたえ</h2>' + answers +
      '<p class="ps-note">読みは一例です。辞書や図鑑で見た読み方とちがうときは、おうちの人と確認してください。</p></div>' +
      '</div>' +
      '<div class="noprint ps-actions"><button class="bigbtn" data-print="1">🖨 印刷する</button>' +
      '<p class="note">問題のページと答えのページに分かれて印刷されます（答えは2枚目以降）。</p></div>';
  }

  /* ================= シンプルモード (全級プレハブ・未公開の下ごしらえ) =================
     管理者設定 simpleMode が ON のときだけ入口が出る (既定OFF＝本番の見え方は不変)。
     装飾なしの最小UIで、その級の漢字データから自動生成した10問を出すだけの独立した練習。
     回答はセーブ・SRS・図鑑・報酬に一切書き込まない (状態はメモリ上だけ) */
  var simpleSession = null; // { gradeId, questions, idx, picked, correct }
  function simpleEntryHTML() {
    if (!adminOn("simpleMode")) return ""; // フラグOFFなら入口自体を出さない
    if (!simpleGradeIds().length) return ""; // 未実装の小学生級が無くなったら入口も畳む (3.643で全級本実装)
    return '<section class="panel"><h2>シンプルモード（れんしゅう）</h2>' +
      '<p>まだ できていない級を、クイズだけで さきに れんしゅうできるよ。</p>' +
      '<button class="bigbtn" data-simple="1">シンプルモードを ひらく</button></section>';
  }
  /* シンプルモードで出す級: 本実装がまだの小学生級 (十級〜七級) だけ。
     本実装された級は冒険モード側で遊べるので、ここには出さない */
  function simpleGradeIds() {
    return Core.GRADE_REGISTRY.filter(function (g) {
      return g.schoolYear && g.schoolYear <= 4 && IMPLEMENTED_GRADES.indexOf(+g.id) < 0;
    }).map(function (g) { return g.id; });
  }
  function viewSimpleGrades() {
    if (!adminOn("simpleMode")) { viewHome(0); return; }
    simpleSession = null;
    var ids = simpleGradeIds();
    var rows = Core.GRADE_REGISTRY.filter(function (g) { return ids.indexOf(g.id) >= 0; }).map(function (g) {
      if (Core.gradeSimpleAvailable(KANJI_DATA, g.id)) {
        return '<p><button class="rankbtn" data-simple-grade="' + g.id + '">' + esc(g.label) + '</button></p>';
      }
      return '<p>' + esc(g.label) + '（じゅんびちゅう）</p>';
    }).join("");
    app.innerHTML = '<h1 class="ptitle">シンプルモード</h1>' +
      '<section class="panel"><p>れんしゅうする級を えらんでね。データが そろっている級だけ えらべるよ。</p>' + rows + '</section>' +
      '<button class="bigbtn" data-goback="1">ホームへ もどる</button>';
  }
  function startSimple(gradeId) {
    if (!adminOn("simpleMode")) { viewHome(0); return; }
    if (simpleGradeIds().indexOf(String(gradeId)) < 0) { viewSimpleGrades(); return; } // 本実装済みの級は冒険モードへ
    var qs = Core.buildSimpleSet(KANJI_DATA, gradeId, Core.SIMPLE_QUESTION_COUNT, Math.random);
    if (!qs.length) { viewSimpleGrades(); return; }
    simpleSession = { gradeId: String(gradeId), questions: qs, idx: 0, picked: null, correct: 0 };
    viewSimplePlay();
  }
  function viewSimplePlay() {
    if (!simpleSession) { viewSimpleGrades(); return; }
    var s = simpleSession, q = s.questions[s.idx];
    var head = '<h1 class="ptitle">' + esc((Core.gradeRegistryEntry(s.gradeId) || {}).label || "") + ' シンプルモード</h1>' +
      '<p>' + (s.idx + 1) + ' / ' + s.questions.length + ' 問目</p>';
    var body;
    if (s.picked === null) {
      body = '<p class="qtext">' + esc(q.question) + '</p><div class="choices">' +
        q.choices.map(function (c) { return '<button class="choicebtn" data-simple-choice="' + esc(c) + '">' + esc(c) + '</button>'; }).join("") + '</div>';
    } else {
      var good = s.picked === q.answer;
      body = '<p class="qtext">' + esc(q.question) + '</p>' +
        '<p>' + (good ? '⭕ せいかい！' : '❌ ざんねん。こたえは「' + esc(q.answer) + '」だよ') + '</p>' +
        '<p class="note">' + esc(q.explanation || "") + '</p>' +
        '<button class="bigbtn" data-simple-next="1">' + (s.idx + 1 >= s.questions.length ? 'けっかを みる' : 'つぎへ') + '</button>';
    }
    app.innerHTML = head + '<section class="panel">' + body + '</section>' +
      '<button class="rankbtn" data-simple="1">級を えらび直す</button>';
  }
  function viewSimpleResult() {
    if (!simpleSession) { viewSimpleGrades(); return; }
    var s = simpleSession;
    app.innerHTML = '<h1 class="ptitle">けっか</h1>' +
      '<section class="panel"><p>' + s.questions.length + '問中 <b>' + s.correct + '問</b> せいかいしたよ！</p>' +
      '<p class="note">シンプルモードは れんしゅう専用だから、図鑑や ごほうびには 記録されないよ。</p></section>' +
      '<button class="bigbtn" data-simple-grade="' + esc(s.gradeId) + '">もう一回</button> ' +
      '<button class="rankbtn" data-simple="1">級を えらぶ</button> ' +
      '<button class="rankbtn" data-goback="1">ホームへ もどる</button>';
    simpleSession = null;
  }

  /* ---------- 管理者設定ページ (隠し入口 + 少し強めの計算ゲート) ---------- */
  function viewAdmin() {
    if (!adminUnlocked) { showGate("admin"); return; }
    var rows = Core.FEATURE_DEFS.map(function (f) {
      return '<div class="adminrow"><label><input type="checkbox" id="adm-f-' + f.id + '"' + (adminSettings.features[f.id] ? " checked" : "") + '> ' + esc(f.label) + '</label><p class="note">' + esc(f.note) + '</p></div>';
    }).join("");
    app.innerHTML = '<h1 class="ptitle">⚙ 管理者設定</h1>' +
      '<section class="panel"><h2>プレミアムゲート</h2>' +
      '<label><input type="checkbox" id="adm-premium"' + (adminSettings.premiumEnforced ? " checked" : "") + '> プレミアムゲートを有効にする</label>' +
      '<p class="note">ONにすると、未購入の端末ではプレミアム対象機能（2人目以降のプロフィール／無料体験を超えた模試／シリアスモード）がロックされます。既定はOFF（全開放）。現在の状態：ゲート ' + (adminSettings.premiumEnforced ? "ON" : "OFF") + ' ／ この端末は ' + (Core.premiumLocked(save, adminSettings) ? "ロック中" : "全開放") + ' ／ プレミアム購入：' + (Core.isPremium(save) ? "済み" : "未") + '</p></section>' +
      '<section class="panel"><h2>機能の表示・有効化</h2>' + rows +
      '<p class="note">チェックを外した機能は、画面に入口自体が出なくなります。設定はこの端末の中だけに保存され、変更は即時反映されます。</p></section>' +
      '<button class="bigbtn" data-goback="1">もどる</button>';
    document.getElementById("adm-premium").addEventListener("change", function (ev) {
      adminSettings.premiumEnforced = !!ev.target.checked;
      storeAdmin();
      viewAdmin();
    });
    Core.FEATURE_DEFS.forEach(function (f) {
      var el = document.getElementById("adm-f-" + f.id);
      if (el) el.addEventListener("change", function (ev) {
        adminSettings.features[f.id] = !!ev.target.checked;
        storeAdmin();
        viewAdmin();
      });
    });
  }

  /* ---------- 模試 (こどもモードの模試。本格的なシリアスモードは第2波) ---------- */
  function buildExamSet() {
    var grade = currentKankenGrade();
    var perField = Core.EXAM_PER_FIELD[grade] || 5;
    var used = {}, usedText = {}, out = [];
    fieldsForGrade().forEach(function (f) {
      var picked = [];
      function take(q) {
        if (!q || used[q.id]) return;
        var key = q.question + "|" + q.answer;
        if (usedText[key]) return;
        used[q.id] = true; usedText[key] = true; picked.push(q);
      }
      shuffle(questionsForGrade().filter(function (q) { return q.field === f; })).forEach(function (q) { if (picked.length < perField) take(q); });
      if (picked.length < perField) {
        autoForField(f, "中", used).forEach(function (q) { if (picked.length < perField) take(q); });
      }
      picked.sort(function (a, b) { return (DIFF_RANK[a.difficulty] || 2) - (DIFF_RANK[b.difficulty] || 2); });
      out = out.concat(picked);
    });
    return out;
  }
  /* ---------- 直前モード (本番前の重点周回 + 60分模試への導線) ----------
     重点周回は通常クエストとして遊ぶので、回答はSRS・図鑑・報酬に通常どおり記録され、
     間違えた漢字は翌日に再登場する。書き取りは「あとで書く」保留もそのまま使える
     (隠し強敵・色違いは出さないので保留ボタンが必ず出る)。
     60分通し模試は既存の模試 (data-examstart) と本番の練習 (data-serious) へつなぐ。
     課金導線は入れない。六級・五級だけ (模試の配点設定がある級) に入口を出す */
  function finalModeAvailable() {
    return adminOn("finalMode") && (currentKankenGrade() === 6 || currentKankenGrade() === 5);
  }
  function finalDaysText(days) {
    if (days === null) return "ほんばんの日は まだ決まってないよ";
    if (days > 0) return "ほんばんまで あと <b>" + days + "</b> 日";
    if (days === 0) return "ほんばんは 今日だよ！がんばろう！";
    return "ほんばんは 終わったよ。おつかれさま！";
  }
  function finalPanelHTML() {
    if (!finalModeAvailable()) return "";
    var sum = Core.finalExamSummary(save, today);
    var st = Core.finalModeState(save);
    var html = '<section class="panel finalpanel"><h2>🔥 直前モード</h2>' +
      '<p>' + finalDaysText(sum.daysLeft) + '（ほんばん ' + examMonthDay(save.examDate) + '）</p>' +
      '<p class="note">書き取り・音訓・同音同訓を 多めに回す 重点クエストと、60分の通し模試だよ。</p>';
    if (st.runs > 0) html += '<p>重点周回 <b>' + st.runs + '</b> 回（正解 ' + st.totalCorrect + ' / ' + st.totalQuestions + ' 問）</p>';
    if (sum.latest) {
      html += '<p>さいきんの模試：<b>' + sum.latest.total + ' / ' + sum.latest.maxScore + '点</b>（ごうかくの めやす ' +
        sum.latest.passLine + '点' + (sum.latest.pass ? '・めやす以上！🎉' : 'まで あと ' + sum.latest.gap + '点') + '）</p>';
    }
    return html + '<button class="bigbtn" data-final="1">直前モードへ</button></section>';
  }
  /* ---------- 漢検タウン (まなびの星) へのリンクカード (3.740) ----------
     入口・遊び側の漢検タウンと、詳細版のもじのくにを強固に結ぶ。
     記録の共有は既存の #import= 取り込み (save.townImport) のまま。
     セーブ形式は変えず、取り込み履歴があれば件数と日付だけ表示する */
  function townLinkPanelHTML() {
    var ti = (save.townImport && typeof save.townImport === "object") ? save.townImport : null;
    var count = ti && Array.isArray(ti.events) ? ti.events.length : 0;
    var html = '<section class="panel townlink"><h2>🏘 漢検タウン（まなびの星）</h2>' +
      (account ? '<p>🌟 まなびの星の なまえ：<b>' + esc(account.name) + '</b> さん</p>' : "") +
      '<p>漢検タウンで あそんだら、タウンの「もじのくにへ 記録を 持っていく」ボタンで、記録を ここへ 持ってこられるよ。</p>' +
      '<p class="note">ここ「もじのくに」は 詳細版だよ。模試や 復習で しっかり 力をつけよう！</p>';
    if (ti && (count > 0 || ti.importedAt)) {
      html += '<p>✅ タウンから 記録を 取り込んだよ（' + count + '件' +
        (ti.importedAt ? '・' + esc(String(ti.importedAt).replace(/-/g, "/")) : "") + '）</p>';
    }
    return html + '<a class="bigbtn" href="https://manabi-town.pages.dev/kanken/">漢検タウン（まなびの星）へ</a></section>';
  }
  function buildFinalQuest() {
    return Core.selectFinalQuestions(save, questionsForGrade(), {
      count: Core.FINAL_QUESTION_COUNT, today: today, rng: Math.random
    });
  }
  function startFinalQuest() {
    var qs = buildFinalQuest();
    if (!qs.length) { alert("問題が足りないみたいです"); return; }
    trackEvent("final_start", { grade: currentKankenGrade(), count: qs.length });
    startQuest(qs, {
      label: "🔥 直前モード 重点周回", field: "書き取り", final: true,
      rates: { shiny: 0, secret: 0 } // 保留ボタンを常に出すため、隠し強敵・色違いは出さない
    });
  }
  function viewFinalMode() {
    if (!finalModeAvailable()) { viewHome(0); return; }
    var sum = Core.finalExamSummary(save, today);
    var st = Core.finalModeState(save);
    var gname = currentKankenGrade() === 5 ? "五級" : "六級";
    var deferredCount = (save.deferredWrites || []).length;
    var fieldBars = "";
    if (sum.latest) {
      var flist = sum.latest.grade === 5 ? FIELDS5 : FIELDS6;
      fieldBars = '<h3>さいきんの模試の 分野ごとの点数</h3>' + flist.map(function (f) {
        var fd = sum.latest.fields[f];
        if (!fd) return "";
        var pct = fd.max ? Math.round(fd.score / fd.max * 100) : 0;
        return '<div class="examfrow"><span class="examfname">' + esc(f) + '</span>' +
          '<span class="exambar"><span style="width:' + pct + '%"></span></span>' +
          '<span class="examfscore">' + fd.score + ' / ' + fd.max + '点（○ ' + fd.correct + ' / ' + fd.total + '問）</span></div>';
      }).join("") +
        (sum.latest.weakest ? '<p>苦手かも：<b>' + esc(sum.latest.weakest) + '</b>分野 ― 重点周回で 練習しよう。</p>' : "");
    }
    var examChk = Core.canStartExam(save, adminSettings);
    var examCurrent = Core.examState(save).current;
    app.innerHTML = '<h1 class="ptitle">🔥 直前モード（' + gname + '）</h1>' +
      '<section class="panel finalpanel">' +
      '<p class="countdown">' + finalDaysText(sum.daysLeft) + '（ほんばん ' + examMonthDay(save.examDate) + '）</p>' +
      '<h2>① 重点周回（' + Core.FINAL_QUESTION_COUNT + '問）</h2>' +
      '<p>本番は 手で書く漢字が 点数の 半分くらい。だから <b>書き取り・音訓・同音同訓</b> を 多めに出すよ。</p>' +
      '<p class="note">まちがえた漢字は、あした また出てくるよ（くり返しが 力になる）。紙がないときは「あとで書く」で 保留できるよ' +
      (deferredCount ? '（いま保留 ' + deferredCount + ' 件。ふくしゅう画面で 書けるよ）' : '') + '。</p>' +
      (st.runs > 0 ? '<p>これまで <b>' + st.runs + '</b> 回（正解 ' + st.totalCorrect + ' / ' + st.totalQuestions + ' 問）</p>' : '') +
      '<button class="bigbtn" data-final-start="1">重点周回を はじめる</button>' +
      '</section>' +
      '<section class="panel exampanel"><h2>② 60分 通し模試</h2>' +
      '<p>本番みたいに 60分で とくテストだよ。' + sum.maxScore + '点満点で、ごうかくの めやすは <b>' + sum.passLine + '点</b>（70%くらい）。</p>' +
      (sum.latest
        ? '<p>さいきんの模試：<b>' + sum.latest.total + ' / ' + sum.latest.maxScore + '点</b>（' + esc(sum.latest.date) + '）' +
          (sum.latest.pass ? ' 🎉 めやすのライン以上！' : ' めやすまで あと <b>' + sum.latest.gap + '</b> 点') + '</p>' + fieldBars
        : '<p class="note">まだ模試の記録がないよ。まず1回、通しで受けてみよう。</p>') +
      (examCurrent
        ? '<button class="bigbtn" data-examresume="1">模試の つづきをする</button> '
        : (examChk.allowed
          ? '<button class="bigbtn" data-examstart="1">60分模試を はじめる</button> '
          : '<p class="note">模試の無料分は おわりだよ。本番の練習からも 通し模試が受けられるよ。</p>')) +
      '<button class="rankbtn" data-serious="1">本番の練習（お試し・ガチ）へ</button>' +
      '<p class="note">※ 点数は めやすだよ。本番は紙に手書きするテストだから、画面の模試より 少し厳しくなるよ。</p>' +
      '</section>' +
      '<button class="rankbtn" data-goback="1">ホームへ もどる</button>' +
      footerHTML() + nav("home");
    bindNav();
  }
  function examPanelHTML() {
    if (!adminOn("exam")) return ""; // 管理者設定でOFFなら入口自体を出さない
    // 模試・シリアスは六級・五級だけの設定 (SERIOUS_* が級別にある)。他の級では入口を出さない
    if (currentKankenGrade() !== 6 && currentKankenGrade() !== 5) return "";
    var ex = Core.examState(save);
    var g = currentKankenGrade();
    var gname = g === 5 ? "五級" : "六級";
    var html = '<section class="panel exampanel"><h2>📝 模試（' + gname + '・本番テスト）</h2>';
    if (ex.current) {
      html += '<p>模試のつづきがあるよ（' + ex.current.items.length + '問中 ' + ex.current.idx + '問おわり）。</p>' +
        '<button class="bigbtn" data-examresume="1">つづきをする</button> ' +
        '<button class="rankbtn" data-examabandon="1">やめる（この模試は消える）</button>';
    } else {
      var latest = Core.latestExam(save);
      if (latest) html += '<p>前回の模試：<b>' + latest.total + ' / ' + latest.maxScore + '点</b>（' + (latest.pass ? '🎉 めやすのライン以上' : 'めやすのライン ' + latest.passLine + '点') + '・' + esc(latest.date) + '）</p>';
      var chk = Core.canStartExam(save, adminSettings);
      if (chk.allowed) {
        html += '<p class="note">本番みたいに、分野ごとの問題を60分でとくテストだよ。200点満点で、ごうかくの めやすは ' + Math.round(Core.EXAM_MAX_SCORE * Core.EXAM_PASS_RATE) + '点（70%）くらい。</p>' +
          '<button class="bigbtn" data-examstart="1">模試をはじめる</button>';
      } else {
        html += '<p>🔒 無料の模試はおわり。つづきはプレミアムでひらけるよ。</p>' +
          '<button class="bigbtn" data-parentgate="1">おうちの人モードで くわしく</button>';
      }
    }
    return html + '</section>';
  }
  function viewExamPlay() {
    var ex = Core.examState(save);
    var cur = ex.current;
    if (!cur) { viewHome(0); return; }
    if (Core.examRemainingSec(save, Date.now()) <= 0) { finishExamFlow(); return; } // 時間切れは自動で採点する
    if (examPhaseIdx !== cur.idx) { examPhase = "ask"; examPhaseIdx = cur.idx; }
    var item = cur.items[cur.idx];
    var q = item.q;
    var total = cur.items.length;
    var remain = Core.examRemainingSec(save, Date.now());
    var mm = Math.floor(remain / 60), ss = ("0" + (remain % 60)).slice(-2);
    var head = '<div class="qhead"><span>模試 ' + (cur.idx + 1) + ' / ' + total + '問</span><span>⏱ のこり ' + mm + ':' + ss + '</span></div>' +
      '<div class="examprog"><span style="width:' + Math.floor(cur.idx / total * 100) + '%"></span></div>' +
      '<p class="qfield">' + esc(q.field) + '分野</p>';
    var body = "";
    if (q.type === "write") {
      if (examPhase === "ask") {
        body = '<p class="qtext">' + esc(q.question) + '</p>' +
          '<p class="qhint">紙やノートに書いてみよう。書けたらボタンを押してね。</p>' +
          '<button class="bigbtn" id="exam-wrote">かきおわった</button>';
      } else {
        var strokes = q.targetKanji.map(function (k) { var en = entryOf(k); return en && en.st ? k + "：" + en.st + "画" : null; }).filter(Boolean).join("　");
        body = '<p class="qtext">' + esc(q.question) + '</p>' +
          '<div class="otehon">' + furiHTML(q.answerKanji, q.reading) + '</div>' +
          '<p>読み：' + esc(q.reading) + (strokes ? '　／　' + esc(strokes) : '') + '</p>' +
          '<p>自分で採点してね（○=かけた ／ △=だいたい ／ ×=かけなかった）。</p>' +
          '<div class="scorebtns">' +
          '<button class="scorebtn ok" data-examscore="○">○ かけた</button>' +
          '<button class="scorebtn mid" data-examscore="△">△ だいたい</button>' +
          '<button class="scorebtn ng" data-examscore="×">× かけなかった</button></div>';
      }
    } else {
      // 選択肢は問題ごとにシャッフルして item にメモ化する (再描画で順序が変わらない。3.592)
      // ※データ側は choices[0]=正解 の convention のため、そのまま出すと「全部1番」で高得点になる
      var examChoices = item.shuffledChoices || (item.shuffledChoices = shuffle(q.choices || []));
      body = '<p class="qtext">' + esc(q.question) + '</p><div class="choices">' +
        examChoices.map(function (c) { return '<button class="choicebtn" data-examchoice="' + esc(c) + '">' + esc(c) + '</button>'; }).join("") + '</div>';
    }
    app.innerHTML = '<section class="panel examplay">' + head + body +
      '<p class="note">模試の途中でもホームにもどれるよ（記録は残って、つづきから再開できます）。</p>' +
      '<button class="rankbtn" data-examquit="1">中断してホームへ</button></section>' + nav("home");
    var w = document.getElementById("exam-wrote");
    if (w) w.addEventListener("click", function () { examPhase = "score"; viewExamPlay(); });
  }
  function finishExamFlow() {
    var rec = Core.finishExam(save, today);
    persist();
    if (rec) {
      trackEvent("exam_finish", { grade: rec.grade, score: rec.total, pass: rec.pass ? 1 : 0 });
      recordPlayLog("exam", rec.grade, null, null, rec.total);
    }
    viewExamResult(rec);
  }
  function viewExamResult(rec) {
    if (!rec) { viewHome(0); return; }
    var gname = rec.grade === 5 ? "五級" : "六級";
    var flist = rec.grade === 5 ? FIELDS5 : FIELDS6;
    var bars = flist.map(function (f) {
      var fd = rec.fields[f];
      if (!fd) return "";
      var pct = fd.max ? Math.round(fd.score / fd.max * 100) : 0;
      return '<div class="examfrow"><span class="examfname">' + esc(f) + '</span>' +
        '<span class="exambar"><span style="width:' + pct + '%"></span></span>' +
        '<span class="examfscore">' + fd.score + ' / ' + fd.max + '点（○ ' + fd.correct + ' / ' + fd.total + '問）</span></div>';
    }).join("");
    app.innerHTML = '<h1 class="ptitle">📝 模試の結果（' + gname + '）</h1>' +
      '<section class="panel examresult">' +
      '<div class="examscore"><b>' + rec.total + '</b> / ' + rec.maxScore + '点</div>' +
      (rec.pass
        ? '<p class="judge">🎉 ごうかくの めやす（' + rec.passLine + '点）をこえたよ！この調子で本番もがんばろう。</p>'
        : '<p class="judge">ごうかくの めやす（' + rec.passLine + '点）まで、あと <b>' + (rec.passLine - rec.total) + '</b> 点。苦手な分野を練習すれば、まだまだ伸びるよ。</p>') +
      '<h3>分野ごとの点数</h3>' + bars +
      (rec.weakest ? '<p>苦手かも：<b>' + esc(rec.weakest) + '</b>分野 ― ふくしゅうで練習しよう。</p>' : '') +
      '<p class="note">※ この点数は めやすだよ。画面で答える模試は、本番（紙に手書きするテスト）より 少し甘めに 出やすいよ。本番の前は、紙に書く練習も しておこう。</p>' +
      '<p class="note">この結果は、この端末の中だけに保存されます（外には送られません）。</p>' +
      '<button class="bigbtn" data-goback="1">ホームへ</button> ' +
      '<button class="rankbtn" data-examreview="1">ふくしゅうする</button> ' +
      '<button class="rankbtn" data-reportcard="1">おうちの人に みせる</button></section>' + nav("home");
  }

  /* ================= シリアスモード (マネタイズ第2波) =================
     こどもモード (ゲーム) と同じ問題プール・学習データ (厨房) を使う系列店。
     画面は紙ノート風 (白ベース・装飾なし) で、モンスターやチョコは出ない。
     形態: 模擬 (短縮・無制限) / お試しフル模試 (級ごとチケット1枚) / ガチ (本番パス)。
     形式: 本番チャレンジ (60分タイマー) / 分割モード (大問ごとに中断・再開可)。
     回答は通常の学習履歴には混ぜない (Core 側で分離済み) */
  function seriousKanjis() { return entriesForGrade().map(function (e) { return e.k; }); }
  function seriousRate() { return Core.srsSettledRate(save, seriousKanjis()); }
  function seriousKindLabel(kind) { return kind === "trial" ? "お試しフル模試" : kind === "gachi" ? "ガチ（本番フル模試）" : "模擬（短縮版）"; }
  function stopSeriousTimer() {
    if (seriousTimer) { try { clearInterval(seriousTimer); } catch (e) { /* noop */ } seriousTimer = null; }
  }
  function startSeriousTimer() {
    stopSeriousTimer();
    if (typeof setInterval !== "function") return; // テスト環境等では動かさない (残り時間は描画のたびに計算する)
    seriousTimer = setInterval(function () {
      var el = document.getElementById("serious-timer");
      var cur = Core.seriousState(save).current;
      if (!el || !cur || cur.format !== "challenge") { stopSeriousTimer(); return; }
      var remain = Core.seriousRemainingSec(save, Date.now());
      if (remain === null) { stopSeriousTimer(); return; }
      if (remain <= 0) { stopSeriousTimer(); finishSeriousFlow(); return; }
      el.textContent = "⏱ のこり " + Math.floor(remain / 60) + ":" + ("0" + (remain % 60)).slice(-2);
    }, 1000);
  }

  /* ホームの入口パネル (管理者設定でOFFなら入口自体を出さない) */
  function seriousPanelHTML() {
    if (!adminOn("serious")) return "";
    var g = currentKankenGrade();
    var gname = g === 5 ? "五級" : "六級";
    var st = Core.seriousState(save);
    var html = '<section class="panel serious-entry"><h2>📓 本番の練習（短いテスト・' + gname + '）</h2>';
    if (st.current) {
      html += '<p>テストの つづきが あるよ（' + st.current.items.length + '問中 ' + st.current.idx + '問おわり）。</p>';
    } else {
      html += '<p class="note">紙のノートみたいな画面で、本番みたいにテストするモードだよ。モンスターは出ない、集中する場所。</p>';
      var ticket = Core.seriousTicketLeft(save, g);
      if (ticket > 0) html += '<p><span class="ticketbadge">🎫 無料チケット ' + ticket + '枚あり</span> お試しフル模試が 受けられるよ。</p>';
    }
    return html + '<button class="bigbtn" data-serious="1">本番の練習へ</button></section>';
  }

  /* シリアスモードの問題セット: 分野ごとに、作問済み→自動生成 (読み・部首・総画数) の順で集める。
     プールが足りない分野はある分だけ (水増しはしない)。大問 = 分野の順に並べる */
  function buildSeriousSet(kind) {
    var grade = currentKankenGrade();
    var perField = (kind === "mock" ? Core.SERIOUS_MOCK_PER_FIELD[grade] : Core.SERIOUS_FULL_PER_FIELD[grade]) || 3;
    var used = {}, usedText = {}, usedKanjiField = {}, out = [];
    // 出題ローテーション (3.592): 前回出た問題は後回しにし、プールに余裕がある分野では
    // 前回と被らないようにする。プールが足りない分野では被りを許容して埋める
    var lastIds = Core.seriousLastIds(save, grade);
    fieldsForGrade().forEach(function (f) {
      var picked = [];
      function take(q, allowRepeat) {
        if (!q || used[q.id] || picked.length >= perField) return;
        if (!allowRepeat && lastIds[q.id]) return;
        var key = q.question + "|" + q.answer;
        if (usedText[key]) return;
        if (q.auto) { // 自動生成は同じ分野で同じ漢字を重ねない
          var kk = f + ":" + (q.targetKanji || []).join(",");
          if (usedKanjiField[kk]) return;
          usedKanjiField[kk] = true;
        }
        used[q.id] = true; usedText[key] = true; picked.push(q);
      }
      var pool = shuffle(questionsForGrade().filter(function (q) { return q.field === f; }));
      pool.forEach(function (q) { take(q, false); });
      ["中", "難", "易"].forEach(function (d) { if (picked.length < perField) autoForField(f, d, used).forEach(function (q) { take(q, false); }); });
      if (picked.length < perField) pool.forEach(function (q) { take(q, true); });
      if (picked.length < perField) ["中", "難", "易"].forEach(function (d) { if (picked.length < perField) autoForField(f, d, used).forEach(function (q) { take(q, true); }); });
      picked.sort(function (a, b) { return (DIFF_RANK[a.difficulty] || 2) - (DIFF_RANK[b.difficulty] || 2); });
      out = out.concat(picked);
    });
    return out;
  }

  function viewSeriousHome() {
    stopSeriousTimer();
    if (!adminOn("serious")) { viewHome(0); return; }
    var g = currentKankenGrade();
    var gname = g === 5 ? "五級" : "六級";
    var st = Core.seriousState(save);
    var html = '<div class="serious-wrap"><h1 class="ptitle">📓 本番の練習（短いテスト・' + gname + '）</h1>';
    // リマインド (最大2回まで・入口でのみ出す。表示したら記録する)
    var rate = seriousRate();
    var reminders = Core.seriousReminders(save, g, rate.rate, today);
    if (reminders.length && !st.current) {
      var rlines = reminders.map(function (k) {
        return k === "rate80"
          ? '<p class="serious-remind">📈 定着した漢字が 8割を こえたよ。本番と 同じ お試しフル模試の チケットが 1枚 あるよ。</p>'
          : '<p class="serious-remind">🗓 本番まで あと ' + Core.diffDays(today, save.examDate) + ' 日。お試しフル模試で 仕上げの 確認を してみない？</p>';
      }).join("");
      html += '<section class="panel serious-panel">' + rlines + '</section>';
      reminders.forEach(function (k) { Core.markSeriousReminded(save, g, k); });
      persist();
    }
    if (st.current) {
      var cur = st.current;
      var prog = Core.seriousSectionProgress(cur);
      html += '<section class="panel serious-panel"><h2>テストの つづき</h2>' +
        '<p>' + esc(seriousKindLabel(cur.kind)) + '（' + (cur.format === "challenge" ? "本番チャレンジ" : "分割モード") + '）が 途中だよ。' +
        cur.items.length + '問中 ' + cur.idx + '問おわり、大問は ' + (prog ? (prog.doneSections.length + (prog.doneInSection > 0 ? 1 : 0)) : 0) + ' / ' + cur.sections.length + ' まで進んでいるよ。</p>' +
        (cur.format === "challenge" ? '<p class="note">本番チャレンジは 時計が 進み続けるよ。のこり時間に 気をつけてね。</p>' : '') +
        '<button class="bigbtn" data-serious-resume="1">つづきをする</button> ' +
        '<button class="rankbtn" data-serious-abandon="1">やめる（このテストは消える）</button></section>';
    } else {
      var ticket = Core.seriousTicketLeft(save, g);
      var latestMock = Core.latestSerious(save, "mock", g);
      var latestTrial = Core.latestSerious(save, "trial", g);
      var gachiChk = Core.canStartSerious(save, adminSettings, "gachi", g);
      html += '<section class="panel serious-panel"><h2>模擬（短縮版）</h2>' +
        '<p>短い テスト。何回でも 受けられるよ。結果は 合計点と 前回との ちがいだけ。</p>' +
        (latestMock ? '<p class="note">前回：' + latestMock.total + ' / ' + latestMock.maxScore + '点（' + esc(latestMock.date) + '）</p>' : '') +
        '<button class="bigbtn" data-serious-start="mock">模擬を はじめる</button></section>';
      html += '<section class="panel serious-panel"><h2>お試しフル模試 ' + (ticket > 0 ? '<span class="ticketbadge">🎫 チケット ' + ticket + '枚</span>' : '') + '</h2>' +
        '<p>本番と 同じ 形式の フルテスト。結果は「ごうかくの めやすまで あと何点か」と、分野ごとの レーダーまで 見られるよ。</p>' +
        (ticket > 0
          ? '<button class="bigbtn" data-serious-start="trial">お試しを はじめる</button>'
          : '<p class="note">🎫 お試しチケットは 使い終わったよ。' + (latestTrial ? '前回のお試し：' + latestTrial.total + ' / ' + latestTrial.maxScore + '点（' + esc(latestTrial.date) + '）' : '') + '</p>') +
        '</section>';
      html += '<section class="panel serious-panel"><h2>ガチ（本番フル模試）</h2>' +
        '<p>本番と 同じ フルテストが 何回でも 受けられて、結果は 全部 見られる（分野ごとの点数・落とした漢字・弱点の復習つき）。</p>' +
        (gachiChk.allowed
          ? '<button class="bigbtn" data-serious-start="gachi">ガチを はじめる</button>'
          : '<p>🔒 ガチは プレミアム（本番パス）で ひらけるよ。</p><button class="bigbtn" data-parentgate="1">おうちの人モードで くわしく</button>') +
        '</section>';
    }
    // 履歴 (この級の記録。点数の推移もここで見える)
    var hist = Core.seriousHistory(save, null, g);
    if (hist.length) {
      var rows = hist.slice(-5).reverse().map(function (r) {
        return '<div class="serious-hrow"><span>' + esc(r.date) + '</span><span>' + esc(seriousKindLabel(r.kind)) + '</span><span><b>' + r.total + '</b> / ' + r.maxScore + '点</span></div>';
      }).join("");
      var gachiTotals = Core.seriousHistory(save, "gachi", g).map(function (r) { return r.total; });
      html += '<section class="panel serious-panel"><h2>テストの 記録</h2>' + rows +
        (gachiTotals.length >= 2 ? '<p class="note">ガチの点数の 推移：' + gachiTotals.join(" → ") + ' 点</p>' : '') + '</section>';
    }
    html += '<button class="bigbtn" data-goback="1">こどもモードに もどる</button> ' +
      '<button class="rankbtn" data-gotop="1">🏠 トップへ もどる</button></div>';
    app.innerHTML = html;
  }

  /* 形式えらび (本番チャレンジ / 分割モード) */
  function viewSeriousStart(kind) {
    var g = currentKankenGrade();
    var chk = Core.canStartSerious(save, adminSettings, kind, g);
    var head = '<div class="serious-wrap"><h1 class="ptitle">📓 ' + esc(seriousKindLabel(kind)) + '</h1>';
    if (!chk.allowed) {
      app.innerHTML = head + (chk.locked
        ? premiumLockHTML("ガチ（本番フル模試）")
        : '<section class="panel serious-panel"><p>🎫 お試しチケットは 使い終わったよ。</p></section>') +
        '<button class="bigbtn" data-serious="1">本番の練習へ もどる</button></div>';
      return;
    }
    var perField = (kind === "mock" ? Core.SERIOUS_MOCK_PER_FIELD[g] : Core.SERIOUS_FULL_PER_FIELD[g]) || 3;
    var approx = perField * fieldsForGrade().length;
    app.innerHTML = head +
      '<section class="panel serious-panel"><h2>受け方を えらぼう</h2>' +
      '<p>' + (kind === "mock" ? '短縮版（約' + approx + '問）' : '本番フル構成（約' + approx + '問・分野の つごうで 前後するよ）') + '・200点満点。ごうかくの めやすは ' + Math.round(Core.EXAM_MAX_SCORE * Core.EXAM_PASS_RATE) + '点（70%）くらい。</p>' +
      (kind === "trial" ? '<p class="note">🎫 お試しチケットを 1枚 使うよ。</p>' : '') +
      '<div class="serious-format"><h3>⏱ 本番チャレンジ</h3><p>60分の タイマーつき。時間切れで 自動で 採点されるよ。本番の 緊張感で 受けたい ときに。</p>' +
      '<button class="bigbtn" data-serious-go="challenge" data-kind="' + kind + '">本番チャレンジで 始める</button></div>' +
      '<div class="serious-format"><h3>📖 分割モード</h3><p>大問（分野）ごとに 区切って、途中で 休んで 後から つづきが できるよ。まずは 形式に 慣れたい ときに。</p>' +
      '<button class="bigbtn" data-serious-go="split" data-kind="' + kind + '">分割モードで 始める</button></div>' +
      '</section><button class="rankbtn" data-serious="1">もどる</button></div>';
  }

  function startSeriousFlow(kind, format) {
    var g = currentKankenGrade();
    var chk = Core.canStartSerious(save, adminSettings, kind, g);
    if (!chk.allowed) { viewSeriousStart(kind); return; }
    var qs = buildSeriousSet(kind);
    if (!qs.length) { alert("問題が足りないみたいです"); return; }
    if (kind === "trial" && !Core.useSeriousTicket(save, g)) { viewSeriousStart(kind); return; }
    Core.recordSeriousIds(save, g, qs.map(function (q) { return q.id; })); // 次回の抽選で後回しにする (3.592)
    Core.startSerious(save, { kind: kind, format: format, grade: g, questions: qs, nowMs: Date.now() });
    persist();
    trackEvent("serious_start", { kind: kind, format: format, grade: g, count: qs.length });
    seriousPhase = "ask"; seriousPhaseIdx = -1; seriousSectionMsg = null;
    viewSeriousPlay();
  }

  function viewSeriousPlay() {
    var st = Core.seriousState(save);
    var cur = st.current;
    if (!cur) { viewSeriousHome(); return; }
    if (cur.format === "challenge") {
      var remain0 = Core.seriousRemainingSec(save, Date.now());
      if (remain0 !== null && remain0 <= 0) { finishSeriousFlow(); return; } // 時間切れは自動で採点する
    }
    if (seriousSectionMsg) { viewSeriousSectionClear(); return; }
    if (seriousPhaseIdx !== cur.idx) { seriousPhase = "ask"; seriousPhaseIdx = cur.idx; }
    var item = cur.items[cur.idx];
    var q = item.q;
    var total = cur.items.length;
    var prog = Core.seriousSectionProgress(cur);
    var remain = Core.seriousRemainingSec(save, Date.now());
    var timerHTML = cur.format === "challenge" && remain !== null
      ? '<span id="serious-timer">⏱ のこり ' + Math.floor(remain / 60) + ":" + ("0" + (remain % 60)).slice(-2) + '</span>'
      : '<span>⏸ 分割モード（時間制限なし）</span>';
    var head = '<div class="qhead"><span>' + esc(seriousKindLabel(cur.kind)) + ' ' + (cur.idx + 1) + ' / ' + total + '問</span>' + timerHTML + '</div>' +
      '<div class="examprog"><span style="width:' + Math.floor(cur.idx / total * 100) + '%"></span></div>' +
      '<p class="qfield">大問 ' + (prog.sectionIndex + 1) + ' / ' + prog.sectionCount + '：' + esc(prog.section) + '（この大問 ' + (prog.doneInSection + 1) + ' / ' + prog.totalInSection + '問）</p>';
    var body = "";
    if (q.type === "write") {
      if (seriousPhase === "ask") {
        body = '<p class="qtext">' + esc(q.question) + '</p>' +
          '<p class="qhint">紙やノートに書いてみよう。書けたらボタンを押してね。</p>' +
          '<button class="bigbtn" id="serious-wrote">かきおわった</button>';
      } else {
        var strokes = q.targetKanji.map(function (k) { var en = entryOf(k); return en && en.st ? k + "：" + en.st + "画" : null; }).filter(Boolean).join("　");
        body = '<p class="qtext">' + esc(q.question) + '</p>' +
          '<div class="otehon">' + furiHTML(q.answerKanji, q.reading) + '</div>' +
          '<p>読み：' + esc(q.reading) + (strokes ? '　／　' + esc(strokes) : '') + '</p>' +
          '<p>自分で採点してね（○=かけた ／ △=だいたい ／ ×=かけなかった）。</p>' +
          '<div class="scorebtns">' +
          '<button class="scorebtn ok" data-serious-score="○">○ かけた</button>' +
          '<button class="scorebtn mid" data-serious-score="△">△ だいたい</button>' +
          '<button class="scorebtn ng" data-serious-score="×">× かけなかった</button></div>';
      }
    } else {
      // 選択肢は問題ごとにシャッフルして item にメモ化する (再描画で順序が変わらない。3.592)
      // ※データ側は choices[0]=正解 の convention のため、そのまま出すと「全部1番」で高得点になる
      var seriousChoices = item.shuffledChoices || (item.shuffledChoices = shuffle(q.choices || []));
      body = '<p class="qtext">' + esc(q.question) + '</p><div class="choices">' +
        seriousChoices.map(function (c) { return '<button class="choicebtn serious-choice" data-serious-choice="' + esc(c) + '">' + esc(c) + '</button>'; }).join("") + '</div>';
    }
    app.innerHTML = '<div class="serious-wrap"><section class="panel serious-panel serious-play">' + head + body +
      '<p class="note">' + (cur.format === "challenge" ? '本番チャレンジは、途中で出ても時計は進み続けます。' : '分割モードは、ここまでで休んでも大問の区切りから再開できます。') + '</p>' +
      '<button class="rankbtn" data-serious-pause="1">ここまでにする</button></section></div>';
    var w = document.getElementById("serious-wrote");
    if (w) w.addEventListener("click", function () { seriousPhase = "score"; viewSeriousPlay(); });
    if (cur.format === "challenge") startSeriousTimer(); else stopSeriousTimer();
  }

  /* 大問が切り替わった直後の、控えめな進捗表示 */
  function viewSeriousSectionClear() {
    stopSeriousTimer();
    var cur = Core.seriousState(save).current;
    if (!cur) { viewSeriousHome(); return; }
    var prog = Core.seriousSectionProgress(cur);
    var doneNames = prog.doneSections.concat([seriousSectionMsg]).filter(function (v, i, a) { return a.indexOf(v) === i; });
    app.innerHTML = '<div class="serious-wrap"><section class="panel serious-panel serious-sectionclear">' +
      '<p class="serious-clearmsg">大問「' + esc(seriousSectionMsg) + '」が おわったよ。この調子！</p>' +
      '<p class="note">大問 ' + doneNames.length + ' / ' + prog.sectionCount + ' クリア（' + doneNames.map(esc).join("・") + '）</p>' +
      '<button class="bigbtn" data-serious-continue="1">つぎの大問へ</button> ' +
      '<button class="rankbtn" data-serious-pause="1">ここまでにする</button></section></div>';
  }

  function advanceSerious(result) {
    var more = Core.answerSeriousItem(save, result);
    persist();
    if (!more) { finishSeriousFlow(); return; }
    var cur = Core.seriousState(save).current;
    var cleared = Core.seriousSectionCleared(cur);
    if (cleared) seriousSectionMsg = cleared;
    viewSeriousPlay();
  }

  function finishSeriousFlow() {
    stopSeriousTimer();
    var rec = Core.finishSerious(save, today);
    persist();
    seriousLastRecord = rec;
    seriousSectionMsg = null;
    if (rec) {
      trackEvent("serious_finish", { kind: rec.kind, grade: rec.grade, score: rec.total, pass: rec.pass ? 1 : 0 });
      recordPlayLog("serious" + (rec.kind ? "_" + rec.kind : ""), rec.grade, null, null, rec.total);
    }
    viewSeriousResult(rec);
  }

  /* 分野別レーダー (お試しの無料表示は「形」まで。点数は出さない) */
  function seriousRadarSVG(rec) {
    var order = rec.grade === 5 ? FIELDS5 : FIELDS6;
    var cx = 100, cy = 88, R = 54, n = order.length;
    function pt(i, r) { var a = -Math.PI / 2 + i * 2 * Math.PI / n; return [(cx + R * r * Math.cos(a)).toFixed(1), (cy + R * r * Math.sin(a)).toFixed(1)]; }
    function ring(r) { return order.map(function (_, i) { return pt(i, r).join(","); }).join(" "); }
    var poly = order.map(function (f, i) { var fd = rec.fields[f]; return pt(i, fd ? fd.rate : 0).join(","); }).join(" ");
    var labels = order.map(function (f, i) {
      var p = pt(i, 1.3);
      return '<text x="' + p[0] + '" y="' + p[1] + '" font-size="9" text-anchor="middle" fill="#44536b">' + esc(f) + '</text>';
    }).join("");
    return '<svg class="radarsvg" width="230" height="186" viewBox="0 0 200 176" role="img" aria-label="分野別のレーダー">' +
      '<polygon points="' + ring(1) + '" fill="#f7fafd" stroke="#c9d4e2"/>' +
      '<polygon points="' + ring(0.5) + '" fill="none" stroke="#dbe4f0"/>' +
      '<polygon points="' + poly + '" fill="rgba(79,131,204,0.30)" stroke="#4f83cc" stroke-width="2"/>' + labels + '</svg>';
  }

  function viewSeriousResult(rec) {
    stopSeriousTimer();
    if (!rec) { viewSeriousHome(); return; }
    var gname = rec.grade === 5 ? "五級" : "六級";
    var stamp = '<div class="kanstamp">完走</div>';
    var head = '<div class="serious-wrap"><h1 class="ptitle">📓 ' + esc(seriousKindLabel(rec.kind)) + 'の結果（' + gname + '）</h1>' +
      '<section class="panel serious-panel serious-result">' + stamp +
      '<div class="examscore"><b>' + rec.total + '</b> / ' + rec.maxScore + '点</div>';
    var body = "";
    if (rec.kind === "mock") {
      var diff = rec.prevTotal === null ? null : rec.total - rec.prevTotal;
      body = (diff === null
        ? '<p>はじめての模擬だよ。この点数が、これからの ものさしになるよ。</p>'
        : '<p>前回（' + rec.prevTotal + '点）と くらべて <b>' + (diff > 0 ? "+" + diff : diff < 0 ? String(diff) : "±0") + '点</b>。</p>') +
        '<p>今回 新しく 正解できるように なった漢字：<b>' + rec.newlyMastered + '字</b></p>' +
        '<p class="note">模擬の結果は ここまで。分野ごとの レーダーや「ごうかくの めやすまで あと何点か」は、お試しフル模試と ガチで 見られるよ。</p>';
    } else if (rec.kind === "trial") {
      var weak = rec.weakestList.length
        ? '<p>苦手かも しれない分野：' + rec.weakestList.map(function (f) { return '<b>' + esc(f) + '</b>'; }).join(" と ") + '</p>'
        : '<p>どの分野も よく できていたよ。</p>';
      var proj = rec.pass
        ? '<p class="judge">🎉 ごうかくの めやす（' + rec.passLine + '点）に とどいたよ！</p>'
        : '<p class="judge">ごうかくの めやす（' + rec.passLine + '点）まで、あと <b>' + rec.gap + '</b> 点。</p>' +
          (rec.projection.reachable && rec.projection.fields.length
            ? '<p>試算：' + rec.projection.fields.map(esc).join(" と ") + ' の分野を 全部 できるように なれば、めやすに とどく 計算だよ。</p>'
            : '<p>試算：弱い分野を 全部 できるように なっても、まだ少し 足りない 計算。全体を 広く 練習しよう。</p>');
      body = proj + '<div class="radarwrap">' + seriousRadarSVG(rec) + '</div>' + weak +
        '<section class="panel lockpanel serious-lock"><h2>🔒 ガチで ひらける</h2>' +
        '<p>落とした漢字の リストと、弱点だけの 復習は「ガチ」で 見られるよ。</p>' +
        (Core.canStartSerious(save, adminSettings, "gachi", rec.grade).allowed
          ? '<button class="bigbtn" data-serious-start="gachi">ガチを はじめる</button>'
          : '<button class="bigbtn" data-parentgate="1">おうちの人モードで くわしく</button>') + '</section>' +
        '<p class="note">※ この点数は めやすだよ。画面で答えるテストは、本番（紙に手書きするテスト）より 少し甘めに 出やすいよ。</p>';
    } else { // gachi: 全表示
      var flist = rec.grade === 5 ? FIELDS5 : FIELDS6;
      var bars = flist.map(function (f) {
        var fd = rec.fields[f];
        if (!fd) return "";
        var pct = fd.max ? Math.round(fd.score / fd.max * 100) : 0;
        return '<div class="examfrow"><span class="examfname">' + esc(f) + '</span>' +
          '<span class="exambar"><span style="width:' + pct + '%"></span></span>' +
          '<span class="examfscore">' + fd.score + ' / ' + fd.max + '点（○ ' + fd.correct + ' / ' + fd.total + '問）</span></div>';
      }).join("");
      body = (rec.pass
        ? '<p class="judge">🎉 ごうかくの めやす（' + rec.passLine + '点）を こえたよ！この調子で本番もがんばろう。</p>'
        : '<p class="judge">ごうかくの めやす（' + rec.passLine + '点）まで、あと <b>' + rec.gap + '</b> 点。苦手な分野を練習すれば、まだまだ伸びるよ。</p>') +
        '<h3>分野ごとの点数</h3>' + bars +
        (rec.missedKanji.length
          ? '<h3>落とした漢字（' + rec.missedKanji.length + '字）</h3><div class="defeated">' + rec.missedKanji.map(function (k) { return '<span class="duechip small">' + esc(k) + '</span>'; }).join("") + '</div>' +
            '<p><button class="bigbtn" data-serious-review="1">弱点の 復習クエストへ</button></p>'
          : '<p>落とした漢字は なかったよ。すごい！</p>') +
        '<p class="note">※ この点数は めやすだよ。画面で答えるテストは、本番（紙に手書きするテスト）より 少し甘めに 出やすいよ。本番の前は、紙に書く練習も しておこう。</p>';
    }
    app.innerHTML = head + body +
      '<button class="bigbtn" data-serious="1">本番の練習へ</button> ' +
      '<button class="rankbtn" data-reportcard="1">おうちの人に みせる</button> ' +
      '<button class="rankbtn" data-goback="1">こどもモードへ</button></section></div>';
  }

  /* 弱点復習への接続: 結果の「落とした漢字」と弱点分野から、通常クエスト (こどもモード) を作る */
  function buildSeriousReviewQuest(rec) {
    if (!rec) return [];
    var qs = [], usedQ = {};
    (rec.missedKanji || []).forEach(function (k) {
      if (qs.length >= 10) return;
      var q = questionsForKanji(k, true);
      if (q && !usedQ[q.id]) { usedQ[q.id] = true; qs.push(q); }
    });
    if (qs.length < 10 && rec.weakest) {
      buildFieldQuest(rec.weakest, 2).forEach(function (q) { if (qs.length < 10 && !usedQ[q.id]) { usedQ[q.id] = true; qs.push(q); } });
    }
    return qs;
  }

  /* ================= パーティモード (家族で1台を回すクイズ対戦) =================
     遊び方は Core.PARTY_MODES のレジストリ順 (おすすめ順) に並べる。
     対戦の状態はメモリ上 (partyMatch) だけに持ち、回答は学習履歴・図鑑・報酬に
     一切書き込まない。問題は対戦開始時点のプロフィールの級のプールから作る */
  var partySetup = null; // { mode, count, picks: [{kind:"profile",index}|{kind:"guest",name}], masterIndex }
  var partyMatch = null; // Core.createPartyMatch の戻り値
  var partyPhase = "ask"; // ask -> judged (出題者モードは判定ボタンで直接進む)
  var partyPicked = null;
  var partyLastPoints = 0;
  var partyShuffled = null;
  var partyCurQ = null; // 出題中の問題 (判定後画面でも同じ問題を表示するために保持する)
  var partyCurPlayerIndex = -1;
  var partyCurTurn = 0;
  var partyHintText = null; // おたすけアイテム「ヒント」で表示する文
  var partyNotice = null; // 爆弾の爆発など、問題画面で一度だけ出すお知らせ
  var partyBombTimer = null; // 爆弾チキンレースの制限時間タイマー (残り時間は表示しない)
  var partyRecordSaved = false; // 駅伝のベスト記録を保存済みか
  var partyRelayRecord = null; // { best, updated }

  function partyQuizPanelHTML() {
    if (!adminOn("party")) return ""; // 管理者設定でOFFなら入口自体を出さない
    return '<section class="panel partyquiz-entry"><h2>🎉 パーティモード</h2>' +
      '<p>家族や お友だちと、1台を 交代で 回して あそべるよ。あそび方は ' + Core.PARTY_MODES.length + 'つ。おすすめは 協力ボス討伐だよ！</p>' +
      '<button class="bigbtn" data-pq-modes="1">パーティモードへ</button></section>';
  }

  /* 爆弾チキンレースの制限時間 (30〜60秒・ランダム)。残り時間は表示しない。
     時間切れになったら、そのとき爆弾を持っていた人が脱落する */
  function clearPartyBombTimer() {
    if (partyBombTimer !== null && typeof clearTimeout === "function") clearTimeout(partyBombTimer);
    partyBombTimer = null;
  }
  function startPartyBombTimer() {
    clearPartyBombTimer();
    if (!partyMatch || partyMatch.mode !== "bomb" || partyMatch.finished) return;
    if (typeof setTimeout !== "function") return;
    var ms = (30 + Math.floor(Math.random() * 31)) * 1000;
    partyBombTimer = setTimeout(onPartyBombTimeout, ms);
  }
  function onPartyBombTimeout() {
    partyBombTimer = null;
    if (!partyMatch || partyMatch.mode !== "bomb" || partyMatch.finished) return;
    var holder = partyMatch.bomb && partyMatch.players[partyMatch.bomb.holder] ? partyMatch.players[partyMatch.bomb.holder] : null;
    var res = Core.partyBombExplode(partyMatch);
    if (res.exploded < 0) return;
    partyPhase = "ask"; partyPicked = null; partyShuffled = null; partyHintText = null; partyCurQ = null;
    partyNotice = "💥 ボーン！爆弾が 爆発したよ。" + (holder ? holder.name : "") + " さんは 脱落…。新しい 爆弾で つづけるよ！";
    if (partyMatch.finished) { viewPartyResult(); return; }
    startPartyBombTimer();
    viewPartyPlay();
  }

  /* 対戦用の問題セット: その級の作問済み4択をシャッフルし、足りなければ自動生成で補う (水増しの重複はしない) */
  /* 対戦の問題セット: 重複なし (ID＋問題文＋自動生成の漢字×分野) で total 問まで。
     seedQuestions を渡すと、その問題群と重ならないように選ぶ (エンドレス等の継ぎ足し用) */
  function buildPartySet(total, poolOverride, seedQuestions) {
    var picker = makeSessionPicker(total);
    (seedQuestions || []).forEach(function (q) {
      picker.usedIds[q.id] = true;
      (q.targetKanji || []).forEach(function (k) { picker.usedKF[k + "|" + q.field] = true; });
    });
    var usedText = {};
    (seedQuestions || []).forEach(function (q) { usedText[q.question + "|" + q.answer] = true; });
    function take(q) {
      if (!q) return;
      var key = q.question + "|" + q.answer;
      if (usedText[key]) return;
      if (picker.take(q)) usedText[key] = true;
    }
    shuffle((poolOverride || questionsForGrade()).filter(function (q) { return q.type === "choice"; })).forEach(take);
    ["中", "難", "易"].forEach(function (d) {
      ["読み", "部首", "総画数"].forEach(function (f) { if (picker.out.length < total) autoForField(f, d, picker.usedIds).forEach(take); });
    });
    return picker.out;
  }

  function defaultPartySetup(mode) {
    var list = Core.profileList(save);
    var picks = [];
    for (var i = 0; i < Core.PARTY_MAX_PLAYERS; i++) {
      if (i < list.length) picks.push({ kind: "profile", index: list[i].index });
      else picks.push({ kind: "guest", name: "プレイヤー" + (i + 1) });
    }
    return { mode: mode, count: 2, picks: picks, masterIndex: 0, drafts: {}, hcDifficulty: "normal" };
  }
  /* ハードコア「むずかしい」用のプール: 上の級 (あれば)。無ければ null (現在の級) */
  function hardPartyPool() {
    return currentKankenGrade() === 6 ? QUESTIONS.filter(function (q) { return q.grade === 5; }) : null;
  }
  /* エンドレス/ハードコア: 問題が尽きそうになったら重複なしで継ぎ足す */
  function refillPartyQuestions() {
    if (!partyMatch || partyMatch.finished) return;
    if (partyMatch.mode !== "endless" && partyMatch.mode !== "hardcore") return;
    if (Core.partyCurrent(partyMatch)) return;
    var pool = partyMatch.mode === "hardcore" && partyMatch.hardcore && partyMatch.hardcore.difficulty === "hard" ? hardPartyPool() : null;
    var more = buildPartySet(12, pool, partyMatch.questions);
    if (more.length) Core.partyExtendQuestions(partyMatch, more);
  }
  function partyPickName(pick) {
    if (!pick) return "";
    if (pick.kind === "profile") {
      var list = Core.profileList(save);
      for (var i = 0; i < list.length; i++) if (list[i].index === pick.index) return list[i].name;
      return "プレイヤー";
    }
    return pick.name || "ゲスト";
  }
  /* 設定画面でその枠に表示する名前。「ゲストのなまえ」欄に未登録の入力 (下書き) が
     残っていれば、その名前をプロフィール選択より優先する (書いた名前がそのまま
     対戦で使われる仕様に揃えるため)。入力を消せばプロフィール名に戻る */
  function partySlotName(slot) {
    var st = partySetup;
    if (!st) return "";
    if (st.drafts && typeof st.drafts[slot] === "string" && st.drafts[slot].trim() !== "") {
      return st.drafts[slot].trim().slice(0, Core.NAME_MAX);
    }
    return partyPickName(st.picks[slot]);
  }
  /* 入力中に、見出しと出題者ボタンの名前表示だけをその場で差し替える (再描画しない) */
  function refreshPartySlotName(slot) {
    var name = partySlotName(slot);
    var h = document.getElementById("pq-slotname-" + slot);
    if (h) h.textContent = "プレイヤー" + (slot + 1) + "：" + name;
    var mb = document.getElementById("pq-masterbtn-" + slot);
    if (mb) mb.textContent = name;
  }
  /* 対戦開始時: 「ゲストで参加」を押していない入力欄の名前を、ゲスト参加として確定する。
     入力欄に名前が入っている枠は、その名前のゲストとして参加する (プロフィール選択より
     入力欄を優先)。プロフィールチップを明示的に押した枠は、その時点で下書きが消えるので
     プロフィールのままになる (最後の明示操作が優先) */
  function commitPartyGuestDrafts() {
    var st = partySetup;
    if (!st) return;
    for (var i = 0; i < st.count; i++) {
      var v = "";
      var inp = document.getElementById("pq-guest-" + i);
      if (inp && typeof inp.value === "string") v = inp.value;
      if (v.trim() === "" && st.drafts && typeof st.drafts[i] === "string") v = st.drafts[i];
      v = v.trim().slice(0, Core.NAME_MAX);
      if (v !== "") st.picks[i] = { kind: "guest", name: v };
    }
  }

  function viewPartyModes() {
    if (!adminOn("party")) { viewHome(0); return; }
    clearPartyBombTimer();
    partyMatch = null;
    var cards = Core.PARTY_MODES.map(function (m) {
      return '<div class="pqmode' + (m.recommend ? " recommend" : "") + '">' +
        (m.recommend ? '<span class="pq-rec">⭐ おすすめ</span>' : "") +
        '<h3>' + m.icon + " " + esc(m.name) + '</h3><p>' + esc(m.desc) + '</p>' +
        '<button class="bigbtn" data-pq-mode="' + m.id + '">' + esc(m.name) + 'で あそぶ</button></div>';
    }).join("");
    app.innerHTML = '<h1 class="ptitle">🎉 パーティモード</h1>' +
      '<section class="panel"><h2>あそび方を えらぼう</h2>' + cards + '</section>' +
      '<button class="rankbtn" data-goback="1">ホームへ もどる</button>' + nav("home");
  }

  function viewPartySetup() {
    var st = partySetup;
    var def = Core.partyModeDef(st.mode);
    var list = Core.profileList(save);
    var countBtns = "";
    for (var c = Core.PARTY_MIN_PLAYERS; c <= Core.PARTY_MAX_PLAYERS; c++) {
      countBtns += '<button class="rankbtn pq-count' + (st.count === c ? " on" : "") + '" data-pq-count="' + c + '">' + c + '人</button> ';
    }
    var slots = "";
    for (var i = 0; i < st.count; i++) {
      (function (slot) {
        var pick = st.picks[slot];
        var profBtns = list.map(function (p) {
          var on = pick.kind === "profile" && pick.index === p.index;
          return '<button class="profchip' + (on ? " on" : "") + '" data-pq-pick="' + slot + ":" + p.index + '">👤 ' + esc(p.name) + '</button>';
        }).join("");
        slots += '<div class="pqslot"><h3 id="pq-slotname-' + slot + '">プレイヤー' + (slot + 1) + '：' + esc(partySlotName(slot)) + '</h3>' +
          '<div class="profchips">' + profBtns + '</div>' +
          '<input type="text" id="pq-guest-' + slot + '" value="' + esc(st.drafts && st.drafts[slot] ? st.drafts[slot] : "") + '" maxlength="' + Core.NAME_MAX + '" placeholder="ゲストの なまえ" autocomplete="off"> ' +
          '<button class="rankbtn" data-pq-guest="' + slot + '">ゲストで 参加</button></div>';
      })(i);
    }
    var masterRow = "";
    if (st.mode === "master") {
      var mBtns = "";
      for (var j = 0; j < st.count; j++) {
        mBtns += '<button class="rankbtn pq-master' + (st.masterIndex === j ? " on" : "") + '" id="pq-masterbtn-' + j + '" data-pq-master="' + j + '">' + esc(partySlotName(j)) + '</button> ';
      }
      masterRow = '<section class="panel"><h2>🎤 出題者は だれ？</h2><div>' + mBtns + '</div>' +
        '<p class="note">出題者は 問題と 答えを 見る係。答えるのは 他のみんなだよ。</p></section>';
    }
    var answerers = st.mode === "master" ? st.count - 1 : st.count;
    var hcRow = "";
    if (st.mode === "hardcore") {
      var hb = Core.HARDCORE_DIFFICULTIES.map(function (d) {
        return '<button class="rankbtn pq-count' + (st.hcDifficulty === d.id ? " on" : "") + '" data-pq-hcdiff="' + d.id + '">' + esc(d.name) + '</button> ';
      }).join("");
      var precs = Core.loadPartyRecords(storage);
      hcRow = '<section class="panel"><h2>💀 難易度</h2><div>' + hb + '</div>' +
        '<p class="note">かんたん： まちがえても 1回だけ ゆるされるよ。ふつう／むずかしい： 1回 まちがえたら 終わり。むずかしいは 問題も 難しくなるよ。ベスト記録（かんたん ' + precs.hardcoreBest.easy + '歩／ふつう ' + precs.hardcoreBest.normal + '歩／むずかしい ' + precs.hardcoreBest.hard + '歩）</p></section>';
    }
    app.innerHTML = '<h1 class="ptitle">🎉 ' + esc(def.name) + '</h1>' +
      '<section class="panel"><h2>あそぶ 人数</h2><div>' + countBtns + '</div>' +
      '<p class="note">' + esc(def.desc) + '</p></section>' +
      '<section class="panel"><h2>プレイヤーを きめよう</h2>' + slots +
      '<p class="note">プロフィールから 選ぶか、ゲストの名前で 参加できるよ。名前を 書いたら、そのまま その名前で 始まるよ。問題は ' + (GRADE_LABELS[currentKankenGrade()] || "六級") + 'の プールから、答える人 1人につき ' + Core.PARTY_PER_PLAYER + '問ずつ 出るよ。</p></section>' +
      masterRow + hcRow +
      '<button class="bigbtn" data-pq-start="1">対戦を はじめる（' + answerers + '人 × ' + Core.PARTY_PER_PLAYER + '問）</button> ' +
      '<button class="rankbtn" data-pq-modes="1">あそび方を えらび直す</button>' + nav("home");
    // 「ゲストのなまえ」欄の入力を下書きとして保持し、見出しの名前表示へ即時反映する
    for (var s3 = 0; s3 < st.count; s3++) {
      (function (slot) {
        var inp = document.getElementById("pq-guest-" + slot);
        if (inp && inp.addEventListener) inp.addEventListener("input", function (ev) {
          if (!partySetup) return;
          if (!partySetup.drafts) partySetup.drafts = {};
          partySetup.drafts[slot] = ev && ev.target && typeof ev.target.value === "string" ? ev.target.value : "";
          refreshPartySlotName(slot);
        });
      })(s3);
    }
  }

  function partyBossHTML() {
    if (!partyMatch || !partyMatch.boss) return "";
    var b = partyMatch.boss;
    var pct = b.maxHp ? Math.max(0, Math.round(b.hp / b.maxHp * 100)) : 0;
    var first = partyMatch.questions[0];
    var e = first && first.targetKanji && first.targetKanji[0] ? entryOf(first.targetKanji[0]) : null;
    return '<div class="pq-boss">' + (e ? monsterSVG(e, 92, false, false, true) : "") +
      '<div class="pq-bossinfo"><div>👹 ボスの HP <b>' + b.hp + '</b> / ' + b.maxHp + '</div>' +
      '<div class="bosshp"><span style="width:' + pct + '%"></span></div>' +
      '<div class="note">正解すると ' + b.damage + ' ダメージ！あと ' + Math.ceil(b.hp / b.damage) + '回 正解で たおせるよ</div></div></div>';
  }

  function partyStandingsHTML(onlyAnswerers) {
    var rows = Core.partyStandings(partyMatch, { onlyAnswerers: !!onlyAnswerers });
    return '<div class="pq-standings">' + rows.map(function (r) {
      var extra = "";
      if (r.eliminated) extra = ' <span class="pq-out">脱落</span>';
      else if (r.lives != null) extra = ' <span class="pq-lives">' + "❤️".repeat(r.lives) + "🖤".repeat(Math.max(0, Core.PARTY_SUDDEN_LIVES - r.lives)) + '</span>';
      else if (r.position != null) extra = ' <span class="pq-pos">🎲 ' + r.position + 'マス</span>';
      return '<div class="pq-row' + (r.rank === 1 && !r.eliminated ? " first" : "") + (r.eliminated ? " out" : "") + '"><span class="pq-rank">' + r.rank + '位</span>' +
        '<span class="pq-name">' + esc(r.name) + extra + '</span>' +
        '<span class="pq-score"><b>' + r.score + '</b>点（○ ' + r.correct + ' / ' + r.answered + '問）</span></div>';
    }).join("") + '</div>';
  }

  /* モード別の途中経過 (爆弾の持ち主・駅伝の合計点とコンボ・すごろくのコマ) */
  function partyModeInfoHTML() {
    if (!partyMatch) return "";
    if (partyMatch.mode === "bomb" && partyMatch.bomb) {
      var holder = partyMatch.players[partyMatch.bomb.holder];
      return '<div class="pq-bomb">💣 爆弾は いま <b>' + esc(holder ? holder.name : "") + '</b> さんが 持っているよ。' +
        '正解すると つぎの人へ パス！まちがえると 自分のまま。いつ 爆発するかは ヒミツ…</div>';
    }
    if (partyMatch.mode === "sudden") {
      var lives = partyMatch.players.map(function (p, i) {
        var lv = p.lives != null ? p.lives : Core.PARTY_SUDDEN_LIVES;
        return esc(p.name) + "：" + "❤️".repeat(lv) + "🖤".repeat(Math.max(0, Core.PARTY_SUDDEN_LIVES - lv)) + ((partyMatch.eliminated && partyMatch.eliminated[i]) ? "（脱落）" : "");
      }).join("　");
      return '<div class="pq-sudden">💗 ライフ　' + lives + '</div>';
    }
    if (partyMatch.mode === "endless") {
      var eAnswered = partyMatch.players.reduce(function (a, p) { return a + p.answered; }, 0);
      var eScore = partyMatch.players.reduce(function (a, p) { return a + p.score; }, 0);
      return '<div class="pq-relay">♾️ エンドレス　家族のライフ ' + "❤️".repeat(Math.max(0, partyMatch.teamLives || 0)) + "🖤".repeat(Math.max(0, Core.PARTY_ENDLESS_LIVES - (partyMatch.teamLives || 0))) +
        '　いま ' + eAnswered + '問・合計 ' + eScore + '点（ベスト ' + Core.loadPartyRecords(storage).endlessBest.score + '点）</div>';
    }
    if (partyMatch.mode === "hardcore" && partyMatch.hardcore) {
      var hh2 = partyMatch.hardcore;
      return '<div class="pq-sudden">💀 ハードコア（' + esc(Core.hardcoreDifficultyDef(hh2.difficulty).name) + '）　' +
        hh2.depth + ' / ' + hh2.goal + '歩　ライフ ' + "❤️".repeat(Math.max(0, hh2.lives)) + '</div>';
    }
    if (partyMatch.mode === "relay") {
      return '<div class="pq-relay">🏃 家族の合計 <b>' + partyMatch.teamScore + '</b>点' +
        (partyMatch.combo >= 2 ? '　🔥 ' + partyMatch.combo + '連続正解 コンボ中！' : '') +
        '（家族のベスト記録 ' + Core.loadPartyRecords(storage).relayBest + '点）</div>';
    }
    if (partyMatch.mode === "sugoroku") {
      var rows = partyMatch.players.map(function (p) {
        var pos = p.position || 0, bar = "";
        for (var s = 0; s < Core.PARTY_SUGOROKU_GOAL; s++) bar += s < pos ? "■" : "□";
        return '<div class="pq-sugo-row"><span class="pq-sugo-name">' + esc(p.name) + '</span>' +
          '<span class="pq-sugo-bar">' + bar + '</span><span>' + pos + ' / ' + Core.PARTY_SUGOROKU_GOAL + '</span></div>';
      }).join("");
      return '<div class="pq-sugoroku">' + rows + '<div class="note">ゴールは ' + Core.PARTY_SUGOROKU_GOAL + 'マス。' + Core.PARTY_SUGOROKU_BONUS_EVERY + 'の倍数のマスは ボーナスでもう1マス！</div></div>';
    }
    return "";
  }

  /* おたすけアイテムのボタン (対戦・協力ボス討伐の回答中だけ) */
  function partyItemsHTML(player) {
    if (!partyMatch || (partyMatch.mode !== "versus" && partyMatch.mode !== "coop")) return "";
    var inv = player.items || { fifty: 0, hint: 0, pass: 0 };
    function btn(kind, label) {
      var left = inv[kind] || 0;
      var dis = left > 0 && (kind !== "pass" || partyMatch.reserve.length > 0) ? "" : " disabled";
      return '<button class="rankbtn pq-item" data-pq-item="' + kind + '"' + dis + '>' + label + '（あと' + left + '回）</button> ';
    }
    return '<div class="pq-items"><span class="pq-items-label">おたすけアイテム：</span>' +
      btn("fifty", "✂️ 50:50") + btn("hint", "💡 ヒント") + btn("pass", "🔄 パス") + '</div>';
  }

  /* 受け渡し画面 (viewPartyPass) は 3.53 で廃止: 答えたら つぎの人の問題画面が
     すぐ出る (名前は問題画面上のバナーで大きく示す)。テンポ優先のための仕様変更 */

  function viewPartyPlay() {
    if (partyPhase !== "judged") refillPartyQuestions(); // エンドレス/ハードコアは問題を継ぎ足してから出す
    var cur = Core.partyCurrent(partyMatch);
    if (!cur && partyPhase !== "judged") { viewPartyResult(); return; }
    var q, player, turnNo, totalNo = partyMatch.questions.length;
    if (partyPhase === "judged" && partyCurQ) {
      q = partyCurQ; player = partyMatch.players[partyCurPlayerIndex]; turnNo = partyCurTurn;
    } else {
      if (!cur) { viewPartyResult(); return; }
      q = cur.question; player = partyMatch.players[cur.playerIndex]; turnNo = cur.turn;
      partyCurQ = q; partyCurPlayerIndex = cur.playerIndex; partyCurTurn = cur.turn;
    }
    var def = Core.partyModeDef(partyMatch.mode);
    // お知らせ (爆弾の爆発など) は問題画面の先頭で一度だけ出す (旧・受け渡し画面の役目)
    var notice = partyNotice ? '<p class="pq-notice">' + esc(partyNotice) + '</p>' : "";
    partyNotice = null;
    // つぎの人の名前バナー: 受け渡し画面をなくした代わりに、問題画面のいちばん上に大きく出す
    var banner = "";
    if (partyMatch.mode === "master") {
      banner = '<p class="pq-turnbanner">🎤 つぎは <b>' + esc(player.name) + '</b> さんが 答えるよ<br>' +
        '<span class="pq-turnsub">出題者は ' + esc(partyMatch.players[partyMatch.masterIndex].name) + ' さん</span></p>';
    } else if (partyPhase === "ask") {
      banner = '<p class="pq-turnbanner">⭐ つぎは <b>' + esc(player.name) + '</b> さんの番！</p>';
    }
    var head = '<div class="qhead"><span>' + def.icon + " " + esc(def.name) + ' ' + turnNo + ' / ' + totalNo + '問</span>' +
      '<span>🎯 ' + esc(player.name) + ' さんの問題</span></div>';
    var body = "";
    if (partyMatch.mode === "master") {
      // 出題者だけが見る画面: 問題・選択肢 (正解を目立たせる)・答え・解説を全部出す
      var choices = (q.choices || []).map(function (c) {
        return '<div class="pq-choice' + (c === q.answer ? " right" : "") + '">' + esc(c) + (c === q.answer ? ' ✅' : '') + '</div>';
      }).join("");
      body = '<p class="note">🎤 出題者だけが 見る画面だよ。問題と 選択肢を 声に出して 読んであげてね。</p>' +
        '<p class="qtext">' + esc(q.question) + '</p><div class="pq-choices">' + choices + '</div>' +
        '<p>答え：<b>' + esc(q.answer) + '</b></p><p>' + esc(q.explanation || "") + '</p>' +
        '<p>' + esc(player.name) + ' さんの答えは…</p>' +
        '<div class="scorebtns">' +
        '<button class="scorebtn ok" data-pq-judge="○">○ 正解！</button>' +
        '<button class="scorebtn ng" data-pq-judge="×">× ちがう</button></div>';
    } else if (partyPhase === "ask") {
      var choices2 = partyShuffled || (partyShuffled = shuffle((q.choices || []).slice()));
      var removed = partyMatch.fiftyRemoved || [];
      var shown = choices2.filter(function (c) { return removed.indexOf(c) < 0; });
      body = '<p class="qtext">' + esc(q.question) + '</p><div class="choices">' +
        shown.map(function (c) { return '<button class="choicebtn" data-pq-choice="' + esc(c) + '">' + esc(c) + '</button>'; }).join("") + '</div>' +
        partyItemsHTML(player) +
        (partyMatch.mode === "endless" ? '<p><button class="rankbtn" data-pq-stop="1">♾️ ここで おわる</button></p>' : "") +
        (partyHintText ? '<p class="pq-hint">' + esc(partyHintText) + '</p>' : "");
    } else {
      var choices3 = partyShuffled || (partyShuffled = shuffle((q.choices || []).slice()));
      var removed3 = partyMatch.fiftyRemoved || [];
      var btns = choices3.filter(function (c) { return removed3.indexOf(c) < 0; }).map(function (c) {
        var cls = "choicebtn";
        if (c === q.answer) cls += " right";
        else if (c === partyPicked) cls += " wrong";
        return '<button class="' + cls + '" disabled>' + esc(c) + '</button>';
      }).join("");
      var ok = partyPicked === q.answer;
      body = '<p class="qtext">' + esc(q.question) + '</p><div class="choices">' + btns + '</div>' +
        '<p class="judge">' + (ok ? "⭕ 正解！ +" + partyLastPoints + "点" : "❌ 正解は「" + esc(q.answer) + "」") + '</p>' +
        '<p>' + esc(q.explanation || "") + '</p>' +
        '<button class="bigbtn" data-pq-next="1">つぎへ</button>';
    }
    app.innerHTML = '<h1 class="ptitle">' + def.icon + " " + esc(def.name) + '</h1>' +
      '<section class="panel play">' + banner + notice + partyBossHTML() + partyModeInfoHTML() + head + body + '</section>' + nav("home");
  }

  function advanceParty(ok) {
    playSE(ok ? "good" : "bad");
    var res = Core.partyAnswer(partyMatch, ok);
    partyLastPoints = res.points;
    if (partyMatch.mode === "bomb") clearPartyBombTimer(); // 判定画面の間はタイマーを止める (3.571 G-11)。再開は次の問題表示時
    if (partyMatch.finished) {
      var top = Core.partyWinners(partyMatch);
      trackEvent("party_finish", {
        mode: partyMatch.mode, players: partyMatch.players.length,
        top_score: top.length ? top[0].score : 0,
        won: partyMatch.mode === "coop" ? (partyMatch.won ? 1 : 0) : -1
      });
      if (partyMatch.mode === "master") {
        viewPartyResult();
      } else {
        // 最終問題も判定画面 (正誤・獲得点・解説) を見せてから結果へ (3.571 G-10)。
        // 「つぎへ」(data-pq-next) が finished を見て結果画面へ進める
        partyPhase = "judged";
        viewPartyPlay();
      }
    } else if (partyMatch.mode === "master") {
      partyPhase = "ask"; partyShuffled = null;
      viewPartyPlay();
    } else {
      partyPhase = "judged";
      viewPartyPlay();
    }
  }

  function viewPartyResult() {
    clearPartyBombTimer();
    var def = Core.partyModeDef(partyMatch.mode);
    var head = '<h1 class="ptitle">' + def.icon + " " + esc(def.name) + ' の結果</h1>';
    var body = "";
    if (partyMatch.mode === "coop") {
      body = (partyMatch.won
        ? '<p class="bigscore">🎉 ボスを たおした！みんなの勝ち！</p><p>家族の 力で 討伐成功！おつかれさま！</p>'
        : '<p class="bigscore">ボスは にげてしまった…</p><p>あと ' + partyMatch.boss.hp + ' ダメージの ところだったよ。つぎは たおそう！</p>') +
        partyBossHTML() +
        '<h3>みんなの 点数</h3>' + partyStandingsHTML(false);
    } else if (partyMatch.mode === "master") {
      var winners = Core.partyWinners(partyMatch);
      body = '<p class="bigscore">🏆 ' + winners.map(function (w) { return esc(w.name); }).join(" と ") + ' さんが 1位！</p>' +
        '<h3>答えた みんなの 点数</h3>' + partyStandingsHTML(true) +
        '<p>🎤 出題者の ' + esc(partyMatch.players[partyMatch.masterIndex].name) + ' さん、問題を 読んでくれて ありがとう！</p>';
    } else if (partyMatch.mode === "bomb") {
      var bwinners = Core.partyWinners(partyMatch);
      var survivors = Core.partyAnswererIndexes(partyMatch).length;
      body = '<p class="bigscore">🏆 ' + bwinners.map(function (w) { return esc(w.name); }).join(" と ") + ' さんの勝ち！</p>' +
        (survivors <= 1 ? '<p>さいごまで 爆弾に 当たらずに 残ったよ！</p>' : '<p>問題が おわったよ。残った人の中で いちばん 点数が 高かったよ。</p>') +
        '<p>💥 爆発は ' + (partyMatch.bomb ? partyMatch.bomb.explosions : 0) + '回 あったよ</p>' +
        partyStandingsHTML(false);
    } else if (partyMatch.mode === "sudden") {
      var swinners = Core.partyWinners(partyMatch);
      body = (swinners.length > 1
        ? '<p class="bigscore">🤝 引き分け！' + swinners.map(function (w) { return esc(w.name); }).join(" と ") + ' さんが 同じくらい 残ったよ</p>'
        : '<p class="bigscore">🏆 ' + esc(swinners.length ? swinners[0].name : "") + ' さんの勝ち！</p>') +
        partyStandingsHTML(false);
    } else if (partyMatch.mode === "relay") {
      if (!partyRecordSaved) {
        partyRecordSaved = true;
        partyRelayRecord = Core.recordPartyRelayResult(storage, partyMatch.teamScore);
      }
      var rec = partyRelayRecord || { best: partyMatch.teamScore, updated: false };
      body = '<p class="bigscore">🏃 家族の合計 ' + partyMatch.teamScore + '点！</p>' +
        (rec.updated
          ? '<p class="pq-newrecord">🎉 家族のベスト記録 更新！すごい！</p>'
          : '<p>家族のベスト記録は ' + rec.best + '点。あと ' + Math.max(0, rec.best - partyMatch.teamScore + 1) + '点で 更新だよ！</p>') +
        '<p>🔥 いちばん長く つづいた コンボは ' + partyMatch.bestCombo + '連続正解！</p>' +
        '<h3>みんなの 貢献</h3>' + partyStandingsHTML(false);
    } else if (partyMatch.mode === "sugoroku") {
      var gwinners = Core.partyWinners(partyMatch);
      body = (partyMatch.goalIndex >= 0
        ? '<p class="bigscore">🏁 ' + esc(partyMatch.players[partyMatch.goalIndex].name) + ' さんが ゴール！勝ち！</p>'
        : (gwinners.length > 1
          ? '<p class="bigscore">🤝 引き分け！いちばん 進んだ人が ' + gwinners.length + '人 いたよ</p>'
          : '<p class="bigscore">🏆 ' + esc(gwinners.length ? gwinners[0].name : "") + ' さんが いちばん 進んで 勝ち！</p>')) +
        partyModeInfoHTML() +
        '<h3>みんなの 点数</h3>' + partyStandingsHTML(false);
    } else if (partyMatch.mode === "endless") {
      var enScore = partyMatch.players.reduce(function (a, p) { return a + p.score; }, 0);
      var enCount = partyMatch.players.reduce(function (a, p) { return a + p.answered; }, 0);
      if (!partyRecordSaved) {
        partyRecordSaved = true;
        partyRelayRecord = Core.recordPartyEndlessResult(storage, enScore, enCount);
      }
      var enRec = partyRelayRecord || { best: { score: enScore, count: enCount }, updated: false };
      body = '<p class="bigscore">♾️ 家族で ' + enCount + '問・合計 ' + enScore + '点！</p>' +
        (enRec.updated
          ? '<p class="pq-newrecord">🎉 家族のベスト記録 更新！すごい！</p>'
          : '<p>家族のベスト記録は ' + enRec.best.score + '点（' + enRec.best.count + '問）だよ。</p>') +
        '<h3>みんなの 点数</h3>' + partyStandingsHTML(false);
    } else if (partyMatch.mode === "hardcore") {
      var hcM = partyMatch.hardcore || { depth: 0, goal: Core.HARDCORE_GOAL, difficulty: "normal", cleared: false };
      if (!partyRecordSaved) {
        partyRecordSaved = true;
        partyRelayRecord = Core.recordPartyHardcoreResult(storage, hcM.difficulty, hcM.depth);
      }
      var hcRec = partyRelayRecord || { best: hcM.depth, updated: false, cleared: hcM.cleared };
      var hcStamp = hcM.cleared
        ? (hcM.difficulty === "hard"
          ? '<p class="pq-clearstamp hard">👑 ハードコア「むずかしい」制覇！</p>'
          : '<p class="pq-clearstamp">🏆 ハードコア制覇！</p>')
        : "";
      body = (hcM.cleared
        ? '<p class="bigscore">🎉 ゴール！ ' + hcM.goal + '歩 すすみきった！</p>'
        : '<p class="bigscore">💀 ' + hcM.depth + '歩で 力つきた…</p>') +
        hcStamp +
        (hcRec.updated
          ? '<p class="pq-newrecord">🎉 ' + esc(Core.hardcoreDifficultyDef(hcM.difficulty).name) + ' のベスト記録 更新！</p>'
          : '<p>' + esc(Core.hardcoreDifficultyDef(hcM.difficulty).name) + ' のベスト記録は ' + hcRec.best + '歩だよ。</p>') +
        '<h3>みんなの 点数</h3>' + partyStandingsHTML(false);
    } else {
      var winners2 = Core.partyWinners(partyMatch);
      body = '<p class="bigscore">🏆 ' + winners2.map(function (w) { return esc(w.name); }).join(" と ") + ' さんの勝ち！</p>' +
        partyStandingsHTML(false);
    }
    app.innerHTML = head + '<section class="panel result">' + body +
      '<button class="bigbtn" data-pq-modes="1">もう一度 あそぶ</button> ' +
      '<button class="rankbtn" data-nav="home">ホームへ</button></section>' + nav("home");
    bindNav();
  }

  function startPartyMatch() {
    commitPartyGuestDrafts(); // 「ゲストで参加」を押し忘れた入力欄の名前を確定してから始める
    var st = partySetup;
    var names = [];
    for (var i = 0; i < st.count; i++) names.push(partyPickName(st.picks[i]) || ("プレイヤー" + (i + 1)));
    var answerers = st.mode === "master" ? st.count - 1 : st.count;
    var total = Core.PARTY_PER_PLAYER * answerers;
    if (st.mode === "hardcore") total = Math.max(total, Core.HARDCORE_GOAL + 6); // ゴール深度ぶんは最低限確保 (足りなければ refill する)
    var poolOverride = st.mode === "hardcore" && st.hcDifficulty === "hard" ? hardPartyPool() : null;
    var all = buildPartySet(total + 6, poolOverride); // 余りは「パス」用の予備にする
    var qs = all.slice(0, total);
    var reserve = all.slice(total);
    if (!qs.length) { alert("問題が足りないみたいです"); return; }
    // 対戦を始めたプロフィールのプレイヤー (アイテムのハンデ対象)
    var activeIdx = Core.activeProfileIndex(save);
    var starterIndex = -1;
    for (var k = 0; k < st.count; k++) {
      if (st.picks[k].kind === "profile" && st.picks[k].index === activeIdx) { starterIndex = k; break; }
    }
    partyMatch = Core.createPartyMatch(st.mode, names, qs, {
      masterIndex: st.mode === "master" ? st.masterIndex : -1,
      starterIndex: starterIndex, reserve: reserve,
      hardcore: st.mode === "hardcore" ? { difficulty: st.hcDifficulty, lives: Core.hardcoreDifficultyDef(st.hcDifficulty).lives } : null
    });
    partyPhase = "ask"; partyPicked = null; partyShuffled = null; partyLastPoints = 0;
    partyCurQ = null; partyCurPlayerIndex = -1; partyCurTurn = 0;
    partyHintText = null; partyNotice = null; partyRecordSaved = false; partyRelayRecord = null;
    trackEvent("party_start", { mode: st.mode, players: st.count, grade: currentKankenGrade(), count: qs.length });
    startPartyBombTimer();
    viewPartyPlay();
  }

  /* ================= チョコのアドバイス (3.530) =================
     アイテム・武器・ドロップの使い道を、場面に合わせてチョコが短く教える。
     各ヒントはプロフィールごとに1回だけ (save.choco.tips に表示済みを記録)。
     出す場所は クエスト結果・鍛冶屋・ガチャ の画面だけに限り、
     問題を解いている途中には絶対に出さない (スパム防止と集中の維持) */
  var CHOCO_GENERAL_TIPS = [
    { id: "gen-review", text: "まちがえた漢字は「ふくしゅう」に出てくるよ。何日か たつと また会えるから、そのときに 倒せば しっかり 覚えられるよ" },
    { id: "gen-paper", text: "書き取りは 紙に書くのが いちばんの練習だよ。「紙に書くリスト」を見て、ノートに 書いてみてね" },
    { id: "gen-zukan", text: "図鑑で モンスターを タップすると、読み方や 部首が 分かるよ。苦手な字を 調べてみてね" },
    { id: "gen-streak", text: "毎日 1件クリアすると 連続記録が 伸びるよ。お休みできない日は「お休み券」が 守ってくれるよ" },
    { id: "gen-party", text: "家族と 遊びたいときは「パーティモード」だよ。1台で 交代に 答えられるよ" }
  ];
  /* 場面ヒントの文面 (3.660, P2-6: あそびかたの一覧と共通化。文面はここが正本) */
  var FORGE_FIRST_TEXT = "ここは鍛冶屋だよ！モンスターを 倒すと もらえる「素材」と お金で、武器や 防具が 作れるよ。作りたい装備の 材料を 集めてね";
  var EQUIP_TIP_TEXT = "作った装備は「そうびする」を 押すと 身につけられるよ！こうげきは バトルのダメージが 増えて、まもりは エンドレスなどで ミスを防ぐ「盾」になるよ";
  function gachaFirstTipText() { return "ここはガチャだよ！💎 石 " + Gacha.GACHA_COST + "個で、なかまが 1人 仲間入りするよ。なかまを 編成すると、クエストで 石や お金の ボーナスを くれるよ"; }
  function gachaReadyTipText() { return "💎 石が " + Gacha.GACHA_COST + "個 たまったよ！「ガチャ」で なかまを 呼べるよ。なかまは クエストで 応援してくれるよ"; }
  /* チョコのアドバイス全一覧 (あそびかた画面の「もう一度見る」用)。素材ヒントは装備の
     タイプごと (素材の種類ぶん) に materialTipText で生成する */
  function allChocoTips() {
    var out = [
      { id: "forge-first", text: FORGE_FIRST_TEXT },
      { id: "gacha-first", text: gachaFirstTipText() },
      { id: "equip", text: EQUIP_TIP_TEXT },
      { id: "gacha-ready", text: gachaReadyTipText() }
    ];
    var seenTypes = {};
    Core.EQUIPMENT.forEach(function (it) {
      if (!seenTypes[it.type]) { seenTypes[it.type] = true; out.push({ id: "mat:" + it.type, text: materialTipText(it.type) }); }
    });
    return out.concat(CHOCO_GENERAL_TIPS);
  }
  function chocoTipsListHTML() {
    var items = allChocoTips().map(function (t) { return '<p>💡 ' + esc(t.text) + '</p>'; }).join("");
    return '<section class="panel"><h2>💬 チョコのアドバイスを もう一度見る</h2><p>遊んでいるときに チョコが 教えてくれる アドバイスの 一覧だよ。読み飛ばしても、ここで もう一度 読めるよ。</p>' + items + '</section>';
  }
  function tipSeen(id) { return Core.chocoTipShown(save, id); }
  function markTip(id) { Core.chocoMarkTip(save, id, today); }
  function materialTipText(type) {
    var items = Core.EQUIPMENT.filter(function (it) { return it.type === type; });
    if (items.length) {
      return type + "素材を 手に入れたよ！これは 鍛冶屋で「" + items.map(function (it) { return it.name; }).join("」や「") + "」を作る 材料だよ。" + type + "素材が " + Core.FORGE_CRAFT_MATERIALS + "個 たまったら、鍛冶屋に 行ってみてね";
    }
    return type + "素材を 手に入れたよ！素材は モンスターの タイプごとに 集まる材料だよ。鍛冶屋で 使う素材も あるから、大事に とっておいてね";
  }
  function pickEquipTip() {
    if (tipSeen("equip")) return null;
    var eq = Core.equipmentState(save);
    var hasUnequipped = Core.EQUIPMENT.some(function (it) {
      return (it.id in eq.owned) && eq.equipped[it.slot] !== it.id;
    });
    if (!hasUnequipped) return null;
    markTip("equip");
    return { id: "equip", text: EQUIP_TIP_TEXT };
  }
  /* クエスト結果画面用: 文脈ヒントを優先し、なければ一般ヒントを順番に1つだけ返す */
  function pickResultTip(droppedMats) {
    var matTypes = Object.keys(droppedMats || {});
    for (var i = 0; i < matTypes.length; i++) {
      var id = "mat:" + matTypes[i];
      if (!tipSeen(id)) { markTip(id); return { id: id, text: materialTipText(matTypes[i]) }; }
    }
    if (save.wallet.stones >= Gacha.GACHA_COST && !tipSeen("gacha-ready")) {
      markTip("gacha-ready");
      return { id: "gacha-ready", text: gachaReadyTipText() };
    }
    var eqTip = pickEquipTip();
    if (eqTip) return eqTip;
    for (var j = 0; j < CHOCO_GENERAL_TIPS.length; j++) {
      if (!tipSeen(CHOCO_GENERAL_TIPS[j].id)) { markTip(CHOCO_GENERAL_TIPS[j].id); return CHOCO_GENERAL_TIPS[j]; }
    }
    return null;
  }
  function chocoTipHTML(tip) {
    return tip ? '<div class="choco-result choco-tip">' + chocoHTML("💡 " + tip.text, 76) + "</div>" : "";
  }

  /* ================= プレイ ================= */
  function startQuest(questions, opts) {
    opts = opts || {};
    // レア遭遇率: 難易度 (冒険) で変わる。opts.rates があればそちら (ハードコア用)
    var diffDef = Core.questDifficultyDef(questDifficulty());
    var rates = opts.rates || { shiny: diffDef.shinyRate, secret: diffDef.secretRate };
    // 隠し強敵「いぬ〇きち」の出現抽選 (クエスト開始時に低確率。分野は問わない)
    var isSecret = Core.rollSecretEncounter(Math.random, rates.secret);
    // 色違いレア個体の出現抽選 (バトル単位。隠し強敵が出るバトルでは抽選しない)
    var isShiny = !isSecret && Core.rollShinyEncounter(Math.random, rates.shiny);
    session = {
      questions: questions, idx: 0, answers: [],
      questKey: opts.questKey || null, todayIdx: (opts.todayIdx != null ? opts.todayIdx : null),
      field: opts.field || (questions[0] && questions[0].field) || "読み",
      label: opts.label || "クエスト", phase: "ask", picked: null,
      difficulty: questDifficulty(),
      endless: opts.endless || null,
      hardcore: opts.hardcore || null,
      rush: opts.rush || null, // 下の級ラッシュ (3.610)
      final: !!opts.final, // 直前モード重点周回 (記録は通常クエストと同じSRS。回数だけ finalMode に残す)
      boss: opts.boss || null, // 章ボス戦 (3.590): { field, kanji }
      shiny: isShiny,
      secret: isSecret,
      secretLine: isSecret ? Core.pickSecretLine(Math.random) : null, // 出現時の決め台詞 (異名側データから抽選)
      battle: isSecret ? Core.createSecretBattle(questions.length, { atkBonus: Core.equipmentStats(save).atk })
        : Core.createBattle(opts.battleQuestions || questions.length, Object.assign({}, opts.battleOpts, { atkBonus: Core.equipmentStats(save).atk })),
      battleFx: null, pendingResult: null
    };
    if (isSecret) { Core.recordSecretEncounter(save); persist(); }
    // 図鑑の進捗表示用に、開始時点の「出会った数」を覚えておく (3.600)
    session.zukanBefore = Core.zukanSummary(save)(entriesForGrade());
    // ラッシュ: 級バンドごとの未出会い数を控える (制覇判定用。3.611)
    if (session.rush) session.rushBandBefore = rushBandBeforeCounts();
    // まもりの盾 (3.650): ライフ制モードでは、装備の「まもり」がミスを防ぐ盾になる
    if (session.endless) session.endless.shields = Core.defShields(save);
    if (session.hardcore) session.hardcore.shields = Core.defShields(save);
    // 出題ローテーション: このクエストで出す問題を記録し、次回の構築で後回しにする (3.600)
    Core.recordQuestKeys(save, questions.map(function (q) { return Core.questKeyOf(q); }));
    persist();
    var startParams = { field: session.field, question_count: questions.length, grade: currentKankenGrade() };
    var rankMatch = opts.questKey ? String(opts.questKey).match(/★(\d+)/) : null;
    if (rankMatch) startParams.rank = +rankMatch[1];
    trackEvent("quest_start", startParams);
    viewPlay();
  }
  function currentTargetEntry(q) { return entryOf(q.targetKanji[0]); }

  /* ---------- 討伐演出 (プロトタイプ1) ---------- */
  // 判定が確定した瞬間に1問ぶんだけバトルを進める (二重適用防止に battleFx をガードにする)
  function judgeBattle(result) {
    if (!session || session.battleFx) return;
    session.battleFx = Core.battleAttack(session.battle, result);
    // ラッシュのコンボ節目 (3.611): 10コンボごとに石 (10→+5, 20→+15, 30→+25…と段階的に増える)。
    // 石はセッションに貯めておき、結果画面でまとめて渡す (その場で見えるようメモを出す)
    if (session.rush && session.battle) {
      var combo = session.battle.combo || 0;
      var reached = Math.floor(combo / 10);
      while (session.rush.milestonePaid < reached) {
        session.rush.milestonePaid += 1;
        var gain = session.rush.milestonePaid * 10 - 5;
        session.rush.bonusStones += gain;
        session.rush.note = "🔥 " + (session.rush.milestonePaid * 10) + "コンボ！ 💎石 +" + gain + " ゲット（結果で まとめて もらえるよ）";
      }
    }
  }
  function battleHTML() {
    var b = session.battle, fx = session.battleFx;
    if (!b) return "";
    var pct = Math.max(0, Math.round(b.hp / b.maxHp * 100));
    var colorCls = pct > 50 ? "hp-hi" : pct > 25 ? "hp-mid" : "hp-low";
    var html = '<div class="battlebar"><div class="hpbar ' + colorCls + '"><span style="width:' + pct + '%"></span></div>' +
      '<div class="hpnum">HP ' + b.hp + ' / ' + b.maxHp + '</div></div>';
    if (fx && fx.damage > 0) html += '<div class="dmg-float">-' + fx.damage + (fx.mid ? ' 惜しい！' : '') + (fx.atkBonus > 0 ? '（そうび +' + fx.atkBonus + '）' : '') + '</div>';
    else if (fx && fx.fled) html += '<div class="dmg-float heal">' + (fx.heal > 0 ? 'HP +' + fx.heal + ' ' : '') + 'にげかけた！</div>';
    if (b.combo >= 2) html += '<div class="combo-badge">' + b.combo + ' コンボ！</div>';
    if (fx && fx.defeated) html += '<div class="defeat-banner">⭐ たおした！ ⭐</div>';
    return html;
  }

  function viewPlay() {
    var q = session.questions[session.idx];
    if (!q) return finishQuest();
    var e = currentTargetEntry(q);
    var monCls = "qmon";
    if (session.battleFx) {
      if (session.battleFx.defeated) monCls += " mon-defeated";
      else if (session.battleFx.damage > 0) monCls += " mon-hit";
      else if (session.battleFx.fled) monCls += " mon-flee";
    }
    var bossE = session.boss && session.boss.kanji ? entryOf(session.boss.kanji) : null;
    var head = '<div class="qhead"><span>' + esc(session.label) + '</span><span>' + (session.idx + 1) + ' / ' + session.questions.length + ' 問</span></div>' +
      '<div class="' + monCls + '">' + (session.boss ? (bossE ? monsterSVG(bossE, 96, false, false, true) : "") : (session.secret ? secretSVG(84, false) : (e ? monsterSVG(e, 84, false, session.shiny) : ""))) + battleHTML() + '</div>' +
      (session.boss ? '<p class="secret-banner">👹 章ボスが あらわれた！いつもより 強いぞ！</p>' : '') +
      (session.secret ? '<p class="secret-banner">⚠️ なぞの強敵が あらわれた！</p>' +
        (session.secretLine ? '<p class="secret-line">「' + esc(session.secretLine) + '」</p>' : '') : '') +
      (session.shiny ? '<p class="shiny-banner">✨ 色ちがいの モンスターが あらわれた！</p>' : '') +
      (session.endless ? '<p class="challenge-line">♾️ エンドレス　ライフ ' + "❤️".repeat(Math.max(0, session.endless.lives)) + "🖤".repeat(Math.max(0, Core.ENDLESS_LIVES_SOLO - session.endless.lives)) +
        (session.endless.shields ? '　🛡盾 ×' + session.endless.shields : '') +
        '　' + session.answers.filter(function (a) { return a.result === "○"; }).length + '問 正解 <button class="rankbtn" data-endlessquit="1">やめる</button></p>' : '') +
      (session.hardcore ? '<p class="challenge-line">💀 ハードコア（' + esc(Core.hardcoreDifficultyDef(session.hardcore.difficulty).name) + '）　' +
        session.hardcore.depth + ' / ' + session.hardcore.goal + '歩　ライフ ' + "❤️".repeat(Math.max(0, session.hardcore.lives)) +
        (session.hardcore.shields ? '　🛡盾 ×' + session.hardcore.shields : '') +
        ' <button class="rankbtn" data-endlessquit="1">やめる</button></p>' : '') +
      (session.shieldNote ? '<p class="challenge-line">' + esc(session.shieldNote) + '</p>' : '') +
      (session.rush && session.rush.mode === "continuous" ? '<p class="challenge-line">⚡ ラッシュ連続モード　' +
        session.answers.length + '問 こたえたよ（今のコンボ ' + (session.battle ? session.battle.combo : 0) + '）' +
        ' <button class="rankbtn" data-endlessquit="1">やめる（ここまで記録されるよ）</button></p>' : '') +
      (session.rush && session.rush.note ? '<p class="challenge-line">' + esc(session.rush.note) + '</p>' : '') +
      '<p class="qfield">' + esc(q.field) + ' の問題</p>';
    if (q.type === "write") {
      if (session.phase === "ask") {
        var canDefer = !session.endless && !session.hardcore && !session.rush && !session.secret;
        app.innerHTML = head + '<section class="panel play"><p class="qtext">' + esc(q.question) + '</p>' +
          '<p class="qhint">（　）の中を、紙やノートに書いてみよう。</p>' +
          '<button class="bigbtn" id="wrote">書けた！答え合わせ</button>' +
          (canDefer ? '<button class="rankbtn" id="defer">📝 あとで書く（紙がないとき）</button>' : '') +
          '<button class="rankbtn" id="quit">やめる</button></section>';
        document.getElementById("wrote").addEventListener("click", function () { session.phase = "score"; viewPlay(); });
        var deferBtn = document.getElementById("defer");
        if (deferBtn) deferBtn.addEventListener("click", function () {
          Core.deferWrite(save, q, today); persist();
          session.idx += 1; session.phase = "ask"; session.picked = null; session.shuffledChoices = null;
          session.battleFx = null; session.pendingResult = null;
          if (session.idx >= session.questions.length) finishQuest(); else viewPlay();
        });
        document.getElementById("quit").addEventListener("click", function () { session = null; viewHome(0); });
      } else if (session.phase === "judged") {
        // 自己採点の直後: お手本を見ながら討伐演出 (ダメージ/コンボ/討伐) を見せてから次へ
        var judgeMsg = session.pendingResult === "○" ? "⭕ 書けた！" : session.pendingResult === "△" ? "△ 惜しい！あと少し" : "× つぎは たおそう！";
        app.innerHTML = head + '<section class="panel play"><p class="otehon">' + furiHTML(q.answerKanji || q.answer, q.reading) + '</p>' +
          '<p>読み：' + esc(q.reading) + '</p>' +
          '<p>' + esc(q.explanation) + '</p><p class="judge">' + judgeMsg + '</p>' +
          '<button class="bigbtn" id="next">つぎへ</button></section>';
        document.getElementById("next").addEventListener("click", function () { answerCurrent(session.pendingResult); });
      } else {
        var strokes = q.targetKanji.map(function (k) { var en = entryOf(k); return en && en.st ? k + "：" + en.st + "画" : null; }).filter(Boolean).join("　");
        app.innerHTML = head + '<section class="panel play"><p class="otehon">' + furiHTML(q.answerKanji || q.answer, q.reading) + '</p>' +
          '<p>読み：' + esc(q.reading) + (strokes ? ' ／ ' + esc(strokes) : '') + '</p>' +
          '<p>' + esc(q.explanation) + '</p><p>自分の字と見比べて、正直に選ぼう。</p>' +
          '<div class="scorebtns"><button class="scorebtn ok" data-score="○">○ 書けた</button>' +
          '<button class="scorebtn mid" data-score="△">△ 惜しい</button>' +
          '<button class="scorebtn ng" data-score="×">× 書けなかった</button></div></section>';
        Array.prototype.forEach.call(document.querySelectorAll("[data-score]"), function (b) {
          b.addEventListener("click", function () {
            session.pendingResult = b.getAttribute("data-score");
            judgeBattle(session.pendingResult);
            playSE(session.pendingResult === "○" ? "good" : session.pendingResult === "△" ? "mid" : "bad");
            session.phase = "judged";
            viewPlay();
          });
        });
      }
      return;
    }
    // choice
    var choices = session.shuffledChoices || (session.shuffledChoices = shuffle(q.choices || []));
    var btns = choices.map(function (c) {
      var cls = "choicebtn";
      if (session.phase === "judged") {
        if (c === q.answer) cls += " right";
        else if (c === session.picked) cls += " wrong";
      }
      return '<button class="' + cls + '" data-choice="' + esc(c) + '"' + (session.phase === "judged" ? " disabled" : "") + '>' + esc(c) + '</button>';
    }).join("");
    app.innerHTML = head + '<section class="panel play"><p class="qtext">' + esc(q.question) + '</p><div class="choices">' + btns + '</div>' +
      (session.phase === "judged" ? '<p class="judge">' + (session.picked === q.answer ? "⭕ 正解！" : "❌ 正解は「" + esc(q.answer) + "」") + '</p><p>' + esc(q.explanation) + '</p><button class="bigbtn" id="next">つぎへ</button>' : '') +
      // 選択式にも離脱導線を置く (書き取りと同位置・同挙動: セッションを破棄してホームへ。3.571 A-3)
      (session.phase === "ask" && !session.endless && !session.hardcore && !(session.rush && session.rush.mode === "continuous") ? '<button class="rankbtn" id="quit">やめる</button>' : '') +
      '</section>';
    if (session.phase === "ask") {
      Array.prototype.forEach.call(document.querySelectorAll("[data-choice]"), function (b) {
        b.addEventListener("click", function () {
          session.picked = b.getAttribute("data-choice");
          judgeBattle(session.picked === q.answer ? "○" : "×");
          playSE(session.picked === q.answer ? "good" : "bad");
          session.phase = "judged";
          viewPlay();
        });
      });
      var quitBtn = document.getElementById("quit");
      if (quitBtn) quitBtn.addEventListener("click", function () { session = null; viewHome(0); });
    } else {
      document.getElementById("next").addEventListener("click", function () {
        answerCurrent(session.picked === q.answer ? "○" : "×");
      });
    }
  }

  function answerCurrent(result) {
    session.shieldNote = null; // 盾のメモは1問分だけ出す (3.650)
    var q = session.questions[session.idx];
    var typeByKanji = {};
    q.targetKanji.forEach(function (k) { var e = entryOf(k); typeByKanji[k] = e ? Core.typeOf(e) : "ふつう"; });
    session.answers.push({ kanjis: q.targetKanji.slice(), field: q.field, result: result, stamp: q.stamp || null, typeByKanji: typeByKanji });
    // チャレンジ系: ライフと深度の管理 (× だけがライフを減らす。△は「惜しい」なので減らさない)。
    // まもりの盾 (3.650): 盾が残っていれば、ライフの代わりに盾が1枚減る
    if (result === "×") {
      var ch = session.endless || session.hardcore;
      if (ch && ch.shields > 0) {
        ch.shields -= 1;
        session.shieldNote = "🛡 まもりの装備が 守ってくれた！（盾は あと " + ch.shields + "枚）";
        if (session.endless) { /* ライフは減らない */ }
        result = result; // 記録上の結果は × のまま (学習記録は正直に: 原則5)
        var shieldSaved = true;
      }
    }
    if (session.endless && result === "×" && !shieldSaved) session.endless.lives -= 1;
    if (session.hardcore) {
      if (result === "○") session.hardcore.depth += 1;
      else if (result === "×" && !shieldSaved) session.hardcore.lives -= 1;
    }
    session.idx += 1;
    session.phase = "ask"; session.picked = null; session.shuffledChoices = null;
    session.battleFx = null; session.pendingResult = null;
    var done = false;
    if (session.endless) {
      if (session.endless.lives <= 0) done = true;
      else if (session.idx >= session.questions.length - 2) {
        var moreE = buildChallengeBatch(session.endless.used, null);
        if (moreE.length) session.questions = session.questions.concat(moreE);
      }
    }
    if (session.hardcore) {
      if (session.hardcore.depth >= session.hardcore.goal || session.hardcore.lives <= 0) done = true;
      else if (session.idx >= session.questions.length - 2) {
        var moreH = buildChallengeBatch(session.hardcore.used, session.hardcore.difficulty === "hard" ? hardPoolQuestions() : null);
        if (moreH.length) session.questions = session.questions.concat(moreH);
      }
    }
    // ラッシュ連続モード (3.611): 残りが少なくなったら次の分を補充する。
    // 対象の未出会いを使い切ったら、そこで自動的に終わる (全部回収)
    if (session.rush && session.rush.mode === "continuous" && !done) {
      if (session.idx >= session.questions.length - 2) {
        var moreR = buildRushQuestions(session.rush, RUSH_QUESTION_COUNT);
        if (moreR.length) session.questions = session.questions.concat(moreR);
        else if (session.idx >= session.questions.length) session.rush.exhausted = true;
      }
    }
    if (done || session.idx >= session.questions.length) finishQuest();
    else viewPlay();
  }

  function finishQuest() {
    var s = session; session = null;
    var levelBefore = Core.levelInfo(save).level;
    var res = Core.applyQuestResult(save, s.answers, s.questKey, today, s.aborted ? { aborted: true } : null);
    /* 中断 (やめる) のときは「完了」扱いにしない: サポートのクリア時ボーナス (石・素材の定額分) は
       付けず、実績お金への率ボーナスだけを残す (3.571 A-1) */
    var supBonus;
    if (s.aborted) {
      var sb = Gacha.supportBonuses(save, res);
      save.wallet.money += sb.money;
      supBonus = { stones: 0, money: sb.money, materials: {}, moneyPct: sb.moneyPct };
    } else {
      supBonus = Gacha.applySupportBonuses(save, res); // プロトタイプ3追加効果: 確定報酬には上乗せのみ (元の数値は変えない)
    }
    // むずかしい難易度のレア素材ボーナス: 正解ごとに確率で追加素材 (ハードコアは専用報酬があるので対象外)
    var bonusMats = {};
    if (s.difficulty === "hard" && !s.hardcore) {
      s.answers.forEach(function (a) {
        if (a.result !== "○") return;
        if (Math.random() < Core.questDifficultyDef("hard").bonusMaterialRate) {
          var k0 = (a.kanjis || [])[0];
          var e0 = k0 ? entryOf(k0) : null;
          var t0 = e0 ? Core.typeOf(e0) : "ふつう";
          bonusMats[t0] = (bonusMats[t0] || 0) + 1;
          save.wallet.materials[t0] = (save.wallet.materials[t0] || 0) + 1;
        }
      });
    }
    // 隠し強敵の討伐記録 (バッジ判定より前に記録する。倒せなくても報酬は上の res のまま全額)
    var secretDefeated = false;
    if (s.secret && s.battle && s.battle.defeated) { Core.recordSecretDefeat(save, today); secretDefeated = true; }
    // 色違いの記録: 色違いバトルを倒しきったときだけ、出てきた漢字に記録する (倒しきれなければ記録しない)
    var shinyNewly = [];
    if (s.shiny && s.battle && s.battle.defeated) {
      var shinyKanjis = [];
      s.answers.forEach(function (a) { (a.kanjis || []).forEach(function (k) { if (shinyKanjis.indexOf(k) < 0) shinyKanjis.push(k); }); });
      shinyNewly = Core.recordShinyDefeat(save, shinyKanjis);
    }
    var levelAfter = Core.levelInfo(save).level;
    var studied = Core.markStudied(save, today);
    var chapterMsg = "";
    if (s.questKey && s.field && STORY.chapters[s.field] && !save.chapterClears[s.field]) {
      save.chapterClears[s.field] = today;
      chapterMsg = STORY.chapters[s.field].clear;
      Core.giveTicket(save); // 章クリアでお休み券
    }
    if (s.todayIdx != null && save.today.list[s.todayIdx]) save.today.list[s.todayIdx].done = true;
    // 直前モード重点周回: 回数と累計だけ記録する (学習データは applyQuestResult で記録済み)
    var finalLine = "";
    if (s.final && s.answers.length > 0) {
      var fst = Core.recordFinalRun(save, today, s.answers);
      var fOk = s.answers.filter(function (a) { return a.result === "○"; }).length;
      var fDays = Core.finalDaysLeft(save, today);
      finalLine = '<p class="challenge-result clear">🔥 直前モード重点周回 ' + fst.runs + '回目： ' + fOk + ' / ' + s.answers.length + ' 問 正解！' +
        (fDays !== null && fDays > 0 ? ' ほんばんまで あと ' + fDays + ' 日。まちがえた漢字は あした また出るよ。' : '') + '</p>';
      trackEvent("final_finish", { grade: currentKankenGrade(), correct: fOk, total: s.answers.length, runs: fst.runs });
    }
    // デイリー全枠クリアボーナス (3.650): 1日1回だけ +20石。石の獲得ペースを
    // 「毎日遊ぶ子が1〜2日に1回ガチャ」に合わせるための底上げ (実測は test_gear650)
    var dailyLine = "";
    if (!s.aborted && save.today.list.length === 3 && save.today.list.every(function (t) { return t.done; }) && !save.today.bonusPaid) {
      save.today.bonusPaid = true;
      save.wallet.stones += 20;
      dailyLine = '<p class="challenge-result clear">🎉 今日のクエスト 全部クリア！ ボーナス 💎石 +20</p>';
      trackEvent("daily_complete", { grade: currentKankenGrade(), stones: 20 });
    }
    // チャレンジ記録と、ハードコア「むずかしい」制覇の確定報酬 (バッジ判定より前に記録する)
    var okAll = s.answers.filter(function (a) { return a.result === "○"; }).length;
    var endlessRec = null, hardcoreRec = null, hardcoreReward = null;
    if (s.endless) endlessRec = Core.recordEndlessResult(save, okAll, s.answers.length);
    if (s.hardcore) {
      hardcoreRec = Core.recordHardcoreResult(save, s.hardcore.difficulty, s.hardcore.depth);
      if (hardcoreRec.cleared && s.hardcore.difficulty === "hard") {
        save.wallet.stones += Core.HARDCORE_HARD_CLEAR_STONES;
        var rewardTypes = shuffle(Array.from(new Set(entriesForGrade().map(function (e) { return Core.typeOf(e); }))));
        var rewardMats = {};
        rewardTypes.slice(0, Core.HARDCORE_HARD_CLEAR_MATERIAL_KINDS).forEach(function (t) {
          rewardMats[t] = Core.HARDCORE_HARD_CLEAR_MATERIAL_EACH;
          save.wallet.materials[t] = (save.wallet.materials[t] || 0) + Core.HARDCORE_HARD_CLEAR_MATERIAL_EACH;
        });
        hardcoreReward = { stones: Core.HARDCORE_HARD_CLEAR_STONES, materials: rewardMats };
      }
      trackEvent("hardcore_finish", { difficulty: s.hardcore.difficulty, depth: s.hardcore.depth, cleared: hardcoreRec.cleared ? 1 : 0 });
    }
    if (s.endless) trackEvent("endless_finish", { count: s.answers.length, correct: okAll });
    // 章ボス (3.590): 倒したら章クリアの記録と確定報酬 (初回は石+素材、再討伐は石のみ)。
    // バッジ判定 (checkBadges) より前に記録する。倒せなくても通常の報酬・学習記録はそのまま
    var bossLine = "";
    if (s.boss) {
      if (!save.bossClears) save.bossClears = {};
      var bDefeated = !!(s.battle && s.battle.defeated);
      var bName = (STORY.chapters[s.boss.field] || {}).name || s.boss.field + "の章";
      if (bDefeated && !save.bossClears[s.boss.field]) {
        save.bossClears[s.boss.field] = today;
        save.wallet.stones += Core.CHAPTER_BOSS_REWARD_STONES;
        var bTypes = shuffle(Array.from(new Set(entriesForGrade().map(function (e2) { return Core.typeOf(e2); }))));
        var bMats = {};
        bTypes.slice(0, Core.CHAPTER_BOSS_REWARD_MATERIAL_KINDS).forEach(function (t) {
          bMats[t] = Core.CHAPTER_BOSS_REWARD_MATERIAL_EACH;
          save.wallet.materials[t] = (save.wallet.materials[t] || 0) + Core.CHAPTER_BOSS_REWARD_MATERIAL_EACH;
        });
        bossLine = '<p class="challenge-result clear">👹 ' + esc(bName) + 'の章ボスを たおした！ごほうび：💎 石 +' + Core.CHAPTER_BOSS_REWARD_STONES + '、素材 ' +
          Object.keys(bMats).map(function (t) { return t + "×" + bMats[t]; }).join("・") + '</p>';
      } else if (bDefeated) {
        save.wallet.stones += Core.CHAPTER_BOSS_REPEAT_STONES;
        bossLine = '<p class="challenge-result clear">👹 ' + esc(bName) + 'の章ボスを また たおした！ごほうび：💎 石 +' + Core.CHAPTER_BOSS_REPEAT_STONES + '</p>';
      } else {
        bossLine = '<p class="challenge-result">👹 章ボスには とどかなかった…。でも大丈夫、分野クエストで 力をつけて また挑戦できるよ！</p>';
      }
      trackEvent("chapter_boss_finish", { field: s.boss.field, defeated: bDefeated ? 1 : 0 });
    }
    // 図鑑の進捗 (3.600): このクエストで新しく出会えた数を数える
    var zukanAfter = Core.zukanSummary(save)(entriesForGrade());
    var zukanGained = s.zukanBefore ? Math.max(0, zukanAfter.seen - s.zukanBefore.seen) : 0;
    // ラッシュのご褒美 (3.611): コンボ節目の石はセッションに貯まっている分を渡す。
    // 級バンド制覇は rushClears に記録してからバッジ判定する (二重払い防止に記録済みの級は払わない)
    var rushLine = "";
    if (s.rush) {
      var rushStones = s.rush.bonusStones || 0;
      var rushNotes = [];
      if (s.rush.bonusStones) rushNotes.push("🔥 コンボボーナス 💎石 +" + s.rush.bonusStones);
      if (s.rush.mode === "set" && !s.aborted && s.answers.length >= RUSH_QUESTION_COUNT) {
        rushStones += 20; rushNotes.push("🏁 20問 完走ボーナス 💎石 +20");
      }
      if (s.rushBandBefore) {
        var afterCounts = rushBandBeforeCounts();
        Object.keys(s.rushBandBefore).forEach(function (y) {
          if (s.rushBandBefore[y] > 0 && (afterCounts[y] || 0) === 0 && !(save.rushClears && save.rushClears[y])) {
            if (!save.rushClears) save.rushClears = {};
            save.rushClears[y] = today;
            rushStones += 100;
            rushNotes.push("🏆 " + (RUSH_GRADE_LABELS[y] || "") + "ラッシュ制覇！ 💎石 +100");
          }
        });
      }
      if (s.rush.mode === "continuous") {
        var prevBest = save.rushBest || 0;
        var thisMax = s.battle ? s.battle.maxCombo : 0;
        if (thisMax > prevBest) {
          save.rushBest = thisMax;
          rushStones += 10;
          rushNotes.push("🎉 自己ベスト更新！ 最大 " + thisMax + " コンボ 💎石 +10");
        }
        if (s.rush.exhausted) rushNotes.push("🎊 対象の漢字を 全部 回収したよ！");
      }
      if (rushStones) save.wallet.stones += rushStones;
      if (rushNotes.length) rushLine = '<p class="challenge-result clear">' + rushNotes.join("<br>") + '</p>';
      trackEvent("rush_finish", { mode: s.rush.mode, target: String(s.rush.target), answers: s.answers.length, gained: zukanGained, bonus_stones: rushStones });
    }
    var newBadges = checkBadges();
    // チョコのお祝い: レベルアップを最優先。次いで未表示の節目 (ストリーク/図鑑/本番)、今日のクエスト全完了のねぎらい
    var chocoG = null;
    if (levelAfter > levelBefore) {
      chocoG = { kind: "milestone", milestone: { key: "level:" + levelAfter, category: "levelup", value: levelAfter, alsoMark: [] } };
    } else {
      var g2 = Core.chocoGreeting(save, entriesForGrade(), today, {});
      if (g2.kind === "milestone" || g2.kind === "alldone") chocoG = g2;
    }
    var chocoLine = chocoG ? chocoText(chocoG) : "";
    if (chocoG) Core.chocoMarkShown(save, chocoG, today);
    // チョコのアドバイス (3.530): 結果画面で1つだけ。ドロップした素材の説明を優先する
    var droppedMats = {};
    Object.keys(res.materials).forEach(function (t) { droppedMats[t] = true; });
    Object.keys(bonusMats).forEach(function (t) { droppedMats[t] = true; });
    var resultTip = pickResultTip(droppedMats);
    persist();
    var okCount = s.answers.filter(function (a) { return a.result === "○"; }).length;
    trackEvent("quest_complete", {
      field: s.field, correct_count: okCount, total_count: s.answers.length,
      defeated: !!(s.battle && s.battle.defeated), max_combo: s.battle ? s.battle.maxCombo : 0,
      secret_encounter: s.secret ? 1 : 0, secret_defeated: secretDefeated ? 1 : 0,
      shiny_encounter: s.shiny ? 1 : 0, shiny_recorded: shinyNewly.length ? 1 : 0
    });
    if (s.answers.length > 0) recordPlayLog(
      s.rush ? "rush" : s.final ? "final" : s.endless ? "endless" : s.hardcore ? "hardcore" : s.boss ? "boss" : "quest",
      currentKankenGrade(), okCount, s.answers.length, null);
    maybeSubmitRanking();
    if (levelAfter > levelBefore) trackEvent("level_up", { level: levelAfter });
    if (res.conquered && res.conquered.length) trackEvent("zukan_conquer", { field: s.field, conquered_count: res.conquered.length });
    var matStr = Object.keys(res.materials).map(function (t) { return t + "素材×" + res.materials[t]; }).join("、");
    var bonusMatStr = Object.keys(bonusMats).map(function (t) { return t + "素材×" + bonusMats[t]; }).join("、");
    var challengeLine = "";
    if (s.endless) {
      challengeLine = '<p class="challenge-result">♾️ エンドレス： ' + s.answers.length + '問 つづけて ' + okCount + '問 正解！' +
        (endlessRec && endlessRec.updated ? ' 🎉 ベスト記録 更新！' : '（ベスト記録 ' + (endlessRec ? endlessRec.best.score : 0) + '点・' + (endlessRec ? endlessRec.best.count : 0) + '問）') + '</p>';
    }
    if (s.hardcore) {
      challengeLine = hardcoreRec && hardcoreRec.cleared
        ? '<p class="challenge-result clear">💀 ハードコア制覇！ ' + s.hardcore.goal + '歩 すすみきった！' +
          (hardcoreReward ? '<br>👑 最高レア報酬： 💎 石 +' + hardcoreReward.stones + '、🧩 素材 ' +
            Object.keys(hardcoreReward.materials).map(function (t) { return t + "素材×" + hardcoreReward.materials[t]; }).join("、") + ' を 手に入れた！' : '') + '</p>'
        : '<p class="challenge-result">💀 ハードコア： ' + s.hardcore.depth + '歩 すすんだ（ベスト ' + (hardcoreRec ? hardcoreRec.best : 0) + '歩）。ゴールまで あと ' + (s.hardcore.goal - s.hardcore.depth) + '歩だったよ</p>';
    }
    var battleLine = "";
    if (s.secret) {
      var secretTitle = Core.secretState(save).title;
      battleLine = secretDefeated
        ? '<p class="battle-result win">🍶 隠れ強敵 いぬ〇きち を たおした！（最大 ' + s.battle.maxCombo + ' コンボ）</p>' +
          (secretTitle ? '<p class="secret-title-line">🎖 二つ名「' + esc(secretTitle) + '」を 授けた！ 図鑑で 確認しよう！</p>' : '')
        : '<p class="battle-result">なぞの強敵は どこかへ 行ってしまった…（最大 ' + s.battle.maxCombo + ' コンボ）また いつか 会えるかも。</p>';
    } else if (s.battle) {
      battleLine = s.battle.defeated
        ? '<p class="battle-result win">⚔️ 討伐成功！ モンスターを たおした！（最大 ' + s.battle.maxCombo + ' コンボ）図鑑で「たおした！」を 確認しよう！</p>'
        : '<p class="battle-result">モンスターの HP は あと ' + s.battle.hp + ' だった…（最大 ' + s.battle.maxCombo + ' コンボ）つぎは たおそう！</p>';
    }
    var shinyLine = shinyNewly.length
      ? '<p class="battle-result win">✨ 色ちがいのモンスターを たおした！ 図鑑に 色ちがいが 記録されたよ！</p>' : '';
    var proposeHTML = "";
    if (adminOn("serious")) { // お試しチケットの提案: 定着率が届いたら、クエスト終了時に特別クエスト風カードで1回だけ出す
      var sRate = seriousRate();
      if (Core.seriousShouldPropose(save, currentKankenGrade(), sRate.rate)) {
        trackEvent("serious_propose", { grade: currentKankenGrade(), rate: Math.round(sRate.rate * 100) });
        proposeHTML = '<div class="proposecard"><p class="propose-title">📜 特別クエストの お知らせ</p>' +
          '<p>じつりょくが ついてきたよ！本番と 同じ テスト（お試しフル模試）に ちょうせん してみる？<br>🎫 無料チケットが 1枚 あるよ。</p>' +
          '<button class="bigbtn" data-seriouspropose="go">今すぐ挑戦</button> <button class="rankbtn" data-seriouspropose="later">あとで</button></div>';
      }
    }
    app.innerHTML = '<h1 class="ptitle">結果</h1><section class="panel result">' +
      '<p class="bigscore">' + okCount + ' / ' + s.answers.length + ' 問 正解！</p>' +
      challengeLine +
      finalLine +
      bossLine +
      rushLine +
      dailyLine +
      battleLine +
      shinyLine +
      (s.rush ? '<p class="zukan-gain">⚡ ラッシュ結果： ' + zukanGained + '体 あたらしく とうろく！（図鑑は ' + zukanAfter.seen + ' / ' + zukanAfter.total + '体）</p>'
        : (zukanGained > 0 ? '<p class="zukan-gain">📖 今日 図鑑が ' + zukanGained + '体 ふえた！（図鑑は ' + zukanAfter.seen + ' / ' + zukanAfter.total + '体）</p>' : '')) +
      (levelAfter > levelBefore ? '<p class="levelup">⭐ レベルアップ！ ' + esc(Core.playerName(save)) + ' は Lv.' + levelAfter + ' になった！</p>' : '') +
      (chocoLine ? '<div class="choco-result">' + chocoHTML(chocoLine, 76) + '</div>' : '') +
      chocoTipHTML(resultTip) +
      '<p>💎 石 +' + res.stones + '（クリアボーナス含む）<br>🪙 お金 +' + res.money + (matStr ? '<br>🧩 素材：' + esc(matStr) : '') + '</p>' +
      (bonusMatStr ? '<p>🎁 むずかしいボーナス素材：' + esc(bonusMatStr) + '</p>' : '') +
      ((supBonus.stones || supBonus.money || Object.keys(supBonus.materials).length) ? '<p>🤝 なかまの応援ボーナス：' + [supBonus.stones ? '💎 石 +' + supBonus.stones : '', supBonus.money ? '🪙 お金 +' + supBonus.money : '', Object.keys(supBonus.materials).map(function (t) { return '🧩 ' + t + '素材 +' + supBonus.materials[t]; }).join("、")].filter(Boolean).join(" ／ ") + '</p>' : '') +
      (res.newlyDefeated.length ? '<p>新しく倒したモンスター：</p><div class="defeated">' + res.newlyDefeated.map(function (k) { return '<span class="duechip">' + monsterSVG(entryOf(k), 48, false, Core.hasShiny(save, k)) + esc(k) + '</span>'; }).join("") + '</div>' : '') +
      (res.conquered.length ? '<p>👑 制覇したモンスター：' + res.conquered.map(esc).join("、") + '</p>' : '') +
      (studied.ticketUsed ? '<p>🎫 お休み券を ' + studied.ticketUsed + ' 枚使って連続を守ったよ。</p>' : '') +
      (studied.reset ? '<p>連続記録はリセットされたけど、今日からまた始めよう！</p>' : '') +
      '<p>🔥 ' + save.streak.count + ' 日連続</p>' +
      (chapterMsg ? '<p class="chaptermsg">' + esc(chapterMsg) + '<br>🎫 お休み券を1枚もらった！</p>' : '') +
      (newBadges.length ? '<p>🏅 バッジ獲得：' + newBadges.map(esc).join("、") + '</p>' : '') +
      proposeHTML +
      '<button class="bigbtn" data-nav="home">ホームへ</button> ' +
      '<button class="rankbtn" data-nav="zukan">図鑑を見る</button></section>' + nav("home");
    bindNav();
  }

  /* ================= イベント配線 ================= */
  function bindNav() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-nav]"), function (b) {
      b.addEventListener("click", function () {
        var v = b.getAttribute("data-nav");
        if (v === "home") viewHome(0);
        else if (v === "quests") viewQuests();
        else if (v === "forge") viewForge();
        else if (v === "zukan") viewZukan();
        else if (v === "party") viewParty();
        else if (v === "gacha") viewGacha();
        else if (v === "review") viewReview();
        else if (v === "settings") viewSettings();
      });
    });
  }
  document.addEventListener("click", function (ev) {
    var t = ev.target;
    function closest(sel) { return t.closest ? t.closest(sel) : null; }
    var shareBtn = closest("[data-share]");
    if (shareBtn) {
      if (typeof navigator !== "undefined" && navigator.share) {
        try {
          var sp = navigator.share({ title: "もじのくに", text: SHARE_TEXT, url: SITE_URL });
          if (sp && sp.catch) sp.catch(function () { /* 共有キャンセルは無視 */ });
        } catch (e) { /* 共有に失敗しても遊びは止めない */ }
        trackEvent("share", { method: "webshare" });
      } else {
        shareFallbackOpen = !shareFallbackOpen; // 使えない環境では URLコピー + X投稿リンクを出す
        trackEvent("share", { method: "fallback" });
        viewHome(0);
      }
      return;
    }
    var inviteBtn = closest("[data-invite]");
    if (inviteBtn) {
      var code = inviteBtn.getAttribute("data-invite");
      if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(function () { inviteBtn.textContent = "✅ コピーしました"; }, function () { alert(code); });
      } else { alert(code); }
      return;
    }
    var copyBtn = closest("[data-copyurl]");
    if (copyBtn) {
      if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(SITE_URL).then(function () { alert("URLをコピーしたよ！"); }, function () { alert(SITE_URL); });
      } else {
        alert(SITE_URL);
      }
      trackEvent("share", { method: "copy" });
      return;
    }
    var likeBtn = closest("[data-like]");
    if (likeBtn) {
      var newLike = !likeOn();
      setLike(newLike);
      trackEvent("like", { liked: newLike });
      viewHome(0);
      return;
    }
    var howtoBtn = closest("[data-howto]");
    if (howtoBtn) { viewHowTo(); return; }
    var rankingBtn = closest("[data-ranking]");
    if (rankingBtn) { rankingBoards = null; viewRanking(); return; }
    var rankTabBtn = closest("[data-ranktab]");
    if (rankTabBtn) { rankingTab = rankTabBtn.getAttribute("data-ranktab"); viewRanking(); return; }
    var introBtn = closest("[data-intro-done]");
    if (introBtn) { save.introSeen = true; persist(); viewHome(takePendingLoginGot()); return; }
    var updBtn = closest("[data-updates]");
    if (updBtn) { updatesOpen = !updatesOpen; viewHome(0); return; }
    var gradeBtn = closest("[data-grade]");
    if (gradeBtn) {
      var ng = +gradeBtn.getAttribute("data-grade");
      if (IMPLEMENTED_GRADES.indexOf(ng) >= 0 && ng !== currentKankenGrade()) {
        save.grade = ng;
        save.today = { date: null, list: [] }; // 今日のクエストは新しい級で作り直す
        ensureTodayQuests();
        persist();
        trackEvent("grade_change", { grade: ng });
      }
      applyThemeBand(); // 級が変わったらテーマとチョコの段階も即座に切り替える
      if (lastMainView === "quests") viewQuests(); else viewHome(0);
      return;
    }
    var nameBtn = closest("[data-namestart]");
    if (nameBtn) {
      var inp = document.getElementById("player-name");
      if (inp) {
        // 初回フロー: 名前入力欄があるときだけ名前を確定する。
        // トップへ戻ってきた場合 (入力欄なし) はプロフィールを保持したまま切り替えるだけ
        Core.setPlayerName(save, typeof inp.value === "string" ? inp.value : "");
        persist();
        // 冒険者数カウンター: この端末で初めて冒険を始めたら1回だけ +1 (失敗しても進む)
        try { if (window.MojiStats) window.MojiStats.recordAdventurer(storage); } catch (e) { /* カウンターの失敗でゲームを止めない */ }
      }
      // 初めて名前を入れて始めた人だけ、ホームの前に「はじめの一歩」を出す (3.660, P1-1)
      if (inp && !save.introSeen) { viewIntro(); return; }
      viewHome(takePendingLoginGot());
      return;
    }
    var examBtn = closest("[data-nameexam]");
    if (examBtn) {
      // お受験モード入口: 名前入力 (未入力なら仮名) でプロフィールを作り、ホームを経由せずシリアス入口へ直行する。
      // セーブは冒険モードと完全共有 (同じプロフィール・同じ進捗)。
      // トップへ戻ってきた場合 (入力欄なし) はプロフィールを保持したまま切り替えるだけ
      var einp = document.getElementById("player-name");
      if (einp) {
        Core.setPlayerName(save, typeof einp.value === "string" ? einp.value : "");
        persist();
        try { if (window.MojiStats) window.MojiStats.recordAdventurer(storage); } catch (e) { /* カウンターの失敗でゲームを止めない */ }
      }
      viewSeriousHome();
      return;
    }
    var todayBtn = closest("[data-today]");
    if (todayBtn) {
      var i = +todayBtn.getAttribute("data-today");
      var tq = save.today.list[i];
      if (tq && !tq.done) startQuest(tq.questions, { todayIdx: i, label: tq.label, field: tq.field });
      return;
    }
    var fieldBtn = closest("[data-field]");
    if (fieldBtn) {
      var f = fieldBtn.getAttribute("data-field"), r = +fieldBtn.getAttribute("data-rank");
      startQuest(buildFieldQuest(f, r), { questKey: f + "★" + r, field: f, label: f + " ★" + r });
      return;
    }
    var bossBtn = closest("[data-boss]");
    if (bossBtn) { startChapterBoss(bossBtn.getAttribute("data-boss")); return; }
    var monBtn = closest("[data-kanji]");
    if (monBtn) { viewMonsterDetail(monBtn.getAttribute("data-kanji")); return; }
    var chBtn = closest("[data-challenge]");
    if (chBtn) {
      var e = entryOf(chBtn.getAttribute("data-challenge"));
      var built = buildKanjiQuest(e);
      startQuest(built.questions, { field: built.field, label: e.k + " チャレンジ" });
      return;
    }
    var revBtn = closest("[data-review]");
    if (revBtn) { startQuest(buildReviewQuest(), { label: "ふくしゅうクエスト", field: "読み" }); return; }
    var finalBtn = closest("[data-final]");
    if (finalBtn) { viewFinalMode(); return; }
    var finalStartBtn = closest("[data-final-start]");
    if (finalStartBtn) { startFinalQuest(); return; }
    var gotoBtn = closest("[data-goto]");
    if (gotoBtn) {
      var gv = gotoBtn.getAttribute("data-goto");
      if (gv === "gacha") viewGacha();
      else if (gv === "party") viewParty();
      return;
    }
    var drawBtn = closest("[data-gacha-draw]");
    if (drawBtn) {
      gachaResult = Gacha.draw(save, Math.random, today);
      if (gachaResult && gachaResult.ok) trackEvent("gacha_draw", { rarity: gachaResult.rarity, is_new: !!gachaResult.isNew });
      persist();
      viewGacha();
      return;
    }
    var supBtn = closest("[data-support-toggle]");
    if (supBtn) {
      var tr = Gacha.toggleFormation(save, supBtn.getAttribute("data-support-toggle"));
      if (!tr.ok && tr.reason === "full") alert("編成は最大" + Gacha.FORMATION_MAX + "人までだよ");
      persist();
      viewParty();
      return;
    }
    var forgeBtn = closest("[data-forge]");
    if (forgeBtn) {
      var fres = Core.forge(save, forgeBtn.getAttribute("data-forge"));
      if (fres.ok) {
        var fitem = Core.EQUIPMENT_BY_ID[forgeBtn.getAttribute("data-forge")];
        if (fres.kind === "craft") {
          Core.equip(save, fitem.id); // 初めて作ったら自動で装備する
          trackEvent("forge_create", { slot: fitem.slot, type: fitem.type });
        }
        persist();
        alert(fres.kind === "craft" ? fitem.name + " を作った！" : fitem.name + " を +" + fres.level + " に強化した！");
      }
      viewForge();
      return;
    }
    var equipBtn = closest("[data-forge-equip]");
    if (equipBtn) { Core.equip(save, equipBtn.getAttribute("data-forge-equip")); persist(); viewForge(); return; }
    var unequipBtn = closest("[data-forge-unequip]");
    if (unequipBtn) { Core.unequip(save, unequipBtn.getAttribute("data-forge-unequip")); persist(); viewForge(); return; }
    var closeBtn = closest("[data-close]");
    if (closeBtn) { viewHome(0); return; }
    /* ---- マネタイズ第1波: ゲート / 親モード / 管理者 / プロフィール / 模試 ---- */
    var sinceBtn = closest("[data-since]");
    if (sinceBtn) {
      // フッターの Since 表記を5回タップで管理者設定の入室ゲートへ (通常の画面では目立たない隠し入口)
      sinceTapCount += 1;
      if (sinceTapCount >= 5) {
        sinceTapCount = 0;
        if (adminUnlocked) viewAdmin(); else showGate("admin");
      }
      return;
    }
    var pgBtn = closest("[data-parentgate]");
    if (pgBtn) { if (parentUnlocked) viewParent(); else showGate("parent"); return; }
    var peBtn = closest("[data-parentexit]");
    if (peBtn) { viewHome(0); return; }
    var pshBtn = closest("[data-printsheet]");
    if (pshBtn) { viewPrintSheet(); return; }
    var prnBtn = closest("[data-print]");
    if (prnBtn) { if (typeof window !== "undefined" && window.print) window.print(); return; }
    var rcBtn = closest("[data-reportcard]");
    if (rcBtn) { viewReportCard(); return; }
    var edBtn = closest("[data-examdone]");
    if (edBtn) { save.examDone = true; persist(); viewParent(); return; }
    var gbBtn = closest("[data-goback]");
    if (gbBtn) { stopSeriousTimer(); viewHome(takePendingLoginGot()); return; }
    var smBtn = closest("[data-simple]");
    if (smBtn) { viewSimpleGrades(); return; }
    var smGradeBtn = closest("[data-simple-grade]");
    if (smGradeBtn) { startSimple(smGradeBtn.getAttribute("data-simple-grade")); return; }
    var smChoiceBtn = closest("[data-simple-choice]");
    if (smChoiceBtn) {
      if (simpleSession && simpleSession.picked === null) {
        simpleSession.picked = smChoiceBtn.getAttribute("data-simple-choice");
        if (simpleSession.picked === simpleSession.questions[simpleSession.idx].answer) simpleSession.correct += 1;
        viewSimplePlay();
      }
      return;
    }
    var smNextBtn = closest("[data-simple-next]");
    if (smNextBtn) {
      if (simpleSession) {
        simpleSession.idx += 1; simpleSession.picked = null;
        if (simpleSession.idx >= simpleSession.questions.length) viewSimpleResult();
        else viewSimplePlay();
      }
      return;
    }
    var gtBtn = closest("[data-gotop]");
    if (gtBtn) { viewName(0); return; }
    var reloadBtn = closest("[data-reload]");
    if (reloadBtn) { forceUpdateApp(); return; }
    var updNoticeBtn = closest("[data-updatenotice]");
    if (updNoticeBtn) { updateNotice = null; viewHome(0); return; }
    var goalBtn = closest("[data-goal]");
    if (goalBtn) { save.settings.dailyGoal = +goalBtn.getAttribute("data-goal"); persist(); viewSettings(); return; }
    var colorBtn = closest("[data-colormode]");
    if (colorBtn) { try { storage.setItem(COLOR_MODE_KEY, colorBtn.getAttribute("data-colormode")); } catch (e) {} applyColorMode(); viewSettings(); return; }
    var bandBtn = closest("[data-bandset]");
    if (bandBtn) { save.settings.themeBand = bandBtn.getAttribute("data-bandset"); persist(); applyThemeBand(); viewSettings(); return; }
    var diffBtn = closest("[data-diff]");
    if (diffBtn) { save.questDifficulty = diffBtn.getAttribute("data-diff"); persist(); viewQuests(); return; }
    var hcDiffBtn = closest("[data-hcdiff]");
    if (hcDiffBtn) { hcDifficulty = hcDiffBtn.getAttribute("data-hcdiff"); viewQuests(); return; }
    var endlessBtn = closest("[data-endless]");
    if (endlessBtn) { startEndless(); return; }
    var hcStartBtn = closest("[data-hcstart]");
    if (hcStartBtn) { startHardcore(); return; }
    var rushSetupBtn = closest("[data-rushsetup]");
    if (rushSetupBtn) { viewRushSetup(); return; }
    var rushModeBtn = closest("[data-rushmode]");
    if (rushModeBtn) { rushModeSel = rushModeBtn.getAttribute("data-rushmode") === "continuous" ? "continuous" : "set"; viewRushSetup(); return; }
    var rushTargetBtn = closest("[data-rushtarget]");
    if (rushTargetBtn) {
      var rt = rushTargetBtn.getAttribute("data-rushtarget");
      startRush(rt === "all" ? "all" : +rt, rushModeSel);
      return;
    }
    var endlessQuitBtn = closest("[data-endlessquit]");
    if (endlessQuitBtn) { if (session) { session.aborted = true; finishQuest(); } return; }
    var psBtn = closest("[data-pswitch]");
    if (psBtn) { doSwitchProfile(+psBtn.getAttribute("data-pswitch")); return; }
    var pnBtn = closest("[data-pnew]");
    if (pnBtn) { viewProfileNew(); return; }
    var pcBtn = closest("[data-pcreate]");
    if (pcBtn) {
      var pinp = document.getElementById("new-profile-name");
      var res = Core.addProfile(save, pinp && typeof pinp.value === "string" ? pinp.value : "");
      if (res.ok) { persist(); doSwitchProfile(res.index); }
      else viewProfileNew();
      return;
    }
    var prBtn = closest("[data-prename]");
    if (prBtn) {
      var pidx = +prBtn.getAttribute("data-prename");
      var rinp = document.getElementById("pname-" + pidx);
      Core.renameProfile(save, pidx, rinp && typeof rinp.value === "string" ? rinp.value : "");
      persist();
      viewParent();
      return;
    }
    var paBtn = closest("[data-padd]");
    if (paBtn) {
      var ainp = document.getElementById("pnew-name");
      var ares = Core.addProfile(save, ainp && typeof ainp.value === "string" ? ainp.value : "");
      if (ares.ok) persist();
      viewParent();
      return;
    }
    var esBtn = closest("[data-examstart]");
    if (esBtn) {
      if (!Core.canStartExam(save, adminSettings).allowed) { viewHome(0); return; } // ロック時は入口側で案内を出す
      var eqs = buildExamSet();
      if (!eqs.length) { alert("問題が足りないみたいです"); return; }
      Core.startExam(save, currentKankenGrade(), eqs, Date.now());
      persist();
      trackEvent("exam_start", { grade: currentKankenGrade(), count: eqs.length });
      examPhase = "ask"; examPhaseIdx = -1;
      viewExamPlay();
      return;
    }
    var erBtn = closest("[data-examresume]");
    if (erBtn) { examPhase = "ask"; examPhaseIdx = -1; viewExamPlay(); return; }
    var eaBtn = closest("[data-examabandon]");
    if (eaBtn) {
      if (confirm("模試をやめますか？この模試の記録は消えます。")) {
        Core.abandonExam(save); persist(); viewHome(0);
      }
      return;
    }
    var eqBtn = closest("[data-examquit]");
    if (eqBtn) { viewHome(0); return; } // 中断: 進行中の模試はセーブに残り、再開できる
    var ecBtn = closest("[data-examchoice]");
    if (ecBtn) {
      var curE = Core.examState(save).current;
      if (curE) {
        var itemE = curE.items[curE.idx];
        var resE = itemE && ecBtn.getAttribute("data-examchoice") === itemE.q.answer ? "○" : "×";
        var moreE = Core.answerExamItem(save, resE);
        persist();
        if (moreE) viewExamPlay(); else finishExamFlow();
      }
      return;
    }
    var escBtn = closest("[data-examscore]");
    if (escBtn) {
      var moreS = Core.answerExamItem(save, escBtn.getAttribute("data-examscore"));
      persist();
      if (moreS) viewExamPlay(); else finishExamFlow();
      return;
    }
    var ervBtn = closest("[data-examreview]");
    if (ervBtn) { viewReview(); return; }
    /* ---- シリアスモード (第2波) ---- */
    var sHome = closest("[data-serious]");
    if (sHome) { viewSeriousHome(); return; }
    var sStart = closest("[data-serious-start]");
    if (sStart) { viewSeriousStart(sStart.getAttribute("data-serious-start")); return; }
    var sGo = closest("[data-serious-go]");
    if (sGo) { startSeriousFlow(sGo.getAttribute("data-kind"), sGo.getAttribute("data-serious-go")); return; }
    var sResume = closest("[data-serious-resume]");
    if (sResume) { seriousSectionMsg = null; viewSeriousPlay(); return; }
    var sAbandon = closest("[data-serious-abandon]");
    if (sAbandon) {
      var sCur = Core.seriousState(save).current;
      var abMsg = sCur && sCur.kind === "trial"
        ? "このテストを やめますか？（途中の答えは 消えます。使った お試しチケットは もどらないよ）"
        : "このテストを やめますか？（途中の答えは 消えます）";
      if (confirm(abMsg)) { Core.abandonSerious(save); persist(); viewSeriousHome(); }
      return;
    }
    var sPause = closest("[data-serious-pause]");
    if (sPause) { stopSeriousTimer(); viewSeriousHome(); return; }
    var sCont = closest("[data-serious-continue]");
    if (sCont) { seriousSectionMsg = null; viewSeriousPlay(); return; }
    var sChoice = closest("[data-serious-choice]");
    if (sChoice) {
      var scur = Core.seriousState(save).current;
      if (scur && scur.items[scur.idx]) {
        var sq = scur.items[scur.idx].q;
        advanceSerious(sChoice.getAttribute("data-serious-choice") === sq.answer ? "○" : "×");
      }
      return;
    }
    var sScore = closest("[data-serious-score]");
    if (sScore) { advanceSerious(sScore.getAttribute("data-serious-score")); return; }
    var sReview = closest("[data-serious-review]");
    if (sReview) { var sqs = buildSeriousReviewQuest(seriousLastRecord); if (sqs.length) startQuest(sqs, { label: "弱点ふくしゅう" }); else viewReview(); return; }
    var sProp = closest("[data-seriouspropose]");
    if (sProp) {
      Core.markSeriousProposed(save, currentKankenGrade()); persist();
      if (sProp.getAttribute("data-seriouspropose") === "go") viewSeriousHome(); else viewHome(0);
      return;
    }
    /* ---- パーティモード (家族クイズ対戦) ---- */
    var pqModes = closest("[data-pq-modes]");
    if (pqModes) { viewPartyModes(); return; }
    var pqMode = closest("[data-pq-mode]");
    if (pqMode) { partySetup = defaultPartySetup(pqMode.getAttribute("data-pq-mode")); viewPartySetup(); return; }
    var pqCount = closest("[data-pq-count]");
    if (pqCount) {
      partySetup.count = +pqCount.getAttribute("data-pq-count");
      if (partySetup.masterIndex >= partySetup.count) partySetup.masterIndex = 0;
      viewPartySetup();
      return;
    }
    var pqPick = closest("[data-pq-pick]");
    if (pqPick) {
      var parts = pqPick.getAttribute("data-pq-pick").split(":");
      var slot = +parts[0], pidx = +parts[1];
      // 同じプロフィールを他の枠が使っていたら、その枠はゲストに戻す (重複参加の防止)
      partySetup.picks.forEach(function (pk, i) {
        if (i !== slot && pk.kind === "profile" && pk.index === pidx) partySetup.picks[i] = { kind: "guest", name: "プレイヤー" + (i + 1) };
      });
      partySetup.picks[slot] = { kind: "profile", index: pidx };
      if (partySetup.drafts) partySetup.drafts[slot] = ""; // プロフィールを明示的に選んだら、その枠の入力中のゲスト名は消す
      viewPartySetup();
      return;
    }
    var pqGuest = closest("[data-pq-guest]");
    if (pqGuest) {
      var gslot = +pqGuest.getAttribute("data-pq-guest");
      var ginp = document.getElementById("pq-guest-" + gslot);
      var gname = ginp && typeof ginp.value === "string" ? ginp.value.trim() : "";
      partySetup.picks[gslot] = { kind: "guest", name: gname || ("プレイヤー" + (gslot + 1)) };
      if (partySetup.drafts) partySetup.drafts[gslot] = ""; // 確定したので下書きは消す
      viewPartySetup();
      return;
    }
    var pqMaster = closest("[data-pq-master]");
    if (pqMaster) { partySetup.masterIndex = +pqMaster.getAttribute("data-pq-master"); viewPartySetup(); return; }
    var pqHcDiff = closest("[data-pq-hcdiff]");
    if (pqHcDiff) { partySetup.hcDifficulty = pqHcDiff.getAttribute("data-pq-hcdiff"); viewPartySetup(); return; }
    var pqStop = closest("[data-pq-stop]");
    if (pqStop) { if (partyMatch) { Core.partyForceFinish(partyMatch); clearPartyBombTimer(); viewPartyResult(); } return; }
    var pqStart = closest("[data-pq-start]");
    if (pqStart) { startPartyMatch(); return; }
    var pqChoice = closest("[data-pq-choice]");
    if (pqChoice) {
      var curP = Core.partyCurrent(partyMatch);
      if (curP && partyPhase === "ask") {
        partyPicked = pqChoice.getAttribute("data-pq-choice");
        advanceParty(partyPicked === curP.question.answer);
      }
      return;
    }
    var pqJudge = closest("[data-pq-judge]");
    if (pqJudge) { advanceParty(pqJudge.getAttribute("data-pq-judge") === "○"); return; }
    var pqItem = closest("[data-pq-item]");
    if (pqItem) {
      if (partyMatch && partyPhase === "ask") {
        var ires = Core.partyUseItem(partyMatch, pqItem.getAttribute("data-pq-item"), Math.random);
        if (ires.ok) {
          if (ires.kind === "hint") partyHintText = ires.hint;
          if (ires.kind === "pass") { partyShuffled = null; partyCurQ = null; partyHintText = null; }
          viewPartyPlay();
        }
      }
      return;
    }
    var pqNext = closest("[data-pq-next]");
    if (pqNext) {
      partyPhase = "ask"; partyPicked = null; partyShuffled = null; partyHintText = null;
      if (partyMatch && partyMatch.finished) viewPartyResult();
      else { if (partyMatch && partyMatch.mode === "bomb") startPartyBombTimer(); viewPartyPlay(); }
      return;
    }
    if (t.classList && t.classList.contains("navbtn")) {
      clearPartyBombTimer();
      var v = t.getAttribute("data-nav");
      if (v === "home") viewHome(0);
      else if (v === "quests") viewQuests();
      else if (v === "forge") viewForge();
      else if (v === "zukan") viewZukan();
      else if (v === "party") viewParty();
      else if (v === "gacha") viewGacha();
      else if (v === "review") viewReview();
      else if (v === "settings") viewSettings();
    }
  });

  /* ================= 初期化 ================= */
  var prevLoginDate = save.streak.lastLogin; // loginBonus で上書きされる前に、前回ログイン日を控える
  sessionLoginGap = (prevLoginDate && prevLoginDate !== today) ? Core.diffDays(prevLoginDate, today) : null;
  var loginGot = Core.loginBonus(save, today);
  persist();
  ensureTodayQuests();
  checkUpdateNotice(); // 版数が変わっていたら、ホームで「新しくなったよ」を1回出す
  applyColorMode(); // ダーク/ライト (自動/ライト/ダーク) を端末ローカル設定から適用する
  applyThemeBand(); // 選択級の帯のテーマで開始する (名前入力画面は級未選択だが、帯は保存済み級から導出され小学生帯=子猫が既定)
  var terms = (window.MojiStats && window.MojiStats.termsState) ? window.MojiStats.termsState(storage) : { agreed: false };
  if (!account) viewAccountGate(loginGot); // まずまなびの星で名前を付ける動線 (3.750)
  else if (!terms && !(save.player && save.player.nameSet)) viewTerms(loginGot); // 新規プレイヤーは規約同意 (おうちの人向け) から。既存プレイヤーは親モードで同意できる
  else if (save.player && save.player.nameSet) viewHome(loginGot);
  else viewName(loginGot); // 初回は名前入力から
  // 管理者設定ページへの隠し入口 (URLパラメータ ?admin=1)。通常の画面からは見えない
  try {
    if (window.location && location.search && location.search.indexOf("admin") >= 0) showGate("admin");
  } catch (e) { /* 隠し入口の失敗でゲームを止めない */ }
  initStats(); // 訪問者数・冒険者数カウンター (非同期。失敗したら表示しないだけ)
  if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
})();
