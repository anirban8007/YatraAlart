import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN || '';

function getTileConfig() {
  if (MAPBOX_TOKEN) {
    return {
      url: `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/{z}/{x}/{y}?access_token=${MAPBOX_TOKEN}`,
      options: {
        tileSize: 512,
        zoomOffset: -1,
        maxZoom: 20,
        attribution: '© Mapbox © OpenStreetMap',
      },
    };
  }
  return {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    },
  };
}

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
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const userMarkerRef = useRef(null);
  const destMarkerRef = useRef(null);
  const originStationMarkerRef = useRef(null);
  const destStationMarkerRef = useRef(null);
  const routeLayerRef = useRef(null);
  const hasCenteredRef = useRef(false);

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

    const tileConfig = getTileConfig();
    L.tileLayer(tileConfig.url, tileConfig.options).addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    routeLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      userMarkerRef.current = null;
      destMarkerRef.current = null;
      originStationMarkerRef.current = null;
      destStationMarkerRef.current = null;
      routeLayerRef.current = null;
      hasCenteredRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update user location marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !currentLat || !currentLng) return;

    const userIcon = L.divIcon({
      className: 'ya-user-marker-wrapper',
      html: '<div class="ya-user-pulse"></div><div class="ya-user-dot"></div>',
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });

    if (!userMarkerRef.current) {
      userMarkerRef.current = L.marker([currentLat, currentLng], { icon: userIcon, zIndexOffset: 1000 })
        .addTo(map)
        .bindPopup('You are here');
    } else {
      userMarkerRef.current.setLatLng([currentLat, currentLng]);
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

  // Draw route polylines (standard road or multi-modal train legs)
  useEffect(() => {
    const group = routeLayerRef.current;
    if (!group) return;
    group.clearLayers();

    const hasTrainLegs = Array.isArray(trainLegs) && trainLegs.length > 0;

    if (hasTrainLegs) {
      trainLegs.forEach((leg, index) => {
        if (!leg.coords || leg.coords.length < 2) return;
        const latLngs = leg.coords.map((c) => [c.latitude, c.longitude]);
        const isTrain = leg.type === 'train';
        const isActive = index === activeLegIndex;

        if (isTrain) {
          // Railway bed base
          L.polyline(latLngs, {
            color: '#7C2D12',
            weight: isActive ? 7 : 5,
            opacity: 0.9,
          }).addTo(group);
          // Dashed orange track ties
          L.polyline(latLngs, {
            color: '#FB923C',
            weight: isActive ? 5 : 3.5,
            dashArray: '8, 8',
            opacity: 1.0,
          }).addTo(group);
        } else {
          L.polyline(latLngs, {
            color: isActive ? '#2563EB' : '#64748B',
            weight: isActive ? 6 : 4,
            opacity: isActive ? 0.9 : 0.6,
          }).addTo(group);
        }
      });
    } else if (routeCoords && routeCoords.length > 1) {
      const latLngs = routeCoords.map((coord) => [coord.latitude, coord.longitude]);
      L.polyline(latLngs, {
        color: '#2563EB',
        weight: 5,
        opacity: 0.85,
      }).addTo(group);
    }
  }, [routeCoords, trainLegs, activeLegIndex]);

  // Re-fit bounds gently when a new destination is chosen
  const lastFittedDestRef = useRef(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !destLat || !destLng) {
      lastFittedDestRef.current = null;
      return;
    }

    const key = `${destLat},${destLng}`;
    if (currentLat && currentLng) {
      if (lastFittedDestRef.current === `${key}:both`) return;
      lastFittedDestRef.current = `${key}:both`;
      const bounds = L.latLngBounds([
        [currentLat, currentLng],
        [destLat, destLng],
      ]);
      map.fitBounds(bounds, { padding: [80, 80], maxZoom: 14 });
    } else if (lastFittedDestRef.current !== `${key}:dest`) {
      lastFittedDestRef.current = `${key}:dest`;
      map.setView([destLat, destLng], 13, { animate: true });
    }
  }, [destLat, destLng, currentLat, currentLng]);

  return (
    <div className="ya-map-container">
      <div ref={containerRef} className="ya-map-canvas" />
    </div>
  );
}
