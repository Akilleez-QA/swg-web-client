# Updates: corrections, numbers and findings

[Back to the overview](README.md). This page is updated after each round of work, newest first. Entries in the area files are corrected in place, and the correction is noted here.

**Read every frame time with its setup.** Unless a line says otherwise, frame times on this page and in the audit come from our **test browser**: no window, forced onto the Vulkan graphics path, no display scaling, low priority, and next to other jobs on a shared computer. That is not desktop Chrome. "Before and after" in the same setup is still useful. The frame rate a player gets has not been measured yet.

## 22 December 2026, round 5 (in progress)

- **HD work that does not reach the game:** 18,468 material maps (21.0 GB) are read by nothing, and 8,627 distance models are named by no game file. Both look like missing connections. [Details, numbers and open questions](unused-hd-work.md)
- **All studies in one place:** the limits of 2003 against today, and what we learned from three.js, Babylon.js, PlayCanvas, Colyseus, Unity and Godot, noclip.website, Cesium, Filament and McMaster-Carr. [Then and now](then-and-now.md)
- **Ground layers, changed decision:** another way of drawing them is allowed if the picture is proven equal or better. Older notes on these pages that say the layers are never regrouped are out of date. [Details](then-and-now.md#the-ground-and-its-layers)
- **Correction:** the one-pass test differed in 0.3% of the pixels at Rori only. On one Endor view it was 3.4%.
- The other results of this round are being checked independently and will follow.

## 22 December 2026, round 4

### HD loading

Time from entering with a character until the world is shown. HD edition, Mos Eisley, local test server, test browser at 1920 x 1080.

| Version | Load | Peak browser memory |
| --- | --- | --- |
| Before | 48.0 s | 2.44 GiB |
| Several requests at once, small packs kept in memory | 44.0 and 43.5 s | 3.98 and 3.80 GiB |
| Also all files of a model requested together | 25.8, 24.2 and 32.3 s | 3.71, 4.08 and 3.68 GiB |

- The first step is in the source and always on. The second is on by default since these runs and can be switched off: `asynchronousLoaderNamedFiles`, `asynchronousLoaderUnpack` and `prefetchFiles` under `[SharedFile]`. With the original files and the second step on, one run showed the world after 6.5 s; there is no matching run without it yet. LOAD-19, LOAD-22, PORT-60
- **Memory:** much of the difference in the table comes from the test tool, which keeps copies of what each thread loads. Without the tool, reading 1.8 GB on an empty page took about 350 to 450 MB more with several requests at once. The game's own memory did not change.
- **Correction:** keeping small packs whole was expected to save 2 to 3 seconds by itself. It saved nothing we could measure.
- Frame rates are not compared: the character took a different way in each run.
- Not measured: Windows, 3840 x 2160, changing planet.
- **Ground requests** are found directly instead of by searching the whole list. In the published source for every start, not only for HD first shown with the original files. Not yet run in the game by itself. [GEO-11](world.md#geo-11)
- **HD download:** all 35 files are online, 62.1 GB. One of them (248 MB) was fetched from GitHub with the client's own code, checked and built in 51 s. The complete download has not been run.

### Entering with the original files first, HD after (in progress)

The world appears with the original buildings, plants and ground, which HD then replaces, nearest first. It is not finished and not in the published source. The first two runs showed the world after 27.2 and 36.0 s. One then stopped with a memory error; a fault in the ground exchange that can cause this is fixed. The other was ended by a test safeguard, because another program had filled the graphics card. With the fix, two more runs went through: everything was HD after about 65 s, what the player sees after about 30 s. The gain is still missing: the world appeared after 36.3 and 26.0 s, because the load screen stayed up for 16 to 24 s with nothing left to load. In the first seconds 41 and 46 frames took longer than 33 ms. The long wait came from the ground: HD asks for about 51,000 pieces of ground, the original for about 2,100, and every request searched the whole waiting list. With a direct lookup the world appeared after 19.3 s, and after 28.7 s in a normal HD start; everything was HD about 29 s later. Still open: about 9 s of ground building behind the load screen, and hitches while objects are exchanged (271 frames over 33 ms after entering, 30 in the normal HD start).

### One client

This repository now holds only the original game client and the gateway that serves it. The older JavaScript client is gone, with three.js. PORT-166

### Done since round 3

- **Visibility:** dPVS is replaced by our own code. In 588 computed and 107 recorded views no visible object was missing. [GEO-65](world.md#geo-65), [CORE-139](engine-core.md#core-139)
- **Repeated graphics calls** are skipped in the published source. [PORT-07](browser-port-and-network.md#port-07)
- **Sun shadow:** the map is filled faster, 7.2 and 7.5 ms less per frame standing in Mos Eisley, and 6.2 and 9.1 ms less running (two comparisons, test browser). [CORE-132](engine-core.md#core-132)
- **Music too fast:** the cause is fixed in the source. Not yet confirmed by ear. [PORT-97](browser-port-and-network.md#port-97)
- **Network:** the connection is kept alive while a world loads, and a closed tab says goodbye to the server. [LOAD-64](loading-and-memory.md#load-64), [PORT-111](browser-port-and-network.md#port-111)
- **Start:** one sign-in on the start page, and the keyboard layout is read from the browser. [PORT-107](browser-port-and-network.md#port-107)
- **Graphics options:** saved settings win, options without effect are hidden, presets leave the distances alone, and "Defaults" uses our HD values. HD files can be downloaded there and are used from the next start. [UIFX-155](interface-sound-input.md#uifx-155), [UIFX-106](interface-sound-input.md#uifx-106), [UIFX-100](interface-sound-input.md#uifx-100), [UIFX-156](interface-sound-input.md#uifx-156)
- **Picture size:** the game draws at the window's real pixels, and the interface follows the screen height. [PORT-104](browser-port-and-network.md#port-104), [UIFX-154](interface-sound-input.md#uifx-154)
- **Small plants** reach 192 m instead of 64 m. 1,024 m stays the target. [GEO-46](world.md#geo-46)

### Not done

- Showing the picture directly: no valid timing yet. [PORT-01](browser-port-and-network.md#port-01)
- The ground in one pass: not adopted. The layers are not regrouped. [MAT-02](materials-and-rendering.md#mat-02)
- Water may be updated less often, but the rate has not been lowered. [MAT-69](materials-and-rendering.md#mat-69)
- Switching between the original look and HD while playing exists only in test builds.

### What copying the picture back costs

Two figures are quoted, and they measure different things:

| Figure | What it is | Setup |
| --- | --- | --- |
| About 24 ms | Time the game thread waits per frame: 12.3 ms for the copy and 11.3 ms for error checks, 23.6 ms together | Rori standing, 3120 x 1755, test browser, one run on a busy computer |
| About 6 ms | Time the graphics card itself needs for the copy | Measured with the card's own timer at full speed |

So the 24 ms are not all copying. Neither figure is a promised gain.

### Documentation

All seven areas were checked against the source. Entries that changed carry an "Update" line, and the [overview](README.md) shows which questions are answered and what is done.

## 22 December 2026, round 3

### Status

- Two builds from tonight passed their test groups and the parity check: 176 open parity items, 139 of them visible to players, none added. One more visible gap, the small-plant distance, is known but not yet counted there. Neither build is a download yet.
- **First desktop play test:** Akilleez played one of tonight's builds in desktop Chrome. It felt much faster, but the music played in fast forward and the character seemed to sprint. That is a bug, so the impression does not count as a speed result. No frame times were recorded.
- **Music too fast (open):** Chrome gives its sound thread no usable timer. The game then decides the sound device has stalled and plays the music forward itself, on top of normal playback. Found by reading the code and checking Chrome's sound thread; the fix and its test are in progress. [Later: fixed in the source, not yet confirmed by ear. See round 4.]
- **Movement too fast (open):** cause not known yet. The game clock and the walking speed are being measured against real time. [Later: with the same frame times the native and the browser code move the character identically, and a frame of 0.65 s moves it 3.65 m at most. No fault was found there; not checked in play.]
- A frame recorder for normal play is on this branch: add `?perf=1` to the page address. With current builds it records how smoothly the page updates, not the game's own frame rate.

### New findings (test browser)

- 81% of the graphics calls in a recorded frame were redundant. Removing them left every pixel identical. Patches cut the calls from about 270,000 to 59,000 a frame. They are not in either build, because their picture check in the real game is not finished. [Later: the patches are in the published source. The count for a running frame is 61,329, see round 2. A finished picture check is not on record.]
- Copying the finished picture back costs about 24 ms a frame. [Later: about half of this is waiting for error checks. See round 4.]

## 22 December 2026, round 2

### Status

- The seven-area reading pass is finished: 1,054 decisions.
- A new test build passed its test groups and the parity check: 176 open parity items, 139 of them visible to players, 7 closed and none added. It has not been played in a browser yet and is not a download.

### Corrections

| Earlier statement | Correct now | Entry |
| --- | --- | --- |
| Frame times were given as if they applied to a player's Chrome | They describe the test browser only. Some gains may be smaller, or missing, on Chrome's default graphics path | all timings |
| Native also stops small plants at 64 m | The installed HD game should show them to 1,024 m, because its older program lacks the newer limit. The browser stops at 64 m. This is a real gap, found by reading and not yet seen in the game [Later: the browser now goes to 192 m.] | [GEO-46](world.md#geo-46) |
| Shadows end at 128 m | The installed HD game and the browser are both set to 512 m for full shadows and 256 m for simple ones [Later: the shipped browser settings now use simple shadows and a sun shadow map instead, see [MAT-54](materials-and-rendering.md#mat-54).] | [GEO-93](world.md#geo-93) |
| The "Cinematic" preset lowers every distance | In the browser it raises small plants from 64 to 224 m, and lowers the view from 8,192 to 3,072 m and grass from 288 to 160 m. The shipped menu does not list it [Later: presets no longer change distances in the browser.] | [UIFX-100](interface-sound-input.md#uifx-100) |
| The two interface scale settings conflict | They do not. The size is 2.0 on both, and the scale slider does nothing on either [Later: the browser hides the slider, and the size follows the screen height.] | [UIFX-154](interface-sound-input.md#uifx-154) |
| Background loading makes play smoother | True on Rori, mixed in a city. The change is on hold, see below | [LOAD-21](loading-and-memory.md#load-21) |

### What counts as visual parity

The picture must look at least as good as the original, and better still counts. Something is a gap if it looks worse, looks nothing like it did, is missing, or behaves differently. Behaviour stays the same as native.

### New findings

- **Two looks in one client.** The "Next-Gen Preset" list in the game's menu shows and saves a choice, but has no effect on the picture in the browser. The choice between the original and the HD edition is made before the game starts. [Later: the list is hidden in the browser.] [UIFX-156](interface-sound-input.md#uifx-156)
- **Design guide, first draft.** The [design guide](design-guide.md) gives the rules, values and steps for building a missing window or effect in the HD look, and the smallest set of changes for a switch while playing. It comes from reading files, not from a running game.
- **The HD look has no interface art of its own.** None of its 28 archives holds a layout, a font or an interface picture. HD windows are the classic ones at twice the size, so letters look soft at 4K. [UIFX-16](interface-sound-input.md#uifx-16)
- **Interface scale at 1080p.** At the HD scale of 2.0, 39 of 164 resizable pages open larger than a 1920 x 1080 screen. [Later: the size now follows the screen height, 1.0 at 1080p.] [UIFX-154](interface-sound-input.md#uifx-154)
- **Ground borders.** The original developers wrote a softer blend between ground types and left it switched off because it needed more blending. [GEO-143](world.md#geo-143)
- **Animations.** Every second stored joint rotation is dropped when an animation loads. [GEO-159](world.md#geo-159)
- **Identical objects.** On Rori, 747 solid plant and object draws per frame use only 18 combinations of model and material. Grouping neighbours would need about 80 draws, or 18 if they were sorted (estimates). [GEO-80](world.md#geo-80), [PORT-44](browser-port-and-network.md#port-44)

### Numbers: Rori, standing, 4K, test browser

| Measure | Before | After | Status |
| --- | --- | --- | --- |
| Graphics calls per frame, with repeated calls skipped | 272,761 | 61,329 | Counted. Picture check not passed yet [Later: in the published source.] |
| Game thread per frame, same change | 104.8 ms | 70.2 ms | Measured, three paired runs |
| Browser graphics process per frame, same change | 46.1 ms | 40.3 ms | Measured, medians. The three patched runs ranged from 37.8 to 43.8 ms |
| Ground drawn in one pass, draws per frame | 4,068 | 2,647 | Counted. 0.3% of pixels differ, by 3 of 255 at most |
| Ground drawn in one pass, graphics card time | 10.35 ms | 9.85 ms | Measured, too small to call a gain [Later: not adopted.] |

About 21.6 ms of the graphics process's 40.3 ms is unexplained. Copying the finished picture back is one suspect. [PORT-01](browser-port-and-network.md#port-01)

### Estimated path to 30 frames per second, test browser

Each row includes the rows above it. The savings overlap, so treat the later rows as the hopeful case. 30 frames per second needs both columns under 33 ms.

| After this step | Game thread | Graphics process |
| --- | --- | --- |
| Repeated calls skipped | 70.2 ms, measured | 40.3 ms, measured |
| Picture shown directly | 70.2 ms | unknown |
| Drawing moved to its own thread | about 59 ms | 40.3 ms |
| Ground kept on the card, one pass per tile | about 36 ms | about 33 ms |
| Identical objects drawn together | about 32 ms | about 30 ms |
| Grass movement on the card | about 26 ms | about 30 ms |

45 frames per second has not been shown to be reachable. [Later: one pass per tile was not adopted, so the fourth row no longer holds as written.]

### Numbers: walking through a city (Restuss), one run each, test browser

| Background loading | Before | After |
| --- | --- | --- |
| Longest frame while moving | 1,798 ms | 842 ms |
| Unpacking on the game thread while moving | 2,330 ms | 264 ms |
| Time until the scene is ready | 41.6 s | 55.9 s |

26 of 69 models also finished more than 100 ms later. The test used an older build with a weaker file cache, and all file reads were slower in the second run, so this is not yet a fair comparison. Three alternating pairs will follow. [LOAD-21](loading-and-memory.md#load-21)

### In progress

- Measuring each difference between the test browser and desktop Chrome, starting with the graphics path.
- An opt-in frame recorder for normal play that stays on the player's own computer. [Later: it is there, see round 3.]
