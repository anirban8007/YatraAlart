/**
 * YatraAlert v2.1 — Strict Modality Classifier & Kolkata/Regional Transit Network Graph
 *
 * Hard invariant:
 *   A single transit leg may ONLY connect two stations sharing the EXACT SAME
 *   `modality_class` and verified line/network path. Cross-modality transitions
 *   (e.g. SUBURBAN_RAIL <-> METRO) MUST pass through an explicit WALK_TRANSFER edge.
 */

import { distanceM } from '../utils/haversine.js';
import { MODALITY_CLASS } from './transitTaxonomy.js';

const METRO_NAME_OR_TAG_RE = /\b(metro|subway|mrts|underground|kmrc|dmrc|bmrcl|cmrl|hmrl|mmrc)\b/i;
const RRTS_NAME_RE = /\b(rrts|namo\s*bharat|rapid\s*rail|rapidx|ncrtc)\b/i;
const SUBURBAN_HINT_RE = /\b(suburban|emu|local|memu|mmts|circular\s*rail|commuter)\b/i;
const BUS_HINT_RE = /\b(bus\s*stop|bus\s*stand|bus\s*station|bus\s*terminus|isbt)\b/i;

/**
 * Strictly classifies a station using its name and optional OSM/provider tags.
 * NEVER classifies a station containing "metro" (e.g. "Karunamoyee Metro Railway Station")
 * as SUBURBAN_RAIL or MAINLINE_RAIL.
 */
export function classifyStationModality(name = '', tags = {}) {
  const n = String(name || '');
  const t = tags || {};
  const stationTag = String(t.station || '').toLowerCase();
  const railwayTag = String(t.railway || '').toLowerCase();
  const serviceTag = String(t.service || '').toLowerCase();
  const networkTag = String(t.network_id || t.network || '').toUpperCase();
  const highwayTag = String(t.highway || '').toLowerCase();
  const amenityTag = String(t.amenity || '').toLowerCase();
  const combinedHint = [n, t.city, t.description, t.operator].filter(Boolean).join(' ');

  // 1. METRO ALWAYS wins over generic "Railway Station" wording
  if (
    stationTag === 'subway' ||
    railwayTag === 'subway' ||
    railwayTag === 'subway_entrance' ||
    METRO_NAME_OR_TAG_RE.test(n) ||
    METRO_NAME_OR_TAG_RE.test(String(t.operator || ''))
  ) {
    return MODALITY_CLASS.METRO;
  }

  // 2. RRTS / Namo Bharat
  if (RRTS_NAME_RE.test(combinedHint)) {
    return MODALITY_CLASS.RRTS;
  }

  // 3. Explicit Bus stops
  if (highwayTag === 'bus_stop' || amenityTag === 'bus_station' || (BUS_HINT_RE.test(n) && !/\b(rail|railway|junction)\b/i.test(n))) {
    return MODALITY_CLASS.BUS;
  }

  // 4. Suburban Rail vs Mainline Rail
  if (
    serviceTag === 'suburban' ||
    networkTag === 'ER_SEALDAH' ||
    SUBURBAN_HINT_RE.test(combinedHint)
  ) {
    return MODALITY_CLASS.SUBURBAN_RAIL;
  }

  if (railwayTag === 'rail' || railwayTag === 'station' || /\b(rail|railway|junction|halt|terminus)\b/i.test(n)) {
    return MODALITY_CLASS.MAINLINE_RAIL;
  }

  return MODALITY_CLASS.MAINLINE_RAIL;
}

export const TRANSIT_STATIONS_LIST = Object.freeze([
  // ── Suburban Rail — ER Sealdah Division (SUBURBAN_RAIL) ──
  { station_id: 'sub:er:sealdah', name: 'Sealdah', lat: 22.56700, lng: 88.37100, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:bidhannagar_road', name: 'Bidhannagar Road', lat: 22.58560, lng: 88.38600, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:dum_dum_jn', name: 'Dum Dum Junction', lat: 22.62065, lng: 88.39328, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:dum_dum_cant', name: 'Dum Dum Cantonment', lat: 22.63649, lng: 88.41202, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:durganagar', name: 'Durganagar', lat: 22.65050, lng: 88.41922, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:birati', name: 'Birati', lat: 22.66432, lng: 88.42750, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:bisharpara', name: 'Bisharpara Kodaliya', lat: 22.67668, lng: 88.43495, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:new_barrackpore', name: 'New Barrackpore', lat: 22.68200, lng: 88.44100, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:madhyamgram', name: 'Madhyamgram', lat: 22.69478, lng: 88.45302, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:hridaypur', name: 'Hridaypur', lat: 22.71100, lng: 88.47000, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:barasat_jn', name: 'Barasat Junction', lat: 22.72419, lng: 88.48344, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:bamangachhi', name: 'Bamangachhi', lat: 22.74180, lng: 88.50460, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:dattapukur', name: 'Dattapukur', lat: 22.76870, lng: 88.54014, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:habra', name: 'Habra', lat: 22.83600, lng: 88.66000, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:bangaon_jn', name: 'Bangaon Junction', lat: 23.04400, lng: 88.82800, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },

  // Sealdah–Ranaghat Main Line
  { station_id: 'sub:er:belgharia', name: 'Belgharia', lat: 22.66136, lng: 88.38921, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:agarpara', name: 'Agarpara', lat: 22.68288, lng: 88.38536, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:sodepur', name: 'Sodepur', lat: 22.69964, lng: 88.38230, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:khardaha', name: 'Khardaha', lat: 22.72060, lng: 88.37880, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:titagarh', name: 'Titagarh', lat: 22.73930, lng: 88.37520, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:barrackpore', name: 'Barrackpore', lat: 22.76300, lng: 88.37500, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:naihati', name: 'Naihati', lat: 22.89000, lng: 88.42000, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:kalyani', name: 'Kalyani', lat: 22.97460, lng: 88.44550, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:ranaghat', name: 'Ranaghat', lat: 23.17630, lng: 88.57200, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },

  // Sealdah South
  { station_id: 'sub:er:ballygunge', name: 'Ballygunge', lat: 22.52800, lng: 88.36620, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:jadavpur', name: 'Jadavpur', lat: 22.49550, lng: 88.37090, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:garia', name: 'Garia', lat: 22.46330, lng: 88.39320, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:sonarpur', name: 'Sonarpur', lat: 22.43910, lng: 88.42880, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },
  { station_id: 'sub:er:baruipur', name: 'Baruipur', lat: 22.35960, lng: 88.43160, modality_class: MODALITY_CLASS.SUBURBAN_RAIL, network_id: 'ER_SEALDAH' },

  // ── Mainline / Howrah Hubs (MAINLINE_RAIL) ──
  { station_id: 'main:er:howrah_jn', name: 'Howrah Junction', lat: 22.58390, lng: 88.34260, modality_class: MODALITY_CLASS.MAINLINE_RAIL, network_id: 'ER_HOWRAH' },
  { station_id: 'main:er:bandel', name: 'Bandel', lat: 22.92250, lng: 88.37880, modality_class: MODALITY_CLASS.MAINLINE_RAIL, network_id: 'ER_HOWRAH' },
  { station_id: 'main:er:barddhaman', name: 'Barddhaman', lat: 23.25040, lng: 87.86920, modality_class: MODALITY_CLASS.MAINLINE_RAIL, network_id: 'ER_HOWRAH' },
  { station_id: 'main:er:rampurhat', name: 'Rampurhat', lat: 24.17550, lng: 87.78150, modality_class: MODALITY_CLASS.MAINLINE_RAIL, network_id: 'ER_HOWRAH' },
  { station_id: 'main:er:nalhati', name: 'Nalhati', lat: 24.29430, lng: 87.82600, modality_class: MODALITY_CLASS.MAINLINE_RAIL, network_id: 'ER_HOWRAH' },
  { station_id: 'main:ser:kharagpur', name: 'Kharagpur', lat: 22.33960, lng: 87.32640, modality_class: MODALITY_CLASS.MAINLINE_RAIL, network_id: 'SER_KGP' },

  // ── Kolkata Metro Blue Line (METRO, KOL_METRO_BLUE) ──
  { station_id: 'metro:blue:dakshineswar', name: 'Dakshineswar', lat: 22.65240, lng: 88.36120, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:baranagar', name: 'Baranagar', lat: 22.65220, lng: 88.37200, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:noapara', name: 'Noapara', lat: 22.63940, lng: 88.39320, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:dum_dum', name: 'Dum Dum Metro', lat: 22.62090, lng: 88.39240, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:belgachia', name: 'Belgachia', lat: 22.60610, lng: 88.38560, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:shyambazar', name: 'Shyambazar', lat: 22.60120, lng: 88.37360, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:sovabazar', name: 'Sovabazar Sutanuti', lat: 22.59590, lng: 88.36520, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:girish_park', name: 'Girish Park', lat: 22.58690, lng: 88.36320, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:mg_road', name: 'Mahatma Gandhi Road', lat: 22.58000, lng: 88.36160, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:central', name: 'Central', lat: 22.57280, lng: 88.35910, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:chandni_chowk', name: 'Chandni Chowk', lat: 22.56700, lng: 88.35470, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:esplanade', name: 'Esplanade (Blue)', lat: 22.56480, lng: 88.35160, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:park_street', name: 'Park Street', lat: 22.55540, lng: 88.35120, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:maidan', name: 'Maidan', lat: 22.54990, lng: 88.34890, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:rabindra_sadan', name: 'Rabindra Sadan', lat: 22.54160, lng: 88.34690, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:netaji_bhavan', name: 'Netaji Bhavan', lat: 22.53380, lng: 88.34580, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:jatin_das_park', name: 'Jatin Das Park', lat: 22.52450, lng: 88.34630, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:kalighat', name: 'Kalighat', lat: 22.51770, lng: 88.34600, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:rabindra_sarobar', name: 'Rabindra Sarobar', lat: 22.50740, lng: 88.34460, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:uttam_kumar', name: 'Mahanayak Uttam Kumar', lat: 22.49500, lng: 88.34510, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:netaji', name: 'Netaji', lat: 22.48100, lng: 88.35430, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:surya_sen', name: 'Masterda Surya Sen', lat: 22.47300, lng: 88.36380, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:gitanjali', name: 'Gitanjali', lat: 22.46850, lng: 88.37210, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:kavi_nazrul', name: 'Kavi Nazrul', lat: 22.46730, lng: 88.38120, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:shahid_khudiram', name: 'Shahid Khudiram', lat: 22.46590, lng: 88.39100, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },
  { station_id: 'metro:blue:kavi_subhash', name: 'Kavi Subhash', lat: 22.47280, lng: 88.39820, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_BLUE' },

  // ── Kolkata Metro Green Line (METRO, KOL_METRO_GREEN) ──
  { station_id: 'metro:green:howrah_maidan', name: 'Howrah Maidan', lat: 22.58310, lng: 88.33230, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:howrah', name: 'Howrah Metro', lat: 22.58290, lng: 88.34210, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:mahakaran', name: 'Mahakaran', lat: 22.57340, lng: 88.34740, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:esplanade', name: 'Esplanade (Green)', lat: 22.56530, lng: 88.35260, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:sealdah', name: 'Sealdah Metro', lat: 22.56720, lng: 88.37200, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:phoolbagan', name: 'Phoolbagan', lat: 22.57250, lng: 88.39320, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:salt_lake_stadium', name: 'Salt Lake Stadium', lat: 22.56980, lng: 88.40700, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:bengal_chemical', name: 'Bengal Chemical', lat: 22.57780, lng: 88.40410, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:city_centre', name: 'City Centre', lat: 22.58820, lng: 88.40770, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:central_park', name: 'Central Park', lat: 22.58980, lng: 88.41900, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:karunamoyee', name: 'Karunamoyee Metro', lat: 22.58610, lng: 88.42160, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },
  { station_id: 'metro:green:sector_v', name: 'Salt Lake Sector V', lat: 22.57970, lng: 88.43160, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_GREEN' },

  // ── Kolkata Metro Orange Line (METRO, KOL_METRO_ORANGE) ──
  { station_id: 'metro:orange:kavi_subhash', name: 'Kavi Subhash (Orange)', lat: 22.47240, lng: 88.39900, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_ORANGE' },
  { station_id: 'metro:orange:satyajit_ray', name: 'Satyajit Ray', lat: 22.48570, lng: 88.39850, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_ORANGE' },
  { station_id: 'metro:orange:jyotirindra_nandi', name: 'Jyotirindra Nandi', lat: 22.49590, lng: 88.39950, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_ORANGE' },
  { station_id: 'metro:orange:kavi_sukanta', name: 'Kavi Sukanta', lat: 22.50230, lng: 88.40090, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_ORANGE' },
  { station_id: 'metro:orange:ruby', name: 'Hemanta Mukhopadhyay (Ruby)', lat: 22.51220, lng: 88.40180, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_ORANGE' },
  { station_id: 'metro:orange:beleghata', name: 'Beleghata', lat: 22.55970, lng: 88.40240, modality_class: MODALITY_CLASS.METRO, network_id: 'KOL_METRO_ORANGE' },
]);

export const STATION_BY_ID = Object.freeze(
  Object.fromEntries(TRANSIT_STATIONS_LIST.map((s) => [s.station_id, s]))
);

export const TRANSIT_LINES = Object.freeze([
  {
    line_id: 'ER_SDAH_BNJ',
    line_name: 'Sealdah–Barasat–Bangaon Local',
    line_color: '#d97706',
    modality_class: MODALITY_CLASS.SUBURBAN_RAIL,
    network_id: 'ER_SEALDAH',
    avg_speed_kmh: 38,
    stations: [
      'sub:er:sealdah',
      'sub:er:bidhannagar_road',
      'sub:er:dum_dum_jn',
      'sub:er:dum_dum_cant',
      'sub:er:durganagar',
      'sub:er:birati',
      'sub:er:bisharpara',
      'sub:er:new_barrackpore',
      'sub:er:madhyamgram',
      'sub:er:hridaypur',
      'sub:er:barasat_jn',
      'sub:er:bamangachhi',
      'sub:er:dattapukur',
      'sub:er:habra',
      'sub:er:bangaon_jn',
    ],
  },
  {
    line_id: 'ER_SDAH_RHA',
    line_name: 'Sealdah–Ranaghat Main Local',
    line_color: '#b45309',
    modality_class: MODALITY_CLASS.SUBURBAN_RAIL,
    network_id: 'ER_SEALDAH',
    avg_speed_kmh: 42,
    stations: [
      'sub:er:sealdah',
      'sub:er:bidhannagar_road',
      'sub:er:dum_dum_jn',
      'sub:er:belgharia',
      'sub:er:agarpara',
      'sub:er:sodepur',
      'sub:er:khardaha',
      'sub:er:titagarh',
      'sub:er:barrackpore',
      'sub:er:naihati',
      'sub:er:kalyani',
      'sub:er:ranaghat',
    ],
  },
  {
    line_id: 'ER_SDAH_SOUTH',
    line_name: 'Sealdah South Local',
    line_color: '#c2410c',
    modality_class: MODALITY_CLASS.SUBURBAN_RAIL,
    network_id: 'ER_SEALDAH',
    avg_speed_kmh: 38,
    stations: [
      'sub:er:sealdah',
      'sub:er:ballygunge',
      'sub:er:jadavpur',
      'sub:er:garia',
      'sub:er:sonarpur',
      'sub:er:baruipur',
    ],
  },
  {
    line_id: 'ER_HWH_MAIN',
    line_name: 'Howrah Mainline',
    line_color: '#92400e',
    modality_class: MODALITY_CLASS.MAINLINE_RAIL,
    network_id: 'ER_HOWRAH',
    avg_speed_kmh: 62,
    stations: [
      'main:er:howrah_jn',
      'main:er:bandel',
      'main:er:barddhaman',
      'main:er:rampurhat',
      'main:er:nalhati',
    ],
  },
  {
    line_id: 'KOL_METRO_BLUE',
    line_name: 'Blue Line',
    line_color: '#1d4ed8',
    modality_class: MODALITY_CLASS.METRO,
    network_id: 'KOL_METRO_BLUE',
    avg_speed_kmh: 32,
    stations: [
      'metro:blue:dakshineswar',
      'metro:blue:baranagar',
      'metro:blue:noapara',
      'metro:blue:dum_dum',
      'metro:blue:belgachia',
      'metro:blue:shyambazar',
      'metro:blue:sovabazar',
      'metro:blue:girish_park',
      'metro:blue:mg_road',
      'metro:blue:central',
      'metro:blue:chandni_chowk',
      'metro:blue:esplanade',
      'metro:blue:park_street',
      'metro:blue:maidan',
      'metro:blue:rabindra_sadan',
      'metro:blue:netaji_bhavan',
      'metro:blue:jatin_das_park',
      'metro:blue:kalighat',
      'metro:blue:rabindra_sarobar',
      'metro:blue:uttam_kumar',
      'metro:blue:netaji',
      'metro:blue:surya_sen',
      'metro:blue:gitanjali',
      'metro:blue:kavi_nazrul',
      'metro:blue:shahid_khudiram',
      'metro:blue:kavi_subhash',
    ],
  },
  {
    line_id: 'KOL_METRO_GREEN',
    line_name: 'Green Line',
    line_color: '#16a34a',
    modality_class: MODALITY_CLASS.METRO,
    network_id: 'KOL_METRO_GREEN',
    avg_speed_kmh: 34,
    stations: [
      'metro:green:howrah_maidan',
      'metro:green:howrah',
      'metro:green:mahakaran',
      'metro:green:esplanade',
      'metro:green:sealdah',
      'metro:green:phoolbagan',
      'metro:green:salt_lake_stadium',
      'metro:green:bengal_chemical',
      'metro:green:city_centre',
      'metro:green:central_park',
      'metro:green:karunamoyee',
      'metro:green:sector_v',
    ],
  },
  {
    line_id: 'KOL_METRO_ORANGE',
    line_name: 'Orange Line',
    line_color: '#ea580c',
    modality_class: MODALITY_CLASS.METRO,
    network_id: 'KOL_METRO_ORANGE',
    avg_speed_kmh: 32,
    stations: [
      'metro:orange:kavi_subhash',
      'metro:orange:satyajit_ray',
      'metro:orange:jyotirindra_nandi',
      'metro:orange:kavi_sukanta',
      'metro:orange:ruby',
      'metro:orange:beleghata',
    ],
  },
]);

export const WALK_TRANSFERS = Object.freeze([
  { from: 'sub:er:dum_dum_jn', to: 'metro:blue:dum_dum', distance_m: 180, duration_sec: 180, from_gate: 'Suburban Footbridge', to_gate: 'Dum Dum Metro Gate' },
  { from: 'sub:er:sealdah', to: 'metro:green:sealdah', distance_m: 250, duration_sec: 240, from_gate: 'Main Concourse', to_gate: 'Sealdah Metro Subway' },
  { from: 'main:er:howrah_jn', to: 'metro:green:howrah', distance_m: 300, duration_sec: 300, from_gate: 'Old Complex Subway', to_gate: 'Howrah Metro Entry' },
  { from: 'metro:blue:esplanade', to: 'metro:green:esplanade', distance_m: 220, duration_sec: 240, from_gate: 'Blue Interchange', to_gate: 'Green Platform' },
  { from: 'metro:blue:kavi_subhash', to: 'metro:orange:kavi_subhash', distance_m: 150, duration_sec: 180, from_gate: 'Blue Line Exit', to_gate: 'Orange Line Entry' },
]);

function getStationLines(stationId) {
  return TRANSIT_LINES.filter((line) => line.stations.includes(stationId));
}

function getTransferEdgesFor(stationId) {
  const out = [];
  for (const t of WALK_TRANSFERS) {
    if (t.from === stationId) out.push({ to: t.to, distance_m: t.distance_m, duration_sec: t.duration_sec, from_gate: t.from_gate, to_gate: t.to_gate });
    else if (t.to === stationId) out.push({ to: t.from, distance_m: t.distance_m, duration_sec: t.duration_sec, from_gate: t.to_gate, to_gate: t.from_gate });
  }
  return out;
}

function sliceLineSegment(line, fromId, toId) {
  const iA = line.stations.indexOf(fromId);
  const iB = line.stations.indexOf(toId);
  if (iA < 0 || iB < 0 || iA === iB) return null;
  const ids = iA < iB ? line.stations.slice(iA, iB + 1) : line.stations.slice(iB, iA + 1).reverse();
  const coords = ids.map((id) => {
    const s = STATION_BY_ID[id];
    return { latitude: s.lat, longitude: s.lng };
  });
  let distM = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    distM += distanceM(coords[i].latitude, coords[i].longitude, coords[i + 1].latitude, coords[i + 1].longitude);
  }
  const trackDistM = distM * (line.modality_class === MODALITY_CLASS.METRO ? 1.1 : 1.15);
  const speedMps = (line.avg_speed_kmh * 1000) / 3600;
  const stopsCount = Math.max(1, ids.length - 1);
  // Add ~30s dwell time per intermediate stop
  const durSec = Math.max(180, Math.round(trackDistM / speedMps + Math.max(0, stopsCount - 1) * 30));
  return {
    line_id: line.line_id,
    line_name: line.line_name,
    line_color: line.line_color,
    modality_class: line.modality_class,
    from: STATION_BY_ID[fromId],
    to: STATION_BY_ID[toId],
    stops_count: stopsCount,
    distance_m: Math.round(trackDistM),
    duration_sec: durSec,
    coords,
  };
}

/**
 * Finds the top-N nearest verified graph stations within `maxRadiusKm`.
 */
export function findNearbyGraphStations(lat, lng, maxRadiusKm = 6, limit = 4, allowedModalities = null) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
  const maxM = maxRadiusKm * 1000;
  const allowSet = Array.isArray(allowedModalities) && allowedModalities.length > 0 ? new Set(allowedModalities) : null;

  return TRANSIT_STATIONS_LIST
    .filter((st) => !allowSet || allowSet.has(st.modality_class))
    .map((st) => {
      const dist = distanceM(lat, lng, st.lat, st.lng);
      return {
        ...st,
        distanceMeters: Math.round(dist),
        distanceKm: (dist / 1000).toFixed(1),
        lines: getStationLines(st.station_id).map((l) => l.line_name),
      };
    })
    .filter((st) => st.distanceMeters <= maxM)
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, limit);
}

/**
 * Hard validation gate: guarantees ZERO cross-modality merging inside any candidate.
 */
export function isStrictlyValidCandidate(legs = []) {
  if (!Array.isArray(legs) || legs.length === 0) return false;
  const TRANSIT = new Set([MODALITY_CLASS.METRO, MODALITY_CLASS.SUBURBAN_RAIL, MODALITY_CLASS.MAINLINE_RAIL, MODALITY_CLASS.RRTS, MODALITY_CLASS.BUS]);

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (TRANSIT.has(leg.modality_class)) {
      const fs = STATION_BY_ID[leg.from_station_id];
      const ts = STATION_BY_ID[leg.to_station_id];
      if (!fs || !ts) return false;
      if (fs.modality_class !== leg.modality_class || ts.modality_class !== leg.modality_class) return false;
      if (i > 0 && TRANSIT.has(legs[i - 1].modality_class) && legs[i - 1].modality_class !== leg.modality_class) {
        return false; // missing explicit WALK transfer
      }
      if (i > 0 && legs[i - 1].modality_class === leg.modality_class && legs[i - 1].line_id && leg.line_id && legs[i - 1].line_id !== leg.line_id) {
        return false; // missing transfer between different lines
      }
    }
  }
  return true;
}

function estimateRoadLeg(fromLat, fromLng, toLat, toLng, toName, fromName, isFinalLeg = false, toStationId = null, fromStationId = null) {
  const straightM = distanceM(fromLat, fromLng, toLat, toLng);
  const roadM = Math.round(straightM * 1.25);
  const walkThresholdM = isFinalLeg ? 1200 : 800;
  const isWalk = straightM <= walkThresholdM;
  const durSec = Math.max(60, Math.round(roadM / (isWalk ? 1.25 : 6.1)));
  return {
    modality_class: isWalk ? MODALITY_CLASS.WALK : MODALITY_CLASS.ROAD,
    from_station_id: fromStationId,
    to_station_id: toStationId,
    from_station_name: fromName,
    to_station_name: toName,
    from_lat: fromLat,
    from_lng: fromLng,
    to_lat: toLat,
    to_lng: toLng,
    targetLat: toLat,
    targetLng: toLng,
    targetName: toName,
    baseline_distance_m: roadM,
    baseline_duration_sec: durSec,
    coords: [
      { latitude: fromLat, longitude: fromLng },
      { latitude: toLat, longitude: toLng },
    ],
  };
}

function buildTransitLegObj(seg) {
  return {
    modality_class: seg.modality_class,
    line_id: seg.line_id,
    line_name: seg.line_name,
    line_color: seg.line_color,
    from_station_id: seg.from.station_id,
    to_station_id: seg.to.station_id,
    from_station_name: seg.from.name,
    to_station_name: seg.to.name,
    from_lat: seg.from.lat,
    from_lng: seg.from.lng,
    to_lat: seg.to.lat,
    to_lng: seg.to.lng,
    targetLat: seg.to.lat,
    targetLng: seg.to.lng,
    targetName: seg.to.name,
    stops_count: seg.stops_count,
    baseline_distance_m: seg.distance_m,
    baseline_duration_sec: seg.duration_sec,
    coords: seg.coords,
  };
}

function buildWalkTransferLegObj(fromSt, toSt, transfer) {
  return {
    modality_class: MODALITY_CLASS.WALK,
    is_transfer: true,
    from_station_id: fromSt.station_id,
    to_station_id: toSt.station_id,
    from_station_name: fromSt.name,
    to_station_name: toSt.name,
    from_gate: transfer.from_gate,
    to_gate: transfer.to_gate,
    from_lat: fromSt.lat,
    from_lng: fromSt.lng,
    to_lat: toSt.lat,
    to_lng: toSt.lng,
    targetLat: toSt.lat,
    targetLng: toSt.lng,
    targetName: toSt.name,
    baseline_distance_m: transfer.distance_m,
    baseline_duration_sec: transfer.duration_sec,
    coords: [
      { latitude: fromSt.lat, longitude: fromSt.lng },
      { latitude: toSt.lat, longitude: toSt.lng },
    ],
  };
}

/**
 * Generates up to `maxCandidates` strictly valid, ranked multi-modal candidate
 * itineraries from `(originLat, originLng)` to `(destLat, destLng, destName)`.
 *
 * Strictly prevents merging different modalities (e.g., Suburban Rail + Metro) into one leg.
 */
export function buildGraphCandidateItineraries({
  originLat,
  originLng,
  destLat,
  destLng,
  destName = 'Destination',
  selectedOriginStationId = null,
  maxCandidates = 3,
} = {}) {
  if (![originLat, originLng, destLat, destLng].every(Number.isFinite)) return [];

  const finalDestLabel = String(destName || 'Destination').split(',')[0].trim() || 'Destination';
  const originPool = selectedOriginStationId && STATION_BY_ID[selectedOriginStationId]
    ? [STATION_BY_ID[selectedOriginStationId]]
    : findNearbyGraphStations(originLat, originLng, 15, 2);

  const destPool = findNearbyGraphStations(destLat, destLng, 15, 8);
  if (originPool.length === 0 || destPool.length === 0) return [];

  const rawCandidates = [];
  const seenKeys = new Set();

  const registerCandidate = (key, label, legs, transferCount) => {
    if (seenKeys.has(key)) return;
    if (!isStrictlyValidCandidate(legs)) return;
    seenKeys.add(key);

    const indexedLegs = legs.map((leg, idx) => ({ ...leg, order: idx + 1 }));
    const totalDurSec = indexedLegs.reduce((s, l) => s + (Number(l.baseline_duration_sec) || 0), 0);
    const totalDistM = indexedLegs.reduce((s, l) => s + (Number(l.baseline_distance_m) || 0), 0);

    rawCandidates.push({
      candidate_id: key,
      label,
      transfer_count: transferCount,
      legs: indexedLegs,
      total_duration_sec: totalDurSec,
      total_distance_m: totalDistM,
      // Slight comfort penalty for transfers (+6 min) when ranking practical Indian commutes
      effective_rank_sec: totalDurSec + transferCount * 360,
    });
  };

  for (const originSt of originPool) {
    const originLines = getStationLines(originSt.station_id);
    const distOriginAccessM = distanceM(originLat, originLng, originSt.lat, originSt.lng);

    // Build access leg (skip if already right at station <= 150 m)
    const accessLeg = distOriginAccessM > 150
      ? estimateRoadLeg(originLat, originLng, originSt.lat, originSt.lng, originSt.name, 'Current Location', false, originSt.station_id, null)
      : null;

    for (const line1 of originLines) {
      // Type A / C: Direct single-line route — pick the station on line1 CLOSEST to destination
      const origStraightToDestM = distanceM(originSt.lat, originSt.lng, destLat, destLng);
      let bestDirectExit = null;
      let bestDirectEgressM = Infinity;
      for (const s1Id of line1.stations) {
        if (s1Id === originSt.station_id) continue;
        const candSt = STATION_BY_ID[s1Id];
        const eg = distanceM(candSt.lat, candSt.lng, destLat, destLng);
        if (eg < bestDirectEgressM) {
          bestDirectEgressM = eg;
          bestDirectExit = candSt;
        }
      }
      if (bestDirectExit && (bestDirectEgressM < origStraightToDestM * 0.92 || bestDirectEgressM <= 2000)) {
        const seg1 = sliceLineSegment(line1, originSt.station_id, bestDirectExit.station_id);
        if (seg1) {
          const egressLeg = bestDirectEgressM > 150
            ? estimateRoadLeg(bestDirectExit.lat, bestDirectExit.lng, destLat, destLng, finalDestLabel, bestDirectExit.name, true, null, bestDirectExit.station_id)
            : null;
          const legs = [
            ...(accessLeg ? [accessLeg] : []),
            buildTransitLegObj(seg1),
            ...(egressLeg ? [egressLeg] : []),
          ];
          const modeTag = line1.modality_class === MODALITY_CLASS.METRO ? `${line1.line_name} Metro` : 'Train';
          registerCandidate(
            `direct:${originSt.station_id}:${line1.line_id}:${bestDirectExit.station_id}`,
            `Direct ${modeTag} via ${bestDirectExit.name}`,
            legs,
            0
          );
        }
      }

      // Type B: 1 Verified Walk Interchange — pick the exit on line2 CLOSEST to destination
      for (const hubId of line1.stations) {
        if (hubId === originSt.station_id) continue;
        const transfers = getTransferEdgesFor(hubId);
        if (transfers.length === 0) continue;

        const hubSt = STATION_BY_ID[hubId];
        const hubStraightToDestM = distanceM(hubSt.lat, hubSt.lng, destLat, destLng);
        const seg1 = sliceLineSegment(line1, originSt.station_id, hubId);
        if (!seg1) continue;

        for (const tr of transfers) {
          const transferToSt = STATION_BY_ID[tr.to];
          if (!transferToSt) continue;
          const line2List = getStationLines(tr.to);

          for (const line2 of line2List) {
            if (line2.line_id === line1.line_id) continue;
            let bestExit2 = null;
            let bestEgress2M = Infinity;
            for (const s2Id of line2.stations) {
              if (s2Id === tr.to) continue;
              const candSt = STATION_BY_ID[s2Id];
              const eg = distanceM(candSt.lat, candSt.lng, destLat, destLng);
              if (eg < bestEgress2M) {
                bestEgress2M = eg;
                bestExit2 = candSt;
              }
            }
            if (!bestExit2 || (bestEgress2M >= hubStraightToDestM * 0.92 && bestEgress2M > 2000)) continue;

            const seg2 = sliceLineSegment(line2, tr.to, bestExit2.station_id);
            if (!seg2) continue;

            const egressLeg = bestEgress2M > 150
              ? estimateRoadLeg(bestExit2.lat, bestExit2.lng, destLat, destLng, finalDestLabel, bestExit2.name, true, null, bestExit2.station_id)
              : null;

            const legs = [
              ...(accessLeg ? [accessLeg] : []),
              buildTransitLegObj(seg1),
              buildWalkTransferLegObj(hubSt, transferToSt, tr),
              buildTransitLegObj(seg2),
              ...(egressLeg ? [egressLeg] : []),
            ];

            const shortLabel =
              line2.modality_class === MODALITY_CLASS.METRO
                ? `Train + ${line2.line_name} Metro via ${hubSt.name}`
                : `Transfer via ${hubSt.name} → ${bestExit2.name}`;

            registerCandidate(
              `xfer:${originSt.station_id}:${line1.line_id}:${hubId}:${tr.to}:${line2.line_id}:${bestExit2.station_id}`,
              shortLabel,
              legs,
              1
            );
          }
        }
      }
    }
  }

  // Keep best direct option per modality + best interchange option via each hub
  rawCandidates.sort((a, b) => a.effective_rank_sec - b.effective_rank_sec);

  const selected = [];
  const bestDirect = rawCandidates.find((c) => c.transfer_count === 0);
  if (bestDirect) selected.push(bestDirect);

  const bestInterchange = rawCandidates.find(
    (c) => c.transfer_count === 1 && (!bestDirect || c.candidate_id !== bestDirect.candidate_id)
  );
  if (bestInterchange) selected.push(bestInterchange);

  for (const c of rawCandidates) {
    if (selected.length >= maxCandidates) break;
    if (!selected.some((x) => x.candidate_id === c.candidate_id)) {
      // Avoid near-duplicate options ending at the exact same final station with the same transfer count
      const lastStationId = [...c.legs].reverse().find((l) => l.from_station_id && l.modality_class !== MODALITY_CLASS.ROAD)?.to_station_id;
      const dupSameExit = selected.some((x) => {
        const xLast = [...x.legs].reverse().find((l) => l.from_station_id && l.modality_class !== MODALITY_CLASS.ROAD)?.to_station_id;
        return x.transfer_count === c.transfer_count && xLast === lastStationId;
      });
      if (!dupSameExit) {
        selected.push(c);
      }
    }
  }

  return selected.slice(0, maxCandidates);
}
