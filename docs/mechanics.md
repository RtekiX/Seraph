# Heaven Burns Red (HBR) Core Mechanics Reference (Ver. 5.11.0+ / 2026)

This reference documents the verified Ver. 5.11.0+ damage formula, Destruction Rate rules, Elemental Transcendence Gauge (`超越ゲージ`), Squad Sync Gauge (`部隊シンクロ`), and endgame mode mechanics. For the full systematic Chinese guide (including buff consumption matrix, damage curve tables, and scoring formulas), see `Seraph/docs/hbr-mechanics-bible.md` and `Seraph/docs/rules-and-scoring.md`. Always verify numerical projections via script (e.g., `Seraph/scripts/calc-damage.mjs`) rather than estimating.

---

## 1. Damage Formula (Ver. 5.11.0+)

### 1.1 Core Principle
- **Within the same bucket**: **Additive (`+`)**
- **Across different buckets**: **Multiplicative (`×`)**
- **Stack limit**: Most active buffs/debuffs cap at **2 stacks** (skills tagged `non-stacking 2×` / `単独発動` occupy both slots by themselves). Only **1** Field/Zone can be active on the battlefield at a time.

### 1.2 Base Potency & Stat-vs-Border Curve
Let $S$ be the weighted attack stat (including in-battle bonuses such as Score Attack bonus `+30`/`+15`, Morale `+5/Lv`, Squad Sync up to `+50`, etc.):
- **HP-eff skills**: $S = \frac{2 \times \text{STR} + \text{DEX}}{3}$
- **DP-eff skills**: $S = \frac{\text{STR} + 2 \times \text{DEX}}{3}$
- **Standard skills**: $S = \frac{\text{STR} + \text{DEX}}{2}$ (or single stat such as `1×INT` / `1×VIT` / `1×LCK` as listed on `hbr.quest`)

Let $B_{\text{eff}} = \text{Enemy Border} - \max(\text{StatDown},\; 50\text{ if Crit})$ *(unified with official Ver. 6.14.0 `battle_config.json` & `hbr-planner`: Crit `-50` and StatDown `-100` take `max` and do **NOT** stack!)*
- **StatDown Priority (`max` with Crit `-50`, never stacks)**: `ハッキング / 魔王への畏怖 / 蝕 (-100)` > `禍 / Disaster Lv.10 (-70, eternal/unremovable)` > `Crit (-50)` > `厄 / Misfortune (-20, overridden by Crit -50)`. Recasting the same status refreshes duration (or raises level for `禍`).
- **Admiral Passive (`BorderRefPDownByAdmiral`)**: `50` (e.g., `雷光の加護` / `灼熱の加護` / `銀氷の加護`) lowers **enemy offensive stats on enemy turn start** (mitigating incoming damage), **NOT** enemy defensive Border!
- **Piecewise Base Damage** (for skill with $P_{\min}, P_{\max}, \text{Cap}$ and $\Delta = S - B_{\text{eff}}$):
  1. $\Delta \ge \text{Cap}$: $\text{Base} = P_{\max} \times (1 + 0.0025 \times (\Delta - \text{Cap}))$ *(official `MAX_POWER_GRAD_ATTACK = 25`; optional `clampAtCap: true` conservative mode clamps at $P_{\max}$).*
  2. $0 \le \Delta < \text{Cap}$: $\text{Base} = P_{\min} + (P_{\max} - P_{\min}) \times \frac{\Delta}{\text{Cap}}$
  3. $\Delta < 0$: Linear drop across full $\text{Cap}$ down to `1` damage per hit (matching `hbr/mechanics.py`):
     $$\text{Base} = \max\!\left(1,\; P_{\min} \times \left(1 + \frac{\Delta}{\text{Cap}}\right)\right)$$
- **1B Single-Skill Damage Decay (`battle_config.json`)**: Above `1,000,000,000`, credited single-skill damage compresses via $\lfloor 2{,}000{,}000{,}000 - 2{,}013{,}752{,}707 \cdot e^{-7 \times 10^{-10} \cdot \text{Total}} \rfloor$.
- **Strict `1.0×` Rule**: Always validate DP Breaks and HP Kills strictly at `1.0×` formula output. Never apply ad-hoc global multipliers (like `×2.75`) to justify an otherwise failing break or kill. If a Debuffer's weighted `(INT+LCK)/2` is below `Enemy Border - StatDown`, use the skill's **minimum floor** potency (e.g., `42%` Fragile, `30%` DEF Down, `45%` Elem DEF Down).

### 1.2b Calibrated Account Stat Estimation Model (`hbr.quest` + 4 User Anchors)
When exact stats are not yet recorded in `roster.json`, estimate maxed-account stats from each character's `maxLB` across owned styles, the specific style's `LB`, initial SS1 LB4 (`+10%`), and `hbr.quest` `STATUS GROWTH` template:
1. **Shared Character Level Cap (`CLv`)**: `140 + 10 × maxLB(character)` (`LB0 = 140`, `LB1 = 150`, ..., `LB4 = 180`).
2. **White Base (`Base`)**: `80 + CLv` (`= 220 + 10 × maxLB(character)`, reflecting Lv + Rebirth `+20` + Soul `+25` + Latent `+30` + Title/Misc).
3. **Style Multiplier (`Mult`)**: `(1 + 0.10 × styleLB) × (1.10 if initial SS1 is LB4 else 1.00)`. *(Note: Launch initial SS1 LB4 gives `+10%` All Stats across all styles of that character; welfare/newer-only styles like `手塚咲 希望の暁` do not have this.)*
4. **Role `STATUS GROWTH` Templates (`hbr.quest` verified `%g, +flat`)**:
   - `STR_VIT` (`Attacker / Blaster`): `STR (+70%, +39)`, `VIT (+60%, +39)`, `INT (+50%, +35)`, `DEX (+40%, +35)`, `SPR/LCK (+55%, +37)`.
   - `DEX_LCK` (`Breaker / Standard Debuffer`): `DEX (+70%, +39)`, `LCK (+60%, +39)`, `VIT/INT (+55%, +37)`, `STR/SPR (+40%/+50%, +35)`.
   - `INT_SPR` (`Buffer / Admiral / Defender / INT Debuffer like 瑞原藍娜`): `INT (+70%, +39)`, `SPR (+60%, +39)`, `STR/DEX (+55%, +37)`, `LCK (+50%, +35)`, `VIT (+40%, +35)`.
5. **Account Gear (`Equip`)**: Balanced average `=+140` (`Booster + Chips + Orb + Charm`), with focused primary-stat carry builds (Rings + STR/DEX Chips) reaching `+40 ~ +56` higher on their primary stat (verified against real account panels: Tezuka LB1 `655/531`, Monaka LB1 `728/572`, Karen LB4 `860/771`, Bungo LB4 `660/854`, Fubuki LB3 `842/691`).
6. **Mandatory Stat Requirement Annotations**: Every rotation must list required target weighted stats (`(2×STR+DEX)/3`, `(STR+2×DEX)/3`, `INT/LCK`, `INT Cap`) and any gap from the estimated baseline.

### 1.3 Multiplier Buckets (Ver. 5.11.0+ / July 2025 Battle Overhaul)
$$\text{Final Damage} = \text{Base} \times \text{B}_{\text{atk}} \times \text{B}_{\text{deb}} \times \text{Crit} \times \text{Funnel} \times \text{Weakness} \times \text{Eff} \times \text{DR} \times \text{OD} \times \text{Token} \times \text{RNG}(0.9\sim1.1)$$

| Bucket | Composition | Stacking Rule | Ver. 5.11.0+ Notes |
|---|---|---|---|
| **$\text{B}_{\text{atk}}$: Attack Buff Bucket (Unified)** | `1 + Skill ATK Up + Elem Skill ATK Up + Field/Zone + Mind's Eye + 山脇様のしもべ (+40%) + Charge (+20%~30%, 1 stack) + Transcendence (+300%) + Morale/Passives` | **ALL Additive** | Ver. 5.11.0 compressed Field, Mind's Eye (including `山脇様のしもべ`, same Mind's Eye family!), Skill ATK Up, and Elem Skill ATK Up into one additive attack bucket. Skill ATK & Elem ATK cap at 2 stacks (1 if `non-stacking 2×`); only 1 Field/Zone active. **`+20%` Buff-Effect Up** (Transcendence / High Boost / Orb) multiplies **only** `Skill ATK Up` and `Elem Skill ATK Up` — **NOT** Field, Mind's Eye, Servant, or Crit DMG. |
| **$\text{B}_{\text{deb}}$: Defense Debuff Bucket (Unified)** | `1 + DEF Down (turn) + Elem DEF Down (turn) + Permanent DEF/Elem DEF Down (separate species) + DP DEF Down + Fragile (turn & permanent separate species)` | **ALL Additive** | Ver. 5.11.0 compressed DEF Down, Elem DEF Down, and Fragile into one additive defense-debuff bucket. **Permanent debuffs** are a **separate species** and are **NOT** overwritten by 2× turn-based debuffs. **Official Ver. 6.14.0 (`hbr/ex_damage.py`)**: `debuffEffectUp` (`MAX_DEBUFF_UP = 20%` / Resonance / Erosion) multiplies **both** DEF/Elem DEF Down and Fragile (jewel adds `1 + 0.02×J`). |
| **Crit** | `1.50 + Crit DMG Up + Elem Crit DMG Up` | **Independent Multiplicative** | Normal Crit DMG (2-stack cap) and Elem Crit DMG (2-stack cap) add inside the Crit bucket; Border `-50`. Base Crit Rate (`6.14.0 battle_config.json`): `base = 1.5%`, `coeff = 0.04%/pt`, `max = 10.0%` (still rely on Crit Rate buffs/Charge/Transcendence in practice). Transcendence's `+100%` Crit DMG is `non-stacking 2×` (`単独発動`) and does **not** stack with Monaka's `+150%` `non-stacking 2×` (highest 2-stack wins). |
| **Funnel (`連撃`)** | `1 + Hits × PerHit` | **Independent Multiplicative** | Ver. 5.11.0 nerfed per-hit potency by ~40% (Small `6%`, Med `12%`, Large `25%`, XL `50%`, max 2 stacks), but **kept Funnel as an independent multiplicative bucket** — also generates extra hits for OD gauge & DR! |
| **Weakness & Resist Down** | `(1 + PhysWeak) × (1 + BaseElemWeak + ElemResistDown)` | **Independent Multiplicative** | Physical affinity and Elemental affinity **multiply** (`1.5 × 2.0 = 3.0×`, `1.5 × 1.5 = 2.25×`). Base Elemental weakness and Elem Resist Down **add** (e.g., `-150%` weak + `-45%` Elem Resist Down = `2.95×`). Resistance cancellation resets positive resist to `0%` before applying resist down (except Absorb). *(Note: `山脇様のしもべ +40%` belongs in **Mind's Eye → $\text{B}_{\text{atk}}$**, NOT Weakness!)* |
| **HP / DP Efficiency** | `1 + HP Eff` or `1 + DP Eff` | **Independent Multiplicative** | Only applies against HP or DP respectively (e.g., `×1.50` vs HP). |
| **Destruction Rate (`破壊率`)** | `Current DR / 100%` (e.g., `600%` → `×6.00`) | **Independent Multiplicative** | Only applies to HP after DP is broken. |
| **Overdrive (`OD`)** | Normal Mode: OD1 `×1.10`, OD2 `×1.20`, OD3 `×1.30` / EX Mode: Lv1 `×1.5`, Lv2 `×2.5`, Lv3 `×3.0`, Lv4 `×3.5`, Lv5 `×4.0` | **Independent Multiplicative** | Selectable consumption level with excess gauge retained. **Hard Cap: Total OD levels used across a single battle is capped at `9` levels** (e.g., at most `1× OD5 + 1× OD4 = 9`, or `3× OD3 = 9`). |
| **Token Scaling** | Skill-specific (e.g., `+16%` dmg per token) | **Skill Potency / Separate** | Applies to token-scaling skills. |

### 1.3b Buff Consumption & Stat Scaling Quick Rules
- **Skill Attack only** (safe to Normal Attack): Skill ATK Up, Elem ATK Up, Mind's Eye, Charge (`1` stack max), Funnel (post-update).
- **Both Normal & Skill Attack** (Normal Attack consumes stack!): Crit Rate Up, Crit DMG Up. Counterattacks may also consume Normal-consumable buffs.
- **Buff/Debuff Stat Soft Caps**: Ver. 5.11.0+ removed hard INT/LCK caps in favor of heavy attenuation above `160 + SP×8` (buffs) and `Enemy Border + 105 + SP×3` (debuffs/attacks, plus orb offsets). Fragile scales noticeably with `LCK`/`INT`.
- **Empirical Forensic Verification (SA #108 Real Screenshots, 2026-12-27)**:
  Real T3 Main tests with measured `命吹雪 LB3` (`STR 842 / DEX 691`, `SLv 20/20`, Thunder Transcendence ON, `祈りの花`, `最高潮`, `蓝娜 #1`, `T1 永续脆弱`, `0T 山脇 -100`, no `しもべ`, no `霹靂`, no `OD`) produced **`7,662,677`** without Funnel and **`12,800,562`** with evolved `無中生有+` (`5×25%`).
  - Old `B1×B2×B3×B4` model predicted `16.13M–19.00M` / `31.55M–36.48M` (`+110% ~ +185%` over-estimate — **disproved**).
  - Unified **`B_atk × B_deb`** reproduces both screenshots cleanly: Conservative (`tb = 1.0`): **`6.42M` / `12.39M`** (`-3.2%` vs real `12.80M`); Realistic (`tb = 1.2` on Skill/Elem ATK & DEF/ElemDEF only): **`7.52M`** (`-1.8%` vs real `7.66M`) / **`14.55M`** (within HBR's `±10%` RNG of `12.80M`).

### 1.4 Destruction Rate (`破壊率`) Formula
$$\Delta \text{DR} = \text{Skill\_DR} \times \text{Enemy\_DR\_Rate} \times (1 + \text{DR\_Up\_Buffs}) \times (1 - \text{Enemy\_DR\_Resist})$$
- Damage dealt (even `1` damage) does **not** affect DR gain! (e.g., Monaka's `0 SP` Double `裂斬` has `DR 22.4` AoE → `+112%` AoE DR against a `5%` enemy with 0% DR resist even if Monaka deals 1 damage).
- **Super Down (`スーパーダウン`, Karrie `ナイトキルエッジ`)**: On inflicting Down *or hitting an already-Downed enemy*, instantly snaps DR to current Max DR (completely bypassing DR Resistance!) and raises Max DR by `+300%` until Down ends.
- **DR Cap Stacking Rule**: `強ブレイク (+300%)` and `超ダウン (+300%)` **stack with each other** (`+600%`, e.g., EX `600% → 1200%` during Down). However, **Burst DR cap (`+300%`) from either Elemental Transcendence (`超越ゲージ 100%`) or Squad Sync (`部隊シンクロ 1000%`) does NOT stack with `強ブレイク` or `超ダウン`** (max `+300%` → `900%`), nor do duplicate applications of the same state stack.
- **Inscription (`刻印`, `KAsakura10` `カースマーク`)**: Turn-start passive applies eternal/unremovable Inscription that accumulates all attack damage dealt while marked (including DP overkill, excluding fixed-% HP damage such as Graviton) up to `SPECIAL_STATUS_INSCRIPTION_MAX_DAMAGE = 2,000,000,000` (`2.0B`). The `0 SP` EX skill `幽界ゴーストマーチ` detonates the stored damage inside the same burst window and goes through its own independent `1B` decay curve (`2.0B → 1.503B` credited).

---

## 2. Tactics Slot (`タクティクス枠`): 属性量表 vs. 队伍量表

In the pre-battle squad Tactics Slot, **Elemental Transcendence Gauge (`超越ゲージ`)** and **Squad Sync (`部隊シンクロ`)** are **mutually exclusive** (choose one).

### 2.1 属性量表 — Elemental Transcendence Gauge (`超越ゲージ(火/氷/雷/光/闇)`)
- **Requirement**: Strictly requires the matching **Elemental SSR ADMIRAL** (`NNanase04` Thunder / `RKayamori11` Ice / `YShirakawa10` Fire / `MNikaido07` Dark / `IcOhshima07` Light; max 1 `ADMIRAL` per squad). Null-element Admirals (e.g., `EAoi07` / `MYanagi06`) do **not** unlock any Elemental Transcendence Gauge.
- **Charging (`6.14.0 define_values.json`)**: Mixed off-element allies are allowed in-game; battle-start `+15%` per matching-element style (`4` = `60%`, `5` = `75%`, `6` = `90%`); normal attack / Admiral command = `+1%` (`100`); regular skill = `+4%` (`400`); **EX skill = `+10%` (`1000`)**; Extra Turn charges at `100%`.
- **100% Activation Effects (automatic, PERMANENT)**:
  1. **OD Gauge `+100%`** (instant)
  2. **Burst State** (matching-element attacks): Guaranteed Critical Hit, Crit DMG `+100%` (non-stacking), Max DR **`+300%`** (e.g., EX base `600% + 300% = 900%`; does not stack cap with `強ブレイク` or `超ダウン`)
  3. **Attack Power `+300%`** (additive in `B_atk`)
  4. **Destruction Rate gain `+10%`**
  5. **Attack Up skill effects `+20%`** & **Debuff skill effects `+20%`** (only Skill/Elem ATK Up and DEF/Elem DEF Down; `debuffEffectUp` also multiplies Fragile per `hbr/ex_damage.py`)

### 2.2 队伍量表 — Squad Sync (`部隊シンクロ` / `シンクロゲージ`)
- **Requirement**: Set a Squad (`31A`, `31B`, `31C`, `30G`, `31D`, `31E`, `31F`, `31X`). **Mixed squads are fully allowed (NOT locked to 6 same-squad members)** — **only members of the selected squad** receive the Sync bonuses (`SP -1`, High Boost, All Stats up to `+50`, Burst, and backline actions at `1000%`) and charge the Sync gauge.
- **Permanent Baseline Effects (from T1, selected-squad members only)**: Skill SP `-1`, High Boost (`+20%` ATK Buff / `+20%` Debuff / `+50%` Recovery; **never adds SP cost**), All Stats Up `30 + 2×Lv` up to **`+50`** at Lv.10 (stacks with Morale `+50`).
- **Charging & Decay (`0% ~ 1000.0%`)**: Initial rate by Lv (`Lv.1=0%`, `Lv.2=100%`, `Lv.3=200%`). Charged by **`+50%` per action + `+3%` per hit** (normal 3 hits = `+9%`), Extra Turns, Follow-up Attacks (`追撃` = fixed `+50%`). Taking damage decays current Sync Rate by **`floor(sync × 97 / 100)` per hit**.
- **1000% MAX Effects**:
  1. Unlocks **backline simultaneous actions for selected-squad members only** (off-squad guests like `KAsakura10` Inscription or `RKayamori09` Diva **cannot** act from the backline and must be placed on the frontline on the burst step).
  2. **Burst State**: Guaranteed Crit + Crit DMG **`+100%`** (non-stacking `単独発動`) + **Max DR `+300%`** (`600% → 900%`; does not stack with `強ブレイク` or `超ダウン`).
  3. **OD Gauge `+100%`** (once per battle).
  4. **`FULL_HIGH_BOOST_ATTACK_UP = +180%`** + `HIGH_BOOST_GIVE_DEBUFF_UP = +20%`.

---

## 3. Endgame Modes Quick Reference

1. **Score Attack (积分挑战)**:
   - **Formula**: `(Difficulty Base + No Break Bonus + Turn Max Damage Bonus) × Turn Bonus × Grade Rule Multiplier`.
   - **Normal Mode (Lv.40 + Rule `×1.35`)**: Base `700,000` + No Break `150,000` + Damage Score (linear up to Damage Cap, logarithmic decay above, inversely scaled with Max DR since SA #78+). Full rewards typically `2,800,000`.
   - **EX Mode (Rules A–D / E–H: `+50/+100/+150/+200` → `×1.40/×1.85/×2.35/×3.00`)**: No No-Break Bonus; OD Lv.5 (`×4.0` dmg); **9-level hard cap**; custom seasonal OD charging rules; relaxed damage decay vs Normal.
2. **Anachronies EX (異時層 EX)**: Requires **2 independent squads (12 distinct characters)**.
3. **Astrarium / Stellar Sweeps (恒星掃戦線)**: Multi-element coverage and high Border penetration.
4. **Seraph Encounter (セラフ遭遇戦演習)**: Multi-wave carryover and wave-clear scoring.

---

## 4. Rotation Execution, Non-Damage Rules & Pitfall Guardrails

- **Exact Turn & Within-Action Execution Order (`hbr/replay.py`)**:
  `0-turn skills → Switch (forbidden in Extra Turns!) → Pre-selection SP/EP snapshot check (cannot borrow mid-turn refunds) → Non-attack skills (hits == 0, left→right) → Attack skills (hits > 0, left→right) → Follow-ups → Extra Turn (no seat swap, no chaining) → [≤1× Interrupt OD] → Post-action DP recovery (ReviveDp, capped at maxdp) → Enemy Phase → End-of-turn tick`.
- **Interrupt OD Dual Prerequisite (`後置 OD` / `割り込みOD`)**: Max **1** Interrupt OD per natural turn, AND requires BOTH: (1) previous window already had required OD gauge at selection start (`od_ready`), AND (2) previous window contained at least one attack action (no pure-support interrupt).
- **Admiral / Cooldown / Double-Action**: Admirals **cannot** select `normal` attack (use fixed command skill). Cooldown (`interval_turn`) checks natural-turn delta. Full-DP double action (`ByakkoDoubleActionAttackSkill`) requires `dp >= maxdp` and consumes **2** `use_count` per cast.
- **All-SP & EP Resource Rules (`hbr/cost.py`)**:
  - `cost: "all"` (`sp_cost == -1` + `AttackBySp`): requires `≥1 SP` before selection, cannot use fixed/conditional reductions, drains **all SP at execution time including mid-turn refunds from earlier non-attack skills in the same action**.
  - **EP Ledger**: separate from SP; ignores SP reductions; `+turn` only on natural turn start; OD start adds `od` up to `od_cap`; **truncated back to normal `cap` after exiting the last OD action + its Extra Turn**.
  - **SP Cap**: natural `+2` & refunds clamp at `sp_cap` (default 20, or Eternal passive e.g. 30); OD start SP (`+5/+12/+20`) **bypasses normal cap**. `HIGH_BOOST_INCREASE_SP = 0` in 6.14.0 (Squad Sync never adds SP cost; standalone `highboost` in `cost.py` conservatively checks `+2` and conflicts with reduction).
- **Effect Timing (`parts[].hits`) & Buff Countdown**:
  - `Before` hits apply before this cast's damage; `Main 99` hits apply **after** all damage hits of this cast (so a double-action's 1st cast misses its own debuff, 2nd cast gets it).
  - Enemy debuffs freeze during OD/Extra Turns; **ally `PlayerTurnEnd` ATK buffs tick down in Extra Turns ONLY on acting units** (`AllyFront` and `AllyAll` pick highest active value independently without extending short stronger grants).
  - **Half-DP conditions (`DpRate() >= 0.5`)** must be checked per action, never assumed permanent.
- **Exact Panel, Gear, Support & Skill Slots (`hbr/panel.py` / `hbr/loadout.py`)**:
  - White stat: `low + positive_round((high - low) × (min(200, char_lv + style_lv) - 1) / 199) + reincarnation`. `latent_nodes` (`+2/lv`, 0–15) & `owned_common` add **before** style multipliers (`ceil_ratio`); gear & support **never** multiply by style ratio.
  - Title ranks `1–15`: `5/9/14/15` give `+50 DP`; others `2..15` except `10` give `+1` to all 6 stats. Blossomed (`開花`): `+10%` six stats + `+1` skill slot.
  - Skill slots: `3 + sum(reincarnation >= 1,5,10,20) + (Admiral?1:0) + (blossomed?1:0)` (**passives & fixed Admiral command count toward slots**).
  - Inheritance requires `generalize == true` for `is_restricted` skills; evolved skills require `SkillEvolution`; Orb skills require `orb_activation` or equipping the Orb (2 unlearned Orbs on one character = illegal).
  - Support: `ceil(naked / 10)` (no gear, no SP transfer), compatible element, **Resonance only on `SSR` main styles**, distinct character from the 6 mains.
  - Gear: Soul `Acc.Soul.<style_id>` (`5 + 4×lv`); Relic `Acc.COrb.<chara_label>01`; 6 distinct Charm stat slots (normal/high share slot); role-gated effects inactive on wrong role; master `CriticalRate` is `/100` (`20/40/60` = `0.2/0.4/0.6%`) vs socket `critical_rate` direct %; Earrings split DP vs HP curves; Event bonuses take single highest `priority`.
- **OD Hundredths, Incoming Damage, Ailments & Key Status Constants**:
  - OD integer hundredths (`1% = 100`): `floor(base × (1 + support + drive_rate)) × landed_hits`, with Drive curve interpolated over **native** hits then multiplied by **landed** hits.
  - Incoming damage (`hbr/mechanics.py` `incoming`): single `(2×VIT+SPR)/3`, AoE `(VIT+2×SPR)/3`, `+5×morale`, enemy `AttackUp` additive, mitigation = passive/gear/mark product × lowest 2 active mitigation buffs, `ceil(power) + hit_count - 1` at `1.1×` roll; un-taunted single-target conservatively hits all 3 frontliners. `ReviveDp` caps at `maxdp`, `MAX_POWER_GRAD_HEAL = 5`.
  - Ailments: `paralysis` (cannot act), `confusion` (`50%` self-dmg, do not rely on selection), `seal` (`normal` only), `no_swap` (cannot cross front/back).
  - Status constants (`define_values.json`): **Morale** `+5 stats/lv` AND **`+5% ATK/lv`** (max `+50` & `+50%`); **Fire Mark** `+30% ATK`, `+10% DR gain`, `+30% Crit Rate`, `+30% Crit DMG`, **`10% DMG reduction`**, **`+1 SP/T` front**; `Hacking/Fear/Undermine = -100`, `Misfortune = -20`, `FightingSpirit = +20`, `Talisman = -10/lv`, `Disaster = -7/lv`, `Venom = -2/lv`, `Resonance = +50`, `MemorySpirit = +20`; `鬼神化` `3T` / `1T` CD / `3` uses / `3×25%` Funnel / `+120%` Mind's Eye / `+15%` OD.
  - EX verification: 144-scenario discrete sweep (`3×3×2×2×2×2`) + prevent premature kill on high roll starving the final finisher window.
- **`鬼神化` Turn Count**: Main, Additional, and OD turns all count toward the 3-turn limit → mandatory 1-turn Recoil in backline.
- **`夏色ハイテンション` Guard**: Cannot cast if any ally has `0 DP`. Cast before self-DP-sacrifice skills.
- **Command-Phase-Start `0 SP` Down Rule**: Evaluated strictly at command-selection start (`ダウン中 0SP`). Breaking DP mid-phase does not make later slots `0 SP` in the same phase.
- **`宿る想い` Extra-Turn Half-SP Rule**: Applies **only to `宿る想い` itself** (`8÷2-1 = 3 SP`, `+3 EP`), NOT to teammates.
- **Aoi `エンジェルズ・ウィング` Trap**: Track Invincible hit stacks (2) separately from AoE Cover duration (2–3T).
- **Enemy Self DEF Up / Stun / Corrosion**: Never burst into unstripped Self DEF Up; park core units in backline on Stun turns; block/absorb Corrosion.
- **EX Dual-Boss Rule**: Reserve `OD5` for Boss A and `OD4` for Boss B (strict `9`-level cap); compare Grade Rule H vs G/F quantitatively if stats sit on the Border slope.
