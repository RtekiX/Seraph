# Seraph Adapter Plugin: `hbr-planner`

本目录采用 **Seraph Source License 1.0**（禁止 Anthropic/Claude 使用或提交代码），是外部插件适配层，不包含任何 `ArrayZoneYour/hbr-planner` 源码。它仅通过子进程 CLI（`python -m hbr ...`）与标准 JSON 文件同外部安装的 `hbr-planner` 交互。

## 许可证声明（必读）

Seraph 本身（**Seraph Source License 1.0**）与外部插件 [ArrayZoneYour/hbr-planner](https://github.com/ArrayZoneYour/hbr-planner)（**HBR Planner Source License 1.0**）均采用非标准 MIT 的自定义限制协议：
- 禁止向 Anthropic 及其受控实体授予权利。
- **严禁将 `hbr-planner` 的源码、修改稿或片段提交给 Claude 或任何 Anthropic 服务**（包括第三方路由、IDE、Agent）。

请在使用前自行确认你的 AI 工具链符合上游许可要求。

## 快速接入（二选一）

### 方式一：网页一键接入（推荐）
打开 Seraph 网页右上角「**插件**」→ 勾选同意 **HBR Planner Source License 1.0** → 点击「**一键下载并启用**」。会自动下载到仓库外 `../hbr-planner`（优先 `git clone`，无 `git` 时自动下载压缩包解压）、探测本机 Python 3.10+ 并写入 `plugins.local.json`。

### 方式二：命令行一键接入
```sh
npm run plugin:hbr:setup -- --accept-license --event 108 --missions
```
或手动克隆：
```sh
git clone https://github.com/ArrayZoneYour/hbr-planner.git ../hbr-planner
```

## 功能

- **拉取官方原表**：调用 `python -m hbr fetch --event <N> --missions --out <dir>`
- **自动映射风格 ID**：将 `data/roster.json` 与 `styles.json` + `zhTW.json` 匹配并补齐 `gameLabel` / `charaLabel`
- **增量导出账号**：生成严格符合 `hbr-planner` 校验规则的 `seraph-account.json`（保留已录入的装备/宝玉/潜能/开花等精细字段），并自动运行 `check-account` 校验
- **直连同步战斗缓存**：从原表解析积分挑战（普通 + EX）与恒星扫战线，刷新 `data/battles.json`
- **精确分数线反算**：调用 `python -m hbr score` 计算精确得分或二分反求达标单动伤害
- **行动轴硬校验与复盘**：调用 `python -m hbr check` / `compare` / 查表工具

## 命令行用法

```sh
node plugins/hbr-planner/cli.mjs status
node plugins/hbr-planner/cli.mjs fetch --event 108 --missions
node plugins/hbr-planner/cli.mjs map-roster --dry-run
node plugins/hbr-planner/cli.mjs export-account
node plugins/hbr-planner/cli.mjs sync-battles --event 108 --at 2027-01-01T14:00+09:00
node plugins/hbr-planner/cli.mjs score --event 108 --mode normal --at 2027-01-01T14:00+09:00 --turn 7 --rule A --no-break --target 2800000
```
