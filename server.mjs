import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recalculateRosterStats } from './scripts/roster-estimator.mjs';
import { PluginManager } from './lib/plugin-manager.mjs';
import { syncBattleModeFromMaster } from './lib/master-sync.mjs';
import { buildZhTwDictionary } from './lib/zh-tw-dict.mjs';
import { normalizeRotationsData } from './lib/rotation-normalizer.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3131);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = process.env.SERAPH_DATA_DIR ? path.resolve(process.env.SERAPH_DATA_DIR) : path.join(__dirname, 'data');
const EXAMPLES_DIR = path.join(__dirname, 'examples');
const PUBLIC_DIR = path.join(__dirname, 'public');

const FILES = {
  roster: path.join(DATA_DIR, 'roster.json'),
  account: path.join(DATA_DIR, 'account.json'),
  squads: path.join(DATA_DIR, 'squads.json'),
  battles: path.join(DATA_DIR, 'battles.json'),
  rotations: path.join(DATA_DIR, 'rotations.json'),
};

const VALID_MODES = new Set(['score_attack', 'astrarium', 'anachronies_ex', 'encounter']);

export function ensureDataFiles(dataDir = DATA_DIR, examplesDir = EXAMPLES_DIR) {
  fs.mkdirSync(dataDir, { recursive: true });
  const map = [
    ['roster.json', 'roster.example.json', { schemaVersion: 1, updatedAt: new Date().toISOString(), styles: [] }],
    ['account.json', 'account.example.json', { schemaVersion: 1, updatedAt: new Date().toISOString(), server: 'TW/JP', totalCombatPower: 0, startingSpBonus: 3, squadSyncLevels: {}, notes: '' }],
    ['squads.json', 'squads.example.json', { schemaVersion: 1, updatedAt: new Date().toISOString(), squads: [] }],
    ['battles.json', 'battles.example.json', { schemaVersion: 1, modes: {} }],
    ['rotations.json', 'rotations.example.json', { schemaVersion: 1, updatedAt: new Date().toISOString(), rotations: [] }],
  ];
  const created = [];
  for (const [targetName, exampleName, fallback] of map) {
    const targetPath = path.join(dataDir, targetName);
    if (fs.existsSync(targetPath)) continue;
    const examplePath = path.join(examplesDir, exampleName);
    if (fs.existsSync(examplePath)) {
      fs.copyFileSync(examplePath, targetPath);
    } else {
      fs.writeFileSync(targetPath, JSON.stringify(fallback, null, 2), 'utf8');
    }
    created.push(targetName);
  }
  return created;
}

ensureDataFiles();

const pluginManager = new PluginManager({
  rootDir: __dirname,
  host: { DATA_DIR, FILES, readJson, writeJsonAtomic },
});

let cachedDictKey = '';
let cachedDict = null;

async function getZhTwDictionary(roster) {
  let masterDir = '';
  try {
    const hbrInfo = await pluginManager.getPluginInfo('hbr-planner');
    masterDir = hbrInfo?.health?.meta?.dataDir || '';
  } catch { /* ignore */ }
  const key = `${masterDir}|${roster?.updatedAt || ''}|${(roster?.styles || []).length}`;
  if (cachedDict && cachedDictKey === key) return cachedDict;
  cachedDict = buildZhTwDictionary({
    masterDirs: masterDir ? [masterDir] : [],
    roster,
  });
  cachedDictKey = key;
  return cachedDict;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function readRotations() {
  if (!fs.existsSync(FILES.rotations)) {
    const empty = { schemaVersion: 1, updatedAt: new Date().toISOString(), rotations: [] };
    writeJsonAtomic(FILES.rotations, empty);
    return empty;
  }
  const data = readJson(FILES.rotations);
  if (!Array.isArray(data.rotations)) data.rotations = [];
  return data;
}

const sseClients = new Set();
const pendingChangedFiles = new Set();
let watchDebounceTimer = null;

function broadcastSse(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

function startDataWatcher() {
  try {
    if (!fs.existsSync(DATA_DIR)) return;
    fs.watch(DATA_DIR, (_eventType, filename) => {
      if (!filename || filename.endsWith('.tmp') || !filename.endsWith('.json')) return;
      pendingChangedFiles.add(filename);
      clearTimeout(watchDebounceTimer);
      watchDebounceTimer = setTimeout(() => {
        const files = [...pendingChangedFiles];
        pendingChangedFiles.clear();
        broadcastSse('data-changed', { files, ts: Date.now() });
      }, 250);
    });
  } catch (err) {
    console.error('[Data Watch Error]', err.message);
  }
}

setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': ping\n\n');
    } catch {
      sseClients.delete(res);
    }
  }
}, 25000).unref();

function writeJsonAtomic(filePath, data) {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function getAgyConfig() {
  const address = process.env.ANTIGRAVITY_LS_ADDRESS || '';
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || '';
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID || '';
  return {
    connected: Boolean(address && csrfToken),
    address,
    csrfToken,
    projectId,
  };
}

async function callAgyService(method, payload) {
  const cfg = getAgyConfig();
  if (!cfg.connected) {
    return { ok: false, reason: 'standalone' };
  }
  const url = `http://${cfg.address}/product.v1.ConversationService/${method}`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': cfg.csrfToken,
      },
      body: JSON.stringify(payload),
    });
    const text = await resp.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    if (!resp.ok) {
      return { ok: false, reason: `HTTP ${resp.status}: ${text.slice(0, 300)}` };
    }
    return { ok: true, data: json };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, rel);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(fullPath).pipe(res);
}

function buildSyncPrompt(modeKey, modeObj) {
  const modeHints = {
    score_attack: '直达 https://hbr.quest/scoreattack ，只抓取「最新一期」积分挑战的普通模式（Lv.40 及规则 A-D）与 EX Mode（规则 E-H）Boss 数据、弱点、DP/HP/Border、破坏率、分数线与行动轴。',
    astrarium: '直达 https://hbr.quest/dimensionbattle ，只抓取「最新一期」恒星掃戦線的 Astral Battle 主 Boss（含 Lv.X / EX Lv.5 / EX Lv.10 等）与卫星战弱点、DP/HP/Border、关键机制与行动轴。',
    anachronies_ex: '直达 https://hbr.quest/battles/Ex_?en&s=in_date&desc&p=1（如需确认当期复刻可顺带查 https://hbr.quest/schedule ），只抓取「最新一期 / 当前开放」异时层 EX 的 Boss 弱点、DP/HP/Border、双队需求与行动轴。',
    encounter: '直达 https://hbr.quest/wavebattle ，只抓取「最新一期」セラフ遭遇戦演習的 Boss 与各波次数值、弱点、Border、OD 率、积分线与行动轴。',
  };

  const battlesPath = FILES.battles.replace(/\\/g, '/');
  return [
    `请帮我从 hbr.quest 低频同步【${modeObj.label}（${modeObj.enLabel}）】的最新一期战斗信息，并直接更新到本地缓存文件：`,
    `- 目标文件：${battlesPath}`,
    `- 更新节点：modes.${modeKey}`,
    `- 抓取范围（只访问这 1 个模式直达页，绝不批量扫全站，降低对对方服务器压力）：${modeHints[modeKey]}`,
    '',
    '⚠️ 浏览器抓取关键说明（请原样传给 browser 子代理）：',
    '- 必须使用 browser 的 `script` 动作（`page.evaluate(...)`）在 SPA 页面渲染完成（`document.body.innerText.trim().length > 100`）后直接读取 DOM 文本与链接；',
    '- 禁止调用 `read_file` 去读取不存在的 `browser_sandbox/step_*_hud.txt` 等文件；',
    '- 如果 `hbr.quest` 需要切换到 English (JP) / 日服进度以看到最新一期，请在脚本中点击切换后读取。',
    '',
    '请将解析后的结构化 JSON 写入 modes.' + modeKey + '（更新 lastSyncedAt 为当前 ISO 时间，current 包含 id、edition、name、period、enemyCount、weaknesses、resistances、drRate、summary、difficulties 数组 [每项含 id/label/mode/level/rule/border/dp/hp/defaultGoal]、enemies 数组 [每项含 name/normalStats/exStats/pattern]）。写入完成后简要汇报拉取到的最新一期 Boss 摘要即可。',
  ].join('\n');
}

function buildImportTextPrompt(modeKey, modeObj, rawText) {
  const battlesPath = FILES.battles.replace(/\\/g, '/');
  return [
    `请仅根据下面我粘贴的【${modeObj.label}（${modeObj.enLabel}）】页面文本，解析并更新到本地缓存文件（不要打开浏览器，不要联网抓取）：`,
    `- 目标文件：${battlesPath}`,
    `- 更新节点：modes.${modeKey}`,
    '',
    '请将解析后的结构化 JSON 写入 modes.' + modeKey + '（更新 lastSyncedAt 为当前 ISO 时间，current 包含 id、edition、name、period、enemyCount、weaknesses、resistances、drRate、summary、difficulties 数组 [每项含 id/label/mode/level/rule/border/dp/hp/defaultGoal]、enemies 数组 [每项含 name/normalStats/exStats/pattern]）。无法确定的字段写 null，严禁瞎编。完成后简要汇报入库摘要即可。',
    '',
    '--- 粘贴的页面原始文本开始 ---',
    rawText,
    '--- 粘贴的页面原始文本结束 ---',
  ].join('\n');
}

function buildRotationPrompt({ modeKey, modeObj, difficulty, customDifficulty, goal, squad, roster, account, extraNotes, pluginHints = [] }) {
  const diffLabel = difficulty ? difficulty.label : (customDifficulty || '请按当前最新一期推荐难度');
  const diffDetails = difficulty
    ? `模式=${difficulty.mode || '-'} | 难度/规则=${difficulty.rule || difficulty.level || '-'} | Border=${difficulty.border ?? '待核对'} | DP=${difficulty.dp || '-'} | HP=${difficulty.hp || '-'}`
    : (customDifficulty || '见本地缓存');

  const lines = [
    `请根据我的最新 HBR 个人仓库 JSON 与战斗缓存，为我规划【${modeObj.label}】的精确排轴：`,
    '',
    '### 1. 数据文件路径（请直接读取以下最新 JSON）',
    `- 个人仓库（165+ SS 突破/面板/Master 技能）：${FILES.roster.replace(/\\/g, '/')}`,
    `- 账号全局配置（开局 +${account.startingSpBonus} SP、31C 同步 ${account.squadSyncLevels?.['31C'] ?? 0}% 等）：${FILES.account.replace(/\\/g, '/')}`,
    `- 已保存编队（排轴完成后若产生优质新编队，也欢迎直接写回保存）：${FILES.squads.replace(/\\/g, '/')}`,
    `- 最新战斗信息缓存：${FILES.battles.replace(/\\/g, '/')}`,
    `- 排轴表格记录（排轴完成后必须将结构化表格轴写入此文件，网页将自动实时同步展示）：${FILES.rotations.replace(/\\/g, '/')}`,
    '',
    '### 2. 本次排轴目标',
    `- **战斗模式**：${modeObj.label}（${modeObj.enLabel}）`,
    `- **目标期数 / Boss**：${modeObj.current ? `${modeObj.current.edition || ''} ${modeObj.current.name}` : '本地尚未同步该模式最新一期，请先从 hbr.quest 低频拉取一次最新一期并回写 battles.json 后再排轴'}`,
    `- **选定难度 / 规则**：${diffLabel}`,
    `- **难度参数**：${diffDetails}`,
    `- **分数 / 通关目标**：${goal || difficulty?.defaultGoal || '稳过并尽量高分'}`,
  ];

  if (squad) {
    const byId = new Map(roster.styles.map((s) => [s.id, s]));
    const memberDesc = squad.members
      .map((m) => {
        const s = byId.get(m.styleId);
        if (!s) return `槽位${m.slot}: (空)`;
        const masterTxt = s.masterUnlocked === true ? '有Master' : s.masterUnlocked === false ? '无Master' : 'Master未确认';
        return `槽位${m.slot}: ${s.character}《${s.styleName}》(${s.rarity}, LB${s.lb}, ${masterTxt}${m.inheritedSkills ? `, 继承:${m.inheritedSkills}` : ''})`;
      })
      .join('\n  - ');
    lines.push(
      '',
      `### 3. 指定参考编队：【${squad.name}】`,
      `- 战术槽：${squad.tacticsValue || '自动选择'}`,
      `- 成员：`,
      `  - ${memberDesc}`,
      `- *(若这套编队打当前 Boss 有更优解，你可以直接调整并在说明理由后把新编队保存到 squads.json)*`,
    );
  } else {
    lines.push('', '### 3. 编队策略', '- 不限定编队，请直接根据我的最新 `roster.json` 与 `account.json` 选择最优 6 人配队与战术槽，并把推荐编队一并保存到 `squads.json`。');
  }

  if (extraNotes && extraNotes.trim()) {
    lines.push('', '### 4. 额外要求', `- ${extraNotes.trim()}`);
  }

  lines.push(
    '',
    '### 5. 输出要求',
    '- 严格遵守 `hbr-roster-planner` 技能的发轴前脚本自检清单（逐回合 SP/OD 脚本账本、额外回合后置顺序、敌方自加防/眩晕/腐蚀状态机、苍井无敌次数与保护分离、EX 9 级 OD 硬上限与第 1 动破盾检验），输出纯净版行动轴、属性面板要求与配装要点。',
    '- **繁中统一命名（必做）**：所有**技能名称、被动名称、战型名称（风格名）、支援战型名称与装备名称**必须使用官方**繁体中文**（可参考 `roster.json` 与 `zhTW.json`）；角色六维属性请直接使用中文全称（**力量 / 靈巧 / 體力 / 精神 / 智力 / 運氣**），不要使用 STR/DEX/VIT/SPR/INT/LCK 等字母缩写。',
    '- **网页自动同步（必做）**：脚本校验通过后，必须将结构化行动轴写入/覆盖（按 `id` upsert）到 `rotations.json`（含 `title`, `modeKey`, `modeLabel`, `edition`, `goal`, `bonusNote`, `summary`, `updatedAt`, `updatedBy: "agent"`, `phases[]`；每个 phase 含 `phaseKey`, `title`, `squadId`, `tactics`, `odBudget`, `borderNote`, `gearNotes[]`, `auditSummary`，并**推荐填写结构化 `panelRequirements`** `{baseBorder, effectiveBorder, borderFormula, items:[{styleId, character, roleTag, requirement, status, detail}], upgradeHints[]}` **与 `loadouts[]`** `[{slot, styleId, character, styleName, lb, roleTag, roleSummary, support, statReq, sockets, equipment:{booster, chips[], accessories[]}, skills[], passives[], gearNote}]`（注意将角色作用 `roleTag`/`roleSummary` 与配装要求 `support`/`sockets`/`equipment`/`skills`/`gearNote` 分开填写），以便网页当页完整展示属性面板要求、角色作用与 6 人装备；每行 `rows[]` 含 `turn`, `badge`, `alert`, `zeroTurn`, `slot1`, `slot2`, `slot3` [`{styleId, skillLabel, char, action, cost, target, note}` 或 `null`；**所有有指向性的单体技能或多 Boss 单体攻击必须填写 `target`**], `extraTurn`, `odDr`, `shield`, `spAfter`, `enemy`），指挥室网页将通过实时监听自动刷新。',
  );

  if (pluginHints.length) {
    lines.push('', '### 6. 已就绪插件能力', ...pluginHints);
  }

  return lines.join('\n');
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = parsedUrl.pathname;

    // Server-Sent Events for live JSON auto-sync
    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`event: ready\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    // Plugin management & proxy routes
    if (pathname === '/api/plugins' && req.method === 'GET') {
      const plugins = await pluginManager.listPlugins();
      return sendJson(res, 200, { plugins });
    }

    const pluginConfigMatch = pathname.match(/^\/api\/plugins\/([^/]+)\/config$/);
    if (pluginConfigMatch && req.method === 'PATCH') {
      const pluginId = decodeURIComponent(pluginConfigMatch[1]);
      const body = await readBody(req);
      try {
        pluginManager.updateConfig(pluginId, body);
        const info = await pluginManager.getPluginInfo(pluginId);
        return sendJson(res, 200, { ok: true, plugin: info });
      } catch (err) {
        return sendJson(res, 404, { error: err.message });
      }
    }

    const pluginRouteMatch = pathname.match(/^\/api\/plugins\/([^/]+)(\/.*)?$/);
    if (pluginRouteMatch) {
      const pluginId = decodeURIComponent(pluginRouteMatch[1]);
      const subpath = pluginRouteMatch[2] || '/';
      const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
      const query = Object.fromEntries(parsedUrl.searchParams.entries());
      const out = await pluginManager.handleRoute(pluginId, req.method, subpath, { body, query, req });
      return sendJson(res, out.status || 200, out.payload || {});
    }

    // API Routes
    if (pathname === '/api/state' && req.method === 'GET') {
      const cfg = getAgyConfig();
      const plugins = await pluginManager.listPlugins();
      const roster = readJson(FILES.roster);
      const squads = readJson(FILES.squads);
      const dict = await getZhTwDictionary(roster);
      const rotations = normalizeRotationsData(readRotations(), { roster, squads, dict });
      return sendJson(res, 200, {
        roster,
        account: readJson(FILES.account),
        squads,
        battles: readJson(FILES.battles),
        rotations,
        plugins,
        agy: {
          connected: cfg.connected,
          projectId: cfg.projectId || null,
        },
        paths: {
          dataDir: DATA_DIR,
          roster: FILES.roster,
          squads: FILES.squads,
          battles: FILES.battles,
          rotations: FILES.rotations,
          account: FILES.account,
        },
      });
    }

    // Update single style (LB, masterUnlocked, stats, slv, level, owned, notes)
    const rosterMatch = pathname.match(/^\/api\/roster\/([^/]+)$/);
    if (rosterMatch && req.method === 'PATCH') {
      const id = decodeURIComponent(rosterMatch[1]);
      const body = await readBody(req);
      const roster = readJson(FILES.roster);
      const idx = roster.styles.findIndex((s) => s.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Style not found' });

      const cur = roster.styles[idx];
      const prevChar = cur.character;
      if (body.character !== undefined && String(body.character).trim()) {
        cur.character = String(body.character).trim();
      }
      if (body.squad !== undefined && String(body.squad).trim()) {
        cur.squad = String(body.squad).trim();
      }
      if (body.rarity !== undefined) {
        cur.rarity = body.rarity === '金SS' ? '金SS' : '紫SS';
      }
      if (body.role !== undefined && String(body.role).trim()) {
        cur.role = String(body.role).trim();
      }
      if (body.elements !== undefined && Array.isArray(body.elements) && body.elements.length) {
        cur.elements = body.elements.map((e) => String(e).trim()).filter(Boolean);
      }
      if (body.weapon !== undefined && String(body.weapon).trim()) {
        cur.weapon = String(body.weapon).trim();
      }
      if (body.lb !== undefined) {
        const lbNum = Number(body.lb);
        if (!Number.isInteger(lbNum) || lbNum < 0 || lbNum > 4) {
          return sendJson(res, 400, { error: 'lb must be integer 0..4' });
        }
        cur.lb = lbNum;
      }
      if (body.slv !== undefined) cur.slv = String(body.slv);
      if (body.level !== undefined) cur.level = String(body.level);
      if (body.styleName !== undefined) cur.styleName = String(body.styleName).trim();
      if (body.owned !== undefined) cur.owned = Boolean(body.owned);
      if (body.masterUnlocked !== undefined) {
        cur.masterUnlocked = body.masterUnlocked === null ? null : Boolean(body.masterUnlocked);
      }
      if (body.stats && typeof body.stats === 'object') {
        cur.stats = {
          str: body.stats.str === '' || body.stats.str === null || body.stats.str === undefined ? null : Number(body.stats.str),
          dex: body.stats.dex === '' || body.stats.dex === null || body.stats.dex === undefined ? null : Number(body.stats.dex),
          int: body.stats.int === '' || body.stats.int === null || body.stats.int === undefined ? null : Number(body.stats.int),
          lck: body.stats.lck === '' || body.stats.lck === null || body.stats.lck === undefined ? null : Number(body.stats.lck),
        };
      }
      if (body.notes !== undefined) cur.notes = String(body.notes);

      const affectedChars = new Set([prevChar, cur.character].filter(Boolean));
      const affectedStyles = recalculateRosterStats(roster.styles, affectedChars);

      roster.updatedAt = new Date().toISOString();
      writeJsonAtomic(FILES.roster, roster);
      return sendJson(res, 200, { style: cur, affectedStyles, updatedAt: roster.updatedAt });
    }

    if (rosterMatch && req.method === 'DELETE') {
      const id = decodeURIComponent(rosterMatch[1]);
      const roster = readJson(FILES.roster);
      const removed = roster.styles.find((s) => s.id === id);
      if (!removed) return sendJson(res, 404, { error: 'Style not found' });
      roster.styles = roster.styles.filter((s) => s.id !== id);
      const affectedStyles = recalculateRosterStats(roster.styles, new Set([removed.character]));
      roster.updatedAt = new Date().toISOString();
      writeJsonAtomic(FILES.roster, roster);
      return sendJson(res, 200, { ok: true, affectedStyles, updatedAt: roster.updatedAt });
    }

    if (pathname === '/api/roster' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.character || !body.styleName) {
        return sendJson(res, 400, { error: 'character and styleName are required' });
      }
      const roster = readJson(FILES.roster);
      const role = body.role || 'Attacker';
      const defaultSlv = (role === 'Defender' || role === 'Healer') ? '-' : '20/20';
      const newStyle = {
        id: `style_${Date.now().toString(36)}`,
        squad: body.squad || '31A',
        character: String(body.character).trim(),
        rarity: body.rarity === '金SS' ? '金SS' : '紫SS',
        role,
        elements: Array.isArray(body.elements) && body.elements.length ? body.elements : ['无'],
        weapon: body.weapon || '斩',
        styleName: String(body.styleName).trim(),
        slv: body.slv ? String(body.slv).trim() : defaultSlv,
        level: body.level ? String(body.level).trim() : '84/84',
        lb: Math.max(0, Math.min(4, Number(body.lb || 0))),
        owned: true,
        hasCardBadge: false,
        masterUnlocked: body.masterUnlocked === true ? true : body.masterUnlocked === false ? false : null,
        stats: {
          str: body.stats?.str ? Number(body.stats.str) : null,
          dex: body.stats?.dex ? Number(body.stats.dex) : null,
          int: body.stats?.int ? Number(body.stats.int) : null,
          lck: body.stats?.lck ? Number(body.stats.lck) : null,
        },
        notes: String(body.notes || ''),
      };
      roster.styles.unshift(newStyle);
      const affectedStyles = recalculateRosterStats(roster.styles, new Set([newStyle.character]));
      roster.updatedAt = new Date().toISOString();
      writeJsonAtomic(FILES.roster, roster);
      return sendJson(res, 201, { style: newStyle, affectedStyles, updatedAt: roster.updatedAt });
    }

    // Account settings
    if (pathname === '/api/account' && req.method === 'PATCH') {
      const body = await readBody(req);
      const account = readJson(FILES.account);
      if (body.startingSpBonus !== undefined) account.startingSpBonus = Number(body.startingSpBonus);
      if (body.totalCombatPower !== undefined) account.totalCombatPower = Number(body.totalCombatPower);
      if (body.notes !== undefined) account.notes = String(body.notes);
      if (body.squadSyncLevels && typeof body.squadSyncLevels === 'object') {
        account.squadSyncLevels = { ...account.squadSyncLevels, ...body.squadSyncLevels };
      }
      account.updatedAt = new Date().toISOString();
      writeJsonAtomic(FILES.account, account);
      return sendJson(res, 200, { account });
    }

    // Squads CRUD
    if (pathname === '/api/squads' && req.method === 'POST') {
      const body = await readBody(req);
      const data = readJson(FILES.squads);
      const now = new Date().toISOString();
      const squad = {
        id: `squad_${Date.now().toString(36)}`,
        name: String(body.name || '未命名编队').trim(),
        tag: String(body.tag || '通用').trim(),
        tacticsType: body.tacticsType || 'elemental_transcendence',
        tacticsValue: String(body.tacticsValue || '').trim(),
        notes: String(body.notes || ''),
        updatedAt: now,
        updatedBy: 'user',
        members: Array.isArray(body.members) ? body.members.slice(0, 6) : [],
      };
      data.squads.unshift(squad);
      data.updatedAt = now;
      writeJsonAtomic(FILES.squads, data);
      return sendJson(res, 201, { squad, squads: data.squads });
    }

    const squadMatch = pathname.match(/^\/api\/squads\/([^/]+)$/);
    if (squadMatch && req.method === 'PUT') {
      const id = decodeURIComponent(squadMatch[1]);
      const body = await readBody(req);
      const data = readJson(FILES.squads);
      const idx = data.squads.findIndex((q) => q.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Squad not found' });

      const now = new Date().toISOString();
      const cur = data.squads[idx];
      data.squads[idx] = {
        ...cur,
        name: body.name !== undefined ? String(body.name).trim() : cur.name,
        tag: body.tag !== undefined ? String(body.tag).trim() : cur.tag,
        tacticsType: body.tacticsType !== undefined ? body.tacticsType : cur.tacticsType,
        tacticsValue: body.tacticsValue !== undefined ? String(body.tacticsValue).trim() : cur.tacticsValue,
        notes: body.notes !== undefined ? String(body.notes) : cur.notes,
        members: Array.isArray(body.members) ? body.members.slice(0, 6) : cur.members,
        updatedAt: now,
        updatedBy: 'user',
      };
      data.updatedAt = now;
      writeJsonAtomic(FILES.squads, data);
      return sendJson(res, 200, { squad: data.squads[idx], squads: data.squads });
    }

    if (squadMatch && req.method === 'DELETE') {
      const id = decodeURIComponent(squadMatch[1]);
      const data = readJson(FILES.squads);
      const before = data.squads.length;
      data.squads = data.squads.filter((q) => q.id !== id);
      if (data.squads.length === before) return sendJson(res, 404, { error: 'Squad not found' });
      data.updatedAt = new Date().toISOString();
      writeJsonAtomic(FILES.squads, data);
      return sendJson(res, 200, { ok: true, squads: data.squads });
    }

    // Rotations CRUD (supports upsert by id in POST)
    if (pathname === '/api/rotations' && req.method === 'GET') {
      const raw = readRotations();
      if (parsedUrl.searchParams.get('raw') === '1') {
        return sendJson(res, 200, raw);
      }
      const roster = readJson(FILES.roster);
      const squads = readJson(FILES.squads);
      const dict = await getZhTwDictionary(roster);
      return sendJson(res, 200, normalizeRotationsData(raw, { roster, squads, dict }));
    }

    if (pathname === '/api/rotations' && req.method === 'POST') {
      const body = await readBody(req);
      const data = readRotations();
      const now = new Date().toISOString();
      const id = body.id ? String(body.id).trim() : `rot_${Date.now().toString(36)}`;
      const entry = {
        ...body,
        id,
        title: String(body.title || '未命名行动轴').trim(),
        modeKey: VALID_MODES.has(body.modeKey) ? body.modeKey : 'score_attack',
        phases: Array.isArray(body.phases) ? body.phases : [],
        updatedAt: now,
        updatedBy: body.updatedBy === 'agent' ? 'agent' : 'user',
      };
      const existingIdx = data.rotations.findIndex((r) => r.id === id);
      if (existingIdx !== -1) {
        entry.createdAt = data.rotations[existingIdx].createdAt || now;
        data.rotations[existingIdx] = { ...data.rotations[existingIdx], ...entry };
      } else {
        entry.createdAt = now;
        data.rotations.unshift(entry);
      }
      data.updatedAt = now;
      writeJsonAtomic(FILES.rotations, data);
      const roster = readJson(FILES.roster);
      const squads = readJson(FILES.squads);
      const dict = await getZhTwDictionary(roster);
      const normalized = normalizeRotationsData(data, { roster, squads, dict });
      const normEntry = normalized.rotations.find((r) => r.id === id) || entry;
      return sendJson(res, existingIdx !== -1 ? 200 : 201, { rotation: normEntry, rotations: normalized.rotations });
    }

    const rotationMatch = pathname.match(/^\/api\/rotations\/([^/]+)$/);
    if (rotationMatch && req.method === 'PUT') {
      const id = decodeURIComponent(rotationMatch[1]);
      const body = await readBody(req);
      const data = readRotations();
      const idx = data.rotations.findIndex((r) => r.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Rotation not found' });
      const now = new Date().toISOString();
      const cur = data.rotations[idx];
      data.rotations[idx] = {
        ...cur,
        ...body,
        id: cur.id,
        updatedAt: now,
        updatedBy: body.updatedBy === 'agent' ? 'agent' : 'user',
      };
      data.updatedAt = now;
      writeJsonAtomic(FILES.rotations, data);
      const roster = readJson(FILES.roster);
      const squads = readJson(FILES.squads);
      const dict = await getZhTwDictionary(roster);
      const normalized = normalizeRotationsData(data, { roster, squads, dict });
      const normEntry = normalized.rotations.find((r) => r.id === id) || data.rotations[idx];
      return sendJson(res, 200, { rotation: normEntry, rotations: normalized.rotations });
    }

    if (rotationMatch && req.method === 'DELETE') {
      const id = decodeURIComponent(rotationMatch[1]);
      const data = readRotations();
      const before = data.rotations.length;
      data.rotations = data.rotations.filter((r) => r.id !== id);
      if (data.rotations.length === before) return sendJson(res, 404, { error: 'Rotation not found' });
      data.updatedAt = new Date().toISOString();
      writeJsonAtomic(FILES.rotations, data);
      const roster = readJson(FILES.roster);
      const squads = readJson(FILES.squads);
      const dict = await getZhTwDictionary(roster);
      const normalized = normalizeRotationsData(data, { roster, squads, dict });
      return sendJson(res, 200, { ok: true, rotations: normalized.rotations });
    }

    // Update battle cache manually if user edits JSON
    const battleMatch = pathname.match(/^\/api\/battles\/([^/]+)$/);
    if (battleMatch && req.method === 'PUT') {
      const modeKey = decodeURIComponent(battleMatch[1]);
      if (!VALID_MODES.has(modeKey)) return sendJson(res, 400, { error: 'Unsupported battle mode' });
      const body = await readBody(req);
      const battles = readJson(FILES.battles);
      battles.modes[modeKey].current = body.current ?? battles.modes[modeKey].current;
      battles.modes[modeKey].lastSyncedAt = new Date().toISOString();
      writeJsonAtomic(FILES.battles, battles);
      return sendJson(res, 200, { mode: battles.modes[modeKey] });
    }

    // Sync battle data directly from master.hbr.quest JSON API (reusing local plugin cache when available)
    if (pathname === '/api/sync-battle' && req.method === 'POST') {
      const body = await readBody(req);
      const modeKey = body.modeKey;
      const force = Boolean(body.force);
      const via = body.via || 'api';
      if (!VALID_MODES.has(modeKey)) {
        return sendJson(res, 400, { error: '只支持同步：积分挑战、恒星战、异时层 EX、遭遇战' });
      }

      const battles = readJson(FILES.battles);
      const modeObj = battles.modes[modeKey];
      if (!force && modeObj.lastSyncedAt) {
        const elapsedHours = (Date.now() - new Date(modeObj.lastSyncedAt).getTime()) / (1000 * 60 * 60);
        if (elapsedHours < (modeObj.cooldownHours || 12)) {
          return sendJson(res, 200, {
            withinCooldown: true,
            elapsedHours: Number(elapsedHours.toFixed(1)),
            cooldownHours: modeObj.cooldownHours || 12,
            message: `该模式在 ${elapsedHours.toFixed(1)} 小时前刚同步过（保护频次建议间隔 ${modeObj.cooldownHours || 12} 小时）。如确定刚更新新活动，可勾选「忽略冷却」再次点击。`,
          });
        }
      }

      if (via !== 'browser') {
        try {
          const localDirs = [];
          const hbrInfo = await pluginManager.getPluginInfo('hbr-planner');
          if (hbrInfo?.health?.meta?.dataDir) {
            localDirs.push(hbrInfo.health.meta.dataDir);
          }
          const synced = await syncBattleModeFromMaster(battles, modeKey, {
            localDirs,
            eventNumber: body.event ? Number(body.event) : undefined,
            atIso: body.at ? String(body.at) : undefined,
            allowNetwork: true,
          });
          writeJsonAtomic(FILES.battles, synced.battles);
          return sendJson(res, 200, {
            syncedDirectly: true,
            source: 'master-api',
            mode: synced.mode,
            summary: synced.summary,
          });
        } catch (err) {
          return sendJson(res, 502, {
            error: `直连 master.hbr.quest API 失败：${err.message}`,
          });
        }
      }

      const prompt = buildSyncPrompt(modeKey, modeObj);
      const cfg = getAgyConfig();
      const title = `HBR 同步最新${modeObj.label}数据`;
      const reqPayload = {
        title,
        tags: ['hbr-sync', modeKey],
        model: 'pro',
        prompt: [{ text: prompt }],
      };
      if (cfg.projectId) reqPayload.projectId = cfg.projectId;

      const agyRes = await callAgyService('CreateConversation', reqPayload);
      if (agyRes.ok) {
        return sendJson(res, 200, {
          dispatched: true,
          isSync: true,
          conversationId: agyRes.data?.conversation?.id || null,
          title,
          prompt,
        });
      }
      return sendJson(res, 200, {
        dispatched: false,
        reason: agyRes.reason,
        title,
        prompt,
      });
    }

    // Parse pasted battle page text with zero browser access / zero permission wait
    if (pathname === '/api/import-battle-text' && req.method === 'POST') {
      const body = await readBody(req);
      const modeKey = body.modeKey;
      const rawText = String(body.rawText || '').trim();
      if (!VALID_MODES.has(modeKey)) {
        return sendJson(res, 400, { error: 'Unsupported battle mode' });
      }
      if (!rawText) {
        return sendJson(res, 400, { error: '请先粘贴页面文本' });
      }
      if (rawText.length > 100000) {
        return sendJson(res, 400, { error: '文本过长（超过 100KB），请仅复制相关 Boss 区域' });
      }

      const battles = readJson(FILES.battles);
      const modeObj = battles.modes[modeKey];
      const prompt = buildImportTextPrompt(modeKey, modeObj, rawText);
      const cfg = getAgyConfig();
      const title = `HBR 解析导入${modeObj.label}数据`;
      const reqPayload = {
        title,
        tags: ['hbr-import', modeKey],
        model: 'flash',
        prompt: [{ text: prompt }],
      };
      if (cfg.projectId) reqPayload.projectId = cfg.projectId;

      const agyRes = await callAgyService('CreateConversation', reqPayload);
      if (agyRes.ok) {
        return sendJson(res, 200, {
          dispatched: true,
          conversationId: agyRes.data?.conversation?.id || null,
          title,
          prompt,
        });
      }
      return sendJson(res, 200, {
        dispatched: false,
        reason: agyRes.reason,
        title,
        prompt,
      });
    }

    // Dispatch rotation planning task to Antigravity
    if (pathname === '/api/dispatch-rotation' && req.method === 'POST') {
      const body = await readBody(req);
      const modeKey = body.modeKey;
      if (!VALID_MODES.has(modeKey)) {
        return sendJson(res, 400, { error: 'Invalid modeKey' });
      }
      const battles = readJson(FILES.battles);
      const roster = readJson(FILES.roster);
      const account = readJson(FILES.account);
      const squadsData = readJson(FILES.squads);

      const modeObj = battles.modes[modeKey];
      const difficulty = modeObj.current?.difficulties?.find((d) => d.id === body.difficultyId) || null;
      const squad = body.squadId ? squadsData.squads.find((q) => q.id === body.squadId) || null : null;

      const pluginHints = await pluginManager.collectPromptHints({ modeKey, difficulty });
      const prompt = buildRotationPrompt({
        modeKey,
        modeObj,
        difficulty,
        customDifficulty: body.customDifficulty,
        goal: body.goal,
        squad,
        roster,
        account,
        extraNotes: body.extraNotes,
        pluginHints,
      });

      const diffShort = difficulty ? `${difficulty.mode || ''} ${difficulty.rule || difficulty.level || ''}`.trim() : (body.customDifficulty || '最新一期');
      const title = `HBR 排轴：${modeObj.label} ${diffShort}`.slice(0, 60);
      const cfg = getAgyConfig();
      const reqPayload = {
        title,
        tags: ['hbr-rotation', modeKey],
        model: body.model || 'pro',
        prompt: [{ text: prompt }],
      };
      if (cfg.projectId) reqPayload.projectId = cfg.projectId;

      const agyRes = await callAgyService('CreateConversation', reqPayload);
      if (agyRes.ok) {
        return sendJson(res, 200, {
          dispatched: true,
          conversationId: agyRes.data?.conversation?.id || null,
          title,
          prompt,
        });
      }
      return sendJson(res, 200, {
        dispatched: false,
        reason: agyRes.reason,
        title,
        prompt,
      });
    }

    // Check conversation live status
    const convMatch = pathname.match(/^\/api\/conversations\/([^/]+)$/);
    if (convMatch && req.method === 'GET') {
      const conversationId = decodeURIComponent(convMatch[1]);
      const agyRes = await callAgyService('GetConversation', { conversationId });
      if (!agyRes.ok) return sendJson(res, 200, { ok: false, reason: agyRes.reason });
      return sendJson(res, 200, { ok: true, conversation: agyRes.data?.conversation || agyRes.data });
    }

    // Static assets
    serveStatic(req, res, pathname);
  } catch (err) {
    console.error('[Server Error]', err);
    sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
});

pluginManager.discover().then((ids) => {
  server.listen(PORT, HOST, () => {
    startDataWatcher();
    const cfg = getAgyConfig();
    console.log(`HBR Command Center running at http://${HOST}:${PORT}`);
    console.log(`Data directory: ${DATA_DIR}`);
    console.log(`Plugins loaded: ${ids.length ? ids.join(', ') : '(none)'}`);
    console.log(`Antigravity Conversation API: ${cfg.connected ? 'CONNECTED' : 'STANDALONE (copy-prompt fallback)'}`);
  });
});
