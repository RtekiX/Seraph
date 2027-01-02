import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildZhTwDictionary } from '../lib/zh-tw-dict.mjs';
import { normalizeRotation } from '../lib/rotation-normalizer.mjs';

const SAMPLE_ROSTER = {
  styles: [
    {
      id: 'style_156',
      gameLabel: 'NNanase04',
      character: '七瀨七海',
      styleName: '約定在晨曦的彼端',
      rarity: '紫SS',
      role: 'Admiral',
      elements: ['雷'],
      lb: 1,
      portrait: '/portraits/style_156.png',
      skills: [
        { label: 'NNanaseSkill03', name: '深藏的心意', jpName: '宿る想い', spCost: 8, passive: false },
        { label: 'NNanaseSkill52', name: '祈禱之花，託付風中', jpName: '祈りの花、風に託して', spCost: 7, passive: false },
      ],
    },
    {
      id: 'style_105',
      gameLabel: 'FMikoto04',
      character: '命吹雪',
      styleName: 'Frozen Moon, Melting Heart',
      rarity: '紫SS',
      role: 'Attacker',
      elements: ['雷'],
      lb: 3,
      portrait: '/portraits/style_105.png',
      stats: { str: 842, dex: 691, int: null, lck: null },
      skills: [
        { label: 'FMikotoSkill04', name: '補償', jpName: 'コンペンセーション', spCost: 5, passive: false },
        { label: 'FMikotoSkill52', name: '給你的禮物', jpName: 'プレゼント・フォー・ユー', spCost: 16, passive: false },
      ],
    },
    {
      id: 'style_112',
      gameLabel: 'AMizuhara07',
      character: '瑞原藍娜',
      styleName: '跳進閃閃發亮的夏天！',
      rarity: '紫SS',
      role: 'Debuffer',
      elements: ['雷'],
      lb: 2,
      portrait: '/portraits/style_112.png',
      skills: [
        { label: 'AMizuharaSkill54', name: '彩虹奇蹟滑水道', jpName: 'レインボーミラクルスライダー', spCost: 16, passive: false },
        { label: 'AMizuharaSkill06', name: '夏色嗨心', jpName: '夏色ハイテンション', spCost: 7, passive: false },
      ],
    },
    {
      id: 'style_007',
      gameLabel: 'RKayamori11',
      character: '茅森月歌',
      styleName: 'Glorious Blades',
      rarity: '紫SS',
      role: 'Admiral',
      elements: ['冰'],
      lb: 2,
      skills: [
        { label: 'RKayamoriSkill58', name: '勝利之弧', jpName: 'アーク・オブ・ヴィクトリア', spCost: 13, passive: false },
      ],
    },
    {
      id: 'style_sup_aoi',
      gameLabel: 'EAoi04',
      character: '蒼井繪梨花',
      styleName: '傳遞奇蹟',
      rarity: '金SS',
      role: 'Defender',
      elements: ['光'],
      lb: 4,
      portrait: '/portraits/style_035.png',
      skills: [],
    },
  ],
};

test('buildZhTwDictionary translates JP skills, shorthands, and gear codes without double replacement', () => {
  const dict = buildZhTwDictionary({ roster: SAMPLE_ROSTER });

  // Single-pass prevents double replacement on overlapping shorthands
  assert.equal(dict.localizeSkillText('夏色ハイテンション'), '夏色嗨心');
  assert.equal(dict.localizeSkillText('雷光の霹靂'), '霓裳羽衣舞‧霹靂');
  assert.equal(dict.localizeSkillText('コンペン #2 → プレゼント #2'), '補償 #2 → 給你的禮物 #2');
  assert.equal(dict.localizeSkillText('プロテクション (防御宝玉)'), '防護罩 (防御宝玉)');
  assert.equal(dict.localizeSkillText('Ark#2', { styleRef: 'style_007' }), '勝利之弧#2');
  assert.equal(dict.localizeSkillText('雷EX#3', { styleRef: 'style_105' }), '給你的禮物#3');

  // Equipment codes resolve offline via built-in fallback
  const b = dict.resolveGearCode('SBooster_0701');
  assert.equal(b.name, '絕對防禦');
  assert.equal(b.category, 'booster');

  const chips = dict.resolveGearCode('4× SChip_5002');
  assert.equal(chips.display, '4× 耐久晶片Ⅴ');

  const ear = dict.resolveGearCode('Acc.Earring006.F001(ブレイクピアス +15%DP)');
  assert.equal(ear.display, 'BREAK耳環 +15%DP');

  const charm = dict.resolveGearCode('Acc.Charm_Dimension.F001@18');
  assert.equal(charm.display, '力量高級吊飾 +18');
});

test('normalizeRotation adapts legacy rotations with borderNote, gearNotes, JP actions, and missing squadId', () => {
  const dict = buildZhTwDictionary({ roster: SAMPLE_ROSTER });
  const squads = {
    squads: [
      {
        id: 'sq_legacy',
        name: '舊雷隊',
        members: [
          { slot: 1, styleId: 'style_156', inheritedSkills: 'ノヴァエリミネーション(汎用EP7)', roleNote: '雷提督(LB1) · 支援EAoi04 · 全孔SPR+3 · 雷天-1SP/敌ATK-50/EP+5' },
          { slot: 2, styleId: 'style_105', inheritedSkills: '', roleNote: '主C(LB3) · 0DP破滅願望+70%攻，T8破盾' },
          { slot: 3, styleId: 'style_112', inheritedSkills: '海のギャング+(汎用)', roleNote: '减防(LB2) · まな板の鯉(雷减防-65.25%)' },
        ],
      },
    ],
  };

  const legacyRot = {
    id: 'rot_legacy_1',
    title: '測試存量軸',
    modeKey: 'score_attack',
    phases: [
      {
        phaseKey: 'p1',
        title: 'Phase 1',
        squadId: 'sq_legacy',
        borderNote: '规则 B 基础 Border = 900，经降维后有效 B_eff = 800。【关键属性要求】① 命吹雪 LB3 (主C)：战中 STR 840 / DEX 674（0 潜能已稳破稳杀）；② 瑞原藍娜 LB2 (减防)：(INT+LCK)/2 低于 B_eff=800，按最低下限验算通过；③ 【进阶潜能提示】若想冲规则 C 需 +25 STR/DEX。',
        gearNotes: [
          '重要机制纠正：吹雪需站七海前面',
          '七瀨七海(LB1) · 支援 EAoi04 · SBooster_0701 + 4× SChip_5002 + Acc.Ring007_Thunder_aa_6 · 全孔 SPR+3 · 技能：祈りの花 / 宿る想い / ノヴァエリミネーション(通用EP7)',
          '命吹雪 LB3：力量戒指+力量芯片+爆破耳环，目标 力 ≥ 852 / 灵巧 ≥ 696',
        ],
        rows: [
          {
            turn: 'T1',
            slot1: { styleId: 'style_156', char: '七瀨七海', action: '宿る想い', cost: '7SP', note: '' },
            slot2: { styleId: 'style_112', char: '瑞原藍娜', action: '夏色ハイテンション', cost: '6SP', target: '命吹雪', note: '' },
            slot3: { styleId: 'style_105', char: '命吹雪', action: 'プレゼント・フォー・ユー', cost: '15SP', note: '' },
          },
        ],
      },
      {
        // Phase with deleted/missing squadId must still populate loadouts from rows!
        phaseKey: 'p2_orphan',
        title: 'Phase 2 Orphan Squad',
        squadId: 'squad_does_not_exist',
        borderNote: '',
        gearNotes: [],
        rows: [
          {
            turn: 'T1',
            slot1: { styleId: 'style_007', char: '茅森月歌', action: 'Ark#1', cost: '12SP', note: '' },
            slot2: null,
            slot3: null,
          },
        ],
      },
    ],
  };

  const norm = normalizeRotation(legacyRot, { roster: SAMPLE_ROSTER, squads, dict });
  const p1 = norm.phases[0];
  assert.equal(p1._view.panelRequirements.baseBorder, 900);
  assert.equal(p1._view.panelRequirements.effectiveBorder, 800);
  assert.equal(p1._view.panelRequirements.items.length, 2);
  assert.equal(p1._view.panelRequirements.upgradeHints.length, 1);

  // Structured gearNote + roleNote cleanly separated into 角色作用 vs 配装要求
  const nanami = p1._view.loadouts[0];
  assert.equal(nanami.styleName, '約定在晨曦的彼端');
  assert.equal(nanami.roleTag, '雷提督');
  assert.ok(nanami.roleSummary.some((r) => r.includes('雷天-1SP')));
  assert.ok(!nanami.roleSummary.some((r) => r.includes('EAoi04') || r.includes('全孔')));
  assert.equal(nanami.support.character, '蒼井繪梨花');
  assert.equal(nanami.support.styleName, '傳遞奇蹟');
  assert.equal(nanami.sockets, '全孔 精神+3');
  assert.ok(nanami.equipment.some((e) => e.name === '絕對防禦'));
  assert.ok(nanami.equipment.some((e) => e.display === '4× 耐久晶片Ⅴ'));
  assert.ok(nanami.skills.some((s) => s.name === '祈禱之花，託付風中'));
  assert.ok(nanami.skills.some((s) => s.name.includes('新星肅清')));
  assert.ok(p1._view.loadouts[2].roleSummary.some((r) => r.includes('俎上鯉魚')));
  assert.equal(p1._view.panelRequirements.items[0].requirement, '战中 力量 840 / 靈巧 674');
  assert.equal(p1._view.panelRequirements.items[1].requirement, '(智力+運氣)/2 低于 有效Border=800');

  // Prose gearNote parsed for Fubuki
  const fubuki = p1._view.loadouts[1];
  assert.ok(fubuki.equipment.some((e) => e.name === '力量戒指'));
  assert.ok(fubuki.equipment.some((e) => e.name === '力量晶片'));

  // Non-member gearNote preserved in generalGearNotes
  assert.equal(p1._view.generalGearNotes.length, 1);

  // Row actions localized to Traditional Chinese with zero kana
  assert.equal(p1.rows[0].slot1.action, '深藏的心意');
  assert.equal(p1.rows[0].slot2.action, '夏色嗨心');
  assert.equal(p1.rows[0].slot3.action, '給你的禮物');
  assert.equal(p1.rows[0].slot3.styleName, 'Frozen Moon, Melting Heart');

  // Orphan squadId fallback discovered member from rows and localized style-specific shorthand
  const p2 = norm.phases[1];
  assert.equal(p2._view.loadouts.length, 1);
  assert.equal(p2._view.loadouts[0].character, '茅森月歌');
  assert.equal(p2._view.loadouts[0].styleName, 'Glorious Blades');
  assert.equal(p2.rows[0].slot1.action, '勝利之弧#1');
});

test('normalizeRotation adapts incremental structured rotations cleanly', () => {
  const dict = buildZhTwDictionary({ roster: SAMPLE_ROSTER });
  const incRot = {
    id: 'rot_inc_1',
    title: '增量結構化行動軸',
    modeKey: 'score_attack',
    phases: [
      {
        phaseKey: 'p1',
        title: 'EX #109',
        panelRequirements: {
          baseBorder: 950,
          effectiveBorder: 850,
          borderFormula: '基礎 950 - Hacking 100 = 850',
          items: [
            { styleId: 'style_105', roleTag: '主C', requirement: 'STR 880 / DEX 710', status: 'pass', detail: '穩殺' },
          ],
          upgradeHints: ['衝規則 D 需 +50 STR'],
        },
        loadouts: [
          {
            slot: 1,
            styleId: 'style_105',
            support: 'EAoi04',
            sockets: '全孔 STR+3',
            statReq: 'STR 880 / DEX 710',
            equipment: {
              booster: 'SBooster_0702',
              chips: ['4× SChip_5004'],
              accessories: ['Acc.Ring007_Thunder_aa_6', 'Acc.Earring006.F001'],
            },
            skills: [{ label: 'FMikotoSkill52', name: '給你的禮物' }, '防護罩'],
            passives: ['冥想'],
          },
        ],
        rows: [
          {
            turn: 'T1',
            slot1: { styleId: 'style_105', skillLabel: 'FMikotoSkill52', char: '命吹雪', action: 'FMikotoSkill52', cost: '15SP' },
            slot2: null,
            slot3: null,
          },
        ],
      },
    ],
  };

  const norm = normalizeRotation(incRot, { roster: SAMPLE_ROSTER, squads: { squads: [] }, dict });
  const v = norm.phases[0]._view;
  assert.equal(v.panelRequirements.source, 'structured');
  assert.equal(v.panelRequirements.effectiveBorder, 850);
  assert.equal(v.panelRequirements.items[0].character, '命吹雪');
  assert.equal(v.loadouts[0].support.styleName, '傳遞奇蹟');
  assert.equal(v.loadouts[0].equipment.length, 4);
  assert.equal(v.loadouts[0].equipment[0].name, '全能者');
  assert.equal(norm.phases[0].rows[0].slot1.action, '給你的禮物');
});

test('public/index.html removes standalone squads tab while preserving 3 core tabs', () => {
  const html = fs.readFileSync(path.join(process.cwd(), 'public', 'index.html'), 'utf8');
  assert.equal(html.includes('data-tab="squads"'), false);
  assert.equal(html.includes('id="panel-squads"'), false);
  assert.equal(html.includes('data-tab="rotations"'), true);
  assert.equal(html.includes('data-tab="battles"'), true);
  assert.equal(html.includes('data-tab="roster"'), true);
  assert.equal(html.includes('id="modal-squads"'), true);
});

test('rotation viewer removes checkbox clutter and wires long-image PNG export & 6-col loadout matrix', () => {
  const html = fs.readFileSync(path.join(process.cwd(), 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(process.cwd(), 'public', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(process.cwd(), 'public', 'styles.css'), 'utf8');
  const exportJs = fs.readFileSync(path.join(process.cwd(), 'public', 'rot-export.js'), 'utf8');
  assert.equal(html.includes('id="btn-reset-rot-checks"'), false);
  assert.equal(html.includes('id="btn-export-rot-png"'), true);
  assert.equal(html.includes('src="/rot-export.js"'), true);
  assert.equal(appJs.includes('rot-chk'), false);
  assert.equal(appJs.includes('chk-cell'), false);
  assert.equal(appJs.includes('SeraphRotExport.exportRotationPng'), true);
  assert.equal(appJs.includes('kit-matrix'), true);
  assert.equal(appJs.includes('data-loadout-mode="single"'), true);
  assert.equal(css.includes('.kit-matrix'), true);
  assert.equal(exportJs.includes('exportRotationPng'), true);
});

test('normalizeRotation parses Zh-TW prose and pipe gearNotes into structured equipment slots and support', () => {
  const dict = buildZhTwDictionary({ roster: SAMPLE_ROSTER });
  const rot = {
    id: 'rot_zh_prose_test',
    title: '繁中配裝解析測試',
    modeKey: 'score_attack',
    phases: [
      {
        phaseKey: 'main',
        title: 'Main',
        gearNotes: [
          '七瀨七海（支援蒼井繪梨花【傳遞奇蹟】）：增幅器巨匠＋人工晶片（力量）×4、進攻耳環（力量+9）、雷擊手環（力量+9）、火套的古代項鍊（力量+9，起始SP+3）、光明戒指（力量55／靈巧42／精神10，力量+9）、戰魂獅子 Lv.5（力量+9）；技能帶祈禱之花、深藏的心意（繼承）、防護罩＋被動防禦增強。',
          '命吹雪【末日要幹嘛？】｜支援：茅森月歌【夜間巡航護送者】｜推進器：絕對防禦｜晶片：耐久晶片Ⅴ×4｜戒指：光輝戒指（力量+55）｜飾品開孔：全 15 孔鑲嵌力量 +3｜技能（5 格）：給你的禮物、防護罩（寶玉技）、空、普通攻擊',
        ],
        rows: [
          {
            turn: 'T1',
            slot1: { styleId: 'style_156', char: '七瀨七海', action: '普通攻擊', cost: '0SP' },
            slot2: { styleId: 'style_105', char: '命吹雪', action: '給你的禮物', cost: '15SP' },
            slot3: null,
          },
        ],
      },
    ],
  };

  const norm = normalizeRotation(rot, { roster: SAMPLE_ROSTER, squads: { squads: [] }, dict });
  const [nanami, fubuki] = norm.phases[0]._view.loadouts;

  assert.equal(nanami.support?.character, '蒼井繪梨花');
  assert.equal(nanami.support?.styleName, '傳遞奇蹟');
  assert.equal(nanami.equipment.find((e) => e.category === 'booster')?.name, '巨匠');
  assert.equal(nanami.equipment.find((e) => e.category === 'chip')?.count, 4);
  assert.equal(nanami.equipment.find((e) => e.category === 'ring')?.extra, '力量+9');
  assert.equal(nanami.equipment.find((e) => e.category === 'soul')?.name, '獅子 Lv.5');
  assert.ok(nanami.passives.includes('防禦增強'));
  assert.ok(!nanami.skills.some((s) => s.name === '普通攻擊'));

  assert.equal(fubuki.support?.character, '茅森月歌');
  assert.equal(fubuki.sockets, '全 15 孔鑲嵌力量 +3');
  assert.equal(fubuki.equipment.find((e) => e.category === 'booster')?.name, '絕對防禦');
  assert.ok(!fubuki.skills.some((s) => s.name === '空' || s.name === '普通攻擊'));
});
