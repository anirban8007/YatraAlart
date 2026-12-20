import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useGuardianRealtime } from '../hooks/useGuardianRealtime';
import PairingScreen from './PairingScreen';

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN || '';

export default function GuardianDashboard() {
  const {
    activeAlerts,
    pairedTravelers,
    resolveAlert,
    syncError,
    notificationPermission,
    requestNotificationPermission,
  } = useGuardianRealtime();
  const [showPairing, setShowPairing] = useState(false);

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markersLayerRef = useRef(null);

  const latestAlert = activeAlerts[0] || activeAlerts[activeAlerts.length - 1];
  const hasCoords =
    latestAlert &&
    typeof latestAlert.latitude === 'number' &&
    typeof latestAlert.longitude === 'number';

  useEffect(() => {
    if (activeAlerts.length === 0 || !hasCoords || !mapContainerRef.current) {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markersLayerRef.current = null;
      }
      return undefined;
    }

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: [latestAlert.latitude, latestAlert.longitude],
        zoom: 14,
      });

      if (MAPBOX_TOKEN) {
        L.tileLayer(
          `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/{z}/{x}/{y}?access_token=${MAPBOX_TOKEN}`,
          { tileSize: 512, zoomOffset: -1, maxZoom: 20, attribution: '© Mapbox © OpenStreetMap' }
        ).addTo(map);
      } else {
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '© OpenStreetMap contributors',
        }).addTo(map);
      }

      markersLayerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
    } else {
      mapRef.current.flyTo([latestAlert.latitude, latestAlert.longitude], 14, { duration: 1.2 });
    }

    const layer = markersLayerRef.current;
    if (layer) {
      layer.clearLayers();
      activeAlerts.forEach((alert) => {
        if (typeof alert.latitude !== 'number' || typeof alert.longitude !== 'number') return;
        const icon = L.divIcon({
          className: 'ya-sos-marker-wrapper',
          html: '<div class="ya-sos-marker-pulse"></div><div class="ya-sos-marker-dot"></div>',
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        });
        L.marker([alert.latitude, alert.longitude], { icon })
          .addTo(layer)
          .bindPopup(`SOS Alert: ${alert.latitude.toFixed(5)}, ${alert.longitude.toFixed(5)}`);
      });
    }

    return undefined;
  }, [activeAlerts, hasCoords, latestAlert]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  const openInMaps = (lat, lng) => {
    window.open(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`, '_blank', 'noopener,noreferrer');
  };

  if (activeAlerts.length === 0) {
    return (
      <div className="ya-guardian-safe">
        <div className="ya-guardian-center">
          <div className="ya-guardian-shield">🛡️</div>
          <h1 className="ya-guardian-title">Guardian Dashboard</h1>
          <p className="ya-guardian-subtitle">
            Monitoring {pairedTravelers.length} paired traveler{pairedTravelers.length === 1 ? '' : 's'}.
          </p>
          <button type="button" className="ya-guardian-pair-btn" onClick={() => setShowPairing(true)}>
            🔗 Add / Pair Traveler
          </button>
          {notificationPermission === 'default' && (
            <button
              type="button"
              className="ya-guardian-notif-btn"
              onClick={requestNotificationPermission}
            >
              🔔 Enable SOS Notifications
            </button>
          )}
          {syncError ? (
            <div className="ya-guardian-error-pill">
              ⚠️ Unable to sync live alerts: {syncError}
            </div>
          ) : (
            <div className="ya-guardian-status-pill">
              ✅ All travelers are safe. No active SOS alerts.
            </div>
          )}
        </div>

        {showPairing && <PairingScreen mode="Guardian" onClose={() => setShowPairing(false)} />}
      </div>
    );
  }

  return (
    <div className="ya-guardian-active">
      <div className="ya-guardian-header">
        <span className="ya-guardian-header-title">🚨 SOS ALERT ACTIVE ({activeAlerts.length})</span>
        <button type="button" className="ya-guardian-header-pair" onClick={() => setShowPairing(true)}>
          + Pair
        </button>
      </div>

      <div className="ya-guardian-map-wrap">
        <div ref={mapContainerRef} className="ya-map-canvas" />

        {hasCoords && (
          <div className="ya-guardian-float-card">
            <div className="ya-guardian-card-title">Emergency SOS Location</div>
            <div className="ya-guardian-card-coords">
              📍 {latestAlert.latitude.toFixed(5)}, {latestAlert.longitude.toFixed(5)}
            </div>
            {latestAlert.timestamp && (
              <div className="ya-guardian-card-time">
                Sent: {new Date(latestAlert.timestamp).toLocaleTimeString()}
              </div>
            )}

            <div className="ya-guardian-btn-row">
              <button
                type="button"
                className="ya-guardian-nav-btn"
                onClick={() => openInMaps(latestAlert.latitude, latestAlert.longitude)}
              >
                🧭 Open in Maps
              </button>
              <button
                type="button"
                className="ya-guardian-resolve-btn"
                onClick={() => resolveAlert(latestAlert.id)}
              >
                ✓ Mark Safe
              </button>
            </div>
          </div>
        )}
      </div>

      {showPairing && <PairingScreen mode="Guardian" onClose={() => setShowPairing(false)} />}
    </div>
  );
}
