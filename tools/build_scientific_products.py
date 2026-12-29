#!/usr/bin/env python3
"""Render reviewable scientific model products from a local GRIB2 file.

This is intentionally a local, read-only build step. It does not download,
upload, publish, or modify production data. Install the scientific Python
stack separately, then point this command at a locally downloaded NOAA/NCEP
GRIB2 file or a file produced by a research workflow.

Example:
    python3 tools/build_scientific_products.py \
      --input /path/to/gfs.t12z.pgrb2.0p25.f006.grib2 \
      --output assets/model-products

The generated manifest is designed for a future static viewer build. The
browser Model Lab currently uses its live regular-grid path; this pipeline is
the Level-1/Level-2 bridge for authoritative GRIB-derived products.
"""

from __future__ import annotations

import argparse
import json
import math
from datetime import datetime, timezone
from pathlib import Path


PRODUCTS = {
    "850-temperature": {
        "title": "850-hPa temperature, heights, and wind",
        "level": 850,
        "fill": "temperature",
    },
    "500-height": {
        "title": "500-hPa heights and wind",
        "level": 500,
        "fill": "height",
    },
    "surface-pressure": {
        "title": "Mean sea-level pressure and precipitation",
        "level": None,
        "fill": "pressure",
    },
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path, help="Local GRIB2 file")
    parser.add_argument("--output", required=True, type=Path, help="Local product directory")
    parser.add_argument("--model", default="GFS", help="Model label stored in the manifest")
    parser.add_argument("--cycle", default="", help="Optional model cycle label, e.g. 2026-12-29 12Z")
    return parser.parse_args()


def require_scientific_stack():
    try:
        import matplotlib.pyplot as plt
        import numpy as np
        import xarray as xr
    except ImportError as exc:
        raise SystemExit(
            "Missing scientific dependency: %s. Install cfgrib/ecCodes, xarray, "
            "Matplotlib, Cartopy, and MetPy in a separate local environment before running this script."
            % exc.name
        ) from exc
    try:
        import cartopy.crs as ccrs
        import cartopy.feature as cfeature
    except ImportError as exc:
        raise SystemExit("Cartopy is required for geographic products: %s" % exc.name) from exc
    return plt, np, xr, ccrs, cfeature


def open_grib(xr, path: Path):
    try:
        return xr.open_dataset(path, engine="cfgrib", backend_kwargs={"indexpath": ""})
    except Exception as exc:  # cfgrib raises several backend-specific exception types.
        raise SystemExit(
            f"Could not open {path} with cfgrib. Confirm that the file is GRIB2 and that ecCodes is installed.\n{exc}"
        ) from exc


def find_var(dataset, names: tuple[str, ...]):
    lowered = {name.lower() for name in names}
    for key, variable in dataset.data_vars.items():
        key_lower = key.lower()
        short_name = str(variable.attrs.get("GRIB_shortName", "")).lower()
        if key_lower in lowered or short_name in lowered:
            return variable
    return None


def pressure_slice(variable, level: int | None):
    if level is None or variable is None:
        return variable
    for coordinate in ("isobaricInhPa", "isobaricInPa"):
        if coordinate in variable.coords:
            target = level if coordinate.endswith("hPa") else level * 100
            return variable.sel({coordinate: target}, method="nearest")
    return variable


def coordinate(dataset, names: tuple[str, ...]):
    for name in names:
        if name in dataset.coords:
            return dataset[name]
    raise ValueError(f"No coordinate found for {names}")


def to_2d(variable, np):
    values = np.asarray(variable.squeeze())
    while values.ndim > 2:
        values = values[0]
    if values.ndim != 2:
        raise ValueError(f"Expected a two-dimensional field, got shape {values.shape}")
    return values


def add_map_context(ax, cfeature):
    ax.add_feature(cfeature.COASTLINE.with_scale("50m"), linewidth=.65, edgecolor="#1b2b3e")
    ax.add_feature(cfeature.STATES.with_scale("50m"), linewidth=.45, edgecolor="#1b2b3e")
    ax.add_feature(cfeature.BORDERS.with_scale("50m"), linewidth=.45, edgecolor="#1b2b3e")
    ax.gridlines(draw_labels=True, linewidth=.35, color="#6b879a", alpha=.45, linestyle="--")


def render_product(dataset, product_id, output_path, title, plt, np, ccrs, cfeature):
    config = PRODUCTS[product_id]
    lat = coordinate(dataset, ("latitude", "lat"))
    lon = coordinate(dataset, ("longitude", "lon"))
    projection = ccrs.PlateCarree()
    fig = plt.figure(figsize=(11, 7), facecolor="#f2f5f7")
    ax = plt.axes(projection=projection)
    ax.set_title(title, loc="left", fontsize=15, fontweight="bold", color="#101c2b")
    add_map_context(ax, cfeature)

    if product_id == "surface-pressure":
        pressure = find_var(dataset, ("prmsl", "mslet", "pressure_msl", "mslma"))
        precipitation = find_var(dataset, ("tp", "apcp", "precipitation"))
        if pressure is None:
            raise ValueError("The GRIB file does not contain a mean sea-level pressure field.")
        pressure_values = to_2d(pressure, np) / 100
        filled = ax.contourf(lon, lat, pressure_values, levels=18, cmap="viridis", alpha=.88, transform=projection)
        contours = ax.contour(lon, lat, pressure_values, levels=12, colors="#102337", linewidths=.8, transform=projection)
        ax.clabel(contours, inline=True, fontsize=7, fmt="%d")
        colorbar = fig.colorbar(filled, ax=ax, pad=.03, shrink=.82)
        colorbar.set_label("Mean sea-level pressure (hPa)")
        if precipitation is not None:
            precip_values = to_2d(precipitation, np)
            ax.contour(lon, lat, precip_values, levels=5, colors="#f2f5f7", linewidths=.7, transform=projection)
    else:
        temperature = find_var(dataset, ("t", "tmp"))
        height = find_var(dataset, ("gh", "hgt", "geopotential_height"))
        u_wind = find_var(dataset, ("u", "ugrd"))
        v_wind = find_var(dataset, ("v", "vgrd"))
        level = config["level"]
        temperature = pressure_slice(temperature, level)
        height = pressure_slice(height, level)
        u_wind = pressure_slice(u_wind, level)
        v_wind = pressure_slice(v_wind, level)
        if config["fill"] == "temperature":
            if temperature is None:
                raise ValueError(f"The GRIB file does not contain temperature at {level} hPa.")
            values = (to_2d(temperature, np) - 273.15) * 9 / 5 + 32
            filled = ax.contourf(lon, lat, values, levels=21, cmap="coolwarm", transform=projection)
            colorbar = fig.colorbar(filled, ax=ax, pad=.03, shrink=.82)
            colorbar.set_label(f"Temperature at {level} hPa (°F)")
        else:
            if height is None:
                raise ValueError(f"The GRIB file does not contain geopotential height at {level} hPa.")
            values = to_2d(height, np)
            filled = ax.contourf(lon, lat, values, levels=21, cmap="PuBuGn", transform=projection)
            colorbar = fig.colorbar(filled, ax=ax, pad=.03, shrink=.82)
            colorbar.set_label(f"Geopotential height at {level} hPa (m)")
        if height is not None:
            height_values = to_2d(height, np)
            contours = ax.contour(lon, lat, height_values, levels=12, colors="#101c2b", linewidths=.75, transform=projection)
            ax.clabel(contours, inline=True, fontsize=7, fmt="%d")
        if u_wind is not None and v_wind is not None:
            u_values = to_2d(u_wind, np)
            v_values = to_2d(v_wind, np)
            stride = max(1, min(u_values.shape) // 22)
            ax.barbs(lon.values[::stride], lat.values[::stride], u_values[::stride, ::stride], v_values[::stride, ::stride],
                     length=5.5, linewidth=.45, color="#101c2b", transform=projection)

    fig.text(.01, .01, "SnezWeather scientific product · local GRIB2 render · values are model output, not observations", fontsize=8, color="#435565")
    fig.savefig(output_path, dpi=160, bbox_inches="tight")
    plt.close(fig)


def main():
    args = parse_args()
    if not args.input.exists():
        raise SystemExit(f"Input file does not exist: {args.input}")
    plt, np, xr, ccrs, cfeature = require_scientific_stack()
    args.output.mkdir(parents=True, exist_ok=True)
    dataset = open_grib(xr, args.input)
    manifest = {
        "schema": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "model": args.model,
        "cycle": args.cycle,
        "sourceFile": args.input.name,
        "products": [],
    }
    for product_id in PRODUCTS:
        filename = f"{product_id}.png"
        output_path = args.output / filename
        render_product(dataset, product_id, output_path, PRODUCTS[product_id]["title"], plt, np, ccrs, cfeature)
        manifest["products"].append({
            "id": product_id,
            "title": PRODUCTS[product_id]["title"],
            "src": filename,
            "validTime": str(dataset.attrs.get("time", "")),
            "source": "Local NOAA/NCEP GRIB2 input",
        })
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(manifest['products'])} scientific products to {args.output}")


if __name__ == "__main__":
    main()
