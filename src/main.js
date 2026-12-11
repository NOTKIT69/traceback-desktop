const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const chokidar = require('chokidar');

const APP_ID = 'com.traceback.desktop';
const DEFAULTS = {
  enabled: true,
  maxFileMB: 100,
  maxStorageGB: 5,
  retentionDays: 30,
  excludedNames: ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', 'AppData', 'Application Data', 'Local Settings', 'WindowsApps', 'PerfLogs', 'Recovery', '$Recycle.Bin', 'System Volume Information', 'node_modules', '.git', '.cache', '.npm', '.pnpm-store', '.gradle', 'Temp', 'Cache', 'INetCache', 'WebCache', 'CrashDumps'],
  excludedPaths: []
};
let win;
let watcher;
let settings;
let manifest;
let queue = Promise.resolve();
let roots = [];
let status = { running: false, message: 'Starting…', watchedRoots: [], lastEvent: null, errors: 0 };

const dataDir = () => app.getPath('userData');
const snapshotsDir = () => path.join(dataDir(), 'snapshots');
const settingsPath = () => path.join(dataDir(), 'settings.json');
const manifestPath = () => path.join(dataDir(), 'manifest.json');

async function readJson(file, fallback) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return fallback; }
}
async function writeJsonAtomic(file, value) {
  const temp = `${file}.tmp`;
  await fsp.writeFile(temp, JSON.stringify(value, null, 2), 'utf8');
  await fsp.rename(temp, file);
}
async function loadData() {
  await fsp.mkdir(snapshotsDir(), { recursive: true });
  settings = { ...DEFAULTS, ...(await readJson(settingsPath(), {})) };
  manifest = await readJson(manifestPath(), { files: {}, versions: [], totalBytes: 0 });
  if (!Array.isArray(manifest.versions)) manifest.versions = [];
  if (!manifest.files || typeof manifest.files !== 'object') manifest.files = {};
}
function sendState() { if (win && !win.isDestroyed()) win.webContents.send('state:update', getState()); }
function getState() {
  const versions = manifest?.versions || [];
  const totalBytes = versions.reduce((n, v) => n + (v.size || 0), 0);
  const uniqueFiles = new Set(versions.map(v => v.path)).size;
  return {
    status, settings,
    stats: { versions: versions.length, files: uniqueFiles, storageBytes: totalBytes, storageLimitBytes: settings.maxStorageGB * 1024 ** 3 },
    recent: versions.slice(-30).reverse().map(v => ({ ...v })),
    roots
  };
}
function isExcluded(filePath) {
  const normalized = path.resolve(filePath);
  const parts = normalized.split(path.sep).filter(Boolean);
  if (parts.some(p => settings.excludedNames.includes(p))) return true;
  if (settings.excludedPaths.some(p => normalized.toLowerCase().startsWith(path.resolve(p).toLowerCase()))) return true;
  const ext = path.extname(normalized).toLowerCase();
  if (['.tmp', '.temp', '.log', '.cache', '.lock', '.etl', '.dmp', '.sys', '.dll', '.exe', '.msi', '.pak'].includes(ext)) return true;
  return false;
}
function isInsideSnapshot(filePath) { return path.resolve(filePath).toLowerCase().startsWith(dataDir().toLowerCase()); }
function enqueue(task) {
  queue = queue.then(task).catch(err => {
    status.errors += 1;
    status.message = `A file could not be processed: ${err.message}`;
    sendState();
  });
  return queue;
}
async function snapshotFile(filePath, reason = 'changed') {
  if (!settings.enabled || isExcluded(filePath) || isInsideSnapshot(filePath)) return;
  let stat;
  try { stat = await fsp.stat(filePath); } catch { return; }
  if (!stat.isFile() || stat.size > settings.maxFileMB * 1024 * 1024) return;
  const buffer = await fsp.readFile(filePath);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const previous = manifest.files[filePath];
  if (previous && previous.hash === hash) return;
  const snapshotName = `${hash}.blob`;
  const snapshotPath = path.join(snapshotsDir(), snapshotName);
  try { await fsp.access(snapshotPath); } catch {
    const temp = `${snapshotPath}.${process.pid}.tmp`;
    await fsp.writeFile(temp, buffer, { flag: 'wx' }).catch(async e => { if (e.code !== 'EEXIST') throw e; });
    try { await fsp.rename(temp, snapshotPath); } catch (e) { await fsp.rm(temp, { force: true }); if (e.code !== 'EEXIST') throw e; }
  }
  const version = {
    id: crypto.randomUUID(), path: filePath, hash, blob: snapshotName,
    size: stat.size, modifiedAt: stat.mtime.toISOString(), capturedAt: new Date().toISOString(), reason
  };
  manifest.versions.push(version);
  manifest.files[filePath] = { hash, lastSeen: new Date().toISOString(), deleted: false };
  await writeJsonAtomic(manifestPath(), manifest);
  status.lastEvent = { path: filePath, time: version.capturedAt, reason };
  status.message = `Saved a version of ${path.basename(filePath)}`;
  await pruneSnapshots();
  sendState();
}
async function markDeleted(filePath) {
  const item = manifest.files[filePath];
  if (!item) return;
  item.deleted = true;
  item.deletedAt = new Date().toISOString();
  await writeJsonAtomic(manifestPath(), manifest);
  status.lastEvent = { path: filePath, time: item.deletedAt, reason: 'deleted' };
  status.message = `File deleted — previous versions are safe: ${path.basename(filePath)}`;
  sendState();
}
async function pruneSnapshots() {
  const cutoff = Date.now() - settings.retentionDays * 86400000;
  manifest.versions = manifest.versions.filter(v => new Date(v.capturedAt).getTime() >= cutoff);
  let total = manifest.versions.reduce((n, v) => n + v.size, 0);
  const maxBytes = settings.maxStorageGB * 1024 ** 3;
  while (total > maxBytes && manifest.versions.length > 1) {
    const removed = manifest.versions.shift();
    total -= removed.size;
  }
  const used = new Set(manifest.versions.map(v => v.blob));
  const blobs = await fsp.readdir(snapshotsDir()).catch(() => []);
  for (const blob of blobs) if (blob.endsWith('.blob') && !used.has(blob)) await fsp.rm(path.join(snapshotsDir(), blob), { force: true });
  const activeIds = new Set(manifest.versions.map(v => v.id));
  for (const [file, record] of Object.entries(manifest.files)) {
    if (!manifest.versions.some(v => v.path === file)) delete manifest.files[file];
    else if (record.lastVersionId && !activeIds.has(record.lastVersionId)) delete record.lastVersionId;
  }
  await writeJsonAtomic(manifestPath(), manifest);
}
function getFixedDrives() {
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object -ExpandProperty DeviceID | ConvertTo-Json -Compress"], { windowsHide: true, timeout: 10000 }, (err, stdout) => {
      if (err) return resolve(['C:\\']);
      try {
        const parsed = JSON.parse(stdout.trim());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        resolve(arr.filter(Boolean).map(d => `${d}\\`));
      } catch { resolve(['C:\\']); }
    });
  });
}
async function startMonitoring() {
  if (watcher) await watcher.close();
  roots = await getFixedDrives();
  status = { ...status, running: false, message: 'Preparing drive monitors…', watchedRoots: roots, errors: 0 };
  sendState();
  const ignored = p => isExcluded(p) || isInsideSnapshot(p);
  watcher = chokidar.watch(roots, {
    persistent: true, ignoreInitial: true, ignored,
    followSymlinks: false, depth: 40, awaitWriteFinish: { stabilityThreshold: 1200, pollInterval: 250 },
    ignorePermissionErrors: true
  });
  watcher.on('add', p => enqueue(() => snapshotFile(p, 'created')));
  watcher.on('change', p => enqueue(() => snapshotFile(p, 'changed')));
  watcher.on('unlink', p => enqueue(() => markDeleted(p)));
  watcher.on('error', err => { status.errors += 1; status.message = `Monitor warning: ${err.message}`; sendState(); });
  watcher.on('ready', () => { status.running = true; status.message = `Monitoring ${roots.length} fixed drive(s)`; sendState(); });
}
async function stopMonitoring() {
  if (watcher) { await watcher.close(); watcher = null; }
  settings.enabled = false;
  await writeJsonAtomic(settingsPath(), settings);
  status.running = false; status.message = 'Monitoring paused'; sendState();
}
async function restoreVersion(id, overwrite) {
  const version = manifest.versions.find(v => v.id === id);
  if (!version) throw new Error('That version is no longer available.');
  const blobPath = path.join(snapshotsDir(), version.blob);
  await fsp.access(blobPath);
  await fsp.mkdir(path.dirname(version.path), { recursive: true });
  let exists = false;
  try { await fsp.access(version.path); exists = true; } catch {}
  if (exists && !overwrite) throw new Error('The destination already exists. Confirm overwrite to continue.');
  if (exists) await snapshotFile(version.path, 'before-restore');
  const temp = `${version.path}.traceback-restore-${Date.now()}`;
  await fsp.copyFile(blobPath, temp);
  if (exists) await fsp.rm(version.path, { force: true });
  await fsp.rename(temp, version.path);
  await snapshotFile(version.path, 'restored');
  return { ok: true, path: version.path };
}
function createWindow() {
  win = new BrowserWindow({ width: 1180, height: 780, minWidth: 900, minHeight: 620, backgroundColor: '#0b0e14', title: 'TraceBack', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('closed', () => { win = null; });
}

app.whenReady().then(async () => {
  app.setAppUserModelId(APP_ID);
  await loadData();
  createWindow();
  if (settings.enabled) startMonitoring().catch(err => { status.message = err.message; sendState(); });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('before-quit', async () => { if (watcher) await watcher.close(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

ipcMain.handle('state:get', () => getState());
ipcMain.handle('monitor:toggle', async () => {
  if (status.running) await stopMonitoring(); else { settings.enabled = true; await writeJsonAtomic(settingsPath(), settings); await startMonitoring(); }
  return getState();
});
ipcMain.handle('settings:save', async (_e, next) => {
  settings = { ...settings, maxFileMB: Math.max(1, Math.min(2048, Number(next.maxFileMB) || 100)), maxStorageGB: Math.max(1, Math.min(500, Number(next.maxStorageGB) || 5)), retentionDays: Math.max(1, Math.min(3650, Number(next.retentionDays) || 30)) };
  await writeJsonAtomic(settingsPath(), settings);
  await pruneSnapshots();
  return getState();
});
ipcMain.handle('version:restore', async (_e, id, overwrite) => restoreVersion(id, Boolean(overwrite)));
ipcMain.handle('folder:open', async (_e, filePath) => { const target = filePath && fs.existsSync(filePath) ? filePath : dataDir(); return shell.openPath(target); });
ipcMain.handle('dialog:choose-folder', async () => {
  const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle('settings:open-data', () => shell.openPath(dataDir()));
