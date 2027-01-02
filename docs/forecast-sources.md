# Forecast Sources

## Current implementation

The redesigned site keeps NOAA/NWS as the default user-facing forecast and adds a separate Model Lab for source comparison. Every source is normalized into the same daily/hourly shape before it reaches the UI; provider failures remain visible as source errors.

### Forecast source selector (5-day + hourly)
- Provider: `NOAA / NWS`
- Discovery endpoint: `https://api.weather.gov/points/{lat},{lon}`
- Forecast endpoints discovered from `points` response:
  - `properties.forecast` (daily periods)
  - `properties.forecastHourly` (hourly periods)
  - `properties.forecastGridData` (gridded fields used when available)

### Additional forecast sources (live)
- Provider: `GFS`, `RRFS`, `ECMWF IFS`, `ECMWF AIFS`, or `NBM` (via the Open-Meteo forecast endpoint)
  - Endpoint: `https://api.open-meteo.com/v1/forecast`
  - Model selection is explicit through the `models` parameter; the adapter does not silently substitute a different model.
- Request settings:
  - `timezone=America/New_York`
  - `timeformat=unixtime`
  - Fahrenheit, mph, inch units

### Current conditions and meteogram feed used by the shared dashboard
- Current conditions: nearest available NOAA/NWS observation station discovered through `https://api.weather.gov/points/{lat},{lon}` and its `properties.observationStations` collection.
- Observation endpoint: `https://api.weather.gov/stations/{stationId}/observations/latest`
- Current-card fallback: Open-Meteo's `current` object when the NWS station lookup or observation is unavailable.
- Meteogram plotting data: Open-Meteo `https://api.open-meteo.com/v1/forecast`

The current card labels the station and observation timestamp when the NWS path succeeds. The forecast-source selector controls the hourly/daily forecast panels; it does not silently change the current observation source.

## Forecast page refinement

- The mobile Forecast uses a dedicated app-like presentation based on the approved concept: compact SNEZweather wordmark header, location/observation context inside the current card, current temperature and icon, tonight's weather story, section tabs, a contained hourly forecast, five-day outlook, alerts, radar shortcut, and secondary trend/source sections. The desktop dashboard remains intact.
- The Phase 1 shell pass uses a single Inter-based interface type system, semantic weather colors, consistent vector-style navigation icons, and reserved desktop sidebar geometry. The full logo and collapse control occupy separate layout columns; saved locations scroll within their own sidebar region so they cannot overlap the supporting-page links.
- On mobile, the first five hourly cards form a compact horizontal forecast strip with no page-level horizontal overflow; the hourly panel adds a data-derived temperature trend line and keeps the short source selector beside the heading. The five-day outlook uses compact vertical rows with low/high range bars.
- The mobile location search is opened from the header search icon so the initial screen stays visually close to the concept while location search remains available. The mobile hourly header has a compact source selector; it stays synchronized with the full source selector used on desktop.
- Switching forecast guidance sources displays a loading state while the request is in flight. If the provider fails, the selector returns to the last successful source, the failure is stated explicitly, and current observations remain unchanged.
- The Weather Story now identifies the active forecast guidance source directly below its heading. This is separate from the NOAA/NWS observation and alert source shown in the current-conditions area.
- A local browser validation pass loaded NOAA/NWS, GFS, RRFS, ECMWF IFS, ECMWF AIFS, NOAA AIGFS, and NBM for the default Hartford location. Each successful selection changed the labeled forecast guidance and daily values while the current observation remained NOAA/NWS.

## Units

### NOAA / NWS
- Temperature: Fahrenheit in period objects for US locations
- Wind speed: mph strings (parsed into numeric mph for display)
- Probability of precipitation: percent where available
- Additional grid fields (humidity, cloud cover, rain/snow amounts): shown when present

### Open-Meteo
- Explicitly requested:
  - Temperature: Fahrenheit
  - Wind speed: mph
  - Precipitation: inch

## Refresh / update behavior
- App fetches forecast data on page load and when location changes.
- Daily/hourly display alignment is recomputed in `America/New_York` time.
- ET rollover handling:
  - Minute watcher for ET date/hour boundary changes
  - Scheduled ET-midnight refresh attempt

## Model Lab behavior

- `NOAA / NWS` is the baseline source used for the main forecast workspace.
- `GFS`, `RRFS`, `ECMWF IFS`, `ECMWF AIFS`, and `NBM` are fetched independently when selected in Model Lab.
- The default Model Lab map is NWS/NDFD official gridded temperature guidance. It is intentionally labeled as guidance rather than an individual model run.
- The comparison chart uses the selected normalized hourly variable; the table reports the mean and range of available hourly values for each displayed day.
- The UI does not imply statistical confidence from model disagreement. A spread is a diagnostic comparison, not a probabilistic forecast.
- If one provider fails, its error is listed and the other successful sources remain available.

## Timestamp / timezone behavior
- All “current time” filtering logic for 5-day and hourly display uses `America/New_York`.
- DST is handled via `Intl.DateTimeFormat` timezone conversion helpers.
- NOAA timestamps are parsed from ISO timestamps in period start times.

## Source selector status
- `NOAA / NWS`: fully implemented
- `GFS`: fully implemented via Open-Meteo
- `RRFS`: implemented and validated for the Southern New England point-comparison workflow
- `ECMWF IFS`: fully implemented via Open-Meteo
- `ECMWF AIFS`: implemented and validated for the Southern New England point-comparison workflow
- `NOAA AIGFS`: implemented through the explicit Open-Meteo model selector and available in Model Lab point comparison
- `NBM`: implemented and validated for the Southern New England point-comparison workflow
- `ICON`, `GEM / GDPS`, and ensemble distributions: cataloged as planned; not selectable as live model lines yet

## Spatial viewer

- Official layer: NWS National Digital Forecast Database 2 m temperature raster
  - Service: `https://mapservices.weather.noaa.gov/raster/rest/services/NDFD/NDFD_temp/MapServer`
- Model layers: GFS, RRFS, ECMWF IFS, ECMWF AIFS, NOAA AIGFS, and NBM
  - Endpoint: `https://api.open-meteo.com/v1/forecast`
  - Model-specific identifiers are passed through the `models` parameter.
- The viewer requests a denser regular regional grid in bounded batches, then uses a mounted Canvas renderer to interpolate the returned values for continuous fills and draw labeled contours/wind vectors where the provider supplies the supporting fields. This improves presentation and makes the scientific structure visible, but it does not create native resolution beyond the provider's model grid.
- Products: temperature, apparent temperature, dew point, wind speed, wind gusts, sea-level pressure, hourly precipitation, snowfall, 850-hPa temperature, 500-hPa geopotential height, 500-hPa temperature, 700-hPa relative humidity, 300-hPa wind speed, and CAPE where the selected model supplies the variable.
- Interaction: model/product/region selectors, forecast-hour slider, previous/next frame, play/pause, opacity, dynamic legend, labeled contours, wind vectors, and saved-location marker.
- RRFS and NBM are CONUS products. When the broader Northeast extent is selected, their field view is constrained to the Southern New England coverage area so the API is not asked for unsupported Canadian/ocean grid cells.

## Radar workspace

- Provider: NOAA/NWS MRMS time-enabled composite-reflectivity WMS, with the existing NOAA ImageServer retained for ingest/file metadata and fallback frame discovery.
- Product: national composite reflectivity mosaic, not native individual-radar Level-II data.
- Published service behavior: the WMS time dimension currently advertises approximately two-minute observation epochs over a moving recent window. The composite WMS advertises a 1 km x 1 km quality-controlled MRMS grid; the frontend uses 512px viewport tiles and does not claim more resolution than the provider field.
- The dedicated radar viewer uses a MapLibre GL JS WebGL map shell and exposes NOAA's time-enabled OpenGeo WMS layers as 512px raster tile sources. The map requests only the tiles needed for the current viewport, while the timeline selects the chosen product's WMS-published observation epoch. It labels observation time, age, and provider ingest time where available. A bounded cache warms adjacent frames during playback and pauses non-current preloads while the map is moving. ImageServer metadata is joined to MRMS composite-reflectivity epochs only for ingest/file context; other MRMS products use their WMS time dimension directly.
- The viewer uses nearest-neighbor raster resampling intentionally. MRMS reflectivity, precipitation type, and echo-top mosaics are approximately 1 km quality-controlled products; zooming beyond that scale can enlarge pixels but cannot recover native station Level-II detail. Smoothing would look more polished but would misrepresent the observation field.
- The dark radar map keeps geography readable using the active OpenFreeMap/OpenMapTiles vector source above the raster: water boundaries, state boundaries, waterways, motorway and major-road geometry, route labels, city/town/state labels, and water names. State lines use the source's `admin_level=4` layer rather than a country-boundary fallback, and all of these overlays share the basemap's WGS84/Web-Mercator geometry so no second projection is introduced.
- NWS alert polygons are requested separately from the public `api.weather.gov` active-alert feed. The dedicated viewer uses NOAA/NWS's public `nws:radar_sites` WFS catalog to populate all available U.S. NEXRAD sites lazily, then requests only the selected site's WMS capabilities and timeline. Station products include SR_BREF reflectivity, SR_BVEL radial velocity, BDHC hydrometeor classification, BOHA one-hour precipitation, and BDSA storm-total precipitation. These are native station display products with their own WMS time dimensions; they are not artificial zooming of MRMS. Correlation coefficient, differential reflectivity, KDP, and point interrogation remain future raw Level-II/decoder work because they are not exposed in the current public station WMS product catalog.

## Licensing / attribution notes
- NOAA / NWS API: public US government weather data from [weather.gov](https://www.weather.gov/documentation/services-web-api)
- Open-Meteo API: see the [general Open-Meteo documentation](https://open-meteo.com/en/docs), [GFS model documentation](https://open-meteo.com/en/docs/gfs-api), [ECMWF model documentation](https://open-meteo.com/en/docs/ecmwf-api), and [ensemble documentation](https://open-meteo.com/en/docs/ensemble-api)
- NDFD map: National Weather Service [NDFD metadata](https://www.weather.gov/gis/ndfd_metadata.html) and the [temperature MapServer](https://mapservices.weather.noaa.gov/raster/rest/services/NDFD/NDFD_temp/MapServer)
- Open-Meteo's free API is intended for non-commercial use and is rate limited; review the [pricing](https://open-meteo.com/en/pricing) and [terms](https://open-meteo.com/en/terms) before public or high-volume use.
- Keep map and weather data attributions visible where required by upstream providers.

## Known deployment considerations

- Forecast and Model Lab data are browser requests to public provider endpoints. A restrictive Content Security Policy, ad blocker, or provider outage can prevent a source from loading; the interface reports that state.
- Radar uses NOAA/NWS MRMS and the watershed page uses the existing ArcGIS SDK and FeatureServer services. These are external data dependencies and require network access in the deployed browser.
- MapLibre GL JS and Chart.js are served from `assets/vendor/` instead of third-party script CDNs, so the dedicated radar, Model Lab map, meteogram, and comparison chart do not depend on third-party JavaScript execution at page load. Legacy Leaflet assets remain in the repository but are no longer loaded by the Forecast page.
- Open-Meteo's free endpoint is non-commercial under its current terms; if SnezWeather becomes an advertising or paid product, the model API licensing and endpoint choice must be reviewed before continued public use.
- Local verification from the previous iteration confirmed the existing six live point-comparison providers, selectable spatial model layers, product switching, mobile/desktop layout behavior, radar frame loading, and watershed ArcGIS layer/label connection. The SnezWeather 4.0 radar rebuild remains subject to the local verification pass described in the handoff report.
- The current redesign remains dark-first; a separate light theme switch was not added in this iteration.
