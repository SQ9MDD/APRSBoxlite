import type { Station } from '../types';

export function stationReception(station: Station): { kind: 'direct' | 'relayed' | 'internet' | 'unknown'; heardAt?: number } {
  const direct = station.entityType ? station.objectDirectHeardAt : station.directHeardAt;
  const rf = station.entityType ? station.objectRfHeardAt : station.rfHeardAt;
  if (direct !== undefined) return { kind: 'direct', heardAt: direct };
  if (rf !== undefined) return { kind: 'relayed', heardAt: rf };
  const internet = station.lastHeardSource === 'aprs-is' ||
    (station.lastHeardSource === undefined && /^APRS-IS\s*·/i.test(station.sourceInterface ?? ''));
  return { kind: internet ? 'internet' : 'unknown' };
}

export const stationMetricIcons: Record<string, string> = {
  Speed:
    '<path d="M4 18a9 9 0 1 1 16 0M12 14l4-5"/><circle cx="12" cy="14" r="1"/>',
  Course: '<path d="m12 3 7 18-7-4-7 4 7-18Z"/>',
  Altitude: '<path d="m3 19 7-12 4 7 2-3 5 8H3Z"/>',
  PHG: '<path d="M12 11 8 21M12 11l4 10M9 18h6M8 21h8"/><circle cx="12" cy="8" r="2"/><path d="M7.8 4a6 6 0 0 0 0 8M16.2 4a6 6 0 0 1 0 8"/>',
  QSY: '<path d="m6 8 11-5M5 8h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z"/><circle cx="8" cy="14" r="2"/><path d="M13 12h5M13 16h5"/>',
  Temperature: '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0ZM12 9v8"/>',
  Humidity: '<path d="M12 3s-6 7-6 11a6 6 0 0 0 12 0c0-4-6-11-6-11Z"/>',
  Pressure: '<circle cx="12" cy="12" r="9"/><path d="m12 12 4-4M8 16h8"/>',
  Wind: '<path d="M3 8h12c4 0 4-5 1-5-1 0-2 1-2 2M2 12h17c4 0 4 5 1 5-1 0-2-1-2-2M4 16h8c3 0 3 5 0 5-1 0-2-1-2-2"/>',
  'Wind gust':
    '<path d="M3 8h12c4 0 4-5 1-5-1 0-2 1-2 2M2 12h17c4 0 4 5 1 5-1 0-2-1-2-2M4 16h8"/>',
  Distance:
    '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
};

export function stationEntityLabel(station: Station): string {
  return station.entityType === 'object' ? 'APRS object' : station.entityType === 'item' ? 'APRS item' : 'Station beacon';
}

export function messageCapability(station: Station): { className: string; description: string } {
  const capable = station.entityType ? undefined : station.messageCapable;
  return capable === true
    ? { className: 'message-capable', description: 'Station reports APRS messaging support' }
    : capable === false
      ? { className: 'message-not-capable', description: 'Station does not report APRS messaging support; you can still send a message' }
      : { className: 'message-capability-unknown', description: 'Messaging support is unknown; you can still send a message' };
}
