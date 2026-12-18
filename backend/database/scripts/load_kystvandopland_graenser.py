"""Load the kystvandopland polygons into the permanent kystvandopland table,
which the map serves as a boundary layer via /api/v0/kystvandoplande/tiles.

The source has several polygons per kystvandopland (islands, separate
shores), so they are dissolved into one multipolygon per kystvand_id.

Each opland then gets a colour class (farve_nr): oplande that touch, or lie
within about 100 m of each other across a narrow water, never share one, so
neighbours such as Randers Fjord and Hjarbæk Fjord are told apart. Greedy
colouring, largest number of neighbours first; the Danish oplande need five
classes. The frontend's Vandopland colouring of the marker keeps a copy of
the classes in frontend/src/lib/map-coloring.ts: paste them in again after a
new source file (SELECT kystvand_id, farve_nr FROM kystvandopland).

This does not touch registry_field.kystvand_id: that lookup is done by
load_kystvandoplande.py from the file of the year the registry was built.

Source: Overlay-kort/Kystvandoplande_VP3_II_2026.shp (EPSG:25832, 545
polygons, 108 kystvandoplande, columns "KystvandID" and "KystvandNa").
"""

import csv
from io import StringIO
from pathlib import Path

import geopandas as gpd
import pandas as pd
import psycopg
import shapely
from dotenv import load_dotenv
from pyogrio import read_dataframe
from shapely.geometry import MultiPolygon, Polygon

from app.data.db import DATABASE_URL

ROOT = Path(__file__).resolve().parents[1]
SHP_PATH = ROOT / "data" / "raw" / "ANGJ-data" / "Overlay-kort" / "Kystvandoplande_VP3_II_2026.shp"
TABLE = "kystvandopland"


def to_multipolygon_wkt(geometry: Polygon | MultiPolygon) -> str:
    if isinstance(geometry, Polygon):
        geometry = MultiPolygon([geometry])
    return geometry.wkt


def csv_line(row: tuple[object, ...]) -> str:
    output = StringIO()
    csv.writer(output).writerow(row)
    return output.getvalue()


def load_kystvandopland_table(dsn: str) -> None:
    frame = read_dataframe(str(SHP_PATH), columns=["KystvandID", "KystvandNa"])
    frame = gpd.GeoDataFrame(frame, geometry="geometry", crs=frame.crs)
    frame = frame[frame.geometry.notna() & frame["KystvandID"].notna()]
    frame = frame.dissolve(by="KystvandID", aggfunc={"KystvandNa": "first"}).reset_index()
    frame = frame.to_crs(4326)
    print(f"Loading {len(frame):,} kystvandoplande into {TABLE}", flush=True)

    with psycopg.connect(dsn) as connection:
        with connection.cursor() as cursor:
            cursor.execute(f"TRUNCATE {TABLE}")
            geometries = {}
            with cursor.copy(
                f"COPY {TABLE} (kystvand_id, kystvand_navn, geom) FROM STDIN WITH (FORMAT CSV)"
            ) as copy:
                for row in frame.itertuples(index=False):
                    kystvand_id = int(row.KystvandID)
                    geometries[kystvand_id] = row.geometry
                    geom_wkt = f"SRID=4326;{to_multipolygon_wkt(row.geometry)}"
                    name = None if pd.isna(row.KystvandNa) else row.KystvandNa
                    copy.write(csv_line((kystvand_id, name, geom_wkt)))
            cursor.execute(
                f"""UPDATE {TABLE}
                    SET geom = ST_Multi(ST_CollectionExtract(ST_MakeValid(geom), 3))
                    WHERE NOT ST_IsValid(geom)
                    RETURNING kystvand_id, ST_AsBinary(geom)"""
            )
            print(f"  repaired {cursor.rowcount:,} invalid geometries", flush=True)
            # Reuse the dissolved shapes, replacing only those repaired by PostGIS.
            for kystvand_id, wkb in cursor.fetchall():
                geometries[kystvand_id] = shapely.from_wkb(wkb)
            cursor.execute(f"ANALYZE {TABLE}")
            colours = colour_neighbours(geometries)
            cursor.executemany(
                f"UPDATE {TABLE} SET farve_nr = %s WHERE kystvand_id = %s",
                [(colour, kystvand_id) for kystvand_id, colour in colours.items()],
            )
            print(f"  {max(colours.values()) + 1} colours used", flush=True)
        connection.commit()


# Oplande closer than this (degrees, about 100 m north-south) count as
# neighbours, so the two shores of a narrow sound get different colours too.
NEIGHBOUR_DISTANCE_DEG = 0.001


def colour_neighbours(geometries: dict[int, Polygon | MultiPolygon]) -> dict[int, int]:
    ids = list(geometries)
    tree = shapely.STRtree(list(geometries.values()))
    first, second = tree.query(
        tree.geometries, predicate="dwithin", distance=NEIGHBOUR_DISTANCE_DEG
    )
    # Querying the tree against itself returns both directions and self-pairs.
    neighbours: dict[int, set[int]] = {k: set() for k in ids}
    for i, j in zip(first, second, strict=True):
        if i != j:
            neighbours[ids[i]].add(ids[j])

    colours: dict[int, int] = {}
    for kystvand_id in sorted(neighbours, key=lambda k: (-len(neighbours[k]), k)):
        taken = {colours[n] for n in neighbours[kystvand_id] if n in colours}
        colour = 0
        while colour in taken:
            colour += 1
        colours[kystvand_id] = colour
    return colours


def load_kystvandopland_graenser() -> None:
    if not SHP_PATH.exists():
        raise FileNotFoundError(f"Expected {SHP_PATH}")

    load_dotenv(ROOT.parent / ".env")
    dsn = DATABASE_URL.replace("postgresql+psycopg://", "postgresql://")
    load_kystvandopland_table(dsn)


if __name__ == "__main__":
    load_kystvandopland_graenser()
