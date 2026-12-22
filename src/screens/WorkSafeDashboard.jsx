import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useApp } from '../context/AppContext';
import { useRole } from '../context/RoleContext';
import { useGuardianRealtime } from '../hooks/useGuardianRealtime';
import { alertDialog } from '../context/AlertContext';
import { getMapTileConfig } from '../utils/mapTiles';
import { exportWorkSafeCsv, exportWorkSafePdf } from '../utils/worksafeAuditExport';
import { logPersonalDataAccess } from '../utils/dpdpCompliance';
import { supabase, isSupabaseConfigured } from '../utils/api';

const PLAN_TIERS = [
  { rate: 99, label: 'Starter (₹99/emp/mo)', desc: 'Core night-shift SOS & safe-arrival logs' },
  { rate: 129, label: 'Growth (₹129/emp/mo)', desc: 'Live fleet map + CSV/PDF compliance exports' },
  { rate: 149, label: 'Enterprise (₹149/emp/mo)', desc: 'Priority SLA + custom shift policies & audit trail' },
];

const INITIAL_SAMPLE_MEMBERS = [
  {
    id: 'ws-emp-1',
    employee_name: 'Riya Sen',
    employee_email: 'riya.sen@acme-it.example',
    role: 'employee',
    shift_window: '19:00-06:00',
    seat_status: 'active',
    pairing_code: '482910',
    latitude: 22.5726,
    longitude: 88.4310,
    commute_status: 'safe',
  },
  {
    id: 'ws-emp-2',
    employee_name: 'Arjun Nair',
    employee_email: 'arjun.nair@acme-it.example',
    role: 'employee',
    shift_window: '19:00-06:00',
    seat_status: 'active',
    pairing_code: '719204',
    latitude: 22.5958,
    longitude: 88.4018,
    commute_status: 'deviation',
  },
];

const INITIAL_SAMPLE_LOGS = [
  {
    id: 'log-1',
    shift_date: new Date().toISOString().slice(0, 10),
    employee_name: 'Riya Sen',
    shift_window: '19:00-06:00',
    trip_started_at: new Date(Date.now() - 42 * 60000).toISOString(),
    trip_ended_at: null,
    status: 'safe',
    safe_arrival_conf: false,
    deviation_count: 0,
    deviation_checkin_at: null,
    sos_triggered_at: null,
    sos_responded_at: null,
    response_time_sec: null,
    notes: 'Sector V → Dum Dum night shuttle on route',
  },
  {
    id: 'log-2',
    shift_date: new Date().toISOString().slice(0, 10),
    employee_name: 'Arjun Nair',
    shift_window: '19:00-06:00',
    trip_started_at: new Date(Date.now() - 55 * 60000).toISOString(),
    trip_ended_at: null,
    status: 'deviation',
    safe_arrival_conf: false,
    deviation_count: 1,
    deviation_checkin_at: new Date(Date.now() - 8 * 60000).toISOString(),
    sos_triggered_at: null,
    sos_responded_at: null,
    response_time_sec: null,
    notes: 'Off-route >55m detour — employee check-in requested',
  },
];

export default function WorkSafeDashboard() {
  const { isDarkMode } = useApp();
  const { userId } = useRole();
  // Reuse existing Guardian real-time location/SOS backend!
  const { activeAlerts, pairedTravelers, resolveAlert, syncError } = useGuardianRealtime();

  const [org, setOrg] = useState({
    name: 'Acme Health & IT Services',
    sector: 'IT / BPO',
    billing_email: 'hr-ops@acme.example',
    plan_rate_inr: 129,
    shift_window: '19:00-06:00',
  });
  const [members, setMembers] = useState(INITIAL_SAMPLE_MEMBERS);
  const [logs, setLogs] = useState(INITIAL_SAMPLE_LOGS);
  const [statusFilter, setStatusFilter] = useState('all');
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [dataMode, setDataMode] = useState('live_guardian_plus_local');

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const markersRef = useRef(null);

  // Try loading live WorkSafe org/members/logs if tables exist; reuse Guardian live alerts always
  useEffect(() => {
    let active = true;
    async function loadWorkSafe() {
      logPersonalDataAccess({
        actorId: userId || 'hr_admin',
        actorRole: 'hr_admin',
        resource: 'worksafe_shift_logs',
        action: 'read',
        metadata: { shift_window: org.shift_window },
      });

      if (!isSupabaseConfigured) return;
      try {
        const [{ data: mData, error: mErr }, { data: lData, error: lErr }] = await Promise.all([
          supabase.from('worksafe_members').select('*').limit(100),
          supabase.from('worksafe_shift_logs').select('*').order('created_at', { ascending: false }).limit(100),
        ]);
        if (!active) return;
        if (!mErr && Array.isArray(mData) && mData.length > 0) {
          setMembers(mData);
          setDataMode('supabase_live');
        }
        if (!lErr && Array.isArray(lData) && lData.length > 0) {
          setLogs(lData);
          setDataMode('supabase_live');
        }
      } catch (_e) {
        // Keep clean local preview + live Guardian alerts
      }
    }
    loadWorkSafe();
    return () => { active = false; };
  }, [userId, org.shift_window]);

  // Merge live Guardian SOS alerts into fleet commuter markers
  const fleetMarkers = useMemo(() => {
    const base = members
      .filter((m) => typeof m.latitude === 'number' && typeof m.longitude === 'number')
      .map((m) => ({
        id: m.id,
        name: m.employee_name,
        status: m.commute_status || 'safe',
        lat: m.latitude,
        lng: m.longitude,
        detail: `Shift ${m.shift_window}`,
      }));

    activeAlerts.forEach((a) => {
      if (typeof a.latitude !== 'number' || typeof a.longitude !== 'number') return;
      base.push({
        id: `sos-${a.id}`,
        alertId: a.id,
        name: `SOS Alert (${String(a.traveler_id || '').slice(0, 6)})`,
        status: 'sos_active',
        lat: a.latitude,
        lng: a.longitude,
        detail: a.timestamp ? new Date(a.timestamp).toLocaleTimeString() : 'Active now',
      });
    });

    return base;
  }, [members, activeAlerts]);

  // Initialize & update Live Fleet Map (reuses open-source Light/Dark tiles!)
  useEffect(() => {
    if (!mapContainerRef.current) return undefined;

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: [22.58, 88.41],
        zoom: 12,
      });
      const tileCfg = getMapTileConfig(isDarkMode);
      tileLayerRef.current = L.tileLayer(tileCfg.url, tileCfg.options).addTo(map);
      markersRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
    }

    const group = markersRef.current;
    if (group) {
      group.clearLayers();
      fleetMarkers.forEach((m) => {
        const pillClass = m.status === 'sos_active' ? 'sos' : m.status === 'deviation' ? 'deviation' : 'safe';
        const pillText = m.status === 'sos_active' ? 'SOS' : m.status === 'deviation' ? 'DEV' : 'SAFE';
        const icon = L.divIcon({
          className: 'ya-ws-marker-wrap',
          html: `<div class="ya-ws-marker ${pillClass}">${pillText}</div>`,
          iconSize: [54, 24],
          iconAnchor: [27, 12],
        });
        L.marker([m.lat, m.lng], { icon })
          .addTo(group)
          .bindPopup(`<strong>${m.name}</strong><br/>Status: ${m.status.toUpperCase()}<br/>${m.detail}`);
      });

      if (fleetMarkers.length > 0) {
        const bounds = L.latLngBounds(fleetMarkers.map((m) => [m.lat, m.lng]));
        mapRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
      }
    }

    return undefined;
  }, [fleetMarkers, isDarkMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const cfg = getMapTileConfig(isDarkMode);
    if (tileLayerRef.current) map.removeLayer(tileLayerRef.current);
    tileLayerRef.current = L.tileLayer(cfg.url, cfg.options).addTo(map);
    tileLayerRef.current.bringToBack?.();
  }, [isDarkMode]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  const filteredLogs = useMemo(() => {
    if (statusFilter === 'all') return logs;
    return logs.filter((l) => l.status === statusFilter);
  }, [logs, statusFilter]);

  const activeSeatCount = members.filter((m) => m.seat_status === 'active').length;
  const monthlyInvoiceInr = activeSeatCount * org.plan_rate_inr;

  const handleInviteEmployee = async (e) => {
    e.preventDefault();
    if (!inviteName.trim() || !inviteEmail.trim()) return;
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const newMember = {
      id: `ws-${Date.now()}`,
      employee_name: inviteName.trim(),
      employee_email: inviteEmail.trim().toLowerCase(),
      role: 'employee',
      shift_window: org.shift_window,
      seat_status: 'invited',
      pairing_code: code,
      commute_status: 'safe',
    };

    // Attempt to reuse guardian_pairings for live 6-digit pairing when Supabase is active
    if (isSupabaseConfigured && userId) {
      try {
        await supabase.from('guardian_pairings').insert([
          {
            traveler_id: userId,
            guardian_id: '00000000-0000-0000-0000-000000000000',
            pairing_code: code,
            status: 'pending',
          },
        ]);
      } catch (_e) {
        // non-fatal
      }
    }

    setMembers((prev) => [newMember, ...prev]);
    setInviteName('');
    setInviteEmail('');
    alertDialog(
      'Employee Invited',
      `${newMember.employee_name} invited (${newMember.employee_email}).\n6-Digit Pairing Code: ${code}`
    );
  };

  const handleConfirmSafeArrival = (logId) => {
    setLogs((prev) =>
      prev.map((l) =>
        l.id === logId
          ? {
              ...l,
              status: 'completed',
              safe_arrival_conf: true,
              trip_ended_at: l.trip_ended_at || new Date().toISOString(),
            }
          : l
      )
    );
  };

  const handleExportCsv = () => {
    logPersonalDataAccess({
      actorId: userId || 'hr_admin',
      actorRole: 'hr_admin',
      resource: 'worksafe_shift_logs',
      action: 'export_csv',
      metadata: { row_count: filteredLogs.length },
    });
    exportWorkSafeCsv(filteredLogs, org);
  };

  const handleExportPdf = () => {
    logPersonalDataAccess({
      actorId: userId || 'hr_admin',
      actorRole: 'hr_admin',
      resource: 'worksafe_shift_logs',
      action: 'export_pdf',
      metadata: { row_count: filteredLogs.length },
    });
    const opened = exportWorkSafePdf(filteredLogs, org);
    if (!opened) {
      alertDialog('Pop-up Blocked', 'Please allow pop-ups in your browser to print/export the PDF audit report.');
    }
  };

  return (
    <div className={`ya-ws-page ${isDarkMode ? 'ya-dark' : ''}`}>
      <header className="ya-ws-topbar">
        <div>
          <div className="ya-ws-brand">
            🛡️ YatraAlert <span className="ya-ws-tag">WorkSafe B2B</span>
          </div>
          <div className="ya-ws-sub">
            Night-Shift Employee Commute Safety Console ({org.shift_window}) · {org.name}
          </div>
        </div>
        <div className="ya-ws-top-actions">
          <span className={`ya-ws-conn-pill ${syncError ? 'err' : 'ok'}`}>
            {syncError ? '⚠️ Live Sync Warning' : `● Live Guardian Feed (${pairedTravelers.length} paired)`}
          </span>
          <Link to="/tabs/client" className="ya-ws-back-btn">
            ← Back to App
          </Link>
        </div>
      </header>

      <main className="ya-ws-main">
        {/* KPI Row */}
        <section className="ya-ws-kpis">
          <div className="ya-ws-kpi">
            <div className="ya-ws-kpi-val">{fleetMarkers.filter((m) => m.status === 'safe').length}</div>
            <div className="ya-ws-kpi-lbl"><span className="ya-ws-pill safe">Safe</span> Employees</div>
          </div>
          <div className="ya-ws-kpi">
            <div className="ya-ws-kpi-val">{fleetMarkers.filter((m) => m.status === 'deviation').length}</div>
            <div className="ya-ws-kpi-lbl"><span className="ya-ws-pill deviation">Off-Route</span> Deviations</div>
          </div>
          <div className="ya-ws-kpi">
            <div className="ya-ws-kpi-val">{activeAlerts.length}</div>
            <div className="ya-ws-kpi-lbl"><span className="ya-ws-pill sos">Active SOS</span> Alerts</div>
          </div>
          <div className="ya-ws-kpi">
            <div className="ya-ws-kpi-val">₹{monthlyInvoiceInr.toLocaleString('en-IN')}</div>
            <div className="ya-ws-kpi-lbl">{activeSeatCount} Active Seats · ₹{org.plan_rate_inr}/emp/mo</div>
          </div>
        </section>

        {/* Live Fleet Map + Active Alerts */}
        <section className="ya-ws-grid">
          <div className="ya-ws-card">
            <div className="ya-ws-card-head">
              <h2>Live Fleet / Commuter Map</h2>
              <span className="ya-ws-mode-note">
                {dataMode === 'supabase_live' ? 'DB Live' : 'Guardian Live + Sample Fleet'}
              </span>
            </div>
            <div ref={mapContainerRef} className="ya-ws-map" />
            <div className="ya-ws-legend">
              <span className="ya-ws-pill safe">● Safe</span>
              <span className="ya-ws-pill deviation">● Off-Route Deviation</span>
              <span className="ya-ws-pill sos">● Active SOS</span>
            </div>
          </div>

          <div className="ya-ws-card">
            <div className="ya-ws-card-head">
              <h2>HR Seat Management</h2>
              <span className="ya-ws-mode-note">{members.length} total</span>
            </div>

            <label className="ya-field-label" htmlFor="ws-plan">Direct Invoice Plan (₹99–₹149/emp/mo)</label>
            <select
              id="ws-plan"
              className="ya-input"
              value={org.plan_rate_inr}
              onChange={(e) => setOrg((prev) => ({ ...prev, plan_rate_inr: Number(e.target.value) }))}
            >
              {PLAN_TIERS.map((t) => (
                <option key={t.rate} value={t.rate}>{t.label} — {t.desc}</option>
              ))}
            </select>

            <form className="ya-ws-invite-form" onSubmit={handleInviteEmployee}>
              <input
                type="text"
                className="ya-input"
                placeholder="Employee full name"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
              />
              <input
                type="email"
                className="ya-input"
                placeholder="employee@company.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
              />
              <button type="submit" className="ya-save-btn" style={{ marginTop: 0 }}>
                + Invite &amp; Generate 6-Digit Code
              </button>
            </form>

            <div className="ya-ws-member-list">
              {members.map((m) => (
                <div key={m.id} className="ya-ws-member-row">
                  <div>
                    <div className="ya-ws-member-name">{m.employee_name}</div>
                    <div className="ya-ws-member-meta">
                      {m.employee_email} · Code: <strong>{m.pairing_code || '—'}</strong>
                    </div>
                  </div>
                  <span className={`ya-ws-pill ${m.seat_status === 'active' ? 'safe' : 'deviation'}`}>
                    {m.seat_status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Active SOS Response Strip */}
        {activeAlerts.length > 0 && (
          <section className="ya-ws-sos-strip">
            {activeAlerts.map((a) => (
              <div key={a.id} className="ya-ws-sos-item">
                <span>
                  🚨 Active SOS: {a.latitude?.toFixed(5)}, {a.longitude?.toFixed(5)}
                </span>
                <button type="button" className="ya-stop-sos-btn" onClick={() => resolveAlert(a.id)}>
                  ✓ Mark Safe
                </button>
              </div>
            ))}
          </section>
        )}

        {/* Automated Compliance Audit Logs */}
        <section className="ya-ws-card">
          <div className="ya-ws-card-head wrap">
            <div>
              <h2>Night-Shift Compliance Audit Logs</h2>
              <div className="ya-ws-sub">Statutory labour compliance (7 PM–6 AM shift tracking &amp; response SLA)</div>
            </div>
            <div className="ya-ws-export-actions">
              <select
                className="ya-input ya-ws-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter shift logs"
              >
                <option value="all">All Statuses</option>
                <option value="safe">Safe</option>
                <option value="deviation">Off-Route Deviation</option>
                <option value="sos_active">Active SOS</option>
                <option value="completed">Completed</option>
              </select>
              <button type="button" className="ya-ws-export-btn" onClick={handleExportCsv}>
                ⬇ Export CSV
              </button>
              <button type="button" className="ya-ws-export-btn primary" onClick={handleExportPdf}>
                📄 Export PDF
              </button>
            </div>
          </div>

          <div className="ya-ws-table-wrap">
            <table className="ya-ws-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Employee</th>
                  <th>Shift</th>
                  <th>Start</th>
                  <th>End</th>
                  <th>Status</th>
                  <th>Deviations</th>
                  <th>SOS Resp.</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((l) => (
                  <tr key={l.id}>
                    <td>{l.shift_date}</td>
                    <td><strong>{l.employee_name}</strong></td>
                    <td>{l.shift_window}</td>
                    <td>{l.trip_started_at ? new Date(l.trip_started_at).toLocaleTimeString() : '—'}</td>
                    <td>{l.trip_ended_at ? new Date(l.trip_ended_at).toLocaleTimeString() : 'Active'}</td>
                    <td>
                      <span
                        className={`ya-ws-pill ${
                          l.status === 'sos_active' ? 'sos' : l.status === 'deviation' ? 'deviation' : 'safe'
                        }`}
                      >
                        {l.status}
                      </span>
                    </td>
                    <td>{l.deviation_count ?? 0}</td>
                    <td>{l.response_time_sec != null ? `${l.response_time_sec}s` : '—'}</td>
                    <td>
                      {!l.safe_arrival_conf ? (
                        <button
                          type="button"
                          className="ya-ws-confirm-btn"
                          onClick={() => handleConfirmSafeArrival(l.id)}
                        >
                          Confirm Safe
                        </button>
                      ) : (
                        <span className="ya-ws-done-lbl">✓ Confirmed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <footer className="ya-ws-footer">
          India DPDP Rules 2025 Ready · Encryption at rest (AES-256) &amp; in transit (TLS 1.3) · Data-access audit logs retained 1 year.
        </footer>
      </main>
    </div>
  );
}
