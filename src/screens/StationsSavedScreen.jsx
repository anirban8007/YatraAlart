import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { alertDialog } from '../context/AlertContext';
import { distanceM } from '../utils/haversine.js';
import { getJSON, setJSON, removeItem } from '../utils/storage.js';
import { searchNearbyRailwayStations } from '../utils/api.js';

const CACHED_ROUTE_KEY = 'cached_route';
const SAVED_PLACES_KEY = 'saved_favorite_places';

export default function StationsSavedScreen() {
  const navigate = useNavigate();
  const {
    currentLat,
    setCurrentLat,
    currentLng,
    setCurrentLng,
    setDestLat,
    setDestLng,
    setDestName,
    setRouteCoords,
  } = useApp();

  const [activeTab, setActiveTab] = useState('stations');
  const [stations, setStations] = useState([]);
  const [isScanning, setIsScanning] = useState(false);
  const [radiusKm, setRadiusKm] = useState(10);

  const [cachedRouteInfo, setCachedRouteInfo] = useState(null);
  const [savedPlaces, setSavedPlaces] = useState([]);
  const [newPlaceName, setNewPlaceName] = useState('');
  const [isAddingPlace, setIsAddingPlace] = useState(false);

  const scanStations = useCallback(async (radius = radiusKm) => {
    setIsScanning(true);
    try {
      let lat = currentLat;
      let lng = currentLng;

      if (!lat || !lng) {
        if (navigator.geolocation) {
          try {
            const loc = await new Promise((resolve, reject) => {
              navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: false,
                timeout: 12000,
                maximumAge: 15000,
              });
            });
            if (loc?.coords) {
              lat = loc.coords.latitude;
              lng = loc.coords.longitude;
              setCurrentLat?.(lat);
              setCurrentLng?.(lng);
            }
          } catch (locErr) {
            console.warn('GPS lock warning:', locErr);
          }
        }
      }

      if (!lat || !lng) {
        alertDialog('Location Required', 'Please enable location access in your browser to scan nearby railway stations.');
        setIsScanning(false);
        return;
      }

      const maxMeters = radius * 1000;
      const deltaLat = Math.max(0.04, radius / 111);
      const radLat = (lat * Math.PI) / 180;
      const cosLat = Math.max(0.2, Math.cos(radLat));
      const deltaLng = Math.max(0.04, radius / (111 * cosLat));
      let foundStations = [];

      // 1. Primary: Ola Maps Nearby/Autocomplete Railway Search (browser-safe, CORS enabled)
      try {
        const olaStations = await searchNearbyRailwayStations(lat, lng, maxMeters);
        if (olaStations.length > 0) {
          foundStations = olaStations
            .map((st) => {
              const d = distanceM(lat, lng, st.lat, st.lng);
              return {
                ...st,
                distanceMeters: Math.round(d),
                distanceKm: (d / 1000).toFixed(1),
              };
            })
            .filter((s) => s.distanceMeters <= maxMeters);
        }
      } catch (olaErr) {
        console.warn('Ola station scan failed:', olaErr);
      }

      // 2. Secondary: Photon API (filtered to India & max radius)
      if (foundStations.length === 0) {
        try {
          const photonUrl = `https://photon.komoot.io/api/?q=station&limit=30&lat=${lat}&lon=${lng}&osm_tag=railway:station`;
          const photonRes = await fetch(photonUrl);
          if (photonRes.ok) {
            const pData = await photonRes.json();
            if (pData?.features) {
              foundStations = pData.features
                .filter((f) => !f.properties?.countrycode || f.properties.countrycode === 'IN')
                .map((f) => {
                  const coords = f.geometry?.coordinates;
                  if (!coords || coords.length < 2) return null;
                  const sLng = coords[0];
                  const sLat = coords[1];
                  const d = distanceM(lat, lng, sLat, sLng);
                  const rawName = f.properties?.name || 'Railway Station';
                  const city = f.properties?.city || f.properties?.district || 'Indian Railways';
                  return {
                    id: String(f.properties?.osm_id || `${sLat},${sLng}`),
                    name: rawName,
                    city,
                    lat: sLat,
                    lng: sLng,
                    distanceMeters: Math.round(d),
                    distanceKm: (d / 1000).toFixed(1),
                  };
                })
                .filter(Boolean)
                .filter((s) => s.distanceMeters <= maxMeters);
            }
          }
        } catch (pErr) {
          console.warn('Photon station scan fallback failed:', pErr);
        }
      }

      // 3. Fallback: Nominatim Bounded Railway Search (may return 403 in browsers)
      if (foundStations.length === 0) {
        try {
          const nomUrl = `https://nominatim.openstreetmap.org/search?q=station&format=json&limit=50&countrycodes=in&viewbox=${(lng - deltaLng).toFixed(5)},${(lat + deltaLat).toFixed(5)},${(lng + deltaLng).toFixed(5)},${(lat - deltaLat).toFixed(5)}&bounded=1`;
          const nomRes = await fetch(nomUrl);

          if (nomRes.ok) {
            const nomData = await nomRes.json();
            if (Array.isArray(nomData)) {
              foundStations = nomData
                .filter((x) => x.class === 'railway' && (x.type === 'station' || x.type === 'halt'))
                .map((x) => {
                  const sLat = parseFloat(x.lat);
                  const sLng = parseFloat(x.lon);
                  const d = distanceM(lat, lng, sLat, sLng);
                  const rawName = x.name || x.display_name?.split(',')?.[0]?.trim() || 'Railway Station';
                  const parts = (x.display_name || '').split(',');
                  const city = parts[parts.length - 3]?.trim() || parts[1]?.trim() || 'Indian Railways';
                  return {
                    id: String(x.place_id || `${sLat},${sLng}`),
                    name: rawName,
                    city,
                    lat: sLat,
                    lng: sLng,
                    distanceMeters: Math.round(d),
                    distanceKm: (d / 1000).toFixed(1),
                  };
                })
                .filter((s) => s.distanceMeters <= maxMeters);
            }
          }
        } catch (nomErr) {
          console.warn('Nominatim station scan failed:', nomErr);
        }
      }

      const seenNames = new Set();
      const uniqueStations = [];
      foundStations.sort((a, b) => a.distanceMeters - b.distanceMeters);

      for (const s of foundStations) {
        const clean = s.name.toLowerCase().trim();
        if (!seenNames.has(clean)) {
          seenNames.add(clean);
          uniqueStations.push(s);
        }
      }

      setStations(uniqueStations);
    } catch (e) {
      console.warn('Scan stations error:', e);
    }
    setIsScanning(false);
  }, [currentLat, currentLng, radiusKm, setCurrentLat, setCurrentLng]);

  // Continuous GPS watcher while on Stations tab
  useEffect(() => {
    if (activeTab !== 'stations' || !navigator.geolocation) return undefined;

    const watchId = navigator.geolocation.watchPosition(
      (loc) => {
        if (loc?.coords) {
          setCurrentLat?.(loc.coords.latitude);
          setCurrentLng?.(loc.coords.longitude);
        }
      },
      (err) => console.warn('Stations GPS watcher error:', err.message),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [activeTab, setCurrentLat, setCurrentLng]);

  // Auto-refresh nearby stations every 90 seconds
  useEffect(() => {
    if (activeTab !== 'stations') return undefined;

    scanStations(radiusKm);
    const intervalId = setInterval(() => {
      scanStations(radiusKm);
    }, 90000);

    return () => clearInterval(intervalId);
  }, [activeTab, radiusKm, scanStations]);

  // Load Saved & Cached Offline Info
  useEffect(() => {
    if (activeTab !== 'saved') return;
    const loadSaved = async () => {
      try {
        const cached = await getJSON(CACHED_ROUTE_KEY, null);
        setCachedRouteInfo(cached);

        const defaultPlaces = [
          { id: '1', name: 'Home', label: 'My Home Address' },
          { id: '2', name: 'Work / College', label: 'Daily Commute' },
          { id: '3', name: 'Main Railway Station', label: 'Transit Hub' },
        ];
        const storedPlaces = await getJSON(SAVED_PLACES_KEY, defaultPlaces);
        setSavedPlaces(storedPlaces);
      } catch (_e) {}
    };
    loadSaved();
  }, [activeTab]);

  const handleRouteToStation = (station) => {
    setRouteCoords?.([]);
    setDestLat(station.lat);
    setDestLng(station.lng);
    setDestName(station.name);
    navigate('/tabs/client', { replace: true });
  };

  const handleNavigatePlace = (item) => {
    setRouteCoords?.([]);
    setDestLat(item.lat);
    setDestLng(item.lng);
    setDestName(item.name);
    navigate('/tabs/client', { replace: true });
  };

  const handleClearCachedRoute = async () => {
    await removeItem(CACHED_ROUTE_KEY);
    setCachedRouteInfo(null);
    alertDialog('Success', 'Offline cached route cleared.');
  };

  const handleDeletePlace = async (id) => {
    const updated = savedPlaces.filter((p) => p.id !== id);
    setSavedPlaces(updated);
    await setJSON(SAVED_PLACES_KEY, updated);
  };

  const handleAddPlace = async () => {
    if (!newPlaceName.trim()) return;
    const newPlace = {
      id: Date.now().toString(),
      name: newPlaceName.trim(),
      label: currentLat && currentLng ? `Saved at ${currentLat.toFixed(4)}, ${currentLng.toFixed(4)}` : 'Custom Location',
      lat: currentLat,
      lng: currentLng,
    };
    const updated = [...savedPlaces, newPlace];
    setSavedPlaces(updated);
    await setJSON(SAVED_PLACES_KEY, updated);
    setNewPlaceName('');
    setIsAddingPlace(false);
  };

  const displayStations = useMemo(() => {
    if (!stations || stations.length === 0) return [];
    return stations
      .map((st) => {
        const d = currentLat && currentLng ? distanceM(currentLat, currentLng, st.lat, st.lng) : st.distanceMeters;
        const straightKm = (d / 1000).toFixed(1);
        const label = d < 1000 ? `${Math.round(d)} m away` : `${straightKm} km from you`;
        return {
          ...st,
          liveDistanceMeters: Math.round(d),
          liveDistanceKm: straightKm,
          liveDistanceLabel: label,
        };
      })
      .sort((a, b) => a.liveDistanceMeters - b.liveDistanceMeters);
  }, [stations, currentLat, currentLng]);

  return (
    <div className="ya-screen-page">
      <div className="ya-screen-header">
        <h1 className="ya-screen-title">Stations & Saved</h1>
        <p className="ya-screen-subtitle">
          {activeTab === 'stations' ? 'Live Railway Radar' : 'Offline Route Hub & Favorites'}
        </p>
      </div>

      <div className="ya-screen-inner">
        {/* Segmented Switcher */}
        <div className="ya-segmented">
          <button
            type="button"
            className={`ya-segment-pill ${activeTab === 'stations' ? 'active' : ''}`}
            onClick={() => setActiveTab('stations')}
          >
            🚆 Nearby Stations
          </button>
          <button
            type="button"
            className={`ya-segment-pill ${activeTab === 'saved' ? 'active' : ''}`}
            onClick={() => setActiveTab('saved')}
          >
            💾 Saved & Offline
          </button>
        </div>

        {/* Sub-Tab 1: Nearby Stations Radar */}
        {activeTab === 'stations' && (
          <div className="ya-stations-body">
            <div className="ya-radius-bar">
              <span className="ya-radius-label">Radius:</span>
              {[10, 25, 40].map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`ya-radius-chip ${radiusKm === r ? 'active' : ''}`}
                  onClick={() => {
                    setRadiusKm(r);
                    scanStations(r);
                  }}
                >
                  {r} km
                </button>
              ))}

              <span className="ya-timer-badge">⏱ 90s</span>

              <button type="button" className="ya-refresh-btn" onClick={() => scanStations(radiusKm)}>
                🔄 Refresh
              </button>
            </div>

            {isScanning ? (
              <div className="ya-center-box">
                <div className="ya-spinner ya-spinner-blue ya-spinner-lg" />
                <p className="ya-scanning-text">Scanning railway radar within {radiusKm} km...</p>
              </div>
            ) : displayStations.length === 0 ? (
              <div className="ya-center-box">
                <div style={{ fontSize: 36, marginBottom: 8 }}>🚆</div>
                <div className="ya-empty-title">No Stations Found within {radiusKm} km</div>
                <div className="ya-empty-subtitle">Try expanding the scan radius to 25 km or 40 km.</div>
              </div>
            ) : (
              <div className="ya-list-content">
                {displayStations.map((item, index) => (
                  <div key={item.id} className="ya-station-card">
                    <div className="ya-station-badge">{index + 1}</div>
                    <div className="ya-station-info">
                      <div className="ya-station-name">{item.name}</div>
                      <div className="ya-station-city">{item.city}</div>
                      <div className="ya-station-dist">📍 {item.liveDistanceLabel}</div>
                    </div>
                    <button
                      type="button"
                      className="ya-route-go-btn"
                      onClick={() => handleRouteToStation(item)}
                    >
                      Route ↗
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sub-Tab 2: Saved & Offline Routes */}
        {activeTab === 'saved' && (
          <div className="ya-saved-body">
            <div className="ya-cache-card">
              <div className="ya-cache-row">
                <span style={{ fontSize: 24, marginRight: 8 }}>💾</span>
                <div>
                  <div className="ya-cache-title">Offline Navigation Cache</div>
                  <div className="ya-cache-subtitle">
                    {cachedRouteInfo
                      ? `Cached route ready (${cachedRouteInfo.routeCoords?.length || 0} points)`
                      : 'No route currently stored for offline'}
                  </div>
                </div>
              </div>

              {cachedRouteInfo && (
                <button type="button" className="ya-clear-cache-btn" onClick={handleClearCachedRoute}>
                  🗑️ Clear Cached Route
                </button>
              )}
            </div>

            <div className="ya-places-header">
              <span className="ya-places-title">Saved Places</span>
              <button
                type="button"
                className="ya-add-place-toggle"
                onClick={() => setIsAddingPlace(!isAddingPlace)}
              >
                {isAddingPlace ? 'Cancel' : '+ Add Place'}
              </button>
            </div>

            {isAddingPlace && (
              <div className="ya-add-place-box">
                <input
                  type="text"
                  className="ya-place-input"
                  placeholder="Place name (e.g. My Office)"
                  value={newPlaceName}
                  onChange={(e) => setNewPlaceName(e.target.value)}
                />
                <button type="button" className="ya-save-place-btn" onClick={handleAddPlace}>
                  Save Current GPS
                </button>
              </div>
            )}

            <div className="ya-places-list">
              {savedPlaces.map((item) => (
                <div key={item.id} className="ya-place-card">
                  <div style={{ flex: 1 }}>
                    <div className="ya-place-name">{item.name}</div>
                    <div className="ya-place-label">
                      {item.label}{(!item.lat || !item.lng) ? ' • No GPS saved yet' : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {item.lat && item.lng && (
                      <button
                        type="button"
                        className="ya-nav-place-btn"
                        onClick={() => handleNavigatePlace(item)}
                      >
                        Go ➔
                      </button>
                    )}
                    <button
                      type="button"
                      className="ya-delete-place-btn"
                      onClick={() => handleDeletePlace(item.id)}
                      aria-label={`Delete ${item.name}`}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
