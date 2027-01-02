# Radar and Model Lab engine notes

## Current browser implementation

The static Model Lab has two deliberately separate paths, both mounted on the locally vendored MapLibre map shell:

1. **NWS/NDFD official raster:** the NDFD temperature MapServer remains the official 2 m temperature layer.
2. **Live model-field renderer:** GFS, RRFS, ECMWF IFS, ECMWF AIFS, NOAA AIGFS, and NBM are requested through the explicit Open-Meteo model selector. The browser requests a regular regional grid, then uses Canvas to render a continuous color field, labeled contours, and wind vectors. The point comparison chart continues to use the existing normalized provider adapters.

The live browser path is an operational model-field visualization, but it is not a claim that the browser downloaded the original GRIB2 file. Open-Meteo returns model-derived values at the requested coordinates and documents that some fields are interpolated or model-dependent. The interface says this plainly in its source note.

The grid loader intentionally trades a little spatial density for reliability in a public browser. The default Lower 48 overview uses a 1.5° browser field, the Northeast preset uses 0.75°, and Southern New England uses 0.5°. This makes the national view useful without firing a large burst of public requests; regional presets provide denser samples when the user wants local detail. A new model or product selection cancels the prior load, and completed fields are cached in memory for fifteen minutes. MapLibre is the interaction/rendering shell, not a claim that the current browser path is already a GRIB2 tile backend.

The Current location preset is centered on the selected latitude/longitude and its
cache key includes those coordinates. Changing locations invalidates the old
location-centered grid and requests a new one, so a Hartford selection cannot
silently reuse a field fetched for another location. Fixed-cycle artifacts are
different: their full published Lower-48 field remains georeferenced to its
manifest bounds while the camera and location marker follow the selected place.

The model-run/time-centric interface exposes a provider-managed latest run, an explicit valid time, forecast-hour slider, quick time jumps, and continuous playback through the loaded field. It deliberately does not fabricate a cycle timestamp: Open-Meteo's browser response is a live model adapter rather than a fixed raw-run artifact. A published reviewed manifest adds fixed-cycle options to the same selector.

The browser contract now loads `assets/model-products/manifest.json` when a
reviewed schema-2 manifest is present. The run selector, valid-time strip,
forecast-hour slider, playback, and product selection then operate on fixed
GRIB2-derived frames. Each frame carries its valid time and geographic bounds;
MapLibre displays it as a display-interpolated image overlay and keeps a small
adjacent-frame browser cache. Scientific frames are rendered without baked
Cartopy geography. The catalog publishes one WGS84
`cartopy-boundaries.geojson` asset extracted from Cartopy/Natural Earth;
MapLibre draws that linework above the field and below its place labels. This
keeps coastlines, state boundaries, the location marker, and labels in the
same browser projection instead of enlarging a low-resolution line image with
the model field. Major motorway, trunk, and primary-road vectors are restored
from the same labeled OpenMapTiles basemap so interstate shields have a visible
road underneath them without drawing the full secondary-road network. Live
browser-rendered wind vectors also reduce their screen footprint and thin their
density as the camera zooms in. Fixed artifacts now publish optional per-frame
WGS84 JSON sidecars for sampled native-grid u/v values and a separate
`scalarData` reference for the primary scalar grid used by each product. The
scalar sidecar also carries contour metadata and optional auxiliary native
grids, such as geopotential height on a temperature product. Model Lab turns
those grids into WGS84 marching-squares line geometry and draws them in a
separate zoom-aware MapLibre layer. The line geometry follows the published
native grid; zooming changes only screen styling, not the underlying values.
MapLibre draws the barbs as a separate overlay and
recalculates their screen geometry during camera movement. The PNG therefore
remains a scalar field rather than locking contours or barbs to one raster
zoom level. The visible scientific color fill remains the Cartopy-generated
PNG with a fixed, field-specific meteorological display range. The scalar
sidecar is used for native-grid probes and interactive contour geometry, so
the numeric values remain tied to the same published field while the already
validated PNG projection stays on screen. No artificial smoothing or data
assimilation is introduced, and the native-grid resolution remains disclosed.
Surface and 850-hPa temperature use a shared, explicitly positioned ramp:
purple/blue for cold air, cyan approaching freezing, a light neutral color at
32°F, then green/yellow/orange/red for progressively warmer air. The browser
legend uses the same numeric stop positions and calls out −10, 0, 32, and
80°F, so the legend cannot silently drift from the raster or probe colors.
If no manifest is published, the same controls continue
through the explicit provider-managed live adapter. The browser does not
invent a cycle timestamp or silently substitute live values for a selected
fixed run that lacks the requested product.

## Local GRIB2 product pipeline

### Repeatable run-promotion procedure

The intended operating sequence is deliberately boring and repeatable:

1. Select the newest complete NOAA/NCEP GFS cycle with `--latest --dry-run`, or
   specify a reviewed cycle explicitly.
2. Download only the requested Lower-48 GRIB2 subset into a temporary working
   directory. Raw files never enter the website-facing catalog.
3. Render every requested forecast hour and product into a staging catalog.
4. Validate the manifest, PNGs, sidecars, geographic bounds, and issue-time /
   valid-time relationship. The wrapper also refuses to promote a cycle when
   any requested hour is missing from any product.
5. Atomically replace the catalog directory only after all checks pass.

This means a failed download or incomplete render leaves the previously
reviewed catalog untouched. The browser reads the manifest and does not need to
know how the files were produced. A future scheduled worker or VPS can use the
same command and output contract without changing the Model Lab frontend.

The wrapper is still manual by design. GitHub Actions, object storage, and a
dedicated processing host remain deferred until the local pipeline has been
used enough to measure run time, catalog size, and bandwidth.

`tools/build_scientific_products.py` remains the deterministic renderer at the
center of the local pipeline. Given one local GRIB2 file or a directory of
forecast-hour GRIB2 files and the scientific Python stack, it crops the native
data to the Lower 48 and renders transparent, fixed-extent frames for:

- 2-m temperature, surface wind, and contours where supplied;
- 850-hPa temperature, geopotential-height contours, and wind-vector sidecars;
- 500-hPa geopotential height and wind-vector sidecars;
- mean sea-level pressure and precipitation contours;
- 700-hPa relative humidity with height contours and wind;
- 300-hPa wind speed with height contours and wind.

The script writes a schema-2 manifest plus PNG frames and optional frame-data
sidecars under a run-specific directory. Each run is rendered in a temporary directory and promoted only
after all requested products finish; the manifest is replaced atomically. The
manifest declares WGS84 (`EPSG:4326`) geographic bounds and a Web Mercator
(`EPSG:3857`) render projection. The model values and frame bounds remain
geographic, while the PNG pixels are rendered in the same spherical Mercator
space used by MapLibre. Each frame's bounding box can therefore be used
directly for the MapLibre image corners without the vertical drift that occurs
when a Plate Carrée PNG is placed on a Web Mercator map.
Cartopy map context is retained by default so the scientific frame remains
interpretable on its own; `--scientific-only` is available for a downstream
viewer that supplies all geographic context itself.
The output images preserve the model grid's structure; they do not claim
additional scientific resolution through artificial smoothing. Each sidecar uses a
field-oriented schema: `fields.wind` contains sampled WGS84 u/v components,
while the separate scalar sidecar's `fields.scalarGrid` contains native
latitude/longitude arrays and quantized row-major values for the displayed
temperature, pressure, humidity, height, or wind-speed product. This makes
exact location probes and later dynamic labels possible without
reverse-engineering a PNG. The browser now consumes both sidecars: the
selected-location probe decodes the quantized native grid and uses bilinear
interpolation at the selected WGS84 latitude/longitude. It updates with the
forecast frame and when the selected location changes. Live browser fields
show the nearest returned browser-grid sample and label that limitation
explicitly; they do not imply native-GRIB precision.

The desktop alignment contract is enforced in two places. Model Lab refuses a
fixed artifact whose metadata does not declare WGS84 source coordinates and
EPSG:3857 rendering, rather than silently placing an unknown image into the
map. The local scientific-product validator also checks every published PNG's
pixel aspect against the spherical-Web-Mercator aspect implied by its
geographic bounds. This catches a Plate Carrée frame or stale image before it
can be promoted, while the marker, Cartopy/Natural Earth linework,
OpenMapTiles labels, and model field continue to share MapLibre's single Web
Mercator camera.

The Model Lab now also supports explicit map-probe mode without changing the
site-wide selected location. The user activates `Probe map` beside the
timeline, then clicks or taps a location. The temporary probe marker and card
disappear when probing is stopped. The current product and forecast frame are
read from the same loaded data:
fixed artifacts use bilinear interpolation over the native WGS84 grid, while
live fields identify the nearest returned browser-grid sample. The card shows
the value, units, valid time, coordinates, and method, and can copy or
download a small text report. `Set as selected location` is an explicit action
so an exploratory click cannot silently change the forecast, radar, or model
domain. Nearest-station observations remain a later layer; no new external
station service is used by this probe.

Fixed artifact runs are sorted by declared issue time rather than manifest
array order. Each frame is checked against `issueTime + forecastHour` before
it can enter the timeline; inconsistent frames are skipped and reported in
the run note. The run strip therefore reflects the selected manifest run, not
a hard-coded cycle, and the viewer explicitly discloses when the catalog is
still using its last reviewed run.
The probe does not fetch, upload, publish, or alter production files. The local
pipeline remains intentionally separate from the browser so a future
scheduled/manual data build can be reviewed before generated assets are
committed.

`tools/run_model_pipeline.py` is the repeatable review command. It accepts
approved local input, or it can retrieve a geographic subset of a selected or
latest GFS 0.25-degree cycle from NOAA/NCEP NOMADS into a temporary working
directory. The public download path is explicit and limited to the fields and
Lower-48 bounds needed by the renderer; it does not upload, publish, or run on
a schedule.

The repeatable review loop is:

```bash
python3 tools/run_model_pipeline.py \
  --cycle "YYYY-MM-DD HHZ" \
  --hours "0,3,6,9,12,24,48,72" \
  --output assets/model-products
```

The wrapper stages the current catalog, invokes the renderer, runs the
validator, and atomically swaps the validated catalog into place. The
The default pipeline mode publishes scientific-only frames plus the shared
vector boundary asset. Use `--with-map-context` only when a standalone PNG
needs its own geography. The validator checks schema, run/product/frame
metadata, PNG signatures, valid times, geographic bounds, duplicate forecast
hours, safe frame paths, and
confirms that raw GRIB2 files were not copied into the website-facing
directory. This is the pipeline foundation for later automation: scheduling
and external storage remain separate decisions and are not enabled by the
static site.

The supplied WRF notebooks informed the map styling and field selection: geographic projections, `contourf`, labeled contours, barbs, paired products, and Skew-T conventions. The notebooks are research references, not production data sources.

## Radar rendering boundary

Radar refinement begins immediately after the scalar-probe validation pass,
not after the entire Model Lab roadmap is complete. The next radar work is a
performance and product-quality pass: keep the Lower-48 MapLibre shell, tune
frame prefetch/cache behavior and playback scheduling, improve the dark
basemap's labeled geography, and measure source-tile resolution before
considering a native Level-II decoder. The scalar and radar work remain
separate so a radar experiment cannot destabilize the model-run catalog.

The dedicated radar viewer now uses a MapLibre GL JS WebGL map shell with NOAA/NWS MRMS composite-reflectivity WMS tiles. It starts at a Lower 48 extent, with Northeast and Southern New England quick-zoom presets. MapLibre requests the current frame's 512px tiles for the visible viewport as the user pans or zooms, so the national overview and local storm view use the same source without recreating Leaflet image layers. The timeline follows the WMS-published observation epochs, which are currently about two minutes apart; ImageServer metadata supplies ingest context and remains a fallback. The renderer warms a bounded set of adjacent frame layers, keeps the current frame prominent at 0.90 default opacity, and uses nearest-neighbor resampling so it does not blur or manufacture sub-kilometer structure. Observation age and frame status are kept in the metadata row below the map rather than rewritten over the map during every MapLibre idle event.

Native station Level-II products (base reflectivity, radial velocity, CC/ZDR, differential phase, tilt selection, and gate interrogation) remain a separate WASM decoder phase. The open-source NEXRAD Workbench and `nexrad` projects demonstrate the right architecture: worker-side download/decode, retained sweep data, IndexedDB caching, and GPU/WebGL rendering. Integrating that Rust/WASM engine requires a dedicated build artifact and a larger review than a JavaScript layer swap, so the current UI labels those products as the next engine phase instead of exposing nonfunctional controls.
