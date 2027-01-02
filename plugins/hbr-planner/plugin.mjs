/**
 * Seraph Plugin Adapter for external ArrayZoneYour/hbr-planner.
 * Licensed under Seraph Source License 1.0 (no Anthropic/Claude). Contains zero code from hbr-planner.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  installHbrPlanner,
  listLocalDataDirs,
  resolveDataDir,
  resolvePythonBinary,
  resolveRepoPath,
  runHbrCli,
  runHbrPython,
  runHbrPythonFile,
  updateHbrPlanner,
} from './hbr-runner.mjs';

const __pluginDir = path.dirname(fileURLToPath(import.meta.url));
const WARMUP_BRIDGE_SCRIPT = path.join(__pluginDir, 'bridges', 'warmup.py');
const SCOUT_BRIDGE_SCRIPT = path.join(__pluginDir, 'bridges', 'scout.py');
import {
  exportToHbrAccount,
  mapRosterToMaster,
  syncBattlesFromMaster,
} from './mapper.mjs';
import { formatEnemyPattern } from '../../lib/master-sync.mjs';

export const manifest = {
  id: 'hbr-planner',
  name: 'HBR Planner 外部验算插件',
  version: '1.0.0',
  description: '通过独立 CLI 调用外部 ArrayZoneYour/hbr-planner，提供官方原表拉取、风格 ID 映射、增量账号导出、精确分数线反算与 SP/OD 硬账本校验。',
  homepage: 'https://github.com/ArrayZoneYour/hbr-planner',
  licenseNotice: 'Seraph 与上游 hbr-planner 均采用禁止 Anthropic/Claude 的自定义许可协议（Seraph Source License 1.0 / HBR Planner Source License 1.0）：严禁向 Claude 或任何 Anthropic 服务提交源码、修改稿或片段。',
  capabilities: [
    'fetch-master',
    'map-roster',
    'export-account',
    'sync-battles',
    'score-calc',
    'check-plan',
    'compare-ledger',
    'lookup',
    'panel-calc',
    'mechanics-eval',
    'loadout-check',
    'teams-search',
    'workbench',
    'ex-solver',
    'repo-update',
    'cold-start-warmup',
    'roster-scout',
    'plan-audit',
  ],
  defaultConfig: {
    enabled: false,
    repoPath: '../hbr-planner',
    pythonPath: '',
    dataDir: 'local/jp-108',
    defaultEvent: 108,
    accountFile: 'local/seraph-account.json',
  },
  configSchema: [
    { key: 'enabled', label: '启用插件', type: 'boolean', description: '开启后将在排轴页显示原表直连与精确算分入口' },
    { key: 'repoPath', label: '外部仓库路径', type: 'text', placeholder: '../hbr-planner', description: '独立克隆的 hbr-planner 根目录（含 hbr/__main__.py）' },
    { key: 'pythonPath', label: 'Python 路径（可选）', type: 'text', placeholder: '留空自动探测 Python 3.10+', description: '可手动指定 python.exe 绝对路径' },
    { key: 'dataDir', label: '原表数据目录', type: 'text', placeholder: 'local/jp-108', description: '相对于外部仓库路径或绝对路径' },
    { key: 'defaultEvent', label: '默认期数', type: 'number', placeholder: '108', description: '用于默认拉取与分数计算' },
    { key: 'accountFile', label: '导出账号路径', type: 'text', placeholder: 'local/seraph-account.json', description: '相对于外部仓库路径的导出目标 JSON' },
  ],
};

function readJsonFile(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeJsonFileAtomic(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

function resolveWarmupPaths(repoPath) {
  return {
    jsonPath: path.resolve(repoPath, 'local', 'seraph-warmup.json'),
    mdPath: path.resolve(repoPath, 'local', 'seraph-warmup-brief.md'),
  };
}

function resolveAccountPath(repoPath, config) {
  const rel = (config.accountFile && String(config.accountFile).trim()) || 'local/seraph-account.json';
  return path.isAbsolute(rel) ? rel : path.resolve(repoPath, rel);
}

function isStrictlyInsideDir(targetPath, baseDir) {
  const rel = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function summarizeAccountGaps(acc) {
  if (!acc || typeof acc !== 'object') {
    return {
      equipmentRows: 0,
      charsWithReincarnation: 0,
      charsWithTitleRank: 0,
      blossomedStyles: 0,
      latentStyles: 0,
      orbActivations: 0,
    };
  }
  let equipmentRows = 0;
  for (const arr of Object.values(acc.equipment || {})) {
    if (Array.isArray(arr)) equipmentRows += arr.length;
  }
  const chars = Object.values(acc.characters || {});
  const styles = Object.values(acc.styles || {});
  return {
    equipmentRows,
    charsWithReincarnation: chars.filter((c) => Number.isInteger(c?.reincarnation)).length,
    charsWithTitleRank: chars.filter((c) => Number.isInteger(c?.title_rank)).length,
    blossomedStyles: styles.filter((s) => typeof s?.blossomed === 'boolean').length,
    latentStyles: styles.filter((s) => (s?.latent_nodes && Object.keys(s.latent_nodes).length > 0) || (s?.latent_levels && Object.keys(s.latent_levels).length > 0)).length,
    orbActivations: Object.values(acc.orb_activation || {}).filter((v) => typeof v === 'boolean').length,
  };
}

const VALID_MECHANICS_OPS = new Set([
  'skill_power',
  'buff',
  'incoming',
  'hit_points',
  'decay',
  'effective_cost',
  'resource_limits',
  'batch',
]);

const PY_PANEL_BRIDGE = `
import json, sys
from pathlib import Path
from hbr.catalog import Catalog, indexed
from hbr.files import load
from hbr.panel import estimate, support, equipment_from_catalog, add
from hbr.loadout import slots

req = json.load(sys.stdin)
cat = Catalog(Path(req["data_dir"]))
acc = load(Path(req["account_path"]))
sid = req["style_id"]
all_nodes = bool(req.get("all_nodes", False))
chars = indexed(cat.read("characters"))
naked = estimate(sid, acc, cat.styles, chars, all_nodes=all_nodes)
total = dict(naked["panel"])
sub_res = None
if req.get("support_style"):
    sub_id = req["support_style"]
    sub_naked = estimate(sub_id, acc, cat.styles, chars, all_nodes=all_nodes)["panel"]
    sub_res = support(sid, sub_id, sub_naked, styles=cat.styles)
    total = add(total, sub_res["panel"])
gear_res = None
if req.get("equipment") is not None:
    gear_res = equipment_from_catalog(sid, req["equipment"], styles=cat.styles, catalog=cat.gear())
    total = add(total, gear_res["panel"])
out = {
    "style": sid,
    "all_nodes": all_nodes,
    "naked": naked,
    "support": sub_res,
    "equipment": gear_res,
    "total": total,
    "slots": slots(acc, cat.styles[sid]),
}
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`;

const PY_MECHANICS_BRIDGE = `
import json, sys
from pathlib import Path
from hbr.catalog import Catalog
from hbr.mechanics import skill_power, buff, incoming, hit_points
from hbr.ex_damage import decay
from hbr.cost import effective_cost, resource_limits

req = json.load(sys.stdin)
data_dir = Path(req["data_dir"]) if req.get("data_dir") else None
cat = None

def get_cat():
    global cat
    if cat is None:
        if data_dir is None:
            raise ValueError("需要本地原表目录")
        cat = Catalog(data_dir)
    return cat

def resolve_part(p):
    if isinstance(p.get("part"), dict):
        return p["part"]
    skill_id = p.get("skillId") or p.get("skill_id")
    if not skill_id:
        raise ValueError("需要提供 part 或 skillId")
    idx = int(p.get("partIndex", p.get("part_index", 0)))
    sk = get_cat().skills[skill_id]
    return sk["parts"][idx]

def run_op(op, p):
    if op == "skill_power":
        part = resolve_part(p)
        val = skill_power(
            part,
            int(p["level"]),
            float(p["stat"]),
            int(p.get("jewel", 0)),
            float(p["border"]),
        )
        return {"op": op, "value": val}
    if op == "buff":
        part = resolve_part(p)
        val = buff(
            part,
            int(p["level"]),
            float(p.get("wis", p.get("wisdom"))),
            int(p.get("jewel", 0)),
        )
        return {"op": op, "value": val}
    if op == "incoming":
        mit = p.get("mitigation", ())
        val = incoming(
            con=float(p["con"]),
            spr=float(p["spr"]),
            morale=int(p.get("morale", 0)),
            single=bool(p["single"]),
            enemy_power=float(p.get("enemy_power", p.get("enemyPower"))),
            border=float(p["border"]),
            rate=float(p["rate"]),
            attack_buff=float(p.get("attack_buff", p.get("attackBuff", 0))),
            mitigation=tuple(float(x) for x in mit),
            roll=float(p.get("roll", 1.1)),
            hit_count=int(p.get("hit_count", p.get("hitCount", 1))),
        )
        return {"op": op, "value": val}
    if op == "hit_points":
        drive = p.get("drive")
        drive_t = tuple(drive) if drive is not None else None
        val = hit_points(
            int(p["base"]),
            int(p["landed"]),
            native=int(p["native"]) if p.get("native") is not None else None,
            drive=drive_t,
            support=p.get("support", 0),
        )
        return {"op": op, "value": val}
    if op == "decay":
        total = int(p["total"])
        constants = get_cat().read("battle_config")["constants"]
        credited = decay(total, constants)
        return {"op": op, "total": total, "credited": credited, "decayed": total - credited}
    if op == "effective_cost":
        resolved = p.get("resolved_sp", p.get("resolvedSp"))
        val = effective_cost(
            int(p.get("base_sp", p.get("baseSp"))),
            highboost=bool(p.get("highboost", False)),
            reduction=int(p.get("reduction", 0)),
            resolved_sp=int(resolved) if resolved is not None else None,
        )
        return {"op": op, "value": val}
    if op == "resource_limits":
        member = p["member"]
        resource_limits(member, get_cat())
        return {"op": op, "ok": True, "sp_cap": member.get("sp_cap", 20), "ep": member.get("ep")}
    raise ValueError(f"Unsupported mechanics op: {op}")

try:
    if req["op"] == "batch":
        res = {"op": "batch", "results": [run_op(item["op"], item.get("params") or {}) for item in req.get("items", [])]}
    else:
        res = run_op(req["op"], req.get("params") or {})
    sys.stdout.write(json.dumps(res, ensure_ascii=False))
except Exception as exc:
    sys.stderr.write(str(exc))
    sys.exit(2)
`;

const PY_LOADOUT_BRIDGE = `
import json, sys
from pathlib import Path
from hbr.catalog import Catalog
from hbr.files import load
from hbr.loadout import slots, check_party

req = json.load(sys.stdin)
cat = Catalog(Path(req["data_dir"]))
acc = load(Path(req["account_path"]))
try:
    if req.get("style_id"):
        sid = req["style_id"]
        card = cat.styles[sid]
        rec = acc.get("styles", {}).get(sid, {})
        char_rec = acc.get("characters", {}).get(card["chara_label"], {})
        reinc = char_rec.get("reincarnation")
        manual = acc.get("skill_state", {}).get(sid + "|slots")
        total_slots = slots(acc, card)
        same_char_owned = []
        for other_id, other_rec in sorted(acc.get("styles", {}).items()):
            if not other_rec.get("owned"):
                continue
            other = cat.styles.get(other_id)
            if not other or other["chara_label"] != card["chara_label"]:
                continue
            same_char_owned.append({
                "style": other_id,
                "tier": other["tier"],
                "generalize": bool(other.get("generalize")),
                "skills": [
                    {
                        "label": sk["label"],
                        "restricted": bool(cat.skills.get(sk["label"], {}).get("is_restricted")),
                        "inheritable": bool(other_id == sid or not cat.skills.get(sk["label"], {}).get("is_restricted") or other.get("generalize")),
                    }
                    for sk in other.get("skills", [])
                ],
            })
        out = {
            "mode": "style",
            "style": sid,
            "chara": card["chara_label"],
            "role": card["role"],
            "slots": total_slots,
            "breakdown": {
                "base": 3,
                "manual_override": manual,
                "reincarnation": reinc,
                "reincarnation_bonus": sum(reinc >= x for x in (1, 5, 10, 20)) if reinc is not None else 0,
                "admiral_bonus": int(card["role"] == "Admiral"),
                "blossomed_bonus": int(rec.get("blossomed") is True),
                "blossomed": rec.get("blossomed"),
            },
            "owned_character_styles": same_char_owned,
        }
    else:
        plan = req["plan"] if "plan" in req and req["plan"] is not None else load(Path(req["plan_path"]))
        used = check_party(plan, acc, cat)
        out = {"mode": "plan", "ok": True, "gear_used": dict(used)}
    sys.stdout.write(json.dumps(out, ensure_ascii=False))
except Exception as exc:
    sys.stderr.write(str(exc))
    sys.exit(2)
`;

const PY_AUDIT_BRIDGE = `
import json, sys
from pathlib import Path
from hbr.catalog import Catalog, indexed
from hbr.files import load
from hbr.loadout import checked_loadout, slots
from hbr.panel import estimate, support, equipment_from_catalog, add
from hbr.replay import replay

req = json.load(sys.stdin)
cat = Catalog(Path(req["data_dir"]))
acc = load(Path(req["account_path"]))
plan = req["plan"] if req.get("plan") is not None else load(Path(req["plan_path"]))
zh_path = Path(req["data_dir"]) / "zhTW.json"
zh = load(zh_path) if zh_path.exists() else {}

def zh_char(cl):
    c = zh.get("character", {})
    return (c.get("lastname", {}).get(cl, "") + c.get("firstname", {}).get(cl, "")).strip() or cl

def zh_style(st):
    return zh.get("card", {}).get("name", {}).get(st["label"], st.get("name", st["label"]))

loadout_errors = []
try:
    checked_loadout(plan, acc, cat)
except Exception as exc:
    loadout_errors.append(str(exc))

replay_errors = []
replay_warnings = []
rows = []
final_od = None
final_sync = None
try:
    res = replay(plan, acc, cat, last_actor=req.get("last_actor") or None)
    replay_errors = list(res.get("errors") or [])
    replay_warnings = list(res.get("warnings") or [])
    rows = list(res.get("history") or res.get("rows") or [])
    if rows:
        last_r = rows[-1]
        final_od = last_r.get("od_end", last_r.get("od_after", last_r.get("od")))
        final_sync = last_r.get("sync")
except Exception as exc:
    replay_errors.append(str(exc))

# Compute 6-member equipped + support panels (supports both dict plan["members"] and list plan["party"])
chars = indexed(cat.read("characters"))
raw_members = plan.get("members") or plan.get("party") or []
member_pairs = (
    [(k, v) for k, v in raw_members.items() if isinstance(v, dict)]
    if isinstance(raw_members, dict)
    else [(m.get("key") or m.get("style"), m) for m in raw_members if isinstance(m, dict)]
)
party_panels = []
for mkey, m in member_pairs:
    sid = m.get("style")
    card = cat.styles.get(sid)
    if not card:
        continue
    all_nodes = bool(req.get("all_nodes", True))
    naked = estimate(sid, acc, cat.styles, chars, all_nodes=all_nodes)["panel"]
    total = dict(naked)
    sub_id = m.get("support")
    if sub_id and sub_id in cat.styles:
        sub_naked = estimate(sub_id, acc, cat.styles, chars, all_nodes=all_nodes)["panel"]
        total = add(total, support(sid, sub_id, sub_naked, styles=cat.styles)["panel"])
    equip_spec = m.get("equipment") if m.get("equipment") is not None else m.get("items")
    if equip_spec is not None:
        try:
            total = add(total, equipment_from_catalog(sid, equip_spec, styles=cat.styles, catalog=cat.gear())["panel"])
        except Exception:
            pass
    srec = acc.get("styles", {}).get(sid, {})
    party_panels.append({
        "key": mkey or sid,
        "style": sid,
        "char": zh_char(card["chara_label"]),
        "style_name": zh_style(card),
        "role": card.get("role"),
        "lb": srec.get("breakthrough", srec.get("lb", 0)),
        "blossomed": bool(srec.get("blossomed")),
        "slots_max": slots(acc, card),
        "panel": total,
    })

first_error = loadout_errors[0] if loadout_errors else (replay_errors[0] if replay_errors else None)
out = {
    "ok": not loadout_errors and not replay_errors,
    "loadout_ok": not loadout_errors,
    "replay_ok": not replay_errors,
    "first_error": first_error,
    "loadout_errors": loadout_errors,
    "replay_errors": replay_errors,
    "warnings": replay_warnings,
    "row_count": len(rows),
    "final_od": final_od,
    "final_sync": final_sync,
    "party_panels": party_panels,
}
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`;

export async function checkHealth(ctx) {
  const checks = [];
  const py = await resolvePythonBinary(ctx.config.pythonPath);
  checks.push({
    name: 'Python 3.10+',
    ok: Boolean(py.ok),
    detail: py.ok ? `${py.version} (${py.path})` : (py.error || '未找到 Python'),
  });

  const repo = resolveRepoPath(ctx.config, ctx.rootDir);
  checks.push({
    name: '外部 hbr-planner 仓库',
    ok: repo.valid,
    detail: repo.valid ? repo.path : repo.error,
  });

  const data = repo.valid ? resolveDataDir(repo.path, ctx.config) : { ready: false, missing: [], path: '' };
  const availableDirs = repo.valid ? listLocalDataDirs(repo.path) : [];
  checks.push({
    name: '官方原表数据目录',
    ok: data.ready,
    detail: data.ready
      ? data.path
      : (repo.valid
        ? (data.exists ? `缺少文件: ${data.missing.join(', ')}` : `尚未拉取（可点击「拉取原表」）: ${data.path}`)
        : '等待外部仓库就绪'),
  });

  const accountPath = repo.valid ? resolveAccountPath(repo.path, ctx.config) : '';
  const accountExists = Boolean(accountPath && fs.existsSync(accountPath));
  checks.push({
    name: '导出账号文件',
    ok: accountExists,
    detail: accountExists ? accountPath : '尚未导出（可点击「增量导出账号」）',
  });

  const coreReady = Boolean(py.ok && repo.valid);
  const status = coreReady ? 'ready' : 'needs_setup';
  const summary = !py.ok
    ? '需要 Python 3.10+'
    : (!repo.valid ? '未找到外部 hbr-planner 仓库' : (data.ready ? '已就绪（含本地原表）' : '已连接（待拉取原表）'));

  return {
    status,
    summary,
    checks,
    meta: {
      pythonPath: py.path,
      pythonVersion: py.version,
      repoPath: repo.path,
      dataDir: data.path,
      dataReady: data.ready,
      accountPath,
      accountExists,
      availableDirs,
    },
  };
}

async function requireReady(ctx, { requireData = false } = {}) {
  const py = await resolvePythonBinary(ctx.config.pythonPath);
  if (!py.ok) throw new Error(py.error || '未找到 Python 3.10+');
  const repo = resolveRepoPath(ctx.config, ctx.rootDir);
  if (!repo.valid) throw new Error(repo.error || '外部 hbr-planner 仓库不可用');
  const data = resolveDataDir(repo.path, ctx.config);
  if (requireData && !data.ready) {
    throw new Error(`本地原表未就绪：${data.path}（缺少 ${data.missing.join(', ') || '目录'}），请先拉取原表。`);
  }
  return { py, repo, data };
}

export async function getPromptHints(ctx) {
  const data = ctx.health?.meta || {};
  if (!data.repoPath) return [];
  const lines = [
    '- **外部 `hbr-planner` 插件已就绪**（严格遵守 HBR Planner Source License 1.0，禁止将上游源码传给 Claude/Anthropic）：',
    `  - 可直接通过 \`node plugins/hbr-planner/cli.mjs\`（或 \`${data.pythonPath || 'python'} -m hbr\`，目录 \`${data.repoPath}\`）离线查原表 \`event/search/detail/squad-missions\` 与精确算分 \`score\`。`,
    '  - 积分挑战排轴应先用 `check` 做确定性 SP/OD/技能硬校验，并用 `score` 校验官方分数线后再回写 Seraph `rotations.json`。',
  ];
  if (data.dataReady) {
    lines.push(`  - 当前默认原表目录：\`${data.dataDir}\``);
  }
  if (data.accountExists) {
    lines.push(`  - 当前导出账号文件：\`${data.accountPath}\``);
    let gaps = summarizeAccountGaps(null);
    try {
      const acc = JSON.parse(fs.readFileSync(data.accountPath, 'utf8'));
      gaps = summarizeAccountGaps(acc);
    } catch { /* ignore */ }
    lines.push(`  - **排轴起手顺序（每次启动先同步上游再预热与侦察）**：\`update\`（\`git pull --ff-only\` 拉取外部 \`hbr-planner\` 最新主分支，离线自动跳过）→ \`warmup\`（100% 无损全机制索引 + 引擎签名简报）→ \`scout\`（约 0.3–0.7 秒零白名单 Boss 侦察）→ \`audit\`（一键配装+账本+6人面板联合审计）；另支持 \`panel\`、\`mechanics\`、\`loadout-check\`、\`check-plan\`、\`score\`、\`compare\`、\`teams\`、\`workbench\`、\`solve-ex\`、\`verify-ex\`。`);
    const wp = resolveWarmupPaths(data.repoPath);
    if (fs.existsSync(wp.mdPath)) {
      lines.push(`  - 冷启动预热简报已就绪：\`${wp.mdPath}\`（完整机器索引：\`${wp.jsonPath}\`）`);
    }
    lines.push(`  - 账号精细补录进度：装备 \`${gaps.equipmentRows}\` 条 | 转生 \`${gaps.charsWithReincarnation}\` 人 | 称号 \`${gaps.charsWithTitleRank}\` 人 | 开花 \`${gaps.blossomedStyles}\` | 潜能 \`${gaps.latentStyles}\` | 宝玉习得 \`${gaps.orbActivations}\`。`);
    if (gaps.equipmentRows === 0) {
      lines.push('  - ⚠️ **当前导出账号尚未录入饰品/宝玉库存（`equipment_rows=0`）**：请使用 AI 排轴 + `mechanics`/`calc-damage.mjs`（严格 `1.0×`）+ `hbr check`（SP/OD/技能硬账本）+ `hbr score`（官方分数线）闭环，**勿直接调用 `solve-ex`**（可先运行 `node plugins/hbr-planner/cli.mjs workbench --overwrite` 生成工作台补录）。');
    } else {
      lines.push(`  - 已录入装备记录：\`${gaps.equipmentRows}\` 条（支持 \`check\` / \`score\`，若满足支持战术也可尝试 \`solve-ex\`）。`);
    }
  }
  return lines;
}

export async function handleRoute(method, subpath, ctx) {
  try {
    if (method === 'GET' && subpath === '/status') {
      const health = await checkHealth(ctx);
      return { status: 200, payload: { manifest, config: ctx.config, health } };
    }

    if (method === 'POST' && subpath === '/setup') {
      const b = ctx.body || {};
      if (!b.acceptLicense) {
        return {
          status: 400,
          payload: { error: '请先阅读并勾选同意 HBR Planner Source License 1.0（禁止向 Claude / Anthropic 提交上游代码）。' },
        };
      }
      const rawRepoPath = (b.repoPath && String(b.repoPath).trim()) || ctx.config.repoPath || '../hbr-planner';
      const targetDir = path.isAbsolute(rawRepoPath) ? rawRepoPath : path.resolve(ctx.rootDir, rawRepoPath);
      let installRes;
      try {
        installRes = await installHbrPlanner({
          targetDir,
          seraphRoot: ctx.rootDir,
          acceptLicense: true,
        });
      } catch (err) {
        return { status: 400, payload: { error: err.message } };
      }

      const py = await resolvePythonBinary(b.pythonPath || ctx.config.pythonPath);
      const nextCfg = {
        enabled: true,
        repoPath: rawRepoPath,
        defaultEvent: b.fetchEvent ? Number(b.fetchEvent) : (ctx.config.defaultEvent || 108),
      };
      if (py.ok && py.path) nextCfg.pythonPath = py.path;

      let fetchResult = null;
      if (b.fetchEvent && py.ok) {
        const eventNum = Number(b.fetchEvent);
        const outName = `local/jp-${eventNum}`;
        const outAbs = path.resolve(targetDir, outName);
        if (!fs.existsSync(outAbs)) {
          const args = ['fetch', '--event', eventNum, '--difficulty', Number(b.difficulty || 40), '--out', outAbs];
          if (b.missions !== false) args.push('--missions');
          const fRes = await runHbrCli({ pythonPath: py.path, repoPath: targetDir, args, timeoutMs: 240000 });
          fetchResult = { ok: fRes.ok, dataDir: outName, output: fRes.json || fRes.stdout || fRes.stderr };
          if (fRes.ok) nextCfg.dataDir = outName;
        } else {
          fetchResult = { ok: true, alreadyExists: true, dataDir: outName };
          nextCfg.dataDir = outName;
        }
      }

      ctx.updateConfig(nextCfg);
      const updatedCtx = { ...ctx, config: { ...ctx.config, ...nextCfg } };
      const health = await checkHealth(updatedCtx);
      return {
        status: 200,
        payload: {
          ok: true,
          ...installRes,
          python: py,
          fetchResult,
          health,
          nextStep: !py.ok
            ? '请先安装 Python 3.10+（Windows: winget install Python.Python.3.12 / macOS: brew install python@3.12）'
            : (health.meta?.dataReady ? '已全部就绪，可直接点击「映射风格 ID」与「同步战斗缓存」' : '已安装外部插件，点击「拉取原表」即可下载官方 JSON 表'),
        },
      };
    }

    if (method === 'POST' && subpath === '/fetch') {
      const { py, repo } = await requireReady(ctx);
      const eventNum = Number(ctx.body?.event || ctx.config.defaultEvent || 108);
      if (!Number.isInteger(eventNum) || eventNum < 1) {
        return { status: 400, payload: { error: 'event 必须为正整数期数' } };
      }
      const difficulty = Number(ctx.body?.difficulty || 40);
      const missions = ctx.body?.missions !== false;
      const outName = String(ctx.body?.outName || `local/jp-${eventNum}`).trim();
      const outAbs = path.isAbsolute(outName) ? outName : path.resolve(repo.path, outName);
      if (fs.existsSync(outAbs) && !ctx.body?.overwrite) {
        return {
          status: 409,
          payload: { error: `目标目录已存在：${outAbs}（hbr fetch 默认不覆盖旧表，请指定新的 outName）` },
        };
      }
      const args = ['fetch', '--event', eventNum, '--difficulty', difficulty, '--out', outAbs];
      if (missions) args.push('--missions');
      const res = await runHbrCli({ pythonPath: py.path, repoPath: repo.path, args, timeoutMs: 240000 });
      if (!res.ok) {
        return { status: 500, payload: { error: res.stderr || res.stdout || 'fetch 失败', detail: res } };
      }
      ctx.updateConfig({ dataDir: outName, defaultEvent: eventNum });
      return { status: 200, payload: { ok: true, result: res.json || res.stdout, dataDir: outName } };
    }

    if (method === 'POST' && subpath === '/map-roster') {
      const { data } = await requireReady(ctx, { requireData: true });
      const dryRun = Boolean(ctx.body?.dryRun);
      const force = Boolean(ctx.body?.force);
      const enrichZhTw = ctx.body?.enrichZhTw !== false;
      const stylesJson = readJsonFile(path.join(data.path, 'styles.json'));
      const zhPath = path.join(data.path, 'zhTW.json');
      const zhTwJson = fs.existsSync(zhPath) ? readJsonFile(zhPath) : {};
      const skillsPath = path.join(data.path, 'skills.json');
      const skillsByLabel = fs.existsSync(skillsPath)
        ? new Map(readJsonFile(skillsPath).map((sk) => [sk.label, sk]))
        : null;

      const roster = ctx.readJson(ctx.FILES.roster);
      const report = mapRosterToMaster(roster, stylesJson, zhTwJson, { dryRun, force, enrichZhTw, skillsByLabel });
      if (!dryRun && (report.newlyMapped > 0 || enrichZhTw)) {
        roster.updatedAt = new Date().toISOString();
        ctx.writeJsonAtomic(ctx.FILES.roster, roster);
      }
      return { status: 200, payload: { ok: true, dryRun, enrichZhTw, ...report } };
    }

    if (method === 'POST' && subpath === '/export-account') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const stylesJson = readJsonFile(path.join(data.path, 'styles.json'));
      const stylesByLabel = new Map(stylesJson.map((s) => [s.label, s]));

      const targetPath = ctx.body?.outFile
        ? (path.isAbsolute(ctx.body.outFile) ? ctx.body.outFile : path.resolve(repo.path, ctx.body.outFile))
        : resolveAccountPath(repo.path, ctx.config);

      const existing = fs.existsSync(targetPath) ? readJsonFile(targetPath) : null;
      const roster = ctx.readJson(ctx.FILES.roster);
      const account = ctx.readJson(ctx.FILES.account);

      const { account: exported, summary } = exportToHbrAccount(roster, account, existing, stylesByLabel);
      writeJsonFileAtomic(targetPath, exported);

      const checkRes = await runHbrCli({
        pythonPath: py.path,
        repoPath: repo.path,
        args: ['check-account', '--data', data.path, '--account', targetPath],
      });
      if (!checkRes.ok) {
        return {
          status: 500,
          payload: { error: `已写入 ${targetPath}，但 hbr check-account 未通过：${checkRes.stderr || checkRes.stdout}`, summary },
        };
      }
      // Best-effort auto-refresh of cold-start warmup cache when account changes
      let warmupSummary = null;
      try {
        const wp = resolveWarmupPaths(repo.path);
        const wRes = await runHbrPythonFile({
          pythonPath: py.path,
          repoPath: repo.path,
          scriptPath: WARMUP_BRIDGE_SCRIPT,
          stdinJson: {
            data_dir: data.path,
            account_path: targetPath,
            out_json: wp.jsonPath,
            out_md: wp.mdPath,
            force: false,
          },
          timeoutMs: 60000,
        });
        if (wRes.ok) warmupSummary = wRes.json;
      } catch { /* non-blocking */ }
      return {
        status: 200,
        payload: {
          ok: true,
          accountPath: targetPath,
          summary,
          checkAccount: checkRes.json || checkRes.stdout,
          warmup: warmupSummary,
        },
      };
    }

    if (method === 'POST' && subpath === '/sync-battles') {
      const { data } = await requireReady(ctx, { requireData: true });
      const eventNumber = ctx.body?.event ? Number(ctx.body.event) : Number(ctx.config.defaultEvent || 0) || undefined;
      const atIso = ctx.body?.at ? String(ctx.body.at) : new Date().toISOString();
      const battles = ctx.readJson(ctx.FILES.battles);
      const { battles: updated, summary } = syncBattlesFromMaster(battles, data.path, { eventNumber, atIso });
      if (!ctx.body?.dryRun) {
        ctx.writeJsonAtomic(ctx.FILES.battles, updated);
      }
      return { status: 200, payload: { ok: true, dryRun: Boolean(ctx.body?.dryRun), summary, mode: updated.modes.score_attack } };
    }

    if (method === 'POST' && subpath === '/score') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const b = ctx.body || {};
      const eventNum = Number(b.event || ctx.config.defaultEvent || 108);
      const mode = b.mode === 'ex' ? 'ex' : 'normal';
      const at = String(b.at || new Date().toISOString());
      const turn = Number(b.turn || 1);
      const rule = String(b.rule || 'none');
      const args = ['score', '--data', data.path, '--event', eventNum, '--mode', mode, '--at', at, '--turn', turn, '--rule', rule];
      if (mode === 'normal' && b.difficulty) args.push('--difficulty', Number(b.difficulty));
      if (b.noBreak && mode === 'normal') args.push('--no-break');
      if (b.damage !== undefined && b.damage !== null && b.damage !== '') {
        args.push('--damage', Math.round(Number(b.damage)));
      } else {
        args.push('--target', Math.round(Number(b.target || (mode === 'ex' ? 1800000 : 2800000))));
      }
      const res = await runHbrCli({ pythonPath: py.path, repoPath: repo.path, args });
      if (!res.ok) {
        return { status: 400, payload: { error: res.stderr || res.stdout || 'score 计算失败' } };
      }
      return { status: 200, payload: { ok: true, result: res.json || res.stdout } };
    }

    if (method === 'POST' && subpath === '/check-plan') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const b = ctx.body || {};
      let planPath = b.planPath ? String(b.planPath) : '';
      let tmpPlan = '';
      if (!planPath && b.plan && typeof b.plan === 'object') {
        const tmpDir = path.join(repo.path, 'local', '_seraph_tmp');
        fs.mkdirSync(tmpDir, { recursive: true });
        tmpPlan = path.join(tmpDir, `plan_${Date.now().toString(36)}.json`);
        fs.writeFileSync(tmpPlan, JSON.stringify(b.plan, null, 2), 'utf8');
        planPath = tmpPlan;
      }
      if (!planPath || !fs.existsSync(planPath)) {
        return { status: 400, payload: { error: '请提供有效的 plan 对象或 planPath' } };
      }
      const accountPath = b.accountPath
        ? String(b.accountPath)
        : resolveAccountPath(repo.path, ctx.config);
      if (!fs.existsSync(accountPath)) {
        return { status: 400, payload: { error: `账号文件不存在：${accountPath}，请先执行 export-account` } };
      }
      const outName = String(b.outName || `local/check_${Date.now().toString(36)}`);
      const outAbs = path.isAbsolute(outName) ? outName : path.resolve(repo.path, outName);
      const args = ['check', planPath, '--data', data.path, '--account', accountPath, '--out', outAbs];
      if (b.model) args.push('--model', String(b.model));
      if (b.model && b.modelVersion) args.push('--model-version', String(b.modelVersion));
      const res = await runHbrCli({ pythonPath: py.path, repoPath: repo.path, args });
      if (tmpPlan) {
        try { fs.unlinkSync(tmpPlan); } catch { /* ignore */ }
      }
      return {
        status: res.ok ? 200 : 422,
        payload: {
          ok: res.ok,
          code: res.code,
          outDir: outAbs,
          result: res.json || res.stdout,
          error: res.ok ? null : (res.stderr || res.stdout),
        },
      };
    }

    if (method === 'POST' && subpath === '/compare') {
      const { py, repo } = await requireReady(ctx);
      const ledgerPath = String(ctx.body?.ledgerPath || '');
      const observationsPath = String(ctx.body?.observationsPath || '');
      if (!ledgerPath || !observationsPath) {
        return { status: 400, payload: { error: '需要提供 ledgerPath 与 observationsPath' } };
      }
      const res = await runHbrCli({
        pythonPath: py.path,
        repoPath: repo.path,
        args: ['compare', ledgerPath, observationsPath],
      });
      return {
        status: res.ok ? 200 : 422,
        payload: { ok: res.ok, result: res.json || res.stdout, error: res.ok ? null : (res.stderr || res.stdout) },
      };
    }

    if (method === 'GET' && subpath === '/lookup') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const q = ctx.query || {};
      const kind = String(q.kind || 'search');
      let args;
      if (kind === 'search') {
        if (!q.q) return { status: 400, payload: { error: '缺少查询参数 q' } };
        args = ['search', String(q.q), '--data', data.path];
        const acc = resolveAccountPath(repo.path, ctx.config);
        if (q.ownedOnly === '1' && fs.existsSync(acc)) args.push('--account', acc);
      } else if (kind === 'detail') {
        if (!q.type || !q.id) return { status: 400, payload: { error: 'detail 需要 type 与 id' } };
        args = ['detail', String(q.type), String(q.id), '--data', data.path];
      } else if (kind === 'event') {
        args = [
          'event',
          '--data', data.path,
          '--event', Number(q.event || ctx.config.defaultEvent || 108),
          '--mode', q.mode === 'ex' ? 'ex' : 'normal',
          '--at', String(q.at || new Date().toISOString()),
        ];
        if (q.mode !== 'ex' && q.difficulty) args.push('--difficulty', Number(q.difficulty));
      } else if (kind === 'squad-missions') {
        const acc = resolveAccountPath(repo.path, ctx.config);
        if (!fs.existsSync(acc)) return { status: 400, payload: { error: '需要导出账号文件' } };
        args = [
          'squad-missions',
          '--team', String(q.team || '31C'),
          '--level', Number(q.level || 3),
          '--event', Number(q.event || ctx.config.defaultEvent || 108),
          '--at', String(q.at || new Date().toISOString()),
          '--data', data.path,
          '--account', acc,
        ];
      } else {
        return { status: 400, payload: { error: `不支持的查询类型: ${kind}` } };
      }

      const res = await runHbrCli({ pythonPath: py.path, repoPath: repo.path, args });
      if (!res.ok) return { status: 400, payload: { error: res.stderr || res.stdout || 'lookup 失败' } };
      let payloadResult = res.json || res.stdout;
      if (kind === 'detail' && q.type === 'enemy' && payloadResult && typeof payloadResult === 'object') {
        const enemyPath = path.join(data.path, `${String(q.id)}.json`);
        if (fs.existsSync(enemyPath)) {
          try {
            const rawEnemy = readJsonFile(enemyPath);
            const zhPath = path.join(data.path, 'zhTW.json');
            const zhTw = fs.existsSync(zhPath) ? readJsonFile(zhPath) : {};
            payloadResult = {
              ...payloadResult,
              patternSummary: formatEnemyPattern(rawEnemy, zhTw),
              pattern: rawEnemy.pattern || null,
              skillsSummary: (rawEnemy.skills || []).map((sk) => ({
                id: sk.id,
                label: sk.label,
                name: zhTw?.enemy_skill?.name?.[sk.label] || sk.name || sk.label,
                target: sk.target_type,
                parts: (sk.parts || []).map((p) => p.skill_type),
              })),
            };
          } catch { /* keep base result */ }
        }
      }
      return { status: 200, payload: { ok: true, result: payloadResult } };
    }

    if (method === 'POST' && subpath === '/panel') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const b = ctx.body || {};
      const styleId = b.styleId ? String(b.styleId).trim() : '';
      if (!styleId) {
        return { status: 400, payload: { error: '请提供 styleId' } };
      }
      const accountPath = b.accountPath
        ? (path.isAbsolute(b.accountPath) ? b.accountPath : path.resolve(repo.path, b.accountPath))
        : resolveAccountPath(repo.path, ctx.config);
      if (!fs.existsSync(accountPath)) {
        return { status: 400, payload: { error: `账号文件不存在：${accountPath}，请先执行 export-account` } };
      }
      const useFull = Boolean(b.full || b.supportStyle || b.equipment !== undefined);
      if (!useFull) {
        const args = ['panel', styleId, '--data', data.path, '--account', accountPath];
        if (b.allNodes) args.push('--all-nodes');
        const res = await runHbrCli({ pythonPath: py.path, repoPath: repo.path, args });
        if (!res.ok) {
          return { status: 422, payload: { error: res.stderr || res.stdout || 'panel 计算失败' } };
        }
        return { status: 200, payload: { ok: true, result: res.json || res.stdout } };
      }
      const res = await runHbrPython({
        pythonPath: py.path,
        repoPath: repo.path,
        code: PY_PANEL_BRIDGE,
        stdinJson: {
          data_dir: data.path,
          account_path: accountPath,
          style_id: styleId,
          all_nodes: Boolean(b.allNodes),
          support_style: b.supportStyle || null,
          equipment: b.equipment ?? null,
        },
      });
      if (!res.ok) {
        return { status: 422, payload: { error: res.stderr || res.stdout || 'panel 完整计算失败' } };
      }
      return { status: 200, payload: { ok: true, result: res.json || res.stdout } };
    }

    if (method === 'POST' && subpath === '/mechanics') {
      const b = ctx.body || {};
      const op = String(b.op || '').trim();
      if (!VALID_MECHANICS_OPS.has(op)) {
        return { status: 400, payload: { error: `不支持的 mechanics 操作: ${op || '(空)'}` } };
      }
      const { py, repo, data } = await requireReady(ctx, { requireData: false });
      const res = await runHbrPython({
        pythonPath: py.path,
        repoPath: repo.path,
        code: PY_MECHANICS_BRIDGE,
        stdinJson: {
          data_dir: data.ready ? data.path : null,
          op,
          params: b.params || {},
          items: b.items || [],
        },
      });
      if (!res.ok) {
        return { status: 422, payload: { error: res.stderr || res.stdout || 'mechanics 计算失败' } };
      }
      return { status: 200, payload: { ok: true, result: res.json || res.stdout } };
    }

    if (method === 'POST' && subpath === '/loadout-check') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const b = ctx.body || {};
      const accountPath = b.accountPath
        ? (path.isAbsolute(b.accountPath) ? b.accountPath : path.resolve(repo.path, b.accountPath))
        : resolveAccountPath(repo.path, ctx.config);
      if (!fs.existsSync(accountPath)) {
        return { status: 400, payload: { error: `账号文件不存在：${accountPath}，请先执行 export-account` } };
      }
      if (!b.styleId && !b.plan && !b.planPath) {
        return { status: 400, payload: { error: '请提供 styleId、plan 或 planPath' } };
      }
      const res = await runHbrPython({
        pythonPath: py.path,
        repoPath: repo.path,
        code: PY_LOADOUT_BRIDGE,
        stdinJson: {
          data_dir: data.path,
          account_path: accountPath,
          style_id: b.styleId || null,
          plan: b.plan ?? null,
          plan_path: b.planPath || null,
        },
      });
      if (!res.ok) {
        return { status: 422, payload: { ok: false, error: res.stderr || res.stdout || 'loadout-check 未通过' } };
      }
      return { status: 200, payload: { ok: true, result: res.json || res.stdout } };
    }

    if (method === 'POST' && subpath === '/teams') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const b = ctx.body || {};
      const accountPath = b.accountPath
        ? (path.isAbsolute(b.accountPath) ? b.accountPath : path.resolve(repo.path, b.accountPath))
        : resolveAccountPath(repo.path, ctx.config);
      if (!fs.existsSync(accountPath)) {
        return { status: 400, payload: { error: `账号文件不存在：${accountPath}，请先执行 export-account` } };
      }
      let specPath = b.specPath ? String(b.specPath) : '';
      let tmpSpec = '';
      if (!specPath && b.spec && typeof b.spec === 'object') {
        const tmpDir = path.join(repo.path, 'local', '_seraph_tmp');
        fs.mkdirSync(tmpDir, { recursive: true });
        tmpSpec = path.join(tmpDir, `teams_${Date.now().toString(36)}.json`);
        fs.writeFileSync(tmpSpec, JSON.stringify(b.spec, null, 2), 'utf8');
        specPath = tmpSpec;
      }
      if (!specPath || !fs.existsSync(specPath)) {
        return { status: 400, payload: { error: '请提供有效的 spec 对象或 specPath' } };
      }
      const res = await runHbrCli({
        pythonPath: py.path,
        repoPath: repo.path,
        args: ['teams', specPath, '--data', data.path, '--account', accountPath],
      });
      if (tmpSpec) {
        try { fs.unlinkSync(tmpSpec); } catch { /* ignore */ }
      }
      if (!res.ok) {
        return { status: 422, payload: { error: res.stderr || res.stdout || 'teams 选队失败' } };
      }
      return { status: 200, payload: { ok: true, result: res.json || res.stdout } };
    }

    if (method === 'POST' && subpath === '/workbench') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const b = ctx.body || {};
      const accountPath = b.accountPath
        ? (path.isAbsolute(b.accountPath) ? b.accountPath : path.resolve(repo.path, b.accountPath))
        : resolveAccountPath(repo.path, ctx.config);
      if (!fs.existsSync(accountPath)) {
        return { status: 400, payload: { error: `账号文件不存在：${accountPath}，请先执行 export-account` } };
      }
      const localRoot = path.join(repo.path, 'local');
      const rawOut = String(b.out || 'local/seraph-workbench.html').trim();
      const outAbs = path.isAbsolute(rawOut) ? path.resolve(rawOut) : path.resolve(repo.path, rawOut);
      if (!isStrictlyInsideDir(outAbs, localRoot) || path.extname(outAbs).toLowerCase() !== '.html') {
        return { status: 400, payload: { error: `输出路径必须位于 ${localRoot} 内且为 .html 文件` } };
      }
      if (fs.existsSync(outAbs)) {
        if (!b.overwrite) {
          return { status: 409, payload: { error: `文件已存在：${outAbs}（传入 overwrite: true 可覆盖）` } };
        }
        fs.unlinkSync(outAbs);
      }
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      const res = await runHbrCli({
        pythonPath: py.path,
        repoPath: repo.path,
        args: ['workbench', '--data', data.path, '--account', accountPath, '--out', outAbs],
      });
      if (!res.ok) {
        return { status: 500, payload: { error: res.stderr || res.stdout || 'workbench 生成失败' } };
      }
      const chkRes = await runHbrCli({
        pythonPath: py.path,
        repoPath: repo.path,
        args: ['check-account', '--data', data.path, '--account', accountPath],
      });
      let gaps = summarizeAccountGaps(null);
      try {
        gaps = summarizeAccountGaps(readJsonFile(accountPath));
      } catch { /* ignore */ }
      return {
        status: 200,
        payload: {
          ok: true,
          outPath: outAbs,
          accountPath,
          result: res.json || res.stdout,
          checkAccount: chkRes.ok ? (chkRes.json || chkRes.stdout) : null,
          gaps,
          guide: '用浏览器打开 outPath 补录转生、称号、开花、潜能、宝玉习得、低星 S/A 继承卡与装备库存，然后导出覆盖回 accountPath；后续 export-account 会增量保留全部补录字段。',
        },
      };
    }

    if (method === 'POST' && subpath === '/update') {
      const { py, repo, data } = await requireReady(ctx, { requireData: false });
      const b = ctx.body || {};
      const pullRes = await updateHbrPlanner({
        repoPath: repo.path,
        timeoutMs: b.timeoutMs ? Number(b.timeoutMs) : 20000,
      });
      // If upstream code updated and data/account are ready, refresh warmup cache so API signatures stay synced
      let warmupSummary = null;
      if (pullRes.updated && data.ready) {
        const accountPath = resolveAccountPath(repo.path, ctx.config);
        if (fs.existsSync(accountPath)) {
          try {
            const wp = resolveWarmupPaths(repo.path);
            const wRes = await runHbrPythonFile({
              pythonPath: py.path,
              repoPath: repo.path,
              scriptPath: WARMUP_BRIDGE_SCRIPT,
              stdinJson: {
                data_dir: data.path,
                account_path: accountPath,
                out_json: wp.jsonPath,
                out_md: wp.mdPath,
                force: true,
              },
              timeoutMs: 60000,
            });
            if (wRes.ok) warmupSummary = wRes.json;
          } catch { /* non-blocking */ }
        }
      }
      return { status: 200, payload: { ok: true, result: { ...pullRes, warmup: warmupSummary } } };
    }

    if (method === 'POST' && subpath === '/warmup') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const b = ctx.body || {};
      const accountPath = b.accountPath
        ? (path.isAbsolute(b.accountPath) ? b.accountPath : path.resolve(repo.path, b.accountPath))
        : resolveAccountPath(repo.path, ctx.config);
      if (!fs.existsSync(accountPath)) {
        return { status: 400, payload: { error: `账号文件不存在：${accountPath}，请先执行 export-account` } };
      }
      const wp = resolveWarmupPaths(repo.path);
      const res = await runHbrPythonFile({
        pythonPath: py.path,
        repoPath: repo.path,
        scriptPath: WARMUP_BRIDGE_SCRIPT,
        stdinJson: {
          data_dir: data.path,
          account_path: accountPath,
          out_json: b.outJson || wp.jsonPath,
          out_md: b.outMd || wp.mdPath,
          force: Boolean(b.force),
        },
        timeoutMs: 60000,
      });
      if (!res.ok) {
        return { status: 422, payload: { ok: false, error: res.stderr || res.stdout || 'warmup 预热失败' } };
      }
      return { status: 200, payload: { ok: true, result: res.json || res.stdout } };
    }

    if (method === 'POST' && subpath === '/scout') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const b = ctx.body || {};
      const accountPath = b.accountPath
        ? (path.isAbsolute(b.accountPath) ? b.accountPath : path.resolve(repo.path, b.accountPath))
        : resolveAccountPath(repo.path, ctx.config);
      if (!fs.existsSync(accountPath)) {
        return { status: 400, payload: { error: `账号文件不存在：${accountPath}，请先执行 export-account` } };
      }
      const wp = resolveWarmupPaths(repo.path);
      const res = await runHbrPythonFile({
        pythonPath: py.path,
        repoPath: repo.path,
        scriptPath: SCOUT_BRIDGE_SCRIPT,
        stdinJson: {
          data_dir: data.path,
          account_path: accountPath,
          warmup_json: wp.jsonPath,
          warmup_md: wp.mdPath,
          refresh_warmup: Boolean(b.refreshWarmup),
          event: b.event ? Number(b.event) : Number(ctx.config.defaultEvent || 108),
          mode: b.mode === 'ex' ? 'ex' : 'normal',
          at: b.at || new Date().toISOString(),
          rule: b.rule || (b.mode === 'ex' ? 'D' : 'none'),
          difficulty: b.difficulty ? Number(b.difficulty) : 40,
          target: b.target ? Number(b.target) : null,
          targets: Array.isArray(b.targets) ? b.targets.map(Number) : null,
          turn_min: b.turnMin ? Number(b.turnMin) : null,
          turn_max: b.turnMax ? Number(b.turnMax) : null,
        },
        timeoutMs: 60000,
      });
      if (!res.ok) {
        return { status: 422, payload: { ok: false, error: res.stderr || res.stdout || 'scout 侦察失败' } };
      }
      return { status: 200, payload: { ok: true, result: res.json || res.stdout } };
    }

    if (method === 'POST' && subpath === '/audit') {
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const b = ctx.body || {};
      const accountPath = b.accountPath
        ? (path.isAbsolute(b.accountPath) ? b.accountPath : path.resolve(repo.path, b.accountPath))
        : resolveAccountPath(repo.path, ctx.config);
      if (!fs.existsSync(accountPath)) {
        return { status: 400, payload: { error: `账号文件不存在：${accountPath}，请先执行 export-account` } };
      }
      if (!b.plan && !b.planPath) {
        return { status: 400, payload: { error: 'audit 需要提供 plan 或 planPath' } };
      }
      const res = await runHbrPython({
        pythonPath: py.path,
        repoPath: repo.path,
        code: PY_AUDIT_BRIDGE,
        stdinJson: {
          data_dir: data.path,
          account_path: accountPath,
          plan: b.plan ?? null,
          plan_path: b.planPath || null,
          all_nodes: b.allNodes !== false,
          last_actor: b.lastActor || null,
        },
        timeoutMs: 60000,
      });
      if (!res.ok) {
        return { status: 422, payload: { ok: false, error: res.stderr || res.stdout || 'audit 执行失败' } };
      }
      const payload = res.json || res.stdout;
      return { status: payload?.ok === false ? 422 : 200, payload: { ok: Boolean(payload?.ok), result: payload } };
    }

    if (method === 'POST' && (subpath === '/solve-ex' || subpath === '/verify-ex')) {
      const isVerify = subpath === '/verify-ex';
      const b = ctx.body || {};
      if (!b.event || !b.at) {
        return { status: 400, payload: { error: `${subpath} 需要提供 event 与 at（带时区 ISO 时间）` } };
      }
      if (isVerify && !b.proposalPath) {
        return { status: 400, payload: { error: '/verify-ex 需要提供 proposalPath' } };
      }
      const { py, repo, data } = await requireReady(ctx, { requireData: true });
      const accountPath = b.accountPath
        ? (path.isAbsolute(b.accountPath) ? b.accountPath : path.resolve(repo.path, b.accountPath))
        : resolveAccountPath(repo.path, ctx.config);
      if (!fs.existsSync(accountPath)) {
        return { status: 400, payload: { error: `账号文件不存在：${accountPath}，请先执行 export-account` } };
      }
      const outName = String(b.outName || `local/${isVerify ? 'ex_verify' : 'ex_solve'}_${Date.now().toString(36)}`);
      const outAbs = path.isAbsolute(outName) ? outName : path.resolve(repo.path, outName);
      const args = isVerify
        ? ['verify-ex', String(b.proposalPath)]
        : ['solve-ex'];
      args.push('--event', Number(b.event), '--at', String(b.at), '--data', data.path, '--account', accountPath, '--out', outAbs);
      if (b.rule) args.push('--rule', String(b.rule));
      if (b.target) args.push('--target', Number(b.target));
      if (!isVerify && b.width) args.push('--width', Number(b.width));
      if (!isVerify && b.optimize) args.push('--optimize');
      if (b.model) args.push('--model', String(b.model));
      if (b.model && b.modelVersion) args.push('--model-version', String(b.modelVersion));

      const res = await runHbrCli({ pythonPath: py.path, repoPath: repo.path, args, timeoutMs: 300000 });
      // Upstream exit code 3 means simulation ran completely and exported outputs, but did not meet target across all 144 scenarios.
      if (res.ok || res.code === 3) {
        return {
          status: 200,
          payload: {
            ok: true,
            meetsTarget: res.code === 0,
            code: res.code,
            outDir: outAbs,
            result: res.json || res.stdout,
          },
        };
      }
      return {
        status: 422,
        payload: {
          ok: false,
          code: res.code,
          error: res.stderr || res.stdout || `${subpath} 失败`,
        },
      };
    }

    return { status: 404, payload: { error: `Unknown hbr-planner route: ${method} ${subpath}` } };
  } catch (err) {
    return { status: 500, payload: { error: err.message || 'hbr-planner plugin error' } };
  }
}

export default {
  manifest,
  checkHealth,
  handleRoute,
  getPromptHints,
};
