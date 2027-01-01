/**
 * Heaven Burns Red (HBR) Unified Damage, Curve, Buff/Debuff, Incoming, Decay & Score Attack Calculator
 * Unified with official Ver. 6.14.0 master data constants (`battle_config.json` / `define_values.json`)
 * and cross-verified against `hbr-planner`.
 *
 * Licensed under Seraph Source License 1.0 (no Anthropic/Claude).
 *
 * Run directly to execute self-verification tests:
 *   node scripts/calc-damage.mjs
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

/**
 * Verified official Ver. 6.14.0 constants from master data (`battle_config.json` & `define_values.json`).
 */
export const OFFICIAL_CONSTANTS = Object.freeze({
  CRITICAL_DAMAGE_RATE: 1.5,
  CRITICAL_REF_PARAM_DOWN: 50,
  FEAR_OF_DEVIL_REF_PARAM_DOWN: 100,
  HACKING_REF_PARAM_DOWN: 100,
  BORDER_REF_PARAM_DOWN_BY_ADMIRAL: 50,

  MAX_POWER_GRAD_ATTACK: 0.0025, // MAX_POWER_GRAD_ATTACK = 25 -> 0.0025/pt above Cap
  MAX_POWER_GRAD_BUFF: 0.0002,   // MAX_POWER_GRAD_BUFF = 2 -> 0.0002/pt above Cap

  MORALE_MAX_LEVEL: 10,
  MORALE_REF_PARAM_UP: 5,
  MORALE_ATTACK_UP: 0.05,

  ELEMENT_GAUGE_MAX_ATTACK_UP: 3.0,
  ELEMENT_GAUGE_FULL_CRITICAL_DAMAGE_UP: 1.0,
  ELEMENT_GAUGE_MAX_BUFF_UP: 0.2,
  ELEMENT_GAUGE_MAX_DEBUFF_UP: 0.2,
  ELEMENT_GAUGE_MAX_DAMAGE_RATE_UP: 0.1,
  ELEMENT_GAUGE_FULL_DAMAGE_RATE_LIMIT_UP: 300, // EX base 600% + 300% = 900%
  ELEMENT_GAUGE_FULL_OVER_DRIVE_POINT_UP: 1.0,

  DAMAGE_DECAY_THRESHOLD: 1_000_000_000,
  DAMAGE_DECAY_PARAM_A: 2_000_000_000,
  DAMAGE_DECAY_PARAM_B: 2_013_752_707,
  DAMAGE_DECAY_PARAM_C: 7e-10,

  OD_RATE_NORMAL: Object.freeze([1.1, 1.2, 1.3]),
  OD_RATE_EX: Object.freeze([1.5, 2.5, 3.0, 3.5, 4.0]),
});

/**
 * Weighted stat calculation.
 * Note: official debuffer weighting is `(INT + LCK) / 2` (matching `hbr/panel.py`).
 * Custom weight objects (e.g. `{ str: 2, dex: 1 }`) are also supported.
 *
 * @param {{str?:number, dex?:number, int?:number, wis?:number, vit?:number, con?:number, lck?:number, luk?:number, spr?:number}} stats
 * @param {'hp'|'dp'|'std'|'str'|'dex'|'int'|'wis'|'vit'|'con'|'lck'|'luk'|'spr'|'debuffer'|'survival'|Record<string,number>} mode
 * @returns {number}
 */
export function calcWeightedStat(stats, mode = 'std') {
  const str = stats.str ?? 0;
  const dex = stats.dex ?? 0;
  const int = stats.int ?? stats.wis ?? 0;
  const vit = stats.vit ?? stats.con ?? 0;
  const lck = stats.lck ?? stats.luk ?? 0;
  const spr = stats.spr ?? 0;

  if (mode && typeof mode === 'object') {
    const map = { str, dex, int, wis: int, vit, con: vit, lck, luk: lck, spr };
    let num = 0;
    let den = 0;
    for (const [k, w] of Object.entries(mode)) {
      if (!w) continue;
      num += (map[k] ?? 0) * w;
      den += w;
    }
    if (den <= 0) throw new Error('Custom stat weight sum must be > 0');
    return num / den;
  }

  switch (mode) {
    case 'hp': return (2 * str + dex) / 3;
    case 'dp': return (str + 2 * dex) / 3;
    case 'std': return (str + dex) / 2;
    case 'debuffer': return (int + lck) / 2;
    case 'survival': return (2 * vit + spr) / 3;
    case 'str': return str;
    case 'dex': return dex;
    case 'int':
    case 'wis': return int;
    case 'vit':
    case 'con': return vit;
    case 'lck':
    case 'luk': return lck;
    case 'spr': return spr;
    default: throw new Error(`Unknown stat weighting mode: ${mode}`);
  }
}

/**
 * Official Ver. 6.14.0 Effective Border calculation:
 * `B_eff = Border - max(StatDown, Crit ? 50 : 0) - AdmiralBorderDown`
 * Note: Crit (-50) and StatDown (Fear/Hacking -100) take max — they do NOT stack!
 * Admiral border reduction (e.g. -50) stacks separately.
 */
export function calcEffectiveBorder({ border, statDown = 0, isCrit = false, admiralBorderDown = 0 }) {
  const critDown = isCrit ? OFFICIAL_CONSTANTS.CRITICAL_REF_PARAM_DOWN : 0;
  return border - Math.max(statDown, critDown) - admiralBorderDown;
}

/**
 * Official piecewise base potency curve (Stat vs. Effective Border).
 * - Below `B_eff`: `max(1, pMin * (1 + (S - B_eff) / cap))`
 * - Ramp `[B_eff, B_eff + cap)`: linear from `pMin` to `pMax`
 * - Above `B_eff + cap`: `pMax * (1 + 0.0025 * (delta - cap))` (or clamped if `clampAtCap: true`)
 */
export function calcBasePotency({
  stat,
  border,
  statDown = 0,
  isCrit = false,
  admiralBorderDown = 0,
  pMin,
  pMax,
  cap,
  clampAtCap = false,
}) {
  const effectiveBorder = calcEffectiveBorder({ border, statDown, isCrit, admiralBorderDown });
  const delta = stat - effectiveBorder;
  if (delta >= cap) {
    const basePotency = clampAtCap
      ? pMax
      : pMax * (1 + OFFICIAL_CONSTANTS.MAX_POWER_GRAD_ATTACK * (delta - cap));
    return { effectiveBorder, zone: 'cap', basePotency };
  }
  if (delta >= 0) {
    const ratio = cap > 0 ? delta / cap : 1;
    return { effectiveBorder, zone: 'ramp', basePotency: pMin + (pMax - pMin) * ratio };
  }
  const basePotency = cap > 0 ? Math.max(1, pMin * (1 + delta / cap)) : 1;
  return { effectiveBorder, zone: 'cliff', basePotency };
}

/**
 * Official skill power calculation including skill level growth and jewel enhancement (0..9).
 * Matches `hbr/mechanics.py:skill_power` exactly.
 */
export function calcSkillPower({
  pMin,
  pMax,
  gMin = 0,
  gMax = 0,
  level = 1,
  stat,
  border,
  cap,
  jewel = 0,
  clampAtCap = false,
}) {
  if (cap <= 0) throw new Error('Skill cap (diff_for_max) must be > 0');
  const delta = stat - border;
  const baseLow = pMin * (1 + gMin * (level - 1));
  const baseHigh = pMax * (1 + gMax * (level - 1));
  let base;
  if (delta < 0) {
    base = Math.max(1, baseLow * (1 + delta / cap));
  } else if (delta < cap) {
    base = baseLow + (baseHigh - baseLow) * delta / cap;
  } else {
    base = clampAtCap
      ? baseHigh
      : baseHigh * (1 + OFFICIAL_CONSTANTS.MAX_POWER_GRAD_ATTACK * (delta - cap));
  }
  const jewelLimit = cap + 20 * jewel;
  const bonus = delta < 0
    ? pMin * (1 + delta / jewelLimit)
    : pMin + (pMax - pMin) * Math.min(1, delta / jewelLimit);
  return Math.floor(100 * (base + Math.max(0, bonus) * jewel * 0.02)) / 100;
}

/**
 * Official pure-INT buff potency calculation including skill level growth, soft tail, and jewel bonus.
 * Matches `hbr/mechanics.py:buff` exactly.
 */
export function calcBuffPotency({ pMin, pMax, gMin = 0, gMax = 0, level = 1, wis, cap, jewel = 0 }) {
  if (cap <= 0) throw new Error('Buff cap (diff_for_max) must be > 0');
  const scaledLow = pMin * (1 + gMin * (level - 1));
  const scaledHigh = pMax * (1 + gMax * (level - 1));
  const base = wis >= cap
    ? scaledHigh * (1 + (wis - cap) * OFFICIAL_CONSTANTS.MAX_POWER_GRAD_BUFF)
    : scaledLow + (scaledHigh - scaledLow) * wis / cap;
  const jewelBase = pMin + (pMax - pMin) * Math.min(1, wis / (cap + 60 * jewel));
  return base + jewelBase * 0.04 * jewel;
}

/**
 * Official upper-envelope enemy incoming damage estimate.
 * Matches `hbr/mechanics.py:incoming` exactly.
 */
export function calcIncomingDamage({
  con,
  spr,
  morale = 0,
  single = true,
  enemyPower,
  border,
  rate = 1,
  attackBuff = 0,
  mitigation = [],
  roll = 1.1,
  hitCount = 1,
}) {
  const defense = ((2 * con + spr) + (single ? 0 : (spr - con))) / 3 + OFFICIAL_CONSTANTS.MORALE_REF_PARAM_UP * morale;
  let power = enemyPower * (1 + 4 * Math.max(0, border - defense) / 1000);
  power *= rate * (1 + attackBuff) * roll;
  for (const m of mitigation) power *= m;
  return Math.ceil(power) + hitCount - 1;
}

/**
 * Official single-skill damage decay above 1,000,000,000 (1B).
 * Matches `battle_config.json` and `hbr/ex_damage.py:decay`.
 */
export function calcDamageDecay(total) {
  if (total <= OFFICIAL_CONSTANTS.DAMAGE_DECAY_THRESHOLD) return total;
  return Math.floor(
    OFFICIAL_CONSTANTS.DAMAGE_DECAY_PARAM_A
    - OFFICIAL_CONSTANTS.DAMAGE_DECAY_PARAM_B
    * Math.exp(-OFFICIAL_CONSTANTS.DAMAGE_DECAY_PARAM_C * total),
  );
}

/**
 * Debuffer potency scaling with strict floor enforcement below Enemy Border - StatDown.
 * Official debuffer weighting defaults to `(INT + LCK) / 2`.
 */
export function calcDebuffPotency({
  int,
  lck,
  border,
  statDown = 0,
  floor,
  ceil,
  cap = 150,
  jewel = 0,
  debuffEffectUp = 0,
  mode = 'debuffer',
}) {
  const weighted = calcWeightedStat({ int, lck }, mode);
  const threshold = border - statDown;
  let raw;
  let isFloor = false;
  if (weighted <= threshold) {
    raw = floor;
    isFloor = true;
  } else if (weighted >= threshold + cap) {
    raw = ceil;
  } else {
    raw = floor + (ceil - floor) * ((weighted - threshold) / cap);
  }
  const potency = raw * (1 + jewel * 0.02) * (1 + debuffEffectUp);
  return { weighted, threshold, isFloor, rawPotency: raw, potency };
}

/**
 * Unified official Ver. 6.14.0 damage calculation.
 *
 * Key aligned rules:
 * - `effectiveBorder = border - max(statDown, isCrit ? 50 : 0) - admiralBorderDown`
 * - `buffEffectUp` multiplies `skillAtkUp + elemAtkUp` (NOT field, mindsEye, servant, charge, transcendenceAtk, morale).
 * - `debuffEffectUp` multiplies ALL defense/fragile debuffs in `B_deb` (matches `hbr/ex_damage.py`).
 * - Single-skill damage above `1,000,000,000` is compressed via `calcDamageDecay` when `applyDecay !== false`.
 */
export function calcDamage({
  // Base potency (either provide precomputed basePotency OR curve inputs)
  basePotency,
  stat,
  border,
  statDown = 0,
  admiralBorderDown = 0,
  isCrit = true,
  pMin,
  pMax,
  cap,
  clampAtCap = false,

  // B_atk (unified additive attack bucket)
  skillAtkUp = 0,
  elemAtkUp = 0,
  field = 0,
  mindsEye = 0,
  servant = 0,
  charge = 0,
  transcendenceAtk = 0,
  gearHpDpAtk = 0, // equipment attack_hp / attack_dp bonus adds to B_atk
  otherAtk = 0,
  buffEffectUp = 0,

  // B_deb (unified additive defense-debuff bucket)
  defDown = 0,
  elemDefDown = 0,
  permDefDown = 0,
  dpDefDown = 0,
  fragile = 0,
  permFragile = 0,
  debuffEffectUp = 0,
  fragileAmp = true, // official hbr/ex_damage.py amplifies Fragile together with DefenseDown

  // Independent multiplicative buckets
  critDmgUp = 0,
  elemCritDmgUp = 0,
  funnel = [],
  physWeak = 0,
  elemWeak = 0,
  elemResistDown = 0,
  hpDpEff = 0, // skill multipliers.hp / multipliers.dp - 1
  drPercent = 100,
  odMult = 1.0,
  tokenMult = 1.0,
  applyDecay = true,
}) {
  const baseInfo = basePotency !== undefined
    ? { basePotency, zone: 'preset', effectiveBorder: null }
    : calcBasePotency({ stat, border, statDown, admiralBorderDown, isCrit, pMin, pMax, cap, clampAtCap });

  if (baseInfo.basePotency <= 1) {
    return {
      rawExpected: 1,
      expected: 1,
      min: 1,
      max: 1,
      decayed: false,
      buckets: { base: 1, bAtk: 1, bDeb: 1, crit: 1, funnel: 1, weak: 1, eff: 1, dr: 1, od: 1, token: 1 },
      baseInfo,
    };
  }

  const bBuffMult = 1 + buffEffectUp;
  const bAtk = 1
    + (skillAtkUp + elemAtkUp) * bBuffMult
    + field
    + mindsEye
    + servant
    + charge
    + transcendenceAtk
    + gearHpDpAtk
    + otherAtk;

  const bDebMult = 1 + debuffEffectUp;
  const fragileTotal = fragile + permFragile;
  const bDeb = 1
    + (defDown + elemDefDown + permDefDown + dpDefDown) * bDebMult
    + fragileTotal * (fragileAmp ? bDebMult : 1);

  const crit = isCrit ? (OFFICIAL_CONSTANTS.CRITICAL_DAMAGE_RATE + critDmgUp + elemCritDmgUp) : 1.0;

  let funnelBonus = 0;
  if (Array.isArray(funnel)) {
    funnelBonus = funnel.reduce((acc, v) => acc + v, 0);
  } else if (funnel && typeof funnel === 'object') {
    funnelBonus = (funnel.hits || 0) * (funnel.perHit || 0);
  }
  const funnelMult = 1 + funnelBonus;

  const weak = (1 + physWeak) * (1 + elemWeak + elemResistDown);
  const eff = 1 + hpDpEff;
  const dr = drPercent / 100;

  const rawExpected = baseInfo.basePotency * bAtk * bDeb * crit * funnelMult * weak * eff * dr * odMult * tokenMult;
  const expected = applyDecay ? calcDamageDecay(rawExpected) : rawExpected;
  const min = applyDecay ? calcDamageDecay(rawExpected * 0.9) : rawExpected * 0.9;
  const max = applyDecay ? calcDamageDecay(rawExpected * 1.1) : rawExpected * 1.1;

  return {
    rawExpected,
    expected,
    min,
    max,
    decayed: applyDecay && rawExpected > OFFICIAL_CONSTANTS.DAMAGE_DECAY_THRESHOLD,
    buckets: {
      base: baseInfo.basePotency,
      bAtk,
      bDeb,
      crit,
      funnel: funnelMult,
      weak,
      eff,
      dr,
      od: odMult,
      token: tokenMult,
    },
    baseInfo,
  };
}

/**
 * Destruction Rate gain formula (completely independent of damage dealt).
 */
export function calcDrGain({ skillDr, enemyDrRate = 0.05, drUp = 0, drResist = 0 }) {
  return skillDr * enemyDrRate * (1 + drUp) * (1 - drResist);
}

/**
 * Official Score Attack integer formula matching `hbr/score.py:Score.evaluate`.
 * Input `damage` is total credited damage executed inside a SINGLE action window (after decay).
 */
export function calcScoreAttackOfficial({
  mode = 'ex',
  base,
  turnFactorInt, // e.g. 19700 for ×1.97, 12300 for ×1.23
  grade = 0,     // e.g. 200 for ×3.00, 35 for ×1.35
  cap = 0,
  coefficient,
  norm = 1,
  damage = 0,
}) {
  let scaled = damage;
  const scale = mode === 'ex' ? 10000 : 1;
  if (cap && damage > cap) {
    if (mode === 'ex') {
      const logBase = norm * 2.7183 / 10000;
      if (logBase <= 1) throw new Error('Unsupported EX compression norm');
      scaled = cap * (Math.log((damage / cap) * logBase) / Math.log(logBase));
    } else {
      scaled = cap * (1 + Math.log(damage / cap));
    }
  }
  const bonus = Math.floor(scaled * coefficient / scale);
  const score = Math.floor((base + bonus) * turnFactorInt * (100 + grade) / 1_000_000);
  return { damage, bonus, base, grade, turnFactor: turnFactorInt / 10000, score };
}

/**
 * Quick generic Score Attack score estimator (backwards-compatible helper).
 */
export function calcScoreAttack({
  baseScore = 700000,
  noBreakBonus = 150000,
  maxTurnDamage = 0,
  damageBorder = 8708709,
  damageScoreAtBorder = 100000,
  decayScale = 0.28,
  turnMultiplier = 2.0,
  gradeMultiplier = 1.35,
}) {
  let damageBonus = 0;
  if (maxTurnDamage <= damageBorder) {
    damageBonus = damageBorder > 0 ? (maxTurnDamage / damageBorder) * damageScoreAtBorder : 0;
  } else {
    const ratio = maxTurnDamage / damageBorder;
    damageBonus = damageScoreAtBorder * (1 + decayScale * Math.log(ratio));
  }
  const subtotal = baseScore + noBreakBonus + damageBonus;
  const totalScore = Math.round(subtotal * turnMultiplier * gradeMultiplier);
  return { damageBonus: Math.round(damageBonus), subtotal: Math.round(subtotal), totalScore };
}

function runSelfTests() {
  console.log('=== HBR Unified Official Ver. 6.14.0 Calculator Self-Verification ===\n');

  // Test 1: Official Effective Border (max(statDown, 50) non-stacking) & cliff slope (delta/cap)
  const tezukaS = calcWeightedStat({ str: 655, dex: 531 }, 'std');
  const tezukaBase = calcBasePotency({ stat: tezukaS, border: 850, statDown: 100, isCrit: true, pMin: 2000, pMax: 10000, cap: 179 });
  assert.equal(tezukaS, 593);
  assert.equal(tezukaBase.effectiveBorder, 750); // 850 - max(100, 50) = 750
  assert.equal(tezukaBase.zone, 'cliff');
  // 2000 * (1 + (593-750)/179) = 245.81 (vs old cap/2 cliff -> 1)
  assert.ok(Math.abs(tezukaBase.basePotency - (2000 * (1 + (593 - 750) / 179))) < 1e-6);
  console.log(`[PASS] Test 1 (Official B_eff & Cliff): Tezuka S=${tezukaS}, B_eff=${tezukaBase.effectiveBorder} (non-stacking max(100,50)) -> base=${tezukaBase.basePotency.toFixed(1)}`);

  // Test 2: Physical × Elemental weakness multiplication, ResistDown stacking, & Funnel multiplier
  const multCheck = calcDamage({
    basePotency: 10000,
    isCrit: false,
    physWeak: 0.5,
    elemWeak: 1.5,
    elemResistDown: 0.45,
    funnel: { hits: 5, perHit: 0.25 },
  });
  assert.ok(Math.abs(multCheck.buckets.weak - (1.5 * 2.95)) < 1e-9);
  assert.ok(Math.abs(multCheck.buckets.funnel - 2.25) < 1e-9);
  console.log(`[PASS] Test 2 (Weakness + ResistDown & Funnel): weak=${multCheck.buckets.weak.toFixed(3)}×, funnel=${multCheck.buckets.funnel.toFixed(2)}×`);

  // Test 3: Official Debuffer weighting (INT + LCK) / 2 and floor clamp
  const floorTest = calcDebuffPotency({ int: 689, lck: 625, border: 850, statDown: 100, floor: 0.42, ceil: 0.65, cap: 150 });
  assert.equal(floorTest.weighted, 657);
  assert.equal(floorTest.isFloor, true);
  assert.equal(floorTest.potency, 0.42);
  console.log(`[PASS] Test 3 (Debuffer Floor): weighted=(689+625)/2=${floorTest.weighted} < ${floorTest.threshold} -> floor ${floorTest.potency * 100}%`);

  // Test 4: Destruction Rate gain (independent of damage dealt)
  const monakaDr = calcDrGain({ skillDr: 22.4, enemyDrRate: 0.05, drUp: 0, drResist: 0 });
  assert.ok(Math.abs(monakaDr - 1.12) < 1e-9);
  console.log(`[PASS] Test 4 (DR Gain): Monaka 0SP double-slash -> +${(monakaDr * 100).toFixed(1)}% DR`);

  // Test 5: Official buff/debuff amplification scope & 1B single-skill damage decay
  const d0 = calcDamage({
    basePotency: 10000, isCrit: true,
    skillAtkUp: 1.5, elemAtkUp: 1.4, field: 0.65, transcendenceAtk: 3.0,
    defDown: 0.3, elemDefDown: 0.45, fragile: 0.42, permFragile: 0.3,
    buffEffectUp: 0, debuffEffectUp: 0,
  });
  const d1 = calcDamage({
    basePotency: 10000, isCrit: true,
    skillAtkUp: 1.5, elemAtkUp: 1.4, field: 0.65, transcendenceAtk: 3.0,
    defDown: 0.3, elemDefDown: 0.45, fragile: 0.42, permFragile: 0.3,
    buffEffectUp: 0.2, debuffEffectUp: 0.2,
  });
  assert.ok(Math.abs((d1.buckets.bAtk - d0.buckets.bAtk) - ((1.5 + 1.4) * 0.2)) < 1e-9);
  assert.ok(Math.abs((d1.buckets.bDeb - d0.buckets.bDeb) - ((0.3 + 0.45 + 0.42 + 0.3) * 0.2)) < 1e-9);
  assert.equal(calcDamageDecay(1_000_000_000), 1_000_000_000);
  const dec = calcDamageDecay(2_000_000_000);
  assert.ok(dec < 2_000_000_000 && dec > 1_400_000_000);
  console.log(`[PASS] Test 5 (Official Amp Scope & 1B Decay): 2B raw -> ${dec.toLocaleString()} credited`);

  // Test 6: Official SA #108 Score Attack integer math (exact match with hbr-planner)
  // Using SA #108 EX Rule D T8 1.8M threshold dmg = 1,972,238,902 -> score 1,800,002
  const saEx = calcScoreAttackOfficial({
    mode: 'ex',
    base: 120000,
    turnFactorInt: 19700,
    grade: 200,
    cap: 1309309309,
    coefficient: 1,
    norm: 10000,
    damage: 1_972_238_902,
  });
  assert.equal(saEx.score, 1_800_002);
  console.log(`[PASS] Test 6 (Official Score Math): EX T8 1,972,238,902 -> exact ${saEx.score.toLocaleString()} pts`);

  console.log('\nAll 6 unified self-verification checks passed.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSelfTests();
}
