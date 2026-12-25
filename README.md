# SWG web client

Play Star Wars Galaxies in a web browser with your own copy of the game. A small program on your computer, the gateway, reads your game files and talks to the game server. The browser draws the game.

It is the original game client: the C++ program, compiled to WebAssembly so that it runs in a browser. Its source is in [native/](native/README.md).

This is an early test version.

## What you need

- **Your own game folder**, the one your game starts from. No game files are included, and yours are only read.
- **[Node.js](https://nodejs.org/) 24 or newer.**
- **A browser.** Chrome or Edge 133 or newer; 137 or newer is recommended. Safari cannot run the game and Firefox is untested.
- **The built game**, the files `SwgClient.mjs` and `SwgClient.wasm`. No release contains them yet; [native/](native/README.md) describes how to build them.
- **A server** that lets you play with this client. It may run on your own computer or in your home network.

## Start

On Windows, Mac or Linux, clone or download this repository. There is nothing to install besides Node.js. In its folder:

```sh
node server.js
```

Open the address it prints, normally `http://127.0.0.1:8787/`. Press Ctrl+C to stop.

There is no Windows package of this version yet. The Windows ZIP files under [Releases](https://github.com/Akilleez-QA/swg-web-client/releases) hold an earlier client that has since been removed.

Put the built game in a folder named `native-app` next to `server.js`; the gateway finds it there. To use another folder, start with `node server.js --native-app <folder>`. Without the built game, the start page opens and says what is missing, and you cannot sign in.

## Play

1. Select **Choose client folder**, open your game folder and select **Use folder**. Wait for **Game files ready**.
2. Enter the server address and login port. You can leave both empty; the game then uses the server in your game folder's `login.cfg`.
3. Enter your account name and password and select **Sign in**. The game opens and signs you in, so you do this only once.

If something fails, the start page, and the game when it could not start or has stopped, show a button **Save problem report** beside the message. It saves a text file on your computer and sends nothing. [More about it](docs/PLAYING.md#troubleshooting).

The game folder can be any folder the game can start from. No archive is required by name: the client uses the ones your game's own settings files list, and separate files in the folder too.

## HD packs (optional)

You can play without them. To get them, turn on **HD models and textures** in the game's graphics options. The client downloads 62 GB in the background, finishes some of the files from your own game files, and uses HD from the next start after everything is complete. It needs 90 GB of free disk space to begin and keeps 68 GB. HD also needs a lot of memory: with 16 GB, close other programs or choose a smaller picture. Your game folder is not changed. See [HD packs](docs/PLAYING.md#hd-packs).

Classic and HD each keep their own graphics and detail options; sound, keys and everything else are shared. If you used HD before this change, options that had Classic's own value (for example shadows off) go back to HD's once, and you can set them again.

## Guides

- [Playing and settings](docs/PLAYING.md): servers, HD packs, settings and troubleshooting
- [The game in the browser](docs/NATIVE.md) and its [C++ source](native/README.md)
- [How it fits together](docs/ARCHITECTURE-64BIT.md), [security](docs/SECURITY-ISOLATION.md) and [tests](docs/TESTING-AND-BENCH.md)
- [Why the game was built this way](docs/design-decisions/README.md)

Run `npm test` before you send a change. The tests need no game files and no server.

## Third-party licenses and notices

- [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) lists the third-party components used by this repository and the game client, with their copyrights, licenses and modification notices.
- [COPYING.LGPLv2.1](COPYING.LGPLv2.1) contains the full verbatim GNU Lesser General Public License v2.1 text applicable to FFmpeg.
- `runtime/LICENSE` contains the bundled Node.js license inside a Windows package made with [PackageClient.ps1](host/PackageClient.ps1).
