from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.data.db import kystvandopland_table


def get_kystvandopland_names(db: Session) -> dict[int, str | None]:
    columns = kystvandopland_table.c
    return dict(db.execute(select(columns.kystvand_id, columns.kystvand_navn)).tuples().all())


def get_kystvandopland_tile(db: Session, z: int, x: int, y: int) -> bytes:
    """Return the kystvandopland boundaries that touch one web-mercator tile.

    The polygons are clipped to the tile and simplified to its resolution
    before the projection: the source has 600,000 vertices of coastline,
    far finer than a pixel at country view, and the layer is only drawn as an
    outline. Simplifying first makes a country-view tile four times faster.
    """
    query = """
        WITH bounds AS (
            SELECT
                ST_TileEnvelope(:z, :x, :y) AS geom_3857,
                ST_Transform(ST_TileEnvelope(:z, :x, :y), 4326) AS geom_4326,
                (ST_XMax(ST_TileEnvelope(:z, :x, :y))
                    - ST_XMin(ST_TileEnvelope(:z, :x, :y))) / 4096 AS resolution_m
        ), mvtgeom AS (
            SELECT
                k.kystvand_id,
                ST_AsMVTGeom(
                    ST_Transform(
                        ST_Simplify(
                            ST_ClipByBox2D(k.geom, ST_Expand(bounds.geom_4326, 0.05)),
                            bounds.resolution_m / 111320.0
                        ),
                        3857
                    ),
                    bounds.geom_3857, 4096, 256, true
                ) AS geom
            FROM kystvandopland AS k, bounds
            WHERE k.geom && bounds.geom_4326
              AND ST_Intersects(k.geom, bounds.geom_4326)
        )
        SELECT ST_AsMVT(mvtgeom, 'kystvandoplande', 4096, 'geom') AS tile
        FROM mvtgeom
        WHERE geom IS NOT NULL
    """
    row = db.execute(text(query), {"z": z, "x": x, "y": y}).first()
    return bytes(row.tile) if row is not None and row.tile is not None else b""
