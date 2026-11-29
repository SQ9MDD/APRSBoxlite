import { decodeAprsPosition, unwrapAprsPacket } from './aprsPosition';
import { identifyAprsDevice } from './tocalls';
import { decodeAprsExtensions } from './aprsExtensions';
import type { Station } from '../types';
import type { TrafficFrame } from './kissTcpRx';

export const STATION_AGE_MS = 60 * 60 * 1_000;
const MAX_STATIONS = 1_000;
const MAX_TRACK_POINTS = 60;

export class StationStore {
  private readonly stations = new Map<string, Station>();
  private readonly statuses = new Map<string, { text: string; receivedAt: number }>();
  private readonly onChange: (stations: Station[]) => void;
  private expiration: ReturnType<typeof setTimeout> | undefined;

  constructor(onChange: (stations: Station[]) => void) {
    this.onChange = onChange;
  }

  receive(
    packet: string,
    sourceInterface?: string,
    reception?: Pick<TrafficFrame, 'source' | 'direction'>,
  ): void {
    const position = decodeAprsPosition(packet);
    const effectivePacket = unwrapAprsPacket(packet);
    if (!effectivePacket) return;
    const headerMatch = effectivePacket.match(
      /^\s*([A-Z0-9]{1,6}(?:-\d{1,2})?)>\s*([^,:]+)(?:,([^:]*))?:/i,
    );
    if (!headerMatch) return;
    const source = headerMatch[1].toUpperCase().replace(/-0$/, '');
    const callsign = position?.entityType ? position.callsign : source;
    const destination = headerMatch[2].trim().toUpperCase();
    if (!destination) return;
    const path = headerMatch[3] ?? '';
    const previous = this.stations.get(callsign);
    const now = Date.now();
    const information = effectivePacket.slice(effectivePacket.indexOf(':') + 1);
    if (information.startsWith('>')) {
      const text = information.slice(1).replace(/^\d{6}z/i, '').replace(/[\r\n]+$/, '');
      this.statuses.delete(source);
      this.statuses.set(source, { text, receivedAt: now });
      while (this.statuses.size > MAX_STATIONS) this.statuses.delete(this.statuses.keys().next().value!);
    }
    // Keep object report reception separate from the reporting station's RF status.
    const receptionHistory = position?.entityType && previous?.owner !== position.owner ? undefined : previous;
    const objectReportOnRf = !!position?.entityType && reception?.source === 'kiss' && reception.direction === 'rx';
    const objectRfHeardAt = objectReportOnRf ? now : receptionHistory?.objectRfHeardAt;
    const objectDirectHeardAt = objectReportOnRf && effectivePacket === packet && !path.includes('*')
      ? now : receptionHistory?.objectDirectHeardAt;
    // Only the originating station heard on RF can be directly heard locally.
    const heardOnRf = reception?.source === 'kiss' &&
      reception.direction === 'rx' &&
      !position?.entityType && !previous?.entityType;
    const rfHeardAt = heardOnRf ? now : previous?.rfHeardAt;
    const lastHeardSource = reception?.direction === 'rx' ? reception.source : receptionHistory?.lastHeardSource;
    const directHeardAt = heardOnRf && effectivePacket === packet && !path.includes('*')
      ? now
      : previous?.directHeardAt;
    const device = identifyAprsDevice(destination, effectivePacket.slice(effectivePacket.indexOf(':') + 1)) ?? previous?.aprsDevice;
    if (position?.entityType && position.alive === false) {
      if (previous?.entityType === position.entityType) { this.stations.delete(callsign); this.publish(); }
      return;
    }
    if (!position) {
      if (
        !previous ||
        Date.now() -
          Date.parse(previous.positionReceivedAt ?? previous.lastHeard) >=
          STATION_AGE_MS
      ) {
        if (information.startsWith('>')) this.publish();
        return;
      }
      this.stations.set(callsign, {
        ...previous,
        aprsDevice: device,
        aprsClient: device?.identifiedAs ?? previous.aprsClient,
        destination,
        path,
        sourceInterface,
        directHeardAt,
        rfHeardAt,
        lastHeardSource,
        ...(information.startsWith('>') && !previous.entityType ? { status: this.statuses.get(source)?.text } : {}),
        lastHeard: new Date().toISOString(),
      });
      this.publish();
      return;
    }

    // AX.25 represents SSID zero as a bare callsign in the RX pipeline.
    const track = (previous?.track ?? []).filter(
      (point) => point.receivedAt > now - STATION_AGE_MS,
    );
    const last = track[track.length - 1];
    if (
      !last ||
      last.latitude !== position.latitude ||
      last.longitude !== position.longitude
    ) {
      track.push({
        latitude: position.latitude,
        longitude: position.longitude,
        receivedAt: now,
      });
    } else last.receivedAt = now;
    const phg = decodePhg(position.comment);
    this.stations.delete(callsign);
    this.stations.set(callsign, {
      ...position,
      callsign,
      ...(!position.entityType && this.statuses.has(source) && now - this.statuses.get(source)!.receivedAt < STATION_AGE_MS
        ? { status: this.statuses.get(source)!.text } : {}),
      aprsDevice: device,
      aprsClient: device?.identifiedAs ?? previous?.aprsClient,
      destination,
      path,
      sourceInterface,
      directHeardAt,
      rfHeardAt,
      objectRfHeardAt,
      objectDirectHeardAt,
      lastHeardSource,
      name: position.entityType === 'object' ? 'APRS object' : position.entityType === 'item' ? 'APRS item' : 'APRS station',
      kind:
        position.entityType ? 'object' :
        effectivePacket.split(':', 2)[1]?.startsWith("'") ||
        effectivePacket.split(':', 2)[1]?.startsWith('`') ||
        track.length > 1
          ? 'mobile'
          : position.symbol[1] === '_'
            ? 'weather'
            : 'station',
      lastHeard: new Date(now).toISOString(),
      positionReceivedAt: new Date(now).toISOString(),
      decoded: decodeAprsExtensions(effectivePacket, position.comment, position.symbol),
      track: track.slice(-MAX_TRACK_POINTS),
      phg,
    });
    if (this.stations.size > MAX_STATIONS) {
      const oldest = this.stations.keys().next().value;
      if (oldest !== undefined) this.stations.delete(oldest);
    }
    this.publish();
  }

  snapshot(): Station[] {
    const cutoff = Date.now() - STATION_AGE_MS;
    return [...this.stations.values()]
      .filter(
        (station) =>
          Date.parse(station.positionReceivedAt ?? station.lastHeard) > cutoff,
      )
      .reverse();
  }

  refreshDeviceIdentification(): void {
    let changed = false;
    for (const [key, station] of this.stations) {
      if (!station.destination) continue;
      const micE = station.aprsDevice?.identifierKind === 'mic-e' ? `\`AAAAAAAA${station.aprsDevice.actualIdentifier}` : '';
      const device = identifyAprsDevice(station.destination, micE);
      if (JSON.stringify(device) === JSON.stringify(station.aprsDevice)) continue;
      this.stations.set(key, { ...station, aprsDevice: device, aprsClient: device?.identifiedAs });
      changed = true;
    }
    if (changed) this.publish();
  }

  dispose(): void {
    clearTimeout(this.expiration);
    this.stations.clear();
    this.statuses.clear();
  }

  private publish(): void {
    clearTimeout(this.expiration);
    const now = Date.now();
    let nextExpiration = Infinity;
    for (const [callsign, status] of this.statuses) {
      const expiresAt = status.receivedAt + STATION_AGE_MS;
      if (expiresAt <= now) {
        this.statuses.delete(callsign);
        const station = this.stations.get(callsign);
        if (station && !station.entityType) delete station.status;
      } else nextExpiration = Math.min(nextExpiration, expiresAt);
    }
    for (const [callsign, station] of this.stations) {
      if (station.directHeardAt !== undefined) {
        const expiresAt = station.directHeardAt + STATION_AGE_MS;
        if (expiresAt <= now) delete station.directHeardAt;
        else nextExpiration = Math.min(nextExpiration, expiresAt);
      }
      if (station.rfHeardAt !== undefined) {
        const expiresAt = station.rfHeardAt + STATION_AGE_MS;
        if (expiresAt <= now) delete station.rfHeardAt;
        else nextExpiration = Math.min(nextExpiration, expiresAt);
      }
      for (const key of ['objectRfHeardAt', 'objectDirectHeardAt'] as const) {
        const heardAt = station[key];
        if (heardAt === undefined) continue;
        const expiresAt = heardAt + STATION_AGE_MS;
        if (expiresAt <= now) delete station[key];
        else nextExpiration = Math.min(nextExpiration, expiresAt);
      }
      station.track = station.track.filter(
        (point) => point.receivedAt > now - STATION_AGE_MS,
      );
      if (station.track.length)
        nextExpiration = Math.min(
          nextExpiration,
          station.track[0].receivedAt + STATION_AGE_MS,
        );
      const expiresAt =
        Date.parse(station.positionReceivedAt ?? station.lastHeard) +
        STATION_AGE_MS;
      if (expiresAt <= now) this.stations.delete(callsign);
      else nextExpiration = Math.min(nextExpiration, expiresAt);
    }
    if (Number.isFinite(nextExpiration)) {
      this.expiration = setTimeout(() => this.publish(), nextExpiration - now);
      this.expiration.unref();
    }
    this.onChange(this.snapshot());
  }
}

export function decodePhg(comment: string): Station['phg'] {
  const match = comment.match(/PHG([0-9])([0-9])([0-9])([0-8])(?!\d)/i);
  if (!match) return undefined;
  const power = Number(match[1]) ** 2;
  if (!power) return undefined;
  const height = 10 * 2 ** Number(match[2]);
  const gain = 10 ** (Number(match[3]) / 10);
  const rangeKm =
    Math.sqrt(2 * height * Math.sqrt((power / 10) * (gain / 2))) * 1.609344;
  return { rangeKm, direction: Number(match[4]) };
}
