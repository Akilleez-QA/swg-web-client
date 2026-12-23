# Playing and settings

The short version is in the [README](../README.md). This page has the details: game files, servers, settings and HD packs. The controls are those of the desktop game.

**On this page:** [Game files](#game-files) · [Server and sign-in](#server-and-sign-in) · [Troubleshooting](#troubleshooting) · [Settings and packaging](#settings-and-packaging) · [The built game](#the-built-game) · [HD packs](#hd-packs) · [Checks](#checks)

## Game files

1. Select **Choose client folder**. On Windows you can browse from **This PC** or paste the full path. On Mac or Linux, paste the full path, such as `/Games/SWG`. In Finder, select the folder and press Option+Command+C to copy its path.
2. Select **Use folder** and wait for **Game files ready**. If a new folder does not work, the last working one stays in use.

Use **Change folder** to switch installations. If a drive was disconnected or files were missing, restore access and select **Check again**.

Any folder the game can start from is accepted:

- The game reads `client.cfg` and the settings files it includes, and uses the archives they name. No archive is required by name, and an archive that is named but absent is skipped. An archive that a `.toc` file needs must be there; the page names it if it is not.
- Separate game files in subfolders, such as `texture/` or `string/`, are used and win over the archives.
- The folder may be a link, or one level above or below the real game folder.
- On Windows, a shared folder (`\\computer\share\SWG`) or a network drive is accepted.
- A folder without a usable `client.cfg` is refused, and the page names the missing files.

**Servers with their own files:** some servers add archives, such as `swgsource_3.0.tre`. Without your server's own archives, its added texts, objects and tables are missing. On SWG Source servers, without `disable_wayfar_dearic_snow.tre`, Wayfar and Dearic show snow instead of their normal ground. Neither file is part of the HD packs.

If you cannot use the folder window, set `SWG_CLIENT` to the full path before starting the gateway, or write it in `game-folders.json` next to `server.js`:

```json
{ "client": "/Games/SWG" }
```

On Windows, double each backslash: `"C:\\Games\\SWG"`. A saved path takes precedence. Restart the gateway after editing the file.

## Server and sign-in

Use a test server you trust, and ask its operator whether this client may be used there.

Enter the server's address and login port. The address can be a number, a host name, or the plain name of a computer in your own network. The server may run on your own computer or in your home network. Select **Check server** and then **Check connection** to see whether the login service answers. The galaxy may still be starting.

Enter your account name and password and select **Sign in**. The gateway keeps both in memory only, hands them to the game once and drops them after five minutes. If the sign-in fails, the game shows its own sign-in screen. If you leave the server fields empty, the game uses `login.cfg` from your game folder.

## Troubleshooting

- **No reply** — Check the values with the operator, confirm the login service is running and try **Check connection** again.
- **Login responds but world entry fails** — Check galaxy status and ask the operator to confirm that both services are reachable on the same host. A successful login check does not test world entry.
- **Sign in stays off** — The page says what is missing: the built game, the game folder, or an incomplete server address.
- **Session interrupted** — Confirm that your character has logged out before trying again. Closing the tab during play can interrupt logout.

## Settings and packaging

You can enter the settings each time you start the client. To reuse them, run `node check.js --setup` in the project folder and follow the prompts. In a Windows package, run `runtime\node.exe check.js --setup` instead. Restart the gateway after changing saved settings.

| Setting | Where to manage it |
| --- | --- |
| Default server | The setup command creates `server-address.json`. Move that file aside to choose a new default. A saved server takes precedence over deployment detection. |
| Game files | The folder picker saves your choice in `game-folders.json`. Use **Change folder** to switch installations. |
| Optional local deployment | Set `SWG_DEPLOYMENT` to the folder containing the generated server configuration before launch. |
| Browser link already in use | Set `SWG_WEB_PORT` before launch and follow the link printed by the gateway. |

Git ignores the local server, game folder and HD library settings. Keep them private and leave them out of shared packages.

No Windows package of this version is published. To build one, run [PackageClient.ps1](../host/PackageClient.ps1) on Windows x64 with a new output filename. By default, the package contains no server settings. Only include a preset when preparing a private package for a specific group.

## The built game

The [guide to the game in the browser](NATIVE.md) covers its setup, graphics profiles (`/native/#graphics`), settings import (`/native/#files`) and diagnostics.

- **Built files:** `SwgClient.mjs` and `SwgClient.wasm`, in a folder named `native-app` next to `server.js`. No release contains them yet. The gateway and the Windows start files find that folder by themselves. For another folder, use `node server.js --native-app <folder>` or set `SWG_NATIVE_APP`.
- **`indices.json`** in the same folder is needed only for HD packs from the installer, not for the HD download in the game. [How to create it](NATIVE.md#create-the-archive-list).
- **Browser:** the client needs shared 64-bit WebAssembly memory (`memory64`). Use Chrome or Edge 133 or newer; 137 or newer is recommended. Safari cannot run it. Firefox is untested.
- **Server:** the server you choose on the start page is used instead of the one in `login.cfg`; the file on disk is not changed. Reload `/native/` after changing the server or editing `login.cfg`.
- **Allowed addresses:** once you choose a server, the gateway connects only to that server and to the game server addresses that server names. If it blocks an address, the start page shows it and lets you allow that one address. A public name that points at a private address is refused; enter the number instead.
- **`SWG_UDP_ALLOW`** is an optional limit for operators, not needed for normal play. It takes IPv4 addresses or `/16` to `/32` ranges, up to 32, separated by commas or spaces. An invalid entry stops the gateway at the start:

```sh
SWG_UDP_ALLOW="203.0.113.10,203.0.113.11" node server.js
```

See also the [HTTP and WebSocket reference](NATIVE-HTTP-API.md).

## HD packs

### Turn on HD in the game

This is the usual way. Open the game's graphics options and turn on **HD models and textures**.

- The client downloads about 53 GiB in the background, from this project's GitHub release. You can go on playing, and you can pause the download.
- It needs that much free disk space and 10 GB more.
- HD is used **from the next start after the download is complete**. An interrupted download continues at the next start.
- Turning the option off stops the download, keeps the files that are finished, and brings back the original artwork at the next start.
- The files go to `runtime/hd-files/` next to `server.js`, or to the folder in `SWG_HD_CACHE`. Your game folder is only read.
- If you already have all the HD packs, in the HD library or in your game folder, nothing is downloaded: the option only switches between them and the original artwork.
- Operators can turn the download off with `SWG_HD_STREAM=0`.

HD takes longer to load and uses more memory. The measured numbers are in the [design updates](design-decisions/updates.md).

### Which artwork is used

The start page has no control for this; the option in the game decides. Your choice is saved as `"edition"` in `game-folders.json`, `"hd"` or `"historical"` (the original artwork). Without a saved choice, HD is used when an HD library is installed. You can also edit the file while the gateway is stopped.

- **Original artwork** uses your game files as your own settings files name them, including your server's archives, without the HD packs.
- **HD** puts the HD packs above your game files. The originals fill the gaps.

### Install HD packs yourself

The installer downloads a pack of your choice from [Releases](https://github.com/Akilleez-QA/swg-web-client/releases) into its own folder, the HD library. The gateway uses these packs only if the `indices.json` next to the built game lists them; without that file the game starts without them. **Starter** is the smallest.

1. Stop the gateway. On Windows, open **Install HD.cmd**, select a pack and press Enter to download. On other systems use the commands under **From source**. Choose a **separate folder** for the HD archives.
2. [Create `indices.json`](NATIVE.md#create-the-archive-list) with `--hd-dir` set to that folder. For Full, also set `--pbr-dir` to the same folder.
3. Start the gateway again and wait for **Game files ready**.

A matching copy of a pack in your game folder is used instead of the one in the library. Your settings stay as they are. If your game folder has its own `custom.cfg`, nothing is added to it, so that file has to name the packs.

| Pack | TREs | Virtual files | Archive size | What it adds |
| --- | ---: | ---: | ---: | --- |
| Starter | 1 | 378 | 376.17 MiB | A small selection of remastered surfaces, models and materials |
| Core | 30 | 56,190 | 52.88 GiB | The larger texture, shader metadata and qualified geometry library |
| Full | 40 | 74,810 | 72.44 GiB | Core and ten additional material archives |

Availability follows the published release assets. Only download one pack to begin. Starter is self-contained as an overlay and is separate from Core. Selecting Full in the same library folder as Core reuses its 30 verified archives. The client loads particular maps only where it supports their material and geometry. Starter includes 18 selected material maps. Core focuses on textures and models and omits those maps. Full covers both and adds the remaining material archives. The packs are made for the browser. Keep them out of the game folder you use on the desktop.

**From source** — Use the following from the project directory.

```sh
npm run hd -- starter
npm run hd -- status
node server.js
```

Replace `starter` with `core` or `full` for the larger releases. Use `--to "path/to/HD"` to choose a folder on a different drive. The default lives in `.swg-web-client` under your user profile. The small `hd-library.json` file beside the gateway stores this selection. To use separate client installations, set `SWG_HD_LIBRARY` to the same absolute settings filename for the installer and gateway.

**Upgrading an existing library?** Close the gateway. Choose the new pack in **Install HD.cmd** and press A to keep using the current folder. On the command line, pass the same folder with `--to`. The installer verifies existing archives and downloads only missing ones. Core to Full adds 19.56 GiB. Starter is a separate 376 MiB sampler with selected material maps, so it cannot replace a Core archive. Changing tiers leaves earlier files in place. On drives without hard links, allow up to 2 GiB extra for temporary copies. If the download stops, rerun the same choice. Your previous selection stays active until verification succeeds.

**Already downloaded the files?** Put every TRE for your selection in one directory. In **Install HD.cmd** choose the tier, then **U**. Alternatively, run `npm run hd -- starter --use "path/to/HD"`. This verifies existing files without downloading, extracting or copying them.

**Changing or repairing the library**

* Close the gateway and any open client tabs first. Repeating the install resumes partial downloads where supported, validates each archive with SHA-256 and activates the selection only after all required files pass. Move a damaged archive aside before retrying. Retained `.bad-*` files are diagnostic copies.
* `npm run hd -- verify` rereads every selected archive and updates the local settings. Use **V** on Windows. Restart the gateway and open a fresh browser tab after changing the pack. For a moved folder, use **U** or `--use` again.
* `npm run hd -- detach` or **D** removes the selection and keeps the archives. To reclaim space, detach and remove only your dedicated download folder.
* Operators may supply `--mirror https://example.org/packs/` or `--links private.json` containing filename-to-HTTPS-URL pairs. Keep signed links private. The pinned sizes and digests are identical for all sources.

### HD packs built on your computer (not released yet)

Behind `SWG_HD_RECIPES=1`, and only once a release publishes recipes, `/native/` first shows a page listing the HD
packs that are not built yet, the download size and the disk space needed (packs plus recipes plus 1 GB). Nothing is
downloaded until you press **Download and build**. Small recipe files come from this project's GitHub release and are
checked against pinned SHA-256 digests; each pack is then built from your own game files.

**Your game installation is not changed.** Your game files are only read. The packs, the recipes and the list of
built packs (`registered.json`) are kept in this client's own folders: `runtime/hd-packs/` and `runtime/hd-recipes/`
(or `SWG_HD_PACK_DIR` and `SWG_HD_RECIPE_DIR`, which must not be inside the game installation). Only a pack that
passed its final check is listed. The native client mounts listed packs from there at the mount priority the release
gives them, in the same order as today's packs; a built pack with the name of an installed one is used instead of it,
and the installed file stays where it is. If a listed pack is later deleted or changed, the game starts without it,
says so, and the HD packs page offers to build it again. If the disk fills up while a pack is being written, the page
says so plainly; the work so far is kept, and Start continues it once there is space.

**Graphics settings with HD.** The client comes with the remaster's graphics settings (`hd/remaster_gfx.cfg`) and uses
them whenever the game runs with HD and your game folder has no `remaster_gfx.cfg` of its own. Later in this list wins:
the game's built-in values, our file, your own settings files (`client.cfg`, `custom.cfg` and the files they include),
what you saved in the options. **Default** in the options gives the values of the settings files, so ours unless your
files say otherwise. The original edition does not use our file, also after you switch back. The game folder is not
written to. When the release includes them, Start also downloads the remaster's graphics
settings (`remaster_gfx.cfg`, a few KB, checked against its pinned SHA-256) into the HD pack folder, and the game is
given them from there as `remaster_gfx.cfg`, the name its start line already uses. If your game folder already has a
`remaster_gfx.cfg`, yours is used, unchanged, and ours is not downloaded. Without screen size settings the window size
is fitted against the remaster's 3840x2160 at interface scale 2.0.

**How a pack is checked.** A complete pack must match the released archive's SHA-256 byte for byte. If an original
game file is missing or modified in your game folder, only the files that need it are left out; the rest of the pack is
built. Such a pack cannot match the released checksum, so it is checked instead file by file: every file in it matches
its own SHA-256 from the recipe, and the list of files left out (and of the originals they need) is written to
`<pack>.partial.json` beside the pack, with the pack's own SHA-256. The page names up to five of them. After you repair
your game folder, press **Try again**: the kept recipe is used again, and the pack is rebuilt only when one of the
originals it lacked has appeared or changed. With the right originals it becomes the complete, released pack.

## Checks

Run `npm test` from the source directory. The suite uses synthetic game files and simulated services for automated checks.

Use **Check Server.cmd** or `node check.js` to test a configured default. Use **Check connection** in the browser to test the current form values. Neither check signs you in.
