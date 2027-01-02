#!/usr/bin/env python3
"""Validate a generated SnezWeather model-product catalog before publication.

The validator is intentionally local. It checks the manifest contract, frame
paths, PNG signatures, optional frame-data sidecars, duplicate forecast hours,
and the absence of raw GRIB2 files in the website-facing output directory.

The validator also checks the temporal contract: when a reviewed run declares
an issue time, every frame's valid time must agree with its forecast hour. A
viewer should never be allowed to show a frame whose colors, probe value, and
metadata describe different times.
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("assets/model-products"))
    return parser.parse_args()


def fail(errors: list[str], message: str):
    errors.append(message)


def valid_time(value) -> bool:
    if value is None:
        return True
    if not isinstance(value, str):
        return False
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return True


def parsed_time(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def valid_bbox(value) -> bool:
    return (
        isinstance(value, list)
        and len(value) == 4
        and all(isinstance(item, (int, float)) for item in value)
        and value[0] < value[2]
        and value[1] < value[3]
    )


def bbox_contains(outer, inner) -> bool:
    return (
        valid_bbox(outer)
        and valid_bbox(inner)
        and outer[0] <= inner[0]
        and outer[1] <= inner[1]
        and outer[2] >= inner[2]
        and outer[3] >= inner[3]
    )


def web_mercator_y(latitude: float) -> float:
    bounded = max(-85.05112878, min(85.05112878, latitude))
    return math.log(math.tan((math.pi / 4) + (math.radians(bounded) / 2)))


def expected_web_mercator_aspect(bbox: list[float]) -> float:
    west, south, east, north = bbox
    projected_width = math.radians(east - west)
    projected_height = web_mercator_y(north) - web_mercator_y(south)
    return projected_height / projected_width


def png_dimensions(path: Path):
    try:
        header = path.read_bytes()[:24]
    except OSError:
        return None
    if len(header) < 24 or header[:8] != b"\x89PNG\r\n\x1a\n" or header[12:16] != b"IHDR":
        return None
    return struct.unpack(">II", header[16:24])


def safe_asset_path(root: Path, value: str):
    if not isinstance(value, str) or not value:
        return None
    path = (root / value).resolve()
    try:
        path.relative_to(root)
    except ValueError:
        return None
    return path


def validate_frame_data(root: Path, source: str, errors: list[str], context: str):
    path = safe_asset_path(root, source)
    if path is None:
        fail(errors, f"{context}: frame data escapes product root: {source}")
        return
    if not path.is_file():
        fail(errors, f"{context}: missing frame data {source}")
        return
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        fail(errors, f"{context}: could not read frame data {source}: {exc}")
        return
    if not isinstance(payload, dict) or payload.get("kind") != "model-frame-data":
        fail(errors, f"{context}: invalid frame data kind: {source}")
        return
    try:
        schema = float(payload.get("schema", 0) or 0)
    except (TypeError, ValueError):
        schema = 0
    if schema < 1:
        fail(errors, f"{context}: frame data schema must be 1 or newer: {source}")
    if payload.get("projection") != "EPSG:4326":
        fail(errors, f"{context}: frame data must use EPSG:4326 coordinates: {source}")
    if not valid_bbox(payload.get("bounds")):
        fail(errors, f"{context}: frame data has invalid bounds: {source}")
    fields = payload.get("fields")
    if not isinstance(fields, dict):
        fail(errors, f"{context}: frame data fields must be an object: {source}")
        return
    scalar = fields.get("scalarGrid")
    contour_grids = fields.get("contourGrids", [])
    if contour_grids is None:
        contour_grids = []
    if not isinstance(contour_grids, list):
        fail(errors, f"{context}: contourGrids must be an array: {source}")
        contour_grids = []

    grids = ([scalar] if scalar is not None else []) + contour_grids
    for grid_index, grid in enumerate(grids):
        grid_context = f"{context}: grid {grid_index}"
        if not isinstance(grid, dict):
            fail(errors, f"{grid_context} must be an object: {source}")
            continue
        rows = grid.get("rows")
        columns = grid.get("columns")
        latitudes = grid.get("latitudes")
        longitudes = grid.get("longitudes")
        values = grid.get("values")
        if (
            not isinstance(rows, int) or rows < 1
            or not isinstance(columns, int) or columns < 1
            or not isinstance(latitudes, list) or len(latitudes) != rows
            or not isinstance(longitudes, list) or len(longitudes) != columns
            or not isinstance(values, list) or len(values) != rows * columns
        ):
            fail(errors, f"{grid_context} dimensions do not match arrays: {source}")
        elif any(
            value is not None and not isinstance(value, (int, float))
            for value in values
        ):
            fail(errors, f"{grid_context} values must be numeric or null: {source}")
        if grid.get("contourInterval") is not None and not isinstance(grid.get("contourInterval"), (int, float)):
            fail(errors, f"{grid_context} contourInterval must be numeric: {source}")
    wind = fields.get("wind")
    if wind is None:
        return
    if not isinstance(wind, dict) or not isinstance(wind.get("vectors"), list) or not wind["vectors"]:
        fail(errors, f"{context}: wind field must contain a non-empty vectors list: {source}")
        return
    for vector in wind["vectors"]:
        if not isinstance(vector, dict) or any(
            not isinstance(vector.get(key), (int, float))
            for key in ("lon", "lat", "u", "v")
        ):
            fail(errors, f"{context}: wind vectors must contain numeric lon/lat/u/v: {source}")
            break


def main() -> int:
    args = parse_args()
    root = args.root.resolve()
    manifest_path = root / "manifest.json"
    errors: list[str] = []

    if not manifest_path.is_file():
        fail(errors, f"Missing manifest: {manifest_path}")
    else:
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            fail(errors, f"Could not read manifest: {exc}")
            manifest = {}

        try:
            schema = float(manifest.get("schema", 0) or 0)
        except (TypeError, ValueError):
            schema = 0
        if schema < 2:
            fail(errors, "Manifest schema must be 2 or newer.")
        if manifest.get("crs") != "EPSG:4326":
            fail(errors, "Manifest geographic CRS must be EPSG:4326.")
        if manifest.get("renderProjection") != "EPSG:3857":
            fail(errors, "Manifest renderProjection must be EPSG:3857.")
        if manifest.get("projection") not in {"WebMercator", "EPSG:3857"}:
            fail(errors, "Manifest projection must declare WebMercator.")
        boundary_asset = manifest.get("boundaryAsset")
        if boundary_asset:
            if not isinstance(boundary_asset, str) or not boundary_asset:
                fail(errors, "Manifest boundaryAsset must be a non-empty relative path.")
            else:
                boundary_path = (root / boundary_asset).resolve()
                try:
                    boundary_path.relative_to(root)
                except ValueError:
                    fail(errors, f"Boundary asset escapes product root: {boundary_asset}")
                else:
                    try:
                        boundary = json.loads(boundary_path.read_text(encoding="utf-8"))
                        features = boundary.get("features") if isinstance(boundary, dict) else None
                        if boundary.get("type") != "FeatureCollection" or not isinstance(features, list) or not features:
                            fail(errors, f"Boundary asset is not a non-empty GeoJSON FeatureCollection: {boundary_asset}")
                        elif any(
                            not isinstance(feature, dict)
                            or feature.get("geometry", {}).get("type") not in {"LineString", "MultiLineString"}
                            for feature in features
                        ):
                            fail(errors, f"Boundary asset contains non-line geometry: {boundary_asset}")
                    except (OSError, json.JSONDecodeError, AttributeError, TypeError) as exc:
                        fail(errors, f"Could not read boundary asset {boundary_asset}: {exc}")
        runs = manifest.get("runs")
        if not isinstance(runs, list) or not runs:
            fail(errors, "Manifest must contain at least one run.")
        else:
            run_ids = [run.get("id") for run in runs]
            if len(run_ids) != len(set(run_ids)):
                fail(errors, "Manifest contains duplicate run IDs.")

            for run in runs:
                run_id = run.get("id", "<unnamed run>")
                issue_time = parsed_time(run.get("issueTime"))
                if run.get("issueTime") is not None and issue_time is None:
                    fail(errors, f"{run_id}: invalid issueTime {run.get('issueTime')!r}.")
                products = run.get("products")
                if not isinstance(products, list) or not products:
                    fail(errors, f"{run_id}: no products published.")
                    continue
                product_ids = [product.get("id") for product in products]
                if len(product_ids) != len(set(product_ids)):
                    fail(errors, f"{run_id}: duplicate product IDs.")
                if not valid_bbox(run.get("bounds")):
                    fail(errors, f"{run_id}: invalid geographic bounds.")
                if run.get("crs") != "EPSG:4326":
                    fail(errors, f"{run_id}: geographic CRS must be EPSG:4326.")
                if run.get("renderProjection") != "EPSG:3857":
                    fail(errors, f"{run_id}: renderProjection must be EPSG:3857.")
                if run.get("projection") not in {"WebMercator", "EPSG:3857"}:
                    fail(errors, f"{run_id}: projection must declare WebMercator.")
                for product in products:
                    product_id = product.get("id", "<unnamed product>")
                    frames = product.get("frames")
                    if not isinstance(frames, list) or not frames:
                        fail(errors, f"{run_id}/{product_id}: no frames published.")
                        continue
                    hours = []
                    valid_times = []
                    for frame in frames:
                        hour = frame.get("forecastHour")
                        source = frame.get("src")
                        if not isinstance(hour, (int, float)):
                            fail(errors, f"{run_id}/{product_id}: invalid forecast hour {hour!r}.")
                        else:
                            hours.append(int(hour))
                        if not valid_time(frame.get("validTime")):
                            fail(errors, f"{run_id}/{product_id}: invalid validTime {frame.get('validTime')!r}.")
                        frame_time = parsed_time(frame.get("validTime"))
                        if frame_time is not None:
                            valid_times.append(frame_time)
                        if issue_time is not None and frame_time is not None and isinstance(hour, (int, float)):
                            expected = issue_time + timedelta(hours=int(hour))
                            if abs((frame_time - expected).total_seconds()) > 60:
                                fail(errors, f"{run_id}/{product_id}: validTime does not match issueTime + forecastHour for +{int(hour)}h.")
                        if not valid_bbox(frame.get("bbox")):
                            fail(errors, f"{run_id}/{product_id}: invalid frame bounds.")
                        elif not bbox_contains(run.get("bounds"), frame.get("bbox")):
                            fail(errors, f"{run_id}/{product_id}: frame bounds fall outside run bounds.")
                        if not isinstance(source, str) or not source:
                            fail(errors, f"{run_id}/{product_id}: frame is missing src.")
                            continue
                        frame_path = (root / source).resolve()
                        try:
                            frame_path.relative_to(root)
                        except ValueError:
                            fail(errors, f"{run_id}/{product_id}: frame escapes product root: {source}")
                            continue
                        if not frame_path.is_file():
                            fail(errors, f"{run_id}/{product_id}: missing frame {source}")
                            continue
                        try:
                            signature = frame_path.read_bytes()[:8]
                        except OSError as exc:
                            fail(errors, f"{run_id}/{product_id}: could not read {source}: {exc}")
                            continue
                        if signature != b"\x89PNG\r\n\x1a\n":
                            fail(errors, f"{run_id}/{product_id}: frame is not a PNG: {source}")
                        dimensions = png_dimensions(frame_path)
                        if dimensions and valid_bbox(frame.get("bbox")):
                            width, height = dimensions
                            actual_aspect = height / width if width else 0
                            expected_aspect = expected_web_mercator_aspect(frame["bbox"])
                            if expected_aspect <= 0 or abs((actual_aspect / expected_aspect) - 1) > 0.02:
                                fail(errors, f"{run_id}/{product_id}: {source} aspect ratio is not a Web Mercator render for its bbox.")
                        for data_key in ("data", "scalarData"):
                            data_source = frame.get(data_key)
                            if data_source is not None:
                                validate_frame_data(root, data_source, errors, f"{run_id}/{product_id}/{data_key}")
                    if len(hours) != len(set(hours)):
                        fail(errors, f"{run_id}/{product_id}: duplicate forecast hours.")
                    if hours and hours != sorted(hours):
                        fail(errors, f"{run_id}/{product_id}: forecast hours are not sorted.")
                    if valid_times and valid_times != sorted(valid_times):
                        fail(errors, f"{run_id}/{product_id}: valid times are not monotonic.")

    raw_files = [path for path in root.rglob("*") if path.is_file() and ".grib" in path.name.lower()]
    if raw_files:
        fail(errors, "Raw GRIB2 files must not be published under assets/model-products: "
             + ", ".join(str(path.relative_to(root)) for path in raw_files))

    if errors:
        print("Scientific product validation failed:")
        for error in errors:
            print(f"- {error}")
        return 1

    run_count = len(manifest.get("runs", []))
    frame_count = sum(
        len(product.get("frames", []))
        for run in manifest.get("runs", [])
        for product in run.get("products", [])
    )
    print(f"Scientific product validation passed: {run_count} run(s), {frame_count} frame(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
