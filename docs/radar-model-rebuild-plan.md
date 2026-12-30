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
5. Treat native Level-II station products, velocity, and dual-polarization interrogation as a later decoder/renderer phase rather than exposing nonfunctional controls.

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
4. Model Lab engine proof of concept with one real model run and product.
5. Model timeline, run selection, and product expansion.

## Data and hosting constraints

The first radar phase can use public NOAA services without a paid API key. A continuously refreshed model-tile catalog will eventually require a scheduled preprocessing process and a place to serve generated artifacts. GitHub Pages can host reviewed static artifacts, but it cannot itself perform the recurring GRIB2 download, decode, reprojection, and tile-generation job.

## Current implementation note

The dedicated radar page is the first migration target. The existing forecast-page radar preview remains on its current path temporarily so this change can be reviewed in isolation.
