/* もじのくに 第1弾 コアロジック (DOM非依存。ブラウザ/Node両対応) */
(function (global) {
  "use strict";

  var SAVE_KEY = "mojinokuni-save-v1";
  /* アプリの版数 (正本はここだけ)。小数形式の文字列 "X.YYY" で持つ。採番ルール (小数部は3桁固定、
     2026-12-05 改訂: 変わりすぎるため2桁→3桁。旧2桁の 3.51 は 3.510 と書く):
     バグ修正 = 小数第3位を +1 (3.510 → 3.511)／機能追加などのマイナーアップ = 小数第2位を +1 し
     第3位は 0 に戻す (3.511 → 3.520)／メジャーアップ = 整数部を +1 し小数部は 000 (3.520 → 4.000)。
     フッター表示はこの値を出し、SWキャッシュ名は "mojinokuni-v" + この文字列と一致させること
     (sw.js はこの定数を参照できないため、test_version.js が両者の一致を検証する) */
  var APP_VERSION = "3.710";
  var QUESTIONS_PER_QUEST = 10;
  var LOGIN_STONES = 10;
  var TICKET_MAX = 3;
  var CONQUER_COUNT = 5; // 5回正解で「制覇」
  /* ○の再登場間隔の梯子 (日数): 正解1回目→3日, 2回目→7日, 3回目→14日, 4回目→30日。
     段階は正解回数 (m.correct) から導出するので、セーブに段階を持たず既存セーブと互換。
     制覇 (5回目) で再登場は終了する (due=null) ため、梯子の最終段30日が上限になる */
  var CORRECT_INTERVALS = [3, 7, 14, 30];
  var CLEAR_BONUS_STONES = 10; // 3.650: 5→10 に増量 (毎日遊ぶ子が1〜2日に1回ガチャを引ける水準へ)
  var WRONG_MONEY = 3; // 間違えてもお金は少し入る (負けてもゼロにしない)
  var DEFAULT_NAME = "ぼうけんしゃ"; // 名前未入力のときの仮名
  var NAME_MAX = 12;
  /* 経験値: 「やった量の見える化」。回答1件ごとに +1、正解はさらに +2 (=正解×2+回答×1)。
     回答履歴 (history) から算出するので、既存セーブでもそのまま初期計算できる */
  var XP_PER_ANSWER = 1;
  var XP_PER_CORRECT = 2;

  /* ---------- 日付ユーティリティ (ローカル日付) ---------- */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function todayStr(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function parseDate(s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) { var d = parseDate(s); d.setDate(d.getDate() + n); return todayStr(d); }
  function diffDays(fromS, toS) {
    return Math.round((parseDate(toS) - parseDate(fromS)) / 86400000);
  }

  /* ---------- モンスターのタイプ (部首→タイプ) ---------- */
  var TYPE_BY_RADICAL = {
    "みず": ["氵", "水", "冫", "雨", "川"],
    "もり": ["木", "艹", "艸", "竹", "禾", "米", "田", "豆", "酉"],
    "ひ": ["火", "灬", "日", "光"],
    "つち": ["土", "石", "山", "厂", "广", "阜"],
    "かね": ["金", "刂", "刀", "戈", "斤", "干"],
    "ひと": ["亻", "人", "入", "儿", "女", "子", "士", "父", "臣", "身"],
    "ことば": ["言", "口", "曰", "音", "耳", "辛"],
    "そら": ["宀", "穴", "羽", "飛", "鳥", "雨"],
    "みち": ["辶", "廴", "彳", "行", "走", "足", "車", "舟"],
    "こころ": ["心", "忄"],
    "どうぶつ": ["犭", "犬", "牛", "馬", "魚", "虫", "貝", "羊", "豕", "鹿", "比"],
    "たべもの": ["食", "飠"],
    "いと": ["糸", "巾", "衣", "韋"],
    "て": ["手", "扌", "力", "攵", "支", "殳"],
    "め": ["目", "見", "頁", "白"]
  };
  var RADICAL_TYPE = {};
  Object.keys(TYPE_BY_RADICAL).forEach(function (t) {
    TYPE_BY_RADICAL[t].forEach(function (r) { if (!RADICAL_TYPE[r]) RADICAL_TYPE[r] = t; });
  });
  function typeOf(entry) { return RADICAL_TYPE[entry.rad] || "ふつう"; }

  var RADICAL_NAMES = {
    "氵": "さんずい", "亻": "にんべん", "扌": "てへん", "忄": "りっしんべん", "艹": "くさかんむり",
    "艸": "くさかんむり", "辶": "しんにょう", "阝": "こざとへん／おおざと", "宀": "うかんむり",
    "刂": "りっとう", "灬": "れっか", "冫": "にすい", "彳": "ぎょうにんべん", "礻": "しめすへん",
    "衤": "ころもへん", "犭": "けものへん", "王": "たまへん", "飠": "しょくへん"
  };
  function radicalName(entry) {
    return RADICAL_NAMES[entry.rad] || (entry.rad + "（部首）");
  }

  /* ---------- モンスターの見た目 (部首タイプ×色×飾りの組み合わせ生成) ---------- */
  var PALETTE = ["#ef6461", "#f2a541", "#f7d154", "#7bc96f", "#3fa7a3", "#4f83cc", "#7d6fc4", "#d96fb0", "#8a6642", "#5b8c5a", "#e07a3f", "#48a9a1"];
  var SHAPE_BY_TYPE = {
    "みず": "drop", "もり": "leaf", "ひ": "flame", "つち": "rock", "かね": "hex",
    "ひと": "round", "ことば": "bubble", "そら": "cloud", "みち": "oval", "こころ": "heart",
    "どうぶつ": "round", "たべもの": "apple", "いと": "spool", "て": "round", "め": "eye",
    "ふつう": "blob"
  };
  function hashCode(str) {
    var h = 0; for (var i = 0; i < str.length; i++) { h = (h * 31 + str.charCodeAt(i)) >>> 0; } return h;
  }
  /* ランクは学年から導出する: 1-2年=★1 / 3-4年=★2 / 5-6年=★3 (高学年の字ほど強そうな見た目になる) */
  function monsterRank(entry) {
    var g = entry.g || 1;
    return g <= 2 ? 1 : g <= 4 ? 2 : 3;
  }
  /* 表情 (mood): 0 にっこり / 1 ふつう / 2 眠そう / 3 びっくり / 4 ドヤ / 5 怒り。
     ランク帯ごとの候補からハッシュで決定的に選ぶ (低ランクは可愛い系、高ランクは強そうな系に寄る) */
  var MOOD_POOLS = {
    1: [0, 1, 2, 3],
    2: [1, 4, 3, 0],
    3: [5, 4, 1]
  };
  /* mood -> 顔パーツ (eyes は拡張: 0 丸目 / 1 ひとつ目 / 2 にっこり閉じ目 / 3 つり目 / 4 半目 / 5 大きな目 / 6 細目、
     mouth: 0 笑い / 1 ほほえみ / 2 ニヤリ / 3 開いた口 / 4 への字 / 5 小さい丸口、brow: 0 なし / 1 上がり眉 / 2 怒り眉) */
  var MOOD_FACE = {
    0: { eyes: 2, mouth: 0, brow: 0 },
    1: { eyes: 0, mouth: 1, brow: 0 },
    2: { eyes: 4, mouth: 5, brow: 0 },
    3: { eyes: 5, mouth: 3, brow: 1 },
    4: { eyes: 6, mouth: 2, brow: 0 },
    5: { eyes: 3, mouth: 4, brow: 2 }
  };
  /* 模様は部首タイプ別 (ふつう はハッシュで dots/stripe/none から選ぶ) */
  var PATTERN_BY_TYPE = {
    "みず": "wave", "もり": "dots", "ひ": "flame", "つち": "crack", "かね": "sparkle",
    "ひと": "stripe", "ことば": "stripe", "そら": "sparkle", "みち": "stripe", "こころ": "dots",
    "どうぶつ": "dots", "たべもの": "dots", "いと": "stripe", "て": "dots", "め": "none",
    "ふつう": null
  };
  /* 色違い個体の専用パレット (通常パレットとは重ならない色だけを使う) */
  var SHINY_PALETTE = ["#ffd94d", "#ff8ac2", "#7ef0d4", "#b18cff", "#ff9d5c", "#6fd3ff", "#c6f16d", "#ff6b6b"];
  /* 輪郭の特徴 (突起): 未遭遇のシルエットでも輪郭で見分けがつくようにするための、
     本体の後ろに敷く突起パーツ。グレーの丸い形ばかりで似通う問題への対策。
     タイプで決まるもの (どうぶつ=耳 / みず=ひれ / そら=翼 / ひ=まがたま角) を優先し、
     それ以外はハッシュで決定的に選ぶ。めタイプ (目玉の形) だけは突起なし。
     カラー版とシルエットで同じ outline を使うため、両者の輪郭は一致する */
  var OUTLINE_BY_TYPE = { "どうぶつ": "ears", "みず": "fin", "そら": "wings", "ひ": "horns2" };
  var OUTLINE_POOL = ["ears", "spikes", "tail", "wings", "antennae", "tuft", "fin", "horns2"];
  function monsterLook(entry, shiny) {
    var type = typeOf(entry);
    var h = hashCode(entry.k + entry.rad);
    var rank = monsterRank(entry);
    var pool = MOOD_POOLS[rank];
    var mood = pool[(h >> 5) % pool.length];
    var face = MOOD_FACE[mood];
    var pattern = PATTERN_BY_TYPE[type];
    if (pattern === null || pattern === undefined) pattern = ["dots", "stripe", "none"][(h >> 7) % 3];
    var outline = "none";
    if (type !== "め") outline = OUTLINE_BY_TYPE[type] || OUTLINE_POOL[(h >> 9) % OUTLINE_POOL.length];
    return {
      type: type,
      shape: SHAPE_BY_TYPE[type] || "blob",
      color: shiny ? SHINY_PALETTE[(h >> 4) % SHINY_PALETTE.length] : PALETTE[h % PALETTE.length],
      deco: h % 5,       // 0:つの 1:はっぱ 2:ほし 3:アンテナ 4:なし
      eyes: type === "め" ? 1 : face.eyes, // めタイプは形に合わせて常にひとつ目
      mouth: face.mouth,
      brow: face.brow,
      mood: mood,
      rank: rank,
      pattern: pattern,
      outline: outline,
      /* 3.570 見た目ブラッシュアップ: 未使用だったハッシュ上位ビットから決定的に選ぶ
         (既存の色・表情・模様・輪郭の割り当ては一切変えない) */
      mark: (h >> 11) % 4,   // 額のマーク: 0 なし / 1 ほし / 2 つき / 3 ほうせき
      cheek: (h >> 13) % 3,  // ほっぺ: 0 なし / 1 ほんのり / 2 そばかす
      belly: ((h >> 16) % 2) === 0, // お腹の白い模様 (約半数)
      shiny: !!shiny
    };
  }

  /* ---------- 色違いレア個体 ----------
     クエスト開始時にバトル単位で 5% 抽選する (隠し強敵が出るバトルでは抽選しない)。
     色違いバトルを倒しきると、出てきた漢字すべてに色違い記録 (monsters[k].shiny) が付く。
     倒しきれなかった (逃げられた) 場合は記録しない。強さ・報酬は通常個体と同一。 */
  var SHINY_RATE = 0.05;
  /* rate を渡すとその確率で抽選する (難易度によるレアリティ連動用。省略時は通常率) */
  function rollShinyEncounter(rng, rate) { return rng() < (typeof rate === "number" ? rate : SHINY_RATE); }
  function hasShiny(save, kanji) {
    var m = save.monsters[kanji];
    return !!(m && m.shiny);
  }
  function recordShinyDefeat(save, kanjis) {
    var newly = [];
    (kanjis || []).forEach(function (k) {
      var m = monsterState(save, k);
      if (!m.shiny) { m.shiny = true; newly.push(k); }
    });
    return newly;
  }

  /* ---------- セーブデータ ---------- */
  function defaultSave() {
    return {
      version: 1,
      createdAt: todayStr(),
      grade: 6, // 選択中の漢検の級 (6=六級 / 5=五級)。旧セーブは loadSave が 6 で補完する
      premium: false, // プレミアム (買い切りDLC等) の購入済みフラグ。端末 (アカウント) 単位で持ち、プロフィール間で共通
      player: { name: "", nameSet: false },
      examDate: "2027-02-14",
      examDone: false, // 本番が終わったことの記録 (3.550)。次級パスの案内表示の条件に使う。旧セーブは loadSave が false で補完
      settings: { ticketAuto: true, sound: true, furigana: true, dailyGoal: 30, themeBand: "auto" }, // 利用者設定 (3.580): 効果音/ふりがな/1日の目標問題数/テーマ帯の手動指定。旧セーブは normalizeProfile が中身まで補完する
      wallet: { stones: 0, money: 0, materials: {} },
      questDifficulty: "normal", // 冒険モードの難易度 (easy/normal/hard)。旧セーブは loadSave が normal で補完
      challenge: { endlessBest: { score: 0, count: 0 }, hardcoreBest: { easy: 0, normal: 0, hard: 0 }, hardcoreClears: { easy: 0, normal: 0, hard: 0 } }, // 冒険のエンドレス/ハードコア記録 (3.60)。旧セーブは補完される
      equipment: { owned: {}, equipped: { weapon: null, armor: null } }, // owned: itemId -> 強化段階(0=+0) / プロトタイプ2: 鍛冶屋
      streak: { count: 0, lastStudy: null, tickets: 1, lastLogin: null, studyDates: [], ticketUsed: [] },
      monsters: {},   // kanji -> {correct, defeats, firstDefeated, lastResult, due, stamps:{on,kun,shape}}
      history: [],    // {date, qid, kanji, field, result}
      questClears: {},// questKey -> {count, best, last}
      today: { date: null, list: [] },
      badges: {},     // badgeId -> date
      secret: { encounters: 0, defeats: 0, firstDefeated: null, lastDefeated: null, title: null }, // 隠し強敵「いぬ〇きち」: 出現回数/討伐回数/初討伐日/最終討伐日/授けられた二つ名。旧セーブは loadSave と secretState が補完
      chapterClears: {},
      bossClears: {}, // 章ボスの討伐記録 (分野 -> 日付。3.590)。旧セーブは loadSave が {} で補完する
      support: { owned: {}, formation: [] }, // プロトタイプ3: サポート所持 {id:{count,firstAt}} と編成 (最大3人)。旧セーブは loadSave が補完
      choco: { seen: {}, greetDate: null, tips: {} }, // 案内キャラ「チョコ」: seen = 節目キー -> 表示した日 / greetDate = 初回あいさつを出した日 / tips = アドバイス表示済み (tipId -> 日付、プロフィールごと1回だけ)
      exam: { history: [], current: null }, // 模試 (こどもモード): history = 結果の記録 (プロフィールごと) / current = 進行中の模試 (中断・再開用)。旧セーブは loadSave が補完
      serious: { tickets: { "6": 1, "5": 1 }, current: null, history: [], mastered: {}, suggest: {} }, // シリアスモード (第2波): お試しチケット (級ごと1枚) / 進行中の受験 / 結果の記録 / 模試で正解できた漢字 / チケット提案の表示記録。旧セーブは loadSave が補完
      questRotation: { lastKeys: [] }, // クエスト出題ローテーション (3.600): 前回のクエストで出た問題のキー一覧。次回の出題で後回しにするためだけの記録で、学習データ (SRS・図鑑・報酬) には影響しない。旧セーブは normalizeProfile が補完
      rushClears: {}, // 下の級ラッシュの級バンド制覇記録 (学年 -> 日付。3.611)。旧セーブは loadSave が補完
      rushBest: 0, // 下の級ラッシュ連続モードの自己ベスト (最大連続正解。3.611)。旧セーブは loadSave が補完
      introSeen: false, // はじめの一歩 (3.660): 初回案内を一度でも見たか。旧セーブは normalizeProfile が補完
      deferredWrites: [], // 書き取り保留 (外出先で紙が無いとき用): [{qid,question,answer,reading,kanjis,date}]。×記録にはしない。旧セーブは normalizeProfile が補完
      finalMode: { runs: 0, lastDate: null, totalQuestions: 0, totalCorrect: 0 } // 直前モード重点周回の記録 (回数/最終日/累計問題数・正解数)。学習データ本体は通常クエストと同じSRSに記録し、ここは回数の記録だけ。旧セーブは normalizeProfile が補完
    };
  }
  /* ---------- マルチプロフィール対応のセーブ読み書き ----------
     保存形式 (SAVE_KEY の中身) は2通り:
       旧形式: プレイヤー1人分のセーブそのもの (従来形式。そのまま読み込める)
       新形式 (コンテナ): { version: 2, premium, activeProfile, profiles: [プレイヤーセーブ, ...] }
     loadSave は常に「アクティブなプロフィールのセーブ」を返し、そこへ
     profileMeta = { active, profiles } を付ける (profiles は全員分の配列への参照)。
     既存コードは従来どおり save.player / save.monsters 等を触ればよく、
     storeSave が保存時にコンテナへ畳み直す。premium は端末 (アカウント) 単位で
     コンテナ側が正本になり、作業用セーブにも .premium として写す。
     旧形式で読み込んだ場合は自動移行し、現在のプレイヤーが1人目になる */
  function normalizeProfile(p) {
    var d = defaultSave();
    for (var k in d) { if (p[k] === undefined) p[k] = d[k]; }
    /* ネストした欠損への防御 (3.571 B-1): 主要なサブオブジェクトは中身も既定値で補完する。
       旧形式セーブや破損データで streak.studyDates 等が欠けても落ちないようにする */
    ["player", "settings", "wallet", "streak", "equipment", "challenge", "choco", "exam", "serious", "support", "today", "questRotation", "finalMode"].forEach(function (k) {
      if (p[k] && typeof p[k] === "object" && d[k] && typeof d[k] === "object") {
        for (var k2 in d[k]) { if (p[k][k2] === undefined) p[k][k2] = d[k][k2]; }
      }
    });
    if (p.challenge) ["endlessBest", "hardcoreBest", "hardcoreClears"].forEach(function (k) {
      if (p.challenge[k] && typeof p.challenge[k] === "object") {
        for (var k3 in d.challenge[k]) { if (p.challenge[k][k3] === undefined) p.challenge[k][k3] = d.challenge[k][k3]; }
      }
    });
    if (p.equipment && p.equipment.equipped === undefined) p.equipment.equipped = d.equipment.equipped;
    if (p.streak) {
      if (!Array.isArray(p.streak.studyDates)) p.streak.studyDates = [];
      if (!Array.isArray(p.streak.ticketUsed)) p.streak.ticketUsed = [];
    }
    if (p.wallet && (!p.wallet.materials || typeof p.wallet.materials !== "object")) p.wallet.materials = {};
    if (!Array.isArray(p.deferredWrites)) p.deferredWrites = [];
    if (p.finalMode) {
      ["runs", "totalQuestions", "totalCorrect"].forEach(function (k) {
        if (typeof p.finalMode[k] !== "number" || !(p.finalMode[k] >= 0)) p.finalMode[k] = 0;
      });
      if (p.finalMode.lastDate !== null && typeof p.finalMode.lastDate !== "string") p.finalMode.lastDate = null;
    }
    if (p.serious && (!p.serious.tickets || typeof p.serious.tickets !== "object")) p.serious.tickets = d.serious.tickets;
    // today.grade は級セレクター追加前の旧セーブには無い。旧セーブは全て六級で遊ばれていたので 6 で補完する
    if (p.today && p.today.grade === undefined) p.today.grade = 6;
    // 色違い記録 (monsters[k].shiny) は後付けフィールド。旧セーブの記録には無いので false で補完する
    if (p.monsters) Object.keys(p.monsters).forEach(function (k) { if (p.monsters[k].shiny === undefined) p.monsters[k].shiny = false; });
    return p;
  }
  // プロフィール単体の保存形 (作業用セーブから profileMeta と premium を外したもの)
  function stripProfileMeta(p) {
    var c = {};
    for (var k in p) { if (k !== "profileMeta" && k !== "premium") c[k] = p[k]; }
    return c;
  }
  function attachProfileMeta(working, profiles, active) {
    working.profileMeta = { active: active, profiles: profiles };
    return working;
  }
  function loadSave(storage) {
    try {
      var raw = storage.getItem(SAVE_KEY);
      if (!raw) {
        var fresh = defaultSave();
        return attachProfileMeta(fresh, [stripProfileMeta(fresh)], 0);
      }
      var s = JSON.parse(raw);
      if (s && Array.isArray(s.profiles) && s.profiles.length) {
        // コンテナ形式: アクティブなプロフィールを作業用セーブとして返す
        var profiles = s.profiles.map(function (p) { return normalizeProfile(p); });
        var active = (typeof s.activeProfile === "number" && s.activeProfile >= 0 && s.activeProfile < profiles.length) ? Math.floor(s.activeProfile) : 0;
        var working = profiles[active];
        working.premium = !!s.premium;
        return attachProfileMeta(working, profiles, active);
      }
      // 旧形式 (単一プロフィール) → 自動移行: 現在のプレイヤーが1人目になる
      var w = normalizeProfile(s);
      w.premium = !!s.premium;
      return attachProfileMeta(w, [stripProfileMeta(w)], 0);
    } catch (e) {
      var d = defaultSave();
      return attachProfileMeta(d, [stripProfileMeta(d)], 0);
    }
  }
  function storeSave(storage, save) {
    if (save && save.profileMeta && Array.isArray(save.profileMeta.profiles) && save.profileMeta.profiles.length) {
      var meta = save.profileMeta;
      meta.profiles[meta.active] = stripProfileMeta(save); // 作業中の変更を確定させる
      storage.setItem(SAVE_KEY, JSON.stringify({
        version: 2, premium: !!save.premium, activeProfile: meta.active, profiles: meta.profiles
      }));
    } else {
      storage.setItem(SAVE_KEY, JSON.stringify(save));
    }
  }

  /* ---------- セーブ引き継ぎコード (3.660) ----------
     形式: "MOJI1." + base64url(payloadJSON)
     payloadJSON: { v:1, at:"<ISO日時>", sha:"<FNV-1a 8桁16進>", data:"<SAVE_KEY の中身の生JSON文字列>" }
     - data はコンテナ形式 (version 2) でも旧形式 (単一プロフィール) でもそのまま入る。
       読み込み時は loadSave に通すので、旧形式は自動移行される。
     - 検証は「書く前」にすべて済ませる: 接頭辞 → base64復号 → JSON解析 → v確認 →
       sha照合 → data の JSON解析 → 構造確認 → 別ストレージでの loadSave 試験。
       どれか1つでも失敗したら本物の storage には一切触らない。
     - base64 は btoa/atob に頼らない自前実装 (テスト用 vm 環境に btoa が無いため)。
       UTF-8 対応で日本語の名前もそのまま入る。 */
  function transferHash(s) {
    var h = 0x811c9dc5; // FNV-1a 32bit
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    var out = h.toString(16);
    while (out.length < 8) out = "0" + out;
    return out;
  }
  var TRANSFER_B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  function transferUtf8Bytes(s) {
    var bytes = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) { bytes.push(c); }
      else if (c < 0x800) { bytes.push(0xc0 | (c >> 6)); bytes.push(0x80 | (c & 0x3f)); }
      else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
        var c2 = s.charCodeAt(i + 1);
        if (c2 >= 0xdc00 && c2 < 0xe000) {
          var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
          bytes.push(0xf0 | (cp >> 18)); bytes.push(0x80 | ((cp >> 12) & 0x3f)); bytes.push(0x80 | ((cp >> 6) & 0x3f)); bytes.push(0x80 | (cp & 0x3f));
          i++;
        } else { bytes.push(0xe0 | (c >> 12)); bytes.push(0x80 | ((c >> 6) & 0x3f)); bytes.push(0x80 | (c & 0x3f)); }
      } else { bytes.push(0xe0 | (c >> 12)); bytes.push(0x80 | ((c >> 6) & 0x3f)); bytes.push(0x80 | (c & 0x3f)); }
    }
    return bytes;
  }
  function transferBytesToUtf8(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) {
      var b = bytes[i];
      if (b < 0x80) { out += String.fromCharCode(b); }
      else if ((b & 0xe0) === 0xc0 && i + 1 < bytes.length) { out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f)); i++; }
      else if ((b & 0xf0) === 0xe0 && i + 2 < bytes.length) { out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)); i += 2; }
      else if ((b & 0xf8) === 0xf0 && i + 3 < bytes.length) {
        var cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12) | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
        i += 3;
      } else { return null; } // 不正なUTF-8
    }
    return out;
  }
  function transferB64Encode(str) {
    var bytes = transferUtf8Bytes(str);
    var out = "";
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      out += TRANSFER_B64[b0 >> 2];
      out += TRANSFER_B64[((b0 & 0x03) << 4) | (b1 >> 4)];
      if (i + 1 < bytes.length) out += TRANSFER_B64[((b1 & 0x0f) << 2) | (b2 >> 6)];
      if (i + 2 < bytes.length) out += TRANSFER_B64[b2 & 0x3f];
    }
    return out; // パディングなし (base64url)
  }
  function transferB64Decode(str) {
    var bytes = [];
    var acc = 0, bits = 0;
    for (var i = 0; i < str.length; i++) {
      var v = TRANSFER_B64.indexOf(str[i]);
      if (v < 0) return null; // 許されない文字
      acc = (acc << 6) | v;
      bits += 6;
      if (bits >= 8) { bits -= 8; bytes.push((acc >> bits) & 0xff); }
    }
    if (bits >= 6) return null; // 余りビットが多すぎる = 壊れた文字列
    return transferBytesToUtf8(bytes);
  }
  // コードの中身の概要 (確認画面用)。data は JSON.parse 済みのセーブ
  function transferInfo(data, at) {
    var profiles = [];
    if (data && Array.isArray(data.profiles) && data.profiles.length) {
      profiles = data.profiles.map(function (p) {
        return { name: (p && p.player && p.player.name) ? String(p.player.name) : DEFAULT_NAME, createdAt: (p && p.createdAt) || null };
      });
    } else {
      profiles = [{ name: (data && data.player && data.player.name) ? String(data.player.name) : DEFAULT_NAME, createdAt: (data && data.createdAt) || null }];
    }
    return { profiles: profiles, exportedAt: at || null, premium: !!(data && data.premium) };
  }
  // コードを出す。セーブが無ければ null。生JSONが壊れていれば null (壊れたコードを作らない)
  function makeTransferCode(storage) {
    var raw = null;
    try { raw = storage.getItem(SAVE_KEY); } catch (e) { raw = null; }
    if (!raw) return null;
    try { var chk = JSON.parse(raw); if (!chk || typeof chk !== "object" || Array.isArray(chk)) return null; } catch (e) { return null; }
    var payload = { v: 1, at: new Date().toISOString(), sha: transferHash(raw), data: raw };
    return "MOJI1." + transferB64Encode(JSON.stringify(payload));
  }
  // コードを読む (検証のみ。storage には触らない)。成功時は { ok:true, info, data }、失敗時は { ok:false, error }
  function parseTransferCode(code) {
    if (typeof code !== "string") return { ok: false, error: "コードが文字ではありません" };
    var c = code.replace(/\s+/g, "");
    if (!c) return { ok: false, error: "コードが空です" };
    if (c.slice(0, 6) !== "MOJI1.") return { ok: false, error: "このコードは「もじのくに」の引き継ぎコードではありません" };
    var payloadStr = transferB64Decode(c.slice(6));
    if (payloadStr === null) return { ok: false, error: "コードが壊れています（読み取れませんでした）" };
    var payload;
    try { payload = JSON.parse(payloadStr); } catch (e) { return { ok: false, error: "コードが壊れています（中身が読めません）" }; }
    if (!payload || payload.v !== 1 || typeof payload.data !== "string" || typeof payload.sha !== "string") return { ok: false, error: "コードの形式がちがいます" };
    if (transferHash(payload.data) !== payload.sha) return { ok: false, error: "コードが壊れています（途中で変わってしまった可能性があります）" };
    var data;
    try { data = JSON.parse(payload.data); } catch (e) { return { ok: false, error: "コードの中のセーブが壊れています" }; }
    if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "コードの中のセーブの形がちがいます" };
    return { ok: true, info: transferInfo(data, payload.at), data: payload.data };
  }
  // コードを入れる。検証に通ってから書き込む。失敗時は storage に一切触らない
  function applyTransferCode(storage, code) {
    var r = parseTransferCode(code);
    if (!r.ok) return r;
    // 書き込む前に、別ストレージで loadSave が通ることを確認する (旧形式はここで移行可否が分かる)
    var probe = {};
    var fake = { getItem: function (k) { return k === SAVE_KEY ? r.data : null; }, setItem: function (k, v) { probe[k] = v; }, removeItem: function (k) { delete probe[k]; } };
    try {
      var check = loadSave(fake);
      if (!check || !check.player || typeof check.player !== "object") throw new Error("load failed");
    } catch (e) {
      return { ok: false, error: "コードは読めましたが、セーブとして読み込めませんでした（今のセーブは変えていません）" };
    }
    storage.setItem(SAVE_KEY, r.data);
    return { ok: true, info: r.info };
  }

  /* ---------- プレイヤー名 ---------- */
  /* 匿名ID (3.671): 遊んだ記録で同名の人を区別するための裏側のID。
     名前の一意チェックはしない (同名OK)。プロフィールごとに1つ持ち、
     セーブ・引き継ぎコードと一緒に移るので、端末を替えても同じ人として数えられる。
     旧セーブには無いので、最初に必要になったときに生成する */
  function ensureAnonId(save) {
    if (!save || typeof save !== "object") return "";
    if (typeof save.anonId !== "string" || !save.anonId) {
      var s = "";
      for (var i = 0; i < 16; i++) s += "0123456789abcdef"[Math.floor(Math.random() * 16)];
      save.anonId = s;
    }
    return save.anonId;
  }
  function playerName(save) {
    var n = save.player && save.player.name ? String(save.player.name) : "";
    return n || DEFAULT_NAME;
  }
  function setPlayerName(save, name) {
    if (!save.player) save.player = { name: "", nameSet: false };
    save.player.name = String(name == null ? "" : name).trim().slice(0, NAME_MAX);
    save.player.nameSet = true; // 空で確定した場合も「入力済み」扱い (仮名で進める)
    return playerName(save);
  }

  /* ---------- レベル / 経験値 ---------- */
  function xpOf(save) {
    var xp = 0;
    (save.history || []).forEach(function (h) {
      xp += XP_PER_ANSWER + (h.result === "○" ? XP_PER_CORRECT : 0);
    });
    return xp;
  }
  // Lv.n になるのに必要な累計XP: 5*n*(n-1) (Lv2=10, Lv3=30, Lv4=60, Lv5=100, Lv10=450...)
  function levelThreshold(level) { return 5 * level * (level - 1); }
  function levelInfo(save) {
    var xp = xpOf(save);
    var level = 1;
    while (levelThreshold(level + 1) <= xp) level += 1;
    var curStart = levelThreshold(level);
    var nextAt = levelThreshold(level + 1);
    return {
      xp: xp, level: level,
      curStart: curStart, nextAt: nextAt,
      progress: xp - curStart, span: nextAt - curStart, toNext: nextAt - xp
    };
  }

  /* ---------- 鍛冶屋・装備 (プロトタイプ2) ----------
     素材は部首タイプ別 (wallet.materials のキー = モンスターのタイプ名)。
     作成コスト: 同じタイプの素材 5個 (= 制覇の5回正解と一致) + お金 (アイテムごとに固定)。
     強化コスト: 段階式。次の段階へは 素材 5 + 現在の段階×2 個、お金は 作成費×(現在の段階+1)。
     強化は +5 まで。
     効果 (3.650 で実効化。設計思想 原則11「ご褒美は効くものだけ」):
       こうげき (atk): バトルのダメージにそのまま加算される (battleAttack の atkBonus)。
       まもり (def): ライフ制モード (エンドレス/一問入魂) で、ミスのライフ減少を防ぐ
                     「盾」に変換される (defShields: def 6 ごとに盾1枚)。 */
  var FORGE_MAX_LEVEL = 5;
  var FORGE_CRAFT_MATERIALS = 5;
  var EQUIPMENT = [
    { id: "mizu-sword",   name: "みずの剣",         slot: "weapon", type: "みず",   stat: "atk", base: 5, per: 2, money: 100 },
    { id: "hi-sword",     name: "ひの剣",           slot: "weapon", type: "ひ",     stat: "atk", base: 7, per: 2, money: 150 },
    { id: "kane-axe",     name: "かねのおの",       slot: "weapon", type: "かね",   stat: "atk", base: 9, per: 3, money: 220 },
    { id: "kotoba-wand",  name: "ことばの杖",       slot: "weapon", type: "ことば", stat: "atk", base: 6, per: 2, money: 120 },
    { id: "te-knuckle",   name: "てのナックル",     slot: "weapon", type: "て",     stat: "atk", base: 6, per: 2, money: 110 },
    { id: "tsuchi-armor", name: "つちのよろい",     slot: "armor",  type: "つち",   stat: "def", base: 5, per: 2, money: 100 },
    { id: "mori-mantle",  name: "もりのマント",     slot: "armor",  type: "もり",   stat: "def", base: 5, per: 2, money: 100 },
    { id: "sora-mantle",  name: "そらのはねマント", slot: "armor",  type: "そら",   stat: "def", base: 7, per: 2, money: 160 },
    { id: "kokoro-robe",  name: "こころのローブ",   slot: "armor",  type: "こころ", stat: "def", base: 6, per: 2, money: 130 },
    { id: "michi-boots",  name: "みちのブーツ",     slot: "armor",  type: "みち",   stat: "def", base: 6, per: 2, money: 120 }
  ];
  var EQUIPMENT_BY_ID = {};
  EQUIPMENT.forEach(function (it) { EQUIPMENT_BY_ID[it.id] = it; });

  function equipmentState(save) {
    if (!save.equipment) save.equipment = { owned: {}, equipped: { weapon: null, armor: null } };
    if (!save.equipment.owned) save.equipment.owned = {};
    if (!save.equipment.equipped) save.equipment.equipped = { weapon: null, armor: null };
    return save.equipment;
  }
  function itemStat(item, level) { return item.base + item.per * (level || 0); }
  /* 次の作成/強化にかかるコスト。作成済みで最大段階なら null (これ以上強化できない) */
  function forgeCost(save, id) {
    var item = EQUIPMENT_BY_ID[id];
    if (!item) return null;
    var eq = equipmentState(save);
    if (!(id in eq.owned)) return { kind: "craft", materials: FORGE_CRAFT_MATERIALS, money: item.money, type: item.type };
    var lv = eq.owned[id];
    if (lv >= FORGE_MAX_LEVEL) return null;
    return { kind: "upgrade", materials: FORGE_CRAFT_MATERIALS + lv * 2, money: item.money * (lv + 1), type: item.type };
  }
  function canForge(save, id) {
    var cost = forgeCost(save, id);
    if (!cost) return { ok: false, reason: "max", cost: null, lackMat: 0, lackMoney: 0 };
    var haveMat = save.wallet.materials[cost.type] || 0;
    var lackMat = Math.max(0, cost.materials - haveMat);
    var lackMoney = Math.max(0, cost.money - save.wallet.money);
    if (lackMat > 0) return { ok: false, reason: "material", cost: cost, lackMat: lackMat, lackMoney: lackMoney };
    if (lackMoney > 0) return { ok: false, reason: "money", cost: cost, lackMat: 0, lackMoney: lackMoney };
    return { ok: true, reason: null, cost: cost, lackMat: 0, lackMoney: 0 };
  }
  /* 作成/強化を実行する。足りない場合は何も消費せず {ok:false,...} を返す */
  function forge(save, id) {
    var chk = canForge(save, id);
    if (!chk.ok) return chk;
    var cost = chk.cost;
    save.wallet.materials[cost.type] -= cost.materials;
    save.wallet.money -= cost.money;
    var eq = equipmentState(save);
    if (cost.kind === "craft") eq.owned[id] = 0;
    else eq.owned[id] += 1;
    return { ok: true, kind: cost.kind, level: eq.owned[id], cost: cost };
  }
  function equip(save, id) {
    var item = EQUIPMENT_BY_ID[id];
    if (!item) return false;
    var eq = equipmentState(save);
    if (!(id in eq.owned)) return false;
    eq.equipped[item.slot] = id;
    return true;
  }
  function unequip(save, slot) {
    var eq = equipmentState(save);
    if (slot in eq.equipped) eq.equipped[slot] = null;
  }
  /* 装備中アイテムの合計ステータス */
  function equipmentStats(save) {
    var eq = equipmentState(save);
    var out = { atk: 0, def: 0 };
    ["weapon", "armor"].forEach(function (slot) {
      var id = eq.equipped[slot];
      var item = id && EQUIPMENT_BY_ID[id];
      if (item) out[item.stat] += itemStat(item, eq.owned[id] || 0);
    });
    return out;
  }
  /* まもり → ライフ制モードの盾の枚数 (3.650)。def 1〜6 で1枚、7〜12 で2枚…と、
     一番弱い防具でも必ず1枚は効くようにする (飾りの効果にしない) */
  function defShields(save) {
    var def = equipmentStats(save).def;
    return def > 0 ? Math.ceil(def / 6) : 0;
  }

  /* ---------- 討伐バトル (プロトタイプ1: 討伐演出) ----------
     1クエスト = 1体のモンスターとの討伐バトル。HPはクエストを通して持ち越し、
     正解で攻撃して減らし、間違えてもプレイヤーはダメージを受けない (第1弾の方針)。
     HP: 問題数 × 10 (10問 → 100)。
     ○ のダメージ: 基本8 + コンボボーナス (連続正解数-1、最大+4) → 8,9,10,11,12,12…
       全問正解だと累計 8,17,27,38,50,62,74,86,98,110 で、ちょうど最終問で倒せる。
     △ (惜しい): ダメージ4。コンボは増えないが途切れもしない。
     × : ダメージ0、コンボは0に戻り、モンスターが逃げかけて HP が少し (最大5) 戻る。
     バトル状態はセッション内だけのもの。セーブ形式には入れない (互換維持)。 */
  var BATTLE_HP_PER_QUESTION = 10;
  var BATTLE_BASE_DAMAGE = 8;
  var BATTLE_COMBO_STEP = 1;
  var BATTLE_COMBO_BONUS_MAX = 4;
  var BATTLE_MID_DAMAGE = 4;
  var BATTLE_HEAL = 5;

  function createBattle(totalQuestions, opts) {
    opts = opts || {};
    var hpPer = opts.hpPerQuestion || BATTLE_HP_PER_QUESTION;
    var maxHp = Math.max(1, totalQuestions || 0) * hpPer;
    return { maxHp: maxHp, hp: maxHp, combo: 0, maxCombo: 0, totalDamage: 0, attacks: 0, defeated: false, damageScale: opts.damageScale || 1, atkBonus: opts.atkBonus || 0 };
  }
  // result: "○" | "△" | "×"。演出用の結果 (ダメージ量など) を返す。
  // atkBonus (3.650): 装備の「こうげき」をダメージに実際に加算する。○ は全額、△ は半分 (切り捨て)。
  // fx.atkBonus に「この一撃で装備が上乗せした量」を入れて、画面で「そうび +○」と見せられるようにする
  function battleAttack(battle, result) {
    var fx = { damage: 0, heal: 0, combo: battle.combo, defeated: battle.defeated, fled: false, mid: false, atkBonus: 0 };
    if (battle.defeated) return fx;
    var scale = battle.damageScale || 1; // 隠し強敵など、相手が強いバトルではダメージも倍率がかかる
    var atk = battle.atkBonus || 0;
    if (result === "○") {
      battle.combo += 1;
      if (battle.combo > battle.maxCombo) battle.maxCombo = battle.combo;
      var dmg = (BATTLE_BASE_DAMAGE + Math.min(battle.combo - 1, BATTLE_COMBO_BONUS_MAX) * BATTLE_COMBO_STEP) * scale + atk;
      battle.hp = Math.max(0, battle.hp - dmg);
      battle.totalDamage += dmg;
      battle.attacks += 1;
      if (battle.hp <= 0) battle.defeated = true;
      fx.damage = dmg; fx.atkBonus = atk;
    } else if (result === "△") {
      var midAtk = Math.floor(atk / 2);
      battle.hp = Math.max(0, battle.hp - (BATTLE_MID_DAMAGE * scale + midAtk));
      battle.totalDamage += BATTLE_MID_DAMAGE * scale + midAtk;
      battle.attacks += 1;
      if (battle.hp <= 0) battle.defeated = true;
      fx.damage = BATTLE_MID_DAMAGE * scale + midAtk; fx.mid = true; fx.atkBonus = midAtk;
    } else { // ×
      battle.combo = 0;
      var heal = Math.min(BATTLE_HEAL, battle.maxHp - battle.hp);
      battle.hp += heal;
      fx.heal = heal; fx.fled = true;
    }
    fx.combo = battle.combo;
    fx.defeated = battle.defeated;
    return fx;
  }

  /* ---------- 隠し強敵「いぬ〇きち」 (身内ネタの隠し要素) ----------
     クエスト開始時に低確率 (3%) で、通常モンスターの代わりに「なぞの強敵」として出現する。
     図鑑の835体には含めない別枠。HPは通常の2倍 (問題数×20) で、こちらも与ダメージ2倍
     (全問正解でちょうど最終問に倒れる、通常バトルと同じ手触りの強敵版)。
     倒しきれなくても報酬は通常どおり全額付与される (applyQuestResult 側は無変更)。
     記録はセーブの secret キー (loadSave が旧セーブへ自動補完)。 */
  var SECRET_APPEAR_RATE = 0.03;
  var SECRET_HP_PER_QUESTION = 20;
  var SECRET_DAMAGE_SCALE = 2;
  var HIDDEN_MONSTER = { id: "inukichi", name: "いぬ〇きち", badgeId: "secret-hunter", badgeName: "酒カスハンター" };

  /* 異名授与式 (異名診断) 側の確定データから取り込んだプロフィール。
     出典: ~/workspace/futsuname-deploy/public/index.html
       - INUKICHI_PROFILE (title / serifu / weak / weakText / element=tide=水属性)
       - INU_TITLES (二つ名プール5候補。本人確定のたびにランダムで1つ授ける仕様)
       - CHARA_TOKUI_POOL.inukichi (得意技3件) と主得意技「貯メダル食い散らかし」
       - CHARA_CANON.inukichi (trait「高設定への愛と情シスの冷静さ」)
       - INUKICHI_PROFILE.detail 内の口癖「それやー」
     子供向け調整: 技名・二つ名・弱点名は原典どおり。説明文だけ小学生にも読める
     平易な文にやわらげた (パチスロ等の語は「メダル」の言い換えに留める)。
     弱点はゲームのバランスには反映せず、図鑑の表示のみ (弱点の内容が
     クエスト8分野に対応しないため)。 */
  var SECRET_PROFILE = {
    titles: ["びわ湖くんの守護者", "パソコン通信の人", "タコ負け貯玉崩す人", "語呂合わせ記念日の語り部", "海鮮丼を作らない人"],
    serifus: [
      "LANケーブルが余ってる？その辺の適当なハブ・ルーターに差し込みな！俺は帰る！",
      "それやー！"
    ],
    trait: "高設定への愛と情シスの冷静さ",
    elementLabel: "水属性",
    tokui: [
      { name: "貯メダル食い散らかし", desc: "コツコツためたメダルを、つい一気に食い散らかしてしまう荒技" },
      { name: "食べ物系の浮気", desc: "行きつけのお店があるのに、金龍や神座など、別のラーメン屋さんにも行ってしまう" },
      { name: "月末の煽り「ﾊﾊｯ」", desc: "月末になると、みんなを煽って「ﾊﾊｯ」と笑う。情シスとしての余裕の表れ" }
    ],
    weak: "低設定の台／金龍と神座に浮気するのがバレること",
    weakText: "高設定が大好きなのに、低設定の台に座ると貯メダルを食い散らかされてしまう。もう1つは、ラーメン屋さんの「金龍」と「神座」に行っているのがバレること。食べ物系の浮気は、バレた瞬間がいちばん弱い。"
  };
  /* 二つ名の抽選 (異名側仕様: 確定のたびにプールからランダムで1つ授ける)。rng 注入でテスト再現可能 */
  function pickSecretTitle(rng) {
    var r = (typeof rng === "function" ? rng : Math.random)();
    var i = Math.floor(r * SECRET_PROFILE.titles.length);
    if (i < 0) i = 0; if (i >= SECRET_PROFILE.titles.length) i = SECRET_PROFILE.titles.length - 1;
    return SECRET_PROFILE.titles[i];
  }
  /* 出現時のセリフ抽選。rng 注入でテスト再現可能 */
  function pickSecretLine(rng) {
    var r = (typeof rng === "function" ? rng : Math.random)();
    var i = Math.floor(r * SECRET_PROFILE.serifus.length);
    if (i < 0) i = 0; if (i >= SECRET_PROFILE.serifus.length) i = SECRET_PROFILE.serifus.length - 1;
    return SECRET_PROFILE.serifus[i];
  }

  /* 出現抽選。rng は 0以上1未満を返す関数 (テストではスタブを差し込んで再現する)。
     rate を渡すとその確率で抽選する (難易度によるレアリティ連動用。省略時は通常率) */
  function rollSecretEncounter(rng, rate) {
    var r = (typeof rng === "function" ? rng : Math.random)();
    return r < (typeof rate === "number" ? rate : SECRET_APPEAR_RATE);
  }
  function createSecretBattle(totalQuestions, opts) {
    opts = opts || {};
    return createBattle(totalQuestions, { hpPerQuestion: SECRET_HP_PER_QUESTION, damageScale: SECRET_DAMAGE_SCALE, atkBonus: opts.atkBonus || 0 });
  }
  function secretState(save) {
    if (!save.secret) save.secret = { encounters: 0, defeats: 0, firstDefeated: null, lastDefeated: null, title: null };
    var st = save.secret;
    if (st.title === undefined) st.title = null; // title 追加前の旧セーブ補完
    return st;
  }
  function recordSecretEncounter(save) {
    var st = secretState(save);
    st.encounters += 1;
    return st;
  }
  /* 討伐のたびに二つ名プールから1つ抽選して授ける (異名側仕様)。rng は任意 */
  function recordSecretDefeat(save, date, rng) {
    var st = secretState(save);
    st.defeats += 1;
    if (!st.firstDefeated) st.firstDefeated = date;
    st.lastDefeated = date;
    st.title = pickSecretTitle(rng);
    return st;
  }

  function monsterState(save, kanji) {
    if (!save.monsters[kanji]) {
      save.monsters[kanji] = { correct: 0, defeats: 0, firstDefeated: null, lastResult: null, due: null, stamps: { on: false, kun: false, shape: false }, seen: false, shiny: false };
    }
    return save.monsters[kanji];
  }
  function monsterStatus(save, kanji) {
    var m = save.monsters[kanji];
    if (!m || !m.seen) return "unseen";
    if (m.correct >= CONQUER_COUNT) return "conquered";
    if (m.correct >= 1) return "defeated";
    return "seen";
  }

  /* ---------- 回答の記録とSRS ---------- */
  // result: "○" | "△" | "×" / stamp: "on"|"kun"|"shape"|null
  function recordAnswer(save, kanji, field, result, stamp, date) {
    var m = monsterState(save, kanji);
    m.seen = true;
    m.lastResult = result;
    if (result === "○") {
      m.correct += 1;
      m.defeats += 1;
      if (!m.firstDefeated) m.firstDefeated = date;
      if (stamp) m.stamps[stamp] = true;
      if (m.correct >= CONQUER_COUNT) m.due = null; // 制覇したら自動再登場は終了 (現行仕様)
      else m.due = addDays(date, CORRECT_INTERVALS[Math.min(m.correct, CORRECT_INTERVALS.length) - 1]);
    } else if (result === "△") {
      if (stamp) m.stamps[stamp] = true; // 形の大体は覚えた、を前進として認める
      m.due = addDays(date, 1); // 確定判断: △は翌日
    } else { // ×
      m.due = addDays(date, 1);
    }
    save.history.push({ date: date, kanji: kanji, field: field, result: result });
    return m;
  }

  /* ---------- クエスト結果の適用 (報酬) ---------- */
  // answers: [{kanjis:[...], field, result, stamp, typeByKanji:{kanji:type}}]
  // 報酬は「問題単位」(正解1問=石1+お金10)、記録と素材は「漢字単位」
  /* opts.aborted=true の途中終了 (中断) ではクリアボーナスを付けない (3.571 A-1)。
     回答ゼロの場合も同様。回答ごとの石・お金・素材 (実績分) は従来どおり付ける */
  function applyQuestResult(save, answers, questKey, date, opts) {
    var before = {};
    Object.keys(save.monsters).forEach(function (k) { before[k] = save.monsters[k].correct; });
    var stones = 0, money = 0, materials = {}, newlyDefeated = [], conquered = [], matGot = {};
    answers.forEach(function (a) {
      var kanjis = a.kanjis || (a.kanji ? [a.kanji] : []);
      kanjis.forEach(function (k) { recordAnswer(save, k, a.field, a.result, a.stamp, date); });
      if (a.result === "○") {
        stones += 1; money += 10;
        kanjis.forEach(function (k) {
          if (!matGot[k]) { // 討伐で素材1個 (同じ字は1クエスト1個まで)
            matGot[k] = true;
            var t = (a.typeByKanji && a.typeByKanji[k]) || a.type || "ふつう";
            materials[t] = (materials[t] || 0) + 1;
            save.wallet.materials[t] = (save.wallet.materials[t] || 0) + 1;
          }
        });
      } else {
        money += WRONG_MONEY;
      }
    });
    if (answers.length > 0 && !(opts && opts.aborted)) stones += CLEAR_BONUS_STONES; // クリアボーナス (中断・回答ゼロでは付けない)
    save.wallet.stones += stones;
    save.wallet.money += money;
    Object.keys(save.monsters).forEach(function (k) {
      var was = before[k] || 0, now = save.monsters[k].correct;
      if (was === 0 && now >= 1) newlyDefeated.push(k);
      if (was < CONQUER_COUNT && now >= CONQUER_COUNT) conquered.push(k);
    });
    if (questKey && answers.length > 0) {
      var qc = save.questClears[questKey] || { count: 0, best: 0, last: null };
      qc.count += 1;
      qc.best = Math.max(qc.best, answers.filter(function (a) { return a.result === "○"; }).length);
      qc.last = date;
      save.questClears[questKey] = qc;
    }
    return { stones: stones, money: money, materials: materials, newlyDefeated: newlyDefeated, conquered: conquered };
  }

  /* ---------- ストリーク / ログイン ---------- */
  function markStudied(save, date) {
    var st = save.streak;
    if (st.lastStudy === date) return { streak: st.count, ticketUsed: 0, reset: false };
    // 過去日付 (端末時計の巻き戻し等) では記録を巻き戻さない (3.571 G-08)
    if (st.lastStudy && diffDays(st.lastStudy, date) < 0) return { streak: st.count, ticketUsed: 0, reset: false };
    var ticketUsed = 0, reset = false;
    if (!st.lastStudy) {
      st.count = 1;
    } else {
      var gap = diffDays(st.lastStudy, date);
      if (gap === 1) {
        st.count += 1;
      } else if (gap > 1) {
        var missed = gap - 1;
        if (save.settings.ticketAuto && st.tickets >= missed) {
          for (var i = 1; i <= missed; i++) st.ticketUsed.push(addDays(st.lastStudy, i));
          st.tickets -= missed; ticketUsed = missed;
          st.count += 1 + missed; // 補填した日数も連続記録に算入する (3.571 G-01)
        } else {
          st.count = 1; reset = true;
        }
      }
    }
    st.lastStudy = date;
    if (st.studyDates.indexOf(date) < 0) st.studyDates.push(date);
    return { streak: st.count, ticketUsed: ticketUsed, reset: reset };
  }

  function loginBonus(save, date) {
    if (save.streak.lastLogin === date) return 0;
    save.streak.lastLogin = date;
    save.wallet.stones += LOGIN_STONES;
    return LOGIN_STONES;
  }

  function giveTicket(save) {
    if (save.streak.tickets < TICKET_MAX) { save.streak.tickets += 1; return true; }
    return false;
  }

  /* ---------- 復習対象 ---------- */
  function dueMonsters(save, date) {
    var out = [];
    Object.keys(save.monsters).forEach(function (k) {
      var m = save.monsters[k];
      if (m.due && m.due <= date && m.correct < CONQUER_COUNT) out.push({ kanji: k, due: m.due, lastResult: m.lastResult });
    });
    out.sort(function (a, b) { return a.due < b.due ? -1 : 1; });
    return out;
  }

  /* 復習対象の体数: 出会ったことがあり、まだ制覇していないモンスター。
     初回 (履歴ゼロ) では 0 になり、「再戦」を前提にした表示を出さない判定に使う */
  function reviewTargetCount(save) {
    var n = 0;
    Object.keys(save.monsters).forEach(function (k) {
      var m = save.monsters[k];
      if (m.seen && m.correct < CONQUER_COUNT) n += 1;
    });
    return n;
  }

  /* その日に答えた問題数 (履歴ベース。冒険モードの回答だけが履歴に残る)。
     1日の目標問題数 (利用者設定) の進捗表示に使う (3.580) */
  function todayAnswerCount(save, date) {
    if (!save || !Array.isArray(save.history)) return 0;
    return save.history.filter(function (h) { return h.date === date; }).length;
  }

  /* ---------- 紙に書くリスト ---------- */
  /* 間違えた漢字を紙に3回書く学習法 (外部事例: アプリで思い出す練習+紙書きで合格点に早く届いた) を促すための対象抽出。
     対象は「直近で間違えた (最後の結果が ×・△) 漢字」と「復習期限が来ている漢字」の和集合 (重複は1件にまとめる)。
     制覇済み・未遭遇は対象外。並びは × → △ → 期限到来のみ、の順で、同グループ内は期限が古い順。 */
  var PAPER_WRITE_TIMES = 3; // 紙に書く回数の目安
  var PAPER_LIST_MAX = 20; // 一覧に出す上限 (多すぎると子供が圧倒されるため)
  function paperList(save, date) {
    var rank = { "×": 0, "△": 1 };
    var out = [];
    Object.keys(save.monsters).forEach(function (k) {
      var m = save.monsters[k];
      if (!m.seen || m.correct >= CONQUER_COUNT) return;
      var missed = m.lastResult === "×" || m.lastResult === "△";
      var dueNow = !!(m.due && m.due <= date);
      if (!missed && !dueNow) return;
      out.push({ kanji: k, lastResult: m.lastResult, due: m.due, missed: missed, dueNow: dueNow, times: PAPER_WRITE_TIMES });
    });
    out.sort(function (a, b) {
      var ra = a.missed ? rank[a.lastResult] : 2, rb = b.missed ? rank[b.lastResult] : 2;
      if (ra !== rb) return ra - rb;
      var da = a.due || "9999-99-99", db = b.due || "9999-99-99";
      return da < db ? -1 : da > db ? 1 : 0;
    });
    return out.slice(0, PAPER_LIST_MAX);
  }

  /* ---------- 書き取り保留 (あとで書く) ----------
     外出先で紙が無いとき、書き取り問題を×にせず保留リストへ回す。
     保留は学習記録 (SRS・図鑑・正誤) に一切影響しない。家で紙に書いて消すだけ。 */
  function deferWrite(save, q, date) {
    if (!Array.isArray(save.deferredWrites)) save.deferredWrites = [];
    var exists = save.deferredWrites.some(function (d) { return d.qid === q.id; });
    if (!exists) {
      save.deferredWrites.push({
        qid: q.id, question: q.question, answer: q.answerKanji || q.answer,
        reading: q.reading || "", kanjis: (q.targetKanji || []).slice(), date: date
      });
    }
    return save.deferredWrites.length;
  }
  function doneDeferred(save, qid) {
    if (!Array.isArray(save.deferredWrites)) return 0;
    save.deferredWrites = save.deferredWrites.filter(function (d) { return d.qid !== qid; });
    return save.deferredWrites.length;
  }

  /* ---------- 印刷プリント用の苦手漢字 (3.540) ----------
     おうちの人モードの復習プリントの材料。対象の定義は paperList と同じ
     (直近で間違えた ×・△ の漢字 + 復習期限が来ている漢字、制覇済み・未遭遇は除外)。
     並びは「直近で間違えた順」を優先する: 学習履歴で最後に間違えた位置が新しい漢字ほど前に置き、
     履歴に無いものは paperList の順序 (× → △ → 期限到来) を保つ */
  function weakKanjiForPrint(save, date, limit) {
    var lim = typeof limit === "number" && limit > 0 ? limit : 10;
    var base = paperList(save, date);
    var lastMiss = {};
    (save.history || []).forEach(function (h, i) {
      if (h.result === "×" || h.result === "△") lastMiss[h.kanji] = i;
    });
    var items = base.slice();
    items.sort(function (a, b) {
      var ia = lastMiss[a.kanji], ib = lastMiss[b.kanji];
      if (ia !== undefined && ib !== undefined) return ib - ia;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return 0;
    });
    return items.slice(0, lim);
  }

  function fieldAccuracy(save) {
    var acc = {};
    save.history.forEach(function (h) {
      if (!acc[h.field]) acc[h.field] = { total: 0, ok: 0 };
      acc[h.field].total += 1;
      if (h.result === "○") acc[h.field].ok += 1;
    });
    return acc;
  }

  function zukanSummary(save) {
    var total = 0, defeated = 0, conquered = 0, seen = 0;
    return function (entries) {
      total = entries.length; defeated = 0; conquered = 0; seen = 0;
      entries.forEach(function (e) {
        var s = monsterStatus(save, e.k);
        if (s !== "unseen") seen += 1;
        if (s === "defeated" || s === "conquered") defeated += 1;
        if (s === "conquered") conquered += 1;
      });
      return { total: total, seen: seen, defeated: defeated, conquered: conquered };
    };
  }

  /* ---------- 案内キャラ「チョコ」の節目判定 ---------- */
  var CHOCO_STREAK_MILESTONES = [3, 7, 14, 30, 50, 100];
  var CHOCO_ZUKAN_MILESTONES = [10, 50, 100, 200, 400, 835, 1026]; // 1026 は五級 (累計1,026体) 用。六級では到達しないだけで無害
  var CHOCO_EXAM_MILESTONES = [60, 30, 14, 7, 3, 1, 0]; // 本番までの残り日数

  function chocoState(save) {
    if (!save.choco) save.choco = { seen: {}, greetDate: null, tips: {} };
    if (!save.choco.seen) save.choco.seen = {};
    if (!save.choco.tips) save.choco.tips = {}; // 旧セーブ補完: アドバイス表示済み
    return save.choco;
  }
  /* チョコのアドバイス (3.530): プロフィールごとに各ヒント1回だけ */
  function chocoTipShown(save, tipId) { return !!chocoState(save).tips[tipId]; }
  function chocoMarkTip(save, tipId, date) { chocoState(save).tips[tipId] = date || todayStr(); }
  function chocoAllDone(save, date) {
    var t = save.today;
    return !!(t && t.date === date && t.list && t.list.length > 0 &&
      t.list.every(function (x) { return x.done; }));
  }
  /* 未表示の節目を優先順 (本番カウントダウン→復帰→ストリーク→図鑑→レベル) で1つ返す。なければ null。
     facts: { loginGap } = 前回ログインから空いた日数 (初回/同日は null)。
     戻り値の alsoMark は「過ぎたので一緒に出さない節目キー」の一覧 (表示済みに倒す用)。 */
  function chocoMilestone(save, entries, date, facts) {
    facts = facts || {};
    var seen = chocoState(save).seen;
    var days = diffDays(date, save.examDate);
    if (days >= 0) {
      var examPending = CHOCO_EXAM_MILESTONES.filter(function (m) { return days <= m && !seen["exam:" + m]; });
      if (examPending.length) {
        var em = Math.min.apply(null, examPending); // 一番近い節目を出す
        return {
          key: "exam:" + em, category: "exam", value: em, days: days,
          alsoMark: examPending.map(function (m) { return "exam:" + m; })
        };
      }
    }
    if (facts.loginGap != null && facts.loginGap >= 3 && !seen["comeback:" + date]) {
      return { key: "comeback:" + date, category: "comeback", value: facts.loginGap, days: facts.loginGap, alsoMark: [] };
    }
    var stPending = CHOCO_STREAK_MILESTONES.filter(function (n) { return save.streak.count >= n && !seen["streak:" + n]; });
    if (stPending.length) {
      var sn = Math.max.apply(null, stPending);
      return {
        key: "streak:" + sn, category: "streak", value: sn,
        alsoMark: stPending.map(function (n) { return "streak:" + n; })
      };
    }
    if (entries) {
      var defeated = zukanSummary(save)(entries).defeated;
      var zPending = CHOCO_ZUKAN_MILESTONES.filter(function (n) { return defeated >= n && !seen["zukan:" + n]; });
      if (zPending.length) {
        var zn = Math.max.apply(null, zPending);
        return {
          key: "zukan:" + zn, category: "zukan", value: zn, total: entries.length,
          alsoMark: zPending.map(function (n) { return "zukan:" + n; })
        };
      }
    }
    var lv = levelInfo(save).level;
    if (lv >= 2 && !seen["level:" + lv]) {
      return { key: "level:" + lv, category: "levelup", value: lv, alsoMark: [] };
    }
    return null;
  }
  /* ホーム等でのあいさつ種別: milestone > alldone > first (その日の初回) > repeat (同日2回目以降) */
  function chocoGreeting(save, entries, date, facts) {
    var ms = chocoMilestone(save, entries, date, facts);
    if (ms) return { kind: "milestone", milestone: ms };
    if (chocoAllDone(save, date) && !chocoState(save).seen["alldone:" + date]) {
      return { kind: "alldone", key: "alldone:" + date, category: "alldone" };
    }
    if (chocoState(save).greetDate !== date) return { kind: "first", category: "first" };
    return { kind: "repeat", category: "repeat" };
  }
  /* 表示したら呼ぶ: 節目は seen に記録し、初回あいさつは greetDate を進める (同じ節目を二度出さない) */
  function chocoMarkShown(save, g, date) {
    if (!g) return;
    var c = chocoState(save);
    if (g.kind === "milestone" && g.milestone) {
      c.seen[g.milestone.key] = date;
      (g.milestone.alsoMark || []).forEach(function (k) { c.seen[k] = date; });
    } else if (g.kind === "alldone") {
      c.seen[g.key] = date;
    } else if (g.kind === "first") {
      c.greetDate = date;
    }
  }

  /* ================= 管理者設定 (端末内・localStorage の別キー) =================
     管理者設定ページのチェックボックスと連動する設定。セーブデータとは別キーに保存し、
     データ初期化でも消えない (おうちの人の設定なので)。既定値は「ゲートOFF・全機能表示」。
     機能は FEATURE_DEFS に1行足すだけで増やせる構造にする (第2波の機能も同じ仕組み) */
  var ADMIN_KEY = "mojinokuni-admin-v1";
  var FEATURE_DEFS = [
    { id: "exam", label: "模試モード", note: "こどもモードの模試 (本番形式・200点換算) の入口表示" },
    { id: "profiles", label: "マルチプロフィール", note: "きょうだい・家族プロフィール (最大3人) の入口表示と有効化" },
    { id: "stats", label: "訪問者・冒険者カウンター", note: "トップ画面のカウンター表示 (集計自体は継続)" },
    { id: "serious", label: "シリアスモード", note: "紙ノート風の本番形式モード (模擬/お試しチケット/ガチ)。入口表示" },
    { id: "party", label: "パーティモード", note: "家族で1台を回して遊ぶクイズ対戦 (協力ボス討伐/クイズ対戦/出題者。2〜4人) の入口表示" },
    { id: "rush", label: "下の級ラッシュ", note: "下の級の、まだ出会っていない漢字だけを速いテンポで出すモード (3.610)。飛び級で始めた子が下の級の図鑑を埋めるため。入口表示" },
    { id: "affiliate", label: "アフィリエイト表示 (今後の機能)", note: "おうちの人モード内の教材案内。第2波で実装" },
    { id: "raid", label: "大討伐レイド (今後の機能)", note: "家族みんなで挑むイベント。第2波で実装" },
    { id: "simpleMode", label: "シンプルモード (全級プレハブ)", note: "未実装の級を装飾なしのクイズだけで先行させる練習モード。学習データ (SRS・図鑑・報酬) には干渉しない。3.640で正式公開 (既定ON)" },
    { id: "finalMode", label: "直前モード", note: "本番前の重点周回 (書き取り・音訓/熟語・同音同訓) と60分模試への導線。六級・五級のホーム入口表示" }
  ];
  function defaultAdminSettings() {
    var features = {};
    FEATURE_DEFS.forEach(function (f) { features[f.id] = !f.defaultOff; });
    return { premiumEnforced: false, features: features };
  }
  function loadAdminSettings(storage) {
    var d = defaultAdminSettings();
    try {
      var raw = storage.getItem(ADMIN_KEY);
      if (!raw) return d;
      var s = JSON.parse(raw);
      if (s && typeof s === "object") {
        if (typeof s.premiumEnforced === "boolean") d.premiumEnforced = s.premiumEnforced;
        if (s.features && typeof s.features === "object") {
          Object.keys(d.features).forEach(function (id) {
            if (typeof s.features[id] === "boolean") d.features[id] = s.features[id];
          });
        }
      }
    } catch (e) { /* 壊れていたら既定値で動く */ }
    return d;
  }
  function storeAdminSettings(storage, settings) {
    storage.setItem(ADMIN_KEY, JSON.stringify(settings));
  }
  function featureEnabled(admin, id) {
    if (!admin || !admin.features) return true;
    return admin.features[id] !== false;
  }

  /* ================= プレミアム基盤 =================
     販売形態: こどもモード (ゲーム側) = 無料 / シリアスモード (本番の試験形式) = 課金DLC。
     ゲートは「仕組みだけ作って今は全開放」が運用方針: 管理者設定の premiumEnforced が
     実体で、Core.PREMIUM_ENFORCED はそれと同期する一括フラグ。ON のときだけ、
     未購入 (save.premium=false) の端末で対象機能がロックされる。
     決済そのものは未接続 (購入導線はおうちの人モード内の案内枠まで) */
  var PREMIUM_ENFORCED = false;
  var PREMIUM_TARGETS = {
    profilesExtra: { label: "2人目以降のプロフィール" },
    examExtra: { label: "模試 (無料体験の回数を超えた分)" },
    serious: { label: "シリアスモード" }
  };
  function syncPremiumFlag(admin) {
    PREMIUM_ENFORCED = !!(admin && admin.premiumEnforced);
    if (typeof Core !== "undefined" && Core) Core.PREMIUM_ENFORCED = PREMIUM_ENFORCED;
    return PREMIUM_ENFORCED;
  }
  function isPremium(save) { return !!(save && save.premium); }
  function setPremium(save, on) { if (save) save.premium = !!on; return isPremium(save); }
  // ゲートが効いているか (有効化されていて、まだ購入していない)
  function premiumLocked(save, admin) {
    return !!(admin && admin.premiumEnforced) && !isPremium(save);
  }
  // 対象機能が「今ひらけるか」。targetId は PREMIUM_TARGETS のキー
  function featureUnlocked(save, admin, targetId) { return !premiumLocked(save, admin); }
  // シリアスモード (課金DLC) の解放判定。第2波の本実装はこの判定を通す
  function seriousUnlocked(save, admin) { return featureUnlocked(save, admin, "serious"); }

  /* ================= マルチプロフィール操作 =================
     進捗・図鑑・装備・級とテーマの選択はプロフィールごとに分離される
     (級は各プロフィールのセーブの grade に持つため、切替で自動的に追随する)。
     premium は端末単位なのでプロフィール間で共通 */
  var PROFILE_MAX = 3;
  function profileMetaOf(save) {
    if (save && save.profileMeta && Array.isArray(save.profileMeta.profiles) && save.profileMeta.profiles.length) return save.profileMeta;
    return null;
  }
  function profileCount(save) {
    var m = profileMetaOf(save);
    return m ? m.profiles.length : 1;
  }
  function activeProfileIndex(save) {
    var m = profileMetaOf(save);
    return m ? m.active : 0;
  }
  function profileList(save) {
    var m = profileMetaOf(save);
    if (!m) return [{ index: 0, name: playerName(save), nameSet: !!(save.player && save.player.nameSet), active: true }];
    return m.profiles.map(function (p, i) {
      return { index: i, name: playerName(p), nameSet: !!(p.player && p.player.nameSet), active: i === m.active };
    });
  }
  /* プロフィールを追加する (切替はしない)。上限やメタ無しは {ok:false} */
  function addProfile(save, name) {
    var m = profileMetaOf(save);
    if (!m) return { ok: false, reason: "nometa" };
    if (m.profiles.length >= PROFILE_MAX) return { ok: false, reason: "max" };
    m.profiles[m.active] = stripProfileMeta(save); // 現在の状態を確定させてから増やす
    var p = defaultSave();
    setPlayerName(p, name == null ? "" : name);
    if (!p.player.name) p.player.nameSet = false; // 空で追加したら初回の名前入力を出す
    m.profiles.push(stripProfileMeta(p));
    return { ok: true, index: m.profiles.length - 1 };
  }
  /* プロフィールを切り替える。新しい作業用セーブを返す (呼び出し側は save を差し替える) */
  function switchProfile(save, index) {
    var m = profileMetaOf(save);
    if (!m || !m.profiles[index] || index === m.active) return save;
    m.profiles[m.active] = stripProfileMeta(save);
    var next = m.profiles[index];
    next = normalizeProfile(next);
    next.premium = !!save.premium;
    next.profileMeta = { active: index, profiles: m.profiles };
    return next;
  }
  function renameProfile(save, index, name) {
    var m = profileMetaOf(save);
    if (!m || !m.profiles[index]) return false;
    if (index === m.active) { setPlayerName(save, name); return true; }
    setPlayerName(m.profiles[index], name);
    return true;
  }
  /* 2人目以降の追加が「今できるか」。2人目以降はプレミアム対象 (ゲートON時のみロック) */
  function canAddProfile(save, admin) {
    if (profileCount(save) >= PROFILE_MAX) return { allowed: false, locked: false, reason: "max" };
    if (premiumLocked(save, admin)) return { allowed: false, locked: true, reason: "premium" };
    return { allowed: true, locked: false, reason: null };
  }

  /* ================= 模試 (こどもモードの模試) =================
     本番形式: 分野別出題・制限時間60分・200点満点換算・目安のラインは70%程度 (140点)。
     配点は本番の分野別配分の重みに近づけたアプリ独自の換算 (分野内は正解率で按分)。
     結果はプロフィールごとのセーブ内にだけ保存し、外部送信はしない。
     無料体験は通算 EXAM_FREE_TRIALS 回までをゲート対象とする (ゲートON時のみ) */
  var EXAM_TIME_LIMIT_SEC = 60 * 60;
  var EXAM_MAX_SCORE = 200;
  var EXAM_PASS_RATE = 0.70;
  var EXAM_FREE_TRIALS = 1;
  var EXAM_PER_FIELD = { 6: 5, 5: 4 }; // 1分野あたりの問題数 (六級8分野×5=40問 / 五級10分野×4=40問が目安。プール不足の分野はある分だけ)
  var EXAM_WEIGHTS = {
    6: { "書き取り": 60, "読み": 40, "熟語": 20, "部首": 16, "総画数": 14, "送り仮名": 14, "同音・同訓": 18, "対義語・類義語": 18 },
    5: { "書き取り": 56, "読み": 36, "部首": 14, "総画数": 12, "送り仮名": 12, "同音・同訓": 18, "対義語・類義語": 16, "四字熟語": 12, "誤字訂正": 10, "熟語": 14 }
  };
  function examState(save) {
    if (!save.exam) save.exam = { history: [], current: null };
    if (!Array.isArray(save.exam.history)) save.exam.history = [];
    if (save.exam.current === undefined) save.exam.current = null;
    return save.exam;
  }
  /* 採点: items = [{field, result}] (result は "○"|"△"|"×"|null。null は未回答=×扱い)。
     △ は半分 (0.5) として分野の正解率に数える */
  function scoreExam(grade, items) {
    var weights = EXAM_WEIGHTS[grade] || EXAM_WEIGHTS[6];
    var fields = {};
    (items || []).forEach(function (it) {
      var f = fields[it.field] || (fields[it.field] = { total: 0, ok: 0, correct: 0, score: 0, max: weights[it.field] || 0, rate: 0 });
      f.total += 1;
      if (it.result === "○") { f.ok += 1; f.correct += 1; }
      else if (it.result === "△") { f.ok += 0.5; }
    });
    var total = 0;
    Object.keys(fields).forEach(function (name) {
      var f = fields[name];
      f.rate = f.total ? f.ok / f.total : 0;
      f.score = Math.round(f.max * f.rate);
      total += f.score;
    });
    // 弱点分野: 2問以上ある分野の中で正解率が最も低いもの (全部1問以下なら率最小のもの)。
    // 正解率100%の分野は弱点にしない。全分野満点なら weakest は null (3.571 G-04)
    var weakest = null;
    Object.keys(fields).forEach(function (name) {
      var f = fields[name];
      if (f.total < 2 || f.rate >= 1) return;
      if (!weakest || f.rate < fields[weakest].rate) weakest = name;
    });
    if (!weakest) {
      Object.keys(fields).forEach(function (name) {
        if (fields[name].rate >= 1) return;
        if (!weakest || fields[name].rate < fields[weakest].rate) weakest = name;
      });
    }
    var passLine = Math.round(EXAM_MAX_SCORE * EXAM_PASS_RATE);
    return { total: total, maxScore: EXAM_MAX_SCORE, passLine: passLine, pass: total >= passLine, fields: fields, weakest: weakest };
  }
  function startExam(save, grade, questions, nowMs) {
    var ex = examState(save);
    ex.current = {
      grade: grade,
      startedAt: nowMs,
      deadline: nowMs + EXAM_TIME_LIMIT_SEC * 1000,
      idx: 0,
      items: (questions || []).map(function (q) { return { q: q, field: q.field, result: null }; })
    };
    return ex.current;
  }
  function answerExamItem(save, result) {
    var ex = examState(save);
    if (!ex.current || ex.current.idx >= ex.current.items.length) return false;
    ex.current.items[ex.current.idx].result = result;
    ex.current.idx += 1;
    return ex.current.idx < ex.current.items.length; // まだ続きがあれば true
  }
  function examRemainingSec(save, nowMs) {
    var ex = examState(save);
    if (!ex.current) return 0;
    return Math.max(0, Math.round((ex.current.deadline - nowMs) / 1000));
  }
  function finishExam(save, date) {
    var ex = examState(save);
    if (!ex.current) return null;
    var cur = ex.current;
    var scored = scoreExam(cur.grade, cur.items);
    var record = {
      date: date, grade: cur.grade,
      total: scored.total, maxScore: scored.maxScore, passLine: scored.passLine, pass: scored.pass,
      weakest: scored.weakest, fields: scored.fields, count: cur.items.length
    };
    ex.history.push(record);
    ex.current = null;
    return record;
  }
  function abandonExam(save) { examState(save).current = null; }
  function examTrialsUsed(save) { return examState(save).history.length; }
  function latestExam(save) {
    var h = examState(save).history;
    return h.length ? h[h.length - 1] : null;
  }
  /* 模試を始められるか。無料体験 (通算 EXAM_FREE_TRIALS 回) を超えた分はプレミアム対象 */
  function canStartExam(save, admin) {
    var used = examTrialsUsed(save);
    if (used >= EXAM_FREE_TRIALS && premiumLocked(save, admin)) {
      return { allowed: false, locked: true, trialsUsed: used };
    }
    return { allowed: true, locked: false, trialsUsed: used };
  }

  /* ================= シリアスモード (マネタイズ第2波) =================
     こどもモード (ゲーム) と同じ問題プール・同じ学習データ (厨房) を使い、
     表の顔だけが違う「系列店」。画面は紙ノート風で、モンスター等の演出は持たない。
     受験形態は3つ:
       mock  = 模擬 (短縮版・回数無制限。結果は合計点+前回比+新たに正解できた漢字数のみ)
       trial = お試しフル模試 (級ごと1枚のチケット制・本番フル構成。
               無料表示は「目安まであと何点/レーダーの形/弱点TOP1〜2/埋めれば合格圏の試算」まで。
               落とした漢字リストと処方箋 (弱点復習への接続) はガチでのみ解放)
       gachi = ガチ (本番パス保有時 or ゲートOFF時。フル構成が回数無制限で結果は全表示)
     受験形式は challenge (60分タイマー連続) と split (大問ごとに区切って中断・再開可) の2つ。
     回答は通常の学習履歴 (SRS・報酬) には混ぜない (第1波の模試と同じ扱い)。
     結果はプロフィールごとのセーブ内にだけ保存する (外部送信なし) */
  var SERIOUS_TIME_LIMIT_SEC = 60 * 60;
  var SERIOUS_FULL_PER_FIELD = { 6: 10, 5: 8 }; // フル構成の1分野あたりの目安 (プールが足りない分野はある分だけ。水増しはしない)
  var SERIOUS_MOCK_PER_FIELD = { 6: 3, 5: 2 };  // 模擬 (短縮版) の1分野あたり
  var SERIOUS_HISTORY_MAX = 60;
  /* SRS定着の定義: 現行SRSの梯子 (正解回数→次の間隔 3日/7日/14日/30日) で、
     「3日の段をクリアした」= 間隔を空けて出直した問題に正解した = 正解2回以上を定着済みとする */
  var SERIOUS_SETTLED_MIN_CORRECT = 2;
  var SERIOUS_SUGGEST_RATE = 0.55; // お試しチケットを提案し始める定着率 (55〜60%帯の下限)
  var SERIOUS_REMIND80_RATE = 0.8;

  function seriousState(save) {
    if (!save.serious || typeof save.serious !== "object") {
      save.serious = { tickets: { "6": 1, "5": 1 }, current: null, history: [], mastered: {}, suggest: {} };
    }
    var st = save.serious;
    if (!st.tickets || typeof st.tickets !== "object") st.tickets = { "6": 1, "5": 1 };
    if (st.current === undefined) st.current = null;
    if (!Array.isArray(st.history)) st.history = [];
    if (!st.mastered || typeof st.mastered !== "object") st.mastered = {};
    if (!st.suggest || typeof st.suggest !== "object") st.suggest = {};
    if (!st.rotation || typeof st.rotation !== "object") st.rotation = {};
    return st;
  }
  /* 出題ローテーション専用の記録 (3.592): プロフィール×級ごとに前回の出題IDセットを覚え、
     次回の抽選で後回しにするためのもの。模試の結果・SRS・図鑑とは完全に分離し、
     ここへの記録が学習データに影響することはない */
  function seriousLastIds(save, grade) {
    var st = seriousState(save);
    var arr = st.rotation[String(grade)];
    var set = {};
    (Array.isArray(arr) ? arr : []).forEach(function (id) { set[id] = true; });
    return set;
  }
  function recordSeriousIds(save, grade, ids) {
    var st = seriousState(save);
    st.rotation[String(grade)] = (ids || []).slice();
  }
  /* ================= クエスト出題ローテーション (3.600) =================
     実プレイヤーの声「何回しても同じ問題が多い」への対応。模試 (3.592) と同じ考え方を
     通常クエストにも広げる。前回のクエストで出た問題を記録しておき、次回のクエスト構築で
     後回しにする (プールが足りない分野では被りを許容する)。
     自動生成問題は ID が毎回変わるため、キーで識別する:
       作問済み = "q:" + 問題ID / 自動生成 = "auto:" + 対象漢字 + "|" + 分野 + "|" + スタンプ
     この記録は出題順のためだけのもので、学習データ (SRS・図鑑・報酬) には一切影響しない */
  function questRotationState(save) {
    if (!save.questRotation || typeof save.questRotation !== "object") save.questRotation = { lastKeys: [] };
    if (!Array.isArray(save.questRotation.lastKeys)) save.questRotation.lastKeys = [];
    return save.questRotation;
  }
  function questKeyOf(q) {
    if (!q) return "";
    if (q.auto) return "auto:" + ((q.targetKanji && q.targetKanji[0]) || "") + "|" + (q.field || "") + "|" + (q.stamp || "");
    return "q:" + (q.id || "");
  }
  function questLastKeySet(save) {
    var set = {};
    questRotationState(save).lastKeys.forEach(function (k) { set[k] = true; });
    return set;
  }
  function recordQuestKeys(save, keys) {
    questRotationState(save).lastKeys = (keys || []).slice(0, 80);
  }
  function seriousSuggestOf(save, grade) {
    var st = seriousState(save);
    var key = String(grade);
    if (!st.suggest[key]) st.suggest[key] = { proposed: false, reminded80: false, reminded14: false };
    return st.suggest[key];
  }
  /* SRS定着率: 対象の漢字リスト (その級の配当漢字) のうち、定着済み (正解 SERIOUS_SETTLED_MIN_CORRECT 回以上) の割合 */
  function srsSettledRate(save, kanjis) {
    var total = (kanjis || []).length, settled = 0;
    (kanjis || []).forEach(function (k) {
      var m = save.monsters[k];
      if (m && m.correct >= SERIOUS_SETTLED_MIN_CORRECT) settled += 1;
    });
    return { settled: settled, total: total, rate: total ? settled / total : 0 };
  }
  /* ---------- お試しチケット ---------- */
  function seriousTicketLeft(save, grade) {
    var st = seriousState(save);
    var v = st.tickets[String(grade)];
    return typeof v === "number" ? v : 0;
  }
  function useSeriousTicket(save, grade) {
    if (seriousTicketLeft(save, grade) <= 0) return false;
    seriousState(save).tickets[String(grade)] -= 1;
    return true;
  }
  /* ---------- チケットの提案とリマインド ----------
     初回提案: 定着率が SERIOUS_SUGGEST_RATE に届いたら、クエスト終了時に特別クエスト風
     カードで1回だけ提案する (モーダルにしない)。「あとで」を選んでもポップアップでの
     再提案はしない。リマインドは最大2回まで (定着率80%到達時 / 受検予定日の14日前) で、
     シリアスモードの入口に出す (常駐バッジはチケット残数の表示のみ) */
  function seriousShouldPropose(save, grade, rate) {
    if (seriousTicketLeft(save, grade) <= 0) return false;
    if (!(rate >= SERIOUS_SUGGEST_RATE)) return false;
    return !seriousSuggestOf(save, grade).proposed;
  }
  function markSeriousProposed(save, grade) { seriousSuggestOf(save, grade).proposed = true; }
  function seriousReminders(save, grade, rate, today) {
    if (seriousTicketLeft(save, grade) <= 0) return [];
    var sg = seriousSuggestOf(save, grade);
    var out = [];
    if (rate >= SERIOUS_REMIND80_RATE && !sg.reminded80) out.push("rate80");
    if (save.examDate) {
      var days = diffDays(today, save.examDate);
      if (days >= 0 && days <= 14 && !sg.reminded14) out.push("exam14");
    }
    return out;
  }
  function markSeriousReminded(save, grade, key) {
    var sg = seriousSuggestOf(save, grade);
    if (key === "rate80") sg.reminded80 = true;
    else if (key === "exam14") sg.reminded14 = true;
  }
  /* ---------- 受験の開始可否 ---------- */
  function canStartSerious(save, admin, kind, grade) {
    if (kind === "trial") {
      return seriousTicketLeft(save, grade) > 0
        ? { allowed: true, locked: false, reason: null }
        : { allowed: false, locked: false, reason: "noticket" };
    }
    if (kind === "gachi") {
      return premiumLocked(save, admin)
        ? { allowed: false, locked: true, reason: "premium" }
        : { allowed: true, locked: false, reason: null };
    }
    return { allowed: true, locked: false, reason: null }; // mock は常時可
  }
  /* ---------- 診断 (お試しの無料表示の材料) ----------
     scoreExam の採点に、「目安まであと何点」「弱点TOP1〜2 (正解率の低い順)」
     「弱点分野を全部できれば目安に届くか (試算)」を足したもの */
  function seriousDiagnosis(grade, items) {
    var scored = scoreExam(grade, items);
    var ranked = Object.keys(scored.fields).filter(function (name) {
      return scored.fields[name].total > 0 && scored.fields[name].rate < 1;
    }).sort(function (a, b) {
      var fa = scored.fields[a], fb = scored.fields[b];
      if (fa.rate !== fb.rate) return fa.rate - fb.rate;
      return fb.max - fa.max;
    });
    var weakestList = ranked.slice(0, 2);
    var projected = scored.total, usedFields = [];
    if (!scored.pass) {
      for (var i = 0; i < weakestList.length; i++) {
        var f = scored.fields[weakestList[i]];
        projected += (f.max - f.score);
        usedFields.push(weakestList[i]);
        if (projected >= scored.passLine) break;
      }
    }
    return {
      total: scored.total, maxScore: scored.maxScore, passLine: scored.passLine, pass: scored.pass,
      gap: Math.max(0, scored.passLine - scored.total),
      fields: scored.fields, weakest: scored.weakest, weakestList: weakestList,
      projection: { fields: usedFields, reachable: projected >= scored.passLine, total: projected }
    };
  }
  /* ---------- 受験セッション ---------- */
  function startSerious(save, opts) {
    var st = seriousState(save);
    var questions = opts.questions || [];
    var sections = [];
    questions.forEach(function (q) { if (sections.indexOf(q.field) < 0) sections.push(q.field); });
    st.current = {
      kind: opts.kind, format: opts.format, grade: opts.grade,
      startedAt: opts.nowMs,
      deadline: opts.format === "challenge" ? opts.nowMs + SERIOUS_TIME_LIMIT_SEC * 1000 : null,
      idx: 0,
      sections: sections,
      items: questions.map(function (q) { return { q: q, field: q.field, result: null }; })
    };
    return st.current;
  }
  function answerSeriousItem(save, result) {
    var st = seriousState(save);
    if (!st.current || st.current.idx >= st.current.items.length) return false;
    st.current.items[st.current.idx].result = result;
    st.current.idx += 1;
    return st.current.idx < st.current.items.length; // まだ続きがあれば true
  }
  function seriousRemainingSec(save, nowMs) {
    var st = seriousState(save);
    if (!st.current || !st.current.deadline) return null; // 分割モードは制限時間なし
    return Math.max(0, Math.round((st.current.deadline - nowMs) / 1000));
  }
  /* 大問 (分野) の進捗: 現在の大問と、終わった大問の一覧 */
  function seriousSectionProgress(cur) {
    if (!cur) return null;
    var sections = cur.sections || [];
    var idx = Math.min(cur.idx, cur.items.length);
    var finished = idx >= cur.items.length;
    var curSection = finished
      ? (sections.length ? sections[sections.length - 1] : null)
      : (cur.items[idx] ? cur.items[idx].field : null);
    var sIdx = sections.indexOf(curSection);
    var doneInSection = 0, totalInSection = 0;
    cur.items.forEach(function (it, i) {
      if (it.field === curSection) { totalInSection += 1; if (i < idx) doneInSection += 1; }
    });
    return {
      sectionIndex: sIdx, sectionCount: sections.length, section: curSection,
      // 終了時は最後の大問も完了済みに含める (3.571 G-05)
      doneSections: finished ? sections.slice() : (sIdx > 0 ? sections.slice(0, sIdx) : []),
      doneInSection: doneInSection, totalInSection: totalInSection, finished: finished
    };
  }
  /* 直前に答えた問題で大問が切り替わったか (控えめな進捗表示の判定)。
     切り替わった場合は終わった大問名、最後の問題を終えた場合はその大問名、それ以外は null */
  function seriousSectionCleared(cur) {
    if (!cur || cur.idx <= 0) return null;
    var prev = cur.items[cur.idx - 1];
    if (!prev) return null;
    if (cur.idx >= cur.items.length) return prev.field;
    var next = cur.items[cur.idx];
    return next && next.field !== prev.field ? prev.field : null;
  }
  function finishSerious(save, date) {
    var st = seriousState(save);
    if (!st.current) return null;
    var cur = st.current;
    var diag = seriousDiagnosis(cur.grade, cur.items);
    // 前回比の材料: 同じ種類・同じ級の直近の記録
    var prev = null;
    for (var i = st.history.length - 1; i >= 0; i--) {
      if (st.history[i].kind === cur.kind && st.history[i].grade === cur.grade) { prev = st.history[i]; break; }
    }
    // 落とした漢字 (○以外) と、今回新たに正解できるようになった漢字
    var missed = [], newly = 0;
    cur.items.forEach(function (it) {
      var ks = (it.q && it.q.targetKanji) || [];
      if (it.result === "○") {
        ks.forEach(function (k) { if (!st.mastered[k]) { st.mastered[k] = true; newly += 1; } });
      } else {
        ks.forEach(function (k) { if (missed.indexOf(k) < 0) missed.push(k); });
      }
    });
    var record = {
      date: date, grade: cur.grade, kind: cur.kind, format: cur.format,
      total: diag.total, maxScore: diag.maxScore, passLine: diag.passLine, pass: diag.pass, gap: diag.gap,
      fields: diag.fields, weakest: diag.weakest, weakestList: diag.weakestList, projection: diag.projection,
      missedKanji: missed, newlyMastered: newly,
      prevTotal: prev ? prev.total : null,
      count: cur.items.length
    };
    st.history.push(record);
    while (st.history.length > SERIOUS_HISTORY_MAX) st.history.shift();
    st.current = null;
    return record;
  }
  function abandonSerious(save) { seriousState(save).current = null; }

  /* ================= 直前モード (本番前の重点周回) =================
     本番 (六級想定 2027-02-14) に向けて、手書き漢字が配点の約半分を占める
     (DR要点: 書き取り最大・手書き系で約54%) ことに合わせ、重点分野を厚く回す。
     アプリの分野名では「音訓・熟語の構成」は「熟語」分野に寄せてあるので、
     重点分野は 書き取り / 熟語 (音訓) / 同音・同訓 の3分野。
     重点周回は通常クエストとして遊ぶため、回答は通常どおり SRS・図鑑・報酬に
     記録され、間違えた漢字は due が翌日になって再登場する (SRSの既存仕様)。
     書き取りの「あとで書く」保留中 (deferredWrites) の問題は出題から外し、
     ふくしゅう画面の保留リスト側で書く導線と矛盾させない。
     60分通し模試は既存の模試 (exam) / 本番の練習 (serious) をそのまま使う。
     課金導線は持たない (無料開放中)。 */
  var FINAL_QUESTION_COUNT = 20;
  var FINAL_PRIORITY_FIELDS = ["書き取り", "同音・同訓", "熟語"];
  var FINAL_FIELD_WEIGHTS = { "書き取り": 0.4, "同音・同訓": 0.3, "熟語": 0.3 };
  var FINAL_FIELD_LABELS = { "書き取り": "書き取り", "同音・同訓": "同音・同訓", "熟語": "音訓・熟語" };
  function finalModeState(save) {
    if (!save.finalMode || typeof save.finalMode !== "object") {
      save.finalMode = { runs: 0, lastDate: null, totalQuestions: 0, totalCorrect: 0 };
    }
    var st = save.finalMode;
    ["runs", "totalQuestions", "totalCorrect"].forEach(function (k) {
      if (typeof st[k] !== "number" || !(st[k] >= 0)) st[k] = 0;
    });
    if (st.lastDate !== null && typeof st.lastDate !== "string") st.lastDate = null;
    return st;
  }
  /* 試験日までの残り日数 (当日=0、過ぎたら負)。examDate 未設定は null */
  function finalDaysLeft(save, today) {
    if (!save || !save.examDate) return null;
    return diffDays(today || todayStr(), save.examDate);
  }
  /* 重点周回での出題優先度。分野の重み + 対象漢字のSRS状態で決める。
     期限が来ている・前回間違えた漢字を前に寄せ、制覇済みは後ろに下げる */
  function finalQuestionScore(save, q, today) {
    var score = FINAL_FIELD_WEIGHTS[q.field] ? FINAL_FIELD_WEIGHTS[q.field] * 100 : 0;
    (q.targetKanji || []).forEach(function (k) {
      var m = save.monsters[k];
      if (!m || !m.seen) { score += 5; return; }
      if (m.due && m.due <= today) score += 20;
      if (m.lastResult === "×") score += 15;
      else if (m.lastResult === "△") score += 8;
      if (m.correct < 2) score += 5;
      if (m.correct >= CONQUER_COUNT) score -= 10;
    });
    return score;
  }
  /* 重点周回1回分の問題を選ぶ。
     - 分野配分は FINAL_FIELD_WEIGHTS (20問なら 書き取り8 / 同音・同訓6 / 熟語6)
     - 各分野内は優先度順 (同点は rng でばらす)。同じ問題・同じ「先頭漢字×分野」は重ねない
     - 保留中 (あとで書く) の問題は外す。分野プールが足りなければ重点分野の残り→他分野の順で補充
     - 並びは分野を回しながら混ぜる (書き取りが固まらないように) */
  function selectFinalQuestions(save, questions, opts) {
    opts = opts || {};
    var count = opts.count || FINAL_QUESTION_COUNT;
    var today = opts.today || todayStr();
    var rng = typeof opts.rng === "function" ? opts.rng : Math.random;
    var deferred = {};
    (save.deferredWrites || []).forEach(function (d) { deferred[d.qid] = true; });
    var pool = (questions || []).filter(function (q) { return q && !deferred[q.id]; });
    var scored = pool.map(function (q, i) {
      return { q: q, s: finalQuestionScore(save, q, today), r: rng(), i: i };
    }).sort(function (a, b) { return b.s - a.s || a.r - b.r || a.i - b.i; });
    var usedIds = {}, usedKF = {}, pickedByField = {}, picked = [];
    function take(q) {
      if (!q || usedIds[q.id] || picked.length >= count) return false;
      var kf = q.targetKanji && q.targetKanji.length ? q.targetKanji[0] + "|" + q.field : null;
      if (kf && usedKF[kf]) return false;
      usedIds[q.id] = true;
      if (kf) usedKF[kf] = true;
      (pickedByField[q.field] = pickedByField[q.field] || []).push(q);
      picked.push(q);
      return true;
    }
    // 分野配分 (端数は書き取りへ寄せる)
    var quota = {}, allocated = 0;
    FINAL_PRIORITY_FIELDS.forEach(function (f) {
      quota[f] = Math.floor(count * FINAL_FIELD_WEIGHTS[f]);
      allocated += quota[f];
    });
    quota["書き取り"] += count - allocated;
    FINAL_PRIORITY_FIELDS.forEach(function (f) {
      var n = 0;
      scored.forEach(function (x) {
        if (n < quota[f] && x.q.field === f && take(x.q)) n += 1;
      });
    });
    // 補充: 重点分野の残り → 他分野 (どちらも優先度順)
    if (picked.length < count) {
      scored.forEach(function (x) {
        if (FINAL_PRIORITY_FIELDS.indexOf(x.q.field) >= 0) take(x.q);
      });
    }
    if (picked.length < count) scored.forEach(function (x) { take(x.q); });
    // 分野を回しながら混ぜる
    var order = FINAL_PRIORITY_FIELDS.concat(Object.keys(pickedByField).filter(function (f) {
      return FINAL_PRIORITY_FIELDS.indexOf(f) < 0;
    }));
    var out = [], progressed = true;
    while (out.length < picked.length && progressed) {
      progressed = false;
      order.forEach(function (f) {
        var arr = pickedByField[f];
        if (arr && arr.length) { out.push(arr.shift()); progressed = true; }
      });
    }
    return out;
  }
  /* 重点周回の完了記録 (回数と累計だけ。学習データは applyQuestResult 側で記録済み) */
  function recordFinalRun(save, date, answers) {
    var st = finalModeState(save);
    var list = answers || [];
    if (!list.length) return st;
    st.runs += 1;
    st.lastDate = date;
    st.totalQuestions += list.length;
    st.totalCorrect += list.filter(function (a) { return a.result === "○"; }).length;
    return st;
  }
  /* 直前モード画面の材料: 残り日数と、直近の模試 (こども模試/フル模試) の点数・分野別。
     合格めやすは既存模試と同じ 140/200 (70%程度)。断定はしない表示用 */
  function finalExamSummary(save, today) {
    var passLine = Math.round(EXAM_MAX_SCORE * EXAM_PASS_RATE);
    var cands = [];
    examState(save).history.forEach(function (r) { cands.push({ source: "exam", rec: r }); });
    seriousState(save).history.forEach(function (r) {
      if (r.kind === "trial" || r.kind === "gachi") cands.push({ source: "serious", rec: r });
    });
    cands.sort(function (a, b) {
      if (a.rec.date !== b.rec.date) return a.rec.date < b.rec.date ? -1 : 1;
      return a.source === b.source ? 0 : a.source === "serious" ? 1 : -1;
    });
    var latest = cands.length ? cands[cands.length - 1] : null;
    return {
      daysLeft: finalDaysLeft(save, today),
      examDate: save.examDate || null,
      maxScore: EXAM_MAX_SCORE,
      passLine: passLine,
      latest: latest ? {
        source: latest.source, date: latest.rec.date, grade: latest.rec.grade,
        total: latest.rec.total, maxScore: latest.rec.maxScore || EXAM_MAX_SCORE,
        passLine: latest.rec.passLine || passLine, pass: !!latest.rec.pass,
        gap: Math.max(0, (latest.rec.passLine || passLine) - (latest.rec.total || 0)),
        fields: latest.rec.fields || {}, weakest: latest.rec.weakest || null
      } : null
    };
  }
  /* ================= 報告カード / 受検予定日 / 次級パス案内 (3.550) =================
     報告カードは「おうちの人にみせる」ための保護者向け表示。計算ゲートなしで開ける。
     材料は模試 (こどもモード) とシリアスモード両方の結果記録で、日付が一番新しいものを採る */
  var GRADE_NAMES = { 1: "一級", 2: "二級", 3: "三級", 4: "四級", 5: "五級", 6: "六級" };
  function gradeName(g) { return GRADE_NAMES[g] || (g + "級"); }
  var PASS_PRICE = 980;          // 級別パスの通常価格 (税込)
  var PASS_NEXT_DISCOUNT = 0.20; // 次級パスの割引率 (20%オフ → 784円)

  /* ================= 全級プレハブ: 級レジストリ + シンプルモード (未公開・下ごしらえ) =================
     方針 (idea-master-01.md「全級プレハブ方針」): 未実装の級は「準備中」ではなく、
     装飾なしのクイズ専用「シンプルモード」で先行させる。冒険モードは各級の本実装で開く。
     レジストリは 10級〜準1級 (1級は公式の配当漢字表が存在しないため対象外)。
     schoolYear は「その級で新しく習う学年」。現行の漢字データ (KANJI_DATA) は学年別配当表
     由来なので、schoolYear がある級は、その学年の漢字データが届いていれば選択可能になる。
     上位級 (四級〜準一級) は学年配当ではないため schoolYear=null で、級別データが
     別途届くまでは「じゅんびちゅう」扱い (データ到着時にここへ差し込む)。
     シンプルモードは独立した練習で、SRS・図鑑・報酬には一切干渉しない */
  var GRADE_REGISTRY = [
    { id: "10", label: "十級", schoolYear: 1 },
    { id: "9", label: "九級", schoolYear: 2 },
    { id: "8", label: "八級", schoolYear: 3 },
    { id: "7", label: "七級", schoolYear: 4 },
    { id: "6", label: "六級", schoolYear: 5 },
    { id: "5", label: "五級", schoolYear: 6 },
    { id: "4", label: "四級", schoolYear: null },
    { id: "3", label: "三級", schoolYear: null },
    { id: "jun2", label: "準二級", schoolYear: null },
    { id: "2", label: "二級", schoolYear: null },
    { id: "jun1", label: "準一級", schoolYear: null }
  ];
  var SIMPLE_QUESTION_COUNT = 10;
  var SIMPLE_MIN_NEW_KANJI = 20; // その級の新規漢字がこの数そろえば「データあり」とみなす
  function gradeRegistryEntry(id) {
    for (var i = 0; i < GRADE_REGISTRY.length; i++) if (GRADE_REGISTRY[i].id === String(id)) return GRADE_REGISTRY[i];
    return null;
  }
  /* その級の対象範囲 (累計) の漢字。学年配当で表せない級・データ未着は空 */
  function gradePoolEntries(kanjiData, id) {
    var def = gradeRegistryEntry(id);
    if (!def || !def.schoolYear || !kanjiData) return [];
    return kanjiData.filter(function (e) { return e.g <= def.schoolYear; });
  }
  /* シンプルモードで選択可能か: その級の新規漢字データがそろっている級だけ */
  function gradeSimpleAvailable(kanjiData, id) {
    var def = gradeRegistryEntry(id);
    if (!def || !def.schoolYear || !kanjiData) return false;
    var n = 0;
    kanjiData.forEach(function (e) { if (e.g === def.schoolYear) n++; });
    return n >= SIMPLE_MIN_NEW_KANJI;
  }
  function simpleShuffle(a, rng) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function simpleReadingsOf(entry, kind) {
    var s = kind === "on" ? entry.on : entry.kun;
    return (s || "").split("・").filter(function (r) { return !!r; });
  }
  function simpleAllReadings(entry) {
    var own = {};
    ["on", "kun"].forEach(function (kind) {
      simpleReadingsOf(entry, kind).forEach(function (r) { own[r] = true; });
    });
    return own;
  }
  /* 読み問題: 対象の全読みを選択肢から除外する (3.571 A-2 と同じ原則)。未確認 (v:0) は正解にしない (B-2) */
  function simpleGenReading(entry, kind, pool, rng) {
    if (!entry.v) return null;
    var mine = simpleReadingsOf(entry, kind);
    if (!mine.length) return null;
    var ans = mine[0], own = simpleAllReadings(entry);
    var ch = [ans], seen = {}; seen[ans] = true;
    var cands = simpleShuffle(pool.filter(function (e) { return e.k !== entry.k; }).slice(), rng);
    for (var i = 0; i < cands.length && ch.length < 4; i++) {
      var v = simpleReadingsOf(cands[i], kind)[0];
      if (v && !own[v] && !seen[v]) { seen[v] = true; ch.push(v); }
    }
    if (ch.length < 4) return null;
    return { field: "読み", stamp: kind, answer: ans, choices: simpleShuffle(ch, rng),
      question: "「" + entry.k + "」の" + (kind === "on" ? "音読み" : "訓読み") + "を えらぼう",
      explanation: entry.k + "は" + entry.g + "年生の漢字。部首は「" + entry.rad + "」だよ。" };
  }
  /* 書き問題 (選択式): 読みを示して漢字を選ぶ。示した読みを持つ別の漢字は選択肢に入れない (答えが一意になるように) */
  function simpleGenWriting(entry, kind, pool, rng) {
    if (!entry.v) return null;
    var mine = simpleReadingsOf(entry, kind);
    if (!mine.length) return null;
    var ans = mine[0];
    var ch = [entry.k], seen = {}; seen[entry.k] = true;
    var cands = simpleShuffle(pool.filter(function (e) { return e.k !== entry.k; }).slice(), rng);
    for (var i = 0; i < cands.length && ch.length < 4; i++) {
      var e = cands[i];
      if (seen[e.k]) continue;
      if (simpleReadingsOf(e, kind).indexOf(ans) >= 0) continue; // 同じ読みの漢字は混ぜない
      seen[e.k] = true; ch.push(e.k);
    }
    if (ch.length < 4) return null;
    return { field: "書き", stamp: kind, answer: entry.k, choices: simpleShuffle(ch, rng),
      question: "「" + ans + "」と 読む かんじを えらぼう",
      explanation: "「" + ans + "」と 読むのは「" + entry.k + "」だよ。" };
  }
  function simpleGenRadical(entry, pool, rng) {
    if (!entry.v || entry.rad === "阝") return null;
    var ansName = radicalName(entry);
    var ch = [ansName], seen = {}; seen[ansName] = true;
    var cands = simpleShuffle(pool.filter(function (e) { return e.v && e.rad !== "阝" && e.k !== entry.k; }).slice(), rng);
    for (var i = 0; i < cands.length && ch.length < 4; i++) {
      var n = radicalName(cands[i]);
      if (!seen[n]) { seen[n] = true; ch.push(n); }
    }
    if (ch.length < 4) return null;
    return { field: "部首", stamp: null, answer: ansName, choices: simpleShuffle(ch, rng),
      question: "「" + entry.k + "」の部首を えらぼう",
      explanation: entry.k + "の部首は「" + entry.rad + "（" + ansName + "）」だよ。" };
  }
  function simpleGenStroke(entry, rng) {
    if (!entry.st) return null;
    var cand = [entry.st, entry.st + 1, entry.st - 1, entry.st + 2].filter(function (n) { return n > 0; });
    cand = Array.from(new Set(cand));
    if (cand.length < 4) cand.push(entry.st + 3);
    return { field: "総画数", stamp: "shape", answer: entry.st + "画",
      choices: simpleShuffle(cand.map(function (n) { return n + "画"; }), rng),
      question: "「" + entry.k + "」は 何画かな",
      explanation: entry.k + "は" + entry.st + "画だよ。" };
  }
  /* シンプルモードの10問を、その級の漢字データだけから自動生成する。
     種類 (読み・書き・部首・総画数) を回しながら、同じ漢字×分野は1回だけ出す */
  function buildSimpleSet(kanjiData, gradeId, count, rng) {
    rng = typeof rng === "function" ? rng : Math.random;
    if (!gradeSimpleAvailable(kanjiData, gradeId)) return [];
    var pool = gradePoolEntries(kanjiData, gradeId);
    count = count || SIMPLE_QUESTION_COUNT;
    var gens = [
      function (e) { return simpleGenReading(e, "on", pool, rng); },
      function (e) { return simpleGenWriting(e, "kun", pool, rng); },
      function (e) { return simpleGenRadical(e, pool, rng); },
      function (e) { return simpleGenReading(e, "kun", pool, rng); },
      function (e) { return simpleGenWriting(e, "on", pool, rng); },
      function (e) { return simpleGenStroke(e, rng); }
    ];
    var entries = simpleShuffle(pool.slice(), rng);
    var used = {}, out = [], startAt = 0;
    for (var i = 0; i < entries.length && out.length < count; i++) {
      var e = entries[i], made = null;
      for (var t = 0; t < gens.length && !made; t++) {
        var gi = (startAt + t) % gens.length;
        var g = gens[gi](e);
        if (!g) continue;
        var key = e.k + "|" + g.field + "|" + (g.stamp || "");
        if (used[key]) continue;
        used[key] = true; made = g; startAt = gi + 1;
      }
      if (made) {
        out.push({
          id: "simple-" + gradeId + "-" + (out.length + 1), simple: true, gradeId: String(gradeId),
          field: made.field, type: "choice", stamp: made.stamp,
          question: made.question, answer: made.answer, answerKanji: e.k,
          reading: (e.on || "") + (e.kun ? " / " + e.kun : ""),
          targetKanji: [e.k], difficulty: "中", explanation: made.explanation,
          choices: made.choices
        });
      }
    }
    return out;
  }
  var SERIOUS_KIND_LABELS = { mock: "模擬（短縮版）", trial: "お試しフル模試", gachi: "ガチ（本番フル模試）" };
  function reportCardData(save) {
    var cands = [];
    examState(save).history.forEach(function (r) { cands.push({ source: "exam", rec: r }); });
    seriousState(save).history.forEach(function (r) { cands.push({ source: "serious", rec: r }); });
    if (!cands.length) return null;
    cands.sort(function (a, b) {
      if (a.rec.date !== b.rec.date) return a.rec.date < b.rec.date ? -1 : 1;
      return a.source === b.source ? 0 : a.source === "serious" ? 1 : -1; // 同日ならシリアス側 (詳細) を優先
    });
    var c = cands[cands.length - 1], r = c.rec;
    var fields = Object.keys(r.fields || {}).map(function (name) {
      var f = r.fields[name];
      return { name: name, total: f.total, correct: f.correct, score: f.score, max: f.max, rate: f.rate };
    }).sort(function (a, b) { return a.rate - b.rate; });
    var weakestList = r.weakestList && r.weakestList.length ? r.weakestList.slice()
      : (r.weakest ? [r.weakest] : []);
    return {
      source: c.source,
      kindLabel: c.source === "exam" ? "模試" : (SERIOUS_KIND_LABELS[r.kind] || "模試"),
      date: r.date, grade: r.grade, gradeName: gradeName(r.grade),
      total: r.total, maxScore: r.maxScore, passLine: r.passLine, pass: !!r.pass,
      gap: Math.max(0, (r.passLine || 0) - (r.total || 0)),
      weakestList: weakestList, fields: fields, count: r.count || 0
    };
  }
  /* 次級パスの 20%オフ案内: 受検予定日を過ぎた、または本番終了を記録したときに出す。
     決済は未接続なので案内表示まで (価格は PASS_PRICE と割引率から算出) */
  function nextGradeOffer(save, today) {
    var passed = !!(save.examDate && today > save.examDate);
    if (!save.examDone && !passed) return null;
    var g = typeof save.grade === "number" ? save.grade : 6;
    var next = g - 1;
    if (next < 1) return null;
    return {
      grade: next, gradeName: gradeName(next),
      price: PASS_PRICE,
      offPrice: Math.round(PASS_PRICE * (1 - PASS_NEXT_DISCOUNT)),
      discountRate: PASS_NEXT_DISCOUNT
    };
  }

  function latestSerious(save, kind, grade) {
    var h = seriousState(save).history;
    for (var i = h.length - 1; i >= 0; i--) {
      if (kind && h[i].kind !== kind) continue;
      if (grade && h[i].grade !== grade) continue;
      return h[i];
    }
    return null;
  }
  function seriousHistory(save, kind, grade) {
    return seriousState(save).history.filter(function (r) {
      if (kind && r.kind !== kind) return false;
      if (grade && r.grade !== grade) return false;
      return true;
    });
  }

  /* ================= 難易度 (冒険モード) と ハードコア (3.60) =================
     冒険モードの難易度: 問題の出方 (寄せ) と レアリティ (色違い・隠し強敵・
     レア素材ドロップ) が連動する。ふつう = 従来どおり。通常率の正本は
     SHINY_RATE (5%) と SECRET_APPEAR_RATE (3%) で、ここの表が上書きする */
  var QUEST_DIFFICULTIES = [
    { id: "easy", name: "かんたん", shinyRate: 0.03, secretRate: 0.02, bonusMaterialRate: 0 },
    { id: "normal", name: "ふつう", shinyRate: 0.05, secretRate: 0.03, bonusMaterialRate: 0 },
    { id: "hard", name: "むずかしい", shinyRate: 0.10, secretRate: 0.06, bonusMaterialRate: 0.25 }
  ];
  function questDifficultyDef(id) {
    for (var i = 0; i < QUEST_DIFFICULTIES.length; i++) if (QUEST_DIFFICULTIES[i].id === id) return QUEST_DIFFICULTIES[i];
    return QUEST_DIFFICULTIES[1];
  }
  /* ハードコア (一問入魂): ゴール深度 HARDCORE_GOAL 歩 (正解1回=1歩)。
     難易度は かんたん=ミス1回まで許される (ライフ2) / ふつう=一問ミス即終了 /
     むずかしい=一問ミス即終了＋問題が難しく、冒険側はレア遭遇率も上がる。
     ベスト記録は難易度ごとに分けて持つ (むずかしいの記録が一番の名誉) */
  var HARDCORE_GOAL = 20;
  var HARDCORE_DIFFICULTIES = [
    { id: "easy", name: "かんたん", lives: 2, shinyRate: 0.05, secretRate: 0.03 },
    { id: "normal", name: "ふつう", lives: 1, shinyRate: 0.05, secretRate: 0.03 },
    { id: "hard", name: "むずかしい", lives: 1, shinyRate: 0.15, secretRate: 0.09 }
  ];
  function hardcoreDifficultyDef(id) {
    for (var i = 0; i < HARDCORE_DIFFICULTIES.length; i++) if (HARDCORE_DIFFICULTIES[i].id === id) return HARDCORE_DIFFICULTIES[i];
    return HARDCORE_DIFFICULTIES[1];
  }
  /* ハードコアを むずかしい で制覇したときだけの確定報酬 (ゲーム内最高レア)。
     ハード冒険のレア (確率ドロップ) より1段上: 確定で 石+50 と 素材3種×2個 */
  var HARDCORE_HARD_CLEAR_STONES = 50;
  var HARDCORE_HARD_CLEAR_MATERIAL_KINDS = 3;
  var HARDCORE_HARD_CLEAR_MATERIAL_EACH = 2;
  var ENDLESS_LIVES_SOLO = 3; // 冒険エンドレス: ミス (×) 3回で終了する共有ライフ

  /* ---------- 章ボス (3.590) ----------
     物語の章 (=分野) ごとに1体の章ボス。その分野のクエスト (★1〜★3) を
     合計 CHAPTER_BOSS_UNLOCK_CLEARS 回クリアすると挑めるようになる。
     バトルは通常より少し強く (HP は問題数×15、与ダメージ×1.5)、
     全問正解か「9問正解+△1つ」で倒せる計算。倒すと確定報酬 (石+30・素材3種×2個)、
     再討伐は石+10 のみ。記録は save.bossClears (分野 -> 日付) */
  var CHAPTER_BOSS_UNLOCK_CLEARS = 2;
  var CHAPTER_BOSS_HP_PER_QUESTION = 15;
  var CHAPTER_BOSS_DAMAGE_SCALE = 1.5;
  var CHAPTER_BOSS_REWARD_STONES = 30;
  var CHAPTER_BOSS_REPEAT_STONES = 10;
  var CHAPTER_BOSS_REWARD_MATERIAL_KINDS = 3;
  var CHAPTER_BOSS_REWARD_MATERIAL_EACH = 2;
  function chapterBossState(save, field) {
    var clears = 0;
    [1, 2, 3].forEach(function (r) {
      var qc = save.questClears && save.questClears[field + "★" + r];
      if (qc && typeof qc.count === "number") clears += qc.count;
    });
    return {
      clears: clears,
      unlocked: clears >= CHAPTER_BOSS_UNLOCK_CLEARS,
      remaining: Math.max(0, CHAPTER_BOSS_UNLOCK_CLEARS - clears),
      cleared: !!(save.bossClears && save.bossClears[field])
    };
  }

  /* ---------- チャレンジ記録 (冒険のエンドレス/ハードコア。プロフィールごとのセーブ内) ---------- */
  function challengeState(save) {
    if (!save.challenge) save.challenge = { endlessBest: { score: 0, count: 0 }, hardcoreBest: { easy: 0, normal: 0, hard: 0 }, hardcoreClears: { easy: 0, normal: 0, hard: 0 } };
    var c = save.challenge;
    if (!c.endlessBest) c.endlessBest = { score: 0, count: 0 };
    if (!c.hardcoreBest) c.hardcoreBest = { easy: 0, normal: 0, hard: 0 };
    if (!c.hardcoreClears) c.hardcoreClears = { easy: 0, normal: 0, hard: 0 };
    return c;
  }
  function recordEndlessResult(save, score, count) {
    var c = challengeState(save);
    var updated = score > c.endlessBest.score || (score === c.endlessBest.score && count > c.endlessBest.count);
    if (updated) c.endlessBest = { score: score, count: count };
    return { best: c.endlessBest, updated: updated };
  }
  /* depth = 到達した歩数。cleared なら制覇回数も数える。ベストは難易度ごと */
  function recordHardcoreResult(save, difficulty, depth) {
    var c = challengeState(save);
    var d = hardcoreDifficultyDef(difficulty).id;
    var cleared = depth >= HARDCORE_GOAL;
    var updated = depth > (c.hardcoreBest[d] || 0);
    if (updated) c.hardcoreBest[d] = depth;
    if (cleared) c.hardcoreClears[d] = (c.hardcoreClears[d] || 0) + 1;
    return { best: c.hardcoreBest[d], updated: updated, cleared: cleared };
  }

  /* ================= パーティモード (家族で1台を回すクイズ対戦) =================
     対戦の進行はセーブに持たない純粋な状態オブジェクトで扱う。回答は通常の学習履歴
     (SRS・図鑑・報酬) には一切書き込まない (模試・シリアスと同じ「汚染しない」扱い)。
     遊び方は PARTY_MODES のレジストリで定義する。新しい遊び方はここに1件足し、
     app.js 側のモード選択画面はこの一覧から自動で並ぶ (順序 = おすすめ順) */
  var PARTY_MIN_PLAYERS = 2;
  var PARTY_MAX_PLAYERS = 4;
  var PARTY_PER_PLAYER = 10; // 1人あたりの問題数 (全員が同じ問数を解く)
  var PARTY_BASE_POINT = 10; // 正解の基本点
  var PARTY_STREAK_BONUS = 2; // 連続正解1回ごとのボーナス増分
  var PARTY_STREAK_BONUS_MAX = 10; // ボーナスの上限
  var PARTY_BOSS_DAMAGE = 10; // 協力ボス討伐: 正解1回のダメージ
  var PARTY_BOSS_HP_PER_QUESTION = 7; // ボスHP = 全問題数 × 7 (正解率7割で討伐できる計算)
  /* おたすけアイテム (ライフライン): 対戦・協力ボス討伐で使える共通部品。
     1人あたり各アイテム PARTY_ITEM_EACH 回。対戦を始めたプロフィールのプレイヤー
     (＝子供想定) は +PARTY_ITEM_BONUS 回多く持てるハンデ仕様 */
  var PARTY_ITEM_EACH = 1;
  var PARTY_ITEM_BONUS = 1;
  var PARTY_ITEM_KINDS = ["fifty", "hint", "pass"];
  var PARTY_SUDDEN_LIVES = 3; // ライフ制サドンデス: 1人のライフ
  var PARTY_SUGOROKU_GOAL = 10; // すごろく: ゴールのマス
  var PARTY_SUGOROKU_BONUS_EVERY = 3; // すごろく: この倍数のマスに止まるとボーナスでもう1マス
  var PARTY_ENDLESS_LIVES = 5; // エンドレス: 家族共有ライフ (ミスで-1、0で終了)
  var PARTY_RECORDS_KEY = "mojinokuni-party-v1"; // パーティの記録 (駅伝ベスト等)。学習セーブとは別キー
  var PARTY_MODES = [
    { id: "coop", name: "協力ボス討伐", icon: "⚔️", recommend: true,
      desc: "家族みんなで交代に答えて、大きなボスをたおそう！正解するとボスにダメージ。問題が終わるまでにたおせれば勝ち！" },
    { id: "versus", name: "クイズ対戦", icon: "🏆", recommend: false,
      desc: "交代で問題に答えて、点数を競う対戦。連続正解でボーナス点がつくよ。1位をめざそう！" },
    { id: "master", name: "出題者モード", icon: "🎤", recommend: false,
      desc: "1人が出題者になって問題と答えを見る係。他のみんなは声で答えて、出題者が ○× をつけるよ" },
    { id: "bomb", name: "爆弾チキンレース", icon: "💣", recommend: false,
      desc: "正解すると爆弾をつぎの人へパス！まちがえると爆弾は自分のまま。時間切れのとき爆弾を持っていた人の負け。さいごまで残った人の勝ち！" },
    { id: "sudden", name: "ライフ制サドンデス", icon: "💔", recommend: false,
      desc: "まちがえるとハートが1つへるよ。ハートがなくなったら脱落！さいごまで残った人の勝ち！" },
    { id: "relay", name: "家族漢字駅伝", icon: "🏃", recommend: false,
      desc: "1人1問ずつタスキをつないで、家族で点数をかせぐ協力ゲーム！連続正解でコンボが上がって点数がドンドン増えるよ。ミスするとコンボは0にもどるよ" },
    { id: "sugoroku", name: "すごろく", icon: "🎲", recommend: false,
      desc: "正解するとコマが1マスすすむよ。3の倍数のマスはボーナスでもう1マス！さきにゴールした人の勝ち！" },
    { id: "endless", name: "エンドレス", icon: "♾️", recommend: false,
      desc: "問題が どんどん出てくる協力ゲーム！家族みんなで 点数を かせごう。まちがえると 家族のライフが へるよ (さいしょは5つ)。「おわる」ボタンを 押すか、ライフが なくなったら 終わり。何問・何点まで いけるかな？" },
    { id: "hardcore", name: "一問入魂ハードコア", icon: "💀", recommend: false,
      desc: "家族で 一歩ずつ すすむ 緊張のゲーム。正解で1歩すすんで、20歩で ゴール！まちがえたら 終わり (かんたんは 1回だけ ゆるされるよ)。難易度ごとに ベスト記録が 残るよ" }
  ];
  function partyModeDef(modeId) {
    for (var i = 0; i < PARTY_MODES.length; i++) if (PARTY_MODES[i].id === modeId) return PARTY_MODES[i];
    return PARTY_MODES[0];
  }
  /* 連続正解 streak 回目 (今回の正解を含む) の得点 */
  function partyPointsForStreak(streak) {
    var bonus = Math.min(Math.max(streak - 1, 0) * PARTY_STREAK_BONUS, PARTY_STREAK_BONUS_MAX);
    return PARTY_BASE_POINT + bonus;
  }
  /* 駅伝のコンボ得点: 連続正解 combo 回目 (今回の正解を含む) の1問の点数。
     3連続ごとに倍率が +1 (上限5倍) になり、点数が加速する */
  function partyRelayPoints(combo) {
    var mult = Math.min(1 + Math.floor(Math.max(combo - 1, 0) / 3), 5);
    return PARTY_BASE_POINT * mult;
  }
  /* ヒント文: 解説の最初の1文を出す (解説がなければ汎用の文) */
  function partyHintText(q) {
    var ex = q && q.explanation ? String(q.explanation) : "";
    if (!ex) return "ヒント： 答えの漢字の 部首や 読みを よく思い出して！";
    var head = ex.split("。")[0];
    return "ヒント： " + (head ? head + "。" : ex);
  }
  /* 対戦を作る。players は名前の配列 (2〜4人)、questions は4択の問題配列。
     master モードでは opts.masterIndex が出題者 (回答しない)。
     opts.starterIndex は対戦を始めたプロフィールのプレイヤー番号 (アイテムのハンデ用)、
     opts.reserve は「パス」で差し替える予備の問題配列 */
  function createPartyMatch(modeId, players, questions, opts) {
    var mode = partyModeDef(modeId).id;
    opts = opts || {};
    var starterIndex = typeof opts.starterIndex === "number" ? opts.starterIndex : -1;
    var ps = (players || []).slice(0, PARTY_MAX_PLAYERS).map(function (name, i) {
      var bonus = i === starterIndex ? PARTY_ITEM_BONUS : 0;
      return {
        name: String(name == null ? "" : name), score: 0, streak: 0, bestStreak: 0, correct: 0, answered: 0,
        lives: mode === "sudden" ? PARTY_SUDDEN_LIVES : null,
        position: mode === "sugoroku" ? 0 : null,
        items: { fifty: PARTY_ITEM_EACH + bonus, hint: PARTY_ITEM_EACH + bonus, pass: PARTY_ITEM_EACH + bonus }
      };
    });
    var match = {
      mode: mode,
      players: ps,
      questions: (questions || []).slice(),
      reserve: (opts.reserve || []).slice(),
      idx: 0,
      masterIndex: mode === "master" && typeof opts.masterIndex === "number" ? opts.masterIndex : -1,
      starterIndex: starterIndex,
      boss: null,
      bomb: null,
      teamLives: null,
      hardcore: null,
      combo: 0, bestCombo: 0, teamScore: 0,
      goalIndex: -1,
      fiftyRemoved: null,
      eliminated: ps.map(function () { return false; }),
      finished: false,
      won: null,
      nextAnswerer: -1 // いま答えるプレイヤー (partyCurrent が使う明示的な手番。3.571 G-07)
    };
    var ansInit = partyAnswererIndexes(match);
    match.nextAnswerer = ansInit.length ? ansInit[0] : -1;
    if (mode === "coop") {
      var maxHp = match.questions.length * PARTY_BOSS_HP_PER_QUESTION;
      match.boss = { hp: maxHp, maxHp: maxHp, damage: PARTY_BOSS_DAMAGE };
    }
    if (mode === "bomb") {
      var ans0 = partyAnswererIndexes(match);
      match.bomb = { holder: ans0.length ? ans0[0] : -1, explosions: 0 };
    }
    if (mode === "endless") {
      match.teamLives = PARTY_ENDLESS_LIVES; // 家族共有ライフ。問題は app 側が尽きる前に継ぎ足す
    }
    if (mode === "hardcore") {
      var hcOpts = opts.hardcore || {};
      match.hardcore = {
        goal: HARDCORE_GOAL,
        lives: typeof hcOpts.lives === "number" ? hcOpts.lives : hardcoreDifficultyDef(hcOpts.difficulty).lives,
        difficulty: hardcoreDifficultyDef(hcOpts.difficulty).id,
        depth: 0,
        cleared: false
      };
    }
    if (!match.questions.length || ps.length < PARTY_MIN_PLAYERS) match.finished = true;
    return match;
  }
  /* 回答者のプレイヤー番号一覧 (master モードでは出題者を除き、脱落した人も除く) */
  function partyAnswererIndexes(match) {
    var out = [];
    match.players.forEach(function (p, i) {
      if (i === match.masterIndex) return;
      if (match.eliminated && match.eliminated[i]) return;
      out.push(i);
    });
    return out;
  }
  /* fromIndex の次に答える回答者 (一周して探す)。いなければ -1。
     手番は idx % 人数 ではなく、この明示的な次番で管理する (3.571 G-07/B-3)。
     脱落で回答者リストが縮んでも、手番が飛んだり重なったりしない */
  function partyNextAnswererAfter(match, fromIndex) {
    var ans = partyAnswererIndexes(match);
    if (!ans.length) return -1;
    for (var step = 1; step <= match.players.length; step++) {
      var cand = (fromIndex + step) % match.players.length;
      if (ans.indexOf(cand) >= 0) return cand;
    }
    return -1;
  }
  /* いま答えるプレイヤー (終わっていたら null) */
  function partyCurrent(match) {
    if (!match || match.finished || match.idx >= match.questions.length) return null;
    var ans = partyAnswererIndexes(match);
    if (!ans.length) return null;
    var pi;
    if (typeof match.nextAnswerer === "number" && ans.indexOf(match.nextAnswerer) >= 0) pi = match.nextAnswerer;
    else pi = ans[match.idx % ans.length]; // nextAnswerer 未設定の旧形式フォールバック
    return { playerIndex: pi, question: match.questions[match.idx], turn: match.idx + 1, total: match.questions.length };
  }
  /* 回答を記録する。ok は正誤 (出題者モードでは出題者の判定をそのまま渡す)。
     協力ボス討伐では正解でボスにダメージし、HPが0になったら その場で討伐成功で終了。
     モード別の追加処理:
       bomb   : 正解で爆弾をつぎの回答者へパス、不正解だと爆弾は自分のまま
       sudden : 不正解でライフ-1、0で脱落。回答者が1人になったら終了
       relay  : 家族共通のコンボで得点し、合計点を teamScore に積む。ミスでコンボ0
       sugoroku: 正解でコマが進み (ボーナスマスでもう1マス)、ゴールしたら即終了 */
  function partyAnswer(match, ok) {
    var cur = partyCurrent(match);
    if (!cur) return { ok: false, points: 0, finished: true, bossDefeated: false };
    var p = match.players[cur.playerIndex];
    p.answered += 1;
    var points = 0;
    if (ok) {
      p.streak += 1;
      p.bestStreak = Math.max(p.bestStreak, p.streak);
      points = match.mode === "relay" ? partyRelayPoints(match.combo + 1) : partyPointsForStreak(p.streak);
      p.score += points;
      p.correct += 1;
    } else {
      p.streak = 0;
    }
    if (match.mode === "relay") {
      if (ok) {
        match.combo += 1;
        match.bestCombo = Math.max(match.bestCombo, match.combo);
        match.teamScore += points;
      } else {
        match.combo = 0;
      }
    }
    var bossDefeated = false;
    if (match.boss && ok) {
      match.boss.hp = Math.max(0, match.boss.hp - match.boss.damage);
      if (match.boss.hp <= 0) bossDefeated = true;
    }
    var eliminatedNow = -1;
    if (match.mode === "sudden" && !ok) {
      p.lives = Math.max(0, (p.lives || 0) - 1);
      if (p.lives <= 0 && !match.eliminated[cur.playerIndex]) {
        match.eliminated[cur.playerIndex] = true;
        eliminatedNow = cur.playerIndex;
      }
    }
    var goalReached = false;
    if (match.mode === "sugoroku" && ok) {
      p.position = Math.min(PARTY_SUGOROKU_GOAL, (p.position || 0) + 1);
      if (p.position < PARTY_SUGOROKU_GOAL && p.position % PARTY_SUGOROKU_BONUS_EVERY === 0) {
        p.position = Math.min(PARTY_SUGOROKU_GOAL, p.position + 1); // ボーナスマス
      }
      if (p.position >= PARTY_SUGOROKU_GOAL) { goalReached = true; match.goalIndex = cur.playerIndex; }
    }
    var teamOut = false;
    if (match.mode === "endless" && !ok) {
      match.teamLives = Math.max(0, (match.teamLives || 0) - 1);
      if (match.teamLives <= 0) teamOut = true;
    }
    var hardcoreCleared = false, hardcoreOut = false;
    if (match.mode === "hardcore" && match.hardcore) {
      if (ok) {
        match.hardcore.depth += 1;
        if (match.hardcore.depth >= match.hardcore.goal) { match.hardcore.cleared = true; hardcoreCleared = true; }
      } else {
        match.hardcore.lives -= 1;
        if (match.hardcore.lives <= 0) hardcoreOut = true;
      }
    }
    match.idx += 1;
    match.fiftyRemoved = null;
    // 次の手番は「いま答えた人の次の回答者」で明示的に進める (脱落があっても飛ばない)
    match.nextAnswerer = partyNextAnswererAfter(match, cur.playerIndex);
    if (match.mode === "bomb" && match.bomb) {
      if (ok) {
        var nxt = partyCurrent(match);
        match.bomb.holder = nxt ? nxt.playerIndex : cur.playerIndex;
      } else {
        match.bomb.holder = cur.playerIndex;
      }
    }
    var aliveOnly = (match.mode === "sudden") && partyAnswererIndexes(match).length <= 1;
    // エンドレス/ハードコアは問題が尽きても終わらない (app 側が継ぎ足す)。尽きたままなら表示側が結果へ進む
    var outOfQ = match.mode !== "endless" && match.mode !== "hardcore" && match.idx >= match.questions.length;
    if (bossDefeated || goalReached || aliveOnly || teamOut || hardcoreCleared || hardcoreOut || outOfQ) {
      match.finished = true;
      if (match.boss) match.won = match.boss.hp <= 0;
    }
    return { ok: !!ok, points: points, finished: match.finished, bossDefeated: bossDefeated, playerIndex: cur.playerIndex, eliminatedNow: eliminatedNow, goalReached: goalReached, teamLives: match.teamLives, hardcoreDepth: match.hardcore ? match.hardcore.depth : null, hardcoreCleared: hardcoreCleared };
  }
  /* エンドレス/ハードコア用: 対戦に問題を継ぎ足す (尽きる前に app 側が呼ぶ) */
  function partyExtendQuestions(match, questions) {
    if (!match || match.finished) return 0;
    var added = 0;
    (questions || []).forEach(function (q) { match.questions.push(q); added += 1; });
    return added;
  }
  /* エンドレスの「おわる」ボタン用: その場で対戦を終える */
  function partyForceFinish(match) {
    if (match) match.finished = true;
    return match;
  }
  /* おたすけアイテムを使う (対戦・協力ボス討伐のみ)。いま答えるプレイヤーの分を消費する。
     fifty: 不正解の選択肢を2つ消す (消した選択肢を返す) / hint: ヒント文を返す /
     pass : 予備の問題と差し替える (予備がなければ失敗)。rand は [0,1) を返す関数 */
  function partyUseItem(match, kind, rand) {
    var ng = { ok: false, kind: kind };
    if (!match || match.finished) return ng;
    if (match.mode !== "versus" && match.mode !== "coop") return ng;
    if (PARTY_ITEM_KINDS.indexOf(kind) < 0) return ng;
    var cur = partyCurrent(match);
    if (!cur) return ng;
    var p = match.players[cur.playerIndex];
    if (!p.items || !(p.items[kind] > 0)) return ng;
    var rnd = typeof rand === "function" ? rand : Math.random;
    if (kind === "fifty") {
      var wrong = (cur.question.choices || []).filter(function (c) { return c !== cur.question.answer; });
      for (var i = wrong.length - 1; i > 0; i--) {
        var j = Math.floor(rnd() * (i + 1));
        var tmp = wrong[i]; wrong[i] = wrong[j]; wrong[j] = tmp;
      }
      var removed = wrong.slice(0, Math.min(2, wrong.length));
      if (!removed.length) return ng;
      p.items.fifty -= 1;
      match.fiftyRemoved = removed;
      return { ok: true, kind: kind, removed: removed, playerIndex: cur.playerIndex };
    }
    if (kind === "hint") {
      p.items.hint -= 1;
      return { ok: true, kind: kind, hint: partyHintText(cur.question), playerIndex: cur.playerIndex };
    }
    // pass
    if (!match.reserve.length) return ng;
    p.items.pass -= 1;
    match.questions[match.idx] = match.reserve.shift();
    match.fiftyRemoved = null;
    return { ok: true, kind: kind, question: match.questions[match.idx], playerIndex: cur.playerIndex };
  }
  /* 爆弾チキンレース: 時間切れで爆弾が爆発したときに呼ぶ。持っていた人が脱落し、
     回答者が1人になったら終了。残っていれば爆弾は つぎの回答者へ移る */
  function partyBombExplode(match) {
    if (!match || match.mode !== "bomb" || match.finished || !match.bomb) {
      return { exploded: -1, finished: !!(match && match.finished) };
    }
    var holder = match.bomb.holder;
    if (holder >= 0 && !match.eliminated[holder]) {
      match.eliminated[holder] = true;
      match.bomb.explosions += 1;
    }
    if (partyAnswererIndexes(match).length <= 1 || match.idx >= match.questions.length) {
      match.finished = true;
    } else {
      // 爆発した人の「次の回答者」を次の番にする (3.571 B-3)
      match.nextAnswerer = partyNextAnswererAfter(match, holder);
      var nxt = partyCurrent(match);
      if (nxt) match.bomb.holder = nxt.playerIndex;
    }
    return { exploded: holder, finished: match.finished };
  }
  /* パーティの記録 (端末ローカル。学習セーブとは別キーで、図鑑・履歴・財布には触れない) */
  function loadPartyRecords(storage) {
    var rec = { relayBest: 0, endlessBest: { score: 0, count: 0 }, hardcoreBest: { easy: 0, normal: 0, hard: 0 } };
    try {
      var raw = storage && storage.getItem ? storage.getItem(PARTY_RECORDS_KEY) : null;
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed) {
          if (typeof parsed.relayBest === "number" && parsed.relayBest > 0) rec.relayBest = parsed.relayBest;
          if (parsed.endlessBest && typeof parsed.endlessBest.score === "number") {
            rec.endlessBest = { score: parsed.endlessBest.score, count: typeof parsed.endlessBest.count === "number" ? parsed.endlessBest.count : 0 };
          }
          if (parsed.hardcoreBest) {
            ["easy", "normal", "hard"].forEach(function (d) {
              if (typeof parsed.hardcoreBest[d] === "number" && parsed.hardcoreBest[d] > 0) rec.hardcoreBest[d] = parsed.hardcoreBest[d];
            });
          }
        }
      }
    } catch (e) { /* 壊れた記録は初期値で扱う */ }
    return rec;
  }
  function savePartyRecords(storage, rec) {
    try { if (storage && storage.setItem) storage.setItem(PARTY_RECORDS_KEY, JSON.stringify(rec)); } catch (e) { /* 保存できなくても対戦は続行 */ }
  }
  function recordPartyRelayResult(storage, teamScore) {
    var rec = loadPartyRecords(storage);
    var updated = typeof teamScore === "number" && teamScore > rec.relayBest;
    if (updated) {
      rec.relayBest = teamScore;
      savePartyRecords(storage, rec);
    }
    return { best: rec.relayBest, updated: updated };
  }
  /* エンドレスの記録: 家族の合計点と問題数。合計点が大きい方をベストとする (同点なら問題数) */
  function recordPartyEndlessResult(storage, score, count) {
    var rec = loadPartyRecords(storage);
    var updated = score > rec.endlessBest.score || (score === rec.endlessBest.score && count > rec.endlessBest.count);
    if (updated) {
      rec.endlessBest = { score: score, count: count };
      savePartyRecords(storage, rec);
    }
    return { best: rec.endlessBest, updated: updated };
  }
  /* ハードコアの記録: 難易度ごとに到達歩数のベストを持つ */
  function recordPartyHardcoreResult(storage, difficulty, depth) {
    var rec = loadPartyRecords(storage);
    var d = hardcoreDifficultyDef(difficulty).id;
    var updated = depth > (rec.hardcoreBest[d] || 0);
    if (updated) {
      rec.hardcoreBest[d] = depth;
      savePartyRecords(storage, rec);
    }
    return { best: rec.hardcoreBest[d], updated: updated, cleared: depth >= HARDCORE_GOAL };
  }
  /* 順位表 (同点は同順位)。opts.onlyAnswerers=true で出題者を除く。
     行にはモード別の状態 (ライフ・コマの位置・脱落) も含める */
  function partyStandings(match, opts) {
    var onlyAns = !!(opts && opts.onlyAnswerers);
    var rows = match.players.map(function (p, i) {
      return {
        index: i, name: p.name, score: p.score, correct: p.correct, answered: p.answered, bestStreak: p.bestStreak,
        lives: p.lives != null ? p.lives : null,
        position: p.position != null ? p.position : null,
        eliminated: !!(match.eliminated && match.eliminated[i])
      };
    }).filter(function (r) { return !onlyAns || r.index !== match.masterIndex; });
    rows.sort(function (a, b) { return b.score - a.score || b.correct - a.correct || a.index - b.index; });
    // 順位は並び順 (得点→正解数) と同じキーで判定する (3.571 G-06)
    var rank = 0, prev = null;
    rows.forEach(function (r, i) {
      if (prev === null || r.score !== prev.score || r.correct !== prev.correct) rank = i + 1;
      prev = r;
      r.rank = rank;
    });
    return rows;
  }
  /* 勝者 (同点・引き分けは複数人)。脱落した人は勝者にならない。
     sudden は残りライフの多さ、sugoroku はコマの進み具合が最優先、それ以外は得点の1位 */
  function partyWinners(match) {
    var rows = partyStandings(match, { onlyAnswerers: match.mode === "master" })
      .filter(function (r) { return !r.eliminated; });
    if (!rows.length) return [];
    if (match.mode === "endless") return rows; // 協力ゲーム: 全員が主役
    if (match.mode === "hardcore") return (match.hardcore && match.hardcore.cleared) ? rows : [];
    if (match.mode === "sudden") {
      var maxLives = Math.max.apply(null, rows.map(function (r) { return r.lives || 0; }));
      return rows.filter(function (r) { return (r.lives || 0) === maxLives; });
    }
    if (match.mode === "sugoroku") {
      if (match.goalIndex >= 0) return rows.filter(function (r) { return r.index === match.goalIndex; });
      var maxPos = Math.max.apply(null, rows.map(function (r) { return r.position || 0; }));
      return rows.filter(function (r) { return (r.position || 0) === maxPos; });
    }
    // 既定は得点の1位 (脱落者がいる場合は、残った人の中での最高得点)
    var maxScore = Math.max.apply(null, rows.map(function (r) { return r.score; }));
    return rows.filter(function (r) { return r.score === maxScore; });
  }

  var Core = {
    SAVE_KEY: SAVE_KEY, APP_VERSION: APP_VERSION, QUESTIONS_PER_QUEST: QUESTIONS_PER_QUEST, LOGIN_STONES: LOGIN_STONES,
    TICKET_MAX: TICKET_MAX, CONQUER_COUNT: CONQUER_COUNT, CORRECT_INTERVALS: CORRECT_INTERVALS, CLEAR_BONUS_STONES: CLEAR_BONUS_STONES,
    todayStr: todayStr, addDays: addDays, diffDays: diffDays,
    typeOf: typeOf, radicalName: radicalName, monsterLook: monsterLook, monsterRank: monsterRank,
    SHINY_RATE: SHINY_RATE, rollShinyEncounter: rollShinyEncounter, hasShiny: hasShiny, recordShinyDefeat: recordShinyDefeat,
    defaultSave: defaultSave, loadSave: loadSave, storeSave: storeSave,
    makeTransferCode: makeTransferCode, parseTransferCode: parseTransferCode, applyTransferCode: applyTransferCode,
    DEFAULT_NAME: DEFAULT_NAME, NAME_MAX: NAME_MAX,
    playerName: playerName, setPlayerName: setPlayerName, ensureAnonId: ensureAnonId,
    xpOf: xpOf, levelThreshold: levelThreshold, levelInfo: levelInfo,
    createBattle: createBattle, battleAttack: battleAttack,
    SECRET_APPEAR_RATE: SECRET_APPEAR_RATE, SECRET_HP_PER_QUESTION: SECRET_HP_PER_QUESTION,
    SECRET_DAMAGE_SCALE: SECRET_DAMAGE_SCALE, HIDDEN_MONSTER: HIDDEN_MONSTER,
    SECRET_PROFILE: SECRET_PROFILE, pickSecretTitle: pickSecretTitle, pickSecretLine: pickSecretLine,
    rollSecretEncounter: rollSecretEncounter, createSecretBattle: createSecretBattle,
    secretState: secretState, recordSecretEncounter: recordSecretEncounter, recordSecretDefeat: recordSecretDefeat,
    BATTLE_HP_PER_QUESTION: BATTLE_HP_PER_QUESTION, BATTLE_BASE_DAMAGE: BATTLE_BASE_DAMAGE,
    BATTLE_MID_DAMAGE: BATTLE_MID_DAMAGE, BATTLE_HEAL: BATTLE_HEAL,
    monsterState: monsterState, monsterStatus: monsterStatus,
    recordAnswer: recordAnswer, applyQuestResult: applyQuestResult,
    markStudied: markStudied, loginBonus: loginBonus, giveTicket: giveTicket,
    dueMonsters: dueMonsters, reviewTargetCount: reviewTargetCount, fieldAccuracy: fieldAccuracy, zukanSummary: zukanSummary,
    PAPER_WRITE_TIMES: PAPER_WRITE_TIMES, PAPER_LIST_MAX: PAPER_LIST_MAX, paperList: paperList, deferWrite: deferWrite, doneDeferred: doneDeferred,
    todayAnswerCount: todayAnswerCount,
    weakKanjiForPrint: weakKanjiForPrint,
    FORGE_MAX_LEVEL: FORGE_MAX_LEVEL, FORGE_CRAFT_MATERIALS: FORGE_CRAFT_MATERIALS,
    EQUIPMENT: EQUIPMENT, EQUIPMENT_BY_ID: EQUIPMENT_BY_ID,
    equipmentState: equipmentState, itemStat: itemStat,
    forgeCost: forgeCost, canForge: canForge, forge: forge,
    equip: equip, unequip: unequip, equipmentStats: equipmentStats, defShields: defShields,
    chocoState: chocoState, chocoAllDone: chocoAllDone,
    chocoTipShown: chocoTipShown, chocoMarkTip: chocoMarkTip,
    chocoMilestone: chocoMilestone, chocoGreeting: chocoGreeting, chocoMarkShown: chocoMarkShown,
    CHOCO_STREAK_MILESTONES: CHOCO_STREAK_MILESTONES,
    CHOCO_ZUKAN_MILESTONES: CHOCO_ZUKAN_MILESTONES,
    CHOCO_EXAM_MILESTONES: CHOCO_EXAM_MILESTONES,
    ADMIN_KEY: ADMIN_KEY, FEATURE_DEFS: FEATURE_DEFS,
    defaultAdminSettings: defaultAdminSettings, loadAdminSettings: loadAdminSettings,
    storeAdminSettings: storeAdminSettings, featureEnabled: featureEnabled,
    PREMIUM_ENFORCED: PREMIUM_ENFORCED, PREMIUM_TARGETS: PREMIUM_TARGETS,
    syncPremiumFlag: syncPremiumFlag, isPremium: isPremium, setPremium: setPremium,
    premiumLocked: premiumLocked, featureUnlocked: featureUnlocked, seriousUnlocked: seriousUnlocked,
    PROFILE_MAX: PROFILE_MAX, profileCount: profileCount, activeProfileIndex: activeProfileIndex,
    profileList: profileList, addProfile: addProfile, switchProfile: switchProfile,
    renameProfile: renameProfile, canAddProfile: canAddProfile,
    EXAM_TIME_LIMIT_SEC: EXAM_TIME_LIMIT_SEC, EXAM_MAX_SCORE: EXAM_MAX_SCORE,
    EXAM_PASS_RATE: EXAM_PASS_RATE, EXAM_FREE_TRIALS: EXAM_FREE_TRIALS,
    EXAM_PER_FIELD: EXAM_PER_FIELD, EXAM_WEIGHTS: EXAM_WEIGHTS,
    examState: examState, scoreExam: scoreExam, startExam: startExam,
    answerExamItem: answerExamItem, examRemainingSec: examRemainingSec,
    finishExam: finishExam, abandonExam: abandonExam,
    examTrialsUsed: examTrialsUsed, latestExam: latestExam, canStartExam: canStartExam,
    SERIOUS_TIME_LIMIT_SEC: SERIOUS_TIME_LIMIT_SEC, SERIOUS_FULL_PER_FIELD: SERIOUS_FULL_PER_FIELD,
    SERIOUS_MOCK_PER_FIELD: SERIOUS_MOCK_PER_FIELD, SERIOUS_HISTORY_MAX: SERIOUS_HISTORY_MAX,
    SERIOUS_SETTLED_MIN_CORRECT: SERIOUS_SETTLED_MIN_CORRECT,
    SERIOUS_SUGGEST_RATE: SERIOUS_SUGGEST_RATE, SERIOUS_REMIND80_RATE: SERIOUS_REMIND80_RATE,
    seriousState: seriousState, srsSettledRate: srsSettledRate,
    seriousTicketLeft: seriousTicketLeft, useSeriousTicket: useSeriousTicket,
    seriousShouldPropose: seriousShouldPropose, markSeriousProposed: markSeriousProposed,
    seriousReminders: seriousReminders, markSeriousReminded: markSeriousReminded,
    canStartSerious: canStartSerious, seriousDiagnosis: seriousDiagnosis,
    startSerious: startSerious, answerSeriousItem: answerSeriousItem,
    seriousLastIds: seriousLastIds, recordSeriousIds: recordSeriousIds,
    questKeyOf: questKeyOf, questLastKeySet: questLastKeySet, recordQuestKeys: recordQuestKeys,
    seriousRemainingSec: seriousRemainingSec, seriousSectionProgress: seriousSectionProgress,
    seriousSectionCleared: seriousSectionCleared, finishSerious: finishSerious,
    abandonSerious: abandonSerious, latestSerious: latestSerious, seriousHistory: seriousHistory,
    FINAL_QUESTION_COUNT: FINAL_QUESTION_COUNT, FINAL_PRIORITY_FIELDS: FINAL_PRIORITY_FIELDS,
    FINAL_FIELD_WEIGHTS: FINAL_FIELD_WEIGHTS, FINAL_FIELD_LABELS: FINAL_FIELD_LABELS,
    finalModeState: finalModeState, finalDaysLeft: finalDaysLeft,
    finalQuestionScore: finalQuestionScore, selectFinalQuestions: selectFinalQuestions,
    recordFinalRun: recordFinalRun, finalExamSummary: finalExamSummary,
    GRADE_NAMES: GRADE_NAMES, gradeName: gradeName, PASS_PRICE: PASS_PRICE, PASS_NEXT_DISCOUNT: PASS_NEXT_DISCOUNT,
    GRADE_REGISTRY: GRADE_REGISTRY, gradeRegistryEntry: gradeRegistryEntry,
    gradePoolEntries: gradePoolEntries, gradeSimpleAvailable: gradeSimpleAvailable,
    buildSimpleSet: buildSimpleSet, SIMPLE_QUESTION_COUNT: SIMPLE_QUESTION_COUNT,
    reportCardData: reportCardData, nextGradeOffer: nextGradeOffer,
    PARTY_MIN_PLAYERS: PARTY_MIN_PLAYERS, PARTY_MAX_PLAYERS: PARTY_MAX_PLAYERS,
    PARTY_PER_PLAYER: PARTY_PER_PLAYER, PARTY_BASE_POINT: PARTY_BASE_POINT,
    PARTY_STREAK_BONUS: PARTY_STREAK_BONUS, PARTY_STREAK_BONUS_MAX: PARTY_STREAK_BONUS_MAX,
    PARTY_BOSS_DAMAGE: PARTY_BOSS_DAMAGE, PARTY_BOSS_HP_PER_QUESTION: PARTY_BOSS_HP_PER_QUESTION,
    PARTY_ITEM_EACH: PARTY_ITEM_EACH, PARTY_ITEM_BONUS: PARTY_ITEM_BONUS, PARTY_ITEM_KINDS: PARTY_ITEM_KINDS,
    PARTY_SUDDEN_LIVES: PARTY_SUDDEN_LIVES,
    PARTY_ENDLESS_LIVES: PARTY_ENDLESS_LIVES,
    QUEST_DIFFICULTIES: QUEST_DIFFICULTIES, questDifficultyDef: questDifficultyDef,
    HARDCORE_GOAL: HARDCORE_GOAL, HARDCORE_DIFFICULTIES: HARDCORE_DIFFICULTIES, hardcoreDifficultyDef: hardcoreDifficultyDef,
    HARDCORE_HARD_CLEAR_STONES: HARDCORE_HARD_CLEAR_STONES,
    HARDCORE_HARD_CLEAR_MATERIAL_KINDS: HARDCORE_HARD_CLEAR_MATERIAL_KINDS,
    HARDCORE_HARD_CLEAR_MATERIAL_EACH: HARDCORE_HARD_CLEAR_MATERIAL_EACH,
    ENDLESS_LIVES_SOLO: ENDLESS_LIVES_SOLO,
    CHAPTER_BOSS_UNLOCK_CLEARS: CHAPTER_BOSS_UNLOCK_CLEARS, CHAPTER_BOSS_HP_PER_QUESTION: CHAPTER_BOSS_HP_PER_QUESTION,
    CHAPTER_BOSS_DAMAGE_SCALE: CHAPTER_BOSS_DAMAGE_SCALE, CHAPTER_BOSS_REWARD_STONES: CHAPTER_BOSS_REWARD_STONES,
    CHAPTER_BOSS_REPEAT_STONES: CHAPTER_BOSS_REPEAT_STONES, CHAPTER_BOSS_REWARD_MATERIAL_KINDS: CHAPTER_BOSS_REWARD_MATERIAL_KINDS,
    CHAPTER_BOSS_REWARD_MATERIAL_EACH: CHAPTER_BOSS_REWARD_MATERIAL_EACH, chapterBossState: chapterBossState,
    challengeState: challengeState, recordEndlessResult: recordEndlessResult, recordHardcoreResult: recordHardcoreResult,
    PARTY_SUGOROKU_GOAL: PARTY_SUGOROKU_GOAL, PARTY_SUGOROKU_BONUS_EVERY: PARTY_SUGOROKU_BONUS_EVERY,
    PARTY_RECORDS_KEY: PARTY_RECORDS_KEY,
    PARTY_MODES: PARTY_MODES, partyModeDef: partyModeDef, partyPointsForStreak: partyPointsForStreak,
    partyRelayPoints: partyRelayPoints, partyHintText: partyHintText,
    createPartyMatch: createPartyMatch, partyAnswererIndexes: partyAnswererIndexes,
    partyCurrent: partyCurrent, partyAnswer: partyAnswer, partyUseItem: partyUseItem,
    partyBombExplode: partyBombExplode,
    partyExtendQuestions: partyExtendQuestions, partyForceFinish: partyForceFinish,
    loadPartyRecords: loadPartyRecords, recordPartyRelayResult: recordPartyRelayResult,
    recordPartyEndlessResult: recordPartyEndlessResult, recordPartyHardcoreResult: recordPartyHardcoreResult,
    partyStandings: partyStandings, partyWinners: partyWinners
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Core;
  global.MojiCore = Core;
})(typeof window !== "undefined" ? window : globalThis);
