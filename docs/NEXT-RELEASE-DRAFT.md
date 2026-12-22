# Next Release Checklist (Draft — Do Not Publish Until Signed Off)

Target release: Windows portable web client (next preview after `akilleez-hd-web-preview.2`).
Do **not** tag, upload, or publish until every gate below is checked off by the release owner.

## 1. Version & Hygiene

- [ ] Decide release tag name and bump `version` in `package.json` and `package-lock.json` together (keep lockfile version equal to `package.json`).
- [ ] Confirm clean git status on the release commit; record exact commit SHA.
- [ ] Confirm no private/local files exist in repo staging (`server-address.json`, `game-folders.json`, `hd-library.json`, `runtime/native-archive-id.key`, `.tre`/`.toc` archives).
- [ ] Run automated checks:
  - `npm test`
  - `npm run native:modules`
  - `npm run native:graph`
  - `npm run native:summary`
  - Verify `test/w8-host-packaging-fixes.test.js`, `test/f5-578-nonjs-assets-and-ps1.test.js`, `test/f5-749-opfs-packaging-and-docs-sync.test.js`, `test/row3-next-release-packaging.test.js`, `test/launcher-native-autodetect.test.js`, and `test/native-selected-server.test.js` pass.

## 2. Optional Native WASM64 App Bundle (`-NativeAppDir`)

If shipping the native `/native/` client in this archive (omit `-NativeAppDir` for WebGL-2-only archive):

- [ ] Build/verify `SwgClient.mjs` and `SwgClient.wasm` (plus any Emscripten companion `.mjs`/`.js`/`.wasm` files) from the intended frozen WASM64 tree.
- [ ] Generate and review `indices.json` (and optional `loose.json` for HD) with `npm run pins`.
- [ ] Confirm no proprietary assets, `.tre`/`.toc` files, or `native-archive-id.key` are inside the staging `-NativeAppDir`.
- [ ] `WebClient.ps1` auto-detects confined `native-app\SwgClient.mjs` (`81e3e77d`, `host/Portable.txt`) and `Start Web Client Direct.cmd` launches Node directly without PowerShell scripts (`07469e0f`). **Open:** `Start Web Client Direct.cmd` has not yet been run on real Windows — verify on an extracted Windows archive before release sign-off.

## 3. Build Windows x64 Archive (No Server Preset)

On Windows x64 with Node.js 24+ on `PATH` (or Wine x64 environment matching `akilleez-hd-web-preview.2`):

```powershell
# WebGL 2 only (no server preset):
.\host\PackageClient.ps1 -OutputPath .\SWG-Web-Client-Windows-x64.zip

# With optional WASM64 native app bundle:
.\host\PackageClient.ps1 -NativeAppDir <staging-native-app-dir> -OutputPath .\SWG-Web-Client-Windows-x64.zip
```

- [ ] Do **not** pass `-Address` / `-LoginPort` for a public release archive.
- [ ] Verify ZIP contents under `SWG Web Client/`:
  - `runtime/node.exe`, `runtime/LICENSE`, `START HERE.txt`
  - Root `server.js` and `check.js`, all root `.cmd` (including `Start Web Client Direct.cmd`), all root `.ps1`, `package.json`, `README.md`, `THIRD-PARTY-NOTICES.txt`, `COPYING.LGPLv2.1`
  - `node_modules/three/{LICENSE,build/three.core.js,build/three.module.js}`
  - `lib/*.js`, `lib/parity/*.js`, `lib/terrain/*.js`, `public/*`, `public/native/*` (all 14 `.mjs` + `index.html` + `native.css`)
  - `tools/hd-library.mjs`, `tools/seal-rock-trees.mjs`, `tools/generate-native-pins.mjs`, `tools/check-native-presentation.mjs`
  - If `-NativeAppDir` used: `native-app/SwgClient.{mjs,wasm}`, companions (excluding `native-*.mjs`), `indices.json`, optional `loose.json`, plus confined copies of `native-app/THIRD-PARTY-NOTICES.txt` and `native-app/COPYING.LGPLv2.1`
  - Confirm **absent**: `server-address.json`, `game-folders.json`, `hd-library.json`, `runtime/native-archive-id.key`, `.tre`/`.toc`, `tools/flywheel-*.mjs`.
- [ ] Generate `SHA256SUMS.txt`:

```powershell
$h = (Get-FileHash -Algorithm SHA256 .\SWG-Web-Client-Windows-x64.zip).Hash.ToLowerInvariant()
[IO.File]::WriteAllText('.\SHA256SUMS.txt', "$h  SWG-Web-Client-Windows-x64.zip`n", [Text.UTF8Encoding]::new($false))
```

## 4. Smoke Verification (Extracted Archive in Clean Writable Folder)

- [ ] Verify `SHA256SUMS.txt` matches `SWG-Web-Client-Windows-x64.zip`.
- [ ] Extract to a fresh writable folder with no prior settings.
- [ ] Run `Preview Offline.cmd` -> verify local loopback link opens, game folder selection works, Historical Preservation and Akilleez HD Remaster (Starter/Core/Full as available) load.
- [ ] Run `Start Web Client.cmd` -> verify clean start/stop via `Stop Web Client.cmd` and no `node.exe` left running.
- [ ] Run `Start Web Client Direct.cmd` on real Windows (not yet tried on real Windows) -> verify direct Node launch without PowerShell scripts, open the printed local loopback link in a browser, and confirm clean exit on Ctrl+C.
- [ ] Verify `http://127.0.0.1:<port>/THIRD-PARTY-NOTICES.txt` and `/COPYING.LGPLv2.1` return `200` (`text/plain; charset=utf-8`). If `native-app/` is bundled: launch with `--native-app native-app`, verify `http://127.0.0.1:<port>/native/` serves `index.html`, `native-boot.mjs`, `native.css`, `SwgClient.mjs`, `SwgClient.wasm`, `config.json`, `THIRD-PARTY-NOTICES.txt`, and `COPYING.LGPLv2.1`.
- [ ] Record exact test environment in release notes (physical Windows vs. Wine, browser version, live server tested or unverified).

## 5. Publication Gate (Requires Explicit Owner Approval)

- [ ] Confirm Starter (`akilleez-hd-starter.1`) and Core/Full (`akilleez-hd-web-preview.1`) archive compatibility statements in release notes.
- [ ] Run `node tools/check-hd-stock-overlap.mjs --stock-dir <stock-dir> --hd-dir <hd-dir>` and verify exit `0` (zero unchanged stock SWG files inside any published HD remaster pack).
- [ ] Draft release notes stating: no game files bundled, loopback-only gateway, tested vs. unverified platforms.
- [ ] Wait for explicit owner go-ahead before creating tag, GitHub release, or uploading `SWG-Web-Client-Windows-x64.zip` and `SHA256SUMS.txt`.
