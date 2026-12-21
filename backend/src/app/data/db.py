import os
from collections.abc import Generator
from pathlib import Path

from dotenv import load_dotenv
from geoalchemy2 import Geometry
from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    MetaData,
    PrimaryKeyConstraint,
    SmallInteger,
    Table,
    Text,
    create_engine,
    false,
    func,
    text,
    true,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session, sessionmaker

ROOT = Path(__file__).resolve().parents[3]

load_dotenv(ROOT / ".env")
load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")

metadata = MetaData()

registry_field_table = Table(
    "registry_field",
    metadata,
    Column("imk_id", BigInteger, primary_key=True),
    Column("cvr", Text, nullable=True, index=True),
    Column("marknr", Text, nullable=True),
    Column("markblok", Text, nullable=True),
    Column("journalnr", Text, nullable=True),
    Column("kystvand_id", Integer, nullable=True, index=True),
    Column("retention", Float, nullable=True),
    Column("jbnr", SmallInteger, nullable=True),
    Column("area_ha", Float, nullable=False),
    # The part of area_ha on the PUMR A4 deduction layers; the quota is calculated without it.
    Column("fradragsareal_ha", Float, nullable=False, server_default="0"),
    Column("crop_rotation", Text, nullable=False),
    Column(
        "in_takeout_plan",
        Text,
        nullable=False,
        server_default="nej",
    ),
    Column("udledningsgraense_kgn_ha", Float, nullable=False, server_default="0"),
    Column("udledningskvote_mark_kgn", Float, nullable=False, server_default="0"),
    Column("oeko", Boolean, nullable=False, server_default=false()),
    Column("oestoette", Boolean, nullable=False, server_default=false()),
    Column("hoejeste_hnv", SmallInteger, nullable=True),
    Column("omlaegningsplan_virkemiddel", Text, nullable=True),
    Column("omlaegningsplan_status", Text, nullable=True),
    Column("goedningsregion", Text, nullable=True),
    Column("kvotegivende", Boolean, nullable=False, server_default=false()),
    Column("crop_history", JSON, nullable=False),
    # The catch crops reported per year, {year: 968}, as the GeoPackage's
    # SekAfg<year> columns hold them; the calculation decides what they stand for.
    Column("secondary_crop_history", JSON, nullable=False, server_default="{}"),
    Column("percolation_by_kategori", JSON, nullable=True),
    Column("org_n_topsoil", Float, nullable=True),
    Column("s_soil", Float, nullable=True),
    Column("banned", Boolean, nullable=False, server_default=false()),
    Column("geom", Geometry(geometry_type="MULTIPOLYGON", srid=4326), nullable=False),
    Column("centroid", Geometry(geometry_type="POINT", srid=4326), nullable=True),
    Column("sample_bucket", SmallInteger, nullable=True, index=True),
)

mars_projekt_table = Table(
    "mars_projekt",
    metadata,
    Column("mars_id", Text, primary_key=True),
    Column("titel", Text, nullable=True),
    Column("sags_id", Text, nullable=True),
    Column("areal_ha", Float, nullable=True),
    Column("tilskudsordning", Text, nullable=True),
    Column("status", Text, nullable=True),
    Column("ansoeger", Text, nullable=True),
    Column("ansoegningsrunde_aar", Integer, nullable=True),
    Column("kvaelstofeffekt_t", Float, nullable=True),
    Column("udtagningseffekt_ha", Float, nullable=True),
    Column("skovrejsningseffekt_ha", Float, nullable=True),
    Column("virkemiddel", Text, nullable=True),
    Column("bemaerkning", Text, nullable=True),
    Column("geom", Geometry(geometry_type="MULTIPOLYGON", srid=4326), nullable=False),
)

kystvandopland_table = Table(
    "kystvandopland",
    metadata,
    Column("kystvand_id", Integer, primary_key=True),
    Column("kystvand_navn", Text, nullable=True),
    Column("farve_nr", SmallInteger, nullable=False, server_default="0"),
    Column("geom", Geometry(geometry_type="MULTIPOLYGON", srid=4326), nullable=False),
)

saedskifte_rotation_table = Table(
    "saedskifte_rotation",
    metadata,
    Column("saedskiftevariant", SmallInteger, primary_key=True),
    Column("variant", SmallInteger, primary_key=True),
    Column("rotation", JSON, nullable=False),
    Column("driftsform", Text, nullable=True),
)

saedskifte_category_table = Table(
    "saedskifte_category",
    metadata,
    Column("saedskiftevariant", SmallInteger, primary_key=True),
    Column("kategori", Text, primary_key=True),
)

# Runtime reference data is imported from the authoritative ANGJ source files
# by the focused loaders under database/scripts/.  These tables deliberately
# contain the lookup-ready, expanded form of the sources so the API never has
# to open a source workbook or CSV at request time.
afgroede_table = Table(
    "afgroede",
    metadata,
    Column("afgroedekode", Integer, primary_key=True, autoincrement=False),
    Column("navn", Text, nullable=True),
    Column("norm_navn", Text, nullable=True),
    Column("permanent", Boolean, nullable=False, server_default=false()),
    Column("has_nuar", Boolean, nullable=False, server_default=false()),
    Column("er_hovedafgrode", Boolean, nullable=False, server_default=false()),
    Column("grund6procent", Boolean, nullable=False, server_default=false()),
    # The afgrødetabel's "ME - mellemafgroeder"/"ME - tidlig saaning": the
    # hovedafgrøder a mellemafgrøde or tidlig såning may follow.
    Column("mellemafgroede_mulig", Boolean, nullable=False, server_default=false()),
    Column("tidlig_saaning_mulig", Boolean, nullable=False, server_default=false()),
    # "Praec.goedsk.eff." 1 (korn) or 2 (raps): korn or raps i renbestand
    # (§ 57, stk. 1, nr. 1; PUMR, Tabel A, felt A37).
    Column("praecisionsgoedskning_mulig", Boolean, nullable=False, server_default=false()),
    # "Normal såmåned": the month the crop is normally sown, 0 when it is not.
    Column("saamaaned", SmallInteger, nullable=True),
    # "Høstmåned": the month the crop is normally harvested, 0 when it is not.
    Column("hoestmaaned", SmallInteger, nullable=True),
    Column("m", SmallInteger, nullable=True),
    Column("w", SmallInteger, nullable=True),
    Column("wc", SmallInteger, nullable=True),
    Column("mp", SmallInteger, nullable=True),
    Column("wp", SmallInteger, nullable=True),
    Column("m_ambig", Boolean, nullable=True),
    Column("w_ambig", Boolean, nullable=True),
    Column("wc_ambig", Boolean, nullable=True),
    Column("mp_ambig", Boolean, nullable=True),
    Column("wp_ambig", Boolean, nullable=True),
    # Bilag 2, table 7: W when the afgrøde is the vinterplantedække established
    # in autumn (first column, and the W7 column after græs, brak or frøgræs);
    # table 8: W when the græs is ploughed.
    Column("w_efteraar", SmallInteger, nullable=True),
    Column("w_efteraar_efter_graes", SmallInteger, nullable=True),
    Column("w_omploejning", SmallInteger, nullable=True),
    Column("standard_kategori", SmallInteger, nullable=True),
    Column("vinterdaekke_kategori", SmallInteger, nullable=True),
    Column("udbytteenhed", Text, nullable=True),
    Column("p_norm", Float, nullable=True),
    Column("forfrugtsvaerdi", Float, nullable=True),
    Column("indregn_ffv", Boolean, nullable=True),
    # The afgrødetabel's "Harmoni": the area counts as harmoniareal, the
    # denominator of the average utilised N per ha (gødningsregnskabets felt
    # 106). Read from the master CSV, like the flags below.
    Column("harmoni", Boolean, nullable=False, server_default=false()),
    # "Grundbetaling" and "Landbrugsareal": the area is an eligible hectare for
    # grundbetaling. "Art. 4.4.C" is 0 for an ordinary area, 1 or 2 for areas
    # that article 4(4)(c) of Regulation 2021/2115 rules out (afforestation,
    # tilsagn without landbrugsareal). Together they decide which afgrøder are
    # eligible for the økologisk arealstøtte.
    Column("grundbetaling", Boolean, nullable=False, server_default=false()),
    Column("landbrugsareal", Boolean, nullable=False, server_default=false()),
    Column("art_4_4_c", SmallInteger, nullable=False, server_default="0"),
    # "brak": the tillæg for reduceret N-tilførsel is not paid on brak.
    Column("brak", Boolean, nullable=False, server_default=false()),
    CheckConstraint("afgroedekode > 0", name="ck_afgroede_positive_code"),
)

afgroede_norm_lookup_table = Table(
    "afgroede_norm_lookup",
    metadata,
    Column("source_order", Integer, primary_key=True, autoincrement=False),
    Column("jb_nr", SmallInteger, primary_key=True),
    Column("afgroedekode", Integer, nullable=False),
    Column("jb_gruppe", Text, nullable=False),
    Column("vanding", Text, nullable=False),
    Column("udbyttenorm", Float, nullable=True),
    Column("udbyttenorm_alt", Float, nullable=True),
    Column("n_norm", Float, nullable=True),
    Column("driftsform", Text, nullable=False),
    Index(
        "ix_afgroede_norm_lookup_runtime",
        "afgroedekode",
        "jb_nr",
        "vanding",
        "source_order",
    ),
)

afgroede_nfix_lookup_table = Table(
    "afgroede_nfix_lookup",
    metadata,
    Column("source_order", Integer, primary_key=True, autoincrement=False),
    Column("jb_nr", SmallInteger, primary_key=True),
    Column("afgroedekode", Integer, nullable=False),
    Column("vanding", Text, nullable=False),
    Column("nfix_kgn_ha", Float, nullable=False),
    Index(
        "ix_afgroede_nfix_lookup_runtime",
        "afgroedekode",
        "jb_nr",
        "vanding",
        "source_order",
    ),
)

salgspris_table = Table(
    "salgspris",
    metadata,
    Column("source_order", Integer, primary_key=True, autoincrement=False),
    Column("afgroedekode", Integer, nullable=False),
    Column("driftsform", Text, nullable=False),
    Column("kvalitet", Text, nullable=False),
    Column("salgspris", Float, nullable=False),
    Column("enhed", Text, nullable=False),
    Column("halm_pris_kr_kg", Float, nullable=False),
    Column("kilde", Text, nullable=True),
    Column("halm_kilde", Text, nullable=True),
    Index("ix_salgspris_lookup", "afgroedekode", "driftsform", "kvalitet"),
)

halmudbytte_table = Table(
    "halmudbytte",
    metadata,
    Column("source_order", Integer, primary_key=True, autoincrement=False),
    Column("afgroedekode", Integer, nullable=False),
    Column("jordbonitet", Text, nullable=False),
    Column("halm_udbytte_kg_ha", Float, nullable=False),
    Index("ix_halmudbytte_lookup", "afgroedekode", "jordbonitet"),
)

arbejdssats_table = Table(
    "arbejdssats",
    metadata,
    Column("source_order", Integer, primary_key=True, autoincrement=False),
    Column("behandling", Text, nullable=False),
    Column("jordbonitet", Text, nullable=False),
    Column("afgroedekode", Integer, nullable=True),
    Column("driftsform", Text, nullable=False),
    Column("pris_kr_per_enhed", Float, nullable=False),
    Column("enhed", Text, nullable=True),
    Column("kilde", Text, nullable=True),
    Index("ix_arbejdssats_lookup", "behandling", "jordbonitet"),
)

arbejdsmaengde_table = Table(
    "arbejdsmaengde",
    metadata,
    Column("source_order", Integer, primary_key=True, autoincrement=False),
    Column("afgroedekode", Integer, nullable=False),
    Column("driftsform", Text, nullable=False),
    Column("jordbonitet", Text, nullable=False),
    Column("kvalitet", Text, nullable=False),
    Column("kategori", Text, nullable=False),
    Column("behandling", Text, nullable=False),
    Column("antal", Float, nullable=False),
    Index(
        "ix_arbejdsmaengde_lookup",
        "afgroedekode",
        "driftsform",
        "jordbonitet",
        "kvalitet",
    ),
)

dyrkningsomkostning_table = Table(
    "dyrkningsomkostning",
    metadata,
    Column("source_order", Integer, primary_key=True, autoincrement=False),
    Column("afgroedekode", Integer, nullable=False),
    Column("driftsform", Text, nullable=False),
    Column("kategori", Text, nullable=False),
    Column("behandling", Text, nullable=False),
    Column("udgift_kr_ha", Float, nullable=False),
    Column("kilde", Text, nullable=True),
    Index("ix_dyrkningsomkostning_lookup", "afgroedekode", "driftsform"),
)

prisliste_table = Table(
    "prisliste",
    metadata,
    Column("source_order", Integer, primary_key=True, autoincrement=False),
    Column("post", Text, nullable=False),
    Column("kategori", Text, nullable=False),
    Column("type", Text, nullable=False),
    Column("pris", Float, nullable=False),
    Column("enhed", Text, nullable=False),
    Column("kilde", Text, nullable=True),
    Index("ix_prisliste_lookup", "post"),
)

historisk_goedningsfordeling_table = Table(
    "historisk_goedningsfordeling",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("region", Text, nullable=False),
    Column("driftsform", Text, nullable=False),
    Column("afgroedekode", Integer, nullable=False),
    Column("jb_nr", SmallInteger, nullable=False),
    Column("n_type", Text, nullable=False),
    Column("vaerdi", Float, nullable=False),
    Index(
        "ix_historisk_goedningsfordeling_lookup",
        "region",
        "driftsform",
        "afgroedekode",
        "jb_nr",
        "n_type",
        unique=True,
    ),
)

farm_table = Table(
    "farm",
    metadata,
    Column("id", Text, primary_key=True),
    Column("data", JSONB, nullable=False),
    Column("revision", Integer, nullable=False, server_default="0"),
    Column("created_by", Text, ForeignKey("app_user.email", ondelete="SET NULL")),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
)

field_table = Table(
    "field",
    metadata,
    Column("id", Text, primary_key=True),
    Column("farm_id", Text, ForeignKey("farm.id", ondelete="CASCADE"), nullable=False),
    Column("data", JSONB, nullable=False),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Index("ix_field_farm_id", "farm_id"),
)

simulation_table = Table(
    "simulation",
    metadata,
    Column("id", Text, primary_key=True),
    Column("farm_id", Text, ForeignKey("farm.id", ondelete="CASCADE"), nullable=False),
    Column("data", JSONB, nullable=False),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("revision", Integer, nullable=False, server_default="0"),
    Column("fields", JSONB, nullable=False, server_default="{}"),
    Column("field_order", JSONB, nullable=False, server_default="[]"),
    Column("creation_status", Text, nullable=False, server_default="done"),
    CheckConstraint(
        "creation_status IN ('queued','running','done','failed')",
        name="ck_simulation_creation_status",
    ),
    Index("ix_simulation_farm_id", "farm_id"),
)

optimization_run_table = Table(
    "optimization_run",
    metadata,
    Column(
        "simulation_id", Text, ForeignKey("simulation.id", ondelete="CASCADE"), primary_key=True
    ),
    Column("run_id", Text, primary_key=True),
    Column("is_latest", Boolean, nullable=False, server_default=true()),
    Column("status", Text, nullable=False),
    Column("kind", Text),
    Column("requested_by", Text),
    Column("parameters", JSONB, nullable=False, server_default="{}"),
    Column("input_revision", Integer),
    Column("queued_at", DateTime(timezone=True)),
    Column("published_at", DateTime(timezone=True)),
    Column("started_at", DateTime(timezone=True)),
    Column("finished_at", DateTime(timezone=True)),
    Column("lease_token", Text),
    Column("lease_expires_at", DateTime(timezone=True)),
    Column("attempts", Integer, nullable=False, server_default="0"),
    Column("error", JSONB),
    Column("progress", JSONB(none_as_null=True)),
    Column("stop_requested", Boolean, nullable=False, server_default=false()),
    CheckConstraint(
        "status IN ('queued','in_progress','completed','infeasible','failed','outdated','stopped')",
        name="ck_optimization_run_status",
    ),
    Index(
        "ix_optimization_run_latest",
        "simulation_id",
        unique=True,
        postgresql_where=text("is_latest"),
    ),
    Index(
        "ix_optimization_run_active",
        "status",
        "lease_expires_at",
        postgresql_where=text("status IN ('queued','in_progress')"),
    ),
)

simulation_result_table = Table(
    "simulation_result",
    metadata,
    Column(
        "simulation_id", Text, ForeignKey("simulation.id", ondelete="CASCADE"), primary_key=True
    ),
    Column("run_id", Text, nullable=False),
    Column("result_revision", Integer, nullable=False),
    Column("outdated", Boolean, nullable=False, server_default=false()),
    Column("output", JSONB, nullable=False),
    ForeignKeyConstraint(
        ["simulation_id", "run_id"], ["optimization_run.simulation_id", "optimization_run.run_id"]
    ),
)


def _read_model_table(name, owner):
    return Table(
        name,
        metadata,
        Column(
            f"{owner}_id", Text, ForeignKey(f"{owner}.id", ondelete="CASCADE"), primary_key=True
        ),
        Column("input_revision", Integer, nullable=False, server_default="0"),
        Column("view_version", BigInteger, nullable=False, server_default="0"),
        Column("generation", Integer, nullable=False, server_default="0"),
        Column("status", Text, nullable=False, server_default="queued"),
        Column("data", JSONB),
        Column("prepared", JSONB, nullable=False, server_default="{}"),
        Column("error", JSONB),
        CheckConstraint("status IN ('queued','running','done','failed')", name=f"ck_{name}_status"),
    )


farm_read_model_table = _read_model_table("farm_read_model", "farm")
simulation_read_model_table = _read_model_table("simulation_read_model", "simulation")

field_historical_detail_table = Table(
    "field_historical_detail",
    metadata,
    Column("field_id", Text, ForeignKey("field.id", ondelete="CASCADE"), primary_key=True),
    Column("input_revision", Integer, nullable=False),
    Column("years", JSONB, nullable=False),
)


simulation_quota_value_table = Table(
    "simulation_quota_value",
    metadata,
    Column(
        "simulation_id", Text, ForeignKey("simulation.id", ondelete="CASCADE"), primary_key=True
    ),
    Column("kystvand_id", Integer, primary_key=True),
    Column("status", Text, nullable=False, server_default="not_started"),
    Column("run_id", Text),
    Column("base_run_id", Text),
    Column("requested_by", Text),
    Column("parameters", JSONB, nullable=False, server_default="{}"),
    Column("input_revision", Integer),
    Column("queued_at", DateTime(timezone=True)),
    Column("started_at", DateTime(timezone=True)),
    Column("finished_at", DateTime(timezone=True)),
    Column("error", JSONB),
    Column("output", JSONB),
    Column("progress", JSONB),
    CheckConstraint(
        "status IN ('not_started','queued','in_progress','completed','failed')",
        name="ck_simulation_quota_value_status",
    ),
)


app_user_table = Table(
    "app_user",
    metadata,
    Column("email", Text, primary_key=True),
    Column("password_hash", Text, nullable=False),
    Column("verified_at", DateTime(timezone=True), nullable=True),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    CheckConstraint("email = lower(email)", name="ck_app_user_email_lowercase"),
)

user_field_alias_table = Table(
    "user_field_alias",
    metadata,
    Column("email", Text, ForeignKey("app_user.email", ondelete="CASCADE"), nullable=False),
    # Registry identity survives farm removal and simulation field UUID changes.
    Column("field_key", Text, nullable=False),
    Column("alias", Text, nullable=False),
    PrimaryKeyConstraint("email", "field_key"),
    CheckConstraint("length(trim(alias)) > 0", name="ck_user_field_alias_nonempty"),
)

farm_member_table = Table(
    "farm_member",
    metadata,
    Column("farm_id", Text, ForeignKey("farm.id", ondelete="CASCADE"), nullable=False),
    Column("email", Text, ForeignKey("app_user.email", ondelete="CASCADE"), nullable=False),
    Index("ix_farm_member_email", "email"),
    Column("role", Text, nullable=False, server_default="editor"),
    CheckConstraint("role IN ('editor', 'viewer')", name="ck_farm_member_role"),
    PrimaryKeyConstraint("farm_id", "email"),
)

economics_module_table = Table(
    "economics_module",
    metadata,
    Column("id", Text, primary_key=True),
    Column("name", Text, nullable=False),
    Column("overrides", JSONB, nullable=False),
    Column("revision", Integer, nullable=False, server_default="0"),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    CheckConstraint("length(trim(name)) > 0", name="ck_economics_module_name"),
)

economics_module_member_table = Table(
    "economics_module_member",
    metadata,
    Column(
        "module_id", Text, ForeignKey("economics_module.id", ondelete="CASCADE"), nullable=False
    ),
    Column("email", Text, ForeignKey("app_user.email", ondelete="CASCADE"), nullable=False),
    Column("role", Text, nullable=False, server_default="editor"),
    CheckConstraint("role IN ('editor', 'viewer')", name="ck_economics_module_member_role"),
    PrimaryKeyConstraint("module_id", "email"),
    Index("ix_economics_module_member_email", "email"),
)

saedskifte_rotation_group_table = Table(
    "saedskifte_rotation_group",
    metadata,
    Column("id", Text, primary_key=True),
    Column("name", Text, nullable=False),
    Column("driftsform", Text),
    Column("variants", JSONB, nullable=False),
    Column("revision", Integer, nullable=False, server_default="0"),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    CheckConstraint("length(trim(name)) > 0", name="ck_saedskifte_rotation_group_name"),
)

saedskifte_rotation_group_member_table = Table(
    "saedskifte_rotation_group_member",
    metadata,
    Column(
        "group_id",
        Text,
        ForeignKey("saedskifte_rotation_group.id", ondelete="CASCADE"),
        nullable=False,
    ),
    Column("email", Text, ForeignKey("app_user.email", ondelete="CASCADE"), nullable=False),
    Column("role", Text, nullable=False, server_default="editor"),
    CheckConstraint(
        "role IN ('editor', 'viewer')", name="ck_saedskifte_rotation_group_member_role"
    ),
    PrimaryKeyConstraint("group_id", "email"),
    Index("ix_saedskifte_rotation_group_member_email", "email"),
)

email_verification_token_table = Table(
    "email_verification_token",
    metadata,
    Column("id", Text, primary_key=True),
    Column("email", Text, ForeignKey("app_user.email", ondelete="CASCADE"), nullable=False),
    Column("token_hash", Text, nullable=False, unique=True),
    Column("expires_at", DateTime(timezone=True), nullable=False),
    Column("used_at", DateTime(timezone=True), nullable=True),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Index("ix_email_verification_token_email", "email"),
)

password_reset_token_table = Table(
    "password_reset_token",
    metadata,
    Column("id", Text, primary_key=True),
    Column("email", Text, ForeignKey("app_user.email", ondelete="CASCADE"), nullable=False),
    Column("token_hash", Text, nullable=False, unique=True),
    Column("expires_at", DateTime(timezone=True), nullable=False),
    Column("used_at", DateTime(timezone=True), nullable=True),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Index("ix_password_reset_token_email", "email"),
)

refresh_session_table = Table(
    "auth_refresh_session",
    metadata,
    Column("id", Text, primary_key=True),
    Column("email", Text, ForeignKey("app_user.email", ondelete="CASCADE"), nullable=False),
    Column("family_id", Text, nullable=False),
    Column("token_hash", Text, nullable=False, unique=True),
    Column("expires_at", DateTime(timezone=True), nullable=False),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("used_at", DateTime(timezone=True), nullable=True),
    Column("revoked_at", DateTime(timezone=True), nullable=True),
    Index("ix_auth_refresh_session_email", "email"),
    Index("ix_auth_refresh_session_family_id", "family_id"),
)

engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    pool_size=int(os.getenv("DB_POOL_SIZE", "10")),
    max_overflow=int(os.getenv("DB_MAX_OVERFLOW", "20")),
)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


def get_db() -> Generator[Session]:
    with SessionLocal() as session:
        yield session
