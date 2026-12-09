/**
 * Message schemas mirroring engine/proto/spacex/api/device/device.proto.
 * A test (protocol.test.ts) parses the .proto file and asserts every field
 * number here matches it, so the two can never silently drift.
 */
import type { MessageSchema } from './codec';

export const OutageCause = {
  UNKNOWN: 0,
  BOOTING: 1,
  STOWED: 2,
  THERMAL_SHUTDOWN: 3,
  NO_SCHEDULE: 4,
  NO_SATS: 5,
  OBSTRUCTED: 6,
  NO_DOWNLINK: 7,
  NO_PINGS: 8,
  ACTUATOR_ACTIVITY: 9,
  CABLE_TEST: 10,
  SLEEPING: 11,
  SKY_SEARCH: 13,
  INHIBIT_RF: 14,
} as const;
export type OutageCauseName = keyof typeof OutageCause;
export const outageCauseName = (n: number): OutageCauseName =>
  ((Object.keys(OutageCause) as OutageCauseName[]).find((k) => OutageCause[k] === n) ?? 'UNKNOWN');

export const Status: MessageSchema = {
  name: 'SpaceX.API.Status.Status',
  fields: [
    { no: 1, name: 'code', kind: 'int32' },
    { no: 2, name: 'message', kind: 'string' },
  ],
};

const empty = (name: string): MessageSchema => ({ name, fields: [] });
export const GetStatusRequest = empty('GetStatusRequest');
export const GetHistoryRequest = empty('GetHistoryRequest');
export const GetDeviceInfoRequest = empty('GetDeviceInfoRequest');
export const DishGetObstructionMapRequest = empty('DishGetObstructionMapRequest');

export const DeviceInfo: MessageSchema = {
  name: 'DeviceInfo',
  fields: [
    { no: 1, name: 'id', kind: 'string' },
    { no: 2, name: 'hardware_version', kind: 'string' },
    { no: 3, name: 'software_version', kind: 'string' },
  ],
};

export const DeviceState: MessageSchema = {
  name: 'DeviceState',
  fields: [{ no: 1, name: 'uptime_s', kind: 'uint64' }],
};

export const GetDeviceInfoResponse: MessageSchema = {
  name: 'GetDeviceInfoResponse',
  fields: [{ no: 1, name: 'device_info', kind: 'message', message: () => DeviceInfo }],
};

export const DishAlerts: MessageSchema = {
  name: 'DishAlerts',
  fields: [
    { no: 1, name: 'motors_stuck', kind: 'bool' },
    { no: 2, name: 'thermal_shutdown', kind: 'bool' },
    { no: 3, name: 'thermal_throttle', kind: 'bool' },
    { no: 9, name: 'is_heating', kind: 'bool' },
    { no: 17, name: 'lower_signal_than_predicted', kind: 'bool' },
    { no: 19, name: 'obstruction_map_reset', kind: 'bool' },
  ],
};

export const DishObstructionStats: MessageSchema = {
  name: 'DishObstructionStats',
  fields: [
    { no: 1, name: 'fraction_obstructed', kind: 'float' },
    { no: 4, name: 'valid_s', kind: 'float' },
    { no: 5, name: 'currently_obstructed', kind: 'bool' },
    { no: 6, name: 'avg_prolonged_obstruction_duration_s', kind: 'float' },
    { no: 7, name: 'avg_prolonged_obstruction_interval_s', kind: 'float' },
    { no: 8, name: 'avg_prolonged_obstruction_valid', kind: 'bool' },
    { no: 9, name: 'time_obstructed', kind: 'float' },
  ],
};

export const DishOutage: MessageSchema = {
  name: 'DishOutage',
  fields: [
    { no: 1, name: 'cause', kind: 'enum' },
    { no: 2, name: 'start_timestamp_ns', kind: 'int64' },
    { no: 3, name: 'duration_ns', kind: 'uint64' },
    { no: 4, name: 'did_switch', kind: 'bool' },
  ],
};

export const DishGetStatusResponse: MessageSchema = {
  name: 'DishGetStatusResponse',
  fields: [
    { no: 1, name: 'device_info', kind: 'message', message: () => DeviceInfo },
    { no: 2, name: 'device_state', kind: 'message', message: () => DeviceState },
    { no: 1002, name: 'seconds_to_first_nonempty_slot', kind: 'float' },
    { no: 1003, name: 'pop_ping_drop_rate', kind: 'float' },
    { no: 1004, name: 'obstruction_stats', kind: 'message', message: () => DishObstructionStats },
    { no: 1005, name: 'alerts', kind: 'message', message: () => DishAlerts },
    { no: 1007, name: 'downlink_throughput_bps', kind: 'float' },
    { no: 1008, name: 'uplink_throughput_bps', kind: 'float' },
    { no: 1009, name: 'pop_ping_latency_ms', kind: 'float' },
    { no: 1011, name: 'boresight_azimuth_deg', kind: 'float' },
    { no: 1012, name: 'boresight_elevation_deg', kind: 'float' },
    { no: 1014, name: 'outage', kind: 'message', message: () => DishOutage },
  ],
};

export const DishGetHistoryResponse: MessageSchema = {
  name: 'DishGetHistoryResponse',
  fields: [
    { no: 1, name: 'current', kind: 'uint64' },
    { no: 1001, name: 'pop_ping_drop_rate', kind: 'float', repeated: true },
    { no: 1002, name: 'pop_ping_latency_ms', kind: 'float', repeated: true },
    { no: 1003, name: 'downlink_throughput_bps', kind: 'float', repeated: true },
    { no: 1004, name: 'uplink_throughput_bps', kind: 'float', repeated: true },
    { no: 1009, name: 'outages', kind: 'message', repeated: true, message: () => DishOutage },
    { no: 1010, name: 'power_in', kind: 'float', repeated: true },
  ],
};

export const DishGetObstructionMapResponse: MessageSchema = {
  name: 'DishGetObstructionMapResponse',
  fields: [
    { no: 1, name: 'num_rows', kind: 'uint32' },
    { no: 2, name: 'num_cols', kind: 'uint32' },
    { no: 3, name: 'snr', kind: 'float', repeated: true },
    { no: 5, name: 'max_theta_deg', kind: 'float' },
    { no: 6, name: 'map_reference_frame', kind: 'enum' },
  ],
};

export const Request: MessageSchema = {
  name: 'Request',
  fields: [
    { no: 1, name: 'id', kind: 'uint64' },
    { no: 13, name: 'target_id', kind: 'string' },
    { no: 14, name: 'epoch_id', kind: 'uint64' },
    { no: 1004, name: 'get_status', kind: 'message', message: () => GetStatusRequest },
    { no: 1007, name: 'get_history', kind: 'message', message: () => GetHistoryRequest },
    { no: 1008, name: 'get_device_info', kind: 'message', message: () => GetDeviceInfoRequest },
    { no: 2008, name: 'dish_get_obstruction_map', kind: 'message', message: () => DishGetObstructionMapRequest },
  ],
};

export const Response: MessageSchema = {
  name: 'Response',
  fields: [
    { no: 1, name: 'id', kind: 'uint64' },
    { no: 2, name: 'status', kind: 'message', message: () => Status },
    { no: 1004, name: 'get_device_info', kind: 'message', message: () => GetDeviceInfoResponse },
    { no: 2004, name: 'dish_get_status', kind: 'message', message: () => DishGetStatusResponse },
    { no: 2006, name: 'dish_get_history', kind: 'message', message: () => DishGetHistoryResponse },
    { no: 2008, name: 'dish_get_obstruction_map', kind: 'message', message: () => DishGetObstructionMapResponse },
  ],
};

/** Every schema, for the drift test against the .proto file. */
export const ALL_SCHEMAS = [
  Status, DeviceInfo, DeviceState, GetDeviceInfoResponse, DishAlerts, DishObstructionStats,
  DishOutage, DishGetStatusResponse, DishGetHistoryResponse, DishGetObstructionMapResponse,
  Request, Response,
];

// ---------- Typed views of decoded messages ----------

export interface DishOutageMsg {
  cause?: number;
  start_timestamp_ns?: bigint;
  duration_ns?: bigint;
  did_switch?: boolean;
}

export interface DishStatusMsg {
  device_info?: { id?: string; hardware_version?: string; software_version?: string };
  device_state?: { uptime_s?: bigint };
  pop_ping_drop_rate?: number;
  pop_ping_latency_ms?: number;
  downlink_throughput_bps?: number;
  uplink_throughput_bps?: number;
  obstruction_stats?: { fraction_obstructed?: number; currently_obstructed?: boolean; valid_s?: number };
  alerts?: Record<string, boolean>;
  outage?: DishOutageMsg;
}

export interface DishHistoryMsg {
  current?: bigint;
  pop_ping_drop_rate?: Float32Array;
  pop_ping_latency_ms?: Float32Array;
  downlink_throughput_bps?: Float32Array;
  uplink_throughput_bps?: Float32Array;
  power_in?: Float32Array;
  outages?: DishOutageMsg[];
}

export interface ObstructionMapMsg {
  num_rows?: number;
  num_cols?: number;
  snr?: Float32Array;
  max_theta_deg?: number;
  map_reference_frame?: number;
}
