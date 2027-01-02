/**
 * Unified Rotation Normalizer for Seraph.
 * Adapts BOTH legacy rotations (borderNote / gearNotes / squadId / JP skill names / raw item codes)
 * AND incremental rotations (structured panelRequirements / loadouts / zhTW names / skillLabels)
 * into a single canonical, 100% Traditional Chinese view model (`_view`) without mutating stored JSON.
 *
 * Licensed under Seraph Source License 1.0 (no Anthropic/Claude).
 */

function splitByDelimiters(str, re) {
  return String(str || '')
    .split(re)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isBasicAction(action) {
  return /^(普攻|眩晕待机|眩暈待機|待机|待機)/.test(String(action || '').trim());
}

function stripActionDecorators(action) {
  return String(action || '')
    .replace(/^T\d+\s+/i, '')
    .replace(/\s*#\d+/g, '')
    .replace(/\s*[×xX]\d+/g, '')
    .replace(/\s*[（(][^）)]*[）)]/g, '')
    .replace(/[💥⚡★]/g, '')
    .trim();
}

function matchCharacterInText(text, members) {
  const matched = [];
  const raw = String(text || '');
  for (const m of members) {
    const candidates = new Set();
    if (m.character) candidates.add(m.character);
    if (m.rawChar) candidates.add(m.rawChar);
    // Short family/given aliases commonly used in notes
    if (m.character === '山脇波昂伊瓦爾') {
      candidates.add('山脇');
      candidates.add('闇山脇');
      candidates.add('暗山脇');
    }
    if (m.character === '蒼井繪梨花') {
      candidates.add('蒼井繪里香');
      candidates.add('苍井绘里香');
      candidates.add('蒼井');
      candidates.add('苍井');
    }
    if (m.character === '白河結奈') {
      candidates.add('白河由依奈');
      candidates.add('白河');
    }
    if (m.character === '李映夏') {
      candidates.add('山華');
      candidates.add('山华');
      candidates.add('孔明');
    }
    if (m.character === '七瀨七海') candidates.add('七海');
    if (m.character === '命吹雪') candidates.add('吹雪');
    if (m.character === '瑞原藍娜') {
      candidates.add('藍娜');
      candidates.add('蓝娜');
    }
    if (m.character === '和泉由希') candidates.add('由希');
    if (m.character === '逢川惠') candidates.add('惠');
    if (m.character === '朝倉可憐') {
      candidates.add('朝仓可怜');
      candidates.add('可憐');
      candidates.add('可怜');
    }
    if (m.character === '東城司') candidates.add('东城司');
    if (m.character === '豐後彌生') candidates.add('丰后弥生');

    for (const c of candidates) {
      if (c && c.length >= 2 && raw.includes(c)) {
        matched.push(m);
        break;
      }
    }
  }
  return matched;
}

/**
 * Checks if a gearNote header (before the first colon or middle dot) targets specific squad member(s).
 */
function matchGearNoteToMembers(line, members) {
  const raw = String(line || '').trim();
  if (!raw) return [];
  // Ignore obvious team-wide mechanism notes
  if (/^(重要机制|重要機制|注意|提示|通用|总览|總覽)/.test(raw)) return [];
  // Header is the segment before first `：` / `:` or `·`
  const head = raw.split(/[：:·]/)[0] || raw;
  return matchCharacterInText(head, members);
}

function splitPlusOutsideParens(str) {
  const parts = [];
  let cur = '';
  let depth = 0;
  for (const ch of String(str || '')) {
    if (ch === '(' || ch === '（') depth++;
    else if ((ch === ')' || ch === '）') && depth > 0) depth--;
    if (ch === '+' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}
function classifySkillTag(skillStr) {
  const s = String(skillStr || '');
  if (/寶玉|宝玉|オーブ|防護罩|衰減之力|重點保養|DRIVE增幅|振奮/.test(s)) return 'orb';
  if (/汎用|通用|繼承|继承|SS1|style_|\bS\b/.test(s)) return 'inherited';
  return 'native';
}

function parseStructuredGearLine(line, dict, styleRef) {
  const segments = String(line || '')
    .split(/\s*·\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  let support = null;
  const equipment = [];
  let sockets = '';
  const passives = [];
  const skills = [];
  const extraParts = [];

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];

    // Support style: "支援 EAoi04" or "支援 蒼井繪梨花《傳遞奇蹟》"
    const supMatch = seg.match(/^支援\s+(.+)$/);
    if (supMatch) {
      const supRaw = supMatch[1].trim();
      const supInfo = dict.resolveStyle(supRaw);
      if (supInfo) {
        support = {
          gameLabel: supInfo.gameLabel,
          styleId: supInfo.styleId || null,
          character: supInfo.character,
          styleName: supInfo.styleName,
          portrait: supInfo.portrait || null,
        };
      } else {
        support = { label: dict.localizeProse(supRaw) };
      }
      continue;
    }

    // Sockets: "全孔 SPR+3" -> "全孔 精神+3"
    if (/^(?:全孔|插槽|词条|詞條)/.test(seg)) {
      sockets = dict.localizeStatTerms(seg.replace(/^(全孔)\s*([^\s])/, '$1 $2'));
      continue;
    }

    // Passives: "被动メディテーション(+15%雷阵)"
    const pasMatch = seg.match(/^(?:被动|被動)[：:\s]*(.+)$/);
    if (pasMatch) {
      for (const tok of splitByDelimiters(pasMatch[1], /\s*[/／、]\s*/)) {
        passives.push(dict.localizeSkillText(tok, { styleRef }));
      }
      continue;
    }

    // Skills: "技能：祈りの花 / 宿る想い / ..."
    const skMatch = seg.match(/^技能[：:\s]*(.+)$/);
    if (skMatch) {
      for (const tok of splitByDelimiters(skMatch[1], /\s*[/／]\s*/)) {
        const localized = dict.localizeSkillText(tok, { styleRef })
          .replace(/^(?:宝玉|寶玉)\s*/, '')
          .trim();
        skills.push({
          name: localized,
          kind: classifySkillTag(tok),
        });
      }
      continue;
    }

    // Equipment chain containing codes: "SBooster_0701 + 4× SChip_5002 + Acc.Ring..."
    if (/(?:SBooster_|SChip_|Acc\.)/.test(seg)) {
      const items = splitPlusOutsideParens(seg);
      for (const item of items) {
        const resolved = dict.resolveGearCode(item);
        if (resolved) {
          equipment.push(resolved);
        } else {
          equipment.push({
            code: item,
            name: dict.localizeProse(item, { styleRef }),
            category: 'accessory',
            categoryLabel: '装备',
            display: dict.localizeProse(item, { styleRef }),
          });
        }
      }
      continue;
    }

    extraParts.push(dict.localizeProse(seg, { styleRef }));
  }

  return { support, equipment, sockets, passives, skills, extraParts };
}

function parseProseGearLine(line, dict, styleRef) {
  // Split after first colon to get body
  const colonIdx = line.search(/[：:]/);
  const body = colonIdx >= 0 ? line.slice(colonIdx + 1).trim() : line.trim();
  const localizedBody = dict.localizeProse(body, { styleRef });

  // Extract inline gear tokens if present (e.g. "力量戒指+力量芯片+花泪/DP耳环")
  const equipment = [];
  const gearTokens = localizedBody.match(/(?:力量|力|靈巧|灵巧|靈|知性|智慧|知|體力|体力|體|精神|精|運氣|运气|運|閃電|深淵|烈焰|冰霜|閃耀|屬性|属性|DP|HP|爆破|驅動|驱动|攻擊|攻击|BREAK|進攻|进攻|耐久|人工|突抗|斬抗|打抗|全抗)?(?:戒指|戒|晶片|芯片|耳環|耳环|手環|手环|墜鍊|坠链|項鍊|项链|寶玉|宝玉|吊飾|吊饰|推進器|推进器|靈魂|灵魂)/g);
  if (gearTokens) {
    const seen = new Set();
    for (const tok of gearTokens) {
      const clean = tok
        .replace(/^力戒$/, '力量戒指')
        .replace(/^力(?:芯片|晶片)$/, '力量晶片')
        .replace(/芯片/g, '晶片')
        .replace(/耳环/g, '耳環')
        .replace(/手环/g, '手環')
        .replace(/坠链|项链|項鍊/g, '墜鍊')
        .replace(/宝玉/g, '寶玉')
        .replace(/吊饰/g, '吊飾')
        .replace(/推进器/g, '推進器')
        .replace(/灵魂/g, '靈魂')
        .replace(/灵巧/g, '靈巧')
        .replace(/体力/g, '體力')
        .replace(/运气/g, '運氣')
        .replace(/驱动/g, '驅動')
        .replace(/攻击/g, '攻擊')
        .replace(/属性/g, '屬性');
      if (seen.has(clean) || clean.length < 2) continue;
      seen.add(clean);
      let category = 'accessory';
      let categoryLabel = '装备';
      if (/推進器/.test(clean)) { category = 'booster'; categoryLabel = '推进器'; }
      else if (/晶片/.test(clean)) { category = 'chip'; categoryLabel = '晶片'; }
      else if (/戒/.test(clean)) { category = 'ring'; categoryLabel = '戒指'; }
      else if (/耳環/.test(clean)) { category = 'earring'; categoryLabel = '耳环'; }
      else if (/手環/.test(clean)) { category = 'bracelet'; categoryLabel = '手环'; }
      else if (/墜鍊/.test(clean)) { category = 'necklace'; categoryLabel = '坠链'; }
      else if (/寶玉/.test(clean)) { category = 'orb'; categoryLabel = '宝玉'; }
      else if (/吊飾/.test(clean)) { category = 'charm'; categoryLabel = '吊饰'; }
      else if (/靈魂/.test(clean)) { category = 'soul'; categoryLabel = '灵魂'; }
      equipment.push({ code: '', name: clean, category, categoryLabel, display: clean });
    }
  }

  // Extract stat requirement snippets from prose
  let statHint = '';
  const statMatch = localizedBody.match(/(?:目标|目標|堆至|保持实测|保持實測|需堆|知性|智力|力量|靈巧|灵巧|體力|体力|精神|運氣|运气|STR|VIT|DEX|INT|LCK)[^，。,；;）)]*(?:≥|>=|\d{3,})[^，。,；;）)]*/i);
  if (statMatch) statHint = statMatch[0].replace(/[（(]+$/, '').trim();

  // Extract inherited skill mentions 「...」
  const skills = [];
  for (const m of localizedBody.matchAll(/(?:必继承|必繼承|继承|繼承|必带进化版|必帶進化版|首用)\s*(?:SS1|S|style_\d+)?\s*[「『]([^」』]+)[」』]/g)) {
    const nm = dict.localizeSkillText(m[1], { styleRef });
    if (nm) skills.push({ name: nm, kind: 'inherited' });
  }

  return {
    equipment,
    statHint,
    skills,
    proseNote: localizedBody,
  };
}

function parseRoleNoteStructured(roleNote, dict, styleRef) {
  const raw = String(roleNote || '').trim();
  const out = {
    roleTag: '',
    roleSummary: [],
    support: null,
    sockets: '',
    passives: [],
    equipment: [],
    gearHints: [],
  };
  if (!raw) return out;

  // Format A: middle-dot separated segments ("雷阵/复活(LB1) · 支援TTojo08 · 全孔SPR+3 · 被动... · タマセッション...")
  if (raw.includes('·')) {
    const segs = raw.split(/\s*·\s*/).map((s) => s.trim()).filter(Boolean);
    segs.forEach((seg, idx) => {
      // Support style
      const supM = seg.match(/^支援\s*([A-Z][A-Za-z]+\d{2}|.+)$/);
      if (supM) {
        const supRaw = supM[1].trim();
        const supInfo = dict.resolveStyle(supRaw);
        out.support = supInfo
          ? { gameLabel: supInfo.gameLabel, styleId: supInfo.styleId || null, character: supInfo.character, styleName: supInfo.styleName, portrait: supInfo.portrait || null }
          : { label: dict.localizeProse(supRaw) };
        return;
      }
      // Sockets
      if (/^(?:全孔|插槽|词条|詞條)/.test(seg)) {
        out.sockets = dict.localizeStatTerms(seg.replace(/^(全孔)\s*([^\s])/, '$1 $2'));
        return;
      }
      // Passive skill
      const pasM = seg.match(/^(?:被动|被動)\s*(.+)$/);
      if (pasM) {
        for (const p of splitByDelimiters(pasM[1], /\s*[+＋]\s*(?=[ぁ-んァ-ヶ一-龥])/)) {
          out.passives.push(dict.localizeSkillText(p, { styleRef }));
        }
        return;
      }
      // Equipment token (e.g. "ブレイクピアス(+15%DP)" or codes)
      if (/^(?:ブレイクピアス|SBooster_|SChip_|Acc\.)/.test(seg) || /(?:戒指|晶片|芯片|耳环|耳環|手环|手環|坠链|墜鍊|宝玉|寶玉|吊饰|吊飾|推进器|推進器)/.test(seg)) {
        const resolved = dict.resolveGearCode(seg);
        if (resolved) out.equipment.push(resolved);
        else out.gearHints.push(dict.localizeProse(seg, { styleRef }));
        return;
      }
      // First short segment is typically the role tag (e.g. "雷提督(LB1)", "主C(LB3)", "雷阵/复活(LB1)")
      if (idx === 0 && seg.length <= 24) {
        out.roleTag = dict.localizeProse(seg.replace(/[（(]\s*LB\d+\s*[）)]/gi, '').trim(), { styleRef, replaceStyleCodes: false });
        return;
      }
      // Otherwise: genuine combat/tactical role description
      out.roleSummary.push(dict.localizeProse(seg, { styleRef, replaceStyleCodes: false }));
    });
    return out;
  }

  // Format B: "雷提督（雷天全雷-1SP、...；INT ≥ 216 即满）"
  const parenM = raw.match(/^([^（(]{1,22})[（(](.+)[）)]$/);
  if (parenM) {
    out.roleTag = dict.localizeProse(parenM[1].replace(/LB\d+/gi, '').trim(), { styleRef, replaceStyleCodes: false });
    const innerParts = parenM[2].split(/[；;]/).map((s) => s.trim()).filter(Boolean);
    for (const part of innerParts) {
      const loc = dict.localizeProse(part, { styleRef, replaceStyleCodes: false });
      if (/^(?:开局|開局|无閃光|無閃光|无闪光|建议|建議|目标|目標|堆|需堆|必带|必帶|必继承|必繼承|关键要求|關鍵要求|(?:智力|力量|體力|靈巧|精神|運氣)\s*[≥>=]?\s*\d|力\s*[≥>=])/.test(loc)) {
        out.gearHints.push(loc);
      } else {
        out.roleSummary.push(loc);
      }
    }
    return out;
  }

  // Format C: Plain single sentence role note
  out.roleSummary.push(dict.localizeProse(raw, { styleRef, replaceStyleCodes: false }));
  return out;
}

function splitGearProseIntoHints(prose) {
  return String(prose || '')
    .split(/[；;]/)
    .map((s) => s.trim())
    .filter(Boolean);
}
function extractHeadlineMetric(detail) {
  const txt = String(detail || '');
  const patterns = [
    /(?:战中|戰中)?\s*力量\s*\d+\s*\/\s*[靈灵]巧\s*\d+/,
    /\(2[×x]力\+?[灵靈]巧\)\/3\s*[≥>=]+\s*\d+/i,
    /力\s*[≥>=]?\s*\d+\s*\/\s*[灵靈]巧\s*[≥>=]?\s*\d+/,
    /(?:智力|知性)\s*[≥>=]?\s*\d+(?:\s*[>≥]+\s*Cap\s*\d+)?/i,
    /(?:體力|体力)\s*[≥>=]?\s*\d+/i,
    /\((?:智力|知性)\+(?:運氣|运气|幸运)\)\/2[^，。,；;]*/,
    /(?:智力|知性)[\/／](?:運氣|运气|幸运)[^，。,；;]*/,
    /满拐|滿拐|下限[验驗]算通[过過]/,
  ];
  for (const re of patterns) {
    const m = txt.match(re);
    if (m) return m[0].trim();
  }
  return '';
}

function inferReqStatus(detail) {
  const txt = String(detail || '');
  if (/建议|建議|需堆|必带|必帶|提升|冲|衝|潜能\s*\+|潛能\s*\+/.test(txt) && !/已稳破稳杀|已穩破穩殺|均远超|均遠超|已满拐|已滿拐/.test(txt)) {
    return 'upgrade';
  }
  if (/最低下限|下限[验驗]算/.test(txt)) return 'floor';
  return 'pass';
}

/**
 * Parses legacy `borderNote` OR normalizes incremental `panelRequirements`.
 */
function normalizePanelRequirements(phase, members, dict) {
  const explicit = phase.panelRequirements || phase.statRequirements || null;
  if (explicit && typeof explicit === 'object') {
    const items = (explicit.items || []).map((it) => {
      const st = dict.resolveStyle(it) || members.find((m) => m.character === dict.normalizeCharName(it.character));
      return {
        styleId: it.styleId || st?.styleId || null,
        character: st?.character || dict.normalizeCharName(it.character || ''),
        styleName: st?.styleName || it.styleName || '',
        portrait: st?.portrait || null,
        lb: it.lb ?? st?.lb ?? null,
        roleTag: it.roleTag || '',
        requirement: dict.localizeProse(it.requirement || '', { styleRef: st }),
        status: it.status || inferReqStatus(it.detail || it.requirement),
        detail: dict.localizeProse(it.detail || '', { styleRef: st }),
        upgradeHint: dict.localizeProse(it.upgradeHint || '', { styleRef: st }),
        matchedMembers: st ? [st.styleId || st.character] : [],
      };
    });
    return {
      source: 'structured',
      baseBorder: explicit.baseBorder ?? null,
      effectiveBorder: explicit.effectiveBorder ?? null,
      borderFormula: dict.localizeProse(explicit.borderFormula || ''),
      summary: dict.localizeProse(explicit.summary || ''),
      items,
      upgradeHints: (explicit.notes || explicit.upgradeHints || []).map((n) => dict.localizeProse(n)),
      rawText: dict.localizeProse(phase.borderNote || ''),
    };
  }

  const rawBorder = dict.localizeProse(phase.borderNote || '');
  if (!rawBorder) {
    return {
      source: 'empty',
      baseBorder: null,
      effectiveBorder: null,
      borderFormula: '',
      summary: '',
      items: [],
      upgradeHints: [],
      rawText: '',
    };
  }

  // Extract Border numbers
  let baseBorder = null;
  let effectiveBorder = null;
  const baseMatch = rawBorder.match(/(?:基础|基礎|敌|敵)\s*Border\s*[=＝]?\s*(\d{3,4})/i);
  if (baseMatch) baseBorder = Number(baseMatch[1]);
  const effMatch = rawBorder.match(/(?:有效\s*Border|有效[^=＝\d]{0,12}|B_eff|压至|壓至)\s*[=＝]?\s*(\d{3,4})/i);
  if (effMatch) effectiveBorder = Number(effMatch[1]);
  if (!baseBorder) {
    const fallbackBase = rawBorder.match(/Border\s*[=＝]?\s*(\d{3,4})\s*[（(]\s*(\d{3,4})/i);
    if (fallbackBase) {
      effectiveBorder = effectiveBorder || Number(fallbackBase[1]);
      baseBorder = Number(fallbackBase[2]);
    }
  }

  // Split intro formula vs numbered items ① ② ③ ...
  const markerIdx = rawBorder.search(/【(?:关键|關鍵)属性要求|【(?:关键|關鍵)屬性要求|[①②③④⑤⑥]/);
  const borderFormula = markerIdx > 0
    ? rawBorder.slice(0, markerIdx).replace(/[。；;\s]+$/, '').trim()
    : '';

  const tail = markerIdx >= 0 ? rawBorder.slice(markerIdx) : '';
  const cleanedTail = tail.replace(/^【[^】]+】\s*/, '');
  const clauses = cleanedTail
    .split(/(?=[①②③④⑤⑥])/)
    .map((c) => c.replace(/^[①②③④⑤⑥]\s*/, '').replace(/[；;。\s]+$/, '').trim())
    .filter(Boolean);

  const items = [];
  const upgradeHints = [];

  for (const clause of clauses) {
    if (/^【(?:进阶|進階|潜能|潛能)/.test(clause) || /^(?:若想|若冲|若衝)/.test(clause)) {
      upgradeHints.push(clause.replace(/^【[^】]+】\s*/, ''));
      continue;
    }
    const colonIdx = clause.search(/[：:]/);
    const subject = colonIdx > 0 ? clause.slice(0, colonIdx).trim() : '';
    const detail = colonIdx > 0 ? clause.slice(colonIdx + 1).trim() : clause;
    const matched = matchCharacterInText(subject || clause, members);
    const primary = matched[0] || null;
    const roleMatch = subject.match(/[（(]([^）)]+)[）)]/);
    const rawRoleTag = roleMatch ? roleMatch[1].trim() : '';
    const roleTag = rawRoleTag
      .replace(/《[^》]+》/g, '')
      .split(/\s*[,，]\s*/)
      .map((t) => t.trim())
      .filter((t) => t && !/^style_\d+$/i.test(t))
      .join(' · ');
    const headline = extractHeadlineMetric(detail) || extractHeadlineMetric(subject);

    items.push({
      styleId: primary?.styleId || null,
      character: matched.length === 1
        ? primary.character
        : matched.length > 1
          ? matched.map((m) => m.character).join(' / ')
          : (subject.replace(/[（(][^）)]*[）)]/g, '').trim() || '属性要求'),
      styleName: matched.length === 1 ? (primary?.styleName || '') : '',
      portrait: primary?.portrait || null,
      portraits: matched.map((m) => ({ character: m.character, portrait: m.portrait })).filter((x) => x.portrait),
      lb: matched.length === 1 ? (primary?.lb ?? null) : null,
      roleTag,
      requirement: headline,
      status: inferReqStatus(detail),
      detail,
      upgradeHint: '',
      matchedMembers: matched.map((m) => m.styleId || m.character),
    });
  }

  return {
    source: 'parsed',
    baseBorder,
    effectiveBorder,
    borderFormula,
    summary: '',
    items,
    upgradeHints,
    rawText: rawBorder,
  };
}

/**
 * Normalizes a single rotation's phases into a rich Traditional Chinese view model.
 */
export function normalizeRotation(rotation, { roster, squads, dict }) {
  const stylesById = new Map((roster?.styles || []).map((s) => [s.id, s]));
  const squadsById = new Map((squads?.squads || []).map((q) => [q.id, q]));

  const normPhases = (rotation.phases || []).map((phase, pIdx) => {
    const linkedSquad = phase.squadId ? squadsById.get(phase.squadId) : null;

    // 1. Build base 6-member list (from explicit phase.loadouts/members -> squadId -> rows fallback)
    const rawMembers = [];
    if (Array.isArray(phase.loadouts) && phase.loadouts.length) {
      phase.loadouts.forEach((ld, idx) => {
        const st = (ld.styleId && stylesById.get(ld.styleId)) || null;
        const stInfo = dict.resolveStyle(ld) || (st ? dict.resolveStyle(st.id) : null);
        rawMembers.push({
          slot: ld.slot || idx + 1,
          styleId: ld.styleId || st?.id || stInfo?.styleId || '',
          gameLabel: ld.gameLabel || st?.gameLabel || stInfo?.gameLabel || '',
          character: stInfo?.character || dict.normalizeCharName(ld.character || st?.character || ''),
          rawChar: ld.character || st?.character || '',
          styleName: stInfo?.styleName || st?.styleName || ld.styleName || '',
          portrait: st?.portrait || stInfo?.portrait || null,
          lb: ld.lb ?? st?.lb ?? null,
          rarity: st?.rarity || '',
          role: st?.role || '',
          roleTag: ld.roleTag || '',
          elements: st?.elements || stInfo?.elements || [],
          rosterStats: st?.stats || null,
          estimatedStats: st?.estimatedStats || null,
          explicitLoadout: ld,
          squadMember: null,
        });
      });
    } else if (linkedSquad?.members?.length) {
      linkedSquad.members.forEach((m, idx) => {
        const st = m.styleId ? stylesById.get(m.styleId) : null;
        const stInfo = st ? dict.resolveStyle(st.id) : null;
        if (!st && !m.styleId) return;
        rawMembers.push({
          slot: m.slot || idx + 1,
          styleId: m.styleId || '',
          gameLabel: st?.gameLabel || stInfo?.gameLabel || '',
          character: stInfo?.character || st?.character || '',
          rawChar: st?.character || '',
          styleName: stInfo?.styleName || st?.styleName || '',
          portrait: st?.portrait || null,
          lb: st?.lb ?? null,
          rarity: st?.rarity || '',
          role: st?.role || '',
          roleTag: '',
          elements: st?.elements || [],
          rosterStats: st?.stats || null,
          estimatedStats: st?.estimatedStats || null,
          explicitLoadout: null,
          squadMember: m,
        });
      });
    } else {
      // Fallback: infer unique members from phase.rows
      const seen = new Set();
      let slotCounter = 1;
      for (const r of phase.rows || []) {
        for (const key of ['slot1', 'slot2', 'slot3']) {
          const sl = r[key];
          if (!sl) continue;
          const uid = sl.styleId || sl.char;
          if (!uid || seen.has(uid)) continue;
          seen.add(uid);
          const st = sl.styleId ? stylesById.get(sl.styleId) : null;
          const stInfo = dict.resolveStyle(sl) || (st ? dict.resolveStyle(st.id) : null);
          rawMembers.push({
            slot: slotCounter++,
            styleId: sl.styleId || st?.id || '',
            gameLabel: st?.gameLabel || stInfo?.gameLabel || '',
            character: stInfo?.character || dict.normalizeCharName(sl.char || ''),
            rawChar: sl.char || '',
            styleName: stInfo?.styleName || st?.styleName || '',
            portrait: st?.portrait || null,
            lb: st?.lb ?? null,
            rarity: st?.rarity || '',
            role: st?.role || '',
            roleTag: '',
            elements: st?.elements || [],
            rosterStats: st?.stats || null,
            estimatedStats: st?.estimatedStats || null,
            explicitLoadout: null,
            squadMember: null,
          });
        }
      }
    }

    // 2. Collect unique skills used in rows per member (for Traditional Chinese display & fallback)
    const usedSkillsByMember = new Map();
    const normRows = (phase.rows || []).map((r) => {
      const normSlot = (sl) => {
        if (!sl) return null;
        const st = (sl.styleId && stylesById.get(sl.styleId))
          || rawMembers.find((m) => m.character === dict.normalizeCharName(sl.char) || m.rawChar === sl.char);
        const styleRef = sl.styleId || st?.styleId || st?.gameLabel || null;
        const stInfo = dict.resolveStyle(styleRef);
        const charZh = stInfo?.character || st?.character || dict.normalizeCharName(sl.char || '');
        const styleNameZh = stInfo?.styleName || st?.styleName || '';
        const actionZh = dict.localizeSkillText(sl.action || '', {
          skillLabel: sl.skillLabel || null,
          styleRef,
        });
        const noteZh = dict.localizeProse(sl.note || '', { styleRef, replaceStyleCodes: false });

        // Track unique non-basic skills used by this member
        const memberKey = sl.styleId || st?.styleId || charZh;
        if (memberKey && !isBasicAction(actionZh)) {
          if (!usedSkillsByMember.has(memberKey)) usedSkillsByMember.set(memberKey, new Set());
          // Strip parentheticals BEFORE splitting chained actions so "(主->吹雪+4SP)" stays out
          const strippedChain = String(actionZh).replace(/[（(][^）)]*[）)]/g, '');
          for (const part of strippedChain.split(/\s*(?:→|\s\+\s)\s*/)) {
            const clean = stripActionDecorators(part).replace(/\s+HP$/i, '').trim();
            if (clean && !isBasicAction(clean) && !/^(追加|退|普攻)/.test(clean)) {
              usedSkillsByMember.get(memberKey).add(clean);
            }
          }
        }

        // Resolve target character name to zh-TW
        let targetZh = sl.target ? dict.normalizeCharName(sl.target) : '';
        if (targetZh) {
          const hit = rawMembers.find((m) => m.character === targetZh || m.character.includes(targetZh));
          if (hit) targetZh = hit.character;
        }

        return {
          ...sl,
          char: charZh,
          styleName: styleNameZh,
          action: actionZh,
          rawAction: sl.action || '',
          note: noteZh,
          target: targetZh || sl.target || '',
        };
      };

      return {
        ...r,
        alert: dict.localizeProse(r.alert || '', { replaceStyleCodes: false }),
        zeroTurn: dict.localizeProse(r.zeroTurn || '', { replaceStyleCodes: false }),
        extraTurn: dict.localizeProse(r.extraTurn || '', { replaceStyleCodes: false }),
        enemy: dict.localizeProse(r.enemy || '', { replaceStyleCodes: false }),
        slot1: normSlot(r.slot1),
        slot2: normSlot(r.slot2),
        slot3: normSlot(r.slot3),
      };
    });

    // 3. Normalize Panel Requirements
    const panelRequirements = normalizePanelRequirements(phase, rawMembers, dict);

    // 4. Parse gearNotes and bind onto each member loadout
    const generalGearNotes = [];
    const memberGearLines = new Map(); // memberKey -> string[]
    for (const line of phase.gearNotes || []) {
      const matched = matchGearNoteToMembers(line, rawMembers);
      if (!matched.length) {
        generalGearNotes.push(dict.localizeProse(line));
      } else {
        for (const m of matched) {
          const k = m.styleId || m.character;
          if (!memberGearLines.has(k)) memberGearLines.set(k, []);
          memberGearLines.get(k).push(line);
        }
      }
    }

    const loadouts = rawMembers.map((m) => {
      const memberKey = m.styleId || m.character;
      const styleRef = m.styleId || m.gameLabel || null;
      const ld = m.explicitLoadout;
      const sqM = m.squadMember;

      let roleTag = m.roleTag || '';
      const roleSummary = [];
      let support = null;
      const equipment = [];
      let sockets = '';
      const passives = [];
      const skills = [];
      const skillNamesSeen = new Set();
      const gearHints = [];
      let statReq = '';

      const addSkill = (name, kind = 'native') => {
        const clean = String(name || '')
          .replace(/^(?:SS1|S|style_\d+)\s+/i, '')
          .replace(/^冰奶[苍蒼]井\s*0SP\s*/i, '')
          .trim();
        if (!clean) return;
        const normKey = clean
          .replace(/[（(][^）)]*[）)]/g, '')
          .replace(/[+＋]$/, '')
          .trim();
        if (skillNamesSeen.has(normKey)) return;
        skillNamesSeen.add(normKey);
        skills.push({ name: clean, kind });
      };

      const addPassive = (p) => {
        const clean = String(p || '').trim();
        if (!clean) return;
        const key = clean.replace(/[（(][^）)]*[）)]/g, '').trim();
        if (passives.some((x) => x.replace(/[（(][^）)]*[）)]/g, '').trim() === key)) return;
        passives.push(clean);
      };

      // A. Explicit incremental loadout fields
      if (ld) {
        if (ld.roleSummary) {
          const arr = Array.isArray(ld.roleSummary) ? ld.roleSummary : [ld.roleSummary];
          arr.forEach((r) => {
            const loc = dict.localizeProse(r, { styleRef, replaceStyleCodes: false });
            if (loc) roleSummary.push(loc);
          });
        } else if (ld.roleNote) {
          const parsedRole = parseRoleNoteStructured(ld.roleNote, dict, styleRef);
          if (parsedRole.roleTag && !roleTag) roleTag = parsedRole.roleTag;
          roleSummary.push(...parsedRole.roleSummary);
          if (parsedRole.support && !support) support = parsedRole.support;
          if (parsedRole.sockets && !sockets) sockets = parsedRole.sockets;
          parsedRole.passives.forEach(addPassive);
          parsedRole.equipment.forEach((eq) => equipment.push(eq));
          gearHints.push(...parsedRole.gearHints);
        }
        if (ld.support) {
          if (typeof ld.support === 'string') {
            const supInfo = dict.resolveStyle(ld.support);
            support = supInfo
              ? { gameLabel: supInfo.gameLabel, styleId: supInfo.styleId || null, character: supInfo.character, styleName: supInfo.styleName, portrait: supInfo.portrait || null }
              : { label: dict.localizeProse(ld.support) };
          } else {
            const supInfo = dict.resolveStyle(ld.support);
            support = {
              gameLabel: ld.support.gameLabel || supInfo?.gameLabel || '',
              styleId: ld.support.styleId || supInfo?.styleId || null,
              character: supInfo?.character || dict.normalizeCharName(ld.support.character || ''),
              styleName: supInfo?.styleName || ld.support.styleName || '',
              portrait: supInfo?.portrait || null,
            };
          }
        }
        if (ld.sockets) sockets = dict.localizeProse(ld.sockets, { styleRef });
        if (ld.statReq) statReq = dict.localizeProse(ld.statReq, { styleRef });
        if (ld.gearNote || ld.note) {
          gearHints.push(...splitGearProseIntoHints(dict.localizeProse(ld.gearNote || ld.note, { styleRef })));
        }

        if (ld.equipment) {
          const pushGearItem = (rawItem) => {
            if (!rawItem) return;
            if (typeof rawItem === 'string') {
              const resolved = dict.resolveGearCode(rawItem);
              if (resolved) equipment.push(resolved);
              else equipment.push({ code: rawItem, name: dict.localizeProse(rawItem, { styleRef }), category: 'accessory', categoryLabel: '装备', display: dict.localizeProse(rawItem, { styleRef }) });
            } else if (typeof rawItem === 'object') {
              const resolved = rawItem.code ? dict.resolveGearCode(rawItem.code) : null;
              equipment.push({
                code: rawItem.code || '',
                name: resolved?.name || dict.localizeProse(rawItem.name || rawItem.display || '', { styleRef }),
                category: rawItem.category || resolved?.category || 'accessory',
                categoryLabel: rawItem.categoryLabel || resolved?.categoryLabel || '装备',
                display: resolved?.display || dict.localizeProse(rawItem.display || rawItem.name || '', { styleRef }),
              });
            }
          };
          if (Array.isArray(ld.equipment)) {
            ld.equipment.forEach(pushGearItem);
          } else if (typeof ld.equipment === 'object') {
            if (ld.equipment.booster) pushGearItem(ld.equipment.booster);
            (ld.equipment.chips || []).forEach(pushGearItem);
            (ld.equipment.accessories || []).forEach(pushGearItem);
            (ld.equipment.items || []).forEach(pushGearItem);
          }
        }
        for (const p of ld.passives || []) addPassive(dict.localizeSkillText(p, { styleRef }));
        for (const sk of ld.skills || []) {
          if (typeof sk === 'string') addSkill(dict.localizeSkillText(sk, { styleRef }), classifySkillTag(sk));
          else if (sk?.name || sk?.label) {
            addSkill(dict.localizeSkillText(sk.name || sk.label, { skillLabel: sk.label, styleRef }), sk.kind || classifySkillTag(sk.name || ''));
          }
        }
      }

      // B. Legacy gearNotes matched to this member -> strictly feed 配装要求
      const lines = memberGearLines.get(memberKey) || [];
      for (const line of lines) {
        if (/(?:SBooster_|SChip_|Acc\.|·\s*支援\s|·\s*全孔)/.test(line)) {
          const parsed = parseStructuredGearLine(line, dict, styleRef);
          if (parsed.support && !support) support = parsed.support;
          if (parsed.sockets && !sockets) sockets = parsed.sockets;
          for (const eq of parsed.equipment) equipment.push(eq);
          for (const pas of parsed.passives) addPassive(pas);
          for (const sk of parsed.skills) addSkill(sk.name, sk.kind);
          gearHints.push(...parsed.extraParts);
        } else {
          const parsed = parseProseGearLine(line, dict, styleRef);
          for (const eq of parsed.equipment) {
            if (!equipment.some((e) => e.name === eq.name)) equipment.push(eq);
          }
          if (parsed.statHint && !statReq) statReq = parsed.statHint;
          for (const sk of parsed.skills) addSkill(sk.name, sk.kind);
          if (parsed.proseNote) gearHints.push(...splitGearProseIntoHints(parsed.proseNote));
        }
      }

      // C. Merge squadMember inheritedSkills & roleNote -> strictly separate 角色作用 vs 配装要求!
      if (sqM) {
        if (sqM.inheritedSkills) {
          for (const tok of splitByDelimiters(sqM.inheritedSkills, /\s*[/／、；;]\s*/)) {
            addSkill(dict.localizeSkillText(tok, { styleRef }), classifySkillTag(tok));
          }
        }
        if (sqM.roleNote) {
          const parsedRole = parseRoleNoteStructured(sqM.roleNote, dict, styleRef);
          if (parsedRole.roleTag && !roleTag) roleTag = parsedRole.roleTag;
          for (const rs of parsedRole.roleSummary) {
            if (!roleSummary.includes(rs)) roleSummary.push(rs);
          }
          if (parsedRole.support && !support) support = parsedRole.support;
          if (parsedRole.sockets && !sockets) sockets = parsedRole.sockets;
          parsedRole.passives.forEach(addPassive);
          for (const eq of parsedRole.equipment) {
            if (!equipment.some((e) => e.name === eq.name)) equipment.push(eq);
          }
          // Only append gearHints from roleNote if phase.gearNotes didn't already supply detailed equipment/hints
          if (!equipment.length && !gearHints.length) {
            gearHints.push(...parsedRole.gearHints);
          }
        }
      }

      // D. Merge skills actually cast in rows (so every member always shows their Traditional Chinese active skills!)
      for (const skName of usedSkillsByMember.get(memberKey) || []) {
        addSkill(skName, classifySkillTag(skName));
      }

      // D2. If still empty (e.g. unit only acted inside extraTurn text), fall back to roster native non-passive skills
      if (!skills.length && m.styleId) {
        const stObj = stylesById.get(m.styleId);
        for (const sk of stObj?.skills || []) {
          if (!sk.passive && sk.name) addSkill(sk.name, 'native');
        }
      }

      // E. Pull concise stat requirement from panelRequirements if not already set (never dump long paragraphs)
      if (!statReq) {
        const reqItem = panelRequirements.items.find((it) => it.matchedMembers?.includes(memberKey));
        if (reqItem && reqItem.requirement && reqItem.requirement.length <= 48) {
          statReq = reqItem.requirement;
        }
      }

      return {
        slot: m.slot,
        position: m.slot <= 3 ? 'front' : 'back',
        styleId: m.styleId,
        gameLabel: m.gameLabel,
        character: m.character,
        styleName: m.styleName,
        portrait: m.portrait,
        lb: m.lb,
        rarity: m.rarity,
        role: m.role,
        roleTag,
        roleSummary: [...new Set(roleSummary.filter(Boolean))],
        elements: m.elements,
        rosterStats: m.rosterStats,
        estimatedStats: m.estimatedStats,
        support,
        sockets,
        statReq,
        equipment,
        passives,
        skills,
        gearHints: [...new Set(gearHints.filter(Boolean))],
        notes: [...new Set(gearHints.filter(Boolean))],
      };
    });

    return {
      ...phase,
      phaseKey: phase.phaseKey || `phase_${pIdx + 1}`,
      title: dict.localizeProse(phase.title || `阶段 ${pIdx + 1}`, { replaceStyleCodes: false }),
      tactics: dict.localizeProse(phase.tactics || '', { replaceStyleCodes: false }),
      odBudget: dict.localizeProse(phase.odBudget || '', { replaceStyleCodes: false }),
      auditSummary: dict.localizeProse(phase.auditSummary || '', { replaceStyleCodes: false }),
      rows: normRows,
      _view: {
        panelRequirements,
        loadouts,
        generalGearNotes,
        squadName: linkedSquad?.name || '',
      },
    };
  });

  return {
    ...rotation,
    title: dict.localizeProse(rotation.title || '未命名行动轴', { replaceStyleCodes: false }),
    bonusNote: dict.localizeProse(rotation.bonusNote || '', { replaceStyleCodes: false }),
    summary: dict.localizeProse(rotation.summary || '', { replaceStyleCodes: false }),
    phases: normPhases,
  };
}

/**
 * Normalizes a full rotations payload `{ schemaVersion, updatedAt, rotations: [...] }`.
 */
export function normalizeRotationsData(rotationsData, { roster, squads, dict }) {
  const list = Array.isArray(rotationsData?.rotations) ? rotationsData.rotations : [];
  return {
    ...rotationsData,
    rotations: list.map((r) => normalizeRotation(r, { roster, squads, dict })),
  };
}
