"""Recalculate every farm's history on the beregningsareal, on its next load.

A mark's figures are now calculated on its markareal without its fradragsareal,
and the preparation of the history reads the fradragsareal from the registry.
A simulation gets it on its next optimization run instead, so its stored
figures stay on one area.

Revision ID: 20261218_0001
Revises: 20261217_0001
Create Date: 2026-12-18
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20261218_0001"
down_revision: str | None = "20261217_0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("UPDATE farm SET revision = revision + 1")


def downgrade() -> None:
    op.execute("UPDATE farm SET revision = revision + 1")
