/* もじのくに プロトタイプ3: ガチャ + サポート編成 (DOM非依存。ブラウザ/Node両対応)
   リーガル前提: 石は勉強で貯める無償分のみ (課金で石は売らない)。
   コンプガチャ (特定の組み合わせで別景品) は入れない — ダブりは所持数として数えるだけ。
   排出率は RATES に定義し、ガチャ画面にもそのまま明記する。 */
(function (global) {
  "use strict";

  var GACHA_COST = 100; // 石100個で1回 (週2〜3回引けるペース設計: phase1-decisions.md の報酬計算)
  var FORMATION_MAX = 3; // サポート編成は最大3人 (idea-master-01.md)

  /* 排出率 (合計100%)。ガチャ画面にこのまま表示する */
  var RATES = [
    { rarity: 5, pct: 10 },
    { rarity: 4, pct: 30 },
    { rarity: 3, pct: 60 }
  ];

  /* サポートキャラ (完全オリジナル)。姿はモンスター生成の仕組み (部首→タイプ→形/色/飾り) を流用:
     lookSeed / lookRad を Core.monsterLook に渡して見た目を決める。
     effect.kind: "moneyPct" お金の入り+% / "stonesFlat" クリア時に石+個 /
                  "materialFlat" クリア時に type の素材+個 (type 省略時はキャラのタイプ) /
                  "stonesPct" クエストでもらえる石の入り+% (3.650 で新設し、全効果が実効になった。
                  経験値という仕組みが無いゲームなので、旧 xpPct (表示のみ) は石の%に読み替えた) */
  var CHARACTERS = [
    { id: "hoshie", name: "ホシエ", title: "星の読み手", type: "そら", rarity: 5, lookRad: "羽", lookSeed: "星",
      effect: { kind: "stonesPct", value: 10, implemented: true },
      intro: "星の読み手。夜空の文字を読むのが得意な、もじのくにの賢者。" },
    { id: "ougo", name: "オウゴ", title: "黄金の番人", type: "かね", rarity: 5, lookRad: "金", lookSeed: "王",
      effect: { kind: "moneyPct", value: 20, implemented: true },
      intro: "黄金の番人。集めたお金を上手に増やす、金庫の守り神。" },
    { id: "morizo", name: "モリゾー", title: "森の木こり", type: "もり", rarity: 4, lookRad: "木", lookSeed: "森",
      effect: { kind: "materialFlat", value: 2, implemented: true },
      intro: "森の木こり。クエストの帰りに、木の素材を拾ってきてくれる。" },
    { id: "hibana", name: "ヒバナ", title: "火花の踊り子", type: "ひ", rarity: 4, lookRad: "火", lookSeed: "炎",
      effect: { kind: "stonesFlat", value: 2, implemented: true },
      intro: "火花の踊り子。やる気の火花で、石を呼び寄せる小さな炎。" },
    { id: "mizuchi", name: "ミズチ", title: "清流の主", type: "みず", rarity: 4, lookRad: "氵", lookSeed: "流",
      effect: { kind: "moneyPct", value: 10, implemented: true },
      intro: "清流の主。川の恵みを分け合う、水の精霊。" },
    { id: "kotoha", name: "コトハ", title: "歌うたいの妖精", type: "ことば", rarity: 3, lookRad: "言", lookSeed: "葉",
      effect: { kind: "stonesFlat", value: 1, implemented: true },
      intro: "言葉の葉っぱを集める、歌うたいの妖精。" },
    { id: "tetta", name: "テッタ", title: "働き者の手伝い屋", type: "て", rarity: 3, lookRad: "手", lookSeed: "打",
      effect: { kind: "moneyPct", value: 5, implemented: true },
      intro: "働き者の手伝い屋。コツコツ稼ぐのが大好き。" },
    { id: "kokoro", name: "ココロ", title: "心の応援団長", type: "こころ", rarity: 3, lookRad: "心", lookSeed: "想",
      effect: { kind: "stonesPct", value: 5, implemented: true },
      intro: "心の応援団長。そばにいるだけで、がんばりが実る気がする。" },
    { id: "panta", name: "パンタ", title: "パンの妖精", type: "たべもの", rarity: 3, lookRad: "食", lookSeed: "麦",
      effect: { kind: "materialFlat", value: 1, implemented: true },
      intro: "パンの妖精。おやつの素材を、いつもポケットに忍ばせている。" },
    { id: "iwao", name: "イワオ", title: "岩山の番人", type: "つち", rarity: 3, lookRad: "土", lookSeed: "岩",
      effect: { kind: "materialFlat", value: 1, implemented: true },
      intro: "岩山の番人。どっしり構えて、土の素材を掘り出してくれる。" }
  ];
  var BY_ID = {};
  CHARACTERS.forEach(function (c) { BY_ID[c.id] = c; });

  function character(id) { return BY_ID[id] || null; }
  function pool(rarity) { return CHARACTERS.filter(function (c) { return c.rarity === rarity; }); }
  function stars(rarity) { var s = ""; for (var i = 0; i < rarity; i++) s += "★"; return s; }

  /* 効果の表示文 (3.650 ですべての効果が実効になったので「表示のみ」は無くなった) */
  function effectLabel(c) {
    var e = c.effect, base;
    if (e.kind === "moneyPct") base = "お金の入り +" + e.value + "%";
    else if (e.kind === "stonesFlat") base = "クエストクリアで 石 +" + e.value + "個";
    else if (e.kind === "materialFlat") base = "クエストクリアで " + c.type + "素材 +" + e.value + "個";
    else if (e.kind === "stonesPct") base = "クエストでもらえる石 +" + e.value + "%";
    else base = "";
    return base;
  }

  /* ---------- セーブ内のサポート状態 ---------- */
  function ensureSupport(save) {
    if (!save.support) save.support = { owned: {}, formation: [] };
    if (!save.support.owned) save.support.owned = {};
    if (!save.support.formation) save.support.formation = [];
    return save.support;
  }
  function ownedCount(save, id) {
    var o = ensureSupport(save).owned[id];
    return o ? o.count : 0;
  }
  function isFormed(save, id) { return ensureSupport(save).formation.indexOf(id) >= 0; }

  /* ---------- ガチャ ---------- */
  // rng: [0,1) を返す関数 (テストで差し替え可能)
  function rollRarity(rng) {
    var r = (rng || Math.random)() * 100, acc = 0;
    for (var i = 0; i < RATES.length; i++) {
      acc += RATES[i].pct;
      if (r < acc) return RATES[i].rarity;
    }
    return RATES[RATES.length - 1].rarity;
  }
  function draw(save, rng, date) {
    rng = rng || Math.random;
    if (save.wallet.stones < GACHA_COST) {
      return { ok: false, reason: "stones", need: GACHA_COST - save.wallet.stones };
    }
    save.wallet.stones -= GACHA_COST;
    var rarity = rollRarity(rng);
    var p = pool(rarity);
    var chara = p[Math.floor(rng() * p.length) % p.length];
    var sup = ensureSupport(save);
    var isNew = !sup.owned[chara.id];
    if (isNew) sup.owned[chara.id] = { count: 1, firstAt: date || null };
    else sup.owned[chara.id].count += 1;
    return { ok: true, chara: chara, rarity: rarity, isNew: isNew, count: sup.owned[chara.id].count, cost: GACHA_COST };
  }

  /* ---------- 編成 ---------- */
  function toggleFormation(save, id) {
    if (!character(id)) return { ok: false, reason: "unknown" };
    if (ownedCount(save, id) <= 0) return { ok: false, reason: "notOwned" };
    var sup = ensureSupport(save);
    var ix = sup.formation.indexOf(id);
    if (ix >= 0) { sup.formation.splice(ix, 1); return { ok: true, formed: false }; }
    if (sup.formation.length >= FORMATION_MAX) return { ok: false, reason: "full", max: FORMATION_MAX };
    sup.formation.push(id);
    return { ok: true, formed: true };
  }
  function formationMembers(save) {
    return ensureSupport(save).formation.map(function (id) { return character(id); }).filter(Boolean);
  }

  /* ---------- サポート効果 (プロトタイプ追加効果) ----------
     既存の確定報酬 (Core.applyQuestResult の数値) は一切変えず、
     クエスト結果に「上乗せ」する分だけをここで計算して wallet に足す。
     res: applyQuestResult の戻り値 {stones, money, materials} */
  function supportBonuses(save, res) {
    var stones = 0, money = 0, materials = {};
    var moneyPct = 0, stonesPct = 0;
    formationMembers(save).forEach(function (c) {
      var e = c.effect;
      if (e.kind === "moneyPct") moneyPct += e.value;
      else if (e.kind === "stonesPct") stonesPct += e.value;
      else if (e.kind === "stonesFlat") stones += e.value;
      else if (e.kind === "materialFlat") { var t = e.type || c.type; materials[t] = (materials[t] || 0) + e.value; }
    });
    if (moneyPct > 0) money = Math.floor((res.money || 0) * moneyPct / 100);
    if (stonesPct > 0) stones += Math.floor((res.stones || 0) * stonesPct / 100);
    return { stones: stones, money: money, materials: materials, moneyPct: moneyPct, stonesPct: stonesPct };
  }
  function applySupportBonuses(save, res) {
    var b = supportBonuses(save, res);
    save.wallet.stones += b.stones;
    save.wallet.money += b.money;
    Object.keys(b.materials).forEach(function (t) {
      save.wallet.materials[t] = (save.wallet.materials[t] || 0) + b.materials[t];
    });
    return b;
  }

  var Gacha = {
    GACHA_COST: GACHA_COST, FORMATION_MAX: FORMATION_MAX, RATES: RATES, CHARACTERS: CHARACTERS,
    character: character, pool: pool, stars: stars, effectLabel: effectLabel,
    ensureSupport: ensureSupport, ownedCount: ownedCount, isFormed: isFormed,
    rollRarity: rollRarity, draw: draw,
    toggleFormation: toggleFormation, formationMembers: formationMembers,
    supportBonuses: supportBonuses, applySupportBonuses: applySupportBonuses
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Gacha;
  global.MojiGacha = Gacha;
})(typeof window !== "undefined" ? window : globalThis);
