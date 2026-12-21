"""Add the crop table's normal harvest month to afgroede.

The months are filled in here, so that an existing database needs no reload of
the crop table. They are the "Høstmåned" column of Afgroedetabel2027_master.csv
on 2026-12-21; a later `pixi run load-afgroeder` replaces them with the sheet's.
On an empty table nothing is updated, and the loader fills the column.

Revision ID: 20261218_0001
Revises: 20261216_0002
Create Date: 2026-12-18
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261218_0001"
down_revision: str | None = "20261216_0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The afgrødekoder harvested in each month, 0 for those that are not harvested.
# Codes left out have no month in the sheet and stay NULL.
# fmt: off
AFGROEDEKODER_BY_HOESTMAANED: dict[int, tuple[int, ...]] = {
    0: (
        310, 324, 342, 345, 920, 921, 922, 950, 951, 952, 953, 954, 995, 996, 997,
    ),
    1: (
        654,
    ),
    4: (
        542, 564,
    ),
    5: (
        236, 237, 252, 254, 255, 256, 257, 259, 260, 261, 262, 263, 264, 266, 267, 269, 270,
        271, 273, 274, 276, 277, 278, 279, 299, 311, 312, 327, 328, 362, 363, 479, 543, 666,
        667, 668, 900, 975, 988, 989, 990, 991, 992, 993, 994,
    ),
    6: (
        122, 123, 124, 125, 127, 157, 162, 170, 171, 172, 173, 235, 247, 250, 251, 268, 272,
        284, 285, 286, 287, 305, 306, 316, 317, 318, 319, 321, 322, 326, 420, 427, 486, 488,
        512, 513, 567, 656, 701, 702, 703, 704, 705, 706, 707, 708, 709, 710, 711, 907, 943,
        944, 945, 946, 960, 961, 962, 963, 964, 965, 966, 968, 970, 998, 999,
    ),
    7: (
        10, 35, 54, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114,
        115, 116, 117, 118, 120, 121, 151, 152, 210, 211, 212, 213, 214, 217, 220, 222, 223,
        224, 225, 230, 234, 514, 515, 516, 518, 519, 520, 521, 526, 540, 541, 583, 597, 598,
        651, 652, 653,
    ),
    8: (
        1, 2, 3, 4, 6, 7, 8, 9, 11, 13, 14, 15, 16, 17, 18, 22, 26, 30, 32, 36, 42, 51, 52,
        55, 56, 57, 70, 71, 72, 126, 161, 174, 180, 182, 215, 221, 361, 400, 424, 426, 429,
        431, 434, 440, 449, 482, 483, 484, 485, 487, 489, 492, 493, 495, 502, 505, 517, 522,
        523, 524, 525, 532, 533, 563, 581, 582, 585, 650, 655, 657, 658, 662, 663, 665,
    ),
    9: (
        5, 19, 21, 23, 24, 27, 31, 40, 41, 58, 149, 150, 154, 155, 156, 160, 216, 218, 280,
        281, 282, 283, 401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413, 415,
        416, 422, 423, 425, 430, 432, 435, 448, 450, 490, 491, 496, 497, 499, 501, 503, 504,
        506, 507, 508, 509, 510, 527, 528, 529, 530, 531, 534, 535, 536, 537, 538, 539, 544,
        545, 547, 548, 551, 552, 553, 565, 566, 570, 575, 576, 577, 578, 580, 586, 587, 589,
        590, 591, 592, 593, 594, 596, 659, 660, 661, 664, 903,
    ),
    10: (
        25, 53, 417, 418, 421, 428, 494, 579,
    ),
}
# fmt: on


def upgrade() -> None:
    op.add_column("afgroede", sa.Column("hoestmaaned", sa.SmallInteger(), nullable=True))
    afgroede = sa.table(
        "afgroede",
        sa.column("afgroedekode", sa.Integer),
        sa.column("hoestmaaned", sa.SmallInteger),
    )
    for hoestmaaned, koder in AFGROEDEKODER_BY_HOESTMAANED.items():
        op.execute(
            afgroede.update()
            .where(afgroede.c.afgroedekode.in_(koder))
            .values(hoestmaaned=hoestmaaned)
        )


def downgrade() -> None:
    op.drop_column("afgroede", "hoestmaaned")
