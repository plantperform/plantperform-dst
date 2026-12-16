"""Keep catchment names on the national boundaries instead of each field."""

import sqlalchemy as sa
from alembic import op

revision = "20261216_0002"
down_revision = "20261211_0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_column("registry_field", "kystvand_navn")


def downgrade() -> None:
    op.add_column("registry_field", sa.Column("kystvand_navn", sa.Text))
    op.execute("""
        UPDATE registry_field f
        SET kystvand_navn = k.kystvand_navn
        FROM kystvandopland k
        WHERE f.kystvand_id = k.kystvand_id AND k.kystvand_navn IS NOT NULL
    """)
