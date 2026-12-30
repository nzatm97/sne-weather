#!/usr/bin/env python3
"""Build WGS84 boundary linework shared by Cartopy and the MapLibre viewer."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

from shapely.geometry import mapping


def _line_geometry(geometry):
    if geometry is None or geometry.is_empty:
        return None
    geometry_type = geometry.geom_type
    if geometry_type in {"Polygon", "MultiPolygon"}:
        geometry = geometry.boundary
        geometry_type = geometry.geom_type
    if geometry_type in {"LineString", "MultiLineString"}:
        return mapping(geometry)
    if geometry_type == "GeometryCollection":
        parts = []
        for part in geometry.geoms:
            converted = _line_geometry(part)
            if not converted:
                continue
            if converted["type"] == "LineString":
                parts.append(converted["coordinates"])
            elif converted["type"] == "MultiLineString":
                parts.extend(converted["coordinates"])
        if parts:
            return {"type": "MultiLineString", "coordinates": parts}
    return None


def build_cartopy_boundaries(cfeature):
    """Return Cartopy/Natural Earth coast, state, and border lines in WGS84."""
    sources = (
        ("coastline", cfeature.COASTLINE.with_scale("50m")),
        ("state", cfeature.STATES.with_scale("50m")),
        ("border", cfeature.BORDERS.with_scale("50m")),
    )
    features = []
    for kind, source in sources:
        for geometry in source.geometries():
            line = _line_geometry(geometry)
            if line:
                features.append({
                    "type": "Feature",
                    "properties": {"kind": kind},
                    "geometry": line,
                })
    return {
        "type": "FeatureCollection",
        "name": "snezweather-cartopy-boundaries",
        "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:OGC:1.3:CRS84"}},
        "features": features,
    }


def write_cartopy_boundaries(output_path: Path, cfeature) -> None:
    """Write the boundary asset atomically."""
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = build_cartopy_boundaries(cfeature)
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=output_path.parent,
            prefix=f".{output_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            temporary_path = Path(handle.name)
            json.dump(payload, handle, separators=(",", ":"))
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary_path, output_path)
    finally:
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()

