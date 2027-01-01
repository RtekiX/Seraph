/**
 * Seraph Plugin Adapter for external ArrayZoneYour/hbr-planner.
 * Licensed under Seraph Source License 1.0 (no Anthropic/Claude). Contains zero code from hbr-planner.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  installHbrPlanner,
  listLocalDataDirs,
  resolveDataDir,
  resolvePythonBinary,
  resolveRepoPath,
  runHbrCli,
} from './hbr-runner.mjs';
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
  capabilities: ['fetch-master', 'map-roster', 'export-account', 'sync-battles', 'score-calc', 'check-plan', 'compare-ledger', 'lookup'],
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

function resolveAccountPath(repoPath, config) {
  const rel = (config.accountFile && String(config.accountFile).trim()) || 'local/seraph-account.json';
  return path.isAbsolute(rel) ? rel : path.resolve(repoPath, rel);
}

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
    let eqRows = 0;
    try {
      const acc = JSON.parse(fs.readFileSync(data.accountPath, 'utf8'));
      for (const arr of Object.values(acc.equipment || {})) {
        if (Array.isArray(arr)) eqRows += arr.length;
      }
    } catch { /* ignore */ }
    if (eqRows === 0) {
      lines.push('  - ⚠️ **当前导出账号尚未录入饰品/宝玉库存（`equipment_rows=0`）**：请使用 AI 排轴 + `calc-damage.mjs`（严格 `1.0×`）+ `hbr check`（SP/OD/技能硬账本）+ `hbr score`（官方分数线）闭环，**勿直接调用 `solve-ex`**（`solve-ex` 需先用 `hbr workbench` 补录饰品、宝玉与低稀有度继承卡）。');
    } else {
      lines.push(`  - 已录入装备记录：\`${eqRows}\` 条（支持 \`check\` / \`score\`，若满足支持战术也可尝试 \`solve-ex\`）。`);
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
      return {
        status: 200,
        payload: {
          ok: true,
          accountPath: targetPath,
          summary,
          checkAccount: checkRes.json || checkRes.stdout,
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
