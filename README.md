# Southern New England Weather

A static, multi-page weather workspace for GitHub Pages with a responsive forecast dashboard, model comparison tools, radar, observations, and the Connecticut Watershed Explorer.

## Features

- **Branding:** Southern New England Weather
- **Workspace navigation:** Forecast, Radar & Satellite, Model Lab, Observations, and Water & Terrain, plus the existing About, Contact, and Social Media pages
- **Forecast workspace:**
  - Location search + recent searches
  - NWS-backed current conditions, hourly forecast, five-day outlook, alerts, and forecast story
  - Clickable daily cards with a dedicated forecast-detail dialog and hourly chart
  - Radar animation timeline, RainViewer overlay, NWS alerts list + polygons, and observations/meteogram sections
- **Model Lab:** live NOAA/NWS, GFS/RRFS, and ECMWF comparison using normalized provider adapters, selectable model lines, spread calculations, and explicit source/error states
- **Connecticut Watershed Explorer:** live CT DEEP / USGS ArcGIS layers for major and subregional basins, municipalities, rivers, deduplicated labels, popups, PNG export, and print/PDF output

The watershed page is intentionally self-contained in `watershed.html` and `js/watershed.js`. It uses the ArcGIS JavaScript SDK from the CDN and the live ArcGIS FeatureServer services supplied by the V3 source project. The redesign wraps that page in the shared workspace shell without replacing its GIS implementation.

The forecast workspace is still a static client-side app: no API secrets are stored in the repository, and provider failures are surfaced in the interface rather than replaced with fabricated weather values.

## Run locally

```bash
python3 -m http.server 4173
```

Then open `http://localhost:4173/`, `http://localhost:4173/model-lab.html`, or `http://localhost:4173/watershed.html`.

## Deployment

This project is deployed as static files through GitHub Pages. After reviewing the local changes, commit and push them to the branch used by the site, then merge that branch into the configured Pages branch if the repository uses a separate development branch. GitHub Pages may take a short time to rebuild after the push.
