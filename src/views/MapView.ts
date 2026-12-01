import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Station } from '../types';
import { createMapOverlays } from './MapOverlays';
import { createMapRuler, type RulerState } from './MapRuler';
import { createPacketRoutes } from './PacketRoutes';
import { relativeTime, stationFields } from './stationFields';
import type { Coordinates } from '../components/LocationPicker';
import type { MapSettings } from '../mapSettings';
import { activeMapSource, mapTileUrl } from '../mapSettings';
import { escapeHtml } from '../components/escapeHtml';
import { renderComment } from '../components/commentLink';
import { messageCapability, stationEntityLabel, stationMetricIcons, stationReception } from './stationPresentation';

const symbols = import.meta.glob('../components/icons/aprs-symbols/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

interface MapViewOptions {
  subscribeToStations: (update: (stations: Station[]) => void) => () => void;
  resetCenter: () => [number, number];
  viewport: MapViewport | undefined;
  onViewportChanged: (viewport: MapViewport) => void;
  overlayVisibility: () => {
    tracks: boolean;
    coverage: boolean;
    grid: boolean;
    ruler: boolean;
    packetRoutes: boolean;
  };
  rulerState: RulerState;
  onStationAction: (action: 'message' | 'details', callsign: string) => void;
  ownPosition: () => Coordinates | undefined;
  ownCallsign: () => string;
  mapSettings: MapSettings;
}

export interface MapViewport {
  latitude: number;
  longitude: number;
  zoom: number;
}

// Keep the selection in memory when navigating away from and back to the map.
let trackedCallsign: string | undefined;

function stationSymbol(station: Station): HTMLElement {
  const [table, code] = station.symbol;
  const index = (code?.charCodeAt(0) ?? 0) - 33;
  const iconPath = (name: string) =>
    symbols[`../components/icons/aprs-symbols/${name}.png`];
  const image = document.createElement('img');
  image.src =
    iconPath(`${table === '/' ? '' : 'a'}${String(index).padStart(2, '0')}`) ??
    iconPath('x');
  image.alt = '';
  image.width = image.height = 28;

  const content = document.createElement('span');
  content.append(image);
  if (/^[A-Z0-9]$/.test(table)) {
    const overlay = document.createElement('span');
    overlay.className = 'aprs-marker-overlay';
    overlay.textContent = table;
    content.append(overlay);
  }
  return content;
}

function stationIcon(station: Station): L.DivIcon {
  const content = stationSymbol(station);
  const reticle = document.createElement('span');
  reticle.className = 'station-track-reticle';
  reticle.setAttribute('aria-hidden', 'true');
  reticle.innerHTML = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="24" cy="24" r="19"/><path d="M24 1v8M24 39v8M1 24h8M39 24h8"/></svg>';
  content.append(reticle);
  const label = document.createElement('span');
  label.className = 'marker-label';
  label.textContent = station.callsign;
  content.append(label);

  return L.divIcon({
    className: 'aprs-marker-wrapper',
    html: content,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function stationDetails(
  station: Station,
  onAction: MapViewOptions['onStationAction'],
  ownPosition: Coordinates | undefined,
  tracking: boolean,
  onToggleTracking: () => boolean,
): HTMLElement {
  const details = document.createElement('div');
  details.className = 'map-station-popup';
  details.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>('a[data-external-link]');
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    void window.aprsbox.config
      .openExternal(link.getAttribute('href') ?? '')
      .catch(console.error);
  });
  const header = document.createElement('div');
  header.className = 'map-popup-header';
  const symbol = stationSymbol(station);
  symbol.className = 'map-popup-symbol';
  const identity = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = station.callsign;
  const type = document.createElement('span');
  type.className = 'map-popup-type';
  type.textContent = stationEntityLabel(station);
  identity.append(title, type);
  header.append(symbol, identity);
  details.append(header);

  const { kind, heardAt } = stationReception(station);
  if (kind !== 'unknown') {
    const badge = document.createElement('div');
    badge.className = `map-popup-rf is-${kind}`;
    const icon = document.createElement('span');
    icon.className = 'map-popup-rf-icon';
    icon.setAttribute('aria-hidden', 'true');
    const paths = kind === 'internet'
      ? '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>'
      : '<path d="M12 12v9M8 21h8M9 15h6"/><circle cx="12" cy="9" r="1.5"/><path d="M8.5 5.5a5 5 0 0 0 0 7M15.5 5.5a5 5 0 0 1 0 7M5.5 2.5a9 9 0 0 0 0 13M18.5 2.5a9 9 0 0 1 0 13"/>';
    icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
    const text = document.createElement('span');
    text.textContent = kind === 'direct' ? 'RF direct' : kind === 'relayed' ? 'RF via digi' : 'APRS-IS only';
    badge.title = heardAt !== undefined
      ? `Last ${kind === 'direct' ? 'direct' : 'relayed'} RF ${station.entityType ? 'report' : 'reception'}: ${new Date(heardAt).toLocaleString()}. Reception does not guarantee two-way communication.`
      : 'No direct or relayed RF reception recorded in the last 60 minutes.';
    badge.append(icon, text);
    header.append(badge);
  }

  const fields = stationFields(station, ownPosition);

  const highlights = document.createElement('div');
  highlights.className = 'map-popup-highlights';
  for (const [label, value] of fields) {
    if (!stationMetricIcons[label]) continue;
    const metric = document.createElement('div');
    metric.className = 'map-popup-metric';
    const pictogram = document.createElement('span');
    pictogram.className = 'map-popup-metric-icon';
    pictogram.setAttribute('aria-hidden', 'true');
    pictogram.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${stationMetricIcons[label]}</svg>`;
    const text = document.createElement('span');
    const caption = document.createElement('span');
    caption.className = 'map-popup-metric-label';
    caption.textContent = label;
    const reading = document.createElement('strong');
    reading.textContent = value;
    text.append(caption, reading);
    metric.append(pictogram, text);
    highlights.append(metric);
  }
  if (highlights.childElementCount) details.append(highlights);

  const list = document.createElement('dl');
  list.className = 'map-station-fields';
  // Put activity, location and human-readable information before packet metadata.
  const priority = [
    'Last activity',
    'Owner',
    'Position',
    'Position received',
    'Comment',
    'Status',
  ];
  if (!fields.some(([label]) => label === 'Status')) fields.push(['Status', '–']);
  const orderedFields = [...fields].sort(([a], [b]) => {
    const rank = (label: string) => {
      const index = priority.indexOf(label);
      return index < 0 ? priority.length : index;
    };
    return rank(a) - rank(b);
  });
  for (const [label, value] of orderedFields) {
    if (!value || stationMetricIcons[label] || value === 'Unknown') continue;
    const labelElement = document.createElement('dt');
    labelElement.textContent = label;
    const valueElement = document.createElement('dd');
    if (label === 'Comment') valueElement.className = 'map-station-comment';
    if (label === 'Status' && value !== '–') valueElement.className = 'map-station-status';
    if (label === 'Last activity') {
      const elapsed = relativeTime(station.lastHeard);
      valueElement.textContent = elapsed ? value + ' (' + elapsed + ')' : value;

      valueElement.dataset.lastActivity = station.lastHeard;
    } else if (label === 'Comment' || label === 'Status')
      valueElement.innerHTML = renderComment(value);
    else valueElement.textContent = value;
    list.append(labelElement, valueElement);
  }
  details.append(list);
  const actions = document.createElement('div');
  actions.className = 'map-station-actions';
  for (const [action, label] of [
    ['message', 'Send message'],
    ['details', 'View details'],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (action === 'message') {
      const capability = messageCapability(station);
      button.classList.add(capability.className);
      button.title = capability.description;
      button.setAttribute('aria-label', `${label}. ${button.title}`);
    }
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onAction(
        action,
        action === 'message' && station.owner
          ? station.owner
          : station.callsign,
      );
    });
    actions.append(button);
  }
  if (tracking || (station.decoded?.courseDegrees !== undefined && station.decoded.speedKnots !== undefined)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'map-station-track';
    const setTrackingState = (enabled: boolean) => {
      button.textContent = enabled ? 'Untrack' : 'Track';
      button.setAttribute('aria-pressed', String(enabled));
      button.title = enabled ? 'Stop following this station' : 'Follow this station on the map';
    };
    setTrackingState(tracking);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      setTrackingState(onToggleTracking());
    });
    actions.append(button);
  }
  details.append(actions);
  return details;
}

export function renderMapView({
  subscribeToStations,
  resetCenter,
  viewport,
  onViewportChanged,
  overlayVisibility,
  rulerState,
  onStationAction,
  ownPosition,
  ownCallsign,
  mapSettings,
}: MapViewOptions): {
  html: string;
  mount: (element: HTMLElement) => () => void;
} {
  return {
    html: `<div class="map-view"><div id="aprs-map" class="aprs-map" aria-label="APRS station map"></div></div>`,
    mount: (element) => {
      const mapElement = element.querySelector<HTMLDivElement>('#aprs-map');
      if (!mapElement) return () => undefined;
      const map = L.map(mapElement, {
        zoomControl: false,
        attributionControl: true,
        minZoom: 0,
        maxZoom: 19,
      }).setView(
        viewport ? [viewport.latitude, viewport.longitude] : resetCenter(),
        viewport?.zoom ?? 12,
      );
      const syncStationLabelVisibility = () => {
        mapElement.classList.toggle(
          'map-station-labels-hidden',
          map.getZoom() <= mapSettings.stationLabelHideAtZoom,
        );
        window.dispatchEvent(new Event('aprs-map:label-visibility'));
      };
      syncStationLabelVisibility();
      map.on('zoomend', syncStationLabelVisibility);
      const saveViewport = () => {
        const center = map.getCenter();
        onViewportChanged({
          latitude: center.lat,
          longitude: center.lng,
          zoom: map.getZoom(),
        });
      };
      map.on('moveend zoomend', saveViewport);
      const resetMapView = () => map.setView(resetCenter(), 12);
      window.addEventListener('aprs-map:reset', resetMapView);
      const maskPane = map.createPane('map-mask');
      maskPane.classList.add('map-mask-pane');
      const mask = document.createElement('div');
      mask.className = 'map-mask-layer';
      maskPane.append(mask);
      const syncMask = () => {
        const position = L.DomUtil.getPosition(map.getPane('mapPane')!);
        const size = map.getSize();
        maskPane.style.left = `${-(position?.x ?? 0)}px`;
        maskPane.style.top = `${-(position?.y ?? 0)}px`;
        maskPane.style.width = `${size.x}px`;
        maskPane.style.height = `${size.y}px`;
      };
      map.on('resize zoom move', syncMask);
      syncMask();
      L.control.zoom({ position: 'bottomleft' }).addTo(map);
      const source = activeMapSource(mapSettings);
      const centerStation = (event: Event) => {
        const { latitude, longitude, panelLeft } = (
          event as CustomEvent<{
            latitude: number;
            longitude: number;
            panelLeft?: number;
          }>
        ).detail;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        const zoom = Math.min(18, source.maxZoom, map.getMaxZoom());
        const mapWidth = map.getSize().x;
        const visibleWidth =
          panelLeft === undefined
            ? mapWidth
            : Math.max(
                0,
                Math.min(
                  mapWidth,
                  panelLeft - mapElement.getBoundingClientRect().left,
                ),
              );
        const offset = (mapWidth - visibleWidth) / 2;
        const center = map.unproject(
          map.project([latitude, longitude], zoom).add([offset, 0]),
          zoom,
        );
        map.setView(center, zoom);
      };
      window.addEventListener('aprs-map:center-station', centerStation);
      L.tileLayer(mapTileUrl(source), {
        maxZoom: 19,
        minZoom: source.minZoom,
        maxNativeZoom: source.maxZoom,
        attribution: escapeHtml(source.attribution),
      }).addTo(map);
      const overlays = createMapOverlays(
        map,
        mapSettings.coverageFillOpacity / 100,
      );
      const ruler = createMapRuler(map, rulerState);
      let routeStations: Station[] = [];
      const packetRoutes = createPacketRoutes(
        map,
        () => routeStations,
        ownPosition,
        ownCallsign,
      );
      const updateVisibility = () => {
        const visibility = overlayVisibility();
        overlays.setVisibility(visibility);
        ruler.setVisible(visibility.ruler);
        packetRoutes.setVisible(visibility.packetRoutes);
      };
      updateVisibility();
      window.addEventListener('aprs-map:overlays', updateVisibility);
      const markers = new Map<string, { marker: L.Marker; station: Station }>();
      const setTrackingMarker = (callsign: string | undefined, enabled: boolean) => {
        if (callsign) markers.get(callsign)?.marker.getElement()?.classList.toggle('is-tracked', enabled);
      };
      const followPosition = (latitude: number, longitude: number) => {
        const mapBounds = mapElement.getBoundingClientRect();
        const scroller = mapElement.closest('.content-area')?.querySelector<HTMLElement>('.right-panel .station-panel');
        const panelBounds = scroller?.getBoundingClientRect();
        const mapWidth = map.getSize().x;
        const visibleWidth = panelBounds && panelBounds.width > 0
          ? Math.max(0, Math.min(mapWidth, panelBounds.left - mapBounds.left))
          : mapWidth;
        const offset = (mapWidth - visibleWidth) / 2;
        const zoom = map.getZoom();
        map.panTo(map.unproject(map.project([latitude, longitude], zoom).add([offset, 0]), zoom));
      };
      const popupContent = (station: Station) => stationDetails(
        station,
        onStationAction,
        ownPosition(),
        trackedCallsign === station.callsign,
        () => {
          if (trackedCallsign === station.callsign) {
            setTrackingMarker(trackedCallsign, false);
            trackedCallsign = undefined;
            return false;
          }
          setTrackingMarker(trackedCallsign, false);
          trackedCallsign = station.callsign;
          setTrackingMarker(trackedCallsign, true);
          const current = markers.get(station.callsign)?.station ?? station;
          followPosition(current.latitude, current.longitude);
          return true;
        },
      );
      const popupDimensions = () => {
        const mapBounds = mapElement.getBoundingClientRect();
        const panel = mapElement.closest('.content-area')?.querySelector<HTMLElement>('.right-panel');
        const panelBounds = panel?.getBoundingClientRect();
        const mapWidth = map.getSize().x;
        const coveredWidth = panelBounds && panelBounds.width > 0 && panelBounds.left < mapBounds.right && panelBounds.right > mapBounds.left
          ? Math.max(0, Math.min(mapWidth, mapBounds.right - panelBounds.left))
          : 0;
        const availableWidth = Math.max(1, mapWidth - coveredWidth - 50);
        return {
          minWidth: Math.min(320, availableWidth),
          maxWidth: Math.min(420, availableWidth),
          maxHeight: Math.max(1, map.getSize().y - 90),
          autoPanPaddingBottomRight: L.point(coveredWidth + 12, 12),
        };
      };
      const activityTimer = setInterval(() => {
        for (const value of mapElement.querySelectorAll<HTMLElement>(
          '[data-last-activity]',
        )) {
          const timestamp = value.dataset.lastActivity!;
          const elapsed = relativeTime(timestamp);
          value.textContent = `${new Date(timestamp).toLocaleString()}${elapsed ? ` (${elapsed})` : ''}`;
        }
      }, 10_000);
      const unsubscribe = subscribeToStations((stations) => {
        routeStations = stations;
        overlays.updateStations(stations);
        const active = new Set<string>();
        for (const station of stations) {
          active.add(station.callsign);
          const existing = markers.get(station.callsign);
          const coordinates: L.LatLngTuple = [
            station.latitude,
            station.longitude,
          ];
          if (existing) {
            const previous = existing.station;
            if (
              station.latitude !== previous.latitude ||
              station.longitude !== previous.longitude
            ) {
              existing.marker.setLatLng(coordinates);
            }
            if (
              trackedCallsign === station.callsign &&
              (station.lastHeard !== previous.lastHeard ||
                station.positionReceivedAt !== previous.positionReceivedAt ||
                station.latitude !== previous.latitude ||
                station.longitude !== previous.longitude)
            ) followPosition(station.latitude, station.longitude);
            if (station.symbol !== previous.symbol) {
              existing.marker.setIcon(stationIcon(station));
              setTrackingMarker(station.callsign, trackedCallsign === station.callsign);
            }
            if (
              station.lastHeard !== previous.lastHeard ||
              station.comment !== previous.comment ||
              station.status !== previous.status ||
              station.aprsClient !== previous.aprsClient ||
              station.aprsDevice !== previous.aprsDevice ||
              station.owner !== previous.owner ||
              station.entityType !== previous.entityType ||
              station.messageCapable !== previous.messageCapable ||
              station.directHeardAt !== previous.directHeardAt ||
              station.rfHeardAt !== previous.rfHeardAt ||
              station.objectDirectHeardAt !== previous.objectDirectHeardAt ||
              station.objectRfHeardAt !== previous.objectRfHeardAt ||
              station.lastHeardSource !== previous.lastHeardSource ||
              station.symbol !== previous.symbol ||
              station.decoded !== previous.decoded ||
              station.sourceInterface !== previous.sourceInterface ||
              station.path !== previous.path ||
              station.latitude !== previous.latitude ||
              station.longitude !== previous.longitude
            ) {
              existing.marker.setPopupContent(
                popupContent(station),
              );
            }
            existing.station = station;
          } else {
            const marker = L.marker(coordinates, {
              icon: stationIcon(station),
              alt: station.callsign,
            }).addTo(map);
            const markerElement = marker.getElement();
            if (markerElement) {
              markerElement.dataset.stationTooltip = station.callsign;
              markerElement.setAttribute('aria-label', station.callsign);
            }
            marker.bindPopup(
              popupContent(station),
              {
                autoPan: false,
                autoPanPadding: [12, 12],
                ...popupDimensions(),
                className: 'map-station-popup-container',
              },
            );
            marker.on('popupopen', () => {
              const current = markers.get(station.callsign)?.station ?? station;
              const popup = marker.getPopup();
              if (popup) Object.assign(popup.options, popupDimensions(), { autoPan: true });
              marker.setPopupContent(
                popupContent(current),
              );
              if (popup) popup.options.autoPan = false;
            });
            markers.set(station.callsign, { marker, station });
            setTrackingMarker(station.callsign, trackedCallsign === station.callsign);
            if (trackedCallsign === station.callsign) followPosition(station.latitude, station.longitude);
          }
        }
        for (const [callsign, entry] of markers) {
          if (active.has(callsign)) continue;
          entry.marker.remove();
          markers.delete(callsign);
          if (trackedCallsign === callsign) trackedCallsign = undefined;
        }
        if (trackedCallsign && !active.has(trackedCallsign)) trackedCallsign = undefined;
      });
      const resizePopup = () => {
        for (const { marker } of markers.values()) {
          const popup = marker.getPopup();
          if (!popup?.isOpen()) continue;
          Object.assign(popup.options, popupDimensions());
          popup.update();
        }
      };
      map.on('resize', resizePopup);
      const resize = () => map.invalidateSize({ pan: false });
      window.addEventListener('aprs-map:visible', resize);
      requestAnimationFrame(resize);
      return () => {
        clearInterval(activityTimer);
        unsubscribe();
        overlays.dispose();
        packetRoutes.dispose();
        ruler.dispose();
        window.removeEventListener('aprs-map:overlays', updateVisibility);
        window.removeEventListener('aprs-map:visible', resize);
        window.removeEventListener('aprs-map:reset', resetMapView);
        window.removeEventListener('aprs-map:center-station', centerStation);
        map.off('resize zoom move', syncMask);
        map.off('resize', resizePopup);
        map.off('zoomend', syncStationLabelVisibility);
        map.remove();
      };
    },
  };
}
