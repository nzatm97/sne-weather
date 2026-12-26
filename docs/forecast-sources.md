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
- Provider: `GFS / RRFS` (via Open-Meteo model endpoint)
  - Endpoint: `https://api.open-meteo.com/v1/gfs`
- Provider: `ECMWF` (via Open-Meteo model endpoint)
  - Endpoint: `https://api.open-meteo.com/v1/ecmwf`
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
- `GFS / RRFS` and `ECMWF IFS` are fetched independently when selected in Model Lab.
- The comparison chart uses the normalized daily maximum temperature for each source; the table reports the selected-source spread for each displayed day.
- The UI does not imply statistical confidence from model disagreement. A spread is a diagnostic comparison, not a probabilistic forecast.
- If one provider fails, its error is listed and the other successful sources remain available.

## Timestamp / timezone behavior
- All “current time” filtering logic for 5-day and hourly display uses `America/New_York`.
- DST is handled via `Intl.DateTimeFormat` timezone conversion helpers.
- NOAA timestamps are parsed from ISO timestamps in period start times.

## Source selector status
- `NOAA / NWS`: fully implemented
- `GFS`: fully implemented via Open-Meteo
- `ECMWF`: fully implemented via Open-Meteo

## Licensing / attribution notes
- NOAA / NWS API: public US government weather data from [weather.gov](https://www.weather.gov/documentation/services-web-api)
- Open-Meteo API: see the [general Open-Meteo documentation](https://open-meteo.com/en/docs), [GFS model documentation](https://open-meteo.com/en/docs/gfs-api), and [ECMWF model documentation](https://open-meteo.com/en/docs/ecmwf-api)
- Open-Meteo's free API is intended for non-commercial use and is rate limited; review the [pricing](https://open-meteo.com/en/pricing) and [terms](https://open-meteo.com/en/terms) before public or high-volume use.
- Keep map and weather data attributions visible where required by upstream providers.

## Known deployment considerations

- Forecast and Model Lab data are browser requests to public provider endpoints. A restrictive Content Security Policy, ad blocker, or provider outage can prevent a source from loading; the interface reports that state.
- Radar uses the existing RainViewer integration and the watershed page uses the existing ArcGIS SDK and FeatureServer services. These are external dependencies and require network access in the deployed browser.
- The app is designed for desktop and mobile Safari, but live end-to-end verification of ArcGIS layers, RainViewer animation, and export output requires testing on the deployed domain because those services were not available in the local browser preview.
