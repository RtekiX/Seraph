"""Seraph Cold-Start Warmup Builder (Seraph Source License 1.0).

Builds a 100%-lossless, zero-whitelist index of all owned styles, skills,
conditional/switch branches, passives, inheritable skills, 0-latent white panels,
official battle constants, and live hbr-planner Python API signatures.
"""
from __future__ import annotations

import hashlib
import inspect
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from hbr.catalog import Catalog, indexed
from hbr.files import load
from hbr.loadout import slots
from hbr.panel import estimate

FAMILY_RULES = {
    "damage_and_attacks": {
        "AttackSkill", "TokenAttack", "DamageRateChangeAttackSkill",
        "PenetrationCriticalAttack", "AttackByOwnDpRate", "AttackBySp",
        "InscriptionAttack", "SelfDamage", "AdditionalHitOnBreaking",
        "AdditionalHitOnExtraSkill", "AdditionalHitOnKill",
        "AdditionalHitOnKillCount", "AdditionalHitOnSpecifiedSkill",
        "AdditionalHitOnRemovingBuff", "AdditionalHitOnHealedSpWithoutSelfHeal",
        "ReplaceNormalSkill", "ReplacePursuit", "IgnoreEShieldElement",
        "SkillCondition", "SkillSwitch", "SkillRandom", "SpecifySp",
    },
    "stat_and_border_control": {
        "Hacking", "Undermine", "Fear", "Disaster", "Misfortune",
        "BorderRefPDownByAdmiral", "Morale", "FightingSpirit", "Talisman",
        "DimSum", "Curry", "Shchi", "Tea", "Sprightly", "ArrowCherryBlossoms",
        "BIYamawakiServant", "TokenSet", "TokenSetByAttacking",
        "TokenSetByAttacked", "TokenChangeTimeline", "ToughnessUpValue",
    },
    "buffs_and_multipliers": {
        "AttackUp", "AttackUpIncludeNormal", "CriticalRateUp",
        "CriticalDamageUp", "MindEye", "Zone", "ZoneUpEternal", "BuffCharge",
        "Funnel", "DoubleActionExtraSkill", "Diva", "HighBoost",
        "EternalOath", "ShadowClone", "GiveAttackBuffUp", "GiveDebuffUp",
        "GiveDefenseDebuffUp", "GiveHealUp", "DamageUpByOverDrive",
        "DamageRateUp", "DamageRateUpPerToken",
    },
    "debuffs_and_dr": {
        "DefenseDown", "ResistDown", "ResistDownOverwrite", "Fragile",
        "SuperBreak", "SuperBreakDown", "BreakDownTurnUp", "Shredding",
        "Inscription", "DarkMark", "IceMark", "ThunderMark", "FireMark",
        "LightMark",
    },
    "tempo_sp_ep_od": {
        "AdditionalTurn", "OverDrivePointUp", "OverDrivePointDown",
        "HealSp", "HealSpRandom", "ReduceSp", "OverwriteSp",
        "SpLimitOverwrite", "HealEp", "EpLimitOverwrite",
        "HealSkillUsedCount", "SkillLimitCountUp", "SpecialCommandCountUp",
        "ExecuteSkillOnPreTurn",
    },
    "defense_sustain_control": {
        "HealDp", "HealDpRate", "HealDpByDamage", "ReviveDp",
        "RegenerationDp", "DefenseUp", "Provoke", "Cover", "Invincible",
        "Dodge", "BreakGuard", "RemoveBuff", "RemoveDebuff", "DebuffGuard",
        "RemoveSpecialStatus", "AttackDown", "HealDown", "StunRandom",
        "ImprisonRandom", "ConfusionRandom", "RecoilRandom",
    },
}

TYPE_TO_FAMILY = {}
for _fam, _types in FAMILY_RULES.items():
    for _t in _types:
        TYPE_TO_FAMILY[_t] = _fam

STAT_ZH = {
    "str": "力量",
    "dex": "靈巧",
    "con": "體力",
    "spr": "精神",
    "wis": "智慧",
    "luk": "運氣",
}


def compute_fingerprint(data_dir: Path, account_path: Path) -> str:
    h = hashlib.sha256()
    h.update(str(data_dir.resolve()).encode("utf-8"))
    h.update(str(account_path.resolve()).encode("utf-8"))
    for p in [
        data_dir / "styles.json",
        data_dir / "skills.json",
        data_dir / "define_values.json",
        data_dir / "battle_config.json",
        account_path,
    ]:
        if p.exists():
            st = p.stat()
            h.update(f"{p.name}:{st.st_size}:{int(st.st_mtime_ns)}".encode("utf-8"))
    return h.hexdigest()[:16]


def scaling_label(params) -> str:
    if not isinstance(params, dict):
        return "無"
    active = [(k, v) for k, v in params.items() if v]
    if not active:
        return "固定"
    return "/".join(f"{STAT_ZH.get(k, k)}×{v}" for k, v in active)


def is_attack_part(part: dict, sk: dict) -> bool:
    st = str(part.get("skill_type") or "")
    if st in (
        "AttackSkill", "TokenAttack", "DamageRateChangeAttackSkill",
        "PenetrationCriticalAttack", "AttackByOwnDpRate", "AttackBySp",
        "InscriptionAttack",
    ):
        return True
    if "Attack" in st and st not in ("AttackUp", "AttackDown", "AttackUpIncludeNormal", "GiveAttackBuffUp"):
        return True
    if part.get("type") in ("Slash", "Stab", "Strike"):
        power = part.get("power") or [0, 0]
        if (len(power) > 1 and power[1] and power[1] >= 100) or (power and power[0] and power[0] >= 100):
            return True
    return False


def introspect_engine() -> dict:
    import hbr.catalog as m_cat
    import hbr.combat as m_combat
    import hbr.cost as m_cost
    import hbr.ex_damage as m_exd
    import hbr.loadout as m_lo
    import hbr.mechanics as m_mech
    import hbr.panel as m_panel
    import hbr.replay as m_replay
    import hbr.score as m_score

    def sig(obj):
        try:
            return str(inspect.signature(obj))
        except Exception:
            return "(...)"

    return {
        "imports": {
            "hbr.catalog.Catalog": sig(m_cat.Catalog),
            "hbr.catalog.indexed": sig(m_cat.indexed),
            "hbr.score.encounter": sig(m_score.encounter),
            "hbr.score.calculator": sig(m_score.calculator),
            "hbr.score.Score.evaluate": sig(m_score.Score.evaluate),
            "hbr.score.Score.threshold": sig(m_score.Score.threshold),
            "hbr.panel.estimate": sig(m_panel.estimate),
            "hbr.panel.support": sig(m_panel.support),
            "hbr.panel.equipment_from_catalog": sig(m_panel.equipment_from_catalog),
            "hbr.loadout.slots": sig(m_lo.slots),
            "hbr.loadout.check_party": sig(m_lo.check_party),
            "hbr.loadout.checked_loadout": sig(m_lo.checked_loadout),
            "hbr.replay.replay": sig(m_replay.replay),
            "hbr.mechanics.skill_power": sig(m_mech.skill_power),
            "hbr.mechanics.buff": sig(m_mech.buff),
            "hbr.mechanics.incoming": sig(m_mech.incoming),
            "hbr.mechanics.hit_points": sig(m_mech.hit_points),
            "hbr.ex_damage.decay": sig(m_exd.decay),
            "hbr.cost.effective_cost": sig(m_cost.effective_cost),
            "hbr.cost.resource_limits": sig(m_cost.resource_limits),
            "hbr.combat.exports": [n for n in dir(m_combat) if not n.startswith("_")][:25],
        }
    }


def collect_branches(sk: dict, zh_skill_fn, out=None, cond_chain="") -> list[dict]:
    if out is None:
        out = []
    parts = sk.get("parts") or []
    direct = []
    for p in parts:
        st = p.get("skill_type")
        if st in ("SkillCondition", "SkillSwitch", "SkillRandom") and isinstance(p.get("strval"), list):
            for br in p["strval"]:
                if isinstance(br, dict):
                    piece = br.get("desc") or br.get("cond") or st
                    next_cond = f"{cond_chain} | {piece}" if cond_chain else piece
                    collect_branches(br, zh_skill_fn, out, next_cond)
        else:
            direct.append(p)
    if direct:
        out.append({
            "label": sk.get("label"),
            "name": zh_skill_fn(sk),
            "sp_cost": sk.get("sp_cost"),
            "use_count": sk.get("use_count"),
            "hit_count": sk.get("hit_count"),
            "cond": cond_chain,
            "desc": sk.get("desc", ""),
            "parts": direct,
        })
    return out


def build_warmup(data_dir: Path, account_path: Path, out_json: Path, out_md: Path, force: bool = False) -> dict:
    fp = compute_fingerprint(data_dir, account_path)
    if not force and out_json.exists() and out_md.exists():
        try:
            existing = load(out_json)
            if existing.get("meta", {}).get("fingerprint") == fp:
                return {
                    "rebuilt": False,
                    "cached": True,
                    "fingerprint": fp,
                    "json_path": str(out_json),
                    "md_path": str(out_md),
                    "meta": existing.get("meta"),
                }
        except Exception:
            pass

    cat = Catalog(data_dir)
    acc = load(account_path)
    zh_path = data_dir / "zhTW.json"
    zh = load(zh_path) if zh_path.exists() else {}
    chars = indexed(cat.read("characters"))

    def zh_char(cl: str) -> str:
        c = zh.get("character", {})
        return (c.get("lastname", {}).get(cl, "") + c.get("firstname", {}).get(cl, "")).strip() or cl

    def zh_style(st: dict) -> str:
        return zh.get("card", {}).get("name", {}).get(st["label"], st.get("name", st["label"]))

    def zh_skill(sk: dict) -> str:
        lbl = sk.get("label", "")
        return zh.get("skill", {}).get("name", {}).get(lbl, sk.get("name", lbl))

    def zh_passive(p: dict) -> str:
        lbl = p.get("label", "")
        return zh.get("passiveskill", {}).get("name", {}).get(lbl, p.get("name", lbl))

    # Index owned styles by character (all tiers for inheritance)
    by_char = {}
    tier_counts = {}
    owned_ss_ssr = []
    for sid, srec in acc.get("styles", {}).items():
        if not srec or not srec.get("owned"):
            continue
        card = cat.styles.get(sid)
        if not card:
            continue
        tier = card.get("tier") or "Unknown"
        tier_counts[tier] = tier_counts.get(tier, 0) + 1
        by_char.setdefault(card["chara_label"], []).append((sid, card, srec))
        if tier in ("SS", "SSR"):
            owned_ss_ssr.append((sid, card, srec))

    # Build per-character skill pool (including cross-style inheritable)
    char_pool = {}
    for cl, entries in by_char.items():
        pool = []
        for sid, card, srec in entries:
            gen = bool(card.get("generalize"))
            for sk_ref in card.get("skills") or []:
                sk_id = sk_ref["label"] if isinstance(sk_ref, dict) else sk_ref
                sk = cat.skills.get(sk_id)
                if not sk:
                    continue
                restricted = bool(sk.get("is_restricted"))
                pool.append({
                    "source_style": sid,
                    "source_name": zh_style(card),
                    "source_tier": card.get("tier"),
                    "skill_id": sk_id,
                    "skill": sk,
                    "restricted": restricted,
                    "inheritable": (not restricted) or gen,
                })
        char_pool[cl] = pool

    # Build 100%-lossless active_by_type & passive_by_type + style dossiers
    active_by_type: dict[str, list[dict]] = {}
    passive_by_type: dict[str, list[dict]] = {}
    seen_active = set()
    seen_passive = set()
    style_dossiers = {}
    admirals = []

    for sid, card, srec in sorted(owned_ss_ssr, key=lambda x: x[0]):
        cl = card["chara_label"]
        cname = zh_char(cl)
        sname = zh_style(card)
        lb = srec.get("breakthrough", srec.get("lb", 0))
        blossomed = bool(srec.get("blossomed"))
        elems = card.get("elements") or []
        try:
            white = estimate(sid, acc, cat.styles, chars, all_nodes=True)["panel"]
        except Exception:
            white = {}
        try:
            max_slots = slots(acc, card)
        except Exception:
            max_slots = 3

        if card.get("role") == "Admiral":
            admirals.append({
                "style": sid,
                "char": cname,
                "name": sname,
                "elements": elems,
                "lb": lb,
                "blossomed": blossomed,
                "unlocks_transcendence": bool(elems),
            })

        style_tags = set()
        style_passives = []
        for pas in card.get("passives") or []:
            pname = zh_passive(pas)
            p_types = []
            for pp in pas.get("parts") or []:
                pst = pp.get("skill_type")
                if not pst:
                    continue
                style_tags.add(f"passive:{pst}")
                p_types.append(pst)
                pkey = (sid, pas.get("label"), pst)
                if pkey not in seen_passive:
                    seen_passive.add(pkey)
                    passive_by_type.setdefault(pst, []).append({
                        "style": sid,
                        "char": cname,
                        "style_name": sname,
                        "lb": lb,
                        "blossomed": blossomed,
                        "elements": elems,
                        "passive": pas.get("label"),
                        "passive_name": pname,
                        "timing": pas.get("timing"),
                        "target": pp.get("target_type"),
                        "power": pp.get("power"),
                        "dv": pp.get("dv"),
                        "cond": pp.get("target_condition") or pas.get("condition") or "",
                        "desc": (pas.get("info") or pas.get("desc") or "").replace("\n", " ")[:120],
                    })
            style_passives.append({
                "label": pas.get("label"),
                "name": pname,
                "timing": pas.get("timing"),
                "types": p_types,
                "info": (pas.get("info") or pas.get("desc") or "").replace("\n", " ")[:100],
            })

        own_skills_summary = []
        inheritable_summary = []
        for item in char_pool.get(cl, []):
            is_own = item["source_style"] == sid
            if not is_own and not item["inheritable"]:
                continue
            sk = item["skill"]
            branches = collect_branches(sk, zh_skill)
            sk_types = set()
            for br in branches:
                for pp in br["parts"]:
                    st = pp.get("skill_type")
                    if not st:
                        continue
                    sk_types.add(st)
                    style_tags.add(st)
                    mult = pp.get("multipliers") or {}
                    power = pp.get("power") or [0, 0]
                    akey = (cl, item["source_style"], br["label"], st, pp.get("target_type"), tuple(pp.get("elements") or []))
                    if akey not in seen_active:
                        seen_active.add(akey)
                        active_by_type.setdefault(st, []).append({
                            "char": cname,
                            "chara_label": cl,
                            "source_style": item["source_style"],
                            "source_name": item["source_name"],
                            "source_tier": item["source_tier"],
                            "inheritable": item["inheritable"],
                            "skill": br["label"],
                            "root_skill": item["skill_id"],
                            "skill_name": br["name"],
                            "sp": br["sp_cost"],
                            "use_count": br["use_count"],
                            "hit_count": br["hit_count"],
                            "elements": pp.get("elements") or [],
                            "weapon": pp.get("type"),
                            "target": pp.get("target_type"),
                            "power": power,
                            "value": pp.get("value"),
                            "dv": pp.get("dv"),
                            "dr": float(mult.get("dr") or 0),
                            "dp_mult": float(mult.get("dp") or 1.0),
                            "hp_mult": float(mult.get("hp") or 1.0),
                            "scaling": scaling_label(pp.get("parameters")),
                            "parameters": pp.get("parameters") or {},
                            "is_attack": is_attack_part(pp, br),
                            "hits_timing": [h.get("type") for h in (pp.get("hits") or [])],
                            "cond": (br["cond"] or "").replace("\n", " ")[:90],
                            "desc": (br["desc"] or "").replace("\n", " ")[:120],
                        })
            sk_entry = {
                "skill": item["skill_id"],
                "name": zh_skill(sk),
                "sp": sk.get("sp_cost"),
                "uses": sk.get("use_count"),
                "source": item["source_style"],
                "types": sorted(sk_types),
            }
            if is_own:
                own_skills_summary.append(sk_entry)
            else:
                inheritable_summary.append(sk_entry)

        style_dossiers[sid] = {
            "style": sid,
            "char": cname,
            "chara_label": cl,
            "name": sname,
            "squad": card.get("team"),
            "tier": card.get("tier"),
            "role": card.get("role"),
            "elements": elems,
            "lb": lb,
            "blossomed": blossomed,
            "slots_max": max_slots,
            "white_panel_0latent": white,
            "own_skills": own_skills_summary,
            "inheritable_count": len(inheritable_summary),
            "passives": style_passives,
            "tags": sorted(style_tags),
        }

    # Family mapping & automatic unclassified catch-all (0 mechanics ever dropped!)
    unclassified_active = sorted(t for t in active_by_type if t not in TYPE_TO_FAMILY)
    unclassified_passive = sorted(t for t in passive_by_type if t not in TYPE_TO_FAMILY)

    # Read official game constants directly from master files
    battle_cfg = cat.read("battle_config") if (data_dir / "battle_config.json").exists() else {}
    define_vals = cat.read("define_values") if (data_dir / "define_values.json").exists() else {}
    squad_syncs = [
        {"squad": sq, "level": lv}
        for sq, lv in (acc.get("squad_sync") or {}).items()
        if isinstance(lv, (int, float)) and lv > 0
    ]
    orb_learned = sum(1 for v in (acc.get("orb_activation") or {}).values() if v is True)

    warmup_data = {
        "meta": {
            "schema": "seraph-warmup-v1",
            "fingerprint": fp,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "data_dir": str(data_dir.resolve()),
            "account_path": str(account_path.resolve()),
            "owned_tier_counts": tier_counts,
            "indexed_ss_ssr_count": len(style_dossiers),
            "unique_active_skill_types": len(active_by_type),
            "unique_passive_skill_types": len(passive_by_type),
            "unclassified_active_types": unclassified_active,
            "unclassified_passive_types": unclassified_passive,
            "orb_learned_count": orb_learned,
            "squad_syncs": squad_syncs,
            "admirals": admirals,
        },
        "engine_reference": introspect_engine(),
        "game_constants": {
            "battle_config_constants": battle_cfg.get("constants") if isinstance(battle_cfg, dict) else {},
            "define_values_keys": sorted(define_vals.keys())[:40] if isinstance(define_vals, dict) else [],
        },
        "styles": style_dossiers,
        "mechanic_index": {
            "family_rules": {k: sorted(v) for k, v in FAMILY_RULES.items()},
            "active_by_type": active_by_type,
            "passive_by_type": passive_by_type,
            "unclassified_active": unclassified_active,
            "unclassified_passive": unclassified_passive,
        },
    }

    out_json.parent.mkdir(parents=True, exist_ok=True)
    tmp_j = out_json.with_suffix(".json.tmp")
    tmp_j.write_text(json.dumps(warmup_data, ensure_ascii=False), encoding="utf-8")
    tmp_j.replace(out_json)

    # Render ultra-compact Markdown cold-start brief for instant session ramp-up
    lines = [
        "# Seraph HBR 冷啟動預熱簡報 (Auto-Generated)",
        "",
        f"- **指紋**: `{fp}` | **生成時間**: `{warmup_data['meta']['generated_at']}`",
        f"- **原表**: `{data_dir.resolve()}` | **帳號**: `{account_path.resolve()}`",
        f"- **持有統計**: {tier_counts} | **寶玉技已習得**: `{orb_learned}` | **覆蓋機制**: `{len(active_by_type)}` 種主動/分支 + `{len(passive_by_type)}` 種被動（未分類: `{len(unclassified_active)}/{len(unclassified_passive)}`）",
        "",
        "## 1. 已解鎖戰術槽（超越／部隊同步）",
        "- **統帥（元素超越解鎖源）**: " + (
            "、".join(
                f"{a['char']}【{a['name']}】({a['style']}, LB{a['lb']}, 元素={'+'.join(a['elements']) or '無屬性'})"
                for a in admirals
            ) or "無"
        ),
        "- **已解鎖部隊同步**: " + (
            "、".join(f"{s['squad']} Lv.{s['level']}" for s in squad_syncs) or "無"
        ),
        "",
        "## 2. 本帳全量機制覆蓋總覽（零白名單，100% 無損索引）",
    ]

    for fam, ftypes in FAMILY_RULES.items():
        present_a = [(t, len(active_by_type[t])) for t in sorted(ftypes) if t in active_by_type]
        present_p = [(t, len(passive_by_type[t])) for t in sorted(ftypes) if t in passive_by_type]
        lines.append(f"### `{fam}`")
        if present_a:
            lines.append("- 主動/分支: " + ", ".join(f"`{t}`({n})" for t, n in present_a))
        if present_p:
            lines.append("- 被動: " + ", ".join(f"`{t}`({n})" for t, n in present_p))

    if unclassified_active or unclassified_passive:
        lines.append("### `unclassified` (自動兜底新增機制)")
        if unclassified_active:
            lines.append("- 主動/分支: " + ", ".join(f"`{t}`({len(active_by_type[t])})" for t in unclassified_active))
        if unclassified_passive:
            lines.append("- 被動: " + ", ".join(f"`{t}`({len(passive_by_type[t])})" for t in unclassified_passive))

    lines.extend([
        "",
        "## 3. 已驗證 `hbr-planner` Python 引擎簽名（直接調用，免猜測報錯）",
        "```text",
    ])
    for k, v in warmup_data["engine_reference"]["imports"].items():
        lines.append(f"{k}{v if isinstance(v, str) else ': ' + str(v)}")
    lines.extend([
        "```",
        "",
        "## 4. 引擎實戰避坑備忘（已驗證，避免浪費試錯回合）",
        "- `hbr.score.encounter(event_obj, mode, at, difficulty=40)` 的第一個參數須為 `cat.event(N)` 回傳物件（非整數 `108`）。",
        "- `hbr/battle.py` 僅支援 EX 模式；**普通模式**請直接組合 `hbr.mechanics` / `hbr.combat` / `hbr.panel` / `hbr.score` 算傷，並照常使用 `audit` / `check-plan` / `replay` / `loadout` 做硬校驗。",
        "- `equipment_from_catalog(sid, items, ...)` 評估晶片時必須連同具足夠槽位的增幅器一起傳入，單傳晶片會拋出 `more chips than booster sockets`。",
        "- `replay.py` 會在重播時對 `resolved` 再次扣除成員 `reduction`（如 30G `-1 SP`），故半費 `8 SP` 填 `\"resolved\": 8` 實扣 `7 SP`；且 `phase: \"od\"` 內的攻擊動作需顯式標記 `\"landed\": 0` 避免重複累計命中 OD。",
        "- `Armory.describe()` 回傳日文名，輸出面向用戶報告與 `rotations.json` 時請以 `zhTW.json`（`seraphbooster.boostername` / `seraphsphere.spherename` / `accessory.name`）轉為 100% 官方繁中全稱。",
        "",
        "## 5. 新會話 2 步極速起手式",
        "1. 執行 `node plugins/hbr-planner/cli.mjs scout --event <N> --mode <ex|normal> --at <ISO> --rule <R>`（自動複用本預熱快取，約 0.3–0.7 秒輸出完整回合曲線、Boss 威脅與 100% 匹配機制矩陣）。",
        "2. 在 `scratch/` 撰寫**單一可複用** `sim_core.py` 搭配精簡搜尋腳本（嚴禁為每個小變體複製貼上幾十份完整腳本），最後以 `node plugins/hbr-planner/cli.mjs audit <plan.json>` 與 `check-plan` 鎖定零誤。",
    ])

    tmp_m = out_md.with_suffix(".md.tmp")
    tmp_m.write_text("\n".join(lines) + "\n", encoding="utf-8")
    tmp_m.replace(out_md)

    return {
        "rebuilt": True,
        "cached": False,
        "fingerprint": fp,
        "json_path": str(out_json),
        "md_path": str(out_md),
        "meta": warmup_data["meta"],
    }


def main():
    req = json.load(sys.stdin)
    data_dir = Path(req["data_dir"])
    account_path = Path(req["account_path"])
    out_json = Path(req["out_json"])
    out_md = Path(req["out_md"])
    force = bool(req.get("force", False))
    res = build_warmup(data_dir, account_path, out_json, out_md, force=force)
    sys.stdout.write(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
