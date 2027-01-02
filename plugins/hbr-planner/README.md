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

- **同步外部插件主分支（`update`）**：安全执行 `git pull --ff-only` 拉取 `ArrayZoneYour/hbr-planner` 最新代码（绝不碰 gitignored 的 `local/`，离线或脏工作区自动优雅跳过；若代码有更新则自动刷新冷启动预热缓存）
- **拉取官方原表**：调用 `python -m hbr fetch --event <N> --missions --out <dir>`
- **自动映射风格 ID**：将 `data/roster.json` 与 `styles.json` + `zhTW.json` 匹配并补齐 `gameLabel` / `charaLabel`
- **增量导出账号**：生成严格符合 `hbr-planner` 校验规则的 `seraph-account.json`（保留已录入的装备/宝玉/潜能/开花等精细字段），并自动运行 `check-account` 校验
- **直连同步战斗缓存**：从原表解析积分挑战（普通 + EX）与恒星扫战线，刷新 `data/battles.json`
- **精确分数线反算**：调用 `python -m hbr score` 计算精确得分或二分反求达标单动伤害
- **冷启动预热缓存（`warmup`）**：按原表与账号 SHA-256 指纹预计算 100% 无损的全量主动/分支/被动机制倒排索引（含 `unclassified` 自动兜底，零白名单、未来版本新机制也不漏）、全持有 SS/SSR 0 潜能白板面板、技能格上限、官方战斗常量与实时自省的 `hbr-planner` Python 引擎签名，输出 `local/seraph-warmup.json` 与超精简 `local/seraph-warmup-brief.md`（约 180 行），新会话 1 秒完成冷启动预热
- **零白名单 Boss 侦察（`scout`）**：直接复用预热缓存（约 0.3 秒），结合目标期数单/多 Boss 的弱点、抗性、异常抗性、E-Shield、敌方威胁标签与 `T6–T16` 官方回合分数线曲线，全量映射所有攻击类型（含贯通、令牌、自身 DP/SP 倍率、刻印等）与全 6 大机制族＋未分类兜底，不带任何特定期数或阵容偏好
- **一键联合审计（`audit`）**：单次调用完成配装/技能格检查（`loadout`）+ 逐动 SP/EP/OD/次数硬账本校验（`replay`）+ 六人装备/支援面板汇总，直接定位 `first_error` 故障行
- **底层计算引擎直调**：无需复制上游代码，通过 JSON 桥接直接调用 `hbr.mechanics`（`skill_power` / `buff` / `incoming` / `hit_points`）、`hbr.ex_damage.decay`、`hbr.cost`、`hbr.panel`、`hbr.loadout` 与 `hbr.teams`
- **补录工作台与 EX 求解**：封装 `workbench`、`solve-ex` 与 `verify-ex`（含退出码 `3` 未过线结果保留）

## 补录精细账号数据（推荐流程）

`export-account` 会从 Seraph `data/roster.json` 同步突破/等级/Master/同步等级，但**不会覆盖**你在工作台录入的精细字段（转生、称号、开花、潜能、宝玉习得、S/A 低星继承卡、增幅器/芯片/饰品实物与开孔）。完整补录步骤：

1. 生成离线工作台 HTML（指向当前导出账号）：
   ```sh
   node plugins/hbr-planner/cli.mjs workbench --out local/seraph-workbench.html --overwrite
   ```
2. 用浏览器直接打开外部仓库下的 `local/seraph-workbench.html`，按需补录：
   - 角色：**转生次数**（`reincarnation`）、**称号等级**（`title_rank`）
   - 风格：**开花**（`blossomed`）、**潜能节点**（`latent_nodes` 0–15）、**宝珠是否完成**（`orb_complete`）及用于继承的低星 S/A 风格
   - **宝玉技习得**（`orb_activation`）与 **装备库存**（增幅器/芯片/戒指/耳环/手环/项链/专属魂/宝玉/吊饰及开孔属性）
3. 在工作台中导出 JSON，覆盖保存为 `local/seraph-account.json`（位于外部 `hbr-planner` 目录下）。
4. 后续每次在 Seraph 更新突破或新卡后执行 `export-account`，会自动**增量合并**，保留上述全部精细补录字段。

## 命令行用法

```sh
node plugins/hbr-planner/cli.mjs status
node plugins/hbr-planner/cli.mjs update
node plugins/hbr-planner/cli.mjs fetch --event 108 --missions
node plugins/hbr-planner/cli.mjs map-roster --dry-run
node plugins/hbr-planner/cli.mjs export-account
node plugins/hbr-planner/cli.mjs sync-battles --event 108 --at 2027-01-01T14:00+09:00
node plugins/hbr-planner/cli.mjs score --event 108 --mode normal --at 2027-01-01T14:00+09:00 --turn 7 --rule A --no-break --target 2800000
node plugins/hbr-planner/cli.mjs warmup
node plugins/hbr-planner/cli.mjs scout --event 108 --mode ex --at 2027-01-01T14:00+09:00 --rule D --targets 1600000,1800000
node plugins/hbr-planner/cli.mjs audit ../hbr-planner/examples/plan.json
node plugins/hbr-planner/cli.mjs panel YBungo03 --all-nodes
node plugins/hbr-planner/cli.mjs mechanics decay --total 2000000000
node plugins/hbr-planner/cli.mjs mechanics incoming --con 600 --spr 550 --morale 5 --single --enemy-power 3000 --border 1000 --rate 1.2 --attack-buff 0.3 --hit-count 3 --roll 1.1 --mitigation 0.5
node plugins/hbr-planner/cli.mjs mechanics hit_points --base 100 --landed 5 --native 5 --drive 0.2,0.5,1,5
node plugins/hbr-planner/cli.mjs mechanics effective_cost --base-sp 12 --reduction 1
node plugins/hbr-planner/cli.mjs loadout-check --style YBungo03
node plugins/hbr-planner/cli.mjs loadout-check --plan ../hbr-planner/examples/plan.json
node plugins/hbr-planner/cli.mjs teams spec.json
node plugins/hbr-planner/cli.mjs workbench --out local/seraph-workbench.html --overwrite
node plugins/hbr-planner/cli.mjs solve-ex --event 108 --at 2027-01-01T14:00+09:00 --rule D --target 1800000 --out local/ex_solve
node plugins/hbr-planner/cli.mjs verify-ex ../hbr-planner/local/ex_solve/proposal.json --event 108 --at 2027-01-01T14:00+09:00 --rule D --target 1800000 --out local/ex_verify
```
