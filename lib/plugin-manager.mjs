/**
 * Seraph Plugin Manager — zero-dependency dynamic plugin loader.
 * Discovers plugins under plugins/<id>/plugin.mjs and stores user config in plugins.local.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export class PluginManager {
  /**
   * @param {object} opts
   * @param {string} opts.rootDir Seraph repository root
   * @param {string} [opts.pluginsDir] Directory containing <id>/plugin.mjs
   * @param {string} [opts.configPath] Path to local gitignored plugin config JSON
   * @param {object} opts.host Host context shared with plugins (DATA_DIR, FILES, readJson, writeJsonAtomic)
   */
  constructor({ rootDir, pluginsDir, configPath, host }) {
    this.rootDir = rootDir;
    this.pluginsDir = pluginsDir || path.join(rootDir, 'plugins');
    this.configPath = configPath || process.env.SERAPH_PLUGINS_CONFIG || path.join(rootDir, 'plugins.local.json');
    this.host = host;
    this.plugins = new Map();
    this.configs = readJsonSafe(this.configPath, {});
  }

  reloadConfigs() {
    this.configs = readJsonSafe(this.configPath, {});
  }

  getConfig(id) {
    const entry = this.plugins.get(id);
    const defaults = entry?.manifest?.defaultConfig ? { ...entry.manifest.defaultConfig } : { enabled: false };
    const saved = (this.configs && typeof this.configs[id] === 'object' && this.configs[id]) || {};
    return { ...defaults, ...saved };
  }

  updateConfig(id, patch) {
    if (!this.plugins.has(id)) {
      throw new Error(`Unknown plugin: ${id}`);
    }
    this.reloadConfigs();
    const cur = this.getConfig(id);
    const next = { ...cur };
    if (patch && typeof patch === 'object') {
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'enabled') next.enabled = Boolean(v);
        else if (v !== undefined) next[k] = v;
      }
    }
    this.configs[id] = next;
    writeJsonAtomic(this.configPath, this.configs);
    return next;
  }

  async discover() {
    this.plugins.clear();
    if (!fs.existsSync(this.pluginsDir)) return [];

    const dirs = fs.readdirSync(this.pluginsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    for (const dirName of dirs) {
      const entryPath = path.join(this.pluginsDir, dirName, 'plugin.mjs');
      if (!fs.existsSync(entryPath)) continue;
      try {
        const mod = await import(pathToFileURL(entryPath).href);
        const plugin = mod.default || mod;
        if (!plugin?.manifest?.id) {
          console.warn(`[PluginManager] Skipping ${dirName}: missing manifest.id`);
          continue;
        }
        this.plugins.set(plugin.manifest.id, {
          ...plugin,
          pluginDir: path.join(this.pluginsDir, dirName),
        });
      } catch (err) {
        console.error(`[PluginManager] Failed to load plugin "${dirName}":`, err.message);
      }
    }

    return [...this.plugins.keys()];
  }

  buildContext(id) {
    const plugin = this.plugins.get(id);
    return {
      rootDir: this.rootDir,
      pluginDir: plugin?.pluginDir || '',
      config: this.getConfig(id),
      updateConfig: (patch) => this.updateConfig(id, patch),
      ...this.host,
    };
  }

  async checkPluginHealth(id) {
    const plugin = this.plugins.get(id);
    if (!plugin) {
      return { status: 'error', summary: `插件 ${id} 不存在`, checks: [] };
    }
    const ctx = this.buildContext(id);
    if (!ctx.config.enabled) {
      return {
        status: 'disabled',
        summary: '已禁用（可在插件面板开启）',
        checks: [],
        meta: {},
      };
    }
    if (typeof plugin.checkHealth !== 'function') {
      return { status: 'ready', summary: '已启用', checks: [], meta: {} };
    }
    try {
      const res = await plugin.checkHealth(ctx);
      return {
        status: res?.status || 'ready',
        summary: res?.summary || '',
        checks: Array.isArray(res?.checks) ? res.checks : [],
        meta: res?.meta || {},
      };
    } catch (err) {
      return {
        status: 'error',
        summary: err.message || '健康检查失败',
        checks: [],
        meta: {},
      };
    }
  }

  async listPlugins() {
    this.reloadConfigs();
    const out = [];
    for (const [id, plugin] of this.plugins.entries()) {
      const config = this.getConfig(id);
      const health = await this.checkPluginHealth(id);
      out.push({
        manifest: plugin.manifest,
        config,
        health,
      });
    }
    return out;
  }

  async getPluginInfo(id) {
    if (!this.plugins.has(id)) return null;
    this.reloadConfigs();
    return {
      manifest: this.plugins.get(id).manifest,
      config: this.getConfig(id),
      health: await this.checkPluginHealth(id),
    };
  }

  async handleRoute(id, method, subpath, reqCtx) {
    const plugin = this.plugins.get(id);
    if (!plugin) return { status: 404, payload: { error: `Plugin "${id}" not found` } };
    if (typeof plugin.handleRoute !== 'function') {
      return { status: 404, payload: { error: `Plugin "${id}" does not expose routes` } };
    }
    this.reloadConfigs();
    const ctx = this.buildContext(id);
    if (!ctx.config.enabled && subpath !== '/status' && subpath !== '/setup') {
      return { status: 409, payload: { error: `插件「${plugin.manifest.name}」尚未启用，请先在插件面板开启。` } };
    }
    return plugin.handleRoute(method, subpath, { ...ctx, ...reqCtx });
  }

  async collectPromptHints(extraCtx = {}) {
    this.reloadConfigs();
    const lines = [];
    for (const [id, plugin] of this.plugins.entries()) {
      if (typeof plugin.getPromptHints !== 'function') continue;
      const health = await this.checkPluginHealth(id);
      if (health.status !== 'ready') continue;
      try {
        const hints = await plugin.getPromptHints({ ...this.buildContext(id), health, ...extraCtx });
        if (Array.isArray(hints) && hints.length) {
          lines.push(...hints);
        }
      } catch (err) {
        console.warn(`[PluginManager] getPromptHints failed for ${id}:`, err.message);
      }
    }
    return lines;
  }
}
