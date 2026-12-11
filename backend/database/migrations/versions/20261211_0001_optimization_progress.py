"""Store the best solution found by the active optimization attempt."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "20261211_0001"
down_revision = "20261217_0001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("simulation_result", sa.Column("progress", JSONB()))


def downgrade():
    op.drop_column("simulation_result", "progress")
