import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useApp } from '../context/AppContext';
import { getMapTileConfig } from '../utils/mapTiles';
import { distanceM } from '../utils/haversine';
import { computeAnimationPlan, interpolateLatLng } from '../utils/markerInterpolation';

export default function YatraMap({
  currentLat,
  currentLng,
  destLat,
  destLng,
  routeCoords = [],
  trainLegs = null,
  originStation = null,
  destStation = null,
  activeLegIndex = 0,
  leftPanelOpen = false,
}) {
  const { isDarkMode } = useApp();
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const userMarkerRef = useRef(null);
  const userIconRef = useRef(null);
  const destMarkerRef = useRef(null);
  const originStationMarkerRef = useRef(null);
  const destStationMarkerRef = useRef(null);
  const routeLayerRef = useRef(null);
  const roadPolylineRef = useRef(null);
  const roadLatLngsRef = useRef([]);
  const hasCenteredRef = useRef(false);
  const userAnimRafRef = useRef(null);
  const lastFixTimeRef = useRef(0);
  const lastTargetLatLngRef = useRef(null);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined;

    const initialCenter = currentLat && currentLng ? [currentLat, currentLng] : [20.5937, 78.9629];
    const initialZoom = currentLat && currentLng ? 13 : 5;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      zoomControl: false,
    });

    const tileConfig = getMapTileConfig(isDarkMode);
    tileLayerRef.current = L.tileLayer(tileConfig.url, tileConfig.options).addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    routeLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      if (userAnimRafRef.current !== null) {
        cancelAnimationFrame(userAnimRafRef.current);
        userAnimRafRef.current = null;
      }
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      userMarkerRef.current = null;
      userIconRef.current = null;
      destMarkerRef.current = null;
      originStationMarkerRef.current = null;
      destStationMarkerRef.current = null;
      routeLayerRef.current = null;
      roadPolylineRef.current = null;
      roadLatLngsRef.current = [];
      hasCenteredRef.current = false;
      lastFixTimeRef.current = 0;
      lastTargetLatLngRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swap Light / Dark open-source map tiles smoothly without recreating map or losing markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const tileConfig = getMapTileConfig(isDarkMode);
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = L.tileLayer(tileConfig.url, tileConfig.options).addTo(map);
    tileLayerRef.current.bringToBack?.();
  }, [isDarkMode]);

  // Smoothly animate user location blue dot on every GPS fix via requestAnimationFrame
  // (never CSS-transition Leaflet's own pan/zoom transform, and never recreate the marker/icon)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || typeof currentLat !== 'number' || typeof currentLng !== 'number') return;
    if (!Number.isFinite(currentLat) || !Number.isFinite(currentLng) || (currentLat === 0 && currentLng === 0)) return;

    if (!userIconRef.current) {
      userIconRef.current = L.divIcon({
        className: 'ya-user-marker-wrapper',
        html: '<div class="ya-user-pulse"></div><div class="ya-user-dot"></div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
    }

    const syncRoadTail = (lat, lng) => {
      const poly = roadPolylineRef.current;
      const pts = roadLatLngsRef.current;
      if (!poly || !pts || pts.length < 2) return;
      // Keep the trimmed blue line attached to the gliding dot only when on-route (within existing 55m tolerance)
      if (distanceM(pts[0][0], pts[0][1], lat, lng) <= 55) {
        pts[0] = [lat, lng];
        poly.setLatLngs(pts);
      }
    };

    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const fixIntervalMs = lastFixTimeRef.current > 0 ? now - lastFixTimeRef.current : 0;
    const to = { lat: currentLat, lng: currentLng };

    if (!userMarkerRef.current) {
      userMarkerRef.current = L.marker([currentLat, currentLng], {
        icon: userIconRef.current,
        zIndexOffset: 1000,
      })
        .addTo(map)
        .bindPopup('You are here');
      lastFixTimeRef.current = now;
      lastTargetLatLngRef.current = to;
      syncRoadTail(currentLat, currentLng);
    } else {
      const currentRendered = userMarkerRef.current.getLatLng();
      const from = { lat: currentRendered.lat, lng: currentRendered.lng };
      const prevTarget = lastTargetLatLngRef.current;

      // Avoid restarting an animation for duplicate identical fixes
      if (prevTarget && prevTarget.lat === to.lat && prevTarget.lng === to.lng) {
        return;
      }

      const plan = computeAnimationPlan(from, to, fixIntervalMs, Boolean(prevTarget), distanceM);
      lastFixTimeRef.current = now;
      lastTargetLatLngRef.current = to;

      if (plan.mode === 'skip') {
        return;
      }

      if (userAnimRafRef.current !== null) {
        cancelAnimationFrame(userAnimRafRef.current);
        userAnimRafRef.current = null;
      }

      if (plan.mode === 'snap') {
        userMarkerRef.current.setLatLng([to.lat, to.lng]);
        syncRoadTail(to.lat, to.lng);
      } else {
        let startTime = null;
        const duration = plan.durationMs;
        const easing = plan.easing;

        const step = (frameNow) => {
          const marker = userMarkerRef.current;
          if (!marker) {
            userAnimRafRef.current = null;
            return;
          }
          if (startTime === null) startTime = frameNow;
          const t = (frameNow - startTime) / duration;
          if (t >= 1) {
            marker.setLatLng([to.lat, to.lng]);
            syncRoadTail(to.lat, to.lng);
            userAnimRafRef.current = null;
            return;
          }
          const pos = interpolateLatLng(from, to, t, easing);
          marker.setLatLng([pos.lat, pos.lng]);
          syncRoadTail(pos.lat, pos.lng);
          userAnimRafRef.current = requestAnimationFrame(step);
        };

        userAnimRafRef.current = requestAnimationFrame(step);
      }
    }

    if (!hasCenteredRef.current) {
      hasCenteredRef.current = true;
      map.setView([currentLat, currentLng], 13, { animate: true });
    }
  }, [currentLat, currentLng]);

  // Update destination pin
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (destLat && destLng) {
      const destIcon = L.divIcon({
        className: 'ya-dest-marker-wrapper',
        html: '<div class="ya-red-pin"></div>',
        iconSize: [30, 30],
        iconAnchor: [15, 30],
      });

      if (!destMarkerRef.current) {
        destMarkerRef.current = L.marker([destLat, destLng], { icon: destIcon, zIndexOffset: 900 })
          .addTo(map)
          .bindPopup('Destination');
      } else {
        destMarkerRef.current.setLatLng([destLat, destLng]);
      }
    } else if (destMarkerRef.current) {
      map.removeLayer(destMarkerRef.current);
      destMarkerRef.current = null;
    }
  }, [destLat, destLng]);

  // Update station pins for multi-modal train mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const hasTrainLegs = Array.isArray(trainLegs) && trainLegs.length > 0;

    if (hasTrainLegs && originStation?.lat && originStation?.lng) {
      const icon = L.divIcon({
        className: 'ya-station-marker-wrapper',
        html: '<div class="ya-station-pin" style="background:#2563EB">🚉</div>',
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      if (!originStationMarkerRef.current) {
        originStationMarkerRef.current = L.marker([originStation.lat, originStation.lng], { icon })
          .addTo(map)
          .bindPopup(`Origin: ${originStation.name || 'Station'}`);
      } else {
        originStationMarkerRef.current.setLatLng([originStation.lat, originStation.lng]);
      }
    } else if (originStationMarkerRef.current) {
      map.removeLayer(originStationMarkerRef.current);
      originStationMarkerRef.current = null;
    }

    if (hasTrainLegs && destStation?.lat && destStation?.lng) {
      const icon = L.divIcon({
        className: 'ya-station-marker-wrapper',
        html: '<div class="ya-station-pin" style="background:#EA580C">🚉</div>',
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      if (!destStationMarkerRef.current) {
        destStationMarkerRef.current = L.marker([destStation.lat, destStation.lng], { icon })
          .addTo(map)
          .bindPopup(`Destination: ${destStation.name || 'Station'}`);
      } else {
        destStationMarkerRef.current.setLatLng([destStation.lat, destStation.lng]);
      }
    } else if (destStationMarkerRef.current) {
      map.removeLayer(destStationMarkerRef.current);
      destStationMarkerRef.current = null;
    }
  }, [trainLegs, originStation, destStation]);

  // Draw route polylines (standard Road-only reuses polyline instance to avoid flicker on live trim)
  useEffect(() => {
    const group = routeLayerRef.current;
    if (!group) return;

    const hasTrainLegs = Array.isArray(trainLegs) && trainLegs.length > 0;

    if (hasTrainLegs) {
      roadPolylineRef.current = null;
      roadLatLngsRef.current = [];
      group.clearLayers();
      trainLegs.forEach((leg, index) => {
        if (!leg.coords || leg.coords.length < 2) return;
        const latLngs = leg.coords.map((c) => [c.latitude, c.longitude]);
        const isActive = index === activeLegIndex;
        const mod = String(
          leg.modality_class || (leg.type === 'train' ? 'MAINLINE_RAIL' : leg.type === 'walk' ? 'WALK' : 'ROAD')
        ).toUpperCase();
        const midPoint = latLngs[Math.floor(latLngs.length / 2)];

        if (mod === 'METRO') {
          const lineColor = leg.line_color || '#4F46E5';
          L.polyline(latLngs, {
            color: lineColor,
            weight: isActive ? 7 : 5,
            opacity: isActive ? 0.96 : 0.72,
          }).addTo(group);

          const lineLabel = leg.line_name ? ` ${leg.line_name}` : '';
          const stopsInfo = leg.stops_count ? ` (${leg.stops_count} stops)` : '';
          const metroIcon = L.divIcon({
            className: 'ya-mode-map-badge-wrap',
            html: `<div class="ya-mode-map-badge metro" style="background:${lineColor}">M${leg.line_name ? `<span>${leg.line_name}</span>` : ''}</div>`,
            iconSize: [null, 24],
            iconAnchor: [14, 12],
          });
          L.marker(midPoint, { icon: metroIcon })
            .addTo(group)
            .bindPopup(`Metro${lineLabel}${stopsInfo}: ${leg.from_station_name || ''} → ${leg.to_station_name || ''}`);
        } else if (mod === 'SUBURBAN_RAIL' || mod === 'MAINLINE_RAIL' || mod === 'RRTS') {
          // Rail bed base
          L.polyline(latLngs, {
            color: '#92400E',
            weight: isActive ? 7 : 5,
            opacity: isActive ? 0.92 : 0.68,
          }).addTo(group);
          // Dashed amber-orange ties (strictly distinct from Metro)
          L.polyline(latLngs, {
            color: '#F59E0B',
            weight: isActive ? 4.5 : 3,
            dashArray: '8, 8',
            opacity: 1.0,
          }).addTo(group);

          const railIcon = L.divIcon({
            className: 'ya-mode-map-badge-wrap',
            html: `<div class="ya-mode-map-badge rail">🚆<span>${mod === 'SUBURBAN_RAIL' ? 'Local' : mod === 'RRTS' ? 'RRTS' : 'Train'}</span></div>`,
            iconSize: [null, 24],
            iconAnchor: [24, 12],
          });
          L.marker(midPoint, { icon: railIcon })
            .addTo(group)
            .bindPopup(`${leg.line_name || mod.replace('_', ' ')}: ${leg.from_station_name || ''} → ${leg.to_station_name || ''}`);
        } else if (mod === 'WALK') {
          // Dotted teal footpath polyline
          L.polyline(latLngs, {
            color: '#0D9488',
            weight: isActive ? 5 : 4,
            dashArray: '3, 7',
            opacity: isActive ? 0.98 : 0.72,
          }).addTo(group);

          const meters = leg.baseline_distance_m != null ? Math.round(leg.baseline_distance_m) : Math.round(parseFloat(leg.distanceKm || 0) * 1000);
          const mins = leg.durationMin || Math.max(1, Math.round((leg.baseline_duration_sec || 0) / 60));
          const gateText = leg.from_gate ? ` · Exit ${leg.from_gate}` : '';
          const walkIcon = L.divIcon({
            className: 'ya-mode-map-badge-wrap',
            html: `<div class="ya-mode-map-badge walk">🚶<span>${meters}m · ${mins}m</span></div>`,
            iconSize: [null, 22],
            iconAnchor: [28, 11],
          });
          L.marker(midPoint, { icon: walkIcon })
            .addTo(group)
            .bindPopup(`Walk ${meters} m (${mins} min)${gateText}`);
        } else {
          // ROAD leg — solid slate-blue polyline
          L.polyline(latLngs, {
            color: isActive ? '#3B6998' : '#64748B',
            weight: isActive ? 6 : 4,
            opacity: isActive ? 0.92 : 0.65,
          }).addTo(group);
        }
      });
    } else if (routeCoords && routeCoords.length > 1) {
      // Road-only mode — preserve v1.0 style and update in-place via setLatLngs (zero tear-down flicker)
      const latLngs = routeCoords.map((coord) => [coord.latitude, coord.longitude]);
      if (userMarkerRef.current) {
        const rendered = userMarkerRef.current.getLatLng();
        if (distanceM(latLngs[0][0], latLngs[0][1], rendered.lat, rendered.lng) <= 55) {
          latLngs[0] = [rendered.lat, rendered.lng];
        }
      }
      roadLatLngsRef.current = latLngs;
      if (roadPolylineRef.current && group.hasLayer(roadPolylineRef.current)) {
        roadPolylineRef.current.setLatLngs(latLngs);
      } else {
        group.clearLayers();
        roadPolylineRef.current = L.polyline(latLngs, {
          color: '#2563EB',
          weight: 5,
          opacity: 0.85,
        }).addTo(group);
      }
    } else {
      roadPolylineRef.current = null;
      roadLatLngsRef.current = [];
      group.clearLayers();
    }
  }, [routeCoords, trainLegs, activeLegIndex]);

  // Re-fit bounds gently when a new destination is chosen (offset for open left panel)
  const lastFittedDestRef = useRef(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !destLat || !destLng) {
      lastFittedDestRef.current = null;
      return;
    }

    const fitKey = `${destLat},${destLng}:${leftPanelOpen ? 'open' : 'closed'}`;
    if (currentLat && currentLng) {
      if (lastFittedDestRef.current === `${fitKey}:both`) return;
      lastFittedDestRef.current = `${fitKey}:both`;

      const mapWidth = containerRef.current?.clientWidth || window.innerWidth || 1024;
      const isDesktop = mapWidth >= 640;
      const panelPad = leftPanelOpen && isDesktop
        ? Math.min(420, Math.round(mapWidth * 0.48)) + 48
        : 60;
      const safeLeftPad = Math.min(panelPad, Math.floor(mapWidth * 0.56));

      const bounds = L.latLngBounds([
        [currentLat, currentLng],
        [destLat, destLng],
      ]);
      map.fitBounds(bounds, {
        paddingTopLeft: [safeLeftPad, 145],
        paddingBottomRight: [48, 48],
        maxZoom: 14,
      });
    } else if (lastFittedDestRef.current !== `${fitKey}:dest`) {
      lastFittedDestRef.current = `${fitKey}:dest`;
      map.setView([destLat, destLng], 13, { animate: true });
    }
  }, [destLat, destLng, currentLat, currentLng, leftPanelOpen]);

  return (
    <div className="ya-map-container">
      <div ref={containerRef} className="ya-map-canvas" />
    </div>
  );
}
