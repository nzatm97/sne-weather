#!/usr/bin/env python3
"""Repair published scientific PNG normalization from native scalar sidecars.

This is a recovery utility for artifact runs whose PNGs were created before
the fixed display ranges were added to build_scientific_products.py. It uses
the already-published native-grid scalar values, preserves the existing
Cartopy/Web-Mercator image geometry, and atomically replaces only the selected
product PNGs. Future runs should continue to be built from the original GRIB2
inputs with build_scientific_products.py.
"""

from __future__ import annotations

import argparse
import json
import os
import tempfile
from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
import numpy as np
import cartopy.crs as ccrs


MODEL_BOUNDS = {
    "west": -124.848974,
    "south": 24.396308,
    "east": -66.885444,
    "north": 49.384358,
}

PRODUCT_DISPLAY = {
    "temperature": (-10, 80, "snezweather-temperature"),
    "temperature850hPa": (-10, 80, "snezweather-temperature"),
    "height500hPa": (4800, 6000, "PuBuGn"),
    "pressureMsl": (980, 1045, "viridis"),
    "humidity700hPa": (0, 100, "BrBG"),
    "windSpeed300hPa": (0, 180, "magma"),
}

TEMPERATURE_COLOR_STOPS = [
    (-10, "#7b1fa2"),
    (0, "#3949ab"),
    (10, "#1976d2"),
    (20, "#22a7d6"),
    (30, "#a7dce8"),
    (32, "#f4f5f1"),
    (40, "#b7d87a"),
    (50, "#f4d35e"),
    (60, "#f29f3d"),
    (70, "#e4572e"),
    (80, "#b71c1c"),
]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-dir", required=True, type=Path)
    parser.add_argument("--product", default="temperature", choices=sorted(PRODUCT_DISPLAY))
    return parser.parse_args()


def scalar_values(path: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    grid = payload["fields"]["scalarGrid"]
    rows = int(grid["rows"])
    columns = int(grid["columns"])
    latitudes = np.asarray(grid["latitudes"], dtype=float)
    longitudes = np.asarray(grid["longitudes"], dtype=float)
    values = np.asarray(grid["values"], dtype=float).reshape(rows, columns)
    values = values * float(grid.get("scale", 1)) + float(grid.get("offset", 0))
    missing = float(grid.get("missingValue", -32768))
    values = np.ma.masked_where(~np.isfinite(values) | (values == missing), values)
    return latitudes, longitudes, values


def projected_aspect() -> float:
    data_crs = ccrs.PlateCarree()
    render_crs = ccrs.epsg(3857)
    corners = render_crs.transform_points(
        data_crs,
        np.asarray([MODEL_BOUNDS["west"], MODEL_BOUNDS["east"]]),
        np.asarray([MODEL_BOUNDS["south"], MODEL_BOUNDS["north"]]),
    )
    width = abs(corners[1, 0] - corners[0, 0])
    height = abs(corners[1, 1] - corners[0, 1])
    return height / width


def render_frame(scalar_path: Path, output_path: Path, product_id: str) -> None:
    latitudes, longitudes, values = scalar_values(scalar_path)
    low, high, cmap_name = PRODUCT_DISPLAY[product_id]
    if cmap_name == "snezweather-temperature":
        from matplotlib.colors import LinearSegmentedColormap

        positions = [(value - low) / (high - low) for value, _ in TEMPERATURE_COLOR_STOPS]
        cmap = LinearSegmentedColormap.from_list(
            "snezweather-temperature",
            list(zip(positions, [color for _, color in TEMPERATURE_COLOR_STOPS])),
            N=256,
        )
    else:
        cmap = cmap_name
    data_crs = ccrs.PlateCarree()
    render_crs = ccrs.epsg(3857)
    figure = plt.figure(figsize=(12, 12 * projected_aspect()), facecolor="none")
    try:
        axis = plt.axes(projection=render_crs)
        axis.set_facecolor("none")
        axis.set_extent(
            [MODEL_BOUNDS["west"], MODEL_BOUNDS["east"], MODEL_BOUNDS["south"], MODEL_BOUNDS["north"]],
            crs=data_crs,
        )
        axis.contourf(
            longitudes,
            latitudes,
            values,
            levels=np.linspace(low, high, 101),
            cmap=cmap,
            alpha=.9,
            extend="both",
            transform=data_crs,
        )
        figure.subplots_adjust(left=0, right=1, bottom=0, top=1)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            dir=output_path.parent,
            prefix=f".{output_path.name}.",
            suffix=".png",
            delete=False,
        ) as handle:
            temporary_path = Path(handle.name)
        try:
            figure.savefig(temporary_path, dpi=160, transparent=True, bbox_inches=None, pad_inches=0)
            os.replace(temporary_path, output_path)
        finally:
            temporary_path.unlink(missing_ok=True)
    finally:
        plt.close(figure)


def main() -> None:
    args = parse_args()
    if not args.run_dir.is_dir():
        raise SystemExit(f"Run directory does not exist: {args.run_dir}")
    for scalar_path in sorted(args.run_dir.glob(f"{args.product}-f*-scalar.json")):
        output_path = scalar_path.with_name(scalar_path.name.replace("-scalar.json", ".png"))
        render_frame(scalar_path, output_path, args.product)
        print(f"Rebuilt {output_path}")


if __name__ == "__main__":
    main()
