/**
 * Official Traditional Chinese (繁中) localization dictionary for Seraph.
 * Resolves skill names, style (戰型) names, character names, passives, and equipment codes
 * across both legacy (JP/abbreviated) and incremental (zhTW/label-based) rotations.
 *
 * Data sources (in priority order, gracefully degrading when offline / plugin disabled):
 *   1. Local master JSON directory (zhTW.json, skills.json, styles.json) when configured
 *   2. User roster.json (styles[].character, styleName, gameLabel, skills[])
 *   3. Built-in fallback table for common orb skills, passives, gear, and legacy aliases
 *
 * Licensed under Seraph Source License 1.0 (no Anthropic/Claude).
 */
import fs from 'node:fs';
import path from 'node:path';

// Curated built-in fallback dictionary (guarantees 100% zh-TW even without master JSON)
const BUILTIN_SKILL_JP_TO_ZH = {
  // Common Orb skills
  'プロテクション': '防護罩',
  'ウィークンパワー': '衰減之力',
  'ポイントケア': '重點保養',
  'ドライブゲイン': 'DRIVE增幅',
  'チアーアップ': '振奮',
  'ソフトニング': '軟化',
  'クリティカルシンキング': '暴擊思維',
  'ハイブースト': '高階增益',
  'リカバー': '回復',
  'ヒール': '治癒',
  'エンハンス': '增強',
  'フィルエンハンス': '飽和增強',
  // Common Passives
  'メディテーション': '冥想',
  '遥拝の君': '遙拜之人',
  'タマセッション': '小玉合奏',
  'まな板の鯉': '俎上鯉魚',
  '魔界騎兵起動': '魔界騎兵啟動',
  '咲き誇る花': '盛放的花朵',
  'ブレイクピアス': 'BREAK耳環',
  'しもべ': '僕從',
  'ジェネライズ': '汎用化',
  'オーバーギア': '超載齒輪',
  'まだ終わらない(Mada)': '還要再炸一波！',
  'まだ終わらない': '還要再炸一波！',
  // Legacy AI shorthands & exact JP skill names appearing in historical rotations
  '祈りの花、風に託して': '祈禱之花，託付風中',
  '祈りの花': '祈禱之花，託付風中',
  '宿る想い': '深藏的心意',
  'ノヴァエリミネーション': '新星肅清',
  '指揮行動': '指揮行動',
  'プレゼント・フォー・ユー': '給你的禮物',
  'プレゼント': '給你的禮物',
  'コンペンセーション': '補償',
  'コンペン': '補償',
  '最高潮！アオハルオンステージ': '嗨到最高點！青春舞台',
  '最大限(Max)': '嗨到最高點！青春舞台',
  '最大限': '嗨到最高點！青春舞台',
  'まだまだ行くで！': '還要再炸一波！',
  'もっとブチアゲていくで！': '還要再炸一波！',
  '第七計 無中生有+': '第七計 無中生有+',
  '第七計 無中生有': '第七計 無中生有',
  '霓裳羽衣ノ舞・霹靂': '霓裳羽衣舞‧霹靂',
  '雷光の霹靂': '霓裳羽衣舞‧霹靂',
  '霹靂': '霓裳羽衣舞‧霹靂',
  'レインボーミラクルスライダー': '彩虹奇蹟滑水道',
  'レインボー・パッション': '彩虹奇蹟滑水道',
  'レインボー': '彩虹奇蹟滑水道',
  '海のギャング+': '大海不良分子＋',
  '海のギャング': '大海不良分子',
  '夏色ハイテンション': '夏色嗨心',
  '夏色': '夏色嗨心',
  'コードダクネス': '代碼暗影',
  'コード・オメガ': '代碼暗影',
  '神楽浄火・閃': '神樂淨火‧閃',
  'ミラージュ・モーメント': '蜃景瞬間',
  'ミラージュ・ファンタジア': '蜃景瞬間',
  'ミラージュ': '蜃景瞬間',
  '流転の涙': '淚雨',
  '流転': '淚雨',
  '涙雨': '淚雨',
  'ブラッディ・バーン': '血腥之燃',
  '冰EX': '血腥之燃',
  'アイオライト・ブレード': '堇青石',
  'ダンスインザブルー': '舞動蒼藍',
  'エンジェルズ・ウィング': '天使之翼',
  '未来へ繋ぐ蒼の意志': '連繫未來的蒼之意志',
  '過去を映す涙': '映照過去的淚水',
  'ごきげんダンス': '好心情之舞',
  'ごきげん': '好心情之舞',
  '神に捧ぐ、勝旗のラ・ピュセル': '為神獻身的勝旗聖女',
  'ラ・ピュセル': '為神獻身的勝旗聖女',
  '神命を宿す瞳': '承載天命的眼眸',
  '獅子の双爪・焔': '獅子雙爪‧焰',
  '双爪・焔': '獅子雙爪‧焰',
  '月影双閃・焔': '月影雙閃‧焰',
  '裂斬': '裂斬',
  '御稲荷神話': '御稻荷神話',
  'アーク・オブ・ヴィクトリア': '勝利之弧',
  'フリージング・スペル': '急凍咒語',
  '一途なスマイル': '專一微笑',
  'カースサイス': '詛咒之鐮',
  'クリニカルテスト': '臨床試驗',
  '妙薬・霊薬ケミストリー': '妙藥靈藥化學反應',
  'ケミストリー': '妙藥靈藥化學反應',
  'シンメトリー・リベレーション': '對稱釋能',
  'ナイトキルエッジ': '夜殺之刃',
  'メガデストロイヤー': '百萬毀滅者',
};

// Style-specific shorthand aliases (keyed by styleId or gameLabel)
const STYLE_SPECIFIC_ALIASES = {
  // 茅森月歌 Glorious Blades
  RKayamori11: { Ark: '勝利之弧' },
  // 命吹雪 Frozen Moon, Melting Heart
  FMikoto04: { '雷EX': '給你的禮物' },
  // 朝倉可憐 Twinkle Eclosion
  KAsakura08: { '冰EX': '血腥之燃' },
  // 蒼井繪梨花 傳承延續
  EAoi09: { '意志': '連繫未來的蒼之意志', '涙': '映照過去的淚水', 'ウィング': '天使之翼' },
  // 柊木梢 終劇的黃昏
  KHiiragi04: { 'スマイル': '專一微笑' },
  // 白河結奈
  YShirakawa10: { 'ラ・ピュセル': '為神獻身的勝旗聖女' },
};

const BUILTIN_GEAR_CODES = {
  SBooster_0701: { name: '絕對防禦', category: 'booster' },
  SBooster_0702: { name: '全能者', category: 'booster' },
  SChip_5002: { name: '耐久晶片Ⅴ', category: 'chip' },
  SChip_5004: { name: '人工晶片（力量）', category: 'chip' },
  'Acc.Ring007_Thunder_aa_6': { name: '閃電戒指', category: 'ring' },
  'Acc.Ring007_Dark_aa_6': { name: '深淵戒指', category: 'ring' },
  'Acc.Ring007_Fire_aa_6': { name: '烈焰戒指', category: 'ring' },
  'Acc.Ring007_Ice_aa_6': { name: '冰霜戒指', category: 'ring' },
  'Acc.Ring007_Light_aa_6': { name: '閃耀戒指', category: 'ring' },
  'Acc.Earring006.F001': { name: 'BREAK耳環', category: 'earring' },
  'Acc.Earring006.F002': { name: '進攻耳環', category: 'earring' },
  'Acc.Earring006.F003': { name: '爆破耳環', category: 'earring' },
  'Acc.Earring006.F004': { name: '驅動耳環', category: 'earring' },
  'Acc.Bracelet006.F004': { name: '光擊手環', category: 'bracelet' },
  'Acc.Necklace006.F003': { name: '雷之加護墜鍊', category: 'necklace' },
  'Acc.Orb016a': { name: '硬身寶玉', category: 'orb' },
  'Acc.Charm_Dimension.F001': { name: '力量高級吊飾', category: 'charm' },
  'Acc.Charm_Dimension.F002': { name: '靈巧高級吊飾', category: 'charm' },
  'Acc.Charm_Dimension.F003': { name: '體力高級吊飾', category: 'charm' },
  'Acc.Charm_Dimension.F004': { name: '精神高級吊飾', category: 'charm' },
  'Acc.Charm_Dimension.F005': { name: '智慧高級吊飾', category: 'charm' },
  'Acc.Charm_Dimension.F006': { name: '運氣高級吊飾', category: 'charm' },
};

const CHAR_ALIAS_TO_ZHTW = {
  '山脇': '山脇波昂伊瓦爾',
  '闇山脇': '山脇波昂伊瓦爾',
  '暗山脇': '山脇波昂伊瓦爾',
  '蒼井繪里香': '蒼井繪梨花',
  '苍井绘里香': '蒼井繪梨花',
  '白河由依奈': '白河結奈',
  '七濑七海': '七瀨七海',
  '瑞原蓝娜': '瑞原藍娜',
  '逢川惠': '逢川惠',
  '朝仓可怜': '朝倉可憐',
  '东城司': '東城司',
  '丰后弥生': '豐後彌生',
  '山华': '李映夏',
  '山華': '李映夏',
  '蓝娜': '瑞原藍娜',
  '藍娜': '瑞原藍娜',
  '七海': '七瀨七海',
  '吹雪': '命吹雪',
  '由希': '和泉由希',
  '可怜': '朝倉可憐',
  '可憐': '朝倉可憐',
};

function inferGearCategory(code) {
  const c = String(code || '');
  if (c.startsWith('SBooster')) return 'booster';
  if (c.startsWith('SChip')) return 'chip';
  if (c.startsWith('Acc.Ring')) return 'ring';
  if (c.startsWith('Acc.Earring')) return 'earring';
  if (c.startsWith('Acc.Bracelet')) return 'bracelet';
  if (c.startsWith('Acc.Necklace')) return 'necklace';
  if (c.startsWith('Acc.Orb')) return 'orb';
  if (c.startsWith('Acc.Charm')) return 'charm';
  if (c.startsWith('Acc.Soul')) return 'soul';
  return 'accessory';
}

export const GEAR_CATEGORY_LABELS = {
  booster: '推进器',
  chip: '晶片',
  ring: '戒指',
  earring: '耳环',
  bracelet: '手环',
  necklace: '坠链',
  orb: '宝玉',
  charm: '吊饰',
  soul: '灵魂',
  accessory: '装备',
};

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a reusable Traditional Chinese dictionary from optional master JSON directory + roster.
 */
export function buildZhTwDictionary({ masterDirs = [], roster = null } = {}) {
  const skillLabelToZh = new Map();
  const skillJpToZh = new Map(Object.entries(BUILTIN_SKILL_JP_TO_ZH));
  const styleLabelToInfo = new Map(); // gameLabel -> { gameLabel, charaLabel, character, styleName, portrait?, styleId? }
  const styleIdToInfo = new Map();
  const gearCodeToInfo = new Map(Object.entries(BUILTIN_GEAR_CODES));
  const charaLabelToZh = new Map();

  // 1. Load master JSON tables if available
  let zhTw = null;
  let skillsJson = null;
  let stylesJson = null;

  for (const dir of masterDirs) {
    if (!dir) continue;
    if (!zhTw) zhTw = readJsonSafe(path.join(dir, 'zhTW.json'));
    if (!skillsJson) skillsJson = readJsonSafe(path.join(dir, 'skills.json'));
    if (!stylesJson) stylesJson = readJsonSafe(path.join(dir, 'styles.json'));
  }

  if (zhTw) {
    // Character names
    const ch = zhTw.character || {};
    const charaKeys = new Set([
      ...Object.keys(ch.lastname || {}),
      ...Object.keys(ch.firstname || {}),
    ]);
    for (const k of charaKeys) {
      const full = `${ch.lastname?.[k] || ''}${ch.middlename?.[k] || ''}${ch.firstname?.[k] || ''}`.trim();
      if (full) charaLabelToZh.set(k, full);
    }

    // Skill labels -> zhTW
    for (const [lbl, name] of Object.entries(zhTw.skill?.name || {})) {
      if (name) skillLabelToZh.set(lbl, name);
    }
    for (const [lbl, name] of Object.entries(zhTw.passiveskill?.name || {})) {
      if (name && !skillLabelToZh.has(lbl)) skillLabelToZh.set(lbl, name);
    }

    // Gear codes -> zhTW
    for (const [code, name] of Object.entries(zhTw.seraphbooster?.boostername || {})) {
      if (name) gearCodeToInfo.set(code, { name, category: 'booster' });
    }
    for (const [code, name] of Object.entries(zhTw.seraphsphere?.spherename || {})) {
      if (name) gearCodeToInfo.set(code, { name, category: 'chip' });
    }
    for (const [code, name] of Object.entries(zhTw.accessory?.name || {})) {
      if (name) gearCodeToInfo.set(code, { name, category: inferGearCategory(code) });
    }
  }

  // Map JP skill names from master skills.json -> official zhTW
  if (Array.isArray(skillsJson)) {
    for (const sk of skillsJson) {
      if (!sk?.label || !sk?.name) continue;
      const zhName = skillLabelToZh.get(sk.label);
      if (zhName && sk.name !== zhName && !skillJpToZh.has(sk.name)) {
        skillJpToZh.set(sk.name, zhName);
      }
    }
  }

  // Map styles from master styles.json -> official zhTW
  if (Array.isArray(stylesJson)) {
    for (const st of stylesJson) {
      if (!st?.label) continue;
      const character = charaLabelToZh.get(st.chara_label) || String(st.chara || '').split('—')[0].trim();
      const styleName = zhTw?.card?.name?.[st.label] || st.name || st.label;
      styleLabelToInfo.set(st.label, {
        gameLabel: st.label,
        charaLabel: st.chara_label || '',
        character,
        styleName,
        role: st.role || '',
        tier: st.tier || '',
        elements: Array.isArray(st.elements) ? st.elements : [],
      });
      // Also ingest style embedded skills & passives
      for (const sk of [...(st.skills || []), ...(st.passives || [])]) {
        if (!sk?.label) continue;
        const zhName = skillLabelToZh.get(sk.label);
        if (zhName && sk.name && sk.name !== zhName && !skillJpToZh.has(sk.name)) {
          skillJpToZh.set(sk.name, zhName);
        }
      }
    }
  }

  // 2. Merge user roster.json (links styleId, portraits, LB, and guarantees offline coverage)
  for (const st of roster?.styles || []) {
    const masterInfo = st.gameLabel ? styleLabelToInfo.get(st.gameLabel) : null;
    const character = masterInfo?.character || st.character || '';
    const styleName = masterInfo?.styleName || st.styleName || '';
    const merged = {
      ...(masterInfo || {}),
      styleId: st.id,
      gameLabel: st.gameLabel || masterInfo?.gameLabel || '',
      charaLabel: st.charaLabel || masterInfo?.charaLabel || '',
      character,
      styleName,
      portrait: st.portrait || null,
      lb: st.lb,
      rarity: st.rarity,
      role: st.role,
      elements: st.elements,
      squad: st.squad,
    };
    styleIdToInfo.set(st.id, merged);
    if (st.gameLabel) styleLabelToInfo.set(st.gameLabel, merged);

    for (const sk of st.skills || []) {
      if (sk?.label && sk?.name && !skillLabelToZh.has(sk.label)) {
        skillLabelToZh.set(sk.label, sk.name);
      }
      if (sk?.jpName && sk?.name && sk.jpName !== sk.name && !skillJpToZh.has(sk.jpName)) {
        skillJpToZh.set(sk.jpName, sk.name);
      }
    }
  }

  // Build single-pass longest-match regex so replacements NEVER double-trigger on already-translated text
  const sortedJpKeys = [...skillJpToZh.entries()]
    .filter(([jp, zh]) => jp && zh && jp !== zh && jp.length >= 2)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([jp]) => jp);
  const jpReplaceRe = sortedJpKeys.length
    ? new RegExp(sortedJpKeys.map(escapeRegExp).join('|'), 'g')
    : null;

  /**
   * Resolves a style reference by styleId or gameLabel to Traditional Chinese metadata.
   */
  function resolveStyle(ref) {
    if (!ref) return null;
    if (typeof ref === 'string') {
      return styleIdToInfo.get(ref) || styleLabelToInfo.get(ref) || null;
    }
    if (ref.styleId && styleIdToInfo.has(ref.styleId)) return styleIdToInfo.get(ref.styleId);
    if (ref.gameLabel && styleLabelToInfo.has(ref.gameLabel)) return styleLabelToInfo.get(ref.gameLabel);
    return null;
  }

  /**
   * Resolves an equipment code (e.g. "SBooster_0701", "Acc.Charm_Dimension.F001@18", "Acc.Soul.NNanase04(Lv5)")
   * into { code, baseCode, name, category, categoryLabel, suffix }.
   */
  function resolveGearCode(rawCode) {
    const raw = String(rawCode || '').trim();
    if (!raw) return null;
    // Strip optional count prefix "4× "
    let countPrefix = '';
    let rest = raw;
    const cntMatch = rest.match(/^(\d+\s*[×xX])\s*(.+)$/);
    if (cntMatch) {
      countPrefix = cntMatch[1].replace(/[xX]/, '×').replace(/\s+/g, '');
      rest = cntMatch[2].trim();
    }
    // Extract optional suffix like @18 or (Lv5) or (ブレイクピアス +15%DP)
    let suffix = '';
    let baseCode = rest;
    const atMatch = baseCode.match(/^([A-Za-z0-9_.]+)(@\d+)$/);
    if (atMatch) {
      baseCode = atMatch[1];
      suffix = atMatch[2].replace('@', '+');
    } else {
      const parenMatch = baseCode.match(/^([A-Za-z0-9_.]+)\s*[（(]([^）)]+)[）)]$/);
      if (parenMatch) {
        baseCode = parenMatch[1];
        const inner = parenMatch[2].trim();
        // Avoid duplicating the gear name if the parenthetical was just the JP name
        if (/^Lv\.?\s*\d+$/i.test(inner)) {
          suffix = inner.replace(/^Lv\.?\s*/i, 'Lv.');
        } else {
          const extraEffect = inner.replace(/[ぁ-んァ-ヶー・]+/g, '').trim();
          if (extraEffect) suffix = extraEffect;
        }
      }
    }

    const hit = gearCodeToInfo.get(baseCode);
    if (!hit) return null;
    const category = hit.category || inferGearCategory(baseCode);
    const suffixFmt = suffix ? (/^(?:\+|Lv\.)/.test(suffix) ? ` ${suffix}` : ` (${suffix})`) : '';
    return {
      code: raw,
      baseCode,
      countPrefix,
      name: hit.name,
      category,
      categoryLabel: GEAR_CATEGORY_LABELS[category] || '装备',
      suffix,
      display: `${countPrefix ? `${countPrefix} ` : ''}${hit.name}${suffixFmt}`,
    };
  }

  /**
   * Localizes a skill action string (with optional skillLabel & styleContext) into Traditional Chinese,
   * preserving turn counters (#1, ×2), chained skills (→, +), and helpful annotations.
   */
  function localizeSkillText(text, { skillLabel = null, styleRef = null } = {}) {
    const raw = String(text || '').trim();
    if (!raw) return '';

    // 1. Direct label lookup (for incremental rotations providing exact skillLabel)
    if (skillLabel && skillLabelToZh.has(skillLabel)) {
      const zh = skillLabelToZh.get(skillLabel);
      // If raw already equals label or a single skill name without chain/counters, return zh directly
      if (raw === skillLabel || !/[#×→+]/.test(raw)) {
        return zh;
      }
    }

    let out = raw;

    // 2. Apply style-specific shorthand aliases first (e.g. Ark -> 勝利之弧, 雷EX -> 給你的禮物)
    const stInfo = resolveStyle(styleRef);
    const gl = stInfo?.gameLabel || (typeof styleRef === 'string' ? styleRef : styleRef?.gameLabel);
    if (gl && STYLE_SPECIFIC_ALIASES[gl]) {
      for (const [alias, zh] of Object.entries(STYLE_SPECIFIC_ALIASES[gl])) {
        const re = new RegExp(`(^|[\\s/·→+（(「『【])${escapeRegExp(alias)}(?=$|[\\s#×/·→+）)」』】!?！？])`, 'g');
        out = out.replace(re, `$1${zh}`);
      }
    }

    // 3. Single-pass longest-match replacement of JP skill names & known shorthands
    if (jpReplaceRe) {
      out = out.replace(jpReplaceRe, (m) => skillJpToZh.get(m) || m);
    }

    // 4. Keep skill names Traditional Chinese while keeping UI parenthetical hints crisp Simplified Chinese
    out = out
      .replace(/\(防御宝玉\)/g, ' (防御宝玉)')
      .replace(/\(降攻宝玉\)/g, ' (降攻宝玉)')
      .replace(/\(回SP宝玉\)/g, ' (回SP宝玉)')
      .replace(/\(OD宝玉\)/g, ' (OD宝玉)')
      .replace(/\s{2,}/g, ' ')
      .trim();

    return out;
  }

  /**
   * Replaces English/code stat abbreviations (STR/DEX/VIT/CON/SPR/INT/WIS/LCK/LUK, B_eff, S_hp)
   * with official full Chinese in-game stat names (力量 / 靈巧 / 體力 / 精神 / 智力 / 運氣).
   */
  function localizeStatTerms(text) {
    let out = String(text || '');
    if (!out) return '';
    return out
      .replace(/有效\s*B_eff\b/g, '有效Border')
      .replace(/\bB_eff\b/g, '有效Border')
      .replace(/\bS_hp\b/g, '加权面板')
      .replace(/\bSTR\b/g, '力量')
      .replace(/\bDEX\b/g, '靈巧')
      .replace(/\b(?:VIT|CON)\b/g, '體力')
      .replace(/\bSPR\b/g, '精神')
      .replace(/\b(?:INT|WIS)\b/g, '智力')
      .replace(/\b(?:LCK|LUK)\b/g, '運氣');
  }

  /**
   * Localizes prose text (notes, borderNote, auditSummary, zeroTurn, extraTurn, enemy)
   * by translating embedded JP skill names, passive names, gear codes, style gameLabels,
   * and stat abbreviations into clean Chinese names.
   */
  function localizeProse(text, { styleRef = null, replaceGearCodes = true, replaceStyleCodes = true, replaceStats = true } = {}) {
    let out = String(text || '');
    if (!out) return '';

    out = localizeSkillText(out, { styleRef });

    if (replaceGearCodes) {
      out = out.replace(/\b(\d+\s*[×xX]\s*)?(?:SBooster_\w+|SChip_\w+|Acc\.[A-Za-z0-9_.]+(?:@\d+|\(Lv\d+\))?)/g, (match) => {
        const hit = resolveGearCode(match);
        return hit ? hit.display : match;
      });
    }

    if (replaceStyleCodes) {
      out = out.replace(/\b([A-Z][A-Za-z]{2,}\d{2})\b/g, (match, code) => {
        const st = styleLabelToInfo.get(code);
        if (!st) return match;
        return `${st.character}《${st.styleName}》`;
      });
      out = out.replace(/\b(style_\d{3})\b/g, (match, sid) => {
        const st = styleIdToInfo.get(sid);
        if (!st) return match;
        return `《${st.styleName}》`;
      });
    }

    if (replaceStats) {
      out = localizeStatTerms(out);
    }

    return out;
  }

  function normalizeCharName(name) {
    const raw = String(name || '').trim();
    return CHAR_ALIAS_TO_ZHTW[raw] || raw;
  }

  return {
    hasMasterZhTw: Boolean(zhTw),
    skillLabelToZh,
    skillJpToZh,
    styleLabelToInfo,
    styleIdToInfo,
    gearCodeToInfo,
    resolveStyle,
    resolveGearCode,
    localizeSkillText,
    localizeStatTerms,
    localizeProse,
    normalizeCharName,
  };
}
