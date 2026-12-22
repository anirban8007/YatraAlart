/**
 * YatraAlert WorkSafe — Statutory Night-Shift Safety Audit Report Exporter
 * Exports shift trip logs to CSV or printable PDF (zero external dependencies).
 */

function escapeCsv(val) {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportWorkSafeCsv(logs = [], org = {}) {
  const headers = [
    'Organization',
    'Sector',
    'Shift Window',
    'Shift Date',
    'Employee',
    'Trip Started',
    'Trip Ended',
    'Status',
    'Safe Arrival Confirmed',
    'Deviations',
    'Deviation Check-In',
    'SOS Triggered',
    'SOS Responded',
    'Response Time (sec)',
    'Notes',
  ];

  const rows = logs.map((l) => [
    org.name || 'YatraAlert WorkSafe',
    org.sector || 'IT / BPO',
    l.shift_window || org.shift_window || '19:00-06:00',
    l.shift_date || '',
    l.employee_name || '',
    l.trip_started_at || '',
    l.trip_ended_at || '',
    l.status || '',
    l.safe_arrival_conf ? 'YES' : 'NO',
    l.deviation_count ?? 0,
    l.deviation_checkin_at || '',
    l.sos_triggered_at || '',
    l.sos_responded_at || '',
    l.response_time_sec ?? '',
    l.notes || '',
  ]);

  const csv = [headers, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `worksafe-night-shift-audit-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportWorkSafePdf(logs = [], org = {}) {
  const win = window.open('', '_blank', 'width=960,height=720');
  if (!win) return false;

  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const safeCount = logs.filter((l) => l.status === 'safe' || l.status === 'completed' || l.status === 'resolved').length;
  const devCount = logs.reduce((s, l) => s + (Number(l.deviation_count) || 0), 0);
  const sosCount = logs.filter((l) => Boolean(l.sos_triggered_at)).length;

  const tableRows = logs
    .map(
      (l) => `
      <tr>
        <td>${esc(l.shift_date)}</td>
        <td><strong>${esc(l.employee_name)}</strong></td>
        <td>${esc(l.shift_window || org.shift_window || '19:00-06:00')}</td>
        <td>${esc(l.trip_started_at ? new Date(l.trip_started_at).toLocaleTimeString() : '—')}</td>
        <td>${esc(l.trip_ended_at ? new Date(l.trip_ended_at).toLocaleTimeString() : '—')}</td>
        <td>${esc(l.status)}</td>
        <td>${l.safe_arrival_conf ? 'Yes' : 'Pending'}</td>
        <td>${esc(l.deviation_count ?? 0)}</td>
        <td>${esc(l.response_time_sec != null ? `${l.response_time_sec}s` : '—')}</td>
      </tr>`
    )
    .join('');

  win.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>WorkSafe Night-Shift Safety Audit Report</title>
<style>
  body { font-family: -apple-system, Segoe UI, Arial, sans-serif; color: #0f172a; padding: 28px; }
  h1 { margin: 0 0 4px; font-size: 20px; }
  .meta { font-size: 12px; color: #475569; margin-bottom: 18px; }
  .kpis { display: flex; gap: 12px; margin-bottom: 18px; }
  .kpi { flex: 1; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
  .kpi-val { font-size: 20px; font-weight: 800; }
  .kpi-lbl { font-size: 11px; color: #64748b; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th { background: #0f172a; color: #fff; text-align: left; padding: 7px; }
  td { border-bottom: 1px solid #e2e8f0; padding: 6px 7px; }
  .footer { margin-top: 22px; font-size: 10px; color: #64748b; border-top: 1px solid #cbd5e1; padding-top: 8px; }
</style>
</head>
<body>
  <h1>YatraAlert WorkSafe — Night-Shift Safety Audit Report</h1>
  <div class="meta">
    Organization: <strong>${esc(org.name || 'YatraAlert WorkSafe Org')}</strong> ·
    Sector: ${esc(org.sector || 'IT / BPO')} ·
    Window: ${esc(org.shift_window || '19:00-06:00')} ·
    Generated: ${new Date().toLocaleString()}
  </div>
  <div class="kpis">
    <div class="kpi"><div class="kpi-val">${logs.length}</div><div class="kpi-lbl">Total Shift Trips</div></div>
    <div class="kpi"><div class="kpi-val">${safeCount}</div><div class="kpi-lbl">Safe / Resolved</div></div>
    <div class="kpi"><div class="kpi-val">${devCount}</div><div class="kpi-lbl">Off-Route Deviations</div></div>
    <div class="kpi"><div class="kpi-val">${sosCount}</div><div class="kpi-lbl">SOS Events</div></div>
  </div>
  <table>
    <thead>
      <tr><th>Date</th><th>Employee</th><th>Shift</th><th>Start</th><th>End</th><th>Status</th><th>Safe Arrival</th><th>Deviations</th><th>SOS Resp.</th></tr>
    </thead>
    <tbody>${tableRows}</tbody>
  </table>
  <div class="footer">
    Statutory Night-Shift Safety Compliance Export · Protected under India DPDP Rules 2025 (encryption in transit TLS &amp; at rest AES-256; access audit logs retained 1 year).
  </div>
  <script>window.onload = () => window.print();</script>
</body>
</html>`);
  win.document.close();
  return true;
}
