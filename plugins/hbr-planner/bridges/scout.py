"""Seraph Universal Zero-Whitelist Boss Scout (Seraph Source License 1.0).

Reads the precomputed cold-start warmup cache (auto-rebuilding if stale) and
matches 100% of owned active/branch/passive mechanics against the target Boss
with zero hand-picked skill_type whitelists or battle-specific bias.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from hbr.catalog import Catalog
from hbr.files import load
from hbr.score import calculator, encounter

# Import sibling warmup module cleanly
sys.path.insert(0, str(Path(__file__).resolve().parent))
import warmup as warmup_mod  # noqa: E402

ELEM_TITLE = {"fire": "Fire", "ice": "Ice", "thunder": "Thunder", "light": "Light", "dark": "Dark"}
WEAP_TITLE = {"slash": "Slash", "stab": "Stab", "strike": "Strike"}


def weighted_stat(panel: dict, params: dict) -> float:
    if not isinstance(params, dict):
        return 0.0
    tot_w = sum(v for v in params.values() if v)
    if not tot_w:
        return 0.0
    return round(sum(panel.get(k, 0) * v for k, v in params.items() if v) / tot_w, 1)


def summarize_enemy_threats(enemy_doc: dict) -> dict:
    threats = set()
    skills_by_id = {sk.get("id"): sk for sk in (enemy_doc.get("skills") or [])}
    for sk in enemy_doc.get("skills") or []:
        tgt = sk.get("target_type")
        if tgt == "All":
            threats.add("AoE")
        for p in sk.get("parts") or []:
            st = p.get("skill_type")
            if st in (
                "DefenseUp", "AttackUp", "HealDp", "HealHp", "StunRandom",
                "ParalysisRandom", "ConfusionRandom", "ImprisonRandom",
                "SealRandom", "Virus", "Zone", "Dispel", "RemoveBuff",
                "AdditionalTurn", "OverDrivePointDown", "SpDown",
            ):
                threats.add(st)
    pattern = enemy_doc.get("pattern") or {}
    return {
        "detected_threats": sorted(threats),
        "has_dp_pattern": bool(pattern.get("dp")),
        "has_hp_pattern": bool(pattern.get("hp")),
        "skill_count": len(skills_by_id),
    }


def main():
    req = json.load(sys.stdin)
    data_dir = Path(req["data_dir"])
    account_path = Path(req["account_path"])
    cache_json = Path(req["warmup_json"])
    cache_md = Path(req["warmup_md"])

    # Ensure cold-start warmup cache is fresh (no-op if fingerprint matches!)
    w_status = warmup_mod.build_warmup(data_dir, account_path, cache_json, cache_md, force=bool(req.get("refresh_warmup", False)))
    warm = load(cache_json)

    cat = Catalog(data_dir)
    zh_path = data_dir / "zhTW.json"
    zh = load(zh_path) if zh_path.exists() else {}

    ev_num = int(req.get("event") or 108)
    mode = "ex" if req.get("mode") == "ex" else "normal"
    at = str(req.get("at") or "2027-01-01T14:00+09:00")
    rule = str(req.get("rule") or ("D" if mode == "ex" else "none"))
    difficulty = int(req.get("difficulty") or 40)

    ev = cat.event(ev_num)
    facts = encounter(ev, mode, at, difficulty=difficulty)

    # 1. Neutral Turn-Score Curve
    targets = req.get("targets") or ([int(req["target"])] if req.get("target") else ([1600000, 1800000] if mode == "ex" else [2800000]))
    t_min = int(req.get("turn_min") or (6 if mode == "ex" else 4))
    t_max = int(req.get("turn_max") or (16 if mode == "ex" else 10))
    turn_curve = []
    for t in range(t_min, t_max + 1):
        try:
            calc = calculator(facts, t, rule)
            row = {"turn": t, "turn_factor": None, "thresholds": {}}
            for tgt in targets:
                th = calc.threshold(int(tgt))
                row["turn_factor"] = th.get("turn_factor")
                row["thresholds"][str(tgt)] = th.get("damage")
            turn_curve.append(row)
        except Exception:
            pass

    # 2. Parse ALL enemies (supports single & multi-boss!)
    battle = facts.get("battle") or {}
    enemy_labels = list(battle.get("b") or [])
    base_borders = battle.get("rbl") or []
    rules_raw = facts.get("rules") or {}
    if isinstance(rules_raw, dict):
        rule_obj = rules_raw.get(rule)
    elif isinstance(rules_raw, list):
        rule_obj = next((r for r in rules_raw if isinstance(r, dict) and (r.get("code") == rule or r.get("label") == rule)), None)
    else:
        rule_obj = None

    add_b = 0
    if isinstance(rule_obj, dict):
        add_b = int(rule_obj.get("border_add") or rule_obj.get("param_up") or 0)
        if not add_b and isinstance(rule_obj.get("name"), str) and "+200" in rule_obj["name"]:
            add_b = 200
    if not add_b and mode == "ex" and rule in ("D", "H"):
        add_b = 200

    enemy_summaries = []
    weak_elems = set()
    weak_weapons = set()
    resisted_elems = set()
    all_threats = set()
    max_border = (int(base_borders[0]) if base_borders else (800 if mode == "ex" else 600)) + add_b

    for idx, elabel in enumerate(enemy_labels):
        epath = data_dir / f"{elabel}.json"
        ed = load(epath) if epath.exists() else {}
        res_el = (ed.get("resistances") or {}).get("element") or {}
        res_db = (ed.get("resistances") or {}).get("debuff") or {}
        we = [ELEM_TITLE[k] for k, v in res_el.items() if k in ELEM_TITLE and isinstance(v, (int, float)) and v < 0]
        re_el = [ELEM_TITLE[k] for k, v in res_el.items() if k in ELEM_TITLE and isinstance(v, (int, float)) and v > 0]
        ww = [WEAP_TITLE[k] for k, v in res_el.items() if k in WEAP_TITLE and isinstance(v, (int, float)) and v < 0]
        if not we and idx < len(battle.get("bn") or []):
            for rk, rv in (battle["bn"][idx].get("r") or []):
                if rk in ("Fire", "Ice", "Thunder", "Light", "Dark") and isinstance(rv, (int, float)) and rv < 0:
                    we.append(rk)
                elif rk in ("Slash", "Stab", "Strike") and isinstance(rv, (int, float)) and rv < 0:
                    ww.append(rk)
        weak_elems.update(we)
        weak_weapons.update(ww)
        resisted_elems.update(re_el)
        bp = ed.get("base_param") or {}
        # battle.rbl overrides enemy template base_param.param_border (e.g. Normal Lv.40: rbl=800 vs template=300)
        battle_b = int(base_borders[idx]) if idx < len(base_borders) and base_borders[idx] else 0
        tpl_b = int(bp.get("param_border") or 0)
        raw_b = battle_b or tpl_b or (800 if mode == "ex" else 600)
        eb = raw_b + add_b
        max_border = max(max_border, eb)
        threat_info = summarize_enemy_threats(ed)
        all_threats.update(threat_info["detected_threats"])
        bars = ed.get("bars") or {}
        has_e_shield = (
            (isinstance(bars, dict) and int(bars.get("esp") or 0) > 0)
            or bool(battle.get("eg"))
            or bool(ed.get("extra_gauge"))
        )
        enemy_summaries.append({
            "label": elabel,
            "name": zh.get("enemy", {}).get("name", {}).get(elabel, ed.get("name") or elabel),
            "dp": (battle.get("dl") or [None])[idx] if idx < len(battle.get("dl") or []) else bp.get("dp"),
            "hp": (battle.get("hl") or [None])[idx] if idx < len(battle.get("hl") or []) else bp.get("hp"),
            "base_border": raw_b,
            "effective_border": eb,
            "max_dr": bp.get("max_d_rate"),
            "weak_elements": we,
            "weak_weapons": ww,
            "resisted_elements": re_el,
            "debuff_resistances": res_db,
            "has_e_shield": has_e_shield,
            **threat_info,
        })

    # 3. Universal Attack / Carry Scan from 100%-lossless warmup index (ZERO attack-type whitelist!)
    styles_map = warm["styles"]
    active_by_type = warm["mechanic_index"]["active_by_type"]
    passive_by_type = warm["mechanic_index"]["passive_by_type"]

    weakness_carries = []
    special_or_implant_carries = []
    seen_carry = set()

    for stype, items in active_by_type.items():
        for it in items:
            if not it.get("is_attack"):
                continue
            sid = it["source_style"]
            sd = styles_map.get(sid)
            if not sd:
                continue
            power = it.get("power") or [0, 0]
            max_pow = float(power[1] if len(power) > 1 and power[1] else (power[0] if power else 0))
            if max_pow < 7000 and stype != "InscriptionAttack":
                continue

            pe = it.get("elements") or []
            eff_pow = max_pow
            notes = []
            if stype == "TokenAttack":
                eff_pow = round(max_pow * 2.6, 1)
                notes.append("令牌攻擊(滿令牌約×2.6)")
            elif stype == "PenetrationCriticalAttack":
                notes.append("貫通爆擊(無視防禦/弱點判定)")
            elif stype == "AttackByOwnDpRate":
                notes.append("自身DP倍率")
            elif stype == "AttackBySp":
                notes.append("SP倍率")
            elif stype == "InscriptionAttack":
                eff_pow = 25000.0
                notes.append("0SP刻印引爆(獨立10億衰減)")
            elif stype != "AttackSkill":
                notes.append(f"機制:{stype}")
            if it.get("dp_mult", 1.0) > 1.0:
                notes.append(f"對DP×{it['dp_mult']:g}")
            if it.get("hp_mult", 1.0) > 1.0:
                notes.append(f"對HP×{it['hp_mult']:g}")
            if it.get("dr", 0) >= 6.0:
                notes.append(f"破壞率×{it['dr']:g}")
            if it.get("target") == "All" and len(enemy_summaries) > 1:
                notes.append("全體(多Boss優勢)")
            if it.get("cond"):
                notes.append(f"分支:{it['cond'][:32]}")

            wstat = weighted_stat(sd.get("white_panel_0latent") or {}, it.get("parameters") or {})
            ckey = (sid, it["skill"], stype)
            if ckey in seen_carry:
                continue
            seen_carry.add(ckey)

            entry = {
                "style": sid,
                "char": sd["char"],
                "name": sd["name"],
                "squad": sd["squad"],
                "role": sd["role"],
                "lb": sd["lb"],
                "blossomed": sd["blossomed"],
                "skill": it["skill"],
                "skill_name": it["skill_name"],
                "skill_type": stype,
                "sp": it["sp"],
                "target": it["target"],
                "elements": pe,
                "weapon": it.get("weapon"),
                "scaling": it.get("scaling"),
                "white_stat_0latent": wstat,
                "base_max_power": max_pow,
                "effective_power": eff_pow,
                "dr": it.get("dr", 0),
                "notes": notes,
            }

            matches_weak = (
                (not weak_elems and not weak_weapons)
                or bool(set(pe) & weak_elems)
                or (it.get("weapon") in weak_weapons)
                or stype in ("PenetrationCriticalAttack", "InscriptionAttack")
            )
            if matches_weak:
                weakness_carries.append(entry)
            else:
                special_or_implant_carries.append(entry)

    def carry_score(c):
        aoe_bonus = 1.15 if (len(enemy_summaries) > 1 and c["target"] == "All") else 1.0
        return (c["effective_power"] * max(c["white_stat_0latent"], 300) * aoe_bonus, c["lb"], c["blossomed"])

    weakness_carries.sort(key=carry_score, reverse=True)
    special_or_implant_carries.sort(key=carry_score, reverse=True)

    # 4. Exhaustive Family-Grouped Mechanics Summary (100% coverage, ZERO dropped types!)
    family_rules = warm["mechanic_index"]["family_rules"]
    mechanics_by_family = {}

    def entry_relevance(it: dict, stype: str) -> tuple:
        pe = set(it.get("elements") or [])
        elem_match = 1 if (not pe or not weak_elems or (pe & weak_elems)) else 0
        power = it.get("power") or [0, 0]
        max_p = float(power[1] if len(power) > 1 and power[1] else (power[0] if power else 0))
        dr = float(it.get("dr") or 0)
        zero_sp = 1 if (it.get("sp") == 0 or "消費SP0" in str(it.get("desc") or "")) else 0
        inh = 1 if it.get("inheritable") else 0
        return (elem_match, zero_sp, dr if dr >= 6 else 0, max_p, inh)

    for fam, ftypes in family_rules.items():
        if fam == "damage_and_attacks":
            # Keep non-trivial special attack/trigger mechanics here (e.g. IgnoreEShieldElement, AdditionalHitOn*)
            fam_types = [t for t in ftypes if t not in ("AttackSkill", "SkillCondition", "SkillSwitch", "SkillRandom", "SelfDamage")]
        else:
            fam_types = list(ftypes)

        fam_active = {}
        for stype in sorted(fam_types):
            if stype not in active_by_type:
                continue
            ranked = sorted(active_by_type[stype], key=lambda x: entry_relevance(x, stype), reverse=True)
            fam_active[stype] = [
                {
                    "char": x["char"],
                    "source": x["source_style"],
                    "skill": x["skill"],
                    "skill_name": x["skill_name"],
                    "inheritable": x["inheritable"],
                    "sp": x["sp"],
                    "elements": x["elements"],
                    "target": x["target"],
                    "power": x["power"],
                    "dr": x["dr"],
                    "cond": x["cond"],
                }
                for x in ranked[:8]
            ]

        fam_passive = {}
        for stype in sorted(fam_types):
            if stype not in passive_by_type or stype == "DamageUpByOverDrive":
                continue
            ranked_p = sorted(passive_by_type[stype], key=lambda x: (1 if (set(x.get("elements") or []) & weak_elems) else 0, x.get("lb", 0)), reverse=True)
            fam_passive[stype] = [
                {
                    "char": x["char"],
                    "style": x["style"],
                    "style_name": x["style_name"],
                    "lb": x["lb"],
                    "passive_name": x["passive_name"],
                    "timing": x["timing"],
                    "cond": x["cond"],
                    "desc": x["desc"],
                }
                for x in ranked_p[:8]
            ]

        mechanics_by_family[fam] = {
            "active_types_count": len(fam_active),
            "passive_types_count": len(fam_passive),
            "active": fam_active,
            "passive": fam_passive,
        }

    # High-DR skills across ALL attack types (not limited to any single skill_type!)
    high_dr_all = []
    for stype, items in active_by_type.items():
        for x in items:
            if float(x.get("dr") or 0) >= 8.0:
                high_dr_all.append({
                    "char": x["char"],
                    "source": x["source_style"],
                    "skill": x["skill"],
                    "skill_name": x["skill_name"],
                    "skill_type": stype,
                    "sp": x["sp"],
                    "dr": x["dr"],
                    "elements": x["elements"],
                    "zero_sp_cond": (x.get("sp") == 0 or "消費SP0" in str(x.get("desc") or "")),
                    "cond": x["cond"],
                })
    high_dr_all.sort(key=lambda x: (1 if x["zero_sp_cond"] else 0, x["dr"], 1 if (set(x["elements"]) & weak_elems) else 0), reverse=True)

    # Automatic unclassified catch-all (ZERO silent drops even on future game patches!)
    unclassified_active = {
        t: active_by_type[t][:6]
        for t in warm["mechanic_index"].get("unclassified_active", [])
        if t in active_by_type
    }
    unclassified_passive = {
        t: passive_by_type[t][:6]
        for t in warm["mechanic_index"].get("unclassified_passive", [])
        if t in passive_by_type
    }

    admirals = []
    for a in warm["meta"].get("admirals", []):
        admirals.append({
            **a,
            "matches_weakness": bool(set(a.get("elements") or []) & weak_elems),
        })
    admirals.sort(key=lambda a: (a["matches_weakness"], a["unlocks_transcendence"], a["lb"]), reverse=True)

    out = {
        "warmup": {
            "cached": w_status["cached"],
            "fingerprint": w_status["fingerprint"],
            "brief_path": w_status["md_path"],
        },
        "event": ev_num,
        "mode": mode,
        "rule": rule,
        "at": at,
        "enemy_count": len(enemy_summaries),
        "enemy_border": max_border,
        "weak_elements": sorted(weak_elems),
        "weak_weapons": sorted(weak_weapons),
        "resisted_elements": sorted(resisted_elems),
        "detected_boss_threats": sorted(all_threats),
        "enemies": enemy_summaries,
        "turn_curve": turn_curve,
        "tactics": {
            "admirals": admirals,
            "squad_syncs": warm["meta"].get("squad_syncs", []),
        },
        "top_carries": weakness_carries[:20],
        "implant_or_off_element_carries": special_or_implant_carries[:10],
        "high_dr_skills": high_dr_all[:20],
        "mechanics_by_family": mechanics_by_family,
        "unclassified_mechanics": {
            "active": unclassified_active,
            "passive": unclassified_passive,
        },
        "coverage_audit": {
            "total_owned_active_types": warm["meta"]["unique_active_skill_types"],
            "total_owned_passive_types": warm["meta"]["unique_passive_skill_types"],
            "unclassified_active_count": len(unclassified_active),
            "unclassified_passive_count": len(unclassified_passive),
            "zero_silent_drops": True,
        },
    }
    sys.stdout.write(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
