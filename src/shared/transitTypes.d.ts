/**
 * YatraAlert v2.0 — Shared TypeScript Definitions for Strict Transit Taxonomy
 */

export type ModalityClass =
  | 'ROAD'
  | 'METRO'
  | 'SUBURBAN_RAIL'
  | 'MAINLINE_RAIL'
  | 'RRTS'
  | 'BUS'
  | 'WALK';

export interface TransitStationNode {
  readonly station_id: string;
  readonly name: string;
  readonly code?: string | null;
  readonly modality_class: ModalityClass;
  readonly source: 'india_gtfs' | 'bharatlas' | 'osm' | string;
  readonly source_stop_id: string;
  readonly gtfs_version: string;
  readonly parent_station_id?: string | null;
  readonly city?: string | null;
  readonly latitude: number;
  readonly longitude: number;
  readonly is_verified: boolean;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface StationEntranceGate {
  readonly gate_id: string;
  readonly station_id: string;
  readonly name: string;
  readonly code?: string | null;
  readonly pathway_mode?: number | null;
  readonly walk_distance_m?: number | null;
  readonly walk_duration_sec?: number | null;
  readonly is_accessible?: boolean;
  readonly latitude: number;
  readonly longitude: number;
}

export interface TransitWalkTransferEdge {
  readonly from_station_id: string;
  readonly to_station_id: string;
  readonly from_modality: ModalityClass;
  readonly to_modality: ModalityClass;
  readonly transfer_modality: 'WALK';
  readonly walk_distance_m: number;
  readonly walk_duration_sec: number;
  readonly from_gate_id?: string | null;
  readonly to_gate_id?: string | null;
  readonly transfer_type: number;
  readonly is_bidirectional: boolean;
  readonly source: string;
}

export interface CorridorLegSkeleton {
  readonly order: number;
  readonly modality_class: ModalityClass;
  readonly from_station_id?: string | null;
  readonly to_station_id?: string | null;
  readonly from_gate?: string | null;
  readonly to_gate?: string | null;
  readonly route_id?: string | null;
  readonly baseline_duration_sec: number;
  readonly baseline_distance_m: number;
}

export interface CorridorMemoryRecord {
  readonly corridor_key: string;
  readonly origin_h3: string;
  readonly dest_h3: string;
  readonly h3_resolution: number;
  readonly travel_mode: string;
  readonly legs_skeleton: readonly CorridorLegSkeleton[];
  readonly total_baseline_duration_sec: number;
  readonly total_baseline_distance_m: number;
  readonly gtfs_version: string;
  readonly hit_count: number;
  readonly created_at: string;
  readonly expires_at: string;
}

export interface NearestTypedStopResult extends TransitStationNode {
  readonly distance_meters: number;
}
