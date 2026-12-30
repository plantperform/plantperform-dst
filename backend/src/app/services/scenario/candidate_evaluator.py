"""Evaluate one sædskifte candidate (RotationCandidateRef) for one mark.

The evaluation covers N inputs, udvaskning, and dækningsbidrag for each
planning year, plus averages over the planning period.

The N-input logic in compute_n_inputs is ported from the "Organisk gødning"
sidebar in c:\\plantperform-nles\\streamlit_app.py (lines ~452-628, 911-1027).
The gødning parameters (org_mineral_n, mineralsk_andel_pct, only_organic) and
driftsform are scenarie-level choices (Phase 13's GodningSettings), completely
independent of the sædskifte being evaluated. See the compute_n_inputs docstring
for details.
"""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

from app.domain.optimization import NUM_YEARS, START_CALENDAR_YEAR, FieldCropRule
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateRef,
    RotationCandidateYearResult,
    RotationPositionOverride,
    RotationYear,
)
from app.domain.simulation import (
    OEKO_N_LOFT_BASIS,
    AutumnPlan,
    GodningSettings,
    Simulation,
    gets_oeko_n_tillaeg,
)
from app.domain.soil import PercolationByKategori, RegistrySoilData
from app.services.economics.db_calculator import calculate_db
from app.services.economics.udbytterespons import KONVENTIONEL, OEKOLOGISK, har_udbytterespons
from app.services.nles5 import bridge_v2
from app.services.nles5.engine import LowNitrogenModelError
from app.services.rotations import afgroede_normer, autumn_n, custom, saedskifte_library
from app.services.rotations.historical_secondary_crop import historical_secondary_crop
from app.services.virkemidler import (
    MELLEMAFGROEDE_E_FROEGRAES_KODE,
    MELLEMAFGROEDE_KODE,
    TIDLIG_SAANING_KODE,
    fravalgte_udlaeg_koder,
    virkemiddel_tilladt,
)

# A switched-off tidlig såning becomes a mellemafgrøde, and a switched-off
# mellemafgrøde, also one after frøgræs, becomes a tidlig såning.
_REPLACEMENT_VIRKEMIDDEL = {
    TIDLIG_SAANING_KODE: (MELLEMAFGROEDE_KODE, "Mellemafgrøde"),
    MELLEMAFGROEDE_KODE: (TIDLIG_SAANING_KODE, "Tidlig såning"),
    MELLEMAFGROEDE_E_FROEGRAES_KODE: (TIDLIG_SAANING_KODE, "Tidlig såning"),
}


def _replace_disabled_virkemidler(
    raw_rotation: list[tuple[int | None, int | None, str | None]],
    tidlig_saaning: bool,
    mellemafgrode: bool,
    efterafgrode: bool = True,
    standard: bool = True,
) -> list[tuple[int | None, int | None, str | None]]:
    """Apply a simulation's switched-off choices to a rotation.

    A switched-off efterafgrøde is removed. In a standard rotation a
    switched-off tidlig såning or mellemafgrøde is replaced by the other of
    the two on the same position, when that one is on and the hovedafgrøde
    allows it; otherwise it is removed too. Both give the same reduction, and
    next year's afgrøde must be the same vintersæd for either, which
    evaluate_sequence_for_mark checks. A position without a virkemiddel never
    gets one, so the library's variants without virkemidler stay as they are.
    In an eget sædskifte (standard=False) the author chose each year's
    virkemiddel, so a switched-off one is only removed.
    """
    disabled = fravalgte_udlaeg_koder(tidlig_saaning, mellemafgrode, efterafgrode)
    if not disabled:
        return raw_rotation
    rotation = []
    for afgrode_kode, udlaeg_kode, udlaeg_navn in raw_rotation:
        if udlaeg_kode in disabled:
            replacement = _REPLACEMENT_VIRKEMIDDEL.get(udlaeg_kode) if standard else None
            if (
                replacement is not None
                and replacement[0] not in disabled
                and virkemiddel_tilladt(replacement[0], afgrode_kode, None)
            ):
                udlaeg_kode, udlaeg_navn = replacement
            else:
                udlaeg_kode, udlaeg_navn = None, None
        rotation.append((afgrode_kode, udlaeg_kode, udlaeg_navn))
    return rotation


@lru_cache(maxsize=100_000)
def compute_n_inputs(
    afgrode_kode: int,
    prev_afgrode_kode: int | None,
    prev_udlaeg_kode: int | None,
    jbnr: int,
    n_norm_pct: float,
    org_mineral_n: float,
    mineralsk_andel_pct: float,
    only_organic: bool,
    irrigated: bool = False,
    driftsform: str = KONVENTIONEL,
    autumn_kg_n: float = 0.0,
    autumn_manure: bool = False,
) -> dict:
    """Calculate the N inputs of one position's crop, such as mncs, g0 and autumn_n.

    N-norm%: the scenarie's n_norm_pct is the total available N, forfrugtsværdi
    included. kvote_n = n_norm × N-norm%, and only the part the forfrugt does
    not cover is fertilized: net_scaled = max(0, kvote_n − fv_forfrugt). The cut
    applies only to crops with a yield-response curve for the driftsform
    (see economics.udbytterespons); every other crop is fertilized at 100 %,
    because there is no basis for the yield loss a cut would cause.

    org_mineral_n/mineralsk_andel_pct/only_organic are the scenarie's gødning
    choices (Phase 13's GodningSettings), independent of the sædskifte being
    evaluated:
      - driftsform økologisk: organisk gødning covers net_scaled in full, so
        eff_org = MNCS = net_scaled and org_mineral_n is not used. There is no
        handelsgødning to top up with, and a cap would leave every crop whose
        norm exceeds it below the norm, with no yield loss for the crops
        without a yield-response curve.
      - org_mineral_n=0 (pure mineral gødning): MNCS = net_scaled, G0=0.
        Organisk gødning versus handelsgødning is irrelevant to NLES5 when
        there is no organisk source. With only_organic there is no gødning
        at all: MNCS = 0.
      - only_organic=False (konventionel + gylle): eff_org is
        min(org_mineral_n, net_scaled), MNCS remains net_scaled because
        handelsgødning tops up to the full norm, and G0 reflects the unutilized
        part corresponding to the norm-limited eff_org allocation.
      - only_organic=True on a konventionel simulering: eff_org and MNCS are
        both min(org_mineral_n, net_scaled), with no handelsgødning top-up.
    G0 is always based on eff_org: eff_org × (100−mineralsk_andel%)/mineralsk_andel%.

    autumn_kg_n moves that much of the crop's N to the autumn before it, at most
    all of it: mncs and g0 are what is left in spring, and autumn_n and autumn_g0
    what the year before gets (see evaluate_sequence_for_mark), and
    autumn_mineral_n the handelsgødning among it.
    org_mineral_n_applied stays the crop's whole husdyrgødning. Where there is
    only one kind of gødning the moved N is that kind, whatever autumn_manure
    says. Autumn husdyrgødning comes out of the crop's own husdyrgødning; autumn
    handelsgødning leaves less room for it, as gødning stops at the norm.
    """
    norm = afgroede_normer.lookup_norm(afgrode_kode, jbnr, irrigated, only_organic)
    prev_norm = (
        afgroede_normer.lookup_norm(prev_afgrode_kode, jbnr, irrigated, only_organic)
        if prev_afgrode_kode is not None
        else None
    )
    fv_forfrugt = prev_norm["forfrugtsvaerdi"] if prev_norm else 0.0
    fv_forfrugt += afgroede_normer.catch_crop_preceding_crop_value(prev_udlaeg_kode)
    if not afgroede_normer.deducts_preceding_crop_value(norm):
        fv_forfrugt = 0.0

    if not norm or norm["n_norm"] is None:
        return {
            "mncs": 0.0, "g0": 0.0, "autumn_n": 0.0, "autumn_g0": 0.0,
            "autumn_mineral_n": 0.0, "net_n": None, "org_mineral_n_applied": 0.0,
            "fv_forfrugt": fv_forfrugt, "n_norm": None,
        }

    net_n = max(0.0, norm["n_norm"] - fv_forfrugt)
    # An organic curve is relative to the organic N-norm. On the konventionel
    # fallback the N would be cut without the yield loss that goes with it.
    below_norm = har_udbytterespons(afgrode_kode, driftsform) and (
        driftsform != OEKOLOGISK or norm.get("driftsform") == OEKOLOGISK
    )
    pct = float(n_norm_pct) if below_norm else 100.0
    net_scaled = max(0.0, norm["n_norm"] * pct / 100.0 - fv_forfrugt)

    if driftsform == OEKOLOGISK:
        eff_org = net_scaled
    elif org_mineral_n <= 0:
        crop_n = 0.0 if only_organic else net_scaled
        autumn_n_kg = min(autumn_kg_n, crop_n)
        return {
            "mncs": crop_n - autumn_n_kg, "g0": 0.0,
            "autumn_n": autumn_n_kg, "autumn_g0": 0.0, "autumn_mineral_n": autumn_n_kg,
            "net_n": net_n, "org_mineral_n_applied": 0.0,
            "fv_forfrugt": fv_forfrugt, "n_norm": norm["n_norm"],
        }
    else:
        eff_org = min(org_mineral_n, net_scaled)
    pool_pct = 100.0 - mineralsk_andel_pct
    # G0 intentionally uses eff_org, the norm-limited quantity actually
    # allocated, rather than the raw org_mineral_n scenarie setting. The old
    # app (streamlit_app.py, sidebar lines 966-986) calculates org_pool_n from
    # uncapped org_mineral_n. That assumes the maximum permitted quantity of
    # husdyrgødning is always physically applied regardless of the afgrøde's
    # need. This assumption is confirmed to be wrong: gødning is applied only
    # up to the norm. org_mineral_n is an upper limit on allocated utilized N,
    # not a fixed applied quantity. G0 must therefore reflect the organically
    # bound remainder of the quantity actually allocated (eff_org), not the cap.
    if only_organic or driftsform == OEKOLOGISK or autumn_manure:
        autumn_n_kg = min(autumn_kg_n, eff_org)
        autumn_org = autumn_n_kg
    else:
        autumn_n_kg = min(autumn_kg_n, net_scaled)
        autumn_org = 0.0
        eff_org = min(eff_org, net_scaled - autumn_n_kg)
    g0 = (eff_org - autumn_org) * (pool_pct / mineralsk_andel_pct)
    autumn_g0 = autumn_org * (pool_pct / mineralsk_andel_pct)

    if only_organic:
        crop_n = eff_org
    else:
        crop_n = net_scaled  # Organisk gødning + handelsgødning always total the full norm

    return {
        "mncs": crop_n - autumn_n_kg,
        "g0": g0,
        "autumn_n": autumn_n_kg,
        "autumn_g0": autumn_g0,
        "autumn_mineral_n": autumn_n_kg - autumn_org,
        "net_n": net_n,
        "org_mineral_n_applied": eff_org,
        "fv_forfrugt": fv_forfrugt,
        "n_norm": norm["n_norm"],
    }


def evaluate_sequence_for_mark(
    result_ref: RotationCandidateRef,
    afgrode_seq: list[int | None],
    udlaeg_seq: list[int | None],
    udlaeg_navn_seq: list[str | None],
    active_len: int,
    jbnr: int,
    driftsform: str,
    org_mineral_n: float,
    mineralsk_andel_pct: float,
    only_organic: bool,
    n_indhold_kg_per_ton: float = 6.0,
    irrigated: bool = False,
    irrigated_crops: frozenset[int] = frozenset(),
    fdato: str = "20/8",
    precision_dagsbasis: bool = False,
    majs_hoestdato: str = "29/9",
    praecisionsjordbrug: bool = False,
    base_ref: RotationCandidateRef | None = None,
    overrides: list[RotationPositionOverride] = (),
    start_year: int = 1,
    real_history: dict[str, dict] | None = None,
    percolation_by_kategori: PercolationByKategori | None = None,
    org_n_topsoil: float | None = None,
    s_soil: float | None = None,
    economics_key: str = "",
    autumn_plan: AutumnPlan = (),
    oeko_n_loft: int = OEKO_N_LOFT_BASIS,
    planning_years: int = NUM_YEARS,
) -> RotationCandidateEvaluation:
    """Evaluate the planning window with the full expanded rotation as context.

    The input afgrøde/udlæg sequences cover the expanded rotation (active_len),
    which can be longer than the scored period. This evaluation is shared by
    evaluate_candidate_for_mark (library lookup) and evaluate_with_overrides
    (Phase 10, manual single-position adjustment).

    Optional real_history has the shape
    {2025: {"code", "mncs", "mnca", "g0", "secondary_crop"}, 2026: {...}} and
    comes from historisk_goedning.real_history_lookback. It contains the mark's
    own actual 2025/26 afgrøder and their historical N inputs (Bilag 3), used to
    seed f1/f2/g1/g2/m1/m2 for positions 0 (2027) and 1 (2028) instead of
    cycling to a hypothetical future position in the same candidate. Only those
    two positions' lookbacks are affected; the rest of the rotation (2029+)
    still uses the scenarie's unchanged gødning choices. The 2026 catch crop
    the mark reported is position 0's previous secondary crop. Omitting
    real_history keeps the previous behavior of purely cyclic lookback.

    autumn_plan moves part of a crop's N to the autumn before it. NLES5 counts
    a year from April to March, so position i gets the autumn N of next year's
    crop as MNCA, and the organically bound part of autumn husdyrgødning in its
    G0, and next year's crop keeps the rest for spring. Yield, cost and the
    allocated figures follow the crop, whichever year the N was spread. Whether
    a crop stands in autumn follows the cycle, also for position 0. The first
    crop's autumn is 2026, which is outside the planning window. The final
    scored year includes autumn N for the crop just beyond that window.
    """
    n_norm_pct = float(result_ref.n_norm_pct)

    # A mellemafgrøde or tidlig såning that the hovedafgrøde or next year's
    # afgrøde rules out, also after a manual edit, is no virkemiddel at all:
    # no effect, no establishment cost, and no udlæg shown.
    udlaeg_seq = list(udlaeg_seq)
    udlaeg_navn_seq = list(udlaeg_navn_seq)
    positions = range(len(afgrode_seq))
    following_crop = afgrode_seq[0]
    source_ref = base_ref or result_ref
    if custom.is_custom(source_ref.saedskiftevariant) and not overrides:
        source_variant, _ = custom.resolve_variant(source_ref.saedskiftevariant, source_ref.variant)
        following_crop = source_variant.positions[
            (start_year - 1 + len(afgrode_seq)) % len(source_variant.positions)
        ].afgrode_kode
    for i in positions:
        if not virkemiddel_tilladt(
            udlaeg_seq[i], afgrode_seq[i],
            following_crop if i == len(afgrode_seq) - 1 else afgrode_seq[(i + 1) % active_len],
        ):
            udlaeg_seq[i] = udlaeg_navn_seq[i] = None

    def prev_code_for(i: int) -> int | None:
        """Return the afgrødekode one year before position i.

        Position 0 uses actual 2026 history when real_history is provided;
        otherwise the lookup cycles through the candidate.
        """
        idx = i - 1
        if real_history is not None and idx < 0:
            entry = real_history.get(str(START_CALENDAR_YEAR + idx))
            if entry is not None:
                return entry["code"]
        return afgrode_seq[idx % active_len]

    def prev_udlaeg_for(i: int) -> int | None:
        idx = i - 1
        # The actual year before 2027 has the mark's reported catch crop, which
        # depends on the candidate's crop after it: before an autumn-sown
        # crop it was an intermediate crop or early sowing, or nothing.
        if real_history is not None and idx < 0:
            entry = real_history.get(str(START_CALENDAR_YEAR + idx))
            if entry is None:
                return None
            return historical_secondary_crop(
                entry.get("secondary_crop"), entry["code"], afgrode_seq[i],
            )
        return udlaeg_seq[idx % active_len]

    autumn_by_crop = {code: (kg_n, manure) for code, kg_n, manure in autumn_plan}

    def autumn_for(i: int) -> tuple[float, bool]:
        code = afgrode_seq[i]
        cycle_prev = (i - 1) % active_len
        if code in autumn_by_crop and autumn_n.stands_in_autumn(
            code, afgrode_seq[cycle_prev], udlaeg_seq[cycle_prev]
        ):
            return autumn_by_crop[code]
        return 0.0, False

    def irrigated_at(code: int | None) -> bool:
        return irrigated or code in irrigated_crops

    n_inputs = [
        compute_n_inputs(
            afgrode_seq[i],
            prev_code_for(i),
            prev_udlaeg_for(i),
            jbnr,
            n_norm_pct,
            org_mineral_n,
            mineralsk_andel_pct,
            only_organic,
            irrigated_at(afgrode_seq[i]),
            driftsform,
            *autumn_for(i),
        )
        for i in positions
    ]
    mnca = [n_inputs[(i + 1) % active_len]["autumn_n"] for i in positions]
    g0_by_year = [
        n_inputs[i]["g0"] + n_inputs[(i + 1) % active_len]["autumn_g0"] for i in positions
    ]

    def lookback(i: int, offset: int) -> tuple[int | None, float, float, float]:
        """Return (code, f, m, g) for the afgrøde `offset` years before position i.

        Use actual 2025/26 history when cycling would otherwise select a
        hypothetical future position in the same candidate. This applies only
        to lookbacks from position 0/2027 and 1/2028, per the confirmed rule.
        """
        idx = i - offset
        if real_history is not None and idx < 0:
            entry = real_history.get(str(START_CALENDAR_YEAR + idx))
            if entry is not None:
                code = entry["code"]
                f = afgroede_normer.lookup_nfix(code, jbnr, irrigated) if code is not None else 0.0
                return code, f, entry["mncs"] + entry["mnca"], entry["g0"]
        wrapped = idx % active_len
        code = afgrode_seq[wrapped]
        f = afgroede_normer.lookup_nfix(code, jbnr, irrigated_at(code)) if code is not None else 0.0
        return code, f, n_inputs[wrapped]["mncs"] + mnca[wrapped], g0_by_year[wrapped]

    # Keep the lookbacks and the following crop's autumn N identical to a long
    # run. Only the scored years need NLES5, economics and detailed reports.
    years: list[RotationCandidateYearResult] = []
    for i in range(planning_years):
        this_code = afgrode_seq[i]
        next_code = afgrode_seq[(i + 1) % active_len]
        prev_code, f1, m1, g1 = lookback(i, 1)
        prev2_code, f2, m2, g2 = lookback(i, 2)
        udl_code = udlaeg_seq[i]

        f0 = (
            afgroede_normer.lookup_nfix(this_code, jbnr, irrigated_at(this_code))
            if this_code is not None
            else 0.0
        )

        try:
            leaching = bridge_v2.evaluate_leaching_position(
                afgrode_kode=this_code,
                next_afgrode_kode=next_code,
                prev_afgrode_kode=prev_code,
                prev_prev_afgrode_kode=prev2_code,
                udlaeg_kode=udl_code,
                prev_udlaeg_kode=prev_udlaeg_for(i),
                jbnr=jbnr,
                mncs=n_inputs[i]["mncs"],
                mnca=mnca[i],
                g0=g0_by_year[i],
                m1=m1, m2=m2, f0=f0, f1=f1, f2=f2, g1=g1, g2=g2,
                irrigated=irrigated_at(this_code),
                fdato=fdato, precision_dagsbasis=precision_dagsbasis,
                majs_hoestdato=majs_hoestdato,
                praecisionsjordbrug=praecisionsjordbrug,
                y=START_CALENDAR_YEAR + i,
                percolation_by_kategori=percolation_by_kategori,
                org_n_topsoil=org_n_topsoil,
                s_soil=s_soil,
            )
        except LowNitrogenModelError:
            # Known NLES5 low-N edge: a negative fractional-power base has no
            # real result. Missing soil data raises a different exception.
            leaching = {}
        # org_mineral_n_applied is the utilized/mineral part of husdyrgødning,
        # the only part that counts toward the norm, like handelsgødning. g0 is
        # the remaining organically bound part; it does not count toward the
        # norm but enters L_nuar through G0/G1/G2 above.
        crop_n = n_inputs[i]["mncs"] + n_inputs[i]["autumn_n"]
        tildelt_husdyrgodning_udnyttet = n_inputs[i]["org_mineral_n_applied"]
        tildelt_handelsgodning = max(0.0, crop_n - tildelt_husdyrgodning_udnyttet)
        # Tonnage overview of the husdyrgødning actually allocated to this
        # position. This intentionally uses tildelt_husdyrgodning_udnyttet
        # (eff_org, this position's norm-limited allocation), not the raw
        # org_mineral_n scenarie setting. org_mineral_n is an upper limit on
        # utilized N allocated through husdyrgødning, not a fixed applied
        # quantity; gødning is applied only up to the norm. If there is no norm
        # (for example, brak or administrative land),
        # tildelt_husdyrgodning_udnyttet is already 0, so tonnage is also 0.
        husdyrgodning_ton = (
            tildelt_husdyrgodning_udnyttet / n_indhold_kg_per_ton
            if n_indhold_kg_per_ton > 0
            else 0.0
        )
        db = calculate_db(
            this_code, driftsform, jbnr,
            mncs=crop_n - n_inputs[i]["autumn_mineral_n"],
            mnca=n_inputs[i]["autumn_mineral_n"], irrigated=irrigated_at(this_code),
            org_mineral_n_applied=tildelt_husdyrgodning_udnyttet,
            udlaeg_kode=udl_code, only_organic=only_organic,
            praecisionsjordbrug=praecisionsjordbrug,
            forfrugtsvaerdi=n_inputs[i]["fv_forfrugt"],
            husdyrgodning_ton_pr_ha=husdyrgodning_ton,
            **({"rotation_crop": True} if custom.contains_crop(this_code) else {}),
            oeko_n_tillaeg=gets_oeko_n_tillaeg(driftsform, oeko_n_loft),
            **({"economics_key": economics_key} if economics_key else {}),
        )
        crop_params = afgroede_normer.lookup_crop_params(this_code)

        years.append(RotationCandidateYearResult(
            year=RotationYear(
                afgrode_kode=this_code,
                afgrode_navn=crop_params.get("navn", ""),
                udlaeg_kode=udl_code,
                udlaeg_navn=udlaeg_navn_seq[i],
            ),
            leaching_kg_n_ha=leaching.get("L_nuar", 0.0),
            leaching_detail=leaching,
            db_kr_ha=db["db"],
            db_detail=db,
            forfrugtsvaerdi_kgn_ha=n_inputs[i]["fv_forfrugt"],
            tildelt_husdyrgodning_udnyttet_kgn_ha=tildelt_husdyrgodning_udnyttet,
            tildelt_handelsgodning_kgn_ha=tildelt_handelsgodning,
            husdyrgodning_organisk_bundet_kgn_ha=n_inputs[i]["g0"] + n_inputs[i]["autumn_g0"],
            autumn_allocated_kg_n_ha=n_inputs[i]["autumn_n"],
            husdyrgodning_ton_pr_ha=husdyrgodning_ton,
            **({"rotation_crop": True} if custom.contains_crop(this_code) else {}),
            afgrode_norm_kgn_ha=n_inputs[i]["n_norm"],
            n_norm_pct=n_norm_pct,
        ))

    cycle = years[:active_len]
    avg_leaching = sum(y.leaching_kg_n_ha for y in cycle) / len(cycle)
    avg_db = sum(y.db_kr_ha for y in cycle) / len(cycle)
    # FEN is meaningful only for afgrøder measured in FE (helsæd/græs):
    # grovfoderudbytte, using the same definition as TabSaedsk's
    # "Grovfoder FEN pr. ha".
    fen_values = [
        year.db_detail["udbytte"]
        for year in cycle
        if year.db_detail.get("udbytteenhed") == "FE/ha"
    ]
    avg_fen = sum(fen_values) / len(cycle) if fen_values else 0.0

    return RotationCandidateEvaluation(
        ref=result_ref,
        active_len=active_len,
        years=years,
        continuation_codes=tuple(afgrode_seq[planning_years:active_len]),
        avg_leaching_kg_n_ha=avg_leaching,
        avg_db_kr_ha=avg_db,
        avg_fen=avg_fen,
        base_ref=base_ref,
        overrides=list(overrides),
        start_year=start_year,
    )


def evaluate_candidate_for_mark(
    ref: RotationCandidateRef,
    jbnr: int,
    driftsform: str,
    org_mineral_n: float,
    mineralsk_andel_pct: float,
    only_organic: bool,
    n_indhold_kg_per_ton: float = 6.0,
    start_year: int = 1,
    irrigated: bool = False,
    fdato: str = "20/8",
    precision_dagsbasis: bool = False,
    majs_hoestdato: str = "29/9",
    praecisionsjordbrug: bool = False,
    tidlig_saaning: bool = True,
    mellemafgrode: bool = True,
    efterafgrode: bool = True,
    real_history: dict[str, dict] | None = None,
    percolation_by_kategori: PercolationByKategori | None = None,
    org_n_topsoil: float | None = None,
    s_soil: float | None = None,
    economics_key: str = "",
    autumn_plan: AutumnPlan = (),
    oeko_n_loft: int = OEKO_N_LOFT_BASIS,
    planning_years: int = NUM_YEARS,
) -> RotationCandidateEvaluation | None:
    """Evaluate a sædskifte candidate for the selected planning window.

    Each position includes udvaskning and DB. Return None when (saedskiftevariant, variant)
    is absent from the dataset; callers should skip these rather than fail.
    """
    raw_rotation = saedskifte_library.generate_rotation(
        ref.saedskiftevariant, ref.variant, start_year
    )
    raw_rotation = _replace_disabled_virkemidler(
        raw_rotation, tidlig_saaning, mellemafgrode, efterafgrode,
        standard=not custom.is_custom(str(ref.saedskiftevariant)),
    )
    active_len = saedskifte_library.rotation_active_len(raw_rotation)
    if active_len == 0:
        return None

    afgrode_seq = [code for code, _, _ in raw_rotation]
    udlaeg_seq = [under for _, under, _ in raw_rotation]
    udlaeg_navn_seq = [name for _, _, name in raw_rotation]

    return evaluate_sequence_for_mark(
        ref, afgrode_seq, udlaeg_seq, udlaeg_navn_seq, active_len,
        jbnr, driftsform, org_mineral_n, mineralsk_andel_pct, only_organic,
        n_indhold_kg_per_ton=n_indhold_kg_per_ton,
        irrigated=irrigated, fdato=fdato, precision_dagsbasis=precision_dagsbasis,
        majs_hoestdato=majs_hoestdato,
        planning_years=planning_years,
        praecisionsjordbrug=praecisionsjordbrug,
        start_year=start_year,
        real_history=real_history,
        percolation_by_kategori=percolation_by_kategori,
        org_n_topsoil=org_n_topsoil,
        s_soil=s_soil,
        economics_key=economics_key,
        autumn_plan=autumn_plan,
        oeko_n_loft=oeko_n_loft,
    )


def _rotation_for_ref(
    ref: RotationCandidateRef, start_year: int
) -> list[saedskifte_library.RawPosition]:
    if ref.saedskiftevariant == "permanent" and ref.variant.isdigit():
        return [(int(ref.variant), None, None)] * NUM_YEARS
    return saedskifte_library.generate_rotation(ref.saedskiftevariant, ref.variant, start_year)


def evaluation_args(
    simulation: Simulation,
    imk_id: int | None,
    jbnr: int,
    real_history: dict[str, dict] | None,
    soil_data: RegistrySoilData | None,
) -> dict:
    """Use the same field inputs for manual edits, shifts and winning reports."""
    percolation, org_n, s_soil = soil_data or (None, None, None)
    return {
        **simulation.godning.model_dump(exclude={"autumn_allocations"}),
        "autumn_plan": simulation.godning.autumn_plan(),
        "planning_years": simulation.optimization_settings.planning_years,
        "jbnr": jbnr,
        "irrigated_crops": simulation.vanding.crops_for(imk_id, jbnr),
        "fdato": simulation.eea_fdato,
        "precision_dagsbasis": simulation.eea_precision_dagsbasis,
        "majs_hoestdato": simulation.majs_hoestdato,
        "praecisionsjordbrug": simulation.praecisionsjordbrug,
        "tidlig_saaning": simulation.tidlig_saaning,
        "mellemafgrode": simulation.mellemafgrode,
        "efterafgrode": simulation.efterafgrode,
        "real_history": real_history,
        "percolation_by_kategori": percolation,
        "org_n_topsoil": org_n,
        "s_soil": s_soil,
        "economics_key": simulation.economics_snapshot.overrides.cache_key(),
    }


def evaluate_with_overrides(
    base_ref: RotationCandidateRef,
    overrides: list[RotationPositionOverride],
    jbnr: int,
    driftsform: str,
    org_mineral_n: float,
    mineralsk_andel_pct: float,
    only_organic: bool,
    n_indhold_kg_per_ton: float = 6.0,
    irrigated: bool = False,
    irrigated_crops: frozenset[int] = frozenset(),
    fdato: str = "20/8",
    precision_dagsbasis: bool = False,
    majs_hoestdato: str = "29/9",
    praecisionsjordbrug: bool = False,
    tidlig_saaning: bool = True,
    mellemafgrode: bool = True,
    efterafgrode: bool = True,
    start_year: int = 1,
    real_history: dict[str, dict] | None = None,
    percolation_by_kategori: PercolationByKategori | None = None,
    org_n_topsoil: float | None = None,
    s_soil: float | None = None,
    economics_key: str = "",
    autumn_plan: AutumnPlan = (),
    oeko_n_loft: int = OEKO_N_LOFT_BASIS,
    crop_rule: FieldCropRule | None = None,
    excluded_crop_codes: frozenset[int] = frozenset(),
    planning_years: int = NUM_YEARS,
) -> RotationCandidateEvaluation | None:
    """Evaluate a candidate after applying manual changes to the library result.

    This works like evaluate_candidate_for_mark but overrides the hovedafgrøde
    (and optionally udlæg) in one or more positions and/or shifts the
    rotation's cyclic starting point (one-based start_year, "ryk sædskiftet
    frem/tilbage" in the old app's "Startår i rotation"). Phase 10's live
    "Rediger manuelt" calculation uses this function. An overridden position
    retains its library udlæg/virkemiddel unless the override also sets
    udlaeg_set=true, in which case its own udlaeg_kode/udlaeg_navn replace it.

    result.ref remains equal to base_ref when neither overrides nor start_year
    changed, making a preview without changes identical to a regular library
    lookup. Otherwise it is a synthetic, collision-free ref with the variant
    suffix "+manuel". A pure start_year shift also needs a synthetic ref;
    otherwise its actual afgrøde sequence would share an ID with the different
    start_year=1 candidate in the stored candidate set.
    """
    custom.validate_overrides(base_ref, overrides, start_year, driftsform)
    raw_rotation = _rotation_for_ref(base_ref, start_year)
    raw_rotation = _replace_disabled_virkemidler(
        raw_rotation, tidlig_saaning, mellemafgrode, efterafgrode,
        standard=not custom.is_custom(str(base_ref.saedskiftevariant)),
    )
    active_len = saedskifte_library.rotation_active_len(raw_rotation)
    if active_len == 0:
        return None

    afgrode_seq = [code for code, _, _ in raw_rotation]
    udlaeg_seq = [under for _, under, _ in raw_rotation]
    udlaeg_navn_seq = [name for _, _, name in raw_rotation]
    for override in overrides:
        afgrode_seq[override.position] = override.afgrode_kode
        if override.udlaeg_set:
            udlaeg_seq[override.position] = override.udlaeg_kode
            udlaeg_navn_seq[override.position] = override.udlaeg_navn

    if excluded_crop_codes and not excluded_crop_codes.isdisjoint(afgrode_seq[:active_len]):
        return None
    if crop_rule and not crop_rule.allows(afgrode_seq[:active_len], base_ref.saedskiftevariant):
        return None

    if overrides or start_year != 1:
        suffix_parts = []
        if start_year != 1:
            suffix_parts.append(f"sy{start_year}")
        if overrides:
            ov_signature = ",".join(
                f"{o.position}:{o.afgrode_kode}"
                + (f":u{o.udlaeg_kode}" if o.udlaeg_set else "")
                for o in sorted(overrides, key=lambda o: o.position)
            )
            suffix_parts.append(f"ov[{ov_signature}]")
        result_ref = RotationCandidateRef(
            saedskiftevariant=base_ref.saedskiftevariant,
            variant=f"{base_ref.variant}+manuel-{'-'.join(suffix_parts)}",
            n_norm_pct=base_ref.n_norm_pct,
        )
    else:
        result_ref = base_ref

    return evaluate_sequence_for_mark(
        result_ref, afgrode_seq, udlaeg_seq, udlaeg_navn_seq, active_len,
        jbnr, driftsform, org_mineral_n, mineralsk_andel_pct, only_organic,
        n_indhold_kg_per_ton=n_indhold_kg_per_ton,
        irrigated=irrigated, irrigated_crops=irrigated_crops,
        fdato=fdato, precision_dagsbasis=precision_dagsbasis,
        majs_hoestdato=majs_hoestdato,
        praecisionsjordbrug=praecisionsjordbrug,
        base_ref=base_ref, overrides=overrides, start_year=start_year,
        planning_years=planning_years,
        real_history=real_history,
        percolation_by_kategori=percolation_by_kategori,
        org_n_topsoil=org_n_topsoil,
        s_soil=s_soil,
        economics_key=economics_key,
        autumn_plan=autumn_plan,
        oeko_n_loft=oeko_n_loft,
    )


@dataclass(frozen=True)
class PreparedCandidate:
    ref: RotationCandidateRef
    rotation: tuple[tuple[int | None, int | None, str | None], ...]
    active_len: int


def prepare_candidates(
    saedskiftevarianter,
    n_norm_procenter,
    tidlig_saaning=True,
    mellemafgrode=True,
    efterafgrode=True,
) -> tuple[PreparedCandidate, ...]:
    """Resolve and deduplicate field-independent candidate inputs once per job."""
    with custom.measure_scope(tidlig_saaning, mellemafgrode, efterafgrode):
        custom.check_expansion(saedskiftevarianter, n_norm_procenter)
        prepared = []
        seen_ref_ids = set()
        seen_rotation_by_n_norm = {}
        for saedskiftevariant in saedskiftevarianter:
            for variant in saedskifte_library.list_variants(saedskiftevariant):
                raw = saedskifte_library.generate_rotation(saedskiftevariant, variant)
                rotation = tuple(
                    _replace_disabled_virkemidler(
                        raw, tidlig_saaning, mellemafgrode, efterafgrode,
                        standard=not custom.is_custom(str(saedskiftevariant)),
                    )
                )
                active_len = saedskifte_library.rotation_active_len(rotation)
                for n_norm_pct in n_norm_procenter:
                    ref = RotationCandidateRef(
                        saedskiftevariant=saedskiftevariant, variant=variant, n_norm_pct=n_norm_pct
                    )
                    ref_id = ref.to_id()
                    if ref_id in seen_ref_ids:
                        continue
                    seen_ref_ids.add(ref_id)
                    seen = seen_rotation_by_n_norm.setdefault(n_norm_pct, set())
                    if rotation in seen:
                        continue
                    seen.add(rotation)
                    if active_len:
                        prepared.append(PreparedCandidate(ref, rotation, active_len))
        return tuple(prepared)


def generate_candidates_for_field(
    saedskiftevarianter: list[str],
    n_norm_procenter: list[str],
    jbnr: int,
    godning: GodningSettings,
    fdato: str = "20/8",
    precision_dagsbasis: bool = False,
    majs_hoestdato: str = "29/9",
    praecisionsjordbrug: bool = False,
    tidlig_saaning: bool = True,
    mellemafgrode: bool = True,
    efterafgrode: bool = True,
    real_history: dict[str, dict] | None = None,
    percolation_by_kategori: PercolationByKategori | None = None,
    org_n_topsoil: float | None = None,
    s_soil: float | None = None,
    economics_key: str = "",
    prepared: tuple[PreparedCandidate, ...] | None = None,
    irrigated_crops: frozenset[int] = frozenset(),
    planning_years: int = NUM_YEARS,
) -> list[RotationCandidateEvaluation]:
    """Evaluate prepared rotations using this field's soil and history."""
    if prepared is None:
        prepared = prepare_candidates(
            saedskiftevarianter,
            n_norm_procenter,
            tidlig_saaning,
            mellemafgrode,
            efterafgrode,
        )
    return [
        evaluate_sequence_for_mark(
            item.ref,
            [year[0] for year in item.rotation],
            [year[1] for year in item.rotation],
            [year[2] for year in item.rotation],
            item.active_len,
            jbnr,
            godning.driftsform,
            godning.org_mineral_n,
            godning.mineralsk_andel_pct,
            godning.only_organic,
            n_indhold_kg_per_ton=godning.n_indhold_kg_per_ton,
            irrigated_crops=irrigated_crops,
            planning_years=planning_years,
            fdato=fdato,
            precision_dagsbasis=precision_dagsbasis,
            majs_hoestdato=majs_hoestdato,
            praecisionsjordbrug=praecisionsjordbrug,
            real_history=real_history,
            percolation_by_kategori=percolation_by_kategori,
            org_n_topsoil=org_n_topsoil,
            s_soil=s_soil,
            economics_key=economics_key,
            autumn_plan=godning.autumn_plan(),
            oeko_n_loft=godning.oeko_n_loft,
        )
        for item in prepared
    ]


def generate_permanent_crop_candidate(
    afgrode_kode: int,
    jbnr: int,
    godning: GodningSettings,
    fdato: str = "20/8",
    precision_dagsbasis: bool = False,
    majs_hoestdato: str = "29/9",
    real_history: dict[str, dict] | None = None,
    percolation_by_kategori: PercolationByKategori | None = None,
    org_n_topsoil: float | None = None,
    s_soil: float | None = None,
    economics_key: str = "",
    irrigated_crops: frozenset[int] = frozenset(),
    planning_years: int = NUM_YEARS,
) -> RotationCandidateEvaluation:
    """Evaluate the "keep growing this permanent crop" candidate for a field.

    A field whose latest real crop is permanent (see
    afgroede_normer.is_permanent_afgrode) has no rotation to pick from, so it
    is locked to this crop in all eight positions. The crop is fertilised like
    every other candidate, from the simulation's fertiliser settings at 100 %
    N-norm, so an Økologisk simulation gives it no mineral fertiliser either.
    Only the lookback to 2025/26 comes from the field's real history (Bilag 3).
    """
    return evaluate_sequence_for_mark(
        RotationCandidateRef(
            saedskiftevariant="permanent", variant=str(afgrode_kode), n_norm_pct="100",
        ),
        [afgrode_kode] * NUM_YEARS,
        [None] * NUM_YEARS,
        [None] * NUM_YEARS,
        NUM_YEARS,
        jbnr,
        godning.driftsform,
        godning.org_mineral_n,
        godning.mineralsk_andel_pct,
        godning.only_organic,
        n_indhold_kg_per_ton=godning.n_indhold_kg_per_ton,
        irrigated_crops=irrigated_crops,
        planning_years=planning_years,
        fdato=fdato,
        precision_dagsbasis=precision_dagsbasis,
        majs_hoestdato=majs_hoestdato,
        real_history=real_history,
        percolation_by_kategori=percolation_by_kategori,
        org_n_topsoil=org_n_topsoil,
        s_soil=s_soil,
        economics_key=economics_key,
        autumn_plan=godning.autumn_plan(),
        oeko_n_loft=godning.oeko_n_loft,
    )
