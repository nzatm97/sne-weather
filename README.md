# Southern New England Weather

A static, multi-page weather workspace for GitHub Pages with a responsive forecast dashboard, model comparison tools, radar, observations, and the Connecticut Watershed Explorer.

## Features

- **Branding:** SnezWeather / Southern New England Weather, with a shared responsive workspace shell, collapsible desktop navigation, mobile header, mobile bottom navigation, and a mobile utility menu for secondary pages
- **Workspace navigation:** Forecast, Radar, Model Lab, Observations, and Water & Terrain, plus the About, Source Notes, Contact, and Social Media pages
- **Forecast workspace:**
  - Location search + recent searches
  - NWS-backed current conditions, hourly forecast, five-day outlook, alerts, and forecast story
  - Clickable daily cards with a dedicated forecast-detail dialog and hourly chart
  - Dedicated NOAA/NWS MRMS radar workspace with composite-reflectivity animation, four-hour history, data-age indicators, opacity, NWS alert polygons, and a lightweight forecast-page radar preview
- **Model Lab:** selectable NWS/NDFD, GFS, RRFS, ECMWF IFS, ECMWF AIFS, NOAA AIGFS, and NBM spatial fields with forecast-hour controls, pressure-level products where a provider supplies them, regional sampled-grid tooltips, plus live point comparisons using normalized provider adapters, selectable variables, metadata, charts, and explicit source/error states
- **Connecticut Watershed Explorer:** live CT DEEP / USGS ArcGIS layers for major and subregional basins, municipalities, rivers, deduplicated labels, popups, PNG export, and print/PDF output

The watershed page is intentionally self-contained in `watershed.html` and `js/watershed.js`. It uses the ArcGIS JavaScript SDK from the CDN and the live ArcGIS FeatureServer services supplied by the V3 source project. The redesign wraps that page in the shared workspace shell without replacing its GIS implementation.

The forecast workspace is still a static client-side app: no API secrets are stored in the repository, and provider failures are surfaced in the interface rather than replaced with fabricated weather values.

The Model Lab distinguishes official guidance from raw model output. The NWS/NDFD map is an official raster product; the other spatial layers use explicitly selected Open-Meteo model outputs requested at regional grid-cell coordinates. Models that have not passed provider validation remain visible in the catalog as planned rather than being presented as available.

## Run locally

```bash
python3 -m http.server 4173
```

Then open `http://localhost:4173/`, `http://localhost:4173/radar.html`, `http://localhost:4173/model-lab.html`, or `http://localhost:4173/watershed.html`.

## Deployment

This project is deployed as static files through GitHub Pages. These changes have not been deployed by Codex. After reviewing the local changes, commit and push them to the branch used by the site, then merge that branch into the configured Pages branch if the repository uses a separate development branch. GitHub Pages may take a short time to rebuild after the push.
