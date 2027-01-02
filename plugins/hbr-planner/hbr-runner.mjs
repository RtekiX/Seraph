/**
 * Safe subprocess runner & environment resolver for external hbr-planner CLI.
 * Uses execFile (no shell interpolation) and forces UTF-8 output on Windows.
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const HBR_PLANNER_REPO_URL = 'https://github.com/ArrayZoneYour/hbr-planner.git';
export const HBR_PLANNER_TARBALL_URL = 'https://codeload.github.com/ArrayZoneYour/hbr-planner/tar.gz/refs/heads/main';

function isSubPath(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Installs external ArrayZoneYour/hbr-planner outside Seraph's repo tree.
 * Requires explicit acceptance of HBR Planner Source License 1.0 (no Anthropic/Claude).
 * Tries `git clone --depth=1` first and falls back to tarball download + tar extraction.
 */
export async function installHbrPlanner({
  targetDir,
  seraphRoot,
  acceptLicense = false,
  repoUrl = HBR_PLANNER_REPO_URL,
  tarballUrl = HBR_PLANNER_TARBALL_URL,
  fetchImpl = fetch,
} = {}) {
  if (!acceptLicense) {
    throw new Error('请先确认并同意 HBR Planner Source License 1.0（禁止向 Claude / Anthropic 提交上游代码）后再安装。');
  }
  const resolvedTarget = path.resolve(targetDir);
  if (seraphRoot && isSubPath(resolvedTarget, seraphRoot)) {
    throw new Error(`为隔离许可协议，外部 hbr-planner 必须安装在 Seraph 仓库目录之外（当前路径：${resolvedTarget}）。`);
  }

  const entryPath = path.join(resolvedTarget, 'hbr', '__main__.py');
  if (fs.existsSync(entryPath)) {
    return {
      installed: false,
      alreadyInstalled: true,
      method: 'existing',
      repoPath: resolvedTarget,
    };
  }

  let method = '';
  let gitErr = null;
  if (!fs.existsSync(resolvedTarget) || fs.readdirSync(resolvedTarget).length === 0) {
    fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
    try {
      await execFileAsync('git', ['clone', '--depth=1', repoUrl, resolvedTarget], {
        timeout: 60000,
        windowsHide: true,
      });
      if (fs.existsSync(entryPath)) {
        method = 'git-clone';
      }
    } catch (err) {
      gitErr = err;
    }
  }

  if (!method) {
    // Fallback: download tarball via Node 22 fetch and extract with system tar
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seraph-hbr-setup-'));
    const tarPath = path.join(tmpDir, 'hbr-planner.tar.gz');
    try {
      const resp = await fetchImpl(tarballUrl, {
        headers: { 'User-Agent': 'Seraph-HBR/1.0' },
      });
      if (!resp.ok) {
        throw new Error(`下载压缩包失败：HTTP ${resp.status}`);
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      fs.writeFileSync(tarPath, buf);
      fs.mkdirSync(resolvedTarget, { recursive: true });
      await execFileAsync('tar', ['-xzf', tarPath, '-C', resolvedTarget, '--strip-components=1'], {
        timeout: 60000,
        windowsHide: true,
      });
      method = 'tarball';
    } catch (tarErr) {
      const detail = gitErr ? `git 失败 (${gitErr.message})；压缩包回退也失败 (${tarErr.message})` : tarErr.message;
      throw new Error(`安装 hbr-planner 失败：${detail}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  if (!fs.existsSync(entryPath)) {
    throw new Error(`下载完成但未检测到 hbr/__main__.py：${resolvedTarget}`);
  }
  const hasLicense = fs.existsSync(path.join(resolvedTarget, 'LICENSE'));
  return {
    installed: true,
    alreadyInstalled: false,
    method,
    repoPath: resolvedTarget,
    hasLicense,
  };
}

/**
 * Safely fast-forwards an external git-tracked hbr-planner checkout (`git pull --ff-only`).
 * Never touches gitignored `local/` files, refuses dirty working trees, and degrades gracefully when offline.
 */
export async function updateHbrPlanner({ repoPath, timeoutMs = 20000 } = {}) {
  const resolved = path.resolve(repoPath);
  if (!fs.existsSync(path.join(resolved, '.git'))) {
    return {
      ok: true,
      updated: false,
      skipped: true,
      reason: '外部 hbr-planner 目录不是 Git 仓库（缺少 .git），跳过自动拉取。',
      repoPath: resolved,
    };
  }
  const gitOpts = {
    cwd: resolved,
    timeout: timeoutMs,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  };
  try {
    const { stdout: statusOut } = await execFileAsync('git', ['status', '--porcelain'], gitOpts);
    if (String(statusOut || '').trim()) {
      return {
        ok: true,
        updated: false,
        skipped: true,
        reason: '外部 hbr-planner 工作区存在未提交改动，已跳过自动 pull 以保护本地修改。',
        repoPath: resolved,
      };
    }
    const { stdout: beforeRaw } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], gitOpts);
    const beforeSha = String(beforeRaw || '').trim();
    const { stdout: branchRaw } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], gitOpts);
    const branch = String(branchRaw || '').trim();

    const { stdout: pullOut, stderr: pullErr } = await execFileAsync('git', ['pull', '--ff-only'], gitOpts);
    const { stdout: afterRaw } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], gitOpts);
    const afterSha = String(afterRaw || '').trim();
    const updated = Boolean(beforeSha && afterSha && beforeSha !== afterSha);
    let commits = [];
    if (updated) {
      try {
        const { stdout: logOut } = await execFileAsync('git', ['log', `${beforeSha}..${afterSha}`, '--oneline'], gitOpts);
        commits = String(logOut || '').trim().split(/\r?\n/).filter(Boolean);
      } catch { /* ignore */ }
    }
    return {
      ok: true,
      updated,
      skipped: false,
      branch,
      beforeSha,
      afterSha,
      commits,
      output: String(pullOut || pullErr || '').trim(),
      repoPath: resolved,
    };
  } catch (err) {
    return {
      ok: true,
      updated: false,
      skipped: true,
      offlineOrError: true,
      reason: `拉取最新分支失败（已保留当前本地版本继续使用）：${String(err.stderr || err.message || err).trim()}`,
      repoPath: resolved,
    };
  }
}

function isWindowsAppsStub(binPath) {
  if (!binPath) return false;
  if (/\\WindowsApps\\python(?:3)?\.exe$/i.test(binPath)) {
    try {
      const stat = fs.statSync(binPath);
      return stat.size === 0;
    } catch {
      return true;
    }
  }
  return false;
}

async function probePython(candidate) {
  if (!candidate) return null;
  if (path.isAbsolute(candidate) && (!fs.existsSync(candidate) || isWindowsAppsStub(candidate))) {
    return null;
  }
  try {
    const { stdout, stderr } = await execFileAsync(
      candidate,
      ['-c', 'import sys; print(f"{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}|{sys.executable}")'],
      {
        timeout: 8000,
        windowsHide: true,
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      },
    );
    const line = String(stdout || stderr || '').trim().split(/\r?\n/)[0] || '';
    const [version, exe] = line.split('|');
    if (!version || !exe) return null;
    const [maj, min] = version.split('.').map(Number);
    if (maj < 3 || (maj === 3 && min < 10)) {
      return { ok: false, path: exe, version, error: `Python ${version} < 3.10` };
    }
    return { ok: true, path: exe, version };
  } catch {
    return null;
  }
}

export async function resolvePythonBinary(configuredPath = '') {
  const candidates = [];
  if (configuredPath && String(configuredPath).trim()) {
    candidates.push(String(configuredPath).trim());
  }
  if (process.env.SERAPH_PYTHON) {
    candidates.push(process.env.SERAPH_PYTHON);
  }
  candidates.push('python3', 'python');

  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || '';
    const roots = [
      localApp ? path.join(localApp, 'Programs', 'Python') : '',
      'C:\\Program Files',
      'C:\\',
    ].filter(Boolean);

    for (const root of roots) {
      try {
        if (!fs.existsSync(root)) continue;
        const dirs = fs.readdirSync(root, { withFileTypes: true })
          .filter((d) => d.isDirectory() && /^Python3\d+$/i.test(d.name))
          .map((d) => d.name)
          .sort()
          .reverse();
        for (const d of dirs) {
          candidates.push(path.join(root, d, 'python.exe'));
        }
      } catch { /* ignore unreadable dirs */ }
    }
  }

  const seen = new Set();
  let tooOld = null;
  for (const c of candidates) {
    if (!c || seen.has(c)) continue;
    seen.add(c);
    const res = await probePython(c);
    if (res?.ok) return res;
    if (res && !res.ok && !tooOld) tooOld = res;
  }

  if (tooOld) return tooOld;
  return { ok: false, path: null, version: null, error: '未检测到 Python 3.10+ 运行环境' };
}

export function resolveRepoPath(config = {}, rootDir = process.cwd()) {
  const raw = (config.repoPath && String(config.repoPath).trim())
    || process.env.SERAPH_HBR_PLANNER_DIR
    || '../hbr-planner';
  const resolved = path.isAbsolute(raw) ? raw : path.resolve(rootDir, raw);
  const entry = path.join(resolved, 'hbr', '__main__.py');
  const exists = fs.existsSync(resolved);
  const valid = fs.existsSync(entry);
  return {
    configured: raw,
    path: resolved,
    exists,
    valid,
    error: !exists
      ? `外部目录不存在：${resolved}`
      : (!valid ? `目录中缺少 hbr/__main__.py：${resolved}` : null),
  };
}

export function resolveDataDir(repoPath, config = {}) {
  const configured = config.dataDir && String(config.dataDir).trim()
    ? String(config.dataDir).trim()
    : `local/jp-${config.defaultEvent || 108}`;
  const resolved = path.isAbsolute(configured) ? configured : path.resolve(repoPath, configured);
  const required = ['styles.json', 'skills.json', 'score_attack.json'];
  const missing = required.filter((f) => !fs.existsSync(path.join(resolved, f)));
  return {
    configured,
    path: resolved,
    exists: fs.existsSync(resolved),
    ready: fs.existsSync(resolved) && missing.length === 0,
    missing,
  };
}

export function listLocalDataDirs(repoPath) {
  const localDir = path.join(repoPath, 'local');
  if (!fs.existsSync(localDir)) return [];
  try {
    return fs.readdirSync(localDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .filter((name) => fs.existsSync(path.join(localDir, name, 'styles.json')))
      .sort()
      .reverse()
      .map((name) => ({
        name,
        relPath: `local/${name}`,
        fullPath: path.join(localDir, name),
        hasScoreAttack: fs.existsSync(path.join(localDir, name, 'score_attack.json')),
        hasMissions: fs.existsSync(path.join(localDir, name, 'missions.json')),
        hasDimensionBattle: fs.existsSync(path.join(localDir, name, 'dimension_battle.json')),
      }));
  } catch {
    return [];
  }
}

export async function runHbrCli({ pythonPath, repoPath, args, timeoutMs = 120000 }) {
  const fullArgs = ['-m', 'hbr', ...args.map(String)];
  try {
    const { stdout, stderr } = await execFileAsync(pythonPath, fullArgs, {
      cwd: repoPath,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        PYTHONPATH: process.env.PYTHONPATH ? `${repoPath}${path.delimiter}${process.env.PYTHONPATH}` : repoPath,
      },
    });
    let json = null;
    const trimmed = String(stdout || '').trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try { json = JSON.parse(trimmed); } catch { /* leave raw */ }
    }
    return { ok: true, code: 0, stdout: trimmed, stderr: String(stderr || '').trim(), json };
  } catch (err) {
    const stdout = String(err.stdout || '').trim();
    const stderr = String(err.stderr || '').trim();
    let json = null;
    if (stdout.startsWith('{') || stdout.startsWith('[')) {
      try { json = JSON.parse(stdout); } catch { /* ignore */ }
    }
    return {
      ok: false,
      code: typeof err.code === 'number' ? err.code : 2,
      stdout,
      stderr: stderr || err.message,
      json,
    };
  }
}

export function runHbrPythonFile({ pythonPath, repoPath, scriptPath, stdinJson = null, timeoutMs = 60000 }) {
  return new Promise((resolve) => {
    const child = spawn(pythonPath, [scriptPath], {
      cwd: repoPath,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        PYTHONPATH: process.env.PYTHONPATH ? `${repoPath}${path.delimiter}${process.env.PYTHONPATH}` : repoPath,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const outChunks = [];
    const errChunks = [];
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish({
        ok: false,
        code: 124,
        stdout: Buffer.concat(outChunks).toString('utf8').trim(),
        stderr: `Python script timed out after ${timeoutMs}ms`,
        json: null,
      });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => outChunks.push(chunk));
    child.stderr.on('data', (chunk) => errChunks.push(chunk));
    child.on('error', (err) => {
      finish({ ok: false, code: 2, stdout: '', stderr: err.message, json: null });
    });
    child.on('close', (code) => {
      const stdout = Buffer.concat(outChunks).toString('utf8').trim();
      const stderr = Buffer.concat(errChunks).toString('utf8').trim();
      let json = null;
      if (stdout.startsWith('{') || stdout.startsWith('[')) {
        try { json = JSON.parse(stdout); } catch { /* keep raw stdout */ }
      }
      finish({
        ok: code === 0,
        code: typeof code === 'number' ? code : 2,
        stdout,
        stderr,
        json,
      });
    });

    child.stdin.on('error', () => { /* ignore EPIPE */ });
    if (stdinJson !== null && stdinJson !== undefined) {
      child.stdin.end(JSON.stringify(stdinJson), 'utf8');
    } else {
      child.stdin.end();
    }
  });
}

/**
 * Runs a small JSON-in/JSON-out Python bridge snippet against the external hbr-planner repo.
 * Avoids shell interpolation and Windows command-line quoting issues by piping JSON over stdin.
 */
export function runHbrPython({ pythonPath, repoPath, code, stdinJson = null, timeoutMs = 60000 }) {
  return new Promise((resolve) => {
    const child = spawn(pythonPath, ['-c', code], {
      cwd: repoPath,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        PYTHONPATH: process.env.PYTHONPATH ? `${repoPath}${path.delimiter}${process.env.PYTHONPATH}` : repoPath,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const outChunks = [];
    const errChunks = [];
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish({
        ok: false,
        code: 124,
        stdout: Buffer.concat(outChunks).toString('utf8').trim(),
        stderr: `Python bridge timed out after ${timeoutMs}ms`,
        json: null,
      });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => outChunks.push(chunk));
    child.stderr.on('data', (chunk) => errChunks.push(chunk));
    child.on('error', (err) => {
      finish({
        ok: false,
        code: 2,
        stdout: '',
        stderr: err.message,
        json: null,
      });
    });
    child.on('close', (code) => {
      const stdout = Buffer.concat(outChunks).toString('utf8').trim();
      const stderr = Buffer.concat(errChunks).toString('utf8').trim();
      let json = null;
      if (stdout.startsWith('{') || stdout.startsWith('[')) {
        try { json = JSON.parse(stdout); } catch { /* keep raw stdout */ }
      }
      finish({
        ok: code === 0,
        code: typeof code === 'number' ? code : 2,
        stdout,
        stderr,
        json,
      });
    });

    child.stdin.on('error', () => { /* ignore EPIPE if child exits early */ });
    if (stdinJson !== null && stdinJson !== undefined) {
      child.stdin.end(JSON.stringify(stdinJson), 'utf8');
    } else {
      child.stdin.end();
    }
  });
}
