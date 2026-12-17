import math


class LowNitrogenModelError(ValueError):
    """NLES5 cannot apply its fractional power to a non-positive base term."""


def S_func(cu, p_ler=0.001849):
    """Soil factor S based on clay content (Ligning 7: S = exp(-p_ler * lerprocent))."""
    return math.exp(-p_ler * cu)

# ηwp for a WP outside WP1-10: the "WP" constant in Parametre og konstanter,
# the value used when the 2026 vinterplantedække is not reported. See C_func.
WP_FALLBACK = 7.2595

HUMUS_BY_JB = {
    1: 3.0,
    2: 3.0,
    3: 2.4,
    4: 3.7,
    5: 3.0,
    6: 2.2,
    7: 1.7,
    8: 1.7,
    9: 1.7,
    10: 1.7,
    11: 10.0,
    12: 1.7,
}

CN_BY_JB = {
    1: 14.2,
    2: 12.8,
    3: 13.3,
    4: 11.6,
    5: 12.8,
    6: 11.0,
    7: 10.4,
    8: 10.4,
    9: 10.4,
    10: 10.4,
    11: 20.0,
    12: 10.4,
}

BD_BY_JB = {
    1: 1.45,
    2: 1.42,
    3: 1.44,
    4: 1.41,
    5: 1.51,
    6: 1.53,
    7: 1.54,
    8: 1.60,
    9: 1.60,
    10: 1.60,
    11: 0.97,
    12: 1.60,
}


def calculate_nt_from_jb(jb_nr: int) -> float:
    """Calculate NT from JB number using humus, CN and bulk density."""
    humus = HUMUS_BY_JB.get(jb_nr)
    cn = CN_BY_JB.get(jb_nr)
    bd = BD_BY_JB.get(jb_nr)
    if humus is None or cn is None or bd is None:
        raise ValueError(f"Unknown JB number for NT calculation: {jb_nr}")

    jordmasse_ton_ha = bd * 0.25 * 10000
    c_ton_ha = jordmasse_ton_ha * (humus / 100) * 0.58
    nt = c_ton_ha / cn
    return round(nt, 3)


def P_func(jbnr, AAa, AAb, APb,
        delta1s=0.001194,
        delta2s=0.001107,
        noo2s=0.000856,
        delta1c=0.000798,
        delta2c=0.000745,
        noo2c=0.000638):
    """Perkolation factor P based on soil group and seasonal percolation.

    Parameters:
    - AAa: April–August perkolation (mm)
    - AAb: September–March perkolation in the leaching year (mm)
    - APb: September–March perkolation in the preceding year (mm)
    """
    if jbnr <= 3:
        return (1 - math.exp(-delta1s * AAa - delta2s * AAb)) * math.exp(-noo2s * APb)
    return (1 - math.exp(-delta1c * AAa - delta2c * AAb)) * math.exp(-noo2c * APb)


def C_func(M, W, MP, WP):
    """Crop effect C based on crop group codes (Bilag 2, tabel 3/5/8).

    WP uses the category lookup (see WP_p): the supplerende høring of October
    2026 replaced the fixed 2027 value for vinterplantedække for the forfrugt
    with Bilag 2, tables 9 and 10. The old fixed value 7.2595 now only applies
    when the 2026 vinterplantedække is not reported; here it is the fallback
    for a WP outside WP1-10, such as the WP11 placeholder for codes table 10
    does not list. Treating those as 0 would silently count them as WP1
    Vintersæd.

    MP4 is the NLES5 report's 1.160 (DCA rapport 163, table 3.3); tabel 10
    prints 1.166 and SGAV's Parametre og konstanter sheet 1.16. SGAV
    confirmed in December 2026 that the report's constants are the right ones.
    """
    M_p = {
        1: 0,
        2: -6.744,
        3: -7.279,
        4: -13.493,
        5: -17.478,
        6: -11.192,
        7: -0.640,
        8: 3.534,
        9: -7.319,
        10: -1.248,
        11: 19.524,
        12: -6.229,
        13: -2.866,
    }
    W_p = {
        1: 0,
        2: -2.055,
        3: -0.456,
        4: -15.959,
        5: -3.792,
        6: -14.596,
        7: -1.049,
        8: -21.060,
    }
    MP_p = {
        1: 0,
        2: 2.847,
        3: 0.664,
        4: 1.160,
    }
    WP_p = {
        1: 0,
        2: 9.704,
        3: 10.601,
        4: 9.354,
        5: 13.241,
        6: 5.483,
        7: -1.572,
        8: 7.413,
        9: 7.396,
        10: 10.975,
    }

    return (
        M_p.get(M, 0)
        + W_p.get(W, 0)
        + MP_p.get(MP, 0)
        + WP_p.get(WP, WP_FALLBACK)
    )


def N_func(NT,
           MNCS,
           MNCA,
           MNudb,
           M1,
           M2,
           F0,
           F1,
           F2,
           G0,
           G1,
           G2,
           WC,
           beta_t=0.456793,
           beta_CS=0.04957,
           beta_CA=0.157044,
           beta_udb=0.038245,
           beta_m1_M=0.026499,
           beta_f0=0.016314,
           beta_f1=0.026499,
           beta_g0=0.014099,
           beta_g1=0.026499,
           theta_2=1.205144):
    """Nitrogen effect Ntheta based on mineral, fixation, organic, and historical N.

    Beta values are those of the NLES5 report (DCA rapport 163, table 3.2).
    BEK 1231/2026, bilag 2, tabel 12 and SGAV's Parametre og
    konstanter_pr_11_09_2026.xlsx differ from the report in three places, and
    SGAV confirmed in December 2026 that the printed values are wrong and the
    report's are to be used:

    - beta_udb and beta_f0 are swapped in tabel 12 and the sheet (0.016314 and
      0.038245). With the report's assignment N fixed by the crop leaches less
      per kg than mineral N, grazing deposits more. MNudb is always 0 in this
      app, so only beta_f0 has an effect: N-fixing main crops and the FOx bonus
      leach 2-20 kg N/ha less than with tabel 12's value.
    - beta_f1 for (F1+F2)/2 is 0.025499 in tabel 12 and 0.0265 in the sheet;
      the report has 0.026499, the same estimate as beta_m1_M.
    - beta_g1 for (G1+G2)/2 is 0.0265 in tabel 12 (labelled βm1 there) and in
      the sheet; the report covers organic N of the previous two years with
      beta_m1 = 0.026499, which is used here too.
    """
    N = (
        beta_t * NT
        + beta_CS * MNCS
        + beta_CA * MNCA
        + beta_udb * MNudb
        + beta_m1_M * ((M1 + M2) / 2)
        + beta_f0 * F0
        + beta_f1 * ((F1 + F2) / 2)
        + beta_g0 * G0
        + beta_g1 * ((G1 + G2) / 2)
    )
    return N if WC == 1 else N * theta_2


# Bilag 8 tabulates the daily §38 curve only from 9 August through 7 September
# (the deadline in §33(1)(2)). Dates after 7 September have no official source
# basis and are intentionally omitted. Fdato_factor() falls back to 1.0 (no EEA
# effect adjustment) for dates outside the table. The UI (streamlit_app.py,
# FDATO_OPTIONS) likewise limits the sowing-date selector to this interval.
FDATO_EFFECT_BY_DATE = {
    "9/8": 1.16,
    "10/8": 1.15,
    "11/8": 1.13,
    "12/8": 1.12,
    "13/8": 1.10,
    "14/8": 1.09,
    "15/8": 1.07,
    "16/8": 1.06,
    "17/8": 1.04,
    "18/8": 1.03,
    "19/8": 1.01,
    "20/8": 1.00,
    "21/8": 0.99,
    "22/8": 0.97,
    "23/8": 0.96,
    "24/8": 0.94,
    "25/8": 0.93,
    "26/8": 0.91,
    "27/8": 0.90,
    "28/8": 0.88,
    "29/8": 0.87,
    "30/8": 0.85,
    "31/8": 0.84,
    "1/9": 0.83,
    "2/9": 0.81,
    "3/9": 0.80,
    "4/9": 0.78,
    "5/9": 0.77,
    "6/9": 0.75,
    "7/9": 0.74,
}


def Fdato_factor(value):
    """Return numeric Fdato factor from a date string or numeric value."""
    if isinstance(value, str):
        normalized = value.strip().replace(' ', '')
        if normalized in FDATO_EFFECT_BY_DATE:
            return FDATO_EFFECT_BY_DATE[normalized]
        try:
            day, month = normalized.split('/')
            key = f"{int(day)}/{int(month)}"
            return FDATO_EFFECT_BY_DATE.get(key, 1)
        except Exception:
            return 1
    try:
        return float(value)
    except (TypeError, ValueError):
        return 1


# §37: standard (non-precision) EEA effect, a 45/42/40/33% step function valid
# through the date intervals specified by the lovbekendtgørelse. After 7 September
# (the deadline in §33(1)(2)), there is no effect without precision technology.
FDATO_STEP_RATES = [
    ((8, 20), 45),
    ((8, 24), 42),
    ((8, 28), 40),
    ((9, 7), 33),
]


def _maaned_dag(value):
    """Return (month, day) of a "d/m" date string, or None when it is not one."""
    try:
        day, month = str(value).strip().replace(' ', '').split('/')
        return int(month), int(day)
    except (TypeError, ValueError):
        return None


def fdato_step_factor(value):
    """Return the standard §37 EEA effect as a share of the full 45% rate.

    This step function applies when the efterafgrøde was not established using
    precision technology (§38). With precision technology, the daily Bilag 8
    curve in `Fdato_factor` is used instead.
    """
    if not isinstance(value, str):
        try:
            return float(value)
        except (TypeError, ValueError):
            return 1.0
    md = _maaned_dag(value)
    if md is None:
        return 1.0
    for (m_max, d_max), pct in FDATO_STEP_RATES:
        if md <= (m_max, d_max):
            return pct / 45.0
    return 0.0


# § 43, stk. 3 (BEK 1231/2026): an efterafgrøde sown as udlæg in majs takes its
# effect from the harvest date of the majs, not from its own establishment
# date, and has none when the majs is harvested after 12 October. The rates
# are the effect itself, not a share of the 45 % rate, and neither the
# efterafgrøde date nor the Bilag 8 daily curve plays a part (§ 44, stk. 2).
MAJS_HOESTDATO_RATES = [
    ((9, 15), 28),
    ((9, 29), 19),
    ((10, 12), 10),
]
# The interval a scenario starts with, typical for majshelsæd.
MAJS_HOESTDATO_DEFAULT = "29/9"


def majs_hoestdato_effekt(value):
    """Return the EEA effect of an efterafgrøde sown as udlæg in majs harvested on `value`.

    `value` is a "d/m" date. An unreadable one falls back to the default
    interval, as fdato_step_factor falls back to the full rate.
    """
    md = _maaned_dag(value)
    if md is None:
        md = _maaned_dag(MAJS_HOESTDATO_DEFAULT)
    for (m_max, d_max), pct in MAJS_HOESTDATO_RATES:
        if md <= (m_max, d_max):
            return pct / 100.0
    return 0.0


def resolve_ema(sample):
    """Resolve EMA from a mellemafgrøde choice or explicit EMA value."""
    if sample.get("mellemafgroede", False):
        return 0.20
    return sample.get("EMA", 0)


def resolve_ets(sample):
    """Resolve ETS based on early sowing selection and afterafgrøde exclusion."""
    if sample.get("mellemafgroede", False):
        return 0
    if sample.get("early_sowing", False):
        return 0.20
    return sample.get("ETS", 0)


def nuar_adjustment(L,
                     EEA=0,
                     Fdato=1,
                     EMA=0,
                     ETS=0,
                     EPJ=0.04):
    """Apply NUAR virkemidler adjustment to base NLES5 leaching."""
    fdato_factor = Fdato_factor(Fdato)
    return L * (1 - EEA * fdato_factor - EMA - ETS) * (1 - EPJ)


def nles5(Y,
          Ntheta,
          C,
          P,
          S,
          EEA=0,
          Fdato=1,
          EMA=0,
          ETS=0,
          EPJ=0.04,
          tau=-0.1108,
          mu=23.51,
          kappa=1.5,
          rho=1.085):
    """Calculate nitrogen leaching L using NLES5 formula and NUAR adjustment.
    
    Formula: L = tau * (Y - 1991) + (base_term ** kappa) * ((P * S) ** rho)
    where base_term = mu + Ntheta + C
    """
    base_term = mu + Ntheta + C
    
    # Validate that base_term is positive (as required by NLES5)
    if base_term <= 0:
        raise LowNitrogenModelError(
            f"NLES5 base term must be positive. "
            f"Got mu + Ntheta + C = {base_term} "
            f"(mu={mu}, Ntheta={Ntheta}, C={C})"
        )
    
    # NLES5 formula: L = tau * (Y - 1991) + (base_term ** kappa) * ((P * S) ** rho)
    # Clamp to 0: negative values are physically impossible (model extrapolation artefact)
    L = max(0.0, tau * (Y - 1991) + (base_term ** kappa) * ((P * S) ** rho))

    L_nuar = nuar_adjustment(L, EEA, Fdato, EMA, ETS, EPJ)
    return {
        "L": L,
        "L_nuar": L_nuar,
        "Ntheta": Ntheta,
        "C": C,
        "P": P,
        "S": S,
        "EEA": EEA,
        "Fdato": Fdato,
        "EMA": EMA,
        "ETS": ETS,
        "EPJ": EPJ,
    }


# M11 correction factor for nitrate udvaskning in maize (forfrugt
# græs/kløvergræs) as a function of spring-applied mineral N (MNCS, kg N/ha),
# in increments of 10 kg N/ha.
_MAJS_M11_KORREKTION = {
    0: 0.56, 10: 0.59, 20: 0.61, 30: 0.64, 40: 0.67, 50: 0.69, 60: 0.72,
    70: 0.76, 80: 0.78, 90: 0.82, 100: 0.86, 110: 0.91, 120: 0.94,
    130: 0.98, 140: 1.02, 150: 1.05, 160: 1.09, 170: 1.13, 180: 1.16,
    190: 1.19, 200: 1.23,
}
_MAJS_M11_MNCS_POINTS = sorted(_MAJS_M11_KORREKTION)


def majs_m11_korrektionsfaktor(mncs):
    """Return the MNCS-based correction factor for M=11.

    M=11 is majshelsæd with a græs/kløvergræs forfrugt. Bilag 2, table 1
    defines discrete 10 kg N/ha intervals (0-9, 10-19, ..., 190-199, 200), each
    with a fixed factor, not points to interpolate. MNCS above 200 is clamped
    to the final value for 200.
    """
    mncs = max(0.0, float(mncs))
    pts = _MAJS_M11_MNCS_POINTS
    if mncs >= pts[-1]:
        return _MAJS_M11_KORREKTION[pts[-1]]
    bucket = (int(mncs) // 10) * 10
    return _MAJS_M11_KORREKTION[bucket]


def calculate_leaching(sample):
    """Calculate leaching from a sample dictionary of inputs."""
    nt_source = sample.get("NT_source", "manual")
    if sample.get("NT_source") == "jb_calc":
        nt_value = calculate_nt_from_jb(sample.get("jbnr", 1))
    else:
        nt_value = sample.get("NT", 0)

    # §24(7-9): N fixation from an efterafgrøde mixture with N-fixing species
    # (clover, lucerne, vetch, etc.; see §40(2)) gives a flat 35 kg N bonus. The
    # CALLER must include the bonus in F0 so it remains visible and carries into
    # F1/F2 in later years. Here it only annotates the result and does not adjust
    # F0 again, avoiding double counting.
    efa_nfiks_bonus = 35.0 if sample.get("efterafgroede_nfiks", False) else 0.0

    ntheta = N_func(
        NT=nt_value,
        MNCS=sample.get("MNCS", 0),
        MNCA=sample.get("MNCA", 0),
        MNudb=sample.get("MNudb", 0),
        M1=sample.get("M1", 0),
        M2=sample.get("M2", 0),
        F0=sample.get("F0", 0),
        F1=sample.get("F1", 0),
        F2=sample.get("F2", 0),
        G0=sample.get("G0", 0),
        G1=sample.get("G1", 0),
        G2=sample.get("G2", 0),
        WC=sample.get("WC", 1),
    )
    ema = resolve_ema(sample)
    eea = 0 if sample.get("mellemafgroede", False) else sample.get("EEA", 0)

    # An efterafgrøde does not swap W for a reference W: the caller resolves W
    # from the efterafgrøde code itself (Bilag 2, table 7: W5), and EEA is the
    # separate (1 - EEA·Fdato - ...) factor of Bilag 2, ligning 1-2.
    w_original = sample.get("W", 1)
    w_used = w_original

    c = C_func(
        M=sample.get("M", 1),
        W=w_used,
        MP=sample.get("MP", 1),
        WP=sample.get("WP", 1),
    )
    if sample.get("P_override") is not None:
        p = float(sample["P_override"])
    else:
        p = P_func(
            jbnr=sample.get("jbnr", 1),
            AAa=sample.get("AAa", 0),
            AAb=sample.get("AAb", 0),
            APb=sample.get("APb", 0),
        )
    if sample.get("S_override") is not None:
        s = float(sample["S_override"])
    else:
        s = S_func(sample.get("CU", 0))
    fdato_input = sample.get("Fdato", 1)
    # §38: use the daily Bilag 8 curve only with documented precision technology.
    # The §37 standard is a step function with four fixed rates.
    if sample.get("precision_dagsbasis", False):
        fdato = Fdato_factor(fdato_input)
    else:
        fdato = fdato_step_factor(fdato_input)

    ets = resolve_ets(sample)

    result = nles5(
        Y=sample.get("Y", 2027),
        Ntheta=ntheta,
        C=c,
        P=p,
        S=s,
        EEA=eea,
        Fdato=fdato,
        EMA=ema,
        ETS=ets,
        EPJ=sample.get("EPJ", 0.04),
    )
    # Fmajs correction: adjust udvaskning for the specific maize/forfrugt
    # combination flagged by the caller (bridge_v2.py's _FMAJS_HOVEDAFGRODE_
    # KODER/_FMAJS_FORFRUGT_KODER) - NOT every afgrøde whose M happens to
    # resolve to 11 (that set also includes unrelated vegetable codes).
    # Looked up on total mineral N applied: forår + efterår + udegående dyr
    # (PUMR 2027 kravspec, Tabel A, felt A66), not spring (MNCS) alone.
    fmajs_anvendt = sample.get("Fmajs_anvendt", False)
    fmajs_mineralsk_n = sample.get("MNCS", 0) + sample.get("MNCA", 0) + sample.get("MNudb", 0)
    fmajs_faktor = majs_m11_korrektionsfaktor(fmajs_mineralsk_n) if fmajs_anvendt else None
    if fmajs_anvendt:
        result["L"] *= fmajs_faktor
        result["L_nuar"] *= fmajs_faktor

    result.update({
        "mellemafgroede": sample.get("mellemafgroede", False),
        "EMA": ema,
        "ETS": ets,
        "Fdato": fdato_input,
        "Fdato_factor": fdato,
        "precision_dagsbasis": sample.get("precision_dagsbasis", False),
        "efterafgroede_nfiks": sample.get("efterafgroede_nfiks", False),
        "efterafgroede_nfiks_bonus": efa_nfiks_bonus,
        "leaching_kgN_ha": round(result["L"], 3),
        "L_nuar_kgN_ha": round(result["L_nuar"], 3),
        "NT": nt_value,
        "NT_source": nt_source,
        "NT_from_jb": sample.get("NT_source") == "jb_calc",
        "W_original": w_original,
        "W_used": w_used,
        "Fmajs_anvendt": fmajs_anvendt,
        "Fmajs_korrektionsfaktor": fmajs_faktor,
        "Fmajs_mineralsk_n": fmajs_mineralsk_n if fmajs_anvendt else None,
    })
    return result


def sample_crop_mapping():
    return {
        "Y": 2027,
        "NT": 0.5,
        "MNCS": 20,
        "MNCA": 15,
        "MNudb": 0,
        "M1": 5,
        "M2": 5,
        "F0": 0,
        "F1": 0,
        "F2": 0,
        "G0": 0,
        "G1": 0,
        "G2": 0,
        "WC": 1,
        "M": 1,
        "W": 1,
        "MP": 1,
        "WP": 1,
        "jbnr": 4,
        "AAa": 100,
        "AAb": 100,
        "APb": 100,
        "CU": 20,
        "EEA": 0,
        "Fdato": 1,
        "EMA": 0,
        "ETS": 0,
        "EPJ": 0.04,
        "mellemafgroede": False,
        "early_sowing": False,
        "irrigated": False,
    }
