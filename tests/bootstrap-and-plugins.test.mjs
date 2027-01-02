import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PluginManager } from '../lib/plugin-manager.mjs';
import {
  exportToHbrAccount,
  mapRosterToMaster,
  syncBattlesFromMaster,
} from '../plugins/hbr-planner/mapper.mjs';
import { syncBattleModeFromMaster } from '../lib/master-sync.mjs';
import { recalculateRosterStats } from '../scripts/roster-estimator.mjs';
import {
  calcBuffPotency,
  calcDamageDecay,
  calcEffectiveBorder,
  calcIncomingDamage,
  calcScoreAttackOfficial,
  calcSkillPower,
} from '../scripts/calc-damage.mjs';

function makeTempDir(prefix = 'seraph-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('PluginManager discovers plugins and degrades gracefully when disabled or unconfigured', async () => {
  const tmp = makeTempDir();
  const rootDir = path.resolve(process.cwd());
  const configPath = path.join(tmp, 'plugins.local.json');
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const pm = new PluginManager({
    rootDir,
    configPath,
    host: {
      DATA_DIR: dataDir,
      FILES: {
        roster: path.join(dataDir, 'roster.json'),
        account: path.join(dataDir, 'account.json'),
        squads: path.join(dataDir, 'squads.json'),
        battles: path.join(dataDir, 'battles.json'),
        rotations: path.join(dataDir, 'rotations.json'),
      },
      readJson: (p) => JSON.parse(fs.readFileSync(p, 'utf8')),
      writeJsonAtomic: (p, d) => fs.writeFileSync(p, JSON.stringify(d, null, 2)),
    },
  });

  const ids = await pm.discover();
  assert.ok(ids.includes('hbr-planner'));

  // Default disabled
  let info = await pm.getPluginInfo('hbr-planner');
  assert.equal(info.health.status, 'disabled');
  const blocked = await pm.handleRoute('hbr-planner', 'POST', '/score', { body: {} });
  assert.equal(blocked.status, 409);

  // Enabled with nonexistent repoPath -> needs_setup, no crash
  pm.updateConfig('hbr-planner', {
    enabled: true,
    repoPath: path.join(tmp, 'does-not-exist'),
  });
  info = await pm.getPluginInfo('hbr-planner');
  assert.equal(info.health.status, 'needs_setup');
  const hints = await pm.collectPromptHints();
  assert.equal(hints.length, 0);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('mapRosterToMaster matches TC/SC variants and exportToHbrAccount merges non-destructively', () => {
  const stylesJson = [
    {
      label: 'RKayamori01',
      chara_label: 'RKayamori',
      chara: '茅森月歌',
      name: '閃光のサーキットバースト',
      team: '31A',
      tier: 'SS',
      role: 'Attacker',
      elements: ['Fire'],
    },
    {
      label: 'YBungo03',
      chara_label: 'YBungo',
      chara: '豊後弥生',
      name: '悪の軍団進軍開始でゲス！',
      team: '31C',
      tier: 'SS',
      role: 'Attacker',
      elements: ['Dark'],
    },
  ];
  const zhTwJson = {
    character: {
      lastname: { RKayamori: '茅森', YBungo: '豐後' },
      firstname: { RKayamori: '月歌', YBungo: '彌生' },
    },
    card: {
      name: {
        RKayamori01: '閃光的賽道爆發',
        YBungo03: '邪惡軍團進軍開始！',
      },
    },
  };
  const roster = {
    styles: [
      {
        id: 'style_a',
        squad: '31A',
        character: '茅森月歌',
        rarity: '紫SS',
        role: 'Attacker',
        elements: ['火'],
        styleName: '闪光的赛道爆发',
        level: '84/84',
        lb: 2,
        owned: true,
        masterUnlocked: true,
      },
      {
        id: 'style_b',
        squad: '31C',
        character: '丰后弥生',
        rarity: '紫SS',
        role: 'Attacker',
        elements: ['闇'],
        styleName: '悪の軍団進軍開始でゲス！',
        level: '89/89',
        lb: 4,
        owned: true,
        masterUnlocked: false,
      },
    ],
  };

  const mapRes = mapRosterToMaster(roster, stylesJson, zhTwJson);
  assert.equal(mapRes.newlyMapped, 2);
  assert.equal(roster.styles[0].gameLabel, 'RKayamori01');
  assert.equal(roster.styles[1].gameLabel, 'YBungo03');

  const existingAccount = {
    characters: { YBungo: { level: 190, reincarnation: 3, title_rank: 10 } },
    styles: { YBungo03: { owned: true, breakthrough: 2, blossomed: true, latent_nodes: { str: 10 } } },
    skill_state: {},
    orb_activation: { 'YBungo|OrbTest': true },
    squad_sync: { '30G': 2 },
    equipment: { ring: [{ item_id: 'Acc.Ring.Test', quantity: 1, rolls: [], options: [] }] },
  };
  const seraphAccount = { squadSyncLevels: { '31C': 200, '30G': 0 } };
  const stylesByLabel = new Map(stylesJson.map((s) => [s.label, s]));

  const exported = exportToHbrAccount(roster, seraphAccount, existingAccount, stylesByLabel);
  assert.equal(exported.account.styles.YBungo03.breakthrough, 4);
  assert.equal(exported.account.styles.YBungo03.blossomed, true);
  assert.deepEqual(exported.account.styles.YBungo03.latent_nodes, { str: 10 });
  assert.equal(exported.account.characters.YBungo.level, 190); // preserved higher level
  assert.equal(exported.account.characters.YBungo.reincarnation, 3);
  assert.equal(exported.account.skill_state['YBungo|master'], false);
  assert.equal(exported.account.skill_state['RKayamori|master'], true);
  assert.equal(exported.account.squad_sync['31C'], 3);
  assert.equal(exported.account.squad_sync['30G'], 2); // preserved
  assert.deepEqual(exported.account.orb_activation, { 'YBungo|OrbTest': true });
  assert.equal(exported.account.equipment.ring.length, 1);
  // Ensure strict hbr-planner top-level keys only
  assert.deepEqual(
    Object.keys(exported.account).sort(),
    ['characters', 'equipment', 'orb_activation', 'skill_state', 'squad_sync', 'styles'],
  );
});

test('syncBattlesFromMaster updates score_attack while leaving anachronies_ex and encounter untouched', () => {
  const tmp = makeTempDir();
  fs.writeFileSync(path.join(tmp, 'score_attack.json'), JSON.stringify([{
    label: 'scoreAttack999',
    name: 'Test Boss SA',
    in_date: '2026-12-01T00:00:00+09:00',
    out_date: '2027-02-01T00:00:00+09:00',
    highscore: [{ loop: 0, score: 2800000 }],
    rules: [{ type: 'HpUp', arg: 200, grade: 35, desc: 'HP+200%', in_date: '2026-12-01T00:00:00+09:00', out_date: '2027-02-01T00:00:00+09:00' }],
    battles: [{ d: 40, b: ['enemy_test'], dl: [20000000], hl: [200000000], rbl: [800], bn: [{ n: 'TestEnemy', d: [5, 300], r: [['Dark', -150]] }] }],
    ex: {
      od_desc: 'test od',
      highscore: [{ loop: 0, score: 1800000 }],
      rules: [{ type: 'RefParamUp', arg: 100, grade: 85, in_date: '2026-12-01T00:00:00+09:00', out_date: '2027-02-01T00:00:00+09:00' }],
      battle: { b: ['enemy_test'], dl: [70000000], hl: [1400000000], rbl: [800], bn: [{ n: 'TestEnemy', d: [5, 600], r: [['Dark', -150]] }] },
    },
  }]));
  fs.writeFileSync(path.join(tmp, 'enemy_test.json'), JSON.stringify({
    label: 'enemy_test',
    name: 'TestEnemy',
    skills: [
      { id: 1, label: 'atk1', name: 'Power Slash', target_type: 'Single', parts: [{ skill_type: 'AttackSkill' }] },
      { id: 2, label: 'buff1', name: 'Power Noise', target_type: 'Self', parts: [{ skill_type: 'AttackUp' }] },
    ],
    pattern: { dp: { p: [{ order: 1, skill_list: [2, 1] }] } },
  }));

  const battles = {
    schemaVersion: 1,
    modes: {
      score_attack: { modeKey: 'score_attack', label: '积分挑战', current: null, lastSyncedAt: null },
      astrarium: { modeKey: 'astrarium', label: '恒星战', current: null, lastSyncedAt: null },
      anachronies_ex: { modeKey: 'anachronies_ex', label: '异时层 EX', current: { id: 'keep_me' }, lastSyncedAt: '2026-12-01' },
      encounter: { modeKey: 'encounter', label: '遭遇战', current: { id: 'keep_me_2' }, lastSyncedAt: '2026-12-02' },
    },
  };

  const out = syncBattlesFromMaster(battles, tmp, { eventNumber: 999, atIso: '2027-01-01T14:00:00+09:00' });
  assert.equal(out.battles.modes.score_attack.current.id, 'sa_999');
  assert.equal(out.battles.modes.score_attack.current.difficulties.length, 2);
  assert.deepEqual(out.battles.modes.score_attack.current.enemies[0].normalStats, {
    dp: 20000000,
    hp: 200000000,
    border: 800,
    maxDr: '300%',
  });
  assert.match(out.battles.modes.score_attack.current.enemies[0].pattern, /T1 Power Noise/);
  assert.equal(out.battles.modes.anachronies_ex.current.id, 'keep_me');
  assert.equal(out.battles.modes.encounter.current.id, 'keep_me_2');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('mapRosterToMaster disambiguates by tier and enriches zhTW character, card, alias, and skills', () => {
  const stylesJson = [
    {
      label: 'YoOhshima04',
      chara_label: 'YoOhshima',
      chara: '大島四ツ葉',
      name: 'ぐうたらパジャマナイト',
      team: '31E',
      tier: 'SS',
      role: 'Buffer',
      elements: ['Light'],
      skills: [{ label: 'YoSk01', name: 'おやすみ', sp_cost: 6, use_count: [3, 4], passive: false }],
    },
    {
      label: 'YoOhshima07',
      chara_label: 'YoOhshima',
      chara: '大島四ツ葉',
      name: 'まったりトコナツフロート',
      team: '31E',
      tier: 'SSR',
      role: 'Buffer',
      elements: ['Light'],
      skills: [{ label: 'YoSk02', name: 'フロート', sp_cost: 8, use_count: [4, 5], passive: false }],
    },
  ];
  const zhTwJson = {
    character: { lastname: { YoOhshima: '大島' }, firstname: { YoOhshima: '四葉草' } },
    card: { name: { YoOhshima04: '慵懶睡衣之夜', YoOhshima07: '慢悠悠永夏浮游樂' } },
    skill: { name: { YoSk01: '晚安' } },
  };
  const roster = {
    styles: [
      { id: 's1', squad: '31E', character: '大島四葉', rarity: '金SS', role: 'Buffer', elements: ['光'], styleName: '光四叶', lb: 2, owned: true },
    ],
  };

  const res = mapRosterToMaster(roster, stylesJson, zhTwJson, { enrichZhTw: true });
  assert.equal(res.newlyMapped, 1);
  assert.equal(res.ambiguousCount, 0);
  assert.equal(roster.styles[0].gameLabel, 'YoOhshima04');
  assert.equal(roster.styles[0].character, '大島四葉草');
  assert.equal(roster.styles[0].styleName, '慵懶睡衣之夜');
  assert.equal(roster.styles[0].alias, '光四叶');
  assert.equal(roster.styles[0].skills[0].name, '晚安');
});

test('syncBattleModeFromMaster parses all 4 modes offline from injected loader', async () => {
  const fixtures = {
    'https://master.hbr.quest/v1/score_attack.json': [{
      label: 'scoreAttack108',
      in_date: '2026-12-25T00:00:00Z',
      out_date: '2027-01-10T00:00:00Z',
      highscore: [{ loop: 0, score: 2600000 }],
      rules: [{ type: 'HpUp', desc: 'HP+200%', grade: 35, in_date: '2026-12-25T00:00:00Z', out_date: '2027-01-10T00:00:00Z' }],
      battles: [{ d: 40, b: ['e1'], dl: [20], hl: [200], rbl: [800], bn: [{ n: 'Boss1', d: [5, 300], r: [['Dark', -150]] }] }],
      ex: { highscore: [{ loop: 0, score: 1800000 }], rules: [{ type: 'RefParamUp', arg: 50, grade: 40, in_date: '2026-12-25T00:00:00Z', out_date: '2027-01-10T00:00:00Z' }], battle: { b: ['e1'], dl: [70], hl: [1400], rbl: [800], bn: [{ n: 'Boss1', d: [5, 600], r: [['Dark', -150]] }] } },
    }],
    'https://master.hbr.quest/v1/dimension_battle.json': [{
      label: 'dimension_017', in_date: '2026-11-27T00:00:00Z', out_date: '2027-01-31T00:00:00Z',
      central: [{ d: 1, dn: 'C', b: ['e1'], dl: [10], hl: [100], rbl: [275], bn: [{ n: 'DimBoss', d: [5, 999], r: [['Fire', -300]] }] }],
      ex_mode: [], satellites: [],
    }],
    'https://master.hbr.quest/v1/battles.json': [{
      label: 'Ex_MC03_Test', in_date: '2026-08-21T00:00:00Z', next: '', enemies: ['Ex_Test'],
    }],
    'https://master.hbr.quest/v1/enemies/Ex_Test.json': {
      label: 'Ex_Test', name: 'ExTestBoss',
      base_param: { dp: 100, hp: 1000, param_border: 900, d_rate: 10, max_d_rate: 999 },
      resistances: { element: { dark: -500 } },
    },
    'https://master.hbr.quest/v1/enemies/e1.json': {
      label: 'e1',
      name: 'Boss1',
      skills: [{ id: 10, label: 'ray', name: 'Extinction Ray', target_type: 'All', parts: [{ skill_type: 'AttackSkill' }] }],
      pattern: { dp: { p: [{ order: 1, skill_list: [10] }] } },
    },
    'https://master.hbr.quest/v1/wave_battle.json': [{
      label: 'WaveBattle0009', name: 'Wave#9', in_date: '2026-12-01T00:00:00Z', out_date: '2027-02-01T00:00:00Z',
      highscore: [{ score: 135000 }], totalscore: [{ score: 300000 }], elements: ['Ice', 'Light'], rules: [],
    }],
    'https://master.hbr.quest/v1/zhTW.json': {},
  };
  const mockFetch = async (url) => ({
    ok: Boolean(fixtures[url]),
    status: fixtures[url] ? 200 : 404,
    json: async () => fixtures[url],
  });
  const base = {
    modes: {
      score_attack: { label: '积分挑战', current: null },
      astrarium: { label: '恒星战', current: null },
      anachronies_ex: { label: '异时层 EX', current: null },
      encounter: { label: '遭遇战', current: null },
    },
  };
  for (const mode of ['score_attack', 'astrarium', 'anachronies_ex', 'encounter']) {
    const out = await syncBattleModeFromMaster(base, mode, { fetchImpl: mockFetch, atIso: '2027-01-01T12:00:00Z' });
    assert.ok(out.mode.current.id);
    assert.equal(out.mode.current.source, 'master-api');
    if (mode === 'score_attack') {
      assert.equal(typeof out.mode.current.enemies[0].exStats.dp, 'number');
      assert.match(out.mode.current.enemies[0].pattern, /Extinction Ray/);
    }
  }
});

test('hbr-planner /setup enforces license acceptance and refuses target inside Seraph root', async () => {
  const tmp = makeTempDir();
  const rootDir = path.resolve(process.cwd());
  const pm = new PluginManager({
    rootDir,
    configPath: path.join(tmp, 'plugins.local.json'),
    host: {
      DATA_DIR: tmp,
      FILES: {},
      readJson: () => ({}),
      writeJsonAtomic: () => {},
    },
  });
  await pm.discover();

  const denied = await pm.handleRoute('hbr-planner', 'POST', '/setup', {
    body: { acceptLicense: false },
  });
  assert.equal(denied.status, 400);

  const inside = await pm.handleRoute('hbr-planner', 'POST', '/setup', {
    body: { acceptLicense: true, repoPath: path.join(rootDir, 'vendor', 'hbr-planner') },
  });
  assert.equal(inside.status, 400);
  assert.match(inside.payload.error, /之外/);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('recalculateRosterStats uses official gameLabel for SS1 bonus and growth overrides', () => {
  const styles = [
    { id: 's1', character: '蒼井繪梨花', gameLabel: 'EAoi03', role: 'Defender', lb: 4, owned: true },
    { id: 's2', character: '蒼井繪梨花', gameLabel: 'EAoi05', role: 'Defender', lb: 0, owned: true },
    { id: 's3', character: '瑞原藍娜', gameLabel: 'AMizuhara07', role: 'Debuffer', lb: 2, owned: true },
  ];
  recalculateRosterStats(styles);
  assert.equal(styles[0].estimatedStats.ss1Lb4Bonus, true);
  assert.equal(styles[1].estimatedStats.ss1Lb4Bonus, true);
  assert.equal(styles[1].estimatedStats.levelCap, 180);
  assert.equal(styles[2].estimatedStats.template, 'INT_SPR');
});

test('hbr-planner new routes enforce validation and path-traversal safety', async () => {
  const tmp = makeTempDir();
  const rootDir = path.resolve(process.cwd());
  const fakeRepo = path.join(tmp, 'fake-hbr');
  fs.mkdirSync(path.join(fakeRepo, 'hbr'), { recursive: true });
  fs.mkdirSync(path.join(fakeRepo, 'local', 'jp-108'), { recursive: true });
  fs.writeFileSync(path.join(fakeRepo, 'hbr', '__main__.py'), '# stub\n');
  fs.writeFileSync(path.join(fakeRepo, 'local', 'jp-108', 'styles.json'), '[]');
  fs.writeFileSync(path.join(fakeRepo, 'local', 'jp-108', 'skills.json'), '[]');
  fs.writeFileSync(path.join(fakeRepo, 'local', 'jp-108', 'score_attack.json'), '[]');
  const fakeAcc = path.join(fakeRepo, 'local', 'seraph-account.json');
  fs.writeFileSync(fakeAcc, JSON.stringify({ styles: {} }));
  const outsideHtml = path.join(tmp, 'outside.html');
  fs.writeFileSync(outsideHtml, '<html>keep</html>');

  const pm = new PluginManager({
    rootDir,
    configPath: path.join(tmp, 'plugins.local.json'),
    host: { DATA_DIR: tmp, FILES: {}, readJson: () => ({}), writeJsonAtomic: () => {} },
  });
  await pm.discover();
  pm.updateConfig('hbr-planner', {
    enabled: true,
    repoPath: fakeRepo,
    dataDir: 'local/jp-108',
    accountFile: 'local/seraph-account.json',
  });

  // Invalid mechanics op -> 400
  const badMech = await pm.handleRoute('hbr-planner', 'POST', '/mechanics', {
    body: { op: 'not_a_real_op' },
  });
  assert.equal(badMech.status, 400);

  // Workbench path traversal / outside local/ -> 400 and does NOT delete outside file
  const badWb = await pm.handleRoute('hbr-planner', 'POST', '/workbench', {
    body: { out: outsideHtml, overwrite: true },
  });
  assert.equal(badWb.status, 400);
  assert.equal(fs.existsSync(outsideHtml), true);

  // solve-ex / verify-ex missing required fields -> 400
  const badSolve = await pm.handleRoute('hbr-planner', 'POST', '/solve-ex', { body: {} });
  assert.equal(badSolve.status, 400);
  const badVerify = await pm.handleRoute('hbr-planner', 'POST', '/verify-ex', {
    body: { event: 108, at: '2027-01-01T14:00+09:00' },
  });
  assert.equal(badVerify.status, 400);

  // panel missing styleId -> 400
  const badPanel = await pm.handleRoute('hbr-planner', 'POST', '/panel', { body: {} });
  assert.equal(badPanel.status, 400);

  // loadout-check missing target -> 400
  const badLoadout = await pm.handleRoute('hbr-planner', 'POST', '/loadout-check', { body: {} });
  assert.equal(badLoadout.status, 400);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('hbr-planner direct Python bridges match calc-damage.mjs end-to-end when installed locally', async (t) => {
  const rootDir = path.resolve(process.cwd());
  const localCfgPath = path.join(rootDir, 'plugins.local.json');
  const defaultRepo = path.resolve(rootDir, '..', 'hbr-planner');
  if (!fs.existsSync(path.join(defaultRepo, 'hbr', '__main__.py')) || !fs.existsSync(path.join(defaultRepo, 'local', 'jp-108', 'battle_config.json'))) {
    t.skip('external hbr-planner repo or local/jp-108 not present');
    return;
  }

  const cfg = fs.existsSync(localCfgPath)
    ? (JSON.parse(fs.readFileSync(localCfgPath, 'utf8'))['hbr-planner'] || {})
    : { enabled: true, repoPath: '../hbr-planner', dataDir: 'local/jp-108', accountFile: 'local/seraph-account.json' };
  const tmp = makeTempDir();
  const pm = new PluginManager({
    rootDir,
    configPath: path.join(tmp, 'plugins.local.json'),
    host: { DATA_DIR: tmp, FILES: {}, readJson: () => ({}), writeJsonAtomic: () => {} },
  });
  await pm.discover();
  pm.updateConfig('hbr-planner', { ...cfg, enabled: true });

  const batchRes = await pm.handleRoute('hbr-planner', 'POST', '/mechanics', {
    body: {
      op: 'batch',
      items: [
        {
          op: 'skill_power',
          params: {
            part: { power: [5842.5, 11685], growth: [0.05, 0.05], diff_for_max: 146 },
            level: 10, stat: 780, jewel: 3, border: 850,
          },
        },
        {
          op: 'buff',
          params: {
            part: { power: [1.5, 1.8], growth: [0.02, 0.02], diff_for_max: 216, parameters: { wis: 1 } },
            level: 10, wis: 500, jewel: 2,
          },
        },
        {
          op: 'incoming',
          params: {
            con: 600, spr: 550, morale: 5, single: true, enemy_power: 3000, border: 1000,
            rate: 1.2, attack_buff: 0.3, mitigation: [0.5], roll: 1.1, hit_count: 3,
          },
        },
        { op: 'decay', params: { total: 2_000_000_000 } },
        { op: 'hit_points', params: { base: 100, landed: 5, native: 5, drive: [0.2, 0.5, 1, 5], support: 0 } },
        { op: 'effective_cost', params: { base_sp: 12, reduction: 1 } },
      ],
    },
  });
  assert.equal(batchRes.status, 200, JSON.stringify(batchRes.payload));
  const [spRes, buffRes, incRes, decRes, odRes, costRes] = batchRes.payload.result.results;
  assert.equal(spRes.value, calcSkillPower({ pMin: 5842.5, pMax: 11685, gMin: 0.05, gMax: 0.05, level: 10, stat: 780, border: 850, cap: 146, jewel: 3 }));
  assert.ok(Math.abs(buffRes.value - calcBuffPotency({ pMin: 1.5, pMax: 1.8, gMin: 0.02, gMax: 0.02, level: 10, wis: 500, cap: 216, jewel: 2 })) < 1e-12);
  assert.equal(incRes.value, calcIncomingDamage({ con: 600, spr: 550, morale: 5, single: true, enemyPower: 3000, border: 1000, rate: 1.2, attackBuff: 0.3, mitigation: [0.5], roll: 1.1, hitCount: 3 }));
  assert.equal(decRes.credited, calcDamageDecay(2_000_000_000));
  assert.equal(odRes.value, 750);
  assert.equal(costRes.value, 11);

  if (fs.existsSync(path.join(defaultRepo, 'local', 'seraph-account.json'))) {
    const loadoutRes = await pm.handleRoute('hbr-planner', 'POST', '/loadout-check', {
      body: { styleId: 'YBungo03' },
    });
    assert.equal(loadoutRes.status, 200, JSON.stringify(loadoutRes.payload));
    assert.equal(loadoutRes.payload.result.style, 'YBungo03');
    assert.ok(loadoutRes.payload.result.slots >= 3);

    const warm1 = await pm.handleRoute('hbr-planner', 'POST', '/warmup', { body: { force: true } });
    assert.equal(warm1.status, 200, JSON.stringify(warm1.payload));
    assert.equal(warm1.payload.result.rebuilt, true);
    assert.ok(warm1.payload.result.meta.unique_active_skill_types >= 50);
    assert.ok(warm1.payload.result.meta.unique_passive_skill_types >= 20);
    assert.ok(fs.existsSync(warm1.payload.result.md_path));

    const warm2 = await pm.handleRoute('hbr-planner', 'POST', '/warmup', { body: { force: false } });
    assert.equal(warm2.status, 200, JSON.stringify(warm2.payload));
    assert.equal(warm2.payload.result.cached, true);

    const scoutRes = await pm.handleRoute('hbr-planner', 'POST', '/scout', {
      body: {
        event: 108,
        mode: 'ex',
        at: '2027-01-01T14:00+09:00',
        rule: 'D',
        targets: [1600000, 1800000],
      },
    });
    assert.equal(scoutRes.status, 200, JSON.stringify(scoutRes.payload));
    assert.equal(scoutRes.payload.result.warmup.cached, true);
    assert.deepEqual(scoutRes.payload.result.weak_elements, ['Dark', 'Light', 'Thunder']);
    assert.equal(scoutRes.payload.result.enemy_border, 1000);
    assert.ok(scoutRes.payload.result.turn_curve.length >= 6);
    assert.ok(scoutRes.payload.result.top_carries.length > 0);
    assert.ok(scoutRes.payload.result.high_dr_skills.length > 0);
    assert.equal(scoutRes.payload.result.coverage_audit.zero_silent_drops, true);
    assert.ok(scoutRes.payload.result.mechanics_by_family.debuffs_and_dr.active.BreakDownTurnUp?.length > 0);
    assert.ok(scoutRes.payload.result.mechanics_by_family.buffs_and_multipliers.active.Zone?.length > 0);
    assert.ok(scoutRes.payload.result.mechanics_by_family.buffs_and_multipliers.active.MindEye?.length > 0);
    assert.ok(scoutRes.payload.result.mechanics_by_family.defense_sustain_control.active.RemoveBuff?.length > 0);

    const scoutNormal = await pm.handleRoute('hbr-planner', 'POST', '/scout', {
      body: {
        event: 108,
        mode: 'normal',
        at: '2027-01-01T14:00+09:00',
        rule: 'C',
      },
    });
    assert.equal(scoutNormal.status, 200, JSON.stringify(scoutNormal.payload));
    assert.equal(scoutNormal.payload.result.enemy_border, 800);
    assert.equal(scoutNormal.payload.result.enemies[0].effective_border, 800);
    assert.equal(scoutNormal.payload.result.enemies[0].has_e_shield, false);

    const auditBad = await pm.handleRoute('hbr-planner', 'POST', '/audit', { body: {} });
    assert.equal(auditBad.status, 400);
  }

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('unified calc-damage.mjs formulas match official Ver. 6.14.0 / hbr-planner reference values', () => {
  assert.equal(calcEffectiveBorder({ border: 1000, statDown: 100, isCrit: true }), 900);
  assert.equal(calcEffectiveBorder({ border: 1000, statDown: 100, isCrit: true, admiralBorderDown: 50 }), 850);
  assert.equal(calcSkillPower({ pMin: 5842.5, pMax: 11685, gMin: 0.05, gMax: 0.05, level: 10, stat: 900, border: 850, cap: 146, jewel: 3 }), 11808.5);
  assert.equal(calcSkillPower({ pMin: 5842.5, pMax: 11685, gMin: 0.05, gMax: 0.05, level: 10, stat: 780, border: 850, cap: 146, jewel: 3 }), 4641.31);
  assert.equal(calcSkillPower({ pMin: 5842.5, pMax: 11685, gMin: 0.05, gMax: 0.05, level: 10, stat: 1050, border: 850, cap: 146, jewel: 3 }), 19921.47);
  assert.ok(Math.abs(calcBuffPotency({ pMin: 1.5, pMax: 1.8, gMin: 0.02, gMax: 0.02, level: 10, wis: 180, cap: 216, jewel: 2 }) - 2.197857142857143) < 1e-9);
  assert.ok(Math.abs(calcBuffPotency({ pMin: 1.5, pMax: 1.8, gMin: 0.02, gMax: 0.02, level: 10, wis: 500, cap: 216, jewel: 2 }) - 2.3886432) < 1e-9);
  assert.equal(calcIncomingDamage({ con: 600, spr: 550, morale: 5, single: true, enemyPower: 3000, border: 1000, rate: 1.2, attackBuff: 0.3, mitigation: [0.5], roll: 1.1, hitCount: 3 }), 6609);
  assert.equal(calcDamageDecay(2_000_000_000), 1_503_414_696);
  const scoreRes = calcScoreAttackOfficial({
    mode: 'ex', base: 120000, turnFactorInt: 19700, grade: 200, cap: 1309309309, coefficient: 1, norm: 10000, damage: 1_972_238_902,
  });
  assert.equal(scoreRes.score, 1_800_002);
});
