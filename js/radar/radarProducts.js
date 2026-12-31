const NOAA_CONUS_WMS = 'https://opengeo.ncep.noaa.gov/geoserver/conus/ows';

const LEGENDS = {
  reflectivity: {
    title: 'Reflectivity · dBZ',
    gradient: 'linear-gradient(90deg, #b7e6ff 0%, #5db6ff 16%, #2b75c6 31%, #21c764 46%, #ffea00 61%, #ff8d00 75%, #f33 87%, #f0f 95%, #fff 100%)',
    labels: ['0', '10', '20', '30', '40', '50', '60+']
  },
  velocity: {
    title: 'Radial velocity · kt',
    gradient: 'linear-gradient(90deg, #5b2ca0 0%, #2d8fd5 22%, #dcecf4 48%, #fff 50%, #f6b64a 72%, #d92f3f 100%)',
    labels: ['-64', '-32', '0', '32', '64']
  },
  precipType: {
    title: 'Precipitation type',
    gradient: 'linear-gradient(90deg, #8bd3ff 0%, #3b82f6 23%, #a78bfa 42%, #f6c453 63%, #ef6c57 82%, #e8edf2 100%)',
    labels: ['Snow', 'Ice', 'Mix', 'Rain', 'Hail']
  },
  hydrometeor: {
    title: 'Hydrometeor classification',
    gradient: 'linear-gradient(90deg, #6ec6ff 0%, #4f86c6 18%, #7bd389 38%, #f6c453 58%, #ef8354 78%, #d94f70 100%)',
    labels: ['Clear', 'Rain', 'Ice', 'Hail', 'Snow']
  },
  precipitation: {
    title: 'Accumulation · in',
    gradient: 'linear-gradient(90deg, #d9f0ff 0%, #77c7e8 24%, #2674bb 47%, #35b779 67%, #ffd166 83%, #e85d04 100%)',
    labels: ['0', '0.01', '0.10', '0.50', '1.00', '2+']
  },
  echoTops: {
    title: 'Echo tops · kft',
    gradient: 'linear-gradient(90deg, #d8dbe2 0%, #7fa7d9 20%, #4267b2 42%, #5a2ca0 61%, #f6c453 79%, #ef6c57 100%)',
    labels: ['0', '10', '20', '30', '40', '50+']
  }
};

export const MRMS_PRODUCTS = [
  {
    id: 'mrms-reflectivity',
    scope: 'national',
    label: 'MRMS composite reflectivity',
    shortLabel: 'MRMS CREF',
    description: 'Composite reflectivity',
    resolution: 'MRMS ~1 km · nearest',
    legend: LEGENDS.reflectivity,
    source: {
      endpoint: NOAA_CONUS_WMS,
      layer: 'conus_cref_qcd',
      style: 'radar_reflectivity',
      attribution: 'NOAA/NWS MRMS'
    }
  },
  {
    id: 'mrms-base-reflectivity',
    scope: 'national',
    label: 'MRMS base reflectivity · 1 km',
    shortLabel: 'MRMS BREF',
    description: 'Base reflectivity',
    resolution: 'MRMS ~1 km · nearest',
    legend: LEGENDS.reflectivity,
    source: {
      endpoint: NOAA_CONUS_WMS,
      layer: 'conus_bref_qcd',
      style: 'radar_reflectivity',
      attribution: 'NOAA/NWS MRMS'
    }
  },
  {
    id: 'mrms-precip-type',
    scope: 'national',
    label: 'MRMS precipitation type',
    shortLabel: 'MRMS PCPN TYP',
    description: 'Precipitation type',
    resolution: 'MRMS ~1 km · categorical',
    legend: LEGENDS.precipType,
    source: {
      endpoint: NOAA_CONUS_WMS,
      layer: 'conus_pcpn_typ',
      style: 'radar_precip_type',
      attribution: 'NOAA/NWS MRMS'
    }
  },
  {
    id: 'mrms-echo-tops',
    scope: 'national',
    label: 'MRMS enhanced echo tops',
    shortLabel: 'MRMS NEET V18',
    description: 'Enhanced echo tops',
    resolution: 'MRMS ~1 km · echo tops',
    legend: LEGENDS.echoTops,
    source: {
      endpoint: NOAA_CONUS_WMS,
      layer: 'conus_neet_v18',
      style: 'radar_echo_tops',
      attribution: 'NOAA/NWS MRMS'
    }
  }
];

export const STATION_PRODUCTS = [
  {
    id: 'station-reflectivity',
    scope: 'station',
    label: 'NEXRAD station reflectivity · SR_BREF',
    shortLabel: 'SR_BREF',
    description: 'Super-resolution base reflectivity',
    resolution: 'NEXRAD SR_BREF · station WMS',
    layerSuffix: 'sr_bref',
    style: 'radar_reflectivity',
    legend: LEGENDS.reflectivity
  },
  {
    id: 'station-velocity',
    scope: 'station',
    label: 'NEXRAD station velocity · SR_BVEL',
    shortLabel: 'SR_BVEL',
    description: 'Super-resolution base radial velocity',
    resolution: 'NEXRAD SR_BVEL · station WMS',
    layerSuffix: 'sr_bvel',
    style: 'radar_velocity',
    legend: LEGENDS.velocity
  },
  {
    id: 'station-hydrometeor',
    scope: 'station',
    label: 'NEXRAD hydrometeor classification · BDHC',
    shortLabel: 'BDHC',
    description: 'Dual-polarization hydrometeor classification',
    resolution: 'NEXRAD BDHC · station WMS',
    layerSuffix: 'bdhc',
    style: 'radar_bdhc',
    legend: LEGENDS.hydrometeor
  },
  {
    id: 'station-one-hour-precip',
    scope: 'station',
    label: 'NEXRAD one-hour precipitation · BOHA',
    shortLabel: 'BOHA',
    description: 'One-hour precipitation accumulation',
    resolution: 'NEXRAD BOHA · station WMS',
    layerSuffix: 'boha',
    style: 'radar_boha',
    legend: LEGENDS.precipitation
  },
  {
    id: 'station-storm-total-precip',
    scope: 'station',
    label: 'NEXRAD storm-total precipitation · BDSA',
    shortLabel: 'BDSA',
    description: 'Storm-total precipitation accumulation',
    resolution: 'NEXRAD BDSA · station WMS',
    layerSuffix: 'bdsa',
    style: 'radar_bdsa',
    legend: LEGENDS.precipitation
  }
];

export const RADAR_PRODUCTS = [...MRMS_PRODUCTS, ...STATION_PRODUCTS];

export function getRadarProduct(productId) {
  return RADAR_PRODUCTS.find((product) => product.id === productId) || MRMS_PRODUCTS[0];
}

