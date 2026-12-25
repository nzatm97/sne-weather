# Southern New England Weather

A static, multi-page weather site for GitHub Pages with a dark, modern dashboard on Home.

## Features

- **Branding:** Southern New England Weather
- **Multi-page layout:** Home, About Us, Contact, Social Media, and Connecticut Watershed Explorer with persistent navigation
- **Home dashboard:**
  - Location search + recent searches
  - Radar animation timeline
  - NWS alerts list + polygons
  - Radar layer toggle with animated RainViewer timeline
  - Premium-style meteogram (temperature, precip probability, wind)
  - 5-day snapshot with colorful Bas Milius SVG weather icons
- **Connecticut Watershed Explorer:** live CT DEEP / USGS ArcGIS layers for major and subregional basins, municipalities, rivers, deduplicated labels, popups, PNG export, and print/PDF output

The watershed page is intentionally self-contained in `watershed.html` and `js/watershed.js`. It uses the ArcGIS JavaScript SDK from the CDN and the live ArcGIS FeatureServer services supplied by the V3 source project.

## Run locally

```bash
python3 -m http.server 4173
```

Then open `http://localhost:4173/` or `http://localhost:4173/watershed.html`.
