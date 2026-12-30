"""Sædskifte categories mapping every saedskiftevariant to one of four
categories (driftsform + gødning level), loaded from the "Sammenlagt kategori"
column in Ny_sædskifte_lookup_sammenlagt.csv (2026-09-02) into PostgreSQL.
This replaces the former separate
saedskifte_kategorier_uden_E_F.csv with six categories, which is retired. The
source file consolidated its six old categories into four by removing N-norm%
variants (for example, "Økologiske sædskifter med kvæggylle (107 N)" and
"...(65 N)" are now both "Øko samlet") and grouping the two konventionelle
svinegylle levels (150 N/80 N) under "Konv. svin samlet".

saedskiftevariant="1" (pure brak) belongs to all four categories at once, as in
the old CSV, because brak requires no gødning regardless of category.

KATEGORI_GODNING maps each category to the gødning parameters required by
candidate_evaluator.compute_n_inputs() as PRESET defaults. They remain freely
adjustable in the UI, in line with Phase 13's complete decoupling of gødning
selection from sædskifte selection; see GodningSettings.

The two consolidated categories ("Konv. svin samlet", "Øko samlet") have lost
their previous level subdivision in the source data itself. The Husdyr-gødning
kg N/ha column is empty for every consolidated row (verified 2026-09-02), so no
source value remains to choose between. "Øko samlet" uses the previous HIGHEST
level as the preset default (107), because the lower level is effectively
available through the scenarie's own N-norm% selector. For example, økologisk
65N ≈ 107N × 61%, close to the existing 60% N-norm% value. This is an
intentional simplification, not a new source value.

The two konventionelle gylle presets cap utilized N at what 170 kg total-N/ha
gives at the preset's own mineralsk andel: 170 × 75% = 127.5 for svinegylle and
170 × 70% = 119 for kvæggylle.

The svinegylle/kvæggylle utilization percentages for the konventionelle gylle
categories remain absent from every source file. The same official Danish
standard first-year utilization rates as before are reused (kvæggylle 70%,
svinegylle 75%), explicitly identified as an assumption.
"""
from __future__ import annotations

from functools import lru_cache

from app.services.rotations import saedskifte_library

KONVENTIONEL = "Konventionel"
OEKOLOGISK = "Økologisk"

# Category names as they appear in the source file's "Sammenlagt kategori" column.
PLANTE = "Plante"
KONV_SVIN_SAMLET = "Konv. svin samlet"
KONV_KVAEG = "Konv. kvæg"
OEKO_SAMLET = "Øko samlet"

# A standard number without a category has left the lookup file: the loader
# keeps its rotations for the simulations that use it. It is listed in the
# retired category of its driftsform, which only those simulations offer.
RETIRED_KONVENTIONEL = "Udgåede konventionelle"
RETIRED_OEKOLOGISK = "Udgåede økologiske"
# {kategori: dyrkningssystem}
RETIRED_KATEGORIER: dict[str, str] = {
    RETIRED_KONVENTIONEL: KONVENTIONEL,
    RETIRED_OEKOLOGISK: OEKOLOGISK,
}

# {kategori: {org_mineral_n, mineralsk_andel_pct, only_organic, dyrkningssystem}}
# org_mineral_n = kg utilized N/ha from organisk gødning (0 = pure kunstgødning).
# mineralsk_andel_pct = share of org_mineral_n considered immediately utilized
#   (the remainder enters the G0 pool).
# only_organic = True means no handelsgødning top-up (økologisk rule).
KATEGORI_GODNING: dict[str, dict] = {
    PLANTE: {
        "org_mineral_n": 0.0, "mineralsk_andel_pct": None,
        "only_organic": False, "dyrkningssystem": KONVENTIONEL,
    },
    KONV_SVIN_SAMLET: {
        "org_mineral_n": 127.5, "mineralsk_andel_pct": 75.0,
        "only_organic": False, "dyrkningssystem": KONVENTIONEL,
    },
    KONV_KVAEG: {
        "org_mineral_n": 119.0, "mineralsk_andel_pct": 70.0,
        "only_organic": False, "dyrkningssystem": KONVENTIONEL,
    },
    OEKO_SAMLET: {
        "org_mineral_n": 107.0, "mineralsk_andel_pct": 107.0 / 139.0 * 100.0,
        "only_organic": True, "dyrkningssystem": OEKOLOGISK,
    },
}


@lru_cache(maxsize=1)
def _reverse() -> dict[str, list[str]]:
    """Map kategori to numerically sorted saedskiftevariant values."""
    reverse: dict[str, list[str]] = {k: [] for k in [*KATEGORI_GODNING, *RETIRED_KATEGORIER]}
    for nr in saedskifte_library.list_saedskifter():
        for kategori in kategorier_for_saedskifte(nr):
            reverse.setdefault(kategori, []).append(nr)
    for nr_list in reverse.values():
        nr_list.sort(key=int)
    return reverse


def list_kategorier() -> list[str]:
    """Return the four category names."""
    return list(KATEGORI_GODNING.keys())


def list_retired_kategorier() -> list[str]:
    """Return the retired categories that hold at least one number."""
    return [kategori for kategori in RETIRED_KATEGORIER if _reverse()[kategori]]


def kategorier_for_saedskifte(saedskiftevariant: str) -> list[str]:
    """Return the categories to which a saedskiftevariant belongs.

    A library number without a category is retired, see RETIRED_KATEGORIER.
    """
    categories = saedskifte_library.get_kategori(saedskiftevariant)
    # No variants means no library number, e.g. the ref of a permanent afgrøde.
    if categories or not saedskifte_library.list_variants(saedskiftevariant):
        return categories
    organic = saedskifte_library.get_driftsform(saedskiftevariant) == OEKOLOGISK
    return [RETIRED_OEKOLOGISK if organic else RETIRED_KONVENTIONEL]


def saedskifter_for_kategori(kategori: str) -> list[str]:
    """Return every saedskiftevariant value belonging to a kategori."""
    return _reverse().get(kategori, [])


def dyrkningssystem_for_kategori(kategori: str) -> str:
    if kategori in RETIRED_KATEGORIER:
        return RETIRED_KATEGORIER[kategori]
    return KATEGORI_GODNING[kategori]["dyrkningssystem"]
