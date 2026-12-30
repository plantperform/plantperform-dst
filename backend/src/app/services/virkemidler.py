"""Shared crop eligibility for scenario-level virkemidler."""

from app.services.rotations import afgroede_normer


def praecisionsgoedskning_tilladt(afgrode_kode: int | None) -> bool:
    """Whether the afgrøde may be præcisionsgødsket: korn or raps i renbestand.

    § 57, stk. 1, nr. 1; PUMR, Tabel A, felt A37 reads it from the
    afgrødetabel's "Praec.goedsk.eff." (1 korn, 2 raps; 3 majs is excluded).
    """
    if afgrode_kode is None:
        return False
    return bool(
        afgroede_normer.lookup_crop_params(afgrode_kode).get("praecisionsgoedskning_mulig")
    )


# The rotation lookup's virkemiddel markers in the udlæg column.
MELLEMAFGROEDE_KODE = 9682
MELLEMAFGROEDE_E_FROEGRAES_KODE = 9684
MELLEMAFGROEDE_KODER = frozenset({MELLEMAFGROEDE_KODE, MELLEMAFGROEDE_E_FROEGRAES_KODE})
TIDLIG_SAANING_KODE = 9683

# The udlægskoder that are an efterafgrøde. 9680 (efterafgrøde e. frøgræs) is
# not one of them: it is the frøgræs itself carrying on after harvest, and
# NLES5 does not count it as an efterafgrøde either.
EFTERAFGROEDE_KODER = frozenset({950, 951, 952, 953, 954, 968, 970})

# Keyed by app.domain.simulation.VirkemiddelType. The names are the Danish ones
# used when an optimization explains which area limit it cannot meet.
VIRKEMIDDEL_UDLAEG_KODER = {
    "efterafgrode": EFTERAFGROEDE_KODER,
    "mellemafgrode": MELLEMAFGROEDE_KODER,
    "tidlig_saaning": frozenset({TIDLIG_SAANING_KODE}),
}
VIRKEMIDDEL_NAVNE = {
    "efterafgrode": "efterafgrøde",
    "mellemafgrode": "mellemafgrøde",
    "tidlig_saaning": "tidlig såning",
}


def fravalgte_udlaeg_koder(
    tidlig_saaning: bool = True,
    mellemafgrode: bool = True,
    efterafgrode: bool = True,
) -> frozenset[int]:
    """The udlægskoder a simulation's switched-off choices remove from rotations."""
    valg = {
        "efterafgrode": efterafgrode,
        "mellemafgrode": mellemafgrode,
        "tidlig_saaning": tidlig_saaning,
    }
    return frozenset().union(
        *(VIRKEMIDDEL_UDLAEG_KODER[navn] for navn, valgt in valg.items() if not valgt)
    )

# The vintersæd the PUMR beslutningstræ (ark W) allows on the field with a
# mellemafgrøde or tidlig såning. It covers the winter after the virkemiddel
# (§ 55, stk. 1, nr. 2); vinterraps is not on the list.
VINTERSAED_EFTER_VIRKEMIDDEL = frozenset({
    10, 11, 13, 14, 15, 16, 17, 57, 70, 71, 72, 220, 221, 222, 223, 224,
})


def virkemiddel_tilladt(
    udlaeg_kode: int | None,
    afgrode_kode: int | None,
    naeste_afgrode_kode: int | None,
) -> bool:
    """Whether a position's mellemafgrøde or tidlig såning is allowed.

    The afgrødetabel's "ME - mellemafgroeder"/"ME - tidlig saaning" flags give
    the hovedafgrøder it may follow, and next year's afgrøde must be on the
    vintersæd list. A naeste_afgrode_kode of None (not known yet) skips that
    check. Every other udlægskode is allowed here.
    """
    if udlaeg_kode in MELLEMAFGROEDE_KODER:
        flag = "mellemafgroede_mulig"
    elif udlaeg_kode == TIDLIG_SAANING_KODE:
        flag = "tidlig_saaning_mulig"
    else:
        return True
    if afgrode_kode is None:
        return False
    if naeste_afgrode_kode is not None and (
        naeste_afgrode_kode not in VINTERSAED_EFTER_VIRKEMIDDEL
    ):
        return False
    return bool(afgroede_normer.lookup_crop_params(afgrode_kode).get(flag))
