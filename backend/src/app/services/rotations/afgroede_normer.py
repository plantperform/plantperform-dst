"""Database-backed crop norms and per-code crop parameters."""

from __future__ import annotations

from functools import lru_cache

from sqlalchemy import select

from app.data.db import (
    SessionLocal,
    afgroede_nfix_lookup_table,
    afgroede_norm_lookup_table,
    afgroede_table,
)

_VANDING_PRIORITY = {
    True: ["Vandet", "Ikke særskilt vanding", "Uvandet"],
    False: ["Uvandet", "Ikke særskilt vanding", "Vandet"],
}

# Most afgrødekoder only have a "Konventionel" row (no separate økologisk norm
# published for them), so a request for the økologisk norm still needs to fall
# back to the conventional one rather than come back empty.
_DRIFTSFORM_PRIORITY = {
    True: ("Økologisk", "Konventionel"),
    False: ("Konventionel", "Økologisk"),
}


def _missing_lookup(table_name: str, task_name: str) -> RuntimeError:
    return RuntimeError(f"{table_name} is empty; run pixi run {task_name}")


@lru_cache(maxsize=1)
def _load_afgroeder() -> dict[int, object]:
    with SessionLocal() as session:
        rows = session.execute(select(afgroede_table)).all()
    if not rows:
        raise _missing_lookup("afgroede", "load-afgroeder")
    return {row.afgroedekode: row for row in rows}


@lru_cache(maxsize=1)
def _load_lang_lookup() -> dict[tuple[int, int, str, str], dict]:
    """Return the historic source-order-resolved norm lookup from PostgreSQL."""
    with SessionLocal() as session:
        rows = session.execute(
            select(afgroede_norm_lookup_table).order_by(
                afgroede_norm_lookup_table.c.source_order,
                afgroede_norm_lookup_table.c.jb_nr,
            )
        ).all()
    if not rows:
        raise _missing_lookup("afgroede_norm_lookup", "load-afgroeder")

    lookup: dict[tuple[int, int, str, str], dict] = {}
    # driftsform is part of the key: konventionel and økologisk rows for the
    # same afgrøde/jb/vanding are genuinely different norms (previously they
    # silently overwrote each other in source order, so whichever driftsform
    # happened to load last "won" regardless of which one a simulation
    # actually asked for).
    crops = _load_afgroeder()
    for row in rows:
        crop = crops[row.afgroedekode]
        lookup[(row.afgroedekode, row.jb_nr, row.vanding, row.driftsform)] = {
            "afgroede": crop.norm_navn,
            "jb_gruppe": row.jb_gruppe,
            "vanding": row.vanding,
            "driftsform": row.driftsform,
            "udbytteenhed": crop.udbytteenhed,
            "udbyttenorm": row.udbyttenorm,
            "udbyttenorm_alt": row.udbyttenorm_alt,
            "n_norm": row.n_norm,
            "p_norm": crop.p_norm,
            "forfrugtsvaerdi": crop.forfrugtsvaerdi,
            "indregn_ffv": crop.indregn_ffv,
        }
    return lookup


@lru_cache(maxsize=1)
def _load_nfix_lookup() -> dict[tuple[int, int, str], float]:
    with SessionLocal() as session:
        rows = session.execute(
            select(afgroede_nfix_lookup_table).order_by(
                afgroede_nfix_lookup_table.c.source_order,
                afgroede_nfix_lookup_table.c.jb_nr,
            )
        ).all()
    if not rows:
        raise _missing_lookup("afgroede_nfix_lookup", "load-afgroeder")

    lookup: dict[tuple[int, int, str], float] = {}
    for row in rows:
        lookup[(row.afgroedekode, row.jb_nr, row.vanding)] = row.nfix_kgn_ha
    return lookup


@lru_cache(maxsize=1)
def _load_nuar_koder() -> dict[int, dict]:
    rows = _load_afgroeder().values()
    lookup = {
        row.afgroedekode: {
            "navn": row.navn,
            "M": row.m,
            "W": row.w,
            "WC": row.wc,
            "MP": row.mp,
            "WP": row.wp,
            "W_efteraar": row.w_efteraar,
            "W_efter_graes": row.w_efteraar_efter_graes,
            "W_omploejning": row.w_omploejning,
            "M_ambig": row.m_ambig,
            "W_ambig": row.w_ambig,
            "WC_ambig": row.wc_ambig,
            "MP_ambig": row.mp_ambig,
            "WP_ambig": row.wp_ambig,
            "er_hovedafgrode": row.er_hovedafgrode,
            "permanent": row.permanent,
            "brak": row.brak,
            "grund6procent": row.grund6procent,
            "mellemafgroede_mulig": row.mellemafgroede_mulig,
            "tidlig_saaning_mulig": row.tidlig_saaning_mulig,
            "praecisionsgoedskning_mulig": row.praecisionsgoedskning_mulig,
            "saamaaned": row.saamaaned,
            "hoestmaaned": row.hoestmaaned,
        }
        for row in rows
        if row.has_nuar
    }
    if not lookup:
        raise _missing_lookup("afgroede NUAR values", "load-afgroeder")
    return lookup


@lru_cache(maxsize=1)
def _load_permanente_afgrodekoder() -> frozenset[int]:
    with SessionLocal() as session:
        rows = session.execute(
            select(afgroede_table.c.afgroedekode).where(afgroede_table.c.permanent)
        ).scalars()
        return frozenset(rows)


@lru_cache(maxsize=1)
def _load_harmoni_koder() -> frozenset[int]:
    codes = frozenset(code for code, row in _load_afgroeder().items() if row.harmoni)
    if not codes:
        # Every flag reads false until the master table has been loaded after
        # the column was added; an average over no harmoniareal would then
        # silently rule out every N.
        raise _missing_lookup("afgroede harmoni flags", "load-afgroeder")
    return codes


def clear_lookup_cache() -> None:
    """Clear process-local lookup caches after an administrative reload."""
    _load_afgroeder.cache_clear()
    _load_lang_lookup.cache_clear()
    _load_nfix_lookup.cache_clear()
    _load_nuar_koder.cache_clear()
    _load_permanente_afgrodekoder.cache_clear()
    _load_harmoni_koder.cache_clear()


def lookup_norm(crop_code, jb_nr, irrigated: bool = False, only_organic: bool = False):
    """Return norm data for a crop/JB/irrigation/driftsform combination, or ``None``.

    ``only_organic`` is the simulation's own gødning choice (GodningSettings),
    not the field's registered oeko flag — driftsform for a norm lookup is
    decided per simulation, not per mark.
    """
    if crop_code is None or jb_nr is None:
        return None
    lookup = _load_lang_lookup()
    for driftsform in _DRIFTSFORM_PRIORITY[bool(only_organic)]:
        for vanding in _VANDING_PRIORITY[bool(irrigated)]:
            result = lookup.get((crop_code, jb_nr, vanding, driftsform))
            if result is not None:
                return result
    return None


def deducts_preceding_crop_value(norm: dict | None) -> bool:
    """Return whether the crop of ``norm`` has the preceding crop value deducted.

    This is the master table's indregn_ffv. It is Nej for grass, seed grass,
    clover, lucerne and the other perennial crops: a stand that stands on is
    not ploughed, so its value is only deducted from the crop after it once it
    is ploughed, and only when that crop has Ja. A crop without a norm row or
    a value keeps the deduction.
    """
    return norm is None or norm["indregn_ffv"] is not False


def lookup_nfix(crop_code, jb_nr, irrigated: bool = False) -> float:
    """Return biological N fixation for a crop/JB/irrigation combination."""
    if crop_code is None or jb_nr is None:
        return 0.0
    lookup = _load_nfix_lookup()
    for vanding in _VANDING_PRIORITY[bool(irrigated)]:
        result = lookup.get((crop_code, jb_nr, vanding))
        if result is not None:
            return result
    return 0.0


# The preceding crop value (forfrugtsværdi) a catch crop gives the next crop,
# by its code: the N after-effect in SEGES/SKH's fact sheet on catch crops
# (21 kg N/ha) for every catch crop, and the 50 kg N/ha of the fertiliser
# order's bilag 3, table 1 for nitrogen-fixing catch crops. The bilag's "17/25"
# for 968 is not used: its note is missing from the draft. Grass seed
# continuing after harvest (9680) is no catch crop here; the grass seed crop's
# own preceding crop value applies.
_CATCH_CROP_PRECEDING_CROP_VALUE_KGN_HA: dict[int, float] = {
    **dict.fromkeys((950, 951, 954, 968, 970), 21.0),
    **dict.fromkeys((952, 953), 50.0),
}


def catch_crop_preceding_crop_value(udlaeg_kode: int | None) -> float:
    """Return the preceding crop value (kg N/ha) the secondary crop gives the
    next crop, 0 for anything but a catch crop."""
    return _CATCH_CROP_PRECEDING_CROP_VALUE_KGN_HA.get(udlaeg_kode, 0.0)


def is_permanent_afgrode(crop_code: int | None) -> bool:
    """Return whether ``crop_code`` is a permanent (ikke-omdrift) afgrøde."""
    if crop_code is None:
        return False
    return crop_code in _load_permanente_afgrodekoder()


def is_harmoniareal(crop_code: int | None) -> bool:
    """Return whether an area with ``crop_code`` counts as harmoniareal.

    This is the master table's Harmoni: afgrøder with a gødningsbehov, where
    organic fertiliser may be spread. The harmoniareal is the denominator of
    the average utilised N per ha that the økologisk arealstøtte caps at 107 or
    65 kg.
    """
    return crop_code in _load_harmoni_koder()


def lookup_crop_params(crop_code):
    """Return NUAR parameters for ``crop_code``, or an empty mapping."""
    if crop_code is None:
        return {}
    return _load_nuar_koder().get(crop_code, {})


def crop_names_from_normer() -> dict[int, str]:
    """Return all NUAR crop names keyed by crop code."""
    return {code: info["navn"] for code, info in _load_nuar_koder().items()}
