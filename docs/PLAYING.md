# Playing and settings

The short version is in the [README](../README.md). This page has the details: game files, servers, settings and HD packs. The controls are those of the desktop game.

**On this page:** [Game files](#game-files) · [Server and sign-in](#server-and-sign-in) · [Troubleshooting](#troubleshooting) · [Settings and packaging](#settings-and-packaging) · [The built game](#the-built-game) · [HD packs](#hd-packs) · [Checks](#checks)

## Game files

1. Select **Choose client folder**. On Windows you can browse from **This PC** or paste the full path. On Mac or Linux, paste the full path, such as `/Games/SWG`. In Finder, select the folder and press Option+Command+C to copy its path.
2. Select **Use folder** and wait for **Game files ready**. If a new folder does not work, the last working one stays in use.

Use **Change folder** to switch installations. If a drive was disconnected or files were missing, restore access and select **Check again**.

Any folder the game can start from is accepted:

- The game reads `client.cfg` and the settings files it includes, and uses the archives they name. No archive is required by name, and an archive that is named but absent is skipped. An archive that a `.toc` file needs must be there, and so must the `.toc` file that lists the game's start files (usually `sku0_client.toc`); the start page names what is missing, and **Sign in** stays off until it is there.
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

**Save problem report** stands beside the error messages of the start page, and in the game when it could not start or has stopped. It saves the file `swg-problem-report.txt` on your computer and sends nothing. The report leaves out names, chat, addresses and folders. Read it before you give it to anyone. The page `/native/#files`, which opens before the game starts, has the same button.

- **Server name not found** — Check the spelling and your network connection, or enter the server's IPv4 address.
- **No reply** — Check the values with the operator, confirm the login service is running and try **Check connection** again.
- **Login responds but world entry fails** — Check galaxy status and ask the operator to confirm that both services are reachable on the same host. A successful login check does not test world entry.
- **Sign in stays off** — The page says what is missing: the built game, the game folder, or an incomplete server address.
- **Session interrupted** — Confirm that your character has logged out before trying again. Closing the tab during play can interrupt logout.
- **Voice and Card Game do nothing** — With an unchanged game folder the options can show **Voice** and the menu can show **Card Game**. They come from your own game files. The game's source has both switched off, on the desktop too.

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

Open the game's graphics options and turn on **HD models and textures**. This is the only way to get HD.

| | |
| --- | ---: |
| Download | 62.1 GB |
| On your disk when it is finished | 67.9 GB |
| Free disk space needed to begin | 90 GB |

- The files come from this project's GitHub release and are checked by SHA-256. You can go on playing, and you can pause the download.
- Eight of the 35 packs, most of them models, are made on your computer from the download and your own game files. If one of your game files is missing or changed, only the HD files that need it stay original. Everything else is HD.
- The free space is what is still to be downloaded and made, and 10 GB more. The game's options say so if there is too little.
- HD is used **from the next start after everything is complete**. An interrupted download continues at the next start.
- Turning the option off stops the download, keeps the files that are finished, and brings back the original artwork at the next start.
- A change between the original artwork and HD counts **from the next start**. Changing while you play is off by default. It is a test setting (`SWG_EDITION_BUTTON=1` for the gateway, with complete HD files) with a known fault: the game can hang on a planet change.
- The files go to `runtime/hd-files/` next to `server.js`, or to the folder in `SWG_HD_CACHE`. Your game folder is only read.
- Operators can turn the download off with `SWG_HD_STREAM=0`.

HD takes longer to load and uses more memory. In Mos Eisley at 3840 x 2160 the game needs about 7.2 to 7.7 GiB on the graphics card just after entering, and more after a while (calculated, not measured). The numbers so far are in the [design updates](design-decisions/updates.md); the HD loading times are being measured again with all packs.

**HD needs a lot of memory.** In Mos Eisley the browser used nearly 10 GB with a picture of 2788 x 1746 (measured on a Mac with build 27), and after 10 to 18 planet changes 10.4 GB. A long session can go over 10 GB, so 16 GB is tight: close other programs, choose a smaller picture, or start the game again now and then. Classic, the original artwork, needs far less: about 2 GB in the cantina there. In HD the first visit to a city can take over a minute to load.

### If you already have HD files

- **A download from an earlier version of this client**, finished or not, goes on where it was; a paused one when you resume it. If you put the new version in another folder, move `runtime/hd-files/` there first. After a finished one, 7.7 GB are still missing, and 31 GB of free disk space are needed. Until they are there the game uses the original artwork. Files of the earlier version that this one does not use stay in the folder; the client does not delete them.
- **Packs from the installer** (`Install HD.cmd`) that earlier versions had: turn on HD in the game as above. The client copies what fits from your packs and downloads only the rest. It looks for complete `akilleez_hd_*.tre` files in your game folder and in the installer's folder: the one named in `hd-library.json` next to `server.js` (copy that file if you put the new version in another folder), otherwise the usual `.swg-web-client` folder in your user profile. The copies need the same free disk space as a download. When HD is complete, you can delete the installer's folder.

### Which artwork is used

The game starts with the original artwork until you turn on HD in its graphics options. HD files that are already on the computer do not change that, and without complete, checked files the game stays with the original artwork. The start page cannot turn HD on. When HD is saved and complete, the start page also has **Start in Classic**, for a computer where HD does not get as far as those options. It saves the original artwork as your choice and opens the game. It deletes no HD file, and you can turn HD on again in the game. The same button stands beside the message when the graphics card is lost twice within a few minutes in HD.

- **Original artwork** uses your game files as your own settings files name them, including your server's archives, without the HD packs.
- **HD** puts the HD packs above your game files. The originals fill the gaps.

### Graphics settings with HD

The client comes with the remaster's graphics settings (`hd/remaster_gfx.cfg`) and uses
them whenever the game runs with HD and your game folder has no `remaster_gfx.cfg` of its own. Later in this list wins:
the game's built-in values, our file, your own settings files (`client.cfg`, `custom.cfg` and the files they include),
what you saved in the options. **Default** in the options gives the values of the settings files, so ours unless your
files say otherwise. The original edition does not use our file, also after you switch back. The game folder is not
written to. Without screen size settings the window size
is fitted against the remaster's 3840x2160 at interface scale 2.0.

## Checks

Run `npm test` from the source directory. The suite uses synthetic game files and simulated services for automated checks.

Use **Check Server.cmd** or `node check.js` to test a configured default. Use **Check connection** in the browser to test the current form values. Neither check signs you in.
