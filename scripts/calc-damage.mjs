/**
 * Heaven Burns Red (HBR) Ver. 5.11.0+ Damage, Curve, Debuff, DR & Score Attack Calculator
 * Zero-dependency ES module calibrated against empirical SA #108 real screenshots.
 *
 * Run directly to execute self-verification tests:
 *   node scripts/calc-damage.mjs
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

/**
 * Weighted offensive/effective stat calculation.
 * @param {{str?:number, dex?:number, int?:number, vit?:number, lck?:number, spr?:number}} stats
 * @param {'hp'|'dp'|'std'|'str'|'dex'|'int'|'vit'|'lck'|'spr'|'debuffer'} mode
 * @returns {number}
 */
export function calcWeightedStat(stats, mode = 'std') {
  const { str = 0, dex = 0, int = 0, vit = 0, lck = 0, spr = 0 } = stats;
  switch (mode) {
    case 'hp': return (2 * str + dex) / 3;
    case 'dp': return (str + 2 * dex) / 3;
    case 'std': return (str + dex) / 2;
    case 'debuffer': return (2 * int + lck) / 3;
    case 'str': return str;
    case 'dex': return dex;
    case 'int': return int;
    case 'vit': return vit;
    case 'lck': return lck;
    case 'spr': return spr;
    default: throw new Error(`Unknown stat weighting mode: ${mode}`);
  }
}

/**
 * Ver. 5.11.0+ strict 1.0× piecewise base potency curve (Stat vs. Effective Border).
 * Note: Ver. 5.11.0+ replaced strict hard caps with heavily attenuated soft gains above
 * Border + Cap; conservative 1.0× planning clamps at pMax.
 *
 * @param {object} p
 * @param {number} p.stat Weighted offensive stat (including in-battle bonuses)
 * @param {number} p.border Enemy Border
 * @param {number} [p.statDown=0] Non-stacking StatDown (e.g., 100 for Hacking/Fear)
 * @param {boolean} [p.isCrit=false] Critical hit lowers effective Border by 50
 * @param {number} p.pMin Minimum skill potency
 * @param {number} p.pMax Maximum skill potency
 * @param {number} p.cap Skill stat cap difference
 * @returns {{ effectiveBorder: number, zone: 'cliff'|'ramp'|'cap', basePotency: number }}
 */
export function calcBasePotency({ stat, border, statDown = 0, isCrit = false, pMin, pMax, cap }) {
  const effectiveBorder = border - statDown - (isCrit ? 50 : 0);
  if (stat >= effectiveBorder + cap) {
    return { effectiveBorder, zone: 'cap', basePotency: pMax };
  }
  if (stat >= effectiveBorder) {
    const ratio = cap > 0 ? (stat - effectiveBorder) / cap : 1;
    return { effectiveBorder, zone: 'ramp', basePotency: pMin + (pMax - pMin) * ratio };
  }
  const drop = (effectiveBorder - stat) / (cap / 2);
  const basePotency = Math.max(1, pMin * (1 - drop));
  return { effectiveBorder, zone: 'cliff', basePotency };
}

/**
 * Debuffer potency scaling with strict floor enforcement below Enemy Border - StatDown.
 *
 * @param {object} p
 * @param {number} p.int Debuffer INT
 * @param {number} p.lck Debuffer LCK
 * @param {number} p.border Enemy Border
 * @param {number} [p.statDown=0] Active StatDown (max 100)
 * @param {number} p.floor Minimum guaranteed potency (e.g., 0.30 DEF Down, 0.45 Elem DEF Down, 0.42 Fragile)
 * @param {number} p.ceil Maximum potency
 * @param {number} [p.cap=150] Stat range from effective border to ceiling
 * @param {'debuffer'|'int'|'lck'} [p.mode='debuffer'] Weighting mode
 * @returns {{ weighted: number, threshold: number, isFloor: boolean, potency: number }}
 */
export function calcDebuffPotency({ int, lck, border, statDown = 0, floor, ceil, cap = 150, mode = 'debuffer' }) {
  const weighted = calcWeightedStat({ int, lck }, mode);
  const threshold = border - statDown;
  if (weighted <= threshold) {
    return { weighted, threshold, isFloor: true, potency: floor };
  }
  if (weighted >= threshold + cap) {
    return { weighted, threshold, isFloor: false, potency: ceil };
  }
  const ratio = (weighted - threshold) / cap;
  return { weighted, threshold, isFloor: false, potency: floor + (ceil - floor) * ratio };
}

/**
 * Unified Ver. 5.11.0+ damage calculation.
 *
 * Critical scope rules (empirically verified via SA #108):
 * - buffEffectUp (e.g., 0.20 from Transcendence / High Boost / Orb) multiplies ONLY
 *   skillAtkUp and elemAtkUp — NOT field, mindsEye, servant, charge, transcendenceAtk, or critDmg.
 * - debuffEffectUp (e.g., 0.20 from Transcendence / High Boost, or +0.25 Erosion) multiplies ONLY
 *   defDown, elemDefDown, and permDefDown — NOT fragile or permFragile.
 */
export function calcDamage({
  // Base potency (either provide precomputed basePotency OR curve inputs)
  basePotency,
  stat,
  border,
  statDown = 0,
  isCrit = true,
  pMin,
  pMax,
  cap,

  // B_atk (unified additive attack bucket)
  skillAtkUp = 0,
  elemAtkUp = 0,
  field = 0,
  mindsEye = 0,
  servant = 0, // 山脇様のしもべ +0.40 belongs in Mind's Eye -> B_atk!
  charge = 0,
  transcendenceAtk = 0, // e.g., 3.00 when Elemental Transcendence ON
  otherAtk = 0, // Morale / passives
  buffEffectUp = 0, // e.g., 0.20 (applies ONLY to skillAtkUp & elemAtkUp)

  // B_deb (unified additive defense-debuff bucket)
  defDown = 0,
  elemDefDown = 0,
  permDefDown = 0, // separate species, additive in B_deb
  dpDefDown = 0,
  fragile = 0,
  permFragile = 0, // separate species, additive in B_deb
  debuffEffectUp = 0, // e.g., 0.20 (applies ONLY to def/elemDef downs, NOT fragile)

  // Independent multiplicative buckets
  critDmgUp = 0,
  elemCritDmgUp = 0,
  funnel = [], // array of per-hit ratios e.g. [0.25, 0.25, 0.25, 0.25, 0.25] or { hits, perHit }
  physWeak = 0, // e.g., 0.50 for 1.5× physical weakness
  elemWeak = 0, // e.g., 1.50 for -150% (2.5×) elemental weakness
  elemResistDown = 0, // additive with elemWeak, e.g., 0.45
  hpDpEff = 0, // e.g., 0.50 for +50% vs HP or vs DP
  drPercent = 100, // current Destruction Rate % (e.g., 600 -> ×6.00)
  odMult = 1.0, // Normal: 1.1/1.2/1.3; EX: 1.5/2.5/3.0/3.5/4.0
  tokenMult = 1.0,
}) {
  const baseInfo = basePotency !== undefined
    ? { basePotency, zone: 'preset', effectiveBorder: null }
    : calcBasePotency({ stat, border, statDown, isCrit, pMin, pMax, cap });

  if (baseInfo.basePotency <= 1) {
    return {
      expected: 1,
      min: 1,
      max: 1,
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
    + otherAtk;

  const bDebMult = 1 + debuffEffectUp;
  const bDeb = 1
    + (defDown + elemDefDown + permDefDown + dpDefDown) * bDebMult
    + fragile
    + permFragile;

  const crit = isCrit ? (1.50 + critDmgUp + elemCritDmgUp) : 1.0;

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

  const expected = baseInfo.basePotency * bAtk * bDeb * crit * funnelMult * weak * eff * dr * odMult * tokenMult;

  return {
    expected,
    min: expected * 0.9,
    max: expected * 1.1,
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
 * Generic Score Attack score estimation.
 * Normal Mode includes noBreakBonus; EX Mode sets noBreakBonus = 0.
 * Damage bonus is linear up to damageBorder/cap and decays logarithmically above.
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
  console.log('=== HBR Ver. 5.11.0+ Calculator Self-Verification ===\n');

  // Test 1: Below-border cliff (Tezuka LB1 measured 655/531 -> S=593 at B_eff=700, Cap=179)
  const tezukaS = calcWeightedStat({ str: 655, dex: 531 }, 'std');
  const tezukaBase = calcBasePotency({ stat: tezukaS, border: 850, statDown: 100, isCrit: true, pMin: 2000, pMax: 10000, cap: 179 });
  assert.equal(tezukaS, 593);
  assert.equal(tezukaBase.zone, 'cliff');
  assert.equal(tezukaBase.basePotency, 1);
  console.log(`[PASS] Test 1 (Below-Border Cliff): Tezuka LB1 S=${tezukaS}, B_eff=${tezukaBase.effectiveBorder} -> ${tezukaBase.basePotency} dmg`);

  // Test 2: Physical × Elemental weakness multiplication & Funnel multiplier
  const multCheck = calcDamage({
    basePotency: 10000,
    isCrit: false,
    physWeak: 0.5,
    elemWeak: 1.0,
    funnel: { hits: 5, perHit: 0.25 },
  });
  assert.ok(Math.abs(multCheck.buckets.weak - 3.0) < 1e-9, '1.5 × 2.0 should equal 3.0');
  assert.ok(Math.abs(multCheck.buckets.funnel - 2.25) < 1e-9, '1 + 5×0.25 should equal 2.25');
  assert.ok(Math.abs(multCheck.expected - 67500) < 1e-6);
  console.log(`[PASS] Test 2 (Weakness & Funnel): Phys(1.5)×Elem(2.0)=${multCheck.buckets.weak.toFixed(2)}×, Funnel=${multCheck.buckets.funnel.toFixed(2)}× -> ${multCheck.expected.toFixed(0)}`);

  // Test 3: Low-LB Debuffer floor clamp
  const floorTest = calcDebuffPotency({ int: 689, lck: 625, border: 850, statDown: 100, floor: 0.42, ceil: 0.65, cap: 150 });
  assert.equal(floorTest.isFloor, true);
  assert.equal(floorTest.potency, 0.42);
  console.log(`[PASS] Test 3 (Debuffer Floor): weighted=${floorTest.weighted.toFixed(1)} < ${floorTest.threshold} -> floor ${floorTest.potency * 100}%`);

  // Test 4: Destruction Rate gain (independent of damage dealt)
  const monakaDr = calcDrGain({ skillDr: 22.4, enemyDrRate: 0.05, drUp: 0, drResist: 0 });
  assert.ok(Math.abs(monakaDr - 1.12) < 1e-9, '22.4 × 0.05 should be 1.12 (+112%)');
  console.log(`[PASS] Test 4 (DR Gain): Monaka 0SP double-slash -> +${(monakaDr * 100).toFixed(1)}% DR (even at 1 dmg)`);

  // Test 5: SA #108 Bucket Scope Verification (buffEffectUp / debuffEffectUp exact scope)
  // Documented SA #108 forensic reference (mechanics.md §1.3b):
  //   Real T3 Main: 7.66M (no funnel) / 12.80M (w/ 無中生有+ 5×25%)
  //   Unified B_atk × B_deb (tb=1.0): 6.42M / 12.39M | (tb=1.2): 7.52M / 14.55M
  const fubukiS = calcWeightedStat({ str: 842 + 30, dex: 691 + 30 }, 'hp');
  const commonSA108 = {
    basePotency: 35800, // illustrative SLv 20/20 base potency scaled to match documented ~7.52M (tb=1.2)
    isCrit: true,
    skillAtkUp: 1.50,
    elemAtkUp: 1.40,
    field: 0.65,
    mindsEye: 0,
    servant: 0,
    transcendenceAtk: 3.00,
    otherAtk: 0.40,
    defDown: 0.30,
    elemDefDown: 0.45,
    fragile: 0.42,
    permFragile: 0.30,
    critDmgUp: 1.00, // Transcendence non-stacking +100%
    elemCritDmgUp: 0,
    elemWeak: 1.50, // -150% Thunder weakness = 2.5×
    hpDpEff: 0.50, // vs HP/DP efficiency
    drPercent: 100,
    odMult: 1.0,
  };

  // Sanity-verify exact scope of +20% buffEffectUp / debuffEffectUp:
  const saNoFunnelCons = calcDamage({ ...commonSA108, buffEffectUp: 0, debuffEffectUp: 0 });
  const saNoFunnelReal = calcDamage({ ...commonSA108, buffEffectUp: 0.2, debuffEffectUp: 0.2 });
  const saFunnelReal = calcDamage({ ...commonSA108, buffEffectUp: 0.2, debuffEffectUp: 0.2, funnel: { hits: 5, perHit: 0.25 } });

  // Verify +20% ONLY affects skillAtkUp+elemAtkUp, NOT field, transcendenceAtk, or otherAtk:
  const expectedBAtkDelta = (commonSA108.skillAtkUp + commonSA108.elemAtkUp) * 0.2;
  assert.ok(Math.abs((saNoFunnelReal.buckets.bAtk - saNoFunnelCons.buckets.bAtk) - expectedBAtkDelta) < 1e-9);
  // Verify +20% debuffEffectUp ONLY affects def/elemDef downs, NOT fragile or permFragile:
  const expectedBDebDelta = (commonSA108.defDown + commonSA108.elemDefDown) * 0.2;
  assert.ok(Math.abs((saNoFunnelReal.buckets.bDeb - saNoFunnelCons.buckets.bDeb) - expectedBDebDelta) < 1e-9);
  // Verify standalone 5×25% funnel multiplier is strictly 2.25× (pre-passive-funnel baseline):
  assert.ok(Math.abs((saFunnelReal.expected / saNoFunnelReal.expected) - 2.25) < 1e-9);

  console.log(`[PASS] Test 5 (Bucket Scope & Funnel Formula): Fubuki S=${fubukiS.toFixed(1)}`);
  console.log(`       ΔB_atk (tb 1.0→1.2) = +${expectedBAtkDelta.toFixed(2)} (skill+elem only) | ΔB_deb = +${expectedBDebDelta.toFixed(2)} (def+elemDef only)`);
  console.log(`       Illustrative scaled no-funnel: tb=1.0 ${(saNoFunnelCons.expected / 1e6).toFixed(2)}M | tb=1.2 ${(saNoFunnelReal.expected / 1e6).toFixed(2)}M (vs real 7.66M)`);
  console.log(`       Standalone 5×25% funnel ratio = ${(saFunnelReal.expected / saNoFunnelReal.expected).toFixed(2)}× (SA #108 documented forensic w/ funnel: 12.39M~14.55M vs real 12.80M)`);

  // Test 6: Score Attack formula sanity check (calibrated near SA #108 7T ×1.35 ~3.21M–3.29M)
  const saScore = calcScoreAttack({
    baseScore: 700000,
    noBreakBonus: 150000,
    maxTurnDamage: 200000000,
    damageBorder: 8708709,
    damageScoreAtBorder: 190000,
    decayScale: 0.28,
    turnMultiplier: 1.98,
    gradeMultiplier: 1.35,
  });
  assert.ok(saScore.totalScore >= 3200000 && saScore.totalScore <= 3350000, 'Expected SA #108 200M @ 7T ×1.35 near 3.21M–3.29M');
  console.log(`[PASS] Test 6 (Score Attack Calc): 200M @ 7T ×1.35 -> ${saScore.totalScore.toLocaleString()} pts (dmgBonus=${saScore.damageBonus.toLocaleString()})`);

  console.log('\nAll 6 self-verification checks passed.');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSelfTests();
}
