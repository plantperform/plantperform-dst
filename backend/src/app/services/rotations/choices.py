"""Shared crop and udlæg options for farm editors and rotation definitions."""

from typing import Literal

from app.domain.base import CamelModel
from app.services.nles5.bridge_v2 import (
    _EEA_STRENGTH,
    _EMA_STRENGTH,
    _ETS_STRENGTH,
    _FMAJS_HOVEDAFGRODE_KODER,
    _LANGVARIG_FORFRUGT_KODER,
    _NO_VIRKEMIDDEL,
    _UDL_VIRKEMIDDEL,
    _resolve_w,
)
from app.services.nles5.engine import MAJS_HOESTDATO_RATES
from app.services.rotations import afgroede_normer
from app.services.virkemidler import virkemiddel_tilladt


class AfgrodeKodeOption(CamelModel):
    code: int
    navn: str
    permanent: bool = False
    # The W of bilag 2, tabel 7 that the afgrøde keeps whatever udlæg,
    # efterafgrøde or next afgrøde follows; None when W follows the
    # vinterdække instead (see _fast_w).
    fast_w: int | None = None


# Why an udlæg cannot be chosen on a position. Plantedækkebekendtgørelsen
# requires an efterafgrøde to be followed by a forårssået afgrøde (it may be
# destroyed from 20 October, an udlæg in majs from 1 March), so no afgrøde
# sown in autumn can follow one, nor frøgræs, which is undersown the year
# before; an udlæg of græs is ploughed before vintersæd and vinterraps too.
# An efterafgrøde must be sown by 20 August (korsblomstrede 7 September),
# before an afgrøde harvested in September or later, or kartofler, come off,
# unless it is sown as udlæg in it. Græs, frøgræs, brak and a permanent
# afgrøde keep their sward, so nothing can be established in them, and an
# udlæg is not established in a række- or specialafgrøde (kartofler, roer,
# grøntsager and the like). 9680 and 9684 are the frøgræs continuing after
# its harvest.
UdlaegAdvarsel = Literal[
    "efterafgroede_foer_efteraarssaaet",
    "efterafgroede_foer_froegraes",
    "majsudlaeg_foer_efteraarssaaet",
    "udlaeg_foer_efteraarssaaet",
    "udlaeg_i_permanent_afgroede",
    "udlaeg_i_brak",
    "udlaeg_i_graes",
    "udlaeg_i_froegraes",
    "udlaeg_i_raekkeafgroede",
    "efterafgroede_efter_sen_hoest",
    "kun_efter_froegraes",
]


class UdlaegOption(AfgrodeKodeOption):
    """An udlæg or virkemiddel choice for a position, with what it does there.

    vinterdaekke_w is the W the position gets with it (bridge_v2._resolve_w),
    effekt_pct the full reduction of the udvaskning it gives, in percent, and
    effekt_dato the date of the simulation that scales an efterafgrøde's: the
    F-dato (§ 43, stk. 1: 45 % up to 20/8, less later) or, as udlæg in majs,
    the høstdato of the majs (§ 43, stk. 3: 28/19/10 %). All None when the
    position's hovedafgrøde is not known. advarsel says when the udlæg cannot
    be followed by the next afgrøde; the engine still counts it.
    """

    vinterdaekke_w: int | None = None
    effekt_pct: int | None = None
    effekt_dato: Literal["fdato", "majs_hoestdato"] | None = None
    advarsel: UdlaegAdvarsel | None = None


class Vinterdaekke(CamelModel):
    """The W a position gets without an udlæg, and whether it is the afgrøde's fixed one.

    efteraarssaaet_naeste_w is the W next year's afgrøde would leave when it
    is sown in autumn (vintersæd W1, vinterraps W6), which a fixed W overrides.
    """

    vinterdaekke_w: int
    fast_vinterdaekke: bool
    efteraarssaaet_naeste_w: int | None = None


# Real afgrødekoder valid as a sekundær afgrøde/udlæg (Afgrødetabellens egen
# "Efterafgr"-flag, minus 921 "Bar jord" and the "Efterafgrøde type" family
# (950-954/968) below - those two groups have their own PUMR eligibility
# rules (Tabel A, felt A32) applied separately in list_udlaeg_koder.
# Hardcoded here rather than a new DB flag, matching how the virkemiddel-
# markers below are already hardcoded in bridge_v2.py
# (_MELLEMAFGROEDE_UDLAEG_KODER m.fl.) - Del 4 flytter dette til datalaget.
_REAL_UDLAEG_KODER: frozenset[int] = frozenset({
    922, 943, 944, 945, 946, 960, 961, 962, 963, 964, 965, 966, 970,
})

# PUMR, Tabel A, felt A32 "Vinterplantedække": "Skemavalidering: Kun
# økologer må have lov til at vælge afgrødekoden for Bar jord kode 921."
_BAR_JORD_KODE = 921

# PUMR, felt A32's "Efterafgrøde type"-undertype, valgt når Virkemiddel
# (A77) = "Efterafgrøder" (0). Yderligere indsnævret af hovedafgrødens egen
# majs-status og Grund6Procent-flag (docs/nles5-kategorier.md's
# udlægskode-afsnit):
# - Majs som hovedafgrøde: kun 953/954 må vælges.
# - Grund6Procent=1: alle 6 må vælges.
# - Grund6Procent=0 (og ikke majs): kun 950/951/952/968 må vælges.
_EFTERAFGRODE_TYPE_KODER: frozenset[int] = frozenset({950, 951, 952, 968, 953, 954})
_MAJS_EFTERAFGRODE_KODER: frozenset[int] = frozenset({953, 954})
_GRUND6PROCENT_FALSE_EFTERAFGRODE_KODER: frozenset[int] = frozenset({950, 951, 952, 968})

# Virkemiddel-markører (ikke rigtige afgrødekoder) som stadig er gyldige
# sekundær-afgrøde-valg i dag, jf. bridge_v2.py's _MELLEMAFGROEDE_UDLAEG_KODER/
# _TIDLIG_SAANING_UDLAEG_KODER. Alle fem (ikke kun mellemafgrøde/tidlig
# såning) skal med her, ellers kan pickeren ikke vise/vælge en position der
# allerede bruger en af dem (docs/nles5-kategorier.md's udlægskode-afsnit).
_VIRKEMIDDEL_UDLAEG_OPTIONS: tuple[UdlaegOption, ...] = (
    UdlaegOption(code=9682, navn="Mellemafgrøde"),
    UdlaegOption(code=9684, navn="Mellemafgrøde e. frøgræs"),
    UdlaegOption(code=9683, navn="Tidlig såning"),
    UdlaegOption(code=9680, navn="Efterafgrøde e. frøgræs"),
    UdlaegOption(code=2000, navn="Udlæg til frø"),
)


def _fast_w(code: int, params: dict) -> int | None:
    """Return the W this hovedafgrøde keeps whatever follows it, or None.

    SGAV confirmed 2026-10-21 that the fixed W of bilag 2, tabel 7 beats the
    udlæg, the efterafgrøde and next year's afgrøde (bridge_v2._resolve_w,
    step 3), so e.g. majs keeps W3 with an efterafgrøde, which still counts
    through EEA. Græs, brak and frøgræs have a table W too, but it gives way
    to W7 before vintersæd (step 1) and to W8 when ploughed after the harvest
    (step 2), so theirs is not fixed in this sense.
    """
    w = params.get("W")
    if w is None or code in _LANGVARIG_FORFRUGT_KODER or params.get("W_omploejning"):
        return None
    return w


def list_afgrode_koder() -> list[AfgrodeKodeOption]:
    """Return real afgrødekoder (Bilag 1/NUAR) usable as a hovedafgrøde.

    Filtered on Afgrødetabellens own "Hovedafgrøde" flag, sorted by name for
    the afgrøde dropdown in the live Phase 10 "Rediger manuelt" calculation.
    Administrative/efterafgrøde-only codes (fx "Bar jord", "Ugyldig
    afgrødekode") are excluded even though they carry a fallback NUAR M
    value, since that value alone doesn't mean the code is a legitimate
    hovedafgrøde choice. Each option carries the fixed W the afgrøde keeps
    whatever follows it, so the frontend can say so where it shows the
    vinterdække.
    """
    names = afgroede_normer.crop_names_from_normer()
    options = [
        AfgrodeKodeOption(
            code=code,
            navn=navn,
            permanent=bool(params.get("permanent")),
            fast_w=_fast_w(code, params),
        )
        for code, navn in names.items()
        if (params := afgroede_normer.lookup_crop_params(code)).get("er_hovedafgrode")
    ]
    return sorted(options, key=lambda o: o.navn)


def resolve_vinterdaekke_w(
    hovedafgrode_kode: int,
    naeste_afgrode_kode: int | None,
    udlaeg_kode: int | None,
) -> int:
    """Return the W a position gets, as the engine resolves it."""
    this_params = afgroede_normer.lookup_crop_params(hovedafgrode_kode)
    next_params = (
        afgroede_normer.lookup_crop_params(naeste_afgrode_kode)
        if naeste_afgrode_kode is not None
        else {}
    )
    return _resolve_w(hovedafgrode_kode, this_params, naeste_afgrode_kode, next_params, udlaeg_kode)


def vinterdaekke(hovedafgrode_kode: int, naeste_afgrode_kode: int | None) -> Vinterdaekke:
    """Return the W a position gets without an udlæg: the afgrøde's fixed W,
    else next year's afgrøde's W when that is sown in autumn, else W5 (stub)."""
    params = afgroede_normer.lookup_crop_params(hovedafgrode_kode)
    next_params = (
        afgroede_normer.lookup_crop_params(naeste_afgrode_kode)
        if naeste_afgrode_kode is not None
        else {}
    )
    return Vinterdaekke(
        vinterdaekke_w=resolve_vinterdaekke_w(hovedafgrode_kode, naeste_afgrode_kode, None),
        fast_vinterdaekke=_fast_w(hovedafgrode_kode, params) is not None,
        efteraarssaaet_naeste_w=(
            next_params.get("W_efteraar")
            if next_params.get("saamaaned") in _SAAET_I_EFTERAARET
            else None
        ),
    )


def _udlaeg_effekt(
    hovedafgrode_kode: int, udlaeg_kode: int
) -> tuple[int | None, Literal["fdato", "majs_hoestdato"] | None]:
    """Return the full reduction an udlæg gives the position, and the date that scales it."""
    vk = _UDL_VIRKEMIDDEL.get(udlaeg_kode, _NO_VIRKEMIDDEL)
    if vk["eea"]:
        if hovedafgrode_kode in _FMAJS_HOVEDAFGRODE_KODER:
            return MAJS_HOESTDATO_RATES[0][1], "majs_hoestdato"
        return round(_EEA_STRENGTH * 100), "fdato"
    if vk["ema"]:
        return round(_EMA_STRENGTH * 100), None
    if vk["ets"]:
        return round(_ETS_STRENGTH * 100), None
    return None, None


# The afgrødetabel's "Normal såmåned" of an afgrøde sown in autumn: vintersæd
# and vinterraps in August-September, efterårssået vårkorn (70-72) in November.
# None of them is the forårssået afgrøde an efterafgrøde must be followed by;
# an udlæg of græs is only ploughed down before the first two.
_SAAET_I_EFTERAARET: frozenset[int] = frozenset({8, 9, 10, 11})
_SAAET_FOER_20_OKTOBER: frozenset[int] = frozenset({8, 9})
# Udlæg of græs (and 2000 "Udlæg til frø"), sown in the growing afgrøde.
_GRAESUDLAEG_KODER: frozenset[int] = frozenset(
    {943, 944, 945, 946, 960, 961, 962, 963, 964, 965, 966, 2000}
)
# Efterafgrøder sown as udlæg in the growing afgrøde, so its harvest date
# does not matter: 953/954 "som udlæg" and 970 "Øvrige udlæg og efterafgrøder".
_SOM_UDLAEG_KODER: frozenset[int] = frozenset({953, 954, 970})
_KUN_EFTER_FROEGRAES_KODER: frozenset[int] = frozenset({9680, 9684})
# The afgrødetabel's M of græs, frøgræs and brak (bridge_v2._GRAES_FROEGRAES_BRAK_M),
# and of the række- and specialafgrøder (kartofler, roer, kål, rodfrugter,
# grøntsager, blomster and the like), which are lifted or picked rather than
# cut, so no udlæg survives their harvest. Majs is M8 too, but takes udlæg.
_GRAES_M, _FROEGRAES_M, _BRAK_M = 4, 5, 6
_RAEKKEAFGROEDE_M: frozenset[int] = frozenset({7, 8})
# From this høstmåned the afgrøde comes off after the sowing deadline of an
# efterafgrøde (20 August; korsblomstrede, honningurt, rug, byg and havre
# 7 September). Kartofler are lifted later than that whatever the
# afgrødetabel's høstmåned says (Anders, 2026-12-21); 157 is harvested early
# and sown with efterafgrøder by definition.
_HOESTET_EFTER_SAAFRIST = 9
_KARTOFFEL_KODER: frozenset[int] = frozenset({149, 150, 151, 152, 153, 154, 155, 156})


def _udlaeg_advarsel(
    hovedafgrode_kode: int, udlaeg_kode: int, naeste_afgrode_kode: int | None
) -> UdlaegAdvarsel | None:
    """Return why the udlæg cannot be chosen on the position, if it cannot."""
    this_params = afgroede_normer.lookup_crop_params(hovedafgrode_kode)
    m = this_params.get("M")
    efterafgroede = _UDL_VIRKEMIDDEL.get(udlaeg_kode, _NO_VIRKEMIDDEL)["eea"]
    graesudlaeg = udlaeg_kode in _GRAESUDLAEG_KODER
    if udlaeg_kode in _KUN_EFTER_FROEGRAES_KODER and m != _FROEGRAES_M:
        return "kun_efter_froegraes"
    if efterafgroede or graesudlaeg:
        if this_params.get("permanent"):
            return "udlaeg_i_permanent_afgroede"
        if m == _GRAES_M:
            return "udlaeg_i_graes"
        if m == _FROEGRAES_M and graesudlaeg:
            return "udlaeg_i_froegraes"
        if m == _BRAK_M or this_params.get("brak"):
            return "udlaeg_i_brak"
    som_udlaeg = graesudlaeg or udlaeg_kode in _SOM_UDLAEG_KODER
    if (
        som_udlaeg
        and m in _RAEKKEAFGROEDE_M
        and hovedafgrode_kode not in _FMAJS_HOVEDAFGRODE_KODER
    ):
        return "udlaeg_i_raekkeafgroede"
    if efterafgroede and not som_udlaeg:
        hoestet_sent = (this_params.get("hoestmaaned") or 0) >= _HOESTET_EFTER_SAAFRIST
        if hoestet_sent or hovedafgrode_kode in _KARTOFFEL_KODER:
            return "efterafgroede_efter_sen_hoest"
    if naeste_afgrode_kode is None:
        return None
    naeste_params = afgroede_normer.lookup_crop_params(naeste_afgrode_kode)
    naeste_saamaaned = naeste_params.get("saamaaned")
    if efterafgroede:
        if naeste_saamaaned in _SAAET_I_EFTERAARET:
            if hovedafgrode_kode in _FMAJS_HOVEDAFGRODE_KODER:
                return "majsudlaeg_foer_efteraarssaaet"
            return "efterafgroede_foer_efteraarssaaet"
        if naeste_params.get("M") == _FROEGRAES_M:
            return "efterafgroede_foer_froegraes"
    elif (
        graesudlaeg
        and naeste_saamaaned in _SAAET_FOER_20_OKTOBER
        and naeste_params.get("M") != _GRAES_M  # the udlæg is how græs is established
    ):
        return "udlaeg_foer_efteraarssaaet"
    return None


def _with_consequence(
    option: UdlaegOption, hovedafgrode_kode: int, naeste_afgrode_kode: int | None
) -> UdlaegOption:
    effekt_pct, effekt_dato = _udlaeg_effekt(hovedafgrode_kode, option.code)
    return option.model_copy(
        update={
            "vinterdaekke_w": resolve_vinterdaekke_w(
                hovedafgrode_kode, naeste_afgrode_kode, option.code
            ),
            "effekt_pct": effekt_pct,
            "effekt_dato": effekt_dato,
            "advarsel": _udlaeg_advarsel(
                hovedafgrode_kode, option.code, naeste_afgrode_kode
            ),
        }
    )


def list_udlaeg_koder(
    hovedafgrode_kode: int | None = None,
    driftsform: str | None = None,
    naeste_afgrode_kode: int | None = None,
) -> list[UdlaegOption]:
    """Return the valid sekundær afgrøde/udlæg choices for the "Rediger
    manuelt" picker: real efterafgrøde-type afgrødekoder plus the five
    virkemiddel-markers (mellemafgrøde/tidlig såning/…) still recognized by
    bridge_v2.py. Sorted by name, like /afgrode-koder.

    hovedafgrode_kode and driftsform apply the PUMR Tabel A, felt A32
    "Vinterplantedække" eligibility rules for the position currently being
    edited (docs/nles5-kategorier.md's udlægskode-afsnit): "Bar jord" (921)
    for økologiske marker and, for every driftsform, after græs in Bilag 2,
    table 8, where it marks the græs as ploughed after the harvest (W8 ved
    ompløjning, see bridge_v2._resolve_w), and the "Efterafgrøde type" family
    (950-954/968) narrowed by the hovedafgrøde's own majs-status and
    Grund6Procent-flag. Mellemafgrøde and tidlig såning are offered only where
    virkemidler.virkemiddel_tilladt allows them after the hovedafgrøde and
    before naeste_afgrode_kode (next year's afgrøde). Every parameter is
    optional - omitting one skips only the rule(s) that depend on it, for
    callers that don't yet know the position's hovedafgrøde/driftsform.
    With the hovedafgrøde known, each option also says what it does to the
    position: its W and its reduction of the udvaskning (UdlaegOption).
    """
    names = afgroede_normer.crop_names_from_normer()
    options = [
        UdlaegOption(code=code, navn=navn)
        for code, navn in names.items()
        if code in _REAL_UDLAEG_KODER
    ]

    after_ploughable_graes = hovedafgrode_kode is not None and bool(
        afgroede_normer.lookup_crop_params(hovedafgrode_kode).get("W_omploejning")
    )
    if hovedafgrode_kode is None or driftsform == "Økologisk" or after_ploughable_graes:
        bar_jord_navn = names.get(_BAR_JORD_KODE)
        if bar_jord_navn is not None:
            options.append(UdlaegOption(code=_BAR_JORD_KODE, navn=bar_jord_navn))

    if hovedafgrode_kode is None:
        allowed_efterafgrode_koder = _EFTERAFGRODE_TYPE_KODER
    elif hovedafgrode_kode in _FMAJS_HOVEDAFGRODE_KODER:
        allowed_efterafgrode_koder = _MAJS_EFTERAFGRODE_KODER
    elif afgroede_normer.lookup_crop_params(hovedafgrode_kode).get("grund6procent"):
        allowed_efterafgrode_koder = _EFTERAFGRODE_TYPE_KODER
    else:
        allowed_efterafgrode_koder = _GRUND6PROCENT_FALSE_EFTERAFGRODE_KODER
    options.extend(
        UdlaegOption(code=code, navn=names[code])
        for code in allowed_efterafgrode_koder
        if code in names
    )

    options.extend(
        option
        for option in _VIRKEMIDDEL_UDLAEG_OPTIONS
        if hovedafgrode_kode is None
        or virkemiddel_tilladt(option.code, hovedafgrode_kode, naeste_afgrode_kode)
    )
    if hovedafgrode_kode is not None:
        options = [
            _with_consequence(option, hovedafgrode_kode, naeste_afgrode_kode)
            for option in options
        ]
    return sorted(options, key=lambda o: o.navn)


