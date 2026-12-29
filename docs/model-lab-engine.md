# Radar and Model Lab engine notes

## Current browser implementation

The static Model Lab has two deliberately separate paths:

1. **NWS/NDFD official raster:** the NDFD temperature MapServer remains the official 2 m temperature layer.
2. **Live model-field renderer:** GFS, RRFS, ECMWF IFS, ECMWF AIFS, NOAA AIGFS, and NBM are requested through the explicit Open-Meteo model selector. The browser requests a regular regional grid, then uses Canvas to render a continuous color field, labeled contours, and wind vectors. The point comparison chart continues to use the existing normalized provider adapters.

The live browser path is an operational model-field visualization, but it is not a claim that the browser downloaded the original GRIB2 file. Open-Meteo returns model-derived values at the requested coordinates and documents that some fields are interpolated or model-dependent. The interface says this plainly in its source note.

## Local GRIB2 product pipeline

`tools/build_scientific_products.py` is a local-only Level-1/Level-2 bridge. Given a locally available GRIB2 file and the scientific Python stack, it renders:

- 850-hPa temperature, geopotential-height contours, and wind barbs;
- 500-hPa geopotential height and wind barbs;
- mean sea-level pressure and precipitation contours.

The script writes PNGs plus a small `manifest.json` suitable for a future static product viewer. It does not fetch, upload, publish, or alter production files. It is intentionally separate from the browser so a future scheduled/manual data build can be reviewed before generated assets are committed.

The supplied WRF notebooks informed the map styling and field selection: geographic projections, `contourf`, labeled contours, barbs, paired products, and Skew-T conventions. The notebooks are research references, not production data sources.

## Radar rendering boundary

Radar now keeps the NOAA/NWS MRMS image frames in a mounted Canvas compositor. Frames are preloaded, cached, and cross-faded in place, so animation does not recreate Leaflet image layers. This improves the current no-key national mosaic path without changing the source image or inventing radar values.

Native station Level-II products (base reflectivity, radial velocity, CC/ZDR, differential phase, tilt selection, and gate interrogation) remain a separate WASM decoder phase. The open-source NEXRAD Workbench and `nexrad` projects demonstrate the right architecture: worker-side download/decode, retained sweep data, IndexedDB caching, and GPU/WebGL rendering. Integrating that Rust/WASM engine requires a dedicated build artifact and a larger review than a JavaScript layer swap, so the current UI labels those products as the next engine phase instead of exposing nonfunctional controls.
