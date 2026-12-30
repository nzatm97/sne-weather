# Radar and Model Lab engine notes

## Current browser implementation

The static Model Lab has two deliberately separate paths, both now mounted on the locally vendored MapLibre map shell:

1. **NWS/NDFD official raster:** the NDFD temperature MapServer remains the official 2 m temperature layer.
2. **Live model-field renderer:** GFS, RRFS, ECMWF IFS, ECMWF AIFS, NOAA AIGFS, and NBM are requested through the explicit Open-Meteo model selector. The browser requests a regular regional grid, then uses Canvas to render a continuous color field, labeled contours, and wind vectors. The point comparison chart continues to use the existing normalized provider adapters.

The live browser path is an operational model-field visualization, but it is not a claim that the browser downloaded the original GRIB2 file. Open-Meteo returns model-derived values at the requested coordinates and documents that some fields are interpolated or model-dependent. The interface says this plainly in its source note.

The grid loader intentionally trades a little spatial density for reliability in a public browser. Northeast fields use a 1° grid and Southern New England uses a 0.5° grid, keeping each normal field load within one compact multi-location request. A new model or product selection cancels the prior load, and completed fields are cached in memory for fifteen minutes. This avoids a burst of parallel requests when a visitor changes controls and gives the viewer a clear rate-limit message if the public endpoint is temporarily unavailable. MapLibre is the interaction/rendering shell, not a claim that the current browser path is already a GRIB2 tile backend.

The next model-engine increment is intentionally split: the browser contract is now ready for a model-run manifest and georeferenced artifacts, while the current live provider remains available for review. A future manifest can replace the Open-Meteo grid adapter without changing the map controls, timeline, legend, or location marker.

## Local GRIB2 product pipeline

`tools/build_scientific_products.py` is a local-only Level-1/Level-2 bridge. Given a locally available GRIB2 file and the scientific Python stack, it renders:

- 850-hPa temperature, geopotential-height contours, and wind barbs;
- 500-hPa geopotential height and wind barbs;
- mean sea-level pressure and precipitation contours.

The script writes PNGs plus a small `manifest.json` suitable for a future static product viewer. It does not fetch, upload, publish, or alter production files. It is intentionally separate from the browser so a future scheduled/manual data build can be reviewed before generated assets are committed.

The supplied WRF notebooks informed the map styling and field selection: geographic projections, `contourf`, labeled contours, barbs, paired products, and Skew-T conventions. The notebooks are research references, not production data sources.

## Radar rendering boundary

The dedicated radar viewer now uses a MapLibre GL JS WebGL map shell with NOAA/NWS MRMS composite-reflectivity WMS tiles. It starts at a Lower 48 extent, with Northeast and Southern New England quick-zoom presets. MapLibre requests the current frame's 512px tiles for the visible viewport as the user pans or zooms, so the national overview and local storm view use the same source without recreating Leaflet image layers. The timeline, playback, opacity, NWS alert polygons, timestamps, and fullscreen controls remain in the page shell. The renderer warms a bounded set of adjacent frame layers, keeps the current frame prominent at 0.90 default opacity, and uses nearest-neighbor resampling so it does not blur or manufacture sub-kilometer structure.

Native station Level-II products (base reflectivity, radial velocity, CC/ZDR, differential phase, tilt selection, and gate interrogation) remain a separate WASM decoder phase. The open-source NEXRAD Workbench and `nexrad` projects demonstrate the right architecture: worker-side download/decode, retained sweep data, IndexedDB caching, and GPU/WebGL rendering. Integrating that Rust/WASM engine requires a dedicated build artifact and a larger review than a JavaScript layer swap, so the current UI labels those products as the next engine phase instead of exposing nonfunctional controls.
