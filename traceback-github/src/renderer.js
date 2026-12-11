const $ = id => document.getElementById(id);
let currentState;
let showingAll = false;
function formatBytes(bytes) {
  if (!bytes) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}
function timeAgo(value) {
  const date = new Date(value); const diff = Math.max(0, Date.now() - date.getTime());
  if (diff < 60000) return 'Just now'; if (diff < 3600000) return `${Math.floor(diff / 60000)} min ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} hr ago`;
  return date.toLocaleString();
}
function toast(message) { const el = $('toast'); el.textContent = message; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2800); }
function render(state) {
  currentState = state;
  $('statusText').textContent = state.status.running ? state.status.message : state.status.message;
  $('statusDot').classList.toggle('off', !state.status.running);
  $('toggleBtn').textContent = state.status.running ? 'Pause monitoring' : 'Resume monitoring';
  $('versionCount').textContent = state.stats.versions.toLocaleString();
  $('fileCount').textContent = state.stats.files.toLocaleString();
  $('storageValue').textContent = formatBytes(state.stats.storageBytes);
  const pct = Math.min(100, state.stats.storageBytes / state.stats.storageLimitBytes * 100);
  $('storageBar').style.width = `${pct}%`;
  $('storageFoot').textContent = `${pct.toFixed(1)}% of ${state.settings.maxStorageGB} GB limit`;
  $('driveCount').textContent = state.roots.length;
  $('driveList').innerHTML = state.roots.length ? state.roots.map(root => `<div class="drive-item"><span class="drive-icon">▣</span><div><b>${escapeHtml(root)}</b><small>Fixed drive · monitor ${state.status.running ? 'active' : 'paused'}</small></div><span class="drive-state ${state.status.running ? '' : 'paused'}">${state.status.running ? '●' : 'Ⅱ'}</span></div>`).join('') : '<div class="empty">No fixed drives found.</div>';
  const rows = showingAll ? state.recent : state.recent.slice(0, 6);
  $('recentList').innerHTML = rows.length ? rows.map(v => `<div class="snapshot-row"><div class="file-icon">▧</div><div class="file-meta"><b title="${escapeHtml(v.path)}">${escapeHtml(v.path.split(/[\\/]/).pop())}</b><small>${escapeHtml(v.path)} · ${timeAgo(v.capturedAt)}</small></div><span class="file-size">${formatBytes(v.size)}</span><button class="restore-btn" data-id="${v.id}">Restore</button></div>`).join('') : '<div class="empty">No snapshots yet. Change or create a file in a monitored drive to see it here.</div>';
  document.querySelectorAll('.restore-btn').forEach(btn => btn.addEventListener('click', () => restore(btn.dataset.id)));
  $('maxFileMB').value = state.settings.maxFileMB;
  $('maxStorageGB').value = state.settings.maxStorageGB;
  $('retentionDays').value = state.settings.retentionDays;
}
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function refresh() { render(await window.traceback.getState()); }
async function restore(id) {
  const version = currentState.recent.find(v => v.id === id);
  if (!version) return;
  const ok = confirm(`Restore this version of ${version.path.split(/[\\/]/).pop()}?\n\nIf the file currently exists, TraceBack will first save its current contents as a snapshot.`);
  if (!ok) return;
  try { await window.traceback.restoreVersion(id, true); toast('Version restored successfully.'); await refresh(); }
  catch (err) { toast(`Restore failed: ${err.message}`); }
}
$('toggleBtn').addEventListener('click', async () => { try { render(await window.traceback.toggleMonitor()); } catch (e) { toast(e.message); } });
$('refreshBtn').addEventListener('click', refresh);
$('viewAllBtn').addEventListener('click', () => { showingAll = !showingAll; $('viewAllBtn').textContent = showingAll ? 'Show less ↑' : 'View all ↗'; refresh(); });
$('historyNav').addEventListener('click', () => { showingAll = true; $('viewAllBtn').textContent = 'Show less ↑'; $('recentList').scrollIntoView({ behavior: 'smooth' }); refresh(); });
$('storageNav').addEventListener('click', () => $('settingsPanel').scrollIntoView({ behavior: 'smooth' }));
$('openDataBtn').addEventListener('click', () => window.traceback.openDataFolder());
$('saveSettingsBtn').addEventListener('click', async () => {
  try { render(await window.traceback.saveSettings({ maxFileMB: $('maxFileMB').value, maxStorageGB: $('maxStorageGB').value, retentionDays: $('retentionDays').value })); toast('Settings saved.'); }
  catch (e) { toast(`Could not save settings: ${e.message}`); }
});
window.traceback.onState(render);
refresh();
setInterval(refresh, 5000);
