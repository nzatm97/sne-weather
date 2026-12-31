#!/usr/bin/env python3
"""Build reviewable, georeferenced model frames from local GRIB2 files.

This is intentionally a local build step. It does not download, upload,
publish, or modify production data. Point it at a locally available
NOAA/NCEP GRIB2 file or directory of forecast-hour files after installing the
scientific Python stack separately.

Examples:
    # One forecast hour
    python3 tools/build_scientific_products.py \
      --input /path/to/gfs.t12z.pgrb2.0p25.f006.grib2 \
      --output assets/model-products \
      --model-id gfs --cycle "2026-12-29 12Z"

    # A directory containing f000, f003, f006, ... files from one cycle
    python3 tools/build_scientific_products.py \
      --input /path/to/gfs-cycle/ \
      --output assets/model-products \
      --model-id gfs --cycle "2026-12-29 12Z"

The output is a schema-2 manifest plus transparent Lower 48 PNG frames and
optional per-frame data sidecars. The
recommended mode keeps scientific fields separate from geography: Cartopy /
Natural Earth linework is written once as WGS84 GeoJSON and drawn by MapLibre,
so the field, location marker, labels, and boundaries share one projection.
Wind vectors and scalar grids are exported as WGS84 JSON sidecars instead of being permanently
baked into the PNG. This lets the browser resize the barbs as the camera
changes while preserving the original native-grid values. The sidecar schema
is deliberately field-oriented so additional diagnostics can be added later
without changing the frame manifest contract.
Raw GRIB2 files are never copied into the website output.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cartopy_boundaries import write_cartopy_boundaries


MODEL_BOUNDS = {
    "west": -124.848974,
    "south": 24.396308,
    "east": -66.885444,
    "north": 49.384358,
}

PRODUCTS = {
    "temperature": {
        "title": "2-m temperature and surface wind",
        "unit": "°F",
        "level": None,
        "fill": "temperature",
        "contour_interval": 10,
        "contour_label": "isotherms",
    },
    "temperature850hPa": {
        "title": "850-hPa temperature, heights, and wind",
        "unit": "°F",
        "level": 850,
        "fill": "temperature",
        "contour_interval": 5,
        "contour_label": "isotherms",
        "height_contour_interval": 60,
    },
    "height500hPa": {
        "title": "500-hPa geopotential height and wind",
        "unit": "m",
        "level": 500,
        "fill": "height",
        "contour_interval": 60,
        "contour_label": "height contours",
    },
    "pressureMsl": {
        "title": "Mean sea-level pressure and precipitation",
        "unit": "hPa",
        "level": None,
        "fill": "pressure",
        "contour_interval": 4,
        "contour_label": "isobars",
        "precip_contour_interval": 0.1,
    },
    "humidity700hPa": {
        "title": "700-hPa relative humidity, heights, and wind",
        "unit": "%",
        "level": 700,
        "fill": "humidity",
        "contour_interval": 10,
        "contour_label": "relative-humidity contours",
        "height_contour_interval": 60,
    },
    "windSpeed300hPa": {
        "title": "300-hPa wind speed, heights, and wind",
        "unit": "mph",
        "level": 300,
        "fill": "wind",
        "contour_interval": 30,
        "contour_label": "wind-speed contours",
        "height_contour_interval": 60,
    },
}

FRAME_DATA_SCHEMA = 1
PIPELINE_ID = "snezweather-local-grib2"
PIPELINE_VERSION = "1.1"
WIND_VECTOR_STRIDE_LIMIT = 22

# Keep raster colors comparable across forecast hours. Passing only an integer
# number of contour levels to Matplotlib makes it normalize each frame to its
# own min/max, which can make a colder frame look visually warmer under a
# fixed legend. The native scalar sidecars remain the authoritative values;
# these ranges only define the display normalization.
PLOT_RANGES = {
    "temperature": (-10, 80),
    "temperature850hPa": (-10, 80),
    "height500hPa": (4800, 6000),
    "pressureMsl": (980, 1045),
    "humidity700hPa": (0, 100),
    "windSpeed300hPa": (0, 180),
}

# A fixed, temperature-oriented ramp: purple/blue for cold air, a neutral
# transition near freezing, and green/yellow/orange/red for warmer air. The
# explicit positions keep the freezing transition meteorologically meaningful
# instead of spreading a generic blue-to-red gradient evenly across the range.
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
    parser.add_argument("--input", required=True, type=Path, help="Local GRIB2 file or directory of forecast-hour files")
    parser.add_argument("--output", required=True, type=Path, help="Local product directory")
    parser.add_argument("--model", default="gfs", help="Model identifier or label (compatibility alias for --model-id)")
    parser.add_argument("--model-id", default="", help="Stable model identifier used by the browser, e.g. gfs")
    parser.add_argument("--model-label", default="", help="Human-readable model label, e.g. GFS")
    parser.add_argument("--cycle", default="", help="Model cycle label, e.g. 2026-12-29 12Z")
    parser.add_argument(
        "--scientific-only",
        action="store_true",
        help="Omit Cartopy coastlines, states, and borders from each frame (recommended for MapLibre)",
    )
    return parser.parse_args()


def require_scientific_stack():
    try:
        import matplotlib.pyplot as plt
        import numpy as np
        import xarray as xr
    except ImportError as exc:
        raise SystemExit(
            "Missing scientific dependency: %s. Install cfgrib/ecCodes, xarray, "
            "Matplotlib, and Cartopy in a separate local environment before running this script."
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
        if "multiple values for unique key" not in str(exc):
            raise SystemExit(
                f"Could not open {path} with cfgrib. Confirm that the file is GRIB2 and that ecCodes is installed.\n{exc}"
            ) from exc
        try:
            import cfgrib
            datasets = cfgrib.open_datasets(path, backend_kwargs={"indexpath": ""})
            if not datasets:
                raise RuntimeError("cfgrib returned no GRIB message groups")
            return xr.merge(datasets, compat="override", join="outer")
        except Exception as grouped_exc:
            raise SystemExit(
                f"Could not merge the GRIB2 message groups in {path}.\n{grouped_exc}"
            ) from grouped_exc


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
            return dataset[name], name
    raise ValueError(f"No coordinate found for {names}")


def to_2d(variable, np):
    values = np.asarray(variable.squeeze())
    while values.ndim > 2:
        values = values[0]
    if values.ndim != 2:
        raise ValueError(f"Expected a two-dimensional field, got shape {values.shape}")
    return values


def add_map_context(ax, cfeature):
    ax.add_feature(cfeature.COASTLINE.with_scale("50m"), linewidth=.65, edgecolor="#173047")
    ax.add_feature(cfeature.STATES.with_scale("50m"), linewidth=.45, edgecolor="#173047")
    ax.add_feature(cfeature.BORDERS.with_scale("50m"), linewidth=.45, edgecolor="#173047")


def crop_to_lower48(dataset, np):
    """Crop one-dimensional geographic coordinates without resampling data."""
    try:
        latitude, latitude_name = coordinate(dataset, ("latitude", "lat"))
        longitude, longitude_name = coordinate(dataset, ("longitude", "lon"))
    except ValueError:
        return dataset
    if getattr(latitude, "ndim", 1) != 1 or getattr(longitude, "ndim", 1) != 1:
        return dataset
    longitude_values = np.asarray(longitude)
    if longitude_values.size and np.nanmax(longitude_values) > 180:
        normalized = ((dataset[longitude_name] + 180) % 360) - 180
        dataset = dataset.assign_coords({longitude_name: normalized}).sortby(longitude_name)
        longitude = dataset[longitude_name]
    latitude_mask = (latitude >= MODEL_BOUNDS["south"]) & (latitude <= MODEL_BOUNDS["north"])
    longitude_mask = (longitude >= MODEL_BOUNDS["west"]) & (longitude <= MODEL_BOUNDS["east"])
    return dataset.where(latitude_mask & longitude_mask, drop=True)


def finite_range(values, np):
    finite = values[np.isfinite(values)]
    if finite.size == 0:
        return None
    return float(np.nanmin(finite)), float(np.nanmax(finite))


def wind_component_to_mph(values, units: str, np):
    """Normalize common GRIB wind units for a compact browser sidecar."""
    text = str(units or "").lower().replace("^", "")
    if "m s" in text or "m/s" in text or "m s-1" in text:
        return values * 2.236936, "mph"
    if "kt" in text or "knot" in text:
        return values * 1.150779, "mph"
    if "mph" in text or "mile" in text:
        return values, "mph"
    return values, str(units or "native")


def wind_stride(values, np):
    return max(1, min(values.shape) // WIND_VECTOR_STRIDE_LIMIT)


def scalar_field(dataset, product_id, np):
    """Return the primary scalar field used by a rendered product."""
    config = PRODUCTS[product_id]
    if product_id == "pressureMsl":
        variable = find_var(dataset, ("prmsl", "mslet", "pressure_msl", "mslma"))
        if variable is None:
            raise ValueError("The GRIB file does not contain a mean sea-level pressure field.")
        values = to_2d(variable, np)
        units = str(variable.attrs.get("units", "")).lower()
        if "pa" in units or (finite_range(values, np) and finite_range(values, np)[1] > 2000):
            values = values / 100
        return values, config["unit"]

    temperature_names = ("2t", "t2m", "tmp2m", "temperature_2m") if config["level"] is None else ("t", "tmp", "temperature")
    temperature = pressure_slice(find_var(dataset, temperature_names), config["level"])
    height = pressure_slice(find_var(dataset, ("gh", "hgt", "geopotential_height")), config["level"])
    if config["fill"] == "temperature":
        if temperature is None:
            level_text = "surface" if config["level"] is None else f"{config['level']} hPa"
            raise ValueError(f"The GRIB file does not contain temperature at {level_text}.")
        values = to_2d(temperature, np)
        units = str(temperature.attrs.get("units", "")).lower()
        if "k" in units or (finite_range(values, np) and finite_range(values, np)[0] > 150):
            values = (values - 273.15) * 9 / 5 + 32
        return values, config["unit"]
    if config["fill"] == "height":
        if height is None:
            raise ValueError(f"The GRIB file does not contain geopotential height at {config['level']} hPa.")
        return to_2d(height, np), config["unit"]
    if config["fill"] == "humidity":
        humidity = pressure_slice(find_var(dataset, ("r", "rh", "relative_humidity")), config["level"])
        if humidity is None:
            raise ValueError(f"The GRIB file does not contain relative humidity at {config['level']} hPa.")
        return np.clip(to_2d(humidity, np), 0, 100), config["unit"]
    if config["fill"] == "wind":
        u_wind = pressure_slice(find_var(dataset, ("u", "ugrd", "u_component_of_wind")), config["level"])
        v_wind = pressure_slice(find_var(dataset, ("v", "vgrd", "v_component_of_wind")), config["level"])
        if u_wind is None or v_wind is None:
            raise ValueError(f"The GRIB file does not contain wind components at {config['level']} hPa.")
        u_values, u_unit = wind_component_to_mph(to_2d(u_wind, np), u_wind.attrs.get("units", ""), np)
        v_values, _ = wind_component_to_mph(to_2d(v_wind, np), v_wind.attrs.get("units", ""), np)
        if u_unit == "mph":
            return np.sqrt((u_values ** 2) + (v_values ** 2)), config["unit"]
        return np.sqrt((u_values ** 2) + (v_values ** 2)), u_unit
    return None


def serialize_grid_payload(values, lat_values, lon_values, name, unit, scale, contour_interval, contour_label):
    """Serialize one native grid plus enough metadata for browser contours."""
    serialized = []
    for value in values.reshape(-1):
        numeric = float(value)
        serialized.append(
            -32768
            if not numeric == numeric or numeric in (float("inf"), float("-inf"))
            else max(-32767, min(32767, round(numeric / scale)))
        )
    return {
        "name": name,
        "unit": unit,
        "encoding": "int16",
        "scale": scale,
        "offset": 0,
        "missingValue": -32768,
        "rows": int(values.shape[0]),
        "columns": int(values.shape[1]),
        "latitudes": [round(float(value), 6) for value in lat_values],
        "longitudes": [round(float(value), 6) for value in lon_values],
        "values": serialized,
        "layout": "row-major latitude then longitude",
        "interpolation": "bilinear on the published native grid",
        "contourInterval": contour_interval,
        "contourLabel": contour_label,
    }


def scalar_grid_payload(dataset, product_id, np):
    values, unit = scalar_field(dataset, product_id, np)
    latitude, _ = coordinate(dataset, ("latitude", "lat"))
    longitude, _ = coordinate(dataset, ("longitude", "lon"))
    lat_values = np.asarray(latitude)
    lon_values = np.asarray(longitude)
    if values.shape != (len(lat_values), len(lon_values)):
        return None
    scale = .01 if product_id in {"temperature", "temperature850hPa"} else .1
    if product_id == "height500hPa":
        scale = 1
    config = PRODUCTS[product_id]
    return serialize_grid_payload(
        values,
        lat_values,
        lon_values,
        product_id,
        unit,
        scale,
        config["contour_interval"],
        config["contour_label"],
    )


def auxiliary_contour_payloads(dataset, product_id, np):
    """Return optional native grids such as geopotential-height contours."""
    config = PRODUCTS[product_id]
    latitude, _ = coordinate(dataset, ("latitude", "lat"))
    longitude, _ = coordinate(dataset, ("longitude", "lon"))
    lat_values = np.asarray(latitude)
    lon_values = np.asarray(longitude)
    payloads = []
    if config.get("height_contour_interval"):
        height = pressure_slice(find_var(dataset, ("gh", "hgt", "geopotential_height")), config["level"])
        if height is not None:
            values = to_2d(height, np)
            if values.shape == (len(lat_values), len(lon_values)):
                payloads.append(serialize_grid_payload(
                    values,
                    lat_values,
                    lon_values,
                    "geopotentialHeight",
                    "m",
                    1,
                    config["height_contour_interval"],
                    "height contours",
                ))
    if product_id == "pressureMsl" and config.get("precip_contour_interval"):
        precipitation = find_var(dataset, ("tp", "apcp", "precipitation"))
        if precipitation is not None:
            values = to_2d(precipitation, np)
            if values.shape == (len(lat_values), len(lon_values)):
                payloads.append(serialize_grid_payload(
                    values,
                    lat_values,
                    lon_values,
                    "precipitation",
                    "native",
                    .01,
                    config["precip_contour_interval"],
                    "precipitation contours",
                ))
    return payloads


def extract_frame_data(dataset, product_id, np):
    """Return browser data that must remain independent of the raster PNG."""
    config = PRODUCTS[product_id]
    try:
        latitude, _ = coordinate(dataset, ("latitude", "lat"))
        longitude, _ = coordinate(dataset, ("longitude", "lon"))
        lat_values = np.asarray(latitude)
        lon_values = np.asarray(longitude)
        fields = {
            "scalarGrid": scalar_grid_payload(dataset, product_id, np),
            "contourGrids": auxiliary_contour_payloads(dataset, product_id, np),
        }
        u_wind = pressure_slice(find_var(dataset, ("u", "ugrd", "u_component_of_wind")), config["level"])
        v_wind = pressure_slice(find_var(dataset, ("v", "vgrd", "v_component_of_wind")), config["level"])
        if u_wind is not None and v_wind is not None and len(lat_values) > 2 and len(lon_values) > 2:
            u_values, u_unit = wind_component_to_mph(to_2d(u_wind, np), u_wind.attrs.get("units", ""), np)
            v_values, v_unit = wind_component_to_mph(to_2d(v_wind, np), v_wind.attrs.get("units", ""), np)
            if u_values.shape == v_values.shape:
                stride = wind_stride(u_values, np)
                vectors = []
                for row in range(0, min(len(lat_values), u_values.shape[0]), stride):
                    for column in range(0, min(len(lon_values), u_values.shape[1]), stride):
                        u_value = float(u_values[row, column])
                        v_value = float(v_values[row, column])
                        if not np.isfinite(u_value) or not np.isfinite(v_value):
                            continue
                        vectors.append({
                            "lon": round(float(lon_values[column]), 6),
                            "lat": round(float(lat_values[row]), 6),
                            "u": round(u_value, 3),
                            "v": round(v_value, 3),
                        })
                if vectors:
                    fields["wind"] = {
                        "uUnit": u_unit,
                        "vUnit": v_unit,
                        "speedUnit": "mph" if u_unit == "mph" and v_unit == "mph" else "native",
                        "directionConvention": "components_eastward_northward",
                        "sampling": {
                            "method": "nearest native grid point",
                            "stride": stride,
                            "rows": int(u_values.shape[0]),
                            "columns": int(u_values.shape[1]),
                        },
                        "vectors": vectors,
                    }
        return {
            "schema": FRAME_DATA_SCHEMA,
            "kind": "model-frame-data",
            "projection": "EPSG:4326",
            "bounds": [MODEL_BOUNDS["west"], MODEL_BOUNDS["south"], MODEL_BOUNDS["east"], MODEL_BOUNDS["north"]],
            "fields": {name: value for name, value in fields.items() if value is not None},
        }
    except (ValueError, IndexError, TypeError):
        # A product without a compatible vector field is still a valid scalar
        # artifact; the browser will simply omit the optional wind overlay.
        return None


def render_product(dataset, product_id, output_path, plt, np, ccrs, cfeature, include_map_context=False):
    config = PRODUCTS[product_id]
    latitude, _ = coordinate(dataset, ("latitude", "lat"))
    longitude, _ = coordinate(dataset, ("longitude", "lon"))
    lat_values = np.asarray(latitude)
    lon_values = np.asarray(longitude)
    data_crs = ccrs.PlateCarree()
    # MapLibre's camera uses spherical Web Mercator (EPSG:3857). Render the
    # scientific image in that same projected coordinate space before mapping
    # its geographic bbox to an image source. A Plate Carrée PNG mapped by only
    # four geographic corners is vertically distorted in Web Mercator, which
    # makes Cartopy boundaries and the interactive location marker disagree.
    render_crs = ccrs.epsg(3857)
    projected_corners = render_crs.transform_points(
        data_crs,
        np.asarray([MODEL_BOUNDS["west"], MODEL_BOUNDS["east"]]),
        np.asarray([MODEL_BOUNDS["south"], MODEL_BOUNDS["north"]]),
    )
    projected_width = abs(projected_corners[1, 0] - projected_corners[0, 0])
    projected_height = abs(projected_corners[1, 1] - projected_corners[0, 1])
    projected_aspect = projected_height / projected_width
    fig = plt.figure(figsize=(12, 12 * projected_aspect), facecolor="none")
    ax = plt.axes(projection=render_crs)
    ax.set_facecolor("none")
    ax.set_extent([
        MODEL_BOUNDS["west"], MODEL_BOUNDS["east"],
        MODEL_BOUNDS["south"], MODEL_BOUNDS["north"],
    ], crs=data_crs)
    if include_map_context:
        add_map_context(ax, cfeature)

    temperature_cmap = None
    if config["fill"] == "temperature":
        from matplotlib.colors import LinearSegmentedColormap

        low, high = PLOT_RANGES[product_id]
        positions = [(value - low) / (high - low) for value, _ in TEMPERATURE_COLOR_STOPS]
        temperature_cmap = LinearSegmentedColormap.from_list(
            "snezweather-temperature",
            list(zip(positions, [color for _, color in TEMPERATURE_COLOR_STOPS])),
            N=256,
        )

    if product_id == "pressureMsl":
        pressure = find_var(dataset, ("prmsl", "mslet", "pressure_msl", "mslma"))
        precipitation = find_var(dataset, ("tp", "apcp", "precipitation"))
        if pressure is None:
            raise ValueError("The GRIB file does not contain a mean sea-level pressure field.")
        pressure_values = to_2d(pressure, np)
        units = str(pressure.attrs.get("units", "")).lower()
        if "pa" in units or (finite_range(pressure_values, np) and finite_range(pressure_values, np)[1] > 2000):
            pressure_values = pressure_values / 100
        # Use many color bands so the display does not look block-quantized at
        # normal zoom. This improves visual continuity without changing the
        # native grid or inventing additional observations.
        plot_low, plot_high = PLOT_RANGES[product_id]
        filled = ax.contourf(
            lon_values, lat_values, pressure_values,
            levels=np.linspace(plot_low, plot_high, 101),
            cmap="viridis", alpha=.9, extend="both", transform=data_crs
        )
        pressure_range = finite_range(pressure_values, np)
        if include_map_context and pressure_range and pressure_range[1] > pressure_range[0]:
            ax.contour(lon_values, lat_values, pressure_values, levels=12, colors="#102337", linewidths=.8, transform=data_crs)
        if precipitation is not None:
            precip_values = to_2d(precipitation, np)
            precip_range = finite_range(precip_values, np)
            if include_map_context and precip_range and precip_range[1] > precip_range[0]:
                ax.contour(lon_values, lat_values, precip_values, levels=5, colors="#f2f5f7", linewidths=.7, transform=data_crs)
        del filled
    else:
        temperature_names = ("2t", "t2m", "tmp2m", "temperature_2m") if config["level"] is None else ("t", "tmp", "temperature")
        temperature = pressure_slice(find_var(dataset, temperature_names), config["level"])
        height = pressure_slice(find_var(dataset, ("gh", "hgt", "geopotential_height")), config["level"])
        u_wind = pressure_slice(find_var(dataset, ("u", "ugrd", "u_component_of_wind")), config["level"])
        v_wind = pressure_slice(find_var(dataset, ("v", "vgrd", "v_component_of_wind")), config["level"])
        if config["fill"] == "temperature":
            if temperature is None:
                level_text = "surface" if config["level"] is None else f"{config['level']} hPa"
                raise ValueError(f"The GRIB file does not contain temperature at {level_text}.")
            values = to_2d(temperature, np)
            units = str(temperature.attrs.get("units", "")).lower()
            if "k" in units or (finite_range(values, np) and finite_range(values, np)[0] > 150):
                values = (values - 273.15) * 9 / 5 + 32
            plot_low, plot_high = PLOT_RANGES[product_id]
            ax.contourf(
                lon_values, lat_values, values,
                levels=np.linspace(plot_low, plot_high, 101),
                cmap=temperature_cmap, alpha=.9, extend="both", transform=data_crs
            )
        elif config["fill"] == "height":
            if height is None:
                raise ValueError(f"The GRIB file does not contain geopotential height at {config['level']} hPa.")
            values = to_2d(height, np)
            plot_low, plot_high = PLOT_RANGES[product_id]
            ax.contourf(
                lon_values, lat_values, values,
                levels=np.linspace(plot_low, plot_high, 101),
                cmap="PuBuGn", alpha=.9, extend="both", transform=data_crs
            )
        elif config["fill"] == "humidity":
            humidity = pressure_slice(find_var(dataset, ("r", "rh", "relative_humidity")), config["level"])
            if humidity is None:
                raise ValueError(f"The GRIB file does not contain relative humidity at {config['level']} hPa.")
            values = np.clip(to_2d(humidity, np), 0, 100)
            plot_low, plot_high = PLOT_RANGES[product_id]
            ax.contourf(
                lon_values, lat_values, values,
                levels=np.linspace(plot_low, plot_high, 101),
                cmap="BrBG", alpha=.9, extend="both", transform=data_crs
            )
        elif config["fill"] == "wind":
            if u_wind is None or v_wind is None:
                raise ValueError(f"The GRIB file does not contain wind components at {config['level']} hPa.")
            u_values = to_2d(u_wind, np)
            v_values = to_2d(v_wind, np)
            values = np.sqrt((u_values ** 2) + (v_values ** 2))
            units = f"{u_wind.attrs.get('units', '')} {v_wind.attrs.get('units', '')}".lower()
            if "m s" in units or "m/s" in units:
                values = values * 2.236936
            elif "kt" in units or "knot" in units:
                values = values * 1.150779
            plot_low, plot_high = PLOT_RANGES[product_id]
            ax.contourf(
                lon_values, lat_values, values,
                levels=np.linspace(plot_low, plot_high, 101),
                cmap="magma", alpha=.9, extend="both", transform=data_crs
            )
        if include_map_context and height is not None:
            height_values = to_2d(height, np)
            height_range = finite_range(height_values, np)
            if height_range and height_range[1] > height_range[0]:
                ax.contour(lon_values, lat_values, height_values, levels=12, colors="#101c2b", linewidths=.75, transform=data_crs)
        # Wind barbs are intentionally not baked into the PNG. The matching
        # frame sidecar carries native-grid u/v samples so MapLibre can redraw
        # them at a zoom-aware screen size without changing the scalar field.

    # Keep the image dimensions and geographic extent stable. Tight bounding
    # boxes would change the image-to-bounds relationship used by MapLibre.
    fig.subplots_adjust(left=0, right=1, bottom=0, top=1)
    fig.savefig(output_path, dpi=160, transparent=True, bbox_inches=None, pad_inches=0)
    plt.close(fig)


def parse_cycle(value: str):
    if not value:
        return None
    text = value.strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        match = re.match(r"^(\d{4}-\d{2}-\d{2})[ T](\d{1,2})(?::\d{2})?", value.strip())
        if not match:
            return None
        parsed = datetime.fromisoformat(f"{match.group(1)}T{int(match.group(2)):02d}:00:00")
    return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)


def first_scalar(value, np):
    values = np.asarray(value).reshape(-1)
    return values[0] if values.size else None


def iso_time(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        parsed = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).isoformat()
    text = str(value)
    if not text or text.lower() in {"nat", "none", "nan"}:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    parsed = parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).isoformat()


def forecast_hour(path: Path, dataset, np) -> int:
    match = re.search(r"(?:[._-]f|f)(\d{3})(?:\D|$)", path.name.lower())
    if match:
        return int(match.group(1))
    for key in ("GRIB_forecastTime", "forecastTime", "step"):
        if key in dataset.attrs:
            try:
                return int(float(dataset.attrs[key]))
            except (TypeError, ValueError):
                pass
    return 0


def valid_time(dataset, cycle_dt, hour: int, np):
    for name in ("valid_time", "validTime"):
        if name in dataset.coords:
            value = iso_time(first_scalar(dataset[name].values, np))
            if value:
                return value
    if cycle_dt:
        return (cycle_dt + timedelta(hours=hour)).isoformat()
    for name in ("time", "reference_time"):
        if name in dataset.coords:
            value = iso_time(first_scalar(dataset[name].values, np))
            if value:
                return value
    for name in ("GRIB_validTime", "valid_time", "time"):
        value = iso_time(dataset.attrs.get(name))
        if value:
            return value
    return None


def slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-") or "local"


def input_files(path: Path):
    if path.is_file():
        return [path]
    if path.is_dir():
        files = sorted(item for item in path.iterdir() if item.is_file() and ".grib" in item.name.lower())
        if files:
            return files
    raise SystemExit(f"Input must be a GRIB2 file or a directory containing GRIB2 files: {path}")


def atomic_write_json(path: Path, payload):
    """Replace a manifest in one filesystem operation after it is complete."""
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            temporary_path = Path(handle.name)
            json.dump(payload, handle, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary_path, path)
    finally:
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()


def promote_run(staging_dir: Path, run_dir: Path):
    """Atomically replace a completed run without exposing half-written frames."""
    backup_dir = None
    try:
        if run_dir.exists():
            backup_dir = Path(tempfile.mkdtemp(prefix=f".{run_dir.name}.backup-", dir=run_dir.parent))
            backup_dir.rmdir()
            os.replace(run_dir, backup_dir)
        os.replace(staging_dir, run_dir)
    except Exception:
        if not run_dir.exists() and backup_dir and backup_dir.exists():
            os.replace(backup_dir, run_dir)
        raise
    finally:
        if backup_dir and backup_dir.exists():
            for path in backup_dir.iterdir():
                if path.is_dir():
                    shutil.rmtree(path)
                else:
                    path.unlink()
            backup_dir.rmdir()


def main():
    args = parse_args()
    files = input_files(args.input)
    plt, np, xr, ccrs, cfeature = require_scientific_stack()
    args.output.mkdir(parents=True, exist_ok=True)
    write_cartopy_boundaries(args.output / "cartopy-boundaries.geojson", cfeature)

    model_id = slug(args.model_id or args.model)
    model_label = args.model_label or ("GFS" if model_id == "gfs" else args.model)
    cycle_dt = parse_cycle(args.cycle)
    run_id = slug(
        f"{model_id}-{cycle_dt.strftime('%Y-%m-%d-%HZ')}"
        if cycle_dt else f"{model_id}-local-run"
    )
    run_dir = args.output / run_id
    staging_dir = Path(tempfile.mkdtemp(prefix=f".{run_id}.", dir=args.output))
    product_frames = {product_id: [] for product_id in PRODUCTS}

    try:
        seen_hours = set()
        for path in files:
            dataset = crop_to_lower48(open_grib(xr, path), np)
            try:
                hour = forecast_hour(path, dataset, np)
                if hour in seen_hours:
                    raise SystemExit(f"Duplicate forecast hour {hour:03d} found in input: {path.name}")
                seen_hours.add(hour)
                valid = valid_time(dataset, cycle_dt, hour, np)
                for product_id, config in PRODUCTS.items():
                    filename = f"{product_id}-f{hour:03d}.png"
                    output_path = staging_dir / filename
                    render_product(
                        dataset, product_id, output_path, plt, np, ccrs, cfeature,
                        include_map_context=not args.scientific_only,
                    )
                    frame = {
                        "forecastHour": hour,
                        "validTime": valid,
                        "src": f"{run_id}/{filename}",
                        "bbox": [MODEL_BOUNDS["west"], MODEL_BOUNDS["south"], MODEL_BOUNDS["east"], MODEL_BOUNDS["north"]],
                    }
                    frame_data = extract_frame_data(dataset, product_id, np)
                    if frame_data:
                        frame_data_base = {
                            key: value for key, value in frame_data.items() if key != "fields"
                        }
                        wind_field = frame_data.get("fields", {}).get("wind")
                        if wind_field:
                            wind_filename = f"{product_id}-f{hour:03d}-wind.json"
                            atomic_write_json(staging_dir / wind_filename, {
                                **frame_data_base,
                                "fields": {"wind": wind_field},
                            })
                            frame["data"] = f"{run_id}/{wind_filename}"
                            frame["dataKind"] = frame_data["kind"]
                        scalar_field_data = frame_data.get("fields", {}).get("scalarGrid")
                        contour_grid_data = frame_data.get("fields", {}).get("contourGrids", [])
                        if scalar_field_data or contour_grid_data:
                            scalar_filename = f"{product_id}-f{hour:03d}-scalar.json"
                            atomic_write_json(staging_dir / scalar_filename, {
                                **frame_data_base,
                                "fields": {
                                    "scalarGrid": scalar_field_data,
                                    "contourGrids": contour_grid_data,
                                },
                            })
                            frame["scalarData"] = f"{run_id}/{scalar_filename}"
                            frame["scalarDataKind"] = frame_data["kind"]
                    product_frames[product_id].append(frame)
            finally:
                dataset.close()
        promote_run(staging_dir, run_dir)
    finally:
        if staging_dir.exists():
            for staged_file in staging_dir.iterdir():
                staged_file.unlink()
            staging_dir.rmdir()

    products = []
    for product_id, config in PRODUCTS.items():
        products.append({
            "id": product_id,
            "title": config["title"],
            "unit": config["unit"],
            "frames": sorted(product_frames[product_id], key=lambda frame: frame["forecastHour"]),
        })

    run = {
        "id": run_id,
        "modelId": model_id,
        "modelLabel": model_label,
        "label": args.cycle or "Local reviewed run",
        "runLabel": args.cycle or "Local reviewed run",
        "cycle": args.cycle,
        "issueTime": cycle_dt.isoformat() if cycle_dt else None,
        "source": "Local NOAA/NCEP GRIB2 input",
        "sourceFiles": [path.name for path in files],
        "coverage": "Lower 48",
        "resolution": "Native GRIB2 grid rendered to georeferenced frame",
        "crs": "EPSG:4326",
        "projection": "WebMercator",
        "renderProjection": "EPSG:3857",
        "renderContext": "scientific-only" if args.scientific_only else "cartopy-boundaries",
        "boundaryAsset": "cartopy-boundaries.geojson",
        "boundarySource": "Cartopy 50m Natural Earth geometries rendered by MapLibre in WGS84",
        "frameDataSchema": FRAME_DATA_SCHEMA,
        "reviewStatus": "pending-local-review",
        "pipeline": {"id": PIPELINE_ID, "version": PIPELINE_VERSION},
        "bounds": [MODEL_BOUNDS["west"], MODEL_BOUNDS["south"], MODEL_BOUNDS["east"], MODEL_BOUNDS["north"]],
        "products": products,
    }
    manifest_path = args.output / "manifest.json"
    prior_runs = []
    if manifest_path.exists():
        try:
            prior_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            if float(prior_manifest.get("schema", 0)) >= 2 and isinstance(prior_manifest.get("runs"), list):
                prior_runs = [
                    item for item in prior_manifest["runs"]
                    if item.get("id") != run_id
                    and not (
                        cycle_dt
                        and item.get("modelId") == model_id
                        and item.get("issueTime") == cycle_dt.isoformat()
                    )
                ]
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            prior_runs = []
    manifest = {
        "schema": 2,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "modelId": model_id,
        "modelLabel": model_label,
        "coverage": "Lower 48",
        "bounds": [MODEL_BOUNDS["west"], MODEL_BOUNDS["south"], MODEL_BOUNDS["east"], MODEL_BOUNDS["north"]],
        "crs": "EPSG:4326",
        "projection": "WebMercator",
        "renderProjection": "EPSG:3857",
        "renderContext": "scientific-only" if args.scientific_only else "cartopy-boundaries",
        "boundaryAsset": "cartopy-boundaries.geojson",
        "boundarySource": "Cartopy 50m Natural Earth geometries rendered by MapLibre in WGS84",
        "frameDataSchema": FRAME_DATA_SCHEMA,
        "catalogStatus": "reviewed-local-snapshot",
        "pipeline": {"id": PIPELINE_ID, "version": PIPELINE_VERSION},
        "runs": sorted([*prior_runs, run], key=lambda item: str(item.get("issueTime") or item.get("id") or ""), reverse=True),
    }
    atomic_write_json(manifest_path, manifest)
    print(f"Wrote {sum(len(product['frames']) for product in products)} frames across {len(products)} products to {run_dir}")
    print(f"Wrote manifest with {len(manifest['runs'])} run(s): {manifest_path}")


if __name__ == "__main__":
    main()
