from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import Field
from sqlalchemy.orm import Session

from app.api.v0.memberships import require_farm_write_access
from app.auth import AuthenticatedUser, current_user
from app.data import saedskifte_store
from app.data.db import get_db
from app.data.registry_repository import get_registry_fields
from app.data.repository import get_farm, get_registry_soil_data_batch, list_fields
from app.domain.base import CamelModel
from app.domain.rotation_candidate import RotationCandidateEvaluation, RotationCandidateRef
from app.domain.saedskifte import RotationDefinitionError
from app.domain.simulation import PERMANENT_CROP_N_ABOVE_NORM, GodningSettings
from app.services.economics.db_calculator import KONVENTIONEL, OEKOLOGISK, mangler_oekonomi
from app.services.rotations import (
    afgroede_normer,
    autumn_n,
    choices,
    custom,
    saedskifte_kategorier,
    saedskifte_library,
)
from app.services.rotations.choices import AfgrodeKodeOption
from app.services.rotations.historisk_goedning import real_history_lookback
from app.services.scenario.candidate_evaluator import evaluate_candidate_for_mark
from app.services.soil.jbnr import jbnr_for_registry

router = APIRouter(
    dependencies=[Depends(require_farm_write_access)],
    prefix="/farms/{farm_id}/rotation-candidates",
    tags=["rotation candidates"],
)
CurrentUser = Annotated[AuthenticatedUser, Depends(current_user)]
DbSession = Annotated[Session, Depends(get_db)]


def _require_farm_member(farm_id: str, user: CurrentUser) -> AuthenticatedUser:
    if get_farm(farm_id, user.email) is None:
        raise HTTPException(status_code=404, detail="Bedrift ikke fundet")
    return user


FarmMember = Annotated[AuthenticatedUser, Depends(_require_farm_member)]


class EvaluateRotationCandidatesRequest(CamelModel):
    field_ids: list[str] = Field(min_length=1)
    godning: GodningSettings
    candidate_refs: list[RotationCandidateRef] = Field(min_length=1)
    start_year: int = 1
    irrigated: bool = False


class FieldRotationCandidates(CamelModel):
    field_id: str
    jbnr: int
    candidates: list[RotationCandidateEvaluation]


class RotationCandidateOption(CamelModel):
    can_copy: bool = False
    name: str | None = None
    ref: RotationCandidateRef
    active_len: int
    crop_sequence: list[str]


class SaedskifteOption(CamelModel):
    can_copy: bool = False
    name: str | None = None
    saedskiftevariant: str
    crop_sequence: list[str]
    crops: list[str]
    active_len: int


class RotationKategoriOption(CamelModel):
    kategori: str
    dyrkningssystem: str
    antal_saedskifter: int
    saedskifter: list[SaedskifteOption]
    # Numbers that have left the lookup file, only to be offered where already used.
    retired: bool = False


class AutumnCropOption(CamelModel):
    afgrode_kode: int
    navn: str
    group: str
    norm_min_kg_n_ha: float
    norm_max_kg_n_ha: float


class PermanentCropOption(CamelModel):
    """A permanent crop whose N the simulation may set instead of its norm."""

    afgrode_kode: int
    navn: str
    norm_min_kg_n_ha: float
    norm_max_kg_n_ha: float
    # The most the crop may get: its highest norm plus the allowed excess.
    max_kg_n_ha: float
    # The udbyttenorm the N does not change, for crops that have one.
    udbyttenorm: float | None = None
    udbytteenhed: str | None = None
    # Whether the crop has economics at all; without it the N costs nothing.
    har_oekonomi: bool = True


class GodningPresetOption(CamelModel):
    navn: str
    godning: GodningSettings


def _crop_name(code: int) -> str:
    return afgroede_normer.lookup_crop_params(code).get("navn", str(code))


def _saedskifte_preview(saedskiftevariant: str) -> SaedskifteOption | None:
    """Provide a cheap afgrøde-sequence preview for one saedskiftevariant.

    The sequence is the first variant's, and `crops` holds the afgrøder of
    every variant, without NLES5/DB2 calculation. Intended for the expandable
    category list in "Nyt scenarie", not actual evaluation.
    """
    variants = saedskifte_library.list_variants(saedskiftevariant)
    if not variants:
        return None

    def active_codes(variant: str) -> list[int]:
        raw = saedskifte_library.get_raw_rotation(saedskiftevariant, variant)
        active_len = saedskifte_library.rotation_active_len(raw)
        return [code for code, _udl, _udl_navn in raw[:active_len]]

    sequence = [_crop_name(code) for code in active_codes(variants[0])]
    return SaedskifteOption(
        saedskiftevariant=saedskiftevariant,
        crop_sequence=sequence,
        crops=sorted({_crop_name(code) for variant in variants for code in active_codes(variant)}),
        active_len=len(sequence),
    )


@router.get("/kategorier", response_model=list[RotationKategoriOption])
def list_rotation_kategorier(farm_id: str, user: FarmMember) -> list[RotationKategoriOption]:
    """Return the four sædskifte categories (driftsform + gødning level).

    Each category contains its individual sædskifte options with afgrøde-sequence
    previews, allowing users to expand it and select specific sædskifter in
    "Nyt scenarie". The user's own sædskifter follow in a category of their own,
    and the retired numbers come last.
    """
    options = []
    for kategori in [
        *saedskifte_kategorier.list_kategorier(),
        *saedskifte_kategorier.list_retired_kategorier(),
    ]:
        saedskiftevarianter = saedskifte_kategorier.saedskifter_for_kategori(kategori)
        saedskifter = [
            preview
            for sv in saedskiftevarianter
            if (preview := _saedskifte_preview(sv)) is not None
        ]
        options.append(
            RotationKategoriOption(
                kategori=kategori,
                dyrkningssystem=saedskifte_kategorier.dyrkningssystem_for_kategori(kategori),
                antal_saedskifter=len(saedskiftevarianter),
                saedskifter=saedskifter,
                retired=kategori in saedskifte_kategorier.RETIRED_KATEGORIER,
            )
        )
    groups, copyable = saedskifte_store.available_for_farm(farm_id, user.email)
    for category in options:
        for option in category.saedskifter:
            option.can_copy = option.saedskiftevariant in copyable
    for group in groups.values():
        variant = group.variants[0]
        preview = SaedskifteOption(
            saedskiftevariant=group.id,
            name=group.name,
            can_copy=group.id in copyable,
            active_len=len(variant.positions),
            crop_sequence=[_crop_name(p.afgrode_kode) for p in variant.positions],
            crops=sorted(
                {_crop_name(p.afgrode_kode) for other in group.variants for p in other.positions}
            ),
        )
        category = next(
            (entry for entry in options if entry.kategori == custom.CUSTOM_CATEGORY), None
        )
        if category is None:
            category = RotationKategoriOption(
                kategori=custom.CUSTOM_CATEGORY,
                dyrkningssystem="",
                antal_saedskifter=0,
                saedskifter=[],
            )
            options.append(category)
        category.saedskifter.append(preview)
        category.antal_saedskifter += 1
    return sorted(options, key=lambda option: option.retired)


_ALL_JB_NUMBERS = list(range(1, 13))

# Fixed N-norm% levels for the N-norm% checklist in "Nyt scenarie".
# These were previously derived from the sædskifte lookup file's N-norm% rows
# (Ny_sædskifte_lookup_sammenlagt.csv removed that axis from the rotation lookup
# on 2026-09-02; see saedskifte_library.py's module docstring). This is the same
# value set that the file previously contained, now fixed independently of the
# data file because N allocation is handled as pure percentage scaling in
# candidate_evaluator.compute_n_inputs, not as part of the rotation data.
# 50 % is the floor: the yield-response curves (economics.udbytterespons) end there.
_N_NORM_PROCENTER = ["50", "60", "70", "75", "80", "85", "90", "95", "100"]


@router.get("/n-norm-procenter", response_model=list[str])
def list_rotation_n_norm_procenter(_: FarmMember) -> list[str]:
    """Return all N-norm% levels for the checklist in "Nyt scenarie".

    They are not conditional on the category selection and apply uniformly to
    all sædskifter.
    """
    return _N_NORM_PROCENTER


@router.get("/godnings-presets", response_model=list[GodningPresetOption])
def list_godnings_presets(_: FarmMember) -> list[GodningPresetOption]:
    """Return gødning-type presets for "Nyt scenarie" (simplified Phase 13).

    They are named for the gødning type itself (Svinegylle/Kvæggylle), not for
    a driftsform- or N-quantity-specific variant. The same preset is used
    whether the mark is konventionel or økologisk; org_mineral_n,
    mineralsk_andel_pct, and only_organic remain freely adjustable, in line
    with Phase 13's complete decoupling. The values are reasonable starting
    points taken from the konventionelle variants in
    saedskifte_kategorier.KATEGORI_GODNING ("Konv. svin samlet"/"Konv. kvæg").
    """
    svin = saedskifte_kategorier.KATEGORI_GODNING[saedskifte_kategorier.KONV_SVIN_SAMLET]
    kvaeg = saedskifte_kategorier.KATEGORI_GODNING[saedskifte_kategorier.KONV_KVAEG]
    return [
        GodningPresetOption(
            navn="Svinegylle",
            godning=GodningSettings(
                driftsform=svin["dyrkningssystem"],
                org_mineral_n=svin["org_mineral_n"],
                mineralsk_andel_pct=svin["mineralsk_andel_pct"],
                only_organic=svin["only_organic"],
            ),
        ),
        GodningPresetOption(
            navn="Kvæggylle",
            godning=GodningSettings(
                driftsform=kvaeg["dyrkningssystem"],
                org_mineral_n=kvaeg["org_mineral_n"],
                mineralsk_andel_pct=kvaeg["mineralsk_andel_pct"],
                only_organic=kvaeg["only_organic"],
            ),
        ),
    ]


@router.get("/autumn-crops", response_model=list[AutumnCropOption])
def list_autumn_crops(
    _: FarmMember,
    jbnr: Annotated[list[int] | None, Query()] = None,
    only_organic: bool = False,
) -> list[AutumnCropOption]:
    """Return the crops that can take part of their N-norm in autumn.

    Each has its N-norm range on the given soil types, or on all of them when
    none is given. A crop without a norm has nothing to move and is left out.
    """
    options = []
    for group, codes in autumn_n.AUTUMN_CROP_GROUPS:
        for code in codes:
            norms = autumn_n.norm_range(code, jbnr or _ALL_JB_NUMBERS, only_organic)
            if norms is None:
                continue
            options.append(
                AutumnCropOption(
                    afgrode_kode=code,
                    navn=afgroede_normer.lookup_crop_params(code).get("navn", str(code)),
                    group=group,
                    norm_min_kg_n_ha=norms[0],
                    norm_max_kg_n_ha=norms[1],
                )
            )
    return options


@router.get("/permanent-crops", response_model=list[PermanentCropOption])
def list_permanent_crops(
    _: FarmMember,
    afgrode_kode: Annotated[list[int] | None, Query()] = None,
    jbnr: Annotated[list[int] | None, Query()] = None,
    only_organic: bool = False,
    oekologisk: bool = False,
) -> list[PermanentCropOption]:
    """Return the permanent crops among the given codes whose N can be set.

    Each has its N-norm range on the given soil types, or on all of them when
    none is given, and the most it may get. A code that is not a permanent
    crop, or has no norm, is left out: nothing says how it would be fertilised.
    only_organic picks the norms like the simulation's gødning choice does;
    oekologisk is the driftsform, which decides whether the crop has economics.
    """
    driftsform = OEKOLOGISK if oekologisk else KONVENTIONEL
    soil_types = jbnr or _ALL_JB_NUMBERS
    options = []
    for code in sorted(set(afgrode_kode or [])):
        if not afgroede_normer.is_permanent_afgrode(code):
            continue
        norms = autumn_n.norm_range(code, soil_types, only_organic)
        if norms is None:
            continue
        norm = next(
            found
            for jb_number in soil_types
            if (found := afgroede_normer.lookup_norm(code, jb_number, False, only_organic))
            and found["n_norm"]
        )
        options.append(
            PermanentCropOption(
                afgrode_kode=code,
                navn=_crop_name(code),
                norm_min_kg_n_ha=norms[0],
                norm_max_kg_n_ha=norms[1],
                max_kg_n_ha=norms[1] + PERMANENT_CROP_N_ABOVE_NORM,
                udbyttenorm=norm.get("udbyttenorm") or None,
                udbytteenhed=norm.get("udbytteenhed") or None,
                har_oekonomi=not mangler_oekonomi(code, driftsform),
            )
        )
    return options


@router.get("/afgrode-koder", response_model=list[AfgrodeKodeOption])
def list_afgrode_koder(_: FarmMember) -> list[AfgrodeKodeOption]:
    return choices.list_afgrode_koder()


@router.get("/udlaeg-koder", response_model=list[AfgrodeKodeOption])
def list_udlaeg_koder(
    _: FarmMember,
    hovedafgrode_kode: int | None = None,
    driftsform: str | None = None,
    naeste_afgrode_kode: int | None = None,
) -> list[AfgrodeKodeOption]:
    return choices.list_udlaeg_koder(hovedafgrode_kode, driftsform, naeste_afgrode_kode)


def _listed(value: str | None) -> set[str] | None:
    return None if value is None else {item for item in value.split(",") if item}


@router.get("", response_model=list[RotationCandidateOption])
def list_candidate_refs(
    farm_id: str,
    user: FarmMember,
    saedskiftevarianter: str | None = None,
    n_norm_procenter: Annotated[str | None, Query(alias="nNormProcenter")] = None,
) -> list[RotationCandidateOption]:
    """Return the available sædskifte candidates with a short afgrøde-sequence
    preview for each candidate. The comma-separated `saedskiftevarianter` and
    `nNormProcenter` limit the list, and the custom-candidate limit applies to
    what is listed.

    No udvaskning/DB calculation is performed here; use POST .../evaluate on a
    selected subset instead.
    """
    selected = _listed(saedskiftevarianter)
    levels = _listed(n_norm_procenter)
    percentages = [value for value in _N_NORM_PROCENTER if levels is None or value in levels]
    groups, copyable = saedskifte_store.available_for_farm(farm_id, user.email)
    if selected is not None:
        groups = {key: value for key, value in groups.items() if key in selected}
    with custom.rotation_scope(groups):
        custom.check_expansion(groups, percentages)
        refs = [
            ref
            for ref in saedskifte_library.list_all_saedskifte_refs()
            if selected is None or ref[0] in selected
        ] + [(key, variant) for key in groups for variant in saedskifte_library.list_variants(key)]
        options = []
        for group_id, variant in refs:
            raw = saedskifte_library.get_raw_rotation(group_id, variant)
            active_len = saedskifte_library.rotation_active_len(raw)
            names = [
                afgroede_normer.lookup_crop_params(code).get("navn", str(code))
                for code, _, _ in raw[:active_len]
            ]
            for percentage in percentages:
                options.append(
                    RotationCandidateOption(
                        ref=RotationCandidateRef(
                            saedskiftevariant=group_id, variant=variant, n_norm_pct=percentage
                        ),
                        active_len=active_len,
                        crop_sequence=names,
                        can_copy=group_id in copyable,
                        name=groups[group_id].name if group_id in groups else None,
                    )
                )
        return options


@router.post("/evaluate", response_model=list[FieldRotationCandidates])
def evaluate_rotation_candidates(
    farm_id: str,
    request: EvaluateRotationCandidatesRequest,
    db: DbSession,
    user: FarmMember,
) -> list[FieldRotationCandidates]:
    """Calculate udvaskning + DB for selected sædskifte candidates and marker.

    This stateless operation is for troubleshooting/individual lookups, not the
    "Nyt scenarie" flow, which calculates and stores results in the background during
    creation as specified in the plan.
    """
    fields = list_fields(farm_id, user.email)
    if fields is None:
        raise HTTPException(status_code=404, detail="Bedrift ikke fundet")

    selected = [field for field in fields if field.id in request.field_ids]
    if len(selected) != len(set(request.field_ids)):
        raise HTTPException(status_code=404, detail="Én eller flere marker blev ikke fundet")

    imk_ids = [field.imk_id for field in selected if field.imk_id is not None]
    registries_by_imk_id = (
        {registry.imk_id: registry for registry in get_registry_fields(db, imk_ids)}
        if imk_ids
        else {}
    )
    soil_data_by_imk_id = get_registry_soil_data_batch(imk_ids)

    groups = saedskifte_store.resolve_for_farm(
        farm_id, [ref.saedskiftevariant for ref in request.candidate_refs], user.email
    )
    if sum(custom.is_custom(ref.saedskiftevariant) for ref in request.candidate_refs) > 4096:
        raise RotationDefinitionError(
            "At most 4096 custom candidates are allowed", code="TOO_MANY_CUSTOM_CANDIDATES"
        )
    with custom.rotation_scope(groups, request.godning.driftsform):
        results: list[FieldRotationCandidates] = []
        for field in selected:
            registry = registries_by_imk_id.get(field.imk_id) if field.imk_id is not None else None
            jbnr = jbnr_for_registry(registry)
            real_history = (
                real_history_lookback(
                    registry.crop_history,
                    jbnr,
                    registry.goedningsregion,
                    registry.oeko,
                    registry.secondary_crop_history,
                )
                if registry is not None
                else None
            )
            soil_data = soil_data_by_imk_id.get(field.imk_id)
            percolation, org_n_topsoil, s_soil = (
                soil_data if soil_data is not None else (None, None, None)
            )
            candidates = [
                evaluate_candidate_for_mark(
                    ref,
                    jbnr=jbnr,
                    driftsform=request.godning.driftsform,
                    org_mineral_n=request.godning.org_mineral_n,
                    mineralsk_andel_pct=request.godning.mineralsk_andel_pct,
                    only_organic=request.godning.only_organic,
                    n_indhold_kg_per_ton=request.godning.n_indhold_kg_per_ton,
                    oeko_n_loft=request.godning.oeko_n_loft,
                    start_year=request.start_year,
                    irrigated=request.irrigated,
                    real_history=real_history,
                    percolation_by_kategori=percolation,
                    org_n_topsoil=org_n_topsoil,
                    s_soil=s_soil,
                    autumn_plan=request.godning.autumn_plan(),
                    permanent_n=request.godning.permanent_n_plan(),
                )
                for ref in request.candidate_refs
            ]
            results.append(
                FieldRotationCandidates(
                    field_id=field.id,
                    jbnr=jbnr,
                    candidates=[c for c in candidates if c is not None],
                )
            )

        return results
