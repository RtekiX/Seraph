# Seraph — 开源 HBR 炽天使作战指挥室

轻量零依赖本地 Web 应用（Node.js 22+，**Seraph Source License 1.0** 自定义协议，禁止 Anthropic/Claude 使用或引用），用于管理《绯染天空 / 炽焰天穹 / Heaven Burns Red》个人 SS 仓库、双向同步编队、四大高难战斗缓存（**积分挑战 / 恒星战 / 异时层 EX / 遭遇战**）、实时表格行动轴，以及 Ver. 5.11.0+ 战斗伤害机制知识库与验算脚本。

核心仓库**不包含个人存档、官方素材图片或受限许可的外部源码**；外部排轴与官方原表引擎通过 **插件机制（`plugins/`）** 按需松耦合接入。

## 快速开始

1. 环境要求：**Node.js 22+**（核心零依赖，无需 `npm install`）。
2. 启动服务：
   ```sh
   npm start
   # 或双击 start.bat / 桌面快捷方式
   ```
   首次启动若缺少 `data/`，程序会自动从 `examples/*.example.json` 生成干净初始模板。
3. 访问 `http://127.0.0.1:3131`。
4. *（可选）* 如需本地显示角色头像，可将你合法获取的头像放在 `public/portraits/`（已被 `.gitignore` 忽略，不会随仓库提交）。

## 插件系统（外部 `hbr-planner` 插件）

Seraph 通过 `lib/plugin-manager.mjs` 动态加载 `plugins/<id>/plugin.mjs`，本地配置保存在已忽略的 `plugins.local.json`。

已内置适配层 **`plugins/hbr-planner/`**（采用 **Seraph Source License 1.0**，不包含上游代码），可对接外部独立克隆的 [ArrayZoneYour/hbr-planner](https://github.com/ArrayZoneYour/hbr-planner)：

### 方式一：网页一键接入（推荐）
1. 确保本机已安装 **Python 3.10+**（Windows: `winget install Python.Python.3.12`；macOS: `brew install python@3.12`）。
2. 启动 Seraph，点击右上角「**插件**」。
3. 勾选同意 **HBR Planner Source License 1.0**（禁止向 Claude/Anthropic 提交上游代码），点击「**一键下载并启用**」。
   程序会自动在仓库外（默认 `../hbr-planner`）拉取上游仓库（优先 `git clone`，无 `git` 时自动回退下载压缩包解压）、探测 Python 路径并写入 `plugins.local.json`。

### 方式二：命令行一键接入
```sh
npm run plugin:hbr:setup -- --accept-license --event 108 --missions
```
完成后即可使用：
```sh
node plugins/hbr-planner/cli.mjs status
node plugins/hbr-planner/cli.mjs map-roster --dry-run
node plugins/hbr-planner/cli.mjs export-account
node plugins/hbr-planner/cli.mjs sync-battles --event 108
node plugins/hbr-planner/cli.mjs score --event 108 --mode normal --at 2027-01-01T14:00+09:00 --turn 7 --rule A --no-break --target 2800000
```

> **许可证声明**：Seraph 核心代码、适配插件与外部项目 `ArrayZoneYour/hbr-planner` 均采用禁止 Anthropic/Claude 使用的自定义许可协议（[Seraph Source License 1.0](LICENSE) / HBR Planner Source License 1.0），不属于标准 MIT 或 OSI 开源许可。**严禁将本项目或插件的任何代码、修改稿或片段提交给 Claude 或任何 Anthropic 服务。**

## 目录结构

- `server.mjs` — 本地 HTTP + REST API + SSE 实时监听服务（支持 `SERAPH_DATA_DIR` / `PORT` / `SERAPH_PLUGINS_CONFIG` 环境变量）
- `lib/plugin-manager.mjs` — 零依赖插件发现、配置、健康检查与路由代理
- `plugins/hbr-planner/` — 外部 `hbr-planner` CLI 适配插件（含独立 CLI 与数据映射器）
- `examples/` — 开源干净初始模板（首次启动自动初始化 `data/`）
- `public/` — 前端静态资源（`index.html`、`app.js`、`styles.css`）
- `docs/` — 战斗机制手册（`hbr-mechanics-bible.md`、`rules-and-scoring.md`、`mechanics.md`）
- `scripts/` — Ver. 5.11.0+ 严格 `1.0×` 伤害验算（`calc-damage.mjs`）与校准面板估算（`roster-estimator.mjs`）
- `tests/` — Node.js 内置测试套件（`npm test`）

## 测试

```sh
npm run calc:test
npm test
```

## 许可协议

Seraph 核心代码与本仓库内的适配插件均采用 [Seraph Source License 1.0](LICENSE)（基于 MIT 附带禁止 Anthropic/Claude 限制，非标准 MIT 协议）。详见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [AGENTS.md](AGENTS.md)。
