import math
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Literal
from uuid import UUID

from pydantic import Field, PositiveInt, field_serializer, model_validator

from app.domain.base import CamelModel
from app.domain.economics import EconomicsSnapshot
from app.domain.field import FieldRecord
from app.domain.rotation_candidate import RotationCandidateEvaluation
from app.domain.saedskifte import RotationGroupSnapshot

# Full rotation context and the horizon of runs saved before the option existed.
START_CALENDAR_YEAR = 2027
NUM_YEARS = 8
FULL_CALENDAR_YEARS = tuple(range(START_CALENDAR_YEAR, START_CALENDAR_YEAR + NUM_YEARS))
DEFAULT_PLANNING_YEARS = 4
MAX_JOB_ATTEMPTS = 3
RETRY_DELAY_SECONDS = 60
EXECUTION_TIMEOUT_SECONDS = 2 * 60 * 60
LEASE_DURATION_SECONDS = EXECUTION_TIMEOUT_SECONDS + 60
NO_SOLUTION_WITHIN_TIME_LIMIT = "NO_SOLUTION_WITHIN_TIME_LIMIT"

ResultStatus = Literal[
    "not_started",
    "queued",
    "in_progress",
    "completed",
    "infeasible",
    "failed",
    "outdated",
    "stopped",
]
OptimizationKind = Literal["optimize", "yearly"]


class DeliveryOutcome(StrEnum):
    ACK = "ack"
    RETRY = "retry"
    DEAD_LETTER = "dead_letter"
    INTERRUPTED = "interrupted"


@dataclass(frozen=True)
class ExecutionResult:
    outcome: DeliveryOutcome
    retry_after: int | None = None
    error: dict | None = None


class OptimizationTerminalError(RuntimeError):
    def __init__(self, error):
        self.error = (
            error if isinstance(error, dict) else {"code": "WORKER_ERROR", "message": str(error)}
        )
        super().__init__(self.error["message"])


class OptimizationLeaseActiveError(RuntimeError):
    def __init__(self, expires_at: datetime):
        super().__init__("The optimization run already has an active execution lease")
        self.expires_at = expires_at


class OptimizationAttemptsExhaustedError(OptimizationTerminalError):
    """An exhausted run must be dead-lettered without executing again."""


class OptimizationInfeasibleError(Exception):
    code = "INFEASIBLE"


class OptimizeSimulationRequest(CamelModel):
    expected_revision: int = Field(ge=0)
    run_id: UUID
    excluded_afgrodekoder: list[int] = Field(default_factory=list)


class KystvandoplandYearlyNLoadCaps(CamelModel):
    kystvand_id: int | None = None
    max_n_load_by_year: dict[int, float] = Field(default_factory=dict)


def _one_price_as_both(data):
    """Read a kvotehandel saved with one price as buying and selling at it."""
    if isinstance(data, dict):
        for old, buy, sell in (
            ("price_kr_per_kg", "buy_price_kr_per_kg", "sell_price_kr_per_kg"),
            ("priceKrPerKg", "buyPriceKrPerKg", "sellPriceKrPerKg"),
        ):
            if old in data:
                data = {buy: data[old], sell: data[old]} | data
                del data[old]
    return data


class QuotaTradeSetting(CamelModel):
    """Kvotehandel at fixed prices for one kystvandopland in Års-optimering.

    The run chooses in whole kg N for each year how much kvote to buy or sell,
    which moves the opland's kvote in that year; the cap under Grænser does not
    apply to an opland that trades. Bought kvote costs
    buy_price_kr_per_kg and sold kvote earns sell_price_kr_per_kg, per kg and
    year. With same_each_year the trade is one amount for every year.
    """

    kystvand_id: int
    buy_price_kr_per_kg: float = Field(ge=0, allow_inf_nan=False)
    sell_price_kr_per_kg: float = Field(ge=0, allow_inf_nan=False)
    # Settings saved before trades could differ by year traded the same amount.
    same_each_year: bool = True

    @model_validator(mode="before")
    @classmethod
    def read_one_price(cls, data):
        return _one_price_as_both(data)

    @model_validator(mode="after")
    def validate_prices(self):
        # Selling above the buy price would pay for buying and selling the
        # same kg without end.
        if self.sell_price_kr_per_kg > self.buy_price_kr_per_kg:
            raise ValueError("Salgsprisen må ikke være højere end købsprisen")
        return self


class YearlyOptimizeSimulationRequest(OptimizeSimulationRequest):
    max_n_load_by_kystvandopland: list[KystvandoplandYearlyNLoadCaps] = Field(default_factory=list)
    db2_swing_pct: float | None = Field(default=None, ge=0)
    quota_trades: list[QuotaTradeSetting] = Field(default_factory=list)


def untradable_quota_reason(has_kvotegivende_marker: bool) -> str | None:
    """Why an opland cannot trade kvote, or None when it can."""
    if not has_kvotegivende_marker:
        return "Ingen kvotegivende marker"
    return None


class FieldCropRule(CamelModel, frozen=True):
    """Eligibility of a whole rotation, based on the sædskifte and the main crops
    in its active years. Without saedskiftevarianter, every sædskifte is allowed."""

    mode: Literal["blacklist", "whitelist"]
    afgrode_koder: frozenset[PositiveInt]
    saedskiftevarianter: frozenset[str] | None = None
    exempt_from_small_field_rule: bool = Field(default=False, exclude_if=lambda exempt: not exempt)

    @field_serializer("afgrode_koder", "saedskiftevarianter", when_used="json")
    def sorted_values(self, values: frozenset | None) -> list | None:
        return None if values is None else sorted(values)

    def allows(self, codes: Iterable[int | None], saedskiftevariant: str) -> bool:
        if self.saedskiftevarianter is not None and (
            saedskiftevariant not in self.saedskiftevarianter
        ):
            return False
        if self.mode == "whitelist":
            return self.afgrode_koder.issuperset(codes)
        return self.afgrode_koder.isdisjoint(codes)


class SmallFieldRule(FieldCropRule, frozen=True):
    mode: Literal["blacklist"] = "blacklist"
    area_below_ha: float = Field(gt=0, allow_inf_nan=False)
    exempt_from_small_field_rule: Literal[False] = Field(default=False, exclude=True)

    def combined_with(self, own: FieldCropRule | None) -> FieldCropRule:
        own = own or FieldCropRule(mode="blacklist", afgrode_koder=frozenset())
        if own.saedskiftevarianter is None:
            variants = self.saedskiftevarianter
        elif self.saedskiftevarianter is None:
            variants = own.saedskiftevarianter
        else:
            variants = own.saedskiftevarianter & self.saedskiftevarianter
        return FieldCropRule(
            mode=own.mode,
            afgrode_koder=(
                own.afgrode_koder - self.afgrode_koder
                if own.mode == "whitelist"
                else own.afgrode_koder | self.afgrode_koder
            ),
            saedskiftevarianter=variants,
        )


class OptimizationSettings(CamelModel):
    kind: OptimizationKind = "optimize"
    long_simulation: bool = False
    excluded_afgrodekoder: list[int] = Field(default_factory=list)
    field_crop_rules: dict[str, FieldCropRule] = Field(
        default_factory=dict,
        description="Rules keyed by farm field ID before field capture, simulation field ID after. "
        "PATCH replaces this map when supplied; omit a field from it to clear its rule.",
    )
    small_field_rule: SmallFieldRule | None = None
    max_n_load_by_kystvandopland: list[KystvandoplandYearlyNLoadCaps] = Field(default_factory=list)
    db2_swing_pct: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    # Used by Års-optimering only.
    quota_trades: list[QuotaTradeSetting] = Field(default_factory=list)

    @property
    def planning_years(self) -> int:
        return NUM_YEARS if self.long_simulation else DEFAULT_PLANNING_YEARS

    @property
    def calendar_years(self) -> tuple[int, ...]:
        return FULL_CALENDAR_YEARS[: self.planning_years]

    @model_validator(mode="after")
    def validate_yearly_caps(self):
        for cap in self.max_n_load_by_kystvandopland:
            if any(
                not math.isfinite(value) or value < 0 for value in cap.max_n_load_by_year.values()
            ):
                raise ValueError("Årlige udledningslofter skal være tal på mindst 0")
        return self

    @model_validator(mode="after")
    def validate_quota_trades(self):
        ids = [trade.kystvand_id for trade in self.quota_trades]
        if len(ids) != len(set(ids)):
            raise ValueError("Et kystvandopland kan kun have én kvotehandel")
        return self

    def crop_rule_for(self, field: FieldRecord, *, permanent: bool = False) -> FieldCropRule | None:
        own = self.field_crop_rules.get(field.id)
        small = self.small_field_rule
        if (
            small is None
            or (own is not None and own.exempt_from_small_field_rule)
            or permanent
            or field.allowed_rotation_ids
            or (field.rotation_id or "").startswith("permanent:")
            or field.area_ha >= small.area_below_ha
        ):
            return own
        return small.combined_with(own)


class RotationAssignmentResponse(CamelModel):
    field_id: str
    rotation_id: str


class SimulationQuotaTrade(CamelModel):
    """A kvotehandel a run chose: per calendar year, > 0 buys and < 0 sells."""

    kystvand_id: int
    trade_kg_by_year: dict[int, int]
    buy_price_kr_per_kg: float
    sell_price_kr_per_kg: float
    same_each_year: bool
    # The average per year, like objective_db2; negative when the trades sell
    # more than they buy.
    payment_kr_per_year: float

    @model_validator(mode="before")
    @classmethod
    def read_one_price(cls, data):
        return _one_price_as_both(data)


class OptimizeSimulationResponse(CamelModel):
    status: Literal["OPTIMAL", "FEASIBLE"]
    # Results saved before the calendar was recorded always covered the full period.
    calendar_years: tuple[int, ...] = FULL_CALENDAR_YEARS
    stopped_early: bool = False
    # Simulation runs saved before this field used a relative gap limit of 0.003.
    gap_limit_pct: float = Field(default=0.3, ge=0, allow_inf_nan=False)
    optimality_gap_pct: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    # The crops' DB2 alone; subtract the quota_trades' payments to include them.
    objective_db2: float
    total_n_load_kg: float
    total_leaching_kg: float
    total_fen: float
    fields: list[FieldRecord]
    assignments: list[RotationAssignmentResponse]
    total_db2_by_year: dict[int, float] = Field(default_factory=dict)
    total_n_load_by_year: dict[int, float] = Field(default_factory=dict)
    quota_trades: list[SimulationQuotaTrade] = Field(default_factory=list)
    # What the run kept against a rule, in words for the user: a locked mark
    # whose own sædskifte breaks the afgrødeafstand rules.
    warnings: list[str] = Field(default_factory=list)


class ResultError(CamelModel):
    code: str
    message: str
    detail: dict | list | str | None = None


def effective_result_status(status: ResultStatus, error_code: str | None) -> ResultStatus:
    """Older workers stored infeasibility as a failed run with a reason code."""
    if status == "failed" and error_code in ("INFEASIBLE", NO_SOLUTION_WITHIN_TIME_LIMIT):
        return "infeasible"
    return status


class SimulationResultSummary(CamelModel):
    status: ResultStatus = "not_started"
    stop_requested: bool = False
    saved_kind: OptimizationKind | None = None
    saved_run_id: str | None = None
    result_outdated: bool = False
    run_id: str | None = None
    kind: OptimizationKind | None = None
    input_revision: int | None = None
    result_revision: int | None = None
    queued_at: datetime | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None
    error: ResultError | None = None

    @model_validator(mode="after")
    def read_legacy_status(self):
        self.status = effective_result_status(self.status, self.error.code if self.error else None)
        return self


class OptimizationProgress(CamelModel):
    net_db2_dkk_per_year: float = Field(allow_inf_nan=False)
    optimality_gap_pct: float | None = Field(default=None, ge=0, allow_inf_nan=False)

    @property
    def displayed_gap_pct(self) -> float | None:
        """Match the frontend's two-decimal ceiling without rounding the stored gap."""
        if self.optimality_gap_pct is None:
            return None
        return math.ceil(Decimal(str(self.optimality_gap_pct)) * 100) / 100


class SimulationResult(SimulationResultSummary):
    progress: OptimizationProgress | None = None
    rotation_groups: dict[str, RotationGroupSnapshot] = Field(default_factory=dict)
    economics_snapshot: EconomicsSnapshot = Field(default_factory=EconomicsSnapshot)
    parameters: dict = Field(default_factory=dict)
    response: OptimizeSimulationResponse | None = None
    fields_before: list[FieldRecord] = Field(default_factory=list)
    selected_candidates: dict[str, RotationCandidateEvaluation] = Field(default_factory=dict)
