"""Keep the kystvandopland polygons, so the map can draw their boundaries.

Until now the kystvandoplande were only used while loading, to give each
registry field its kystvand_id. The permanent table serves the boundaries
as their own map layer via /api/v0/kystvandoplande/tiles, and holds the
colour class of each opland, chosen so that two oplande that touch never
share one; the frontend's Vandopland colouring is built from those classes.
"""

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry

revision = "20261217_0001"
down_revision = "20261125_0001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "kystvandopland",
        sa.Column("kystvand_id", sa.Integer(), primary_key=True),
        sa.Column("kystvand_navn", sa.Text(), nullable=True),
        # Colour class for the Vandopland colouring: oplande that touch differ.
        sa.Column("farve_nr", sa.SmallInteger(), nullable=False, server_default="0"),
        sa.Column(
            "geom",
            Geometry(geometry_type="MULTIPOLYGON", srid=4326),
            nullable=False,
        ),
    )
    op.create_index("ix_kystvandopland_geom", "kystvandopland", ["geom"], postgresql_using="gist")


def downgrade():
    op.drop_index("ix_kystvandopland_geom", table_name="kystvandopland")
    op.drop_table("kystvandopland")
