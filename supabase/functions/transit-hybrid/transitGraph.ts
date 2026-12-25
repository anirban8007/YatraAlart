// Deno Edge Function mirror of src/shared/transitGraph.js
// Bundled alongside supabase/functions/transit-hybrid/index.ts

export type Modality =
  | "ROAD"
  | "METRO"
  | "SUBURBAN_RAIL"
  | "MAINLINE_RAIL"
  | "RRTS"
  | "BUS"
  | "WALK";

export interface GraphStation {
  station_id: string;
  name: string;
  lat: number;
  lng: number;
  modality_class: Modality;
  network_id: string;
}

export interface GraphLine {
  line_id: string;
  line_name: string;
  line_color: string;
  modality_class: Modality;
  network_id: string;
  avg_speed_kmh: number;
  stations: string[];
}

const METRO_RE = /\b(metro|subway|mrts|underground|kmrc|dmrc|bmrcl|cmrl|hmrl|mmrc)\b/i;
const RRTS_RE = /\b(rrts|namo\s*bharat|rapid\s*rail|rapidx|ncrtc)\b/i;
const SUBURBAN_RE = /\b(suburban|emu|local|memu|mmts|circular\s*rail|commuter)\b/i;

export function classifyStationModality(name = "", tags: Record<string, any> = {}): Modality {
  const n = String(name || "");
  if (
    String(tags.station || "").toLowerCase() === "subway" ||
    String(tags.railway || "").toLowerCase() === "subway" ||
    METRO_RE.test(n)
  ) {
    return "METRO";
  }
  if (RRTS_RE.test(n)) return "RRTS";
  if (
    String(tags.service || "").toLowerCase() === "suburban" ||
    String(tags.network_id || "").toUpperCase() === "ER_SEALDAH" ||
    SUBURBAN_RE.test(n)
  ) {
    return "SUBURBAN_RAIL";
  }
  return "MAINLINE_RAIL";
}

function distM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const GRAPH_STATIONS: GraphStation[] = [
  { station_id: "sub:er:sealdah", name: "Sealdah", lat: 22.56700, lng: 88.37100, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:bidhannagar_road", name: "Bidhannagar Road", lat: 22.58560, lng: 88.38600, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:dum_dum_jn", name: "Dum Dum Junction", lat: 22.62065, lng: 88.39328, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:dum_dum_cant", name: "Dum Dum Cantonment", lat: 22.63649, lng: 88.41202, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:durganagar", name: "Durganagar", lat: 22.65050, lng: 88.41922, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:birati", name: "Birati", lat: 22.66432, lng: 88.42750, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:bisharpara", name: "Bisharpara Kodaliya", lat: 22.67668, lng: 88.43495, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:new_barrackpore", name: "New Barrackpore", lat: 22.68200, lng: 88.44100, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:madhyamgram", name: "Madhyamgram", lat: 22.69478, lng: 88.45302, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:hridaypur", name: "Hridaypur", lat: 22.71100, lng: 88.47000, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:barasat_jn", name: "Barasat Junction", lat: 22.72419, lng: 88.48344, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:bamangachhi", name: "Bamangachhi", lat: 22.74180, lng: 88.50460, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:dattapukur", name: "Dattapukur", lat: 22.76870, lng: 88.54014, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:habra", name: "Habra", lat: 22.83600, lng: 88.66000, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:bangaon_jn", name: "Bangaon Junction", lat: 23.04400, lng: 88.82800, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:belgharia", name: "Belgharia", lat: 22.66136, lng: 88.38921, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:agarpara", name: "Agarpara", lat: 22.68288, lng: 88.38536, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:sodepur", name: "Sodepur", lat: 22.69964, lng: 88.38230, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:khardaha", name: "Khardaha", lat: 22.72060, lng: 88.37880, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:titagarh", name: "Titagarh", lat: 22.73930, lng: 88.37520, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:barrackpore", name: "Barrackpore", lat: 22.76300, lng: 88.37500, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:naihati", name: "Naihati", lat: 22.89000, lng: 88.42000, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:kalyani", name: "Kalyani", lat: 22.97460, lng: 88.44550, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:ranaghat", name: "Ranaghat", lat: 23.17630, lng: 88.57200, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:ballygunge", name: "Ballygunge", lat: 22.52800, lng: 88.36620, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:jadavpur", name: "Jadavpur", lat: 22.49550, lng: 88.37090, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:garia", name: "Garia", lat: 22.46330, lng: 88.39320, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:sonarpur", name: "Sonarpur", lat: 22.43910, lng: 88.42880, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "sub:er:baruipur", name: "Baruipur", lat: 22.35960, lng: 88.43160, modality_class: "SUBURBAN_RAIL", network_id: "ER_SEALDAH" },
  { station_id: "main:er:howrah_jn", name: "Howrah Junction", lat: 22.58390, lng: 88.34260, modality_class: "MAINLINE_RAIL", network_id: "ER_HOWRAH" },
  { station_id: "main:er:bandel", name: "Bandel", lat: 22.92250, lng: 88.37880, modality_class: "MAINLINE_RAIL", network_id: "ER_HOWRAH" },
  { station_id: "main:er:barddhaman", name: "Barddhaman", lat: 23.25040, lng: 87.86920, modality_class: "MAINLINE_RAIL", network_id: "ER_HOWRAH" },
  { station_id: "main:er:rampurhat", name: "Rampurhat", lat: 24.17550, lng: 87.78150, modality_class: "MAINLINE_RAIL", network_id: "ER_HOWRAH" },
  { station_id: "main:er:nalhati", name: "Nalhati", lat: 24.29430, lng: 87.82600, modality_class: "MAINLINE_RAIL", network_id: "ER_HOWRAH" },
  { station_id: "main:ser:kharagpur", name: "Kharagpur", lat: 22.33960, lng: 87.32640, modality_class: "MAINLINE_RAIL", network_id: "SER_KGP" },
  { station_id: "metro:blue:dakshineswar", name: "Dakshineswar", lat: 22.65240, lng: 88.36120, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:baranagar", name: "Baranagar", lat: 22.65220, lng: 88.37200, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:noapara", name: "Noapara", lat: 22.63940, lng: 88.39320, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:dum_dum", name: "Dum Dum Metro", lat: 22.62090, lng: 88.39240, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:belgachia", name: "Belgachia", lat: 22.60610, lng: 88.38560, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:shyambazar", name: "Shyambazar", lat: 22.60120, lng: 88.37360, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:sovabazar", name: "Sovabazar Sutanuti", lat: 22.59590, lng: 88.36520, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:girish_park", name: "Girish Park", lat: 22.58690, lng: 88.36320, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:mg_road", name: "Mahatma Gandhi Road", lat: 22.58000, lng: 88.36160, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:central", name: "Central", lat: 22.57280, lng: 88.35910, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:chandni_chowk", name: "Chandni Chowk", lat: 22.56700, lng: 88.35470, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:esplanade", name: "Esplanade (Blue)", lat: 22.56480, lng: 88.35160, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:park_street", name: "Park Street", lat: 22.55540, lng: 88.35120, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:maidan", name: "Maidan", lat: 22.54990, lng: 88.34890, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:rabindra_sadan", name: "Rabindra Sadan", lat: 22.54160, lng: 88.34690, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:netaji_bhavan", name: "Netaji Bhavan", lat: 22.53380, lng: 88.34580, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:jatin_das_park", name: "Jatin Das Park", lat: 22.52450, lng: 88.34630, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:kalighat", name: "Kalighat", lat: 22.51770, lng: 88.34600, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:rabindra_sarobar", name: "Rabindra Sarobar", lat: 22.50740, lng: 88.34460, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:uttam_kumar", name: "Mahanayak Uttam Kumar", lat: 22.49500, lng: 88.34510, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:netaji", name: "Netaji", lat: 22.48100, lng: 88.35430, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:surya_sen", name: "Masterda Surya Sen", lat: 22.47300, lng: 88.36380, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:gitanjali", name: "Gitanjali", lat: 22.46850, lng: 88.37210, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:kavi_nazrul", name: "Kavi Nazrul", lat: 22.46730, lng: 88.38120, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:shahid_khudiram", name: "Shahid Khudiram", lat: 22.46590, lng: 88.39100, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:blue:kavi_subhash", name: "Kavi Subhash", lat: 22.47280, lng: 88.39820, modality_class: "METRO", network_id: "KOL_METRO_BLUE" },
  { station_id: "metro:green:howrah_maidan", name: "Howrah Maidan", lat: 22.58310, lng: 88.33230, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:howrah", name: "Howrah Metro", lat: 22.58290, lng: 88.34210, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:mahakaran", name: "Mahakaran", lat: 22.57340, lng: 88.34740, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:esplanade", name: "Esplanade (Green)", lat: 22.56530, lng: 88.35260, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:sealdah", name: "Sealdah Metro", lat: 22.56720, lng: 88.37200, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:phoolbagan", name: "Phoolbagan", lat: 22.57250, lng: 88.39320, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:salt_lake_stadium", name: "Salt Lake Stadium", lat: 22.56980, lng: 88.40700, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:bengal_chemical", name: "Bengal Chemical", lat: 22.57780, lng: 88.40410, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:city_centre", name: "City Centre", lat: 22.58820, lng: 88.40770, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:central_park", name: "Central Park", lat: 22.58980, lng: 88.41900, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:karunamoyee", name: "Karunamoyee Metro", lat: 22.58610, lng: 88.42160, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:green:sector_v", name: "Salt Lake Sector V", lat: 22.57970, lng: 88.43160, modality_class: "METRO", network_id: "KOL_METRO_GREEN" },
  { station_id: "metro:orange:kavi_subhash", name: "Kavi Subhash (Orange)", lat: 22.47240, lng: 88.39900, modality_class: "METRO", network_id: "KOL_METRO_ORANGE" },
  { station_id: "metro:orange:satyajit_ray", name: "Satyajit Ray", lat: 22.48570, lng: 88.39850, modality_class: "METRO", network_id: "KOL_METRO_ORANGE" },
  { station_id: "metro:orange:jyotirindra_nandi", name: "Jyotirindra Nandi", lat: 22.49590, lng: 88.39950, modality_class: "METRO", network_id: "KOL_METRO_ORANGE" },
  { station_id: "metro:orange:kavi_sukanta", name: "Kavi Sukanta", lat: 22.50230, lng: 88.40090, modality_class: "METRO", network_id: "KOL_METRO_ORANGE" },
  { station_id: "metro:orange:ruby", name: "Hemanta Mukhopadhyay (Ruby)", lat: 22.51220, lng: 88.40180, modality_class: "METRO", network_id: "KOL_METRO_ORANGE" },
  { station_id: "metro:orange:beleghata", name: "Beleghata", lat: 22.55970, lng: 88.40240, modality_class: "METRO", network_id: "KOL_METRO_ORANGE" },
];

export const GRAPH_STATION_MAP = new Map(GRAPH_STATIONS.map((s) => [s.station_id, s]));

export const GRAPH_LINES: GraphLine[] = [
  {
    line_id: "ER_SDAH_BNJ",
    line_name: "Sealdah–Barasat–Bangaon Local",
    line_color: "#d97706",
    modality_class: "SUBURBAN_RAIL",
    network_id: "ER_SEALDAH",
    avg_speed_kmh: 38,
    stations: [
      "sub:er:sealdah", "sub:er:bidhannagar_road", "sub:er:dum_dum_jn", "sub:er:dum_dum_cant",
      "sub:er:durganagar", "sub:er:birati", "sub:er:bisharpara", "sub:er:new_barrackpore",
      "sub:er:madhyamgram", "sub:er:hridaypur", "sub:er:barasat_jn", "sub:er:bamangachhi",
      "sub:er:dattapukur", "sub:er:habra", "sub:er:bangaon_jn",
    ],
  },
  {
    line_id: "ER_SDAH_RHA",
    line_name: "Sealdah–Ranaghat Main Local",
    line_color: "#b45309",
    modality_class: "SUBURBAN_RAIL",
    network_id: "ER_SEALDAH",
    avg_speed_kmh: 42,
    stations: [
      "sub:er:sealdah", "sub:er:bidhannagar_road", "sub:er:dum_dum_jn", "sub:er:belgharia",
      "sub:er:agarpara", "sub:er:sodepur", "sub:er:khardaha", "sub:er:titagarh",
      "sub:er:barrackpore", "sub:er:naihati", "sub:er:kalyani", "sub:er:ranaghat",
    ],
  },
  {
    line_id: "ER_SDAH_SOUTH",
    line_name: "Sealdah South Local",
    line_color: "#c2410c",
    modality_class: "SUBURBAN_RAIL",
    network_id: "ER_SEALDAH",
    avg_speed_kmh: 38,
    stations: ["sub:er:sealdah", "sub:er:ballygunge", "sub:er:jadavpur", "sub:er:garia", "sub:er:sonarpur", "sub:er:baruipur"],
  },
  {
    line_id: "ER_HWH_MAIN",
    line_name: "Howrah Mainline",
    line_color: "#92400e",
    modality_class: "MAINLINE_RAIL",
    network_id: "ER_HOWRAH",
    avg_speed_kmh: 62,
    stations: ["main:er:howrah_jn", "main:er:bandel", "main:er:barddhaman", "main:er:rampurhat", "main:er:nalhati"],
  },
  {
    line_id: "KOL_METRO_BLUE",
    line_name: "Blue Line",
    line_color: "#1d4ed8",
    modality_class: "METRO",
    network_id: "KOL_METRO_BLUE",
    avg_speed_kmh: 32,
    stations: [
      "metro:blue:dakshineswar", "metro:blue:baranagar", "metro:blue:noapara", "metro:blue:dum_dum",
      "metro:blue:belgachia", "metro:blue:shyambazar", "metro:blue:sovabazar", "metro:blue:girish_park",
      "metro:blue:mg_road", "metro:blue:central", "metro:blue:chandni_chowk", "metro:blue:esplanade",
      "metro:blue:park_street", "metro:blue:maidan", "metro:blue:rabindra_sadan", "metro:blue:netaji_bhavan",
      "metro:blue:jatin_das_park", "metro:blue:kalighat", "metro:blue:rabindra_sarobar", "metro:blue:uttam_kumar",
      "metro:blue:netaji", "metro:blue:surya_sen", "metro:blue:gitanjali", "metro:blue:kavi_nazrul",
      "metro:blue:shahid_khudiram", "metro:blue:kavi_subhash",
    ],
  },
  {
    line_id: "KOL_METRO_GREEN",
    line_name: "Green Line",
    line_color: "#16a34a",
    modality_class: "METRO",
    network_id: "KOL_METRO_GREEN",
    avg_speed_kmh: 34,
    stations: [
      "metro:green:howrah_maidan", "metro:green:howrah", "metro:green:mahakaran", "metro:green:esplanade",
      "metro:green:sealdah", "metro:green:phoolbagan", "metro:green:salt_lake_stadium", "metro:green:bengal_chemical",
      "metro:green:city_centre", "metro:green:central_park", "metro:green:karunamoyee", "metro:green:sector_v",
    ],
  },
  {
    line_id: "KOL_METRO_ORANGE",
    line_name: "Orange Line",
    line_color: "#ea580c",
    modality_class: "METRO",
    network_id: "KOL_METRO_ORANGE",
    avg_speed_kmh: 32,
    stations: [
      "metro:orange:kavi_subhash", "metro:orange:satyajit_ray", "metro:orange:jyotirindra_nandi",
      "metro:orange:kavi_sukanta", "metro:orange:ruby", "metro:orange:beleghata",
    ],
  },
];

export const GRAPH_TRANSFERS = [
  { from: "sub:er:dum_dum_jn", to: "metro:blue:dum_dum", distance_m: 180, duration_sec: 180, from_gate: "Suburban Footbridge", to_gate: "Dum Dum Metro Gate" },
  { from: "sub:er:sealdah", to: "metro:green:sealdah", distance_m: 250, duration_sec: 240, from_gate: "Main Concourse", to_gate: "Sealdah Metro Subway" },
  { from: "main:er:howrah_jn", to: "metro:green:howrah", distance_m: 300, duration_sec: 300, from_gate: "Old Complex Subway", to_gate: "Howrah Metro Entry" },
  { from: "metro:blue:esplanade", to: "metro:green:esplanade", distance_m: 220, duration_sec: 240, from_gate: "Blue Interchange", to_gate: "Green Platform" },
  { from: "metro:blue:kavi_subhash", to: "metro:orange:kavi_subhash", distance_m: 150, duration_sec: 180, from_gate: "Blue Line Exit", to_gate: "Orange Line Entry" },
];

function linesFor(id: string): GraphLine[] {
  return GRAPH_LINES.filter((l) => l.stations.includes(id));
}

function transfersFor(id: string) {
  const out: Array<{ to: string; distance_m: number; duration_sec: number; from_gate: string; to_gate: string }> = [];
  for (const t of GRAPH_TRANSFERS) {
    if (t.from === id) out.push({ to: t.to, distance_m: t.distance_m, duration_sec: t.duration_sec, from_gate: t.from_gate, to_gate: t.to_gate });
    else if (t.to === id) out.push({ to: t.from, distance_m: t.distance_m, duration_sec: t.duration_sec, from_gate: t.to_gate, to_gate: t.from_gate });
  }
  return out;
}

function sliceSegment(line: GraphLine, fromId: string, toId: string) {
  const a = line.stations.indexOf(fromId);
  const b = line.stations.indexOf(toId);
  if (a < 0 || b < 0 || a === b) return null;
  const ids = a < b ? line.stations.slice(a, b + 1) : line.stations.slice(b, a + 1).reverse();
  let dm = 0;
  for (let i = 0; i < ids.length - 1; i++) {
    const s1 = GRAPH_STATION_MAP.get(ids[i])!;
    const s2 = GRAPH_STATION_MAP.get(ids[i + 1])!;
    dm += distM(s1.lat, s1.lng, s2.lat, s2.lng);
  }
  const trackM = dm * (line.modality_class === "METRO" ? 1.1 : 1.15);
  const stops = Math.max(1, ids.length - 1);
  const durSec = Math.max(180, Math.round(trackM / ((line.avg_speed_kmh * 1000) / 3600) + Math.max(0, stops - 1) * 30));
  return {
    line,
    from: GRAPH_STATION_MAP.get(fromId)!,
    to: GRAPH_STATION_MAP.get(toId)!,
    stops,
    distance_m: Math.round(trackM),
    duration_sec: durSec,
  };
}

export function buildDenoGraphCandidates(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
  destName = "Destination",
  selectedOriginStationId: string | null = null,
) {
  const finalLabel = String(destName || "Destination").split(",")[0].trim() || "Destination";
  const nearbyOrig = selectedOriginStationId && GRAPH_STATION_MAP.has(selectedOriginStationId)
    ? [GRAPH_STATION_MAP.get(selectedOriginStationId)!]
    : GRAPH_STATIONS
        .map((s) => ({ ...s, d: distM(originLat, originLng, s.lat, s.lng) }))
        .filter((s) => s.d <= 15000)
        .sort((a, b) => a.d - b.d)
        .slice(0, 2);

  if (nearbyOrig.length === 0) return { candidates: [], verifiedStations: [] as GraphStation[] };

  const raw: any[] = [];
  const seen = new Set<string>();
  const usedStations = new Map<string, GraphStation>();

  const roadLeg = (fLat: number, fLng: number, tLat: number, tLng: number, tName: string, fName: string, isFinal: boolean, tId: string | null, fId: string | null) => {
    const sm = distM(fLat, fLng, tLat, tLng);
    const rm = Math.round(sm * 1.25);
    const isWalk = sm <= (isFinal ? 1200 : 800);
    return {
      modality_class: isWalk ? "WALK" : "ROAD",
      from_station_id: fId,
      to_station_id: tId,
      from_station_name: fName,
      to_station_name: tName,
      from_lat: fLat,
      from_lng: fLng,
      to_lat: tLat,
      to_lng: tLng,
      baseline_distance_m: rm,
      baseline_duration_sec: Math.max(60, Math.round(rm / (isWalk ? 1.25 : 6.1))),
    };
  };

  for (const oSt of nearbyOrig) {
    const dAccess = distM(originLat, originLng, oSt.lat, oSt.lng);
    const access = dAccess > 150 ? roadLeg(originLat, originLng, oSt.lat, oSt.lng, oSt.name, "Current Location", false, oSt.station_id, null) : null;
    for (const l1 of linesFor(oSt.station_id)) {
      // Direct single-line — pick closest exit station to destination
      const origToDest = distM(oSt.lat, oSt.lng, destLat, destLng);
      let bestDirect: GraphStation | null = null;
      let bestDirectEg = Infinity;
      for (const s1Id of l1.stations) {
        if (s1Id === oSt.station_id) continue;
        const cand = GRAPH_STATION_MAP.get(s1Id)!;
        const eg = distM(cand.lat, cand.lng, destLat, destLng);
        if (eg < bestDirectEg) {
          bestDirectEg = eg;
          bestDirect = cand;
        }
      }
      if (bestDirect && (bestDirectEg < origToDest * 0.92 || bestDirectEg <= 2000)) {
        const seg1 = sliceSegment(l1, oSt.station_id, bestDirect.station_id);
        if (seg1) {
          const egress = bestDirectEg > 150 ? roadLeg(bestDirect.lat, bestDirect.lng, destLat, destLng, finalLabel, bestDirect.name, true, null, bestDirect.station_id) : null;
          const key = `direct:${oSt.station_id}:${l1.line_id}:${bestDirect.station_id}`;
          if (!seen.has(key)) {
            seen.add(key);
            usedStations.set(oSt.station_id, oSt);
            usedStations.set(bestDirect.station_id, bestDirect);
            const legs = [
              ...(access ? [access] : []),
              {
                modality_class: l1.modality_class,
                line_id: l1.line_id,
                line_name: l1.line_name,
                line_color: l1.line_color,
                from_station_id: oSt.station_id,
                to_station_id: bestDirect.station_id,
                from_station_name: oSt.name,
                to_station_name: bestDirect.name,
                from_lat: oSt.lat,
                from_lng: oSt.lng,
                to_lat: bestDirect.lat,
                to_lng: bestDirect.lng,
                stops_count: seg1.stops,
                baseline_distance_m: seg1.distance_m,
                baseline_duration_sec: seg1.duration_sec,
              },
              ...(egress ? [egress] : []),
            ].map((l, i) => ({ ...l, order: i + 1 }));
            const totalDur = legs.reduce((s, l) => s + l.baseline_duration_sec, 0);
            const totalDist = legs.reduce((s, l) => s + l.baseline_distance_m, 0);
            raw.push({ candidate_id: key, label: `Direct ${l1.modality_class === "METRO" ? `${l1.line_name} Metro` : "Train"} via ${bestDirect.name}`, transfer_count: 0, legs, total_duration_sec: totalDur, total_distance_m: totalDist, rank_sec: totalDur });
          }
        }
      }

      // 1 walk interchange — pick closest exit station on line2 to destination
      for (const hubId of l1.stations) {
        if (hubId === oSt.station_id) continue;
        const trs = transfersFor(hubId);
        if (trs.length === 0) continue;
        const hSt = GRAPH_STATION_MAP.get(hubId)!;
        const hubToDest = distM(hSt.lat, hSt.lng, destLat, destLng);
        const seg1 = sliceSegment(l1, oSt.station_id, hubId);
        if (!seg1) continue;
        for (const tr of trs) {
          const tSt = GRAPH_STATION_MAP.get(tr.to);
          if (!tSt) continue;
          for (const l2 of linesFor(tr.to)) {
            if (l2.line_id === l1.line_id) continue;
            let bestExit2: GraphStation | null = null;
            let bestEg2 = Infinity;
            for (const s2Id of l2.stations) {
              if (s2Id === tr.to) continue;
              const cand = GRAPH_STATION_MAP.get(s2Id)!;
              const eg = distM(cand.lat, cand.lng, destLat, destLng);
              if (eg < bestEg2) {
                bestEg2 = eg;
                bestExit2 = cand;
              }
            }
            if (!bestExit2 || (bestEg2 >= hubToDest * 0.92 && bestEg2 > 2000)) continue;
            const seg2 = sliceSegment(l2, tr.to, bestExit2.station_id);
            if (!seg2) continue;
            const egress = bestEg2 > 150 ? roadLeg(bestExit2.lat, bestExit2.lng, destLat, destLng, finalLabel, bestExit2.name, true, null, bestExit2.station_id) : null;
            const key = `xfer:${oSt.station_id}:${l1.line_id}:${hubId}:${tr.to}:${l2.line_id}:${bestExit2.station_id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            [oSt, hSt, tSt, bestExit2].forEach((s) => usedStations.set(s.station_id, s));
            const legs = [
              ...(access ? [access] : []),
              {
                modality_class: l1.modality_class,
                line_id: l1.line_id,
                line_name: l1.line_name,
                line_color: l1.line_color,
                from_station_id: oSt.station_id,
                to_station_id: hSt.station_id,
                from_station_name: oSt.name,
                to_station_name: hSt.name,
                from_lat: oSt.lat,
                from_lng: oSt.lng,
                to_lat: hSt.lat,
                to_lng: hSt.lng,
                stops_count: seg1.stops,
                baseline_distance_m: seg1.distance_m,
                baseline_duration_sec: seg1.duration_sec,
              },
              {
                modality_class: "WALK",
                is_transfer: true,
                from_station_id: hSt.station_id,
                to_station_id: tSt.station_id,
                from_station_name: hSt.name,
                to_station_name: tSt.name,
                from_gate: tr.from_gate,
                to_gate: tr.to_gate,
                from_lat: hSt.lat,
                from_lng: hSt.lng,
                to_lat: tSt.lat,
                to_lng: tSt.lng,
                baseline_distance_m: tr.distance_m,
                baseline_duration_sec: tr.duration_sec,
              },
              {
                modality_class: l2.modality_class,
                line_id: l2.line_id,
                line_name: l2.line_name,
                line_color: l2.line_color,
                from_station_id: tSt.station_id,
                to_station_id: bestExit2.station_id,
                from_station_name: tSt.name,
                to_station_name: bestExit2.name,
                from_lat: tSt.lat,
                from_lng: tSt.lng,
                to_lat: bestExit2.lat,
                to_lng: bestExit2.lng,
                stops_count: seg2.stops,
                baseline_distance_m: seg2.distance_m,
                baseline_duration_sec: seg2.duration_sec,
              },
              ...(egress ? [egress] : []),
            ].map((l, i) => ({ ...l, order: i + 1 }));
            const totalDur = legs.reduce((s, l) => s + l.baseline_duration_sec, 0);
            const totalDist = legs.reduce((s, l) => s + l.baseline_distance_m, 0);
            raw.push({
              candidate_id: key,
              label: l2.modality_class === "METRO" ? `Train + ${l2.line_name} Metro via ${hSt.name}` : `Transfer via ${hSt.name} → ${bestExit2.name}`,
              transfer_count: 1,
              legs,
              total_duration_sec: totalDur,
              total_distance_m: totalDist,
              rank_sec: totalDur + 360,
            });
          }
        }
      }
    }
  }

  raw.sort((a, b) => a.rank_sec - b.rank_sec);
  const picked: any[] = [];
  const bestDirect = raw.find((c) => c.transfer_count === 0);
  if (bestDirect) picked.push(bestDirect);
  const bestXfer = raw.find((c) => c.transfer_count === 1);
  if (bestXfer) picked.push(bestXfer);
  for (const c of raw) {
    if (picked.length >= 3) break;
    if (!picked.some((p) => p.candidate_id === c.candidate_id)) picked.push(c);
  }
  return { candidates: picked, verifiedStations: Array.from(usedStations.values()) };
}
