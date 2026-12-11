# TraceBack Desktop

TraceBack is a local-first Windows desktop prototype that keeps automatic point-in-time copies of files when they are created or changed. It uses Electron, Node.js, Chokidar and content-addressed snapshot blobs.

## Important scope and safety notes

- The initial configuration watches accessible **fixed drives** (not removable or network drives).
- It excludes common Windows/system/application/cache/temp locations by directory name and several high-churn file extensions. Review `DEFAULTS.excludedNames` in `src/main.js` before using it on a production machine.
- Watching an entire drive can use substantial memory, CPU and disk I/O. Chokidar recursively watches directories; large drives may hit OS watcher limits or take a long time to become ready.
- Initial files are not backed up automatically. Only files created or changed after monitoring starts get their first snapshot.
- Files larger than the configured maximum are skipped. Default: 100 MB.
- Snapshots are stored under Electron's user-data folder, normally `%APPDATA%\traceback-desktop\snapshots` (the exact folder can be opened from the app).
- This is an early version, not a certified backup product. Keep a separate external/offline backup. Do not rely on TraceBack as the only copy of important data.
- No cloud service, account, telemetry, or remote upload is included.

## Requirements

- Windows 10/11 64-bit
- Node.js 20 or newer (Node 22 LTS recommended)
- npm

## Run from source

1. Extract the project folder.
2. Open PowerShell in that folder.
3. Install dependencies:

   ```powershell
   npm install
   ```

4. Start the desktop app:

   ```powershell
   npm start
   ```

## Build the Windows installer

Run on Windows:

```powershell
npm install
npm run dist
```

The installer will be created in `dist\TraceBack Setup 1.0.0.exe` (the exact filename can vary with version/configuration).

For a portable executable:

```powershell
npm run portable
```

## GitHub Actions build

Push the project to a GitHub repository. The workflow at `.github/workflows/build-windows.yml` runs on pushes to `main`, version tags (`v*`) and manual dispatch. Open the repository's **Actions** tab, open the completed `Build Windows installer` run, and download the `TraceBack-Windows-Build` artifact.

## How snapshots work

1. Chokidar watches fixed-drive roots.
2. On create/change, TraceBack waits for a stable write, then reads the file and calculates SHA-256.
3. If the content differs from the previous version, it stores a blob named by its hash and appends version metadata to `manifest.json`.
4. On delete, the existing snapshots remain available and the file is marked deleted in the manifest.
5. Restore copies the selected blob back. If the destination exists, the current file is snapshotted before replacement.

## Known limitations in this prototype

- No volume shadow copy / locked-file support.
- No boot-time service; monitoring runs only while the app is open.
- Large directory trees may take a long time to watch. Watcher limits depend on Windows and the machine.
- No binary diff; each distinct content version is stored as a full blob. Identical file contents are deduplicated by SHA-256.
- Retention and storage cap are best-effort and are applied when snapshots are added or settings are saved.
- File restore is intended for ordinary files. Be cautious restoring system/application files.
- The app does not request administrator privileges. Some protected directories will be inaccessible and skipped.

## License

MIT
