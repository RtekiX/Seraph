// Shared roster stat estimation & level-cap recalculation logic
// Uses official master gameLabel identifiers (no personal sequential IDs).

export const CALIBRATION_NOTE =
  'Calibrated from official Status Growth archetypes (STR_VIT / DEX_LCK / INT_SPR); optional measured panels in data/roster.json take precedence.';

// Initial SS1 styles eligible for the 3rd-Anniv +10% All Stats ability at LB4
export const SS1_GAME_LABELS = new Set([
  'AKanzaki03', 'AMizuhara03', 'BIYamawaki03', 'CMatsuoka03', 'CSkopovskaya03', 'CSugahara03',
  'EAoi03', 'FMikoto03', 'HOgasawara03', 'IMinase03', 'INatsume04', 'IRedmayne03',
  'IcOhshima03', 'KAsakura03', 'KHiiragi03', 'KMaruyama03', 'LShanhua03', 'MAikawa03',
  'MKiryu03', 'MNikaido04', 'MSatsuki03', 'MTenne03', 'MTsukishiro03', 'MYanagi03',
  'MiOhshima03', 'MiOhshima06', 'MuOhshima03', 'NiOhshima03', 'RKayamori04', 'RMurohushi07',
  'SHiguchi04', 'SKura03', 'SMinase03', 'SSakuraba03', 'TKunimi03', 'TTojo03',
  'VBalakrishnan05', 'YBungo03', 'YIzumi04', 'YShirakawa03', 'YoOhshima05',
]);

export const TEMPLATES = {
  STR_VIT: { str: [0.70, 39], vit: [0.60, 39], int: [0.50, 35], dex: [0.40, 35], spr: [0.55, 37], lck: [0.55, 37] },
  DEX_LCK: { str: [0.40, 35], vit: [0.55, 37], int: [0.55, 37], dex: [0.70, 39], spr: [0.50, 35], lck: [0.60, 39] },
  INT_SPR: { str: [0.55, 37], vit: [0.40, 35], int: [0.70, 39], dex: [0.55, 37], spr: [0.60, 39], lck: [0.50, 35] },
};

// Style growth template overrides confirmed from official master data
export const OVERRIDE_TMPL_BY_LABEL = {
  AMizuhara07: 'INT_SPR',
  MSatsuki07: 'INT_SPR',
  MTenne08: 'INT_SPR',
};

export function getTemplateKey(s) {
  if (s.growthTemplate && TEMPLATES[s.growthTemplate]) return s.growthTemplate;
  if (s.gameLabel && OVERRIDE_TMPL_BY_LABEL[s.gameLabel]) return OVERRIDE_TMPL_BY_LABEL[s.gameLabel];
  if (s.role === 'Attacker' || s.role === 'Blaster') return 'STR_VIT';
  if (s.role === 'Breaker' || s.role === 'Debuffer') return 'DEX_LCK';
  return 'INT_SPR';
}

/**
 * Recalculates estimatedStats (shared levelCap, ss1Lb4Bonus, and baseline maxed stats)
 * for all styles, or only styles belonging to characters in `targetCharacters`.
 * Does NOT modify user-recorded `stats` or `notes`.
 * Returns the array of updated style objects.
 */
export function recalculateRosterStats(styles, targetCharacters = null) {
  const filterSet = targetCharacters
    ? (targetCharacters instanceof Set ? targetCharacters : new Set(targetCharacters))
    : null;
  const affectedStyles = [];
  const eq = 140; // Baseline accessory/chip bonus; focused carries can reach +40~+55 higher on primary stat

  for (const s of styles) {
    if (filterSet && !filterSet.has(s.character)) continue;

    let charStyles = styles.filter((x) => x.character === s.character && x.owned !== false);
    if (!charStyles.length) charStyles = [s];

    const maxLB = Math.max(...charStyles.map((x) => Number(x.lb ?? 0)));
    const ss1Lb4Bonus = charStyles.some(
      (x) => (x.isSs1 === true || (x.gameLabel && SS1_GAME_LABELS.has(x.gameLabel))) && Number(x.lb) === 4,
    );
    const levelCap = 140 + 10 * maxLB;
    const base = 80 + levelCap;
    const mult = (1 + 0.10 * Number(s.lb ?? 0)) * (ss1Lb4Bonus ? 1.10 : 1.00);
    const tmplKey = getTemplateKey(s);
    const tmpl = TEMPLATES[tmplKey];

    s.estimatedStats = {
      levelCap,
      ss1Lb4Bonus,
      template: tmplKey,
      str: Math.round(base * (1 + tmpl.str[0]) * mult + tmpl.str[1] + eq),
      dex: Math.round(base * (1 + tmpl.dex[0]) * mult + tmpl.dex[1] + eq),
      int: Math.round(base * (1 + tmpl.int[0]) * mult + tmpl.int[1] + eq),
      lck: Math.round(base * (1 + tmpl.lck[0]) * mult + tmpl.lck[1] + eq),
      vit: Math.round(base * (1 + tmpl.vit[0]) * mult + tmpl.vit[1] + eq),
      spr: Math.round(base * (1 + tmpl.spr[0]) * mult + tmpl.spr[1] + eq),
      note: '满级+均衡均值装(+140)估算；主C专精戒指/芯片可在主属性额外+40~+55',
    };
    affectedStyles.push(s);
  }

  return affectedStyles;
}
