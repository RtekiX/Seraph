/**
 * Direct JSON API synchronizer for all 4 Seraph endgame modes via master.hbr.quest/v1/.
 * Zero external dependencies; reuses local cached JSON files when available.
 * Licensed under Seraph Source License 1.0 (no Anthropic/Claude).
 */
import fs from 'node:fs';
import path from 'node:path';

export const MASTER_API_BASE = 'https://master.hbr.quest/v1';

const ELEM_CN = {
  Fire: '火',
  Ice: '冰',
  Thunder: '雷',
  Light: '光',
  Dark: '闇',
  Void: '無',
  Slash: '斬',
  Stab: '突',
  Strike: '打',
  Nonelement: '無',
};

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function isActiveAt(entry, atMs) {
  if (!entry?.in_date || !entry?.out_date) return false;
  const start = Date.parse(entry.in_date);
  const end = Date.parse(entry.out_date);
  return Number.isFinite(start) && Number.isFinite(end) && start <= atMs && atMs <= end;
}

function pickCurrentOrLatest(list, atMs) {
  if (!Array.isArray(list) || !list.length) return null;
  const active = list.filter((e) => isActiveAt(e, atMs));
  if (active.length) return active[active.length - 1];
  const sorted = [...list].sort((a, b) => Date.parse(a.in_date || 0) - Date.parse(b.in_date || 0));
  return sorted[sorted.length - 1];
}

function formatElemPairs(pairs, predicate) {
  if (!Array.isArray(pairs)) return [];
  const out = [];
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const [el, val] = pair;
    if (typeof val !== 'number' || !predicate(val)) continue;
    const cn = ELEM_CN[el] || el;
    out.push(`${cn} (${val > 0 ? `+${val}` : val}%)`);
  }
  return out;
}

function formatResistanceObj(resObj) {
  const elem = resObj?.element || {};
  const weak = [];
  const resist = [];
  for (const key of ['fire', 'ice', 'thunder', 'light', 'dark', 'slash', 'stab', 'strike', 'nonelement']) {
    const val = elem[key];
    if (typeof val !== 'number' || val === 0) continue;
    const cap = key.charAt(0).toUpperCase() + key.slice(1);
    const cn = ELEM_CN[cap] || cap;
    if (val < 0) weak.push(`${cn} (${val}%)`);
    else resist.push(`${cn} (+${val}%)`);
  }
  return { weak, resist };
}

const SKILL_TYPE_LABEL = {
  AttackSkill: '攻擊',
  HealDpRate: '回DP',
  HealDp: '回DP',
  HealHp: '回HP',
  AttackUp: '攻UP',
  DefenseUp: '防UP',
  DefenseDown: '降防',
  Fragile: '脆弱',
  GrowlDebuff: '咆哮弱化',
  Stun: '眩暈',
  Confusion: '混亂',
  Paralysis: '麻痺',
  Seal: '封技',
  Corrosion: '腐蝕',
  Virus: '病毒',
};

const TARGET_LABEL = {
  Single: '單體',
  All: '全體',
  Self: '自身',
  Front: '前排',
  Back: '後排',
};

/**
 * Formats an enemy JSON's `skills` and `pattern` phases into a concise readable turn-by-turn summary.
 */
export function formatEnemyPattern(enemyObj, zhTw = {}) {
  if (!enemyObj?.pattern || typeof enemyObj.pattern !== 'object') return null;
  const skillById = new Map((enemyObj.skills || []).map((s) => [s.id, s]));

  const describeSkill = (sid) => {
    const sk = skillById.get(sid);
    if (!sk) return `#${sid}`;
    const zhName = zhTw?.enemy_skill?.name?.[sk.label] || zhTw?.skill?.name?.[sk.label];
    const parts = Array.isArray(sk.parts) ? sk.parts : [];
    const partTypes = parts.map((p) => p.skill_type).filter(Boolean);
    const tgt = TARGET_LABEL[sk.target_type] || '';
    const effects = [];
    for (const pt of partTypes) {
      if (pt === 'AttackSkill') continue;
      if (SKILL_TYPE_LABEL[pt]) effects.push(SKILL_TYPE_LABEL[pt]);
    }
    const baseName = zhName || sk.name || (partTypes.includes('AttackSkill') ? `${tgt}攻擊` : (effects[0] || sk.label || `#${sid}`));
    const tags = [];
    if (tgt && baseName !== `${tgt}攻擊` && !(partTypes.length === 1 && !partTypes.includes('AttackSkill') && sk.target_type === 'Self')) {
      tags.push(tgt);
    }
    for (const eff of effects) {
      if (!baseName.includes(eff)) tags.push(eff);
    }
    const hitCount = Array.isArray(sk.hits) ? sk.hits.length : 0;
    if (hitCount > 1) tags.push(`${hitCount}Hit`);
    const tagStr = tags.length ? `(${[...new Set(tags)].join('+')})` : '';
    return `${baseName}${tagStr}`;
  };

  const phaseLabels = { dp: 'DP階段', hp: 'HP階段', break: '破盾階段' };
  const phaseLines = [];
  for (const [phaseKey, phaseData] of Object.entries(enemyObj.pattern)) {
    const list = Array.isArray(phaseData?.p) ? [...phaseData.p] : [];
    if (!list.length) continue;
    list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const steps = list.map((row) => {
      const turn = `T${row.order ?? '?'}${row.is_preemptive ? '(先)' : ''}`;
      const acts = (row.skill_list || []).map(describeSkill).join('+');
      return `${turn} ${acts || '待機'}`;
    });
    phaseLines.push(`${phaseLabels[phaseKey] || phaseKey}：${steps.join(' → ')}`);
  }
  return phaseLines.length ? phaseLines.join('\n') : null;
}

function getBattleStat(battle, idx = 0) {
  if (!battle || idx < 0) return null;
  const bn = battle.bn?.[idx] || {};
  const dp = battle.dl?.[idx] ?? bn.dp ?? null;
  const hp = battle.hl?.[idx] ?? bn.hp ?? null;
  const border = battle.rbl?.[idx] ?? bn.b ?? null;
  const drArr = Array.isArray(bn.d) ? bn.d : null;
  const drRate = drArr ? drArr[0] : null;
  const drCap = drArr ? drArr[1] : (typeof bn.d === 'number' ? bn.d : (bn.max_dr ?? null));
  return { name: bn.n || null, dp, hp, border, drRate, drCap, r: bn.r || [] };
}

async function fetchJson(key, fetchImpl = fetch) {
  const url = `${MASTER_API_BASE}/${key}.json`;
  const resp = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Seraph-HBR/1.0' },
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} fetching ${url}`);
  }
  return resp.json();
}

function createLoader({ localDirs = [], fetchImpl = fetch, allowNetwork = true } = {}) {
  const mem = new Map();
  return async function loadTable(key, { optional = false } = {}) {
    if (mem.has(key)) return mem.get(key);
    const baseName = key.includes('/') ? key.split('/').pop() : key;
    for (const dir of localDirs) {
      if (!dir) continue;
      const p = path.join(dir, `${baseName}.json`);
      if (fs.existsSync(p)) {
        const data = JSON.parse(fs.readFileSync(p, 'utf8'));
        mem.set(key, data);
        return data;
      }
    }
    if (!allowNetwork) {
      if (optional) return null;
      throw new Error(`本地缓存缺少 ${baseName}.json 且已禁用联网`);
    }
    try {
      const data = await fetchJson(key, fetchImpl);
      mem.set(key, data);
      return data;
    } catch (err) {
      if (optional) return null;
      throw err;
    }
  };
}

export async function buildScoreAttack(load, { atMs = Date.now(), eventNumber } = {}) {
  const saRaw = await load('score_attack');
  const zhTw = (await load('zhTW', { optional: true })) || {};
  const list = Array.isArray(saRaw) ? saRaw : [saRaw];
  const ev = eventNumber
    ? list.find((e) => e.label === `scoreAttack${eventNumber}`)
    : pickCurrentOrLatest(list, atMs);
  if (!ev) throw new Error(`未找到积分挑战数据${eventNumber ? `（第 ${eventNumber} 期）` : ''}`);

  const num = Number((String(ev.label || '').match(/(\d+)$/) || [])[1] || eventNumber || 0);
  const normal40 = (ev.battles || []).find((b) => b.d === 40) || ev.battles?.[ev.battles.length - 1];
  const exBattle = ev.ex?.battle || null;

  const enemies = [];
  const foeLabels = [...new Set([...(normal40?.b || []), ...(exBattle?.b || [])])];
  for (const label of foeLabels) {
    const eObj = await load(`enemies/${label}`, { optional: true });
    const nIdx = normal40?.b?.indexOf(label) ?? -1;
    const xIdx = exBattle?.b?.indexOf(label) ?? -1;
    const nStat = getBattleStat(normal40, nIdx);
    const xStat = getBattleStat(exBattle, xIdx);
    const zhName = zhTw?.enemy?.name?.[label] || zhTw?.enemy?.name?.[eObj?.label];
    enemies.push({
      name: zhName || eObj?.name || nStat?.name || xStat?.name || label,
      jpName: eObj?.name || nStat?.name || xStat?.name || null,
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

  const nHighMax = (ev.highscore || []).filter((h) => h.loop === 0).reduce((m, h) => Math.max(m, h.score || 0), 0);
  const exHighMax = (ev.ex?.highscore || []).filter((h) => h.loop === 0).reduce((m, h) => Math.max(m, h.score || 0), 0);

  const difficulties = [];
  let activeNormalRules = (ev.rules || []).filter((r) => isActiveAt(r, atMs));
  if (!activeNormalRules.length && Array.isArray(ev.rules) && ev.rules.length) {
    activeNormalRules = ev.rules.slice(-3);
  }
  if (normal40) {
    const nStat = getBattleStat(normal40, 0);
    activeNormalRules.forEach((r, idx) => {
      const letter = String.fromCharCode(65 + idx);
      const mult = ((100 + Number(r.grade || 0)) / 100).toFixed(2);
      const desc = String(r.desc || r.name || r.type || letter).replace(/\n/g, ' ');
      difficulties.push({
        id: `normal_${normal40.d}_rule_${letter}`,
        label: `普通 Lv.${normal40.d} · 規則 ${letter}（${desc}，×${mult}）`,
        mode: 'Normal',
        level: normal40.d,
        rule: `${letter}: ${desc} (×${mult})`,
        border: nStat?.border ?? null,
        dp: nStat?.dp != null ? fmtNum(nStat.dp) : '-',
        hp: nStat?.hp != null ? fmtNum(nStat.hp) : '-',
        defaultGoal: nHighMax ? `拿滿獎勵（${fmtNum(nHighMax)}分）` : '拿滿獎勵',
      });
    });
  }

  let activeExRules = (ev.ex?.rules || []).filter((r) => isActiveAt(r, atMs));
  if (!activeExRules.length && Array.isArray(ev.ex?.rules) && ev.ex.rules.length) {
    activeExRules = ev.ex.rules.slice(-4);
  }
  if (exBattle) {
    const xStat = getBattleStat(exBattle, 0);
    activeExRules.forEach((r, idx) => {
      const letter = String.fromCharCode(65 + idx);
      const mult = ((100 + Number(r.grade || 0)) / 100).toFixed(2);
      const paramUp = r.type === 'RefParamUp' ? Number(r.arg || 0) : 0;
      const border = xStat?.border != null ? xStat.border + paramUp : null;
      const desc = String(r.desc || (paramUp ? `全能力+${paramUp}` : r.name || r.type || letter)).replace(/\n/g, ' ');
      difficulties.push({
        id: `ex_rule_${letter}`,
        label: `EX · 規則 ${letter}（${desc}，×${mult}）`,
        mode: 'EX',
        level: 'EX',
        rule: `${letter}: ${desc} (×${mult})`,
        border,
        dp: xStat?.dp != null ? fmtNum(xStat.dp) : '-',
        hp: xStat?.hp != null ? fmtNum(xStat.hp) : '-',
        defaultGoal: exHighMax ? `拿滿單次獎勵（${fmtNum(exHighMax)}分）` : 'EX 高分挑戰',
      });
    });
  }

  const nStat0 = getBattleStat(normal40, 0);
  const xStat0 = getBattleStat(exBattle, 0);
  const weaknesses = formatElemPairs(nStat0?.r || xStat0?.r, (v) => v < 0);
  const resistances = formatElemPairs(nStat0?.r || xStat0?.r, (v) => v > 0);
  const drRateVal = nStat0?.drRate ?? xStat0?.drRate ?? null;
  const drCapNormal = nStat0?.drCap ?? null;
  const drCapEx = xStat0?.drCap ?? null;
  const periodStr = `第 ${num} 回（${String(ev.in_date || '').slice(0, 10)} ～ ${String(ev.out_date || '').slice(0, 10)}）`;

  return {
    current: {
      id: `sa_${num}`,
      edition: `#${num}`,
      name: `${enemies[0]?.name || ev.name || ev.label}`,
      period: periodStr,
      enemyCount: normal40?.b?.length || exBattle?.b?.length || 1,
      weaknesses,
      resistances: resistances.length ? resistances : ['無特殊抗性'],
      drRate: `${drRateVal != null ? `${drRateVal}%` : '-'}（普通上限 ${drCapNormal ?? '-'}% / EX 上限 ${drCapEx ?? '-'}%）`,
      summary: `來源：master.hbr.quest JSON API（${ev.label}）。普通 Lv.${normal40?.d || 40} 最高單次獎勵 ${fmtNum(nHighMax)} 分，EX 最高單次獎勵 ${fmtNum(exHighMax)} 分${ev.ex?.od_desc ? `；EX OD 規則：${ev.ex.od_desc}` : ''}。`,
      difficulties,
      enemies,
      source: 'master-api',
    },
    summary: { event: ev.label, normalRules: activeNormalRules.length, exRules: activeExRules.length, enemies: enemies.length },
  };
}

export async function buildAstrarium(load, { atMs = Date.now() } = {}) {
  const dimList = await load('dimension_battle');
  const zhTw = (await load('zhTW', { optional: true })) || {};
  const ev = pickCurrentOrLatest(dimList, atMs);
  if (!ev) throw new Error('未找到恒星掃戰線（dimension_battle）数据');

  const central = Array.isArray(ev.central) ? ev.central : [];
  const exList = Array.isArray(ev.ex_mode) ? ev.ex_mode : [];
  const satellites = Array.isArray(ev.satellites) ? ev.satellites : [];

  const mainStat = getBattleStat(central[central.length - 1] || exList[0], 0);
  const weaknesses = formatElemPairs(mainStat?.r, (v) => v < 0);
  const resistances = formatElemPairs(mainStat?.r, (v) => v > 0);
  const num = Number((String(ev.label || '').match(/(\d+)$/) || [])[1] || 0);

  const difficulties = [];
  for (const b of central) {
    const st = getBattleStat(b, 0);
    difficulties.push({
      id: `dim_c_${b.d}`,
      label: `中央 ${b.dn || `Lv.${b.d}`}（DP ${fmtNum(st?.dp)} / HP ${fmtNum(st?.hp)} / Border ${st?.border ?? '-'}）`,
      mode: 'Central',
      level: b.dn || b.d,
      rule: '無',
      border: st?.border ?? null,
      dp: st?.dp != null ? fmtNum(st.dp) : '-',
      hp: st?.hp != null ? fmtNum(st.hp) : '-',
      defaultGoal: '通關並拿滿獎勵',
    });
  }
  for (const b of exList) {
    const st = getBattleStat(b, 0);
    difficulties.push({
      id: `dim_ex_${b.d}`,
      label: `EX Lv.${b.d}（DP ${fmtNum(st?.dp)} / HP ${fmtNum(st?.hp)} / Border ${st?.border ?? '-'}）`,
      mode: 'EX',
      level: `EX ${b.d}`,
      rule: '無',
      border: st?.border ?? null,
      dp: st?.dp != null ? fmtNum(st.dp) : '-',
      hp: st?.hp != null ? fmtNum(st.hp) : '-',
      defaultGoal: '挑戰 EX 高階',
    });
  }

  const enemies = [];
  const cTop = central[central.length - 1];
  const xTop = exList[exList.length - 1];
  if (cTop) {
    const st = getBattleStat(cTop, 0);
    const lbl = cTop.b?.[0] || '';
    const cObj = await load(`enemies/${lbl}`, { optional: true });
    const xs = xTop ? getBattleStat(xTop, 0) : null;
    enemies.push({
      name: zhTw?.enemy?.name?.[lbl] || st?.name || lbl,
      label: lbl,
      normalStats: { dp: st?.dp, hp: st?.hp, border: st?.border ?? null, maxDr: st?.drCap != null ? `${st.drCap}%` : '-' },
      exStats: xs
        ? { dp: xs.dp, hp: xs.hp, border: xs.border ?? null, maxDr: xs.drCap != null ? `${xs.drCap}%` : '-' }
        : null,
      pattern: formatEnemyPattern(cObj, zhTw),
    });
  }
  for (let i = 0; i < satellites.length; i++) {
    const sat = satellites[i];
    const names = (sat.bn || []).map((x) => x.n).filter(Boolean).join(' + ');
    const st0 = getBattleStat(sat, 0);
    enemies.push({
      name: `衛星戰 ${i + 1}：${names || sat.label}`,
      label: sat.b?.[0] || sat.label,
      normalStats: { dp: st0?.dp, hp: st0?.hp, border: st0?.border ?? null, maxDr: st0?.drCap != null ? `${st0.drCap}%` : '-' },
      exStats: null,
      pattern: null,
    });
  }

  return {
    current: {
      id: ev.label,
      edition: num ? `#${num}` : ev.label,
      name: enemies[0]?.name || ev.label,
      period: `${String(ev.in_date || '').slice(0, 10)} ～ ${String(ev.out_date || '').slice(0, 10)}`,
      enemyCount: 1,
      weaknesses,
      resistances: resistances.length ? resistances : ['無特殊抗性'],
      drRate: `${mainStat?.drRate ?? '-'}%（上限 ${mainStat?.drCap ?? '-'}%）`,
      summary: `來源：master.hbr.quest JSON API（${ev.label}）。含 ${central.length} 階中央戰、${exList.length} 階 EX 戰與 ${satellites.length} 場衛星戰。`,
      difficulties,
      enemies,
      source: 'master-api',
    },
    summary: { event: ev.label, central: central.length, ex: exList.length, satellites: satellites.length },
  };
}

export async function buildAnachroniesEx(load, { atMs = Date.now() } = {}) {
  const battlesList = await load('battles');
  const zhTw = (await load('zhTW', { optional: true })) || {};
  const exEntries = (Array.isArray(battlesList) ? battlesList : []).filter((b) => /^Ex_/i.test(b.label || ''));
  if (!exEntries.length) throw new Error('battles.json 中未找到 Ex_ 異時層資料');

  // Sort by date and take the latest batch sharing the latest in_date
  const sorted = [...exEntries].sort((a, b) => Date.parse(b.in_date || 0) - Date.parse(a.in_date || 0));
  const latestDate = sorted[0].in_date;
  const latestBatch = sorted.filter((b) => b.in_date === latestDate);

  const enemies = [];
  const difficulties = [];
  const allWeak = new Set();
  const allResist = new Set();
  let drInfo = '-';

  for (const entry of latestBatch) {
    for (const enemyLabel of entry.enemies || []) {
      const eObj = await load(`enemies/${enemyLabel}`, { optional: true });
      const bp = eObj?.base_param || {};
      const { weak, resist } = formatResistanceObj(eObj?.resistances);
      weak.forEach((w) => allWeak.add(w));
      resist.forEach((r) => allResist.add(r));
      if (bp.d_rate != null) {
        drInfo = `${bp.d_rate}%（上限 ${bp.max_d_rate ?? '-'}%）`;
      }
      const name = zhTw?.enemy?.name?.[enemyLabel] || eObj?.name || enemyLabel;
      enemies.push({
        name,
        jpName: eObj?.name || null,
        label: enemyLabel,
        normalStats: null,
        exStats: bp.dp != null
          ? { dp: bp.dp, hp: bp.hp, border: bp.param_border ?? null, maxDr: bp.max_d_rate != null ? `${bp.max_d_rate}%` : '-' }
          : null,
        pattern: formatEnemyPattern(eObj, zhTw),
      });
      difficulties.push({
        id: entry.label,
        label: `${name}（${entry.label}，雙隊 12 人）`,
        mode: 'EX',
        level: 'EX',
        rule: entry.next ? '連戰 1' : 'EX',
        border: bp.param_border ?? null,
        dp: bp.dp != null ? fmtNum(bp.dp) : '-',
        hp: bp.hp != null ? fmtNum(bp.hp) : '-',
        defaultGoal: '雙隊零衝突穩過',
      });
    }
  }

  return {
    current: {
      id: latestBatch[0].label,
      edition: String(latestDate || '').slice(0, 10),
      name: enemies.map((e) => e.name).join(' / '),
      period: `實裝日 ${String(latestDate || '').slice(0, 10)}（最新批次 ${latestBatch.length} 戰）`,
      enemyCount: enemies.length,
      weaknesses: [...allWeak],
      resistances: allResist.size ? [...allResist] : ['無特殊抗性'],
      drRate: drInfo,
      summary: `來源：master.hbr.quest JSON API（battles.json + enemies/*）。異時層 EX 需 2 支完全獨立隊伍（12 名不同角色）。`,
      difficulties,
      enemies,
      source: 'master-api',
    },
    summary: { latestDate, battles: latestBatch.length, enemies: enemies.length },
  };
}

export async function buildEncounter(load, { atMs = Date.now() } = {}) {
  const wbList = await load('wave_battle');
  const ev = pickCurrentOrLatest(wbList, atMs);
  if (!ev) throw new Error('未找到遭遇戰（wave_battle）資料');

  const highMax = (ev.highscore || []).reduce((m, h) => Math.max(m, h.score || 0), 0);
  const totalMax = (ev.totalscore || []).reduce((m, h) => Math.max(m, h.score || 0), 0);
  const elems = (ev.elements || []).map((e) => ELEM_CN[e] || e);
  const rules = Array.isArray(ev.rules) ? ev.rules : [];

  const difficulties = rules.slice(0, 8).map((r, idx) => ({
    id: r.label || `wb_rule_${idx}`,
    label: `${r.name || r.label}（${String(r.desc || '').replace(/\n/g, ' ')}，+${r.grade || 0}%）`,
    mode: 'Wave',
    level: `#${(String(ev.label).match(/\d+$/) || [''])[0]}`,
    rule: r.name || r.label,
    border: null,
    dp: '-',
    hp: '-',
    defaultGoal: highMax ? `單次滿獎（${fmtNum(highMax)}分）` : '高分通關',
  }));

  if (!difficulties.length) {
    difficulties.push({
      id: ev.label,
      label: `${ev.name}（預設規則）`,
      mode: 'Wave',
      level: ev.label,
      rule: '預設',
      border: null,
      dp: '-',
      hp: '-',
      defaultGoal: highMax ? `單次滿獎（${fmtNum(highMax)}分）` : '高分通關',
    });
  }

  return {
    current: {
      id: ev.label,
      edition: `#${Number((String(ev.label).match(/\d+$/) || [0])[0])}`,
      name: ev.name || ev.label,
      period: `${String(ev.in_date || '').slice(0, 10)} ～ ${String(ev.out_date || '').slice(0, 10)}`,
      enemyCount: 0,
      weaknesses: elems.map((e) => `${e}（推薦/優勢）`),
      resistances: [],
      drRate: '依波次',
      summary: `來源：master.hbr.quest JSON API（${ev.label}）。單次最高分獎勵線 ${fmtNum(highMax)}，累計總分線 ${fmtNum(totalMax)}，可選規則數 ${rules.length}（同時最多啟用 ${ev.max_rules ?? 1} 項）。`,
      difficulties,
      enemies: [],
      source: 'master-api',
    },
    summary: { event: ev.label, highMax, totalMax, rules: rules.length, elements: elems },
  };
}

/**
 * Sync one Seraph battle mode directly from master.hbr.quest JSON API (reusing localDir caches when present).
 */
export async function syncBattleModeFromMaster(battlesJson, modeKey, opts = {}) {
  const atMs = opts.atIso ? Date.parse(opts.atIso) : Date.now();
  const load = createLoader({
    localDirs: opts.localDirs || [],
    fetchImpl: opts.fetchImpl || fetch,
    allowNetwork: opts.allowNetwork !== false,
  });

  let built;
  switch (modeKey) {
    case 'score_attack':
      built = await buildScoreAttack(load, { atMs, eventNumber: opts.eventNumber });
      break;
    case 'astrarium':
      built = await buildAstrarium(load, { atMs });
      break;
    case 'anachronies_ex':
      built = await buildAnachroniesEx(load, { atMs });
      break;
    case 'encounter':
      built = await buildEncounter(load, { atMs });
      break;
    default:
      throw new Error(`不支援的模式：${modeKey}`);
  }

  const updated = JSON.parse(JSON.stringify(battlesJson));
  updated.modes[modeKey].lastSyncedAt = new Date().toISOString();
  updated.modes[modeKey].current = built.current;
  return {
    battles: updated,
    mode: updated.modes[modeKey],
    summary: built.summary,
  };
}
