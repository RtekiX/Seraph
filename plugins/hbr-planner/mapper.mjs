/**
 * Pure data mappers between Seraph JSON files and external hbr-planner master/account JSON schemas.
 * Strictly obeys hbr-planner account validation rules (zero extra unknown keys).
 */
import fs from 'node:fs';
import path from 'node:path';
import { formatEnemyPattern } from '../../lib/master-sync.mjs';

// Common Traditional / Japanese Kanji -> Simplified Chinese normalization pairs used in HBR names
const CHAR_MAP = new Map(Object.entries({
  闇: '暗', 無: '无', 氷: '冰', 斬: '斩', 突: '突', 打: '打', 後: '后',
  彌: '弥', 櫻: '樱', 瀨: '濑', 藍: '蓝', 豐: '丰', 華: '华',
  國: '国', 蒼: '苍', 東: '东', 淺: '浅', 澤: '泽', 脇: '胁',
  倉: '仓', 憐: '怜', 鶴: '鹤', 聖: '圣', 瑪: '玛', 麗: '丽',
  愛: '爱', 實: '实', 葉: '叶', 劍: '剑', 戰: '战', 藝: '艺',
  術: '术', 響: '响', 鈴: '铃', 銀: '银', 鋼: '钢', 鐵: '铁',
  鳳: '凤', 凰: '凰', 龍: '龙', 飛: '飞', 雲: '云', 風: '风',
  電: '电', 陽: '阳', 陰: '阴', 雙: '双', 單: '单', 獨: '独',
  純: '纯', 紅: '红', 綠: '绿', 藍: '蓝', 黑: '黑', 黃: '黄',
  繪: '绘', 綾: '绫', 紗: '纱', 織: '织', 結: '结', 絲: '丝',
  綾: '绫', 詩: '诗', 語: '语', 誠: '诚', 靜: '静', 優: '优',
  儀: '仪', 凜: '凛', 涼: '凉', 準: '准', 決: '决', 擊: '击',
  滅: '灭', 破: '破', 壞: '坏', 斷: '断', 絕: '绝', 終: '终',
  極: '极', 樂: '乐', 夢: '梦', 幻: '幻', 戀: '恋', 願: '愿',
  祈: '祈', 聲: '声', 聽: '听', 聞: '闻', 見: '见', 觀: '观',
  點: '点', 條: '条', 樣: '样', 機: '机', 構: '构', 標: '标',
  權: '权', 轉: '转', 輕: '轻', 車: '车', 軍: '军', 輝: '辉',
  進: '进', 運: '运', 連: '连', 違: '违', 遠: '远', 選: '选',
  開: '开', 關: '关', 門: '门', 間: '间', 閃: '闪', 閉: '闭',
  隊: '队', 階: '阶', 際: '际', 隱: '隐', 難: '难', 離: '离',
  雜: '杂', 領: '领', 頭: '头', 顔: '颜', 顏: '颜', 題: '题',
  鳴: '鸣', 齊: '齐', 齒: '齿', 齡: '龄', 國: '国', 圓: '圆',
  團: '团', 圖: '图', 壓: '压', 場: '场', 壞: '坏', 聲: '声',
  夜: '夜', 咲: '咲', 吹: '吹', 雪: '雪', 泉: '泉', 姫: '姬',
  恵: '惠', 塚: '冢', 篠: '筱', 斎: '斋', 齋: '斋', 樋: '樋',
  柊: '柊', 桐: '桐', 茅: '茅', 逢: '逢', 國: '国', 朝: '朝',
  丸: '丸', 天: '天', 菅: '菅', 伊: '伊', 逢: '逢', 蔵: '藏',
  藏: '藏', 邊: '边', 邊: '边', 嶋: '岛', 島: '岛', 崎: '崎',
  﨑: '崎', 髙: '高', 濱: '滨', 浜: '滨', 廣: '广', 広: '广',
  眞: '真', 禮: '礼', 礼: '礼', 祐: '佑', 凜: '凛', 栞: '栞',
  來: '来', 亜: '亚', 亞: '亚', 榮: '荣', 栄: '荣', 學: '学',
  学: '学', 數: '数', 氣: '气', 気: '气', 實: '实', 実: '实',
  黒: '黑', 衛: '卫', 護: '护', 貴: '贵', 財: '财', 賞: '赏',
  讓: '让', 護: '护', 讚: '赞', 變: '变', 靈: '灵', 霊: '灵',
  惡: '恶', 悪: '恶', 魔: '魔', 覺: '觉', 覚: '觉', 獸: '兽',
  獣: '兽', 戀: '恋', 恋: '恋', 貓: '猫', 猫: '猫', 燈: '灯',
  灯: '灯', 萬: '万', 万: '万', 與: '与', 与: '与', 兩: '两',
  両: '两', 豐: '丰', 豊: '丰', 禮: '礼', 體: '体', 体: '体',
  會: '会', 会: '会', 餘: '余', 余: '余', 億: '亿', 億: '亿',
  儀: '仪', 兒: '儿', 児: '儿', 內: '内', 内: '内', 寫: '写',
  写: '写', 處: '处', 処: '处', 務: '务', 務: '务', 動: '动',
  動: '动', 勝: '胜', 勢: '势', 勵: '励', 號: '号', 號: '号',
  國: '国', 壽: '寿', 寿: '寿', 奪: '夺', 奬: '奖', 獎: '奖',
  將: '将', 專: '专', 専: '专', 對: '对', 対: '对', 導: '导',
  屬: '属', 岡: '冈', 嵐: '岚', 帶: '带', 帯: '带', 歸: '归',
  帰: '归', 應: '应', 応: '应', 廢: '废', 廃: '废', 彈: '弹',
  弾: '弹', 從: '从', 従: '从', 復: '复', 憶: '忆', 懸: '悬',
  戶: '户', 戸: '户', 擇: '择', 擇: '择', 據: '据', 擁: '拥',
  撃: '击', 擊: '击', 數: '数', 斷: '断', 曉: '晓', 暁: '晓',
  書: '书', 條: '条', 業: '业', 樂: '乐', 歐: '欧', 歲: '岁',
  歳: '岁', 殘: '残', 残: '残', 殼: '壳', 殻: '壳', 氣: '气',
  淵: '渊', 溫: '温', 滿: '满', 満: '满', 潛: '潜', 滅: '灭',
  無: '无', 然: '然', 熾: '炽', 燃: '燃', 爭: '争', 爲: '为',
  為: '为', 獸: '兽', 獻: '献', 環: '环', 現: '现', 產: '产',
  異: '异', 盡: '尽', 確: '确', 離: '离', 種: '种', 穩: '稳',
  立: '立', 競: '竞', 簡: '简', 築: '筑', 節: '节', 繼: '继',
  續: '续', 緋: '绯', 織: '织', 聖: '圣', 華: '华', 萬: '万',
  蘭: '兰', 藥: '药', 補: '补', 裝: '装', 装: '装', 親: '亲',
  解: '解', 記: '记', 許: '许', 設: '设', 話: '话', 語: '语',
  識: '识', 議: '议', 護: '护', 譯: '译', 貝: '贝', 負: '负',
  質: '质', 購: '购', 賽: '赛', 贊: '赞', 起: '起', 跡: '迹',
  輕: '轻', 輪: '轮', 輸: '输', 辭: '辞', 達: '达', 違: '违',
  遙: '遥', 選: '选', 遺: '遗', 還: '还', 郵: '邮', 鄉: '乡',
  郷: '乡', 鑑: '鉴', 鑰: '钥', 鐘: '钟', 鑽: '钻', 長: '长',
  問: '问', 閃: '闪', 隊: '队', 陽: '阳', 際: '际', 險: '险',
  隱: '隐', 離: '离', 霸: '霸', 靜: '静', 響: '响', 頁: '页',
  須: '须', 順: '顺', 領: '领', 類: '类', 願: '愿', 飾: '饰',
  餘: '余', 馬: '马', 騎: '骑', 駿: '骏', 魂: '魂', 魅: '魅',
  鳳: '凤', 鴉: '鸦', 鶴: '鹤', 鷹: '鹰', 黎: '黎', 黑: '黑',
  點: '点', 黨: '党', 齊: '齐',
}));

const ELEM_TO_CN = {
  Fire: '火',
  Ice: '冰',
  Thunder: '雷',
  Light: '光',
  Dark: '暗',
  Void: '无',
};

const ELEM_CN_TO_EN = {
  火: 'Fire',
  冰: 'Ice',
  雷: 'Thunder',
  光: 'Light',
  暗: 'Dark',
  闇: 'Dark',
  无: 'Void',
  無: 'Void',
};

export function normalizeText(str) {
  let out = '';
  for (const ch of String(str || '').trim()) {
    out += CHAR_MAP.get(ch) ?? ch;
  }
  return out
    .toLowerCase()
    .replace(/[\s・·・'"`~!@#$%^&*()\-_=+[\]{}|\\;:,./<>?？！。，、《》「」『』【】（）—–]+/g, '');
}

function normalizeElems(arr) {
  const set = new Set();
  for (const e of arr || []) {
    const trimmed = String(e || '').trim();
    if (!trimmed) continue;
    if (ELEM_TO_CN[trimmed]) set.add(ELEM_TO_CN[trimmed]);
    else if (ELEM_CN_TO_EN[trimmed]) set.add(ELEM_TO_CN[ELEM_CN_TO_EN[trimmed]]);
    else set.add(normalizeText(trimmed));
  }
  if (set.size === 0) set.add('无');
  return set;
}

// Common community / localized character name aliases -> official chara_label
const CHARA_ALIASES = new Map(Object.entries({
  [normalizeText('蒼井繪里香')]: 'EAoi',
  [normalizeText('苍井绘里香')]: 'EAoi',
  [normalizeText('神崎阿德爾海德')]: 'AKanzaki',
  [normalizeText('神崎阿德尔海德')]: 'AKanzaki',
  [normalizeText('白河由依奈')]: 'YShirakawa',
  [normalizeText('松岡蒂羅爾')]: 'CMatsuoka',
  [normalizeText('松冈蒂罗尔')]: 'CMatsuoka',
  [normalizeText('由依')]: 'CathyB',
  [normalizeText('久子')]: 'BiancaA',
  [normalizeText('摩爾加納')]: 'EmaB',
  [normalizeText('摩尔加纳')]: 'EmaB',
  [normalizeText('芳澤霞')]: 'EmaD',
  [normalizeText('芳泽霞')]: 'EmaD',
}));

function getZhCharName(zhTw, charaLabel, fallback) {
  const ch = zhTw?.character || {};
  const last = ch.lastname?.[charaLabel] || '';
  const mid = ch.middlename?.[charaLabel] || '';
  const first = ch.firstname?.[charaLabel] || '';
  const combined = `${last}${mid}${first}`.trim();
  return combined || String(fallback || '').split('—')[0].trim();
}

function getZhCardName(zhTw, styleLabel, fallback) {
  return zhTw?.card?.name?.[styleLabel] || fallback || '';
}

function bigramOverlap(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) {
    return (a.includes(b) || b.includes(a)) ? 0.6 : 0;
  }
  const setA = new Set();
  for (let i = 0; i < a.length - 1; i++) setA.add(a.slice(i, i + 2));
  const setB = new Set();
  for (let i = 0; i < b.length - 1; i++) setB.add(b.slice(i, i + 2));
  let hit = 0;
  for (const bg of setA) if (setB.has(bg)) hit++;
  return hit / Math.max(setA.size, setB.size);
}

/**
 * Maps Seraph roster styles to official hbr-planner master style labels.
 * Mutates `roster.styles` only when `dryRun` is false.
 * When `enrichZhTw` is true (default), updates `character`, `styleName`, `alias`, and `skills[]`
 * using official Traditional Chinese names from `zhTW.json`.
 */
export function mapRosterToMaster(
  roster,
  stylesJson,
  zhTwJson = {},
  { dryRun = false, force = false, enrichZhTw = true, skillsByLabel = null } = {},
) {
  const masterStyles = (stylesJson || []).filter((s) => s.tier === 'SS' || s.tier === 'SSR');
  const masterByLabel = new Map(masterStyles.map((s) => [s.label, s]));

  // Precompute normalized metadata for master styles
  const enrichedMaster = masterStyles.map((s) => {
    const zhChar = getZhCharName(zhTwJson, s.chara_label, s.chara);
    const jpChar = String(s.chara || '').split('—')[0].trim();
    const zhCard = getZhCardName(zhTwJson, s.label, s.name);
    const jpCard = s.name || '';
    const isResonance = s.tier === 'SSR';
    return {
      raw: s,
      label: s.label,
      charaLabel: s.chara_label,
      team: s.team || '',
      role: s.role || '',
      tier: s.tier,
      isResonance,
      elems: normalizeElems(s.elements),
      zhChar,
      jpChar,
      zhCard,
      jpCard,
      nCharZh: normalizeText(zhChar),
      nCharJp: normalizeText(jpChar),
      nCardZh: normalizeText(zhCard),
      nCardJp: normalizeText(jpCard),
      nLabel: normalizeText(s.label),
    };
  });

  // Track already assigned labels to prevent accidental duplicates when possible
  const usedLabels = new Set();
  if (!force) {
    for (const st of roster.styles || []) {
      if (st.gameLabel && masterByLabel.has(st.gameLabel)) {
        usedLabels.add(st.gameLabel);
      }
    }
  }

  const matched = [];
  const unmatched = [];
  const ambiguous = [];
  let alreadyMapped = 0;
  let newlyMapped = 0;

  // Score character match first
  const scoreChar = (sNorm, m) => {
    if (!sNorm) return 0;
    if (CHARA_ALIASES.get(sNorm) === m.charaLabel) return 100;
    if (sNorm === m.nCharZh || sNorm === m.nCharJp) return 100;
    if (m.nCharZh && (m.nCharZh.includes(sNorm) || sNorm.includes(m.nCharZh))) return 80;
    if (m.nCharJp && (m.nCharJp.includes(sNorm) || sNorm.includes(m.nCharJp))) return 75;
    const ov = Math.max(bigramOverlap(sNorm, m.nCharZh), bigramOverlap(sNorm, m.nCharJp));
    return ov >= 0.5 ? Math.round(ov * 60) : 0;
  };

  const buildStyleSkills = (masterStyle) => {
    const rawSkills = Array.isArray(masterStyle?.skills) ? masterStyle.skills : [];
    const out = [];
    for (const sk of rawSkills) {
      const lbl = sk?.label;
      if (!lbl) continue;
      const full = skillsByLabel?.get?.(lbl) || sk;
      const zhName = zhTwJson?.skill?.name?.[lbl] || full.name || sk.name || lbl;
      const jpName = full.name || sk.name || lbl;
      const spCost = typeof full.sp_cost === 'number' ? full.sp_cost : (typeof sk.sp_cost === 'number' ? sk.sp_cost : null);
      const maxUses = Array.isArray(full.use_count)
        ? (full.use_count[full.use_count.length - 1] ?? null)
        : (typeof full.use_count === 'number' ? full.use_count : null);
      out.push({
        label: lbl,
        name: zhName,
        jpName: jpName !== zhName ? jpName : undefined,
        spCost,
        maxUses: maxUses && maxUses > 0 ? maxUses : null,
        passive: Boolean(full.passive),
      });
    }
    return out;
  };

  const applyEnrichment = (st, m) => {
    if (!enrichZhTw || !m) return;
    if (m.zhChar) st.character = m.zhChar;
    const officialCard = m.zhCard || m.jpCard || '';
    if (officialCard) {
      const prevName = String(st.styleName || '').trim();
      if (prevName && prevName !== officialCard && normalizeText(prevName) !== normalizeText(officialCard)) {
        if (!st.alias) st.alias = prevName;
      }
      st.styleName = officialCard;
    }
    st.skills = buildStyleSkills(m.raw);
  };

  // Pass 1: score each unmapped Seraph style against candidate master styles
  const plans = [];
  for (const st of roster.styles || []) {
    if (!force && st.gameLabel && masterByLabel.has(st.gameLabel)) {
      alreadyMapped++;
      if (!dryRun && enrichZhTw) {
        const mObj = enrichedMaster.find((x) => x.label === st.gameLabel);
        applyEnrichment(st, mObj);
      }
      matched.push({ id: st.id, character: st.character, styleName: st.styleName, gameLabel: st.gameLabel, score: 999, status: 'existing' });
      continue;
    }

    const sChar = normalizeText(st.character);
    const sName = normalizeText(st.alias || st.styleName);
    const sNameAlt = normalizeText(st.styleName);
    const sElems = normalizeElems(st.elements);
    const sIsGold = st.rarity === '金SS';
    const sIsPurple = st.rarity === '紫SS';

    const candidates = [];
    for (const m of enrichedMaster) {
      const charScore = scoreChar(sChar, m);
      if (charScore < 60) continue;

      let score = charScore;
      // Tier alignment scoring (disambiguates SS vs SSR styles like YoOhshima04 vs YoOhshima07, FMikoto03 vs FMikoto05, IRedmayne05 vs IRedmayne08)
      if (sIsGold) {
        score += m.tier === 'SS' ? 25 : -25;
      } else if (sIsPurple) {
        score += m.tier === 'SSR' ? 25 : -10;
      }

      // Element matching
      let elemHits = 0;
      for (const e of sElems) if (m.elems.has(e)) elemHits++;
      const elemExact = elemHits === sElems.size && elemHits === m.elems.size;
      if (elemExact) score += 45;
      else if (elemHits > 0) score += 20;
      else score -= 30;

      // Role matching
      if (st.role && m.role === st.role) score += 30;
      else if (st.role && m.role && st.role !== 'Rider') score -= 15;

      // Squad/team bonus
      if (st.squad && m.team && normalizeText(st.squad) === normalizeText(m.team)) score += 10;

      // Name matching (card name / JP name / label / alias)
      const namesToCheck = [...new Set([sName, sNameAlt].filter(Boolean))];
      let bestNameScore = 0;
      for (const nm of namesToCheck) {
        const nameExact = nm === m.nCardZh || nm === m.nCardJp;
        const nameContain = (m.nCardZh && (m.nCardZh.includes(nm) || nm.includes(m.nCardZh)))
          || (m.nCardJp && (m.nCardJp.includes(nm) || nm.includes(m.nCardJp)));
        const bg = Math.max(bigramOverlap(nm, m.nCardZh), bigramOverlap(nm, m.nCardJp));
        let cur = 0;
        if (nameExact) cur = 60;
        else if (nameContain) cur = 40;
        else if (bg >= 0.25) cur = Math.round(bg * 35);

        if ((nm.includes('配布') || nm.includes('ss1') || nm.includes('原皮')) && /01$/.test(m.label)) {
          cur += 22;
        }
        if ((nm.includes('unison') || nm.includes('双') || nm.includes('联合')) && m.elems.size >= 2) {
          cur += 18;
        }
        if (cur > bestNameScore) bestNameScore = cur;
      }
      score += bestNameScore;

      if (sIsGold && /01$/.test(m.label)) {
        score += 6;
      }

      if (usedLabels.has(m.label)) {
        score -= 25;
      }

      candidates.push({ m, score });
    }

    candidates.sort((a, b) => b.score - a.score);
    plans.push({ st, candidates });
  }

  // Greedy assign highest-margin matches first so unique styles lock cleanly before nicknames
  plans.sort((a, b) => {
    const sa = a.candidates[0]?.score ?? -999;
    const sb = b.candidates[0]?.score ?? -999;
    const ma = sa - (a.candidates[1]?.score ?? -999);
    const mb = sb - (b.candidates[1]?.score ?? -999);
    return (sb + mb * 0.5) - (sa + ma * 0.5);
  });

  const newlyUsed = new Set(usedLabels);
  for (const { st, candidates } of plans) {
    const filtered = candidates.map((c) => ({
      ...c,
      adjScore: c.score - (newlyUsed.has(c.m.label) && !usedLabels.has(c.m.label) ? 40 : 0),
    })).sort((a, b) => b.adjScore - a.adjScore);

    const best = filtered[0];
    const second = filtered[1];

    if (!best || best.adjScore < 110) {
      unmatched.push({
        id: st.id,
        character: st.character,
        styleName: st.styleName,
        role: st.role,
        elements: st.elements,
        topCandidates: filtered.slice(0, 3).map((c) => ({
          label: c.m.label,
          zhCard: c.m.zhCard,
          jpCard: c.m.jpCard,
          role: c.m.role,
          elements: c.m.raw.elements,
          score: c.adjScore,
        })),
      });
      continue;
    }

    const gap = second ? best.adjScore - second.adjScore : 999;
    if (gap < 8 && best.adjScore < 180) {
      ambiguous.push({
        id: st.id,
        character: st.character,
        styleName: st.styleName,
        role: st.role,
        elements: st.elements,
        topCandidates: filtered.slice(0, 3).map((c) => ({
          label: c.m.label,
          zhCard: c.m.zhCard,
          jpCard: c.m.jpCard,
          role: c.m.role,
          elements: c.m.raw.elements,
          score: c.adjScore,
        })),
      });
      continue;
    }

    newlyUsed.add(best.m.label);
    newlyMapped++;
    if (!dryRun) {
      st.gameLabel = best.m.label;
      st.charaLabel = best.m.charaLabel;
      applyEnrichment(st, best.m);
    }
    matched.push({
      id: st.id,
      character: st.character,
      styleName: st.styleName,
      gameLabel: best.m.label,
      charaLabel: best.m.charaLabel,
      zhCard: best.m.zhCard,
      score: best.adjScore,
      status: 'new',
    });
  }

  return {
    total: (roster.styles || []).length,
    matchedCount: matched.length,
    alreadyMapped,
    newlyMapped,
    unmatchedCount: unmatched.length,
    ambiguousCount: ambiguous.length,
    matched,
    unmatched,
    ambiguous,
  };
}

function parseStyleLevel(levelStr) {
  const m = String(levelStr || '').match(/^(\d+)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 0 && n <= 200 ? n : null;
}

/**
 * Exports Seraph roster + account to a strict hbr-planner account.json.
 * Non-destructive: preserves existing equipment, orb_activation, latent_nodes/levels,
 * blossomed, orb_complete, reincarnation, title_rank, and higher character levels.
 */
export function exportToHbrAccount(roster, account, existingAccount = null, stylesByLabel = new Map()) {
  const prev = (existingAccount && typeof existingAccount === 'object') ? existingAccount : {};
  const out = {
    characters: {},
    styles: {},
    skill_state: {},
    orb_activation: prev.orb_activation && typeof prev.orb_activation === 'object' ? { ...prev.orb_activation } : {},
    squad_sync: {},
    equipment: prev.equipment && typeof prev.equipment === 'object' ? JSON.parse(JSON.stringify(prev.equipment)) : {},
  };

  // Preserve existing characters cleanly (strict allowed keys: level, reincarnation, title_rank)
  if (prev.characters && typeof prev.characters === 'object') {
    for (const [cid, rec] of Object.entries(prev.characters)) {
      if (!rec || typeof rec !== 'object') continue;
      const clean = {};
      if (Number.isInteger(rec.level) && rec.level >= 1 && rec.level <= 200) clean.level = rec.level;
      if (Number.isInteger(rec.reincarnation) && rec.reincarnation >= 0 && rec.reincarnation <= 20) clean.reincarnation = rec.reincarnation;
      if (Number.isInteger(rec.title_rank) && rec.title_rank >= 1 && rec.title_rank <= 15) clean.title_rank = rec.title_rank;
      out.characters[cid] = clean;
    }
  }

  // Preserve existing styles cleanly (strict allowed keys)
  if (prev.styles && typeof prev.styles === 'object') {
    for (const [sid, rec] of Object.entries(prev.styles)) {
      if (!rec || typeof rec !== 'object') continue;
      if (stylesByLabel.size > 0 && !stylesByLabel.has(sid)) continue;
      const clean = { owned: Boolean(rec.owned) };
      if (Number.isInteger(rec.breakthrough)) clean.breakthrough = rec.breakthrough;
      if (Number.isInteger(rec.style_level)) clean.style_level = rec.style_level;
      if (typeof rec.blossomed === 'boolean') clean.blossomed = rec.blossomed;
      if (typeof rec.orb_complete === 'boolean') clean.orb_complete = rec.orb_complete;
      if (rec.latent_nodes && typeof rec.latent_nodes === 'object') clean.latent_nodes = { ...rec.latent_nodes };
      else if (rec.latent_levels && typeof rec.latent_levels === 'object') clean.latent_levels = { ...rec.latent_levels };
      out.styles[sid] = clean;
    }
  }

  // Preserve existing skill_state
  if (prev.skill_state && typeof prev.skill_state === 'object') {
    for (const [k, v] of Object.entries(prev.skill_state)) {
      if (k.includes('|')) out.skill_state[k] = v;
    }
  }

  // Preserve existing squad_sync
  if (prev.squad_sync && typeof prev.squad_sync === 'object') {
    for (const [sq, lv] of Object.entries(prev.squad_sync)) {
      if (Number.isInteger(lv) && lv >= 1 && lv <= 3) out.squad_sync[sq] = lv;
    }
  }

  const charMaxLb = new Map();
  let exportedStyles = 0;
  let skippedUnmapped = 0;

  for (const st of roster.styles || []) {
    const sid = st.gameLabel;
    if (!sid || (stylesByLabel.size > 0 && !stylesByLabel.has(sid))) {
      skippedUnmapped++;
      continue;
    }
    const master = stylesByLabel.get(sid);
    const chara = st.charaLabel || master?.chara_label;
    const maxTierLb = master?.tier === 'S' ? 10 : (master?.tier === 'A' ? 20 : 4);
    const lb = Math.max(0, Math.min(maxTierLb, Number.isInteger(Number(st.lb)) ? Number(st.lb) : 0));
    const owned = st.owned !== false;

    const existing = out.styles[sid] ? { ...out.styles[sid] } : {};
    existing.owned = owned;
    existing.breakthrough = lb;
    const sl = parseStyleLevel(st.level);
    if (sl !== null) {
      existing.style_level = existing.style_level !== undefined ? Math.max(existing.style_level, sl) : sl;
    }
    out.styles[sid] = existing;
    exportedStyles++;

    if (owned && chara) {
      charMaxLb.set(chara, Math.max(charMaxLb.get(chara) ?? 0, Math.min(4, lb)));
      if (st.masterUnlocked === true || st.masterUnlocked === false) {
        out.skill_state[`${chara}|master`] = st.masterUnlocked;
      }
    }
  }

  // Fill estimated shared character levels when missing or lower than 140 + 10*maxLB
  for (const [chara, maxLb] of charMaxLb.entries()) {
    const estLevel = Math.min(200, 140 + 10 * maxLb);
    const cur = out.characters[chara] ? { ...out.characters[chara] } : {};
    if (!cur.level || cur.level < estLevel) {
      cur.level = estLevel;
    }
    out.characters[chara] = cur;
  }

  // Map squad sync percentage -> integer level 1..3
  const syncMap = account?.squadSyncLevels || {};
  for (const [squad, pct] of Object.entries(syncMap)) {
    const num = Number(pct || 0);
    if (num >= 200) out.squad_sync[squad] = 3;
    else if (num >= 100) out.squad_sync[squad] = 2;
    else if (num > 0) out.squad_sync[squad] = 1;
  }

  return {
    account: out,
    summary: {
      exportedStyles,
      skippedUnmapped,
      characters: Object.keys(out.characters).length,
      squadSync: { ...out.squad_sync },
      equipmentCategories: Object.fromEntries(
        Object.entries(out.equipment).map(([k, arr]) => [k, Array.isArray(arr) ? arr.length : 0]),
      ),
    },
  };
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function isActiveAt(entry, atMs) {
  if (!entry?.in_date || !entry?.out_date) return true;
  const start = Date.parse(entry.in_date);
  const end = Date.parse(entry.out_date);
  return Number.isFinite(start) && Number.isFinite(end) ? (start <= atMs && atMs <= end) : true;
}

function formatWeaknesses(bnList) {
  if (!Array.isArray(bnList) || !bnList.length) return [];
  const out = [];
  const elemRes = bnList[0]?.r || [];
  for (const pair of elemRes) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const [el, val] = pair;
    if (val < 0) {
      const cn = ELEM_TO_CN[el] || el;
      out.push(`${cn} (${val}%)`);
    }
  }
  return out;
}

function formatResistances(bnList) {
  if (!Array.isArray(bnList) || !bnList.length) return [];
  const out = [];
  const elemRes = bnList[0]?.r || [];
  for (const pair of elemRes) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const [el, val] = pair;
    if (val > 0) {
      const cn = ELEM_TO_CN[el] || el;
      out.push(`${cn} (+${val}%)`);
    }
  }
  return out;
}

/**
 * Parses master JSON files from an hbr-planner local data directory and updates
 * `modes.score_attack` (and optionally `modes.astrarium`) inside Seraph's battles.json.
 * Never touches `anachronies_ex` or `encounter`.
 */
export function syncBattlesFromMaster(battlesJson, dataDir, { eventNumber, atIso } = {}) {
  const saPath = path.join(dataDir, 'score_attack.json');
  if (!fs.existsSync(saPath)) {
    throw new Error(`找不到 ${saPath}`);
  }
  const saRaw = JSON.parse(fs.readFileSync(saPath, 'utf8'));
  const events = Array.isArray(saRaw) ? saRaw : [saRaw];
  const ev = eventNumber
    ? events.find((e) => e.label === `scoreAttack${eventNumber}`)
    : events[events.length - 1];
  if (!ev) {
    throw new Error(`未在 score_attack.json 中找到第 ${eventNumber} 期数据`);
  }

  const atMs = atIso ? Date.parse(atIso) : Date.now();
  const zhPath = path.join(dataDir, 'zhTW.json');
  const zhTw = fs.existsSync(zhPath) ? JSON.parse(fs.readFileSync(zhPath, 'utf8')) : {};

  const numMatch = String(ev.label || '').match(/(\d+)$/);
  const num = numMatch ? Number(numMatch[1]) : eventNumber;

  const normal40 = (ev.battles || []).find((b) => b.d === 40) || ev.battles?.[ev.battles.length - 1];
  const exBattle = ev.ex?.battle || null;

  const getBattleStat = (battle, idx) => {
    if (!battle || idx < 0) return null;
    const bn = battle.bn?.[idx] || {};
    const dp = battle.dl?.[idx] ?? bn.dp ?? null;
    const hp = battle.hl?.[idx] ?? bn.hp ?? null;
    const border = battle.rbl?.[idx] ?? bn.b ?? null;
    const drArr = Array.isArray(bn.d) ? bn.d : null;
    const drRate = drArr ? drArr[0] : null;
    const drCap = drArr ? drArr[1] : (typeof bn.d === 'number' ? bn.d : (bn.max_dr ?? null));
    return { name: bn.n || null, dp, hp, border, drRate, drCap };
  };

  const enemies = [];
  const foeLabels = [...new Set([...(normal40?.b || []), ...(exBattle?.b || [])])];
  for (const label of foeLabels) {
    const ePath = path.join(dataDir, `${label}.json`);
    const eObj = fs.existsSync(ePath) ? JSON.parse(fs.readFileSync(ePath, 'utf8')) : null;
    const nIdx = normal40?.b?.indexOf(label) ?? -1;
    const xIdx = exBattle?.b?.indexOf(label) ?? -1;
    const nStat = getBattleStat(normal40, nIdx);
    const xStat = getBattleStat(exBattle, xIdx);
    enemies.push({
      name: eObj?.name || nStat?.name || xStat?.name || label,
      label,
      normalStats: nStat
        ? { dp: nStat.dp, hp: nStat.hp, border: nStat.border ?? null, maxDr: nStat.drCap != null ? `${nStat.drCap}%` : '-' }
        : null,
      exStats: xStat
        ? { dp: xStat.dp, hp: xStat.hp, border: xStat.border ?? null, maxDr: xStat.drCap != null ? `${xStat.drCap}%` : '-' }
        : null,
      pattern: formatEnemyPattern(eObj, zhTw),
    });
  }

  const difficulties = [];
  const activeNormalRules = (ev.rules || []).filter((r) => isActiveAt(r, atMs));
  if (normal40) {
    const nStat = getBattleStat(normal40, 0);
    if (activeNormalRules.length) {
      activeNormalRules.forEach((r, idx) => {
        const letter = String.fromCharCode(65 + idx);
        const mult = ((100 + Number(r.grade || 0)) / 100).toFixed(2);
        const desc = r.desc || r.label || r.type || letter;
        difficulties.push({
          id: `normal_${normal40.d}_rule_${letter}`,
          label: `普通 Lv.${normal40.d} · 规则 ${letter}（${desc}，×${mult}）`,
          mode: 'Normal',
          level: normal40.d,
          rule: `${letter}: ${desc} (×${mult})`,
          border: nStat?.border ?? null,
          dp: nStat?.dp != null ? fmtNum(nStat.dp) : '-',
          hp: nStat?.hp != null ? fmtNum(nStat.hp) : '-',
          defaultGoal: `拿满奖励（${fmtNum((ev.highscore || []).filter((h) => h.loop === 0).reduce((m, h) => Math.max(m, h.score), 0))}分）`,
        });
      });
    } else {
      difficulties.push({
        id: `normal_${normal40.d}_base`,
        label: `普通 Lv.${normal40.d}（无挑战规则）`,
        mode: 'Normal',
        level: normal40.d,
        rule: 'none',
        border: nStat?.border ?? null,
        dp: nStat?.dp != null ? fmtNum(nStat.dp) : '-',
        hp: nStat?.hp != null ? fmtNum(nStat.hp) : '-',
        defaultGoal: '拿满奖励',
      });
    }
  }

  const activeExRules = (ev.ex?.rules || []).filter((r) => isActiveAt(r, atMs));
  if (exBattle) {
    const xStat = getBattleStat(exBattle, 0);
    const exHigh = (ev.ex?.highscore || []).filter((h) => h.loop === 0).reduce((m, h) => Math.max(m, h.score), 0);
    activeExRules.forEach((r, idx) => {
      const letter = String.fromCharCode(65 + idx);
      const mult = ((100 + Number(r.grade || 0)) / 100).toFixed(2);
      const paramUp = r.type === 'RefParamUp' ? Number(r.arg || 0) : 0;
      const border = xStat?.border != null ? xStat.border + paramUp : null;
      const desc = r.desc || (paramUp ? `全能力+${paramUp}` : r.type || letter);
      difficulties.push({
        id: `ex_rule_${letter}`,
        label: `EX · 规则 ${letter}（${desc}，×${mult}）`,
        mode: 'EX',
        level: 'EX',
        rule: `${letter}: ${desc} (×${mult})`,
        border,
        dp: xStat?.dp != null ? fmtNum(xStat.dp) : '-',
        hp: xStat?.hp != null ? fmtNum(xStat.hp) : '-',
        defaultGoal: exHigh ? `拿满单次奖励（${fmtNum(exHigh)}分）` : 'EX 高分挑战',
      });
    });
  }

  const nStat0 = getBattleStat(normal40, 0);
  const xStat0 = getBattleStat(exBattle, 0);
  const exHighMax = (ev.ex?.highscore || []).filter((h) => h.loop === 0).reduce((m, h) => Math.max(m, h.score), 0);
  const nHighMax = (ev.highscore || []).filter((h) => h.loop === 0).reduce((m, h) => Math.max(m, h.score), 0);
  const weaknesses = formatWeaknesses(normal40?.bn || exBattle?.bn);
  const resistances = formatResistances(normal40?.bn || exBattle?.bn);
  const drRateVal = nStat0?.drRate ?? xStat0?.drRate ?? null;
  const drCapNormal = nStat0?.drCap ?? null;
  const drCapEx = xStat0?.drCap ?? null;

  const updated = JSON.parse(JSON.stringify(battlesJson));
  const nowIso = new Date().toISOString();
  updated.modes.score_attack.lastSyncedAt = nowIso;
  updated.modes.score_attack.current = {
    id: `sa_${num}`,
    edition: `#${num}`,
    name: `${ev.name || zhTw?.scoreattack?.name?.[ev.label] || ev.label}${enemies[0]?.name ? `（${enemies[0].name}）` : ''}`,
    period: `第 ${num} 回（${String(ev.in_date || '').slice(0, 10)} ～ ${String(ev.out_date || '').slice(0, 10)}）`,
    enemyCount: foeLabels.length > 0 ? (normal40?.b?.length || exBattle?.b?.length || 1) : 1,
    weaknesses,
    resistances: resistances.length ? resistances : ['详见原表'],
    drRate: `${drRateVal != null ? `${drRateVal}%` : '-'}（普通上限 ${drCapNormal ?? '-'}% / EX 上限 ${drCapEx ?? '-'}%）`,
    summary: `来源：hbr-planner 官方原表直连（${ev.label}）。普通 Lv.${normal40?.d || 40} 最高单次奖励 ${fmtNum(nHighMax)} 分，EX 最高单次奖励 ${fmtNum(exHighMax)} 分${ev.ex?.od_desc ? `；EX OD 规则：${ev.ex.od_desc}` : ''}。`,
    difficulties,
    enemies,
    source: 'hbr-planner-master',
  };

  let astrariumSynced = false;
  const dimPath = path.join(dataDir, 'dimension_battle.json');
  if (fs.existsSync(dimPath)) {
    try {
      const dimList = JSON.parse(fs.readFileSync(dimPath, 'utf8'));
      const activeDim = (Array.isArray(dimList) ? dimList : []).find((d) => isActiveAt(d, atMs));
      if (activeDim) {
        updated.modes.astrarium.lastSyncedAt = nowIso;
        updated.modes.astrarium.current = {
          ...(updated.modes.astrarium.current || {}),
          id: activeDim.label,
          edition: activeDim.label,
          name: activeDim.name || activeDim.label,
          period: `${String(activeDim.in_date || '').slice(0, 10)} ～ ${String(activeDim.out_date || '').slice(0, 10)}`,
          source: 'hbr-planner-master',
        };
        astrariumSynced = true;
      }
    } catch { /* keep existing astrarium */ }
  }

  return {
    battles: updated,
    summary: {
      event: ev.label,
      normalRules: activeNormalRules.length,
      exRules: activeExRules.length,
      enemies: enemies.length,
      astrariumSynced,
    },
  };
}
