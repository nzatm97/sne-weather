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

### Additional weather feed used by the shared dashboard
- Provider: Open-Meteo (current conditions + meteogram chart)
- Endpoint: `https://api.open-meteo.com/v1/forecast`
- Used for:
  - Current conditions panel
  - Meteogram plotting data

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
- `NBM`: implemented and validated for the Southern New England point-comparison workflow
- `ICON`, `GEM / GDPS`, and ensemble distributions: cataloged as planned; not selectable as live model lines yet

## Spatial viewer

- Official layer: NWS National Digital Forecast Database 2 m temperature raster
  - Service: `https://mapservices.weather.noaa.gov/raster/rest/services/NDFD/NDFD_temp/MapServer`
- Model layers: GFS, RRFS, ECMWF IFS, ECMWF AIFS, and NBM
  - Endpoint: `https://api.open-meteo.com/v1/forecast`
  - Model-specific identifiers are passed through the `models` parameter.
  - The viewer requests a regional set of coordinates in one call and renders each returned model grid-cell value as a colored map cell. It does not interpolate or invent values between cells.
- Products: temperature, apparent temperature, dew point, wind speed, wind gusts, sea-level pressure, hourly precipitation, and snowfall where the selected model supplies the variable.
- Interaction: model/product/region selectors, forecast-hour slider, previous/next frame, play/pause, opacity, dynamic legend, tooltips, and saved-location marker.
- RRFS and NBM are CONUS products. When the broader Northeast extent is selected, their field view is constrained to the Southern New England coverage area so the API is not asked for unsupported Canadian/ocean grid cells.

## Licensing / attribution notes
- NOAA / NWS API: public US government weather data from [weather.gov](https://www.weather.gov/documentation/services-web-api)
- Open-Meteo API: see the [general Open-Meteo documentation](https://open-meteo.com/en/docs), [GFS model documentation](https://open-meteo.com/en/docs/gfs-api), [ECMWF model documentation](https://open-meteo.com/en/docs/ecmwf-api), and [ensemble documentation](https://open-meteo.com/en/docs/ensemble-api)
- NDFD map: National Weather Service [NDFD metadata](https://www.weather.gov/gis/ndfd_metadata.html) and the [temperature MapServer](https://mapservices.weather.noaa.gov/raster/rest/services/NDFD/NDFD_temp/MapServer)
- Open-Meteo's free API is intended for non-commercial use and is rate limited; review the [pricing](https://open-meteo.com/en/pricing) and [terms](https://open-meteo.com/en/terms) before public or high-volume use.
- Keep map and weather data attributions visible where required by upstream providers.

## Known deployment considerations

- Forecast and Model Lab data are browser requests to public provider endpoints. A restrictive Content Security Policy, ad blocker, or provider outage can prevent a source from loading; the interface reports that state.
- Radar uses the existing RainViewer integration and the watershed page uses the existing ArcGIS SDK and FeatureServer services. These are external data dependencies and require network access in the deployed browser.
- Leaflet and Chart.js are now served from `assets/vendor/` instead of third-party script CDNs, so the forecast map, radar, Model Lab map, meteogram, and comparison chart do not depend on external JavaScript execution at page load.
- Local verification confirmed all six live point-comparison providers, all six selectable spatial model layers, product switching, mobile/desktop layout behavior, radar frame loading, and the watershed ArcGIS layer/label connection.
- The current redesign remains dark-first; a separate light theme switch was not added in this iteration.
