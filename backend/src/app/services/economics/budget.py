"""Standard crop budgets, row by row, as the calculator prices them.

Each row is a quantity times a unit price, with the identifiers an economics
module overrides it by, so a client can show the budget, apply a module's
overrides and arrive at the dækningsbidrag the calculator would.
"""

from collections import Counter

from sqlalchemy import select

from app.data.db import SessionLocal, afgroede_table
from app.data.repository import list_fields, list_simulations, scenario_afgrodekoder
from app.data.saedskifte_store import load_selected
from app.domain.economics import SIGNED_PRICE_IDS
from app.domain.simulation import GodningSettings
from app.domain.soil import is_sandjord
from app.services.economics.db_calculator import (
    OEKOLOGISK,
    calculate_db,
    cross_crop_prices,
    manure_prices,
    soil_variants,
    udbyttenormer,
)
from app.services.economics.overrides import PRICE_PER_GANG_UNIT, price_unit
from app.services.rotations import custom

_PRICE_LABELS = {
    "Udbytte": "Salgspris",
    "Sorterede kartofler": "Salgspris, sorterede kartofler",
    "Frasorterede kartofler": "Salgspris, frasorterede kartofler",
    "Halm": "Halmpris",
}

# An økologisk budget without a simulation has no handelsgødning, so the
# whole N-norm comes from svinegylle at the default utilized N per tonne, which
# turns the N into the tonnes to spread and buy.
STANDARD_MANURE = dict(name="Svinegylle", nKgPerTon=GodningSettings().n_indhold_kg_per_ton)


def _quantity_unit(unit):
    if unit == PRICE_PER_GANG_UNIT:
        return "gange"
    per = unit.split("/", 1)[1]
    if per == "enhed":
        return "enheder/ha"
    if per in ("ha", "mm"):
        return per
    return f"{per}/ha"


def _line(line, prices):
    unit = price_unit(line["enhed"])
    if line["pris_id"] is not None:
        prices.setdefault(
            line["pris_id"],
            dict(
                id=line["pris_id"],
                label=_PRICE_LABELS.get(line["navn"], line["navn"]),
                unit=unit,
                value=line["pris"],
                source=line["kilde"],
            ),
        )
    return dict(
        label=line["navn"],
        category=line["kategori"],
        quantity=line["maengde"],
        quantityUnit=_quantity_unit(unit),
        quantityId=line["maengde_id"],
        priceId=line["pris_id"],
        followsYield=line["foelger_udbytte"],
    )


def crop_budgets(
    crop_codes,
    jb_nr,
    farming_system,
    only_organic,
    org_mineral_n=0.0,
    n_indhold_kg_per_ton=6.0,
    standard_manure=None,
    oeko_n_tillaeg=False,
    irrigated=False,
):
    with SessionLocal() as session:
        crops = {
            row.afgroedekode: row
            for row in session.execute(
                select(
                    afgroede_table.c.afgroedekode,
                    afgroede_table.c.navn,
                    afgroede_table.c.forfrugtsvaerdi,
                ).where(afgroede_table.c.afgroedekode.in_(crop_codes))
            )
        }
    prices = {}
    budgets = []
    inputs = dict(
        only_organic=only_organic,
        itemized=True,
        oeko_n_tillaeg=oeko_n_tillaeg,
        irrigated=irrigated,
    )
    for code in crop_codes:
        crop = crops.get(code)
        if crop is None:
            continue
        inputs["rotation_crop"] = custom.contains_crop(code)
        detail = calculate_db(code, farming_system, jb_nr, **inputs)
        if detail["economics_missing"]:
            continue
        # Økologisk husdyrgødning has no cap: it covers the whole norm.
        manure_n = (
            detail["mncs"] if farming_system == OEKOLOGISK else min(org_mineral_n, detail["mncs"])
        )
        if manure_n > 0:
            detail = calculate_db(
                code,
                farming_system,
                jb_nr,
                org_mineral_n_applied=manure_n,
                husdyrgodning_ton_pr_ha=manure_n / n_indhold_kg_per_ton,
                **inputs,
            )
        unirrigated_yield, irrigated_yield = udbyttenormer(code, jb_nr, farming_system)
        budgets.append(
            dict(
                cropCode=code,
                cropName=crop.navn or str(code),
                precedingCropValueKgNHa=crop.forfrugtsvaerdi or 0.0,
                unirrigatedYield=unirrigated_yield,
                irrigatedYield=irrigated_yield,
                revenue=[_line(line, prices) for line in detail["indtaegt_linjer"]],
                subsidies=[_line(line, prices) for line in detail["tilskud_linjer"]],
                costs=[_line(line, prices) for line in detail["linjer"]],
            )
        )
    # The cross-crop prices belong to the budget even when no crop has a row for
    # them. A row's wording gives way to the price's own name: the autumn
    # spreading row shares the price of every handelsgødning spreading.
    cross_crop = cross_crop_prices()
    for _, price in cross_crop:
        row_price = prices.get(price["id"], price)
        prices[price["id"]] = {**row_price, "label": price["label"]}
    manure = manure_prices()
    used = set(prices).union(
        line["quantityId"]
        for crop in budgets
        for line in (*crop["revenue"], *crop["subsidies"], *crop["costs"])
    )
    variants = soil_variants()
    return dict(
        jbNr=jb_nr,
        farmingSystem=farming_system,
        irrigated=irrigated,
        prices=list(prices.values()),
        manureSpreadingPriceId=manure["spreading"] and manure["spreading"]["id"],
        manurePurchasePriceId=manure["purchase"] and manure["purchase"]["id"],
        crossCropPrices=[
            dict(priceId=price["id"], group=group, canBeNegative=price["id"] in SIGNED_PRICE_IDS)
            for group, price in cross_crop
        ],
        standardManure=standard_manure,
        crops=budgets,
        soilVariants={
            key: [dict(id=variant, value=value) for variant, value in variants[key]]
            for key in sorted(used & variants.keys())
        },
    )


def _dominant_jbnr(fields):
    areas = Counter()
    for field in fields:
        if field.jbnr is not None:
            areas[field.jbnr] += field.area_ha
    return max(areas, key=lambda jbnr: (areas[jbnr], -jbnr)) if areas else None


def _grown_areas(fields):
    areas = Counter()
    for field in fields:
        for year in field.crop_rotation:
            if year.afgrode_kode > 0:
                areas[year.afgrode_kode] += field.area_ha / len(field.crop_rotation)
    return areas


def farm_budgets(farm_id, email, farming_system, simulation_id=None, irrigated=False):
    fields = list_fields(farm_id, email)
    simulations = list_simulations(farm_id, email)
    if fields is None or simulations is None:
        return None
    only_organic = farming_system == OEKOLOGISK
    org_mineral_n = 0.0
    n_indhold_kg_per_ton = 6.0
    standard_manure = None
    oeko_n_tillaeg = False
    if simulation_id is not None:
        simulation = next((entry for entry in simulations if entry.id == simulation_id), None)
        if simulation is None:
            return None
        farming_system = simulation.godning.driftsform
        only_organic = simulation.godning.only_organic
        org_mineral_n = simulation.godning.org_mineral_n
        n_indhold_kg_per_ton = simulation.godning.n_indhold_kg_per_ton
        oeko_n_tillaeg = simulation.godning.oeko_n_tillaeg
    elif only_organic:
        standard_manure = STANDARD_MANURE
        n_indhold_kg_per_ton = standard_manure["nKgPerTon"]
    jb_nr = _dominant_jbnr(fields)
    if jb_nr is None:
        return dict(jbNr=None, farmingSystem=farming_system, prices=[], crops=[], soilVariants={})
    # SEGES has an irrigated sheet for JB 1-4 only, where a vandingsmark can lie.
    irrigated = irrigated and is_sandjord(jb_nr)
    grown = _grown_areas(fields)
    possible = set().union(*(scenario_afgrodekoder(entry) for entry in simulations)) - set(grown)
    crop_codes = [code for code, _ in grown.most_common()] + sorted(possible)
    groups = load_selected([group_id for entry in simulations
                            for group_id in entry.rotation_saedskiftevarianter])
    with custom.rotation_scope(groups, farming_system):
        return crop_budgets(
            crop_codes,
            jb_nr,
            farming_system,
            only_organic,
            org_mineral_n,
            n_indhold_kg_per_ton,
            standard_manure,
            oeko_n_tillaeg,
            irrigated,
        )
