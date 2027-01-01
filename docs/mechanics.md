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

Let $B_{\text{eff}} = \text{Enemy Border} - \text{StatDown} - 50\text{ (if Crit)}$.
- **StatDown (`ハッキング` / `魔王への畏怖` / `蝕` / `厄`)**: **Does NOT stack with itself** (max `-100` from Hacking/Fear/Undermine; recasting refreshes duration).
- **Piecewise Base Damage** (for skill with $P_{\min}, P_{\max}, \text{Cap}$):
  1. $S \ge B_{\text{eff}} + \text{Cap}$: $\text{Base} = P_{\max}$ *(Ver. 5.11.0+ removed the strict hard cap in favor of heavily attenuated soft diminishing returns above the threshold; conservative `1.0×` calculations still treat $P_{\max}$ as the verified baseline.)*
  2. $B_{\text{eff}} \le S < B_{\text{eff}} + \text{Cap}$: $\text{Base} = P_{\min} + (P_{\max} - P_{\min}) \times \frac{S - B_{\text{eff}}}{\text{Cap}}$
  3. $S < B_{\text{eff}}$: Drops steeply to `1` damage per hit at $S \le B_{\text{eff}} - \frac{\text{Cap}}{2}$:
     $$\text{Base} = \max\!\left(1,\; P_{\min} \times \left(1 - \frac{B_{\text{eff}} - S}{\text{Cap}/2}\right)\right)$$
- **Penetration Critical (`貫通クリティカル`)**: Guarantees Critical Hit (`-50` Border) and deals fixed `400%`/`450%`/`500%` omni-weakness damage regardless of resistances, triggers Mind's Eye & Fragile, does NOT get elemental buffs/fields (except non-elemental fields like Rice Field), **and still checks against `Enemy Border + Cap`** (does NOT ignore Border).
- **Skill Level (`SLv`)**: Raising skill level from Lv.1 to Lv.10/20 adds `+15% ~ +25%` max potency (`hbr.quest` defaults to Lv.10; maxed `SLv 20` raises `Pmax` by roughly `+18%` over Lv.10). Does not affect Destruction Rate gain.
- **Strict `1.0×` Rule**: Always validate DP Breaks and HP Kills strictly at `1.0×` formula output. Never apply ad-hoc global multipliers (like `×2.75`) to justify an otherwise failing break or kill. If a Debuffer's weighted `INT/LCK` is below `Enemy Border - StatDown`, use the skill's **minimum floor** potency (e.g., `42%` Fragile, `30%` DEF Down, `45%` Elem DEF Down).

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
| **$\text{B}_{\text{deb}}$: Defense Debuff Bucket (Unified)** | `1 + DEF Down (turn) + Elem DEF Down (turn) + Permanent DEF/Elem DEF Down (separate species) + DP DEF Down + Fragile (turn & permanent separate species)` | **ALL Additive** | Ver. 5.11.0 compressed DEF Down, Elem DEF Down, and Fragile into one additive defense-debuff bucket. **Permanent debuffs** (e.g., Megumi perm `-29%` Thunder DEF Down, perm `+30%` Fragile) are a **separate species** and are **NOT** overwritten by 2× turn-based debuffs (e.g., 2× Aina). **`+20%` Debuff-Effect Up / `侵食` (+25%)** multiplies **only** DEF Down & Elem DEF Down — **NOT** Fragile. |
| **Crit** | `1.50 + Crit DMG Up + Elem Crit DMG Up` | **Independent Multiplicative** | Normal Crit DMG (2-stack cap) and Elem Crit DMG (2-stack cap) add inside the Crit bucket; Border `-50`. Base Crit Rate without buffs is near 0% (`LCK` does not give universal crit rate). Transcendence's `+100%` Crit DMG is `non-stacking 2×` (`単独発動`) and does **not** stack with Monaka's `+150%` `non-stacking 2×` (highest 2-stack wins). |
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

---

## 2. Tactics Slot (`タクティクス枠`): 属性量表 vs. 队伍量表

In the pre-battle squad Tactics Slot, **Elemental Transcendence Gauge (`超越ゲージ`)** and **Squad Sync (`部隊シンクロ`)** are **mutually exclusive** (choose one).

### 2.1 属性量表 — Elemental Transcendence Gauge (`超越ゲージ(火/氷/雷/光/闇)`)
- **Requirement**: Include the corresponding Elemental **ADMIRAL** (max 1 `ADMIRAL` per squad).
- **Charging**: Battle-start `+15%` per matching-element style (`5` = `75%`, `6` = `90%`); `+4%` per action by a matching-element style.
- **100% Activation Effects (automatic, PERMANENT)**:
  1. **OD Gauge `+100%`** (instant)
  2. **Burst State**: Guaranteed Critical Hit, Crit DMG `+100%` (non-stacking), Max DR `+300%` (does not stack cap with Super Down)
  3. **Attack Power `+300%`** (additive in `B_atk`)
  4. **Destruction Rate gain `+10%`**
  5. **Attack Up skill effects `+20%`** & **Debuff skill effects `+20%`** (only Skill/Elem ATK Up and DEF/Elem DEF Down)

### 2.2 队伍量表 — Squad Sync (`部隊シンクロ` / `シンクロゲージ`)
- **Requirement**: Set a Squad (`31A`, `31B`, `31C`, `30G`, `31D`, `31E`, `31F`, `31X`). **Mixed squads are allowed**, but only members of the selected squad receive its bonuses.
- **Permanent Baseline Effects (from T1)**: Skill SP `-1`, High Boost (`+20%` ATK Buff / `+20%` Debuff / `+50%` Recovery), All Stats Up scaling up to **`+50`** (stacks with Morale `+50`).
- **Charging & Decay (`0% ~ 1000.0%`)**: Initial rate by Lv (`Lv.1=0%`, `Lv.2=100%`, `Lv.3=200%`). Charged by actions, Extra Turns, Follow-up Attacks (`追撃` = fixed `+50%`). Taking damage decays current Sync Rate by **`3%`**.
- **1000% MAX Effects**: Unlocks backline simultaneous actions (up to 6 acting in 1 turn), Burst State (Guaranteed Crit + Crit DMG Up), OD Gauge `+100%` (once).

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

## 4. Rotation Execution & Pitfall Guardrails

- **Turn Order**: 0-turn skills → Switch → Main Slots 1→2→3 → Follow-ups → Self Additional Turn (`追加ターン`) → (at most 1× Interrupt OD) → Enemy Phase → End-of-turn debuff tick.
- **No Chained Interrupt ODs (`后置 OD 不可连续发动`)**: Only 1 Interrupt OD may fire between player actions and Enemy Phase.
- **`鬼神化` Turn Count**: Main, Additional, and OD turns all count toward the 3-turn limit → mandatory 1-turn Recoil in backline.
- **`夏色ハイテンション` Guard**: Cannot cast if any ally has `0 DP`. Cast before self-DP-sacrifice skills.
- **Command-Phase-Start `0 SP` Down Rule**: Evaluated strictly at command-selection start (`ダウン中 0SP`). Breaking DP mid-phase does not make later slots `0 SP` in the same phase.
- **`宿る想い` Extra-Turn Half-SP Rule**: Applies **only to `宿る想い` itself** (`8÷2-1 = 3 SP`, `+3 EP`), NOT to teammates.
- **Aoi `エンジェルズ・ウィング` Trap**: Track Invincible hit stacks (2) separately from AoE Cover duration (2–3T).
- **Enemy Self DEF Up / Stun / Corrosion**: Never burst into unstripped Self DEF Up; park core units in backline on Stun turns; block/absorb Corrosion.
- **EX Dual-Boss Rule**: Reserve `OD5` for Boss A and `OD4` for Boss B (strict `9`-level cap); compare Grade Rule H vs G/F quantitatively if stats sit on the Border slope.
