# SnezWeather Radar and Model Viewer Rebuild Plan

This is the agreed architecture for replacing the current Leaflet-based radar and Model Lab viewers. The referenced products are interaction and design inspiration only; SnezWeather will not embed their pages, graphics, or live content.

## Objective

Build a modern, mobile-friendly scientific map experience with smooth pan/zoom, a reliable timeline, clear model-run metadata, and browser-safe rendering in Safari.

## Architecture

- Use MapLibre GL JS as the shared interactive map shell for Radar and Model Lab.
- Use WebGL-backed raster layers for scientific fields and radar imagery.
- Keep the existing Watershed Explorer architecture unchanged until a separate migration is justified.
- Keep data sources explicit and visible in the interface. Do not hide provider substitutions behind generic labels.

## Radar phases

1. Replace the dedicated radar page's Leaflet image/canvas compositor with a MapLibre raster map.
2. Render NOAA/NWS MRMS composite reflectivity through the public time-enabled WMS layer, using 512px MapLibre raster tile requests that follow the current viewport. Keep the NOAA REST ImageServer for frame metadata and use nearest-time matching when the two published timestamp lists differ by a few seconds.
3. Preserve the Lower 48 overview, regional quick zooms, NWS alert polygons, frame timeline, playback, opacity, timestamps, and fullscreen controls.
4. Add stronger tile-load diagnostics and Safari/mobile verification.
5. Warm a small number of adjacent frames in MapLibre's WebGL raster pipeline, keep playback layers bounded, and pause non-current preloads while the map is moving.
6. Add nationwide NEXRAD station products through the official NOAA/NWS radar-site catalog and lazy station WMS loading. The current public product suite includes SR_BREF reflectivity, SR_BVEL radial velocity, BDHC hydrometeor classification, BOHA one-hour precipitation, and BDSA storm-total precipitation.
7. Treat raw Level-II decoding, velocity, and dual-polarization interrogation as later decoder/renderer phases rather than exposing nonfunctional controls.
8. Preserve the MRMS product's nearest-neighbor display. The approximately 1 km source grid is the scientific resolution ceiling; zooming past it must not be presented as newly resolved information.

## Model Lab phases

1. Define a real model-run catalog: model, run cycle, product, valid forecast hour, source, and availability.
2. Build a first true model-field product from GRIB2-backed data, starting with one reliable model/product combination.
3. Generate georeferenced raster tiles or PMTiles for browser playback rather than requesting a sparse coordinate grid from a public forecast endpoint.
4. Add run selection, forecast-hour slider, play/pause, adjacent-frame preloading, product switching, and accurate run/valid-time labels.
5. Expand to additional models, pressure levels, contours, wind vectors, point sampling, and comparison views after the first engine is stable.

## Delivery order

1. Radar renderer proof of concept: one current MRMS frame visible on the new MapLibre surface.
2. Radar timeline and playback across observation frames.
3. Radar pan/zoom, alert overlays, and mobile/Safari verification.
4. Model Lab shared MapLibre shell with one live official/model field product.
5. Model timeline, run selection, and product expansion.

## Current refinement status

- Radar's default opacity is 0.90, with 0.25× through 10× playback choices.
- Radar playback keeps a bounded active/adjacent-frame cache (three frames ahead, two behind by default) and uses MapLibre WebGL layers rather than requesting a new full image for each step. The current frame remains visible until the next frame's source reports ready, and the scheduler drops catch-up bursts after a slow request.
- The radar timeline now uses the MRMS WMS time dimension as its authoritative observation clock. ImageServer metadata is joined only for ingest/file timestamps and remains the fallback if WMS capabilities are temporarily unavailable. The UI reports the number of published WMS frames and their approximate cadence so a slider step is not mistaken for a new observation when a provider is sparse.
- Radar status messaging is kept in the stable metadata row below the map. Frame changes update the observation age without repeatedly replacing the status message or placing transient notices over the imagery.
- Radar tiles use nearest-neighbor resampling. The source is a quality-controlled MRMS composite grid, not native station Level-II data; higher-fidelity station products remain a separate decoder phase. No artificial temporal or spatial interpolation is enabled in this pass; the completed resolution audit is documented below.
- The radar geography audit is complete. The dark-map overlays now use the active OpenFreeMap/OpenMapTiles source layers directly: water boundaries, state boundaries (`admin_level: 4`), waterways, motorway geometry and route labels, major roads, cities, towns, states, and water names. They are mounted above the radar frame in a deliberate order, so the viewer does not depend on a second basemap or a separate projection. The previous custom boundary fallback used country boundaries (`admin_level: 2`) and the previous label IDs belonged to a different style schema; both paths have been removed.
- The resolution audit confirms that the current MRMS WMS is a roughly 1 km composite product with approximately two-minute published observation epochs. MapLibre's 512px WMS tiles are a delivery format, not additional meteorological detail, and nearest-neighbor resampling is retained to avoid inventing gradients. The station phase now discovers the nationwide NEXRAD site catalog through NOAA/NWS WFS and lazily loads the selected station's SR_BREF, SR_BVEL, BDHC, BOHA, or BDSA WMS timeline. Raw Level-II decoding remains a later phase for variables such as correlation coefficient, differential reflectivity, and KDP.
- Model Lab now uses the same locally vendored MapLibre map shell as Radar. Its live field values remain an explicit Open-Meteo/browser pathway until a reviewed GRIB2-backed product is available.
- Model Lab now defaults to a Lower 48 coverage preset and exposes a run/valid-time strip, forecast-hour slider, quick time jumps, and playback. “Latest available” remains explicitly provider-managed when no reviewed fixed-cycle manifest is published; no cycle timestamp is fabricated in the browser.
- The local model artifact phase is now repeatable end to end. `tools/run_model_pipeline.py` accepts approved local GRIB2 input or retrieves a bounded public NOAA/NCEP GFS subset, stages the existing catalog, renders schema-2 frames, validates the result, and atomically promotes the catalog only after validation. Model Lab consumes that manifest when present and keeps its live-provider fallback when no reviewed artifact has been published. Generated scientific output is intentionally not included in source control without a reviewed local input.
- The repeatable pipeline now has a strict promotion gate: every requested forecast hour must be present in every newly rendered product, issue time and valid time must agree, forecast hours must be monotonic, and the previous reviewed catalog remains untouched if any check fails. The manifest records the pipeline identity and version so a future local worker can be audited without changing the browser contract.
- Model Lab reviewed frames now publish scientific-only PNGs plus one WGS84 Cartopy/Natural Earth boundary asset. MapLibre renders the vector coastlines, states, and borders above the field and below labels, so the location marker and geographic context share the same projection. `--with-map-context` remains available only for standalone figures that need geography baked into the image.
- Model Lab run and product controls are now manifest-driven. A reviewed run exposes only the products and forecast frames it actually publishes; switching back to the live provider restores the live product set. The selected run, product, valid time, probe, and timeline remain tied to the same frame rather than mixing metadata from different sources.

## Data and hosting constraints

The first radar phase can use public NOAA services without a paid API key. A continuously refreshed model-tile catalog will eventually require a scheduled preprocessing process and a place to serve generated artifacts. GitHub Pages can host reviewed static artifacts, but it cannot itself perform the recurring GRIB2 download, decode, reprojection, and tile-generation job.

Keep a future data backend behind stable manifests and provider adapters: model, run cycle, product, valid time, geographic extent, artifact URL, checksum/version, and attribution. The browser should consume those manifests and static tile/PMTiles artifacts; it should not need to know whether they were produced by GitHub Actions, a VPS, or another approved worker. GitHub Actions, object storage such as Cloudflare R2, and a low-cost Linux VPS are future evaluation options only. No paid infrastructure, account changes, secrets, scheduled jobs, or deployment settings are part of the current implementation.

## Current implementation note

The dedicated radar page remains the first migration target. The existing forecast-page radar preview remains on its current path temporarily so this change can be reviewed in isolation. The current agreed core rebuild now includes the dedicated radar product suite plus the repeatable reviewed Model Lab pipeline and manifest-driven controls. Raw Level-II dual-polarization products, recurring automation, object storage, and a dedicated processing host remain separate future phases pending review and measurement.
