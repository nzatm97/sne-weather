#!/usr/bin/env python3
"""Reproject existing Plate Carrée model PNGs for the Web Mercator map shell.

This migration is for the checked-in catalog created before the scientific
renderer adopted EPSG:3857. It changes only the image row spacing; it does not
interpolate or smooth the model field. New catalogs should be generated with
``build_scientific_products.py``, which now renders directly in Web Mercator.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("assets/model-products"))
    return parser.parse_args()


def mercator_y(latitude: float) -> float:
    radians = math.radians(max(-85.05112878, min(85.05112878, latitude)))
    return math.log(math.tan((math.pi / 4) + (radians / 2)))


def reproject_rows(image: Image.Image, bounds: list[float]) -> Image.Image:
    _, south, _, north = (float(value) for value in bounds)
    _, height = image.size
    north_y = mercator_y(north)
    south_y = mercator_y(south)
    output_fraction = np.linspace(0, 1, max(1, height))
    projected_y = north_y + ((south_y - north_y) * output_fraction)
    latitude = np.degrees(2 * np.arctan(np.exp(projected_y)) - (math.pi / 2))
    source_fraction = (north - latitude) / (north - south)
    source_rows = np.clip(np.rint(source_fraction * (height - 1)), 0, height - 1).astype(int)
    pixels = np.asarray(image, dtype=np.uint8)
    return Image.fromarray(pixels[source_rows, :, :])


def replace_image(path: Path, bounds: list[float]) -> None:
    with Image.open(path) as source:
        converted = reproject_rows(source.convert("RGBA"), bounds)
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            suffix=".png", dir=path.parent, prefix=f".{path.stem}-", delete=False
        ) as handle:
            temporary_path = Path(handle.name)
        converted.save(temporary_path, format="PNG", optimize=True)
        os.replace(temporary_path, path)
    finally:
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()


def main() -> int:
    args = parse_args()
    root = args.root.resolve()
    manifest_path = root / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    bounds = manifest.get("bounds")
    if not isinstance(bounds, list) or len(bounds) != 4:
        raise SystemExit("manifest.json is missing valid geographic bounds")

    paths: list[Path] = []
    for run in manifest.get("runs", []):
        run["crs"] = "EPSG:4326"
        run["projection"] = "WebMercator"
        run["renderProjection"] = "EPSG:3857"
        for product in run.get("products", []):
            for frame in product.get("frames", []):
                frame["crs"] = "EPSG:4326"
                frame["projection"] = "WebMercator"
                frame["renderProjection"] = "EPSG:3857"
                frame_path = (root / frame["src"]).resolve()
                frame_path.relative_to(root)
                paths.append(frame_path)

    manifest["crs"] = "EPSG:4326"
    manifest["projection"] = "WebMercator"
    manifest["renderProjection"] = "EPSG:3857"
    for path in paths:
        replace_image(path, bounds)
    temporary_manifest = manifest_path.with_suffix(".json.tmp")
    temporary_manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary_manifest, manifest_path)
    print(f"Reprojected {len(paths)} frame(s) to Web Mercator: {root}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
