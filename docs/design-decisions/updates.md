# Updates: corrections, numbers and findings

[Back to the overview](README.md). This page is updated after each round of work, newest first. Entries in the area files are corrected in place, and the correction is noted here.

**Read every frame time with its setup.** Unless a line says otherwise, frame times on this page and in the audit come from our **test browser**: no window, forced onto the Vulkan graphics path, no display scaling, low priority, and next to other jobs on a shared computer. That is not desktop Chrome. "Before and after" in the same setup is still useful. The first frame rates from desktop Chrome are [below](#first-frame-rates-in-desktop-chrome); they are for the original files, not for HD.

**HD figures of 22 and 23 December from our logged-in tests are being taken again.** The HD folder of those tests lacked 15,504 of 29,801 fixed models and 5,758 of 6,770 models of people and creatures. With all of them, loading takes as long or longer and needs more memory. The affected figures carry a note. For older HD figures from other test folders this has not been checked. Figures for the original files are not affected.

## 23 December 2026

**Nothing in this section is in the published source yet,** unless a line says so. It describes test builds and tests outside the game. Each part says how we know:

- **Seen in the game:** measured or watched while the real client ran.
- **Outside the game:** measured or drawn with a separate test program.
- **Read in code:** follows from the source or from counting files. Nobody has watched it happen.

### First frame rates in desktop Chrome

Seen in the game, on a Mac with an M6 chip and 16 GB of memory, at 1920 x 1080, on Tatooine. **These runs used the original files, not HD.** One run each.

| Place | Frames a second | Typical frame | Slowest 1 % | Work of the game per frame |
| --- | ---: | ---: | ---: | ---: |
| Desert, standing | 60 | 16.5 ms | 19.4 ms | 4.4 ms |
| Town, standing | 60 | 16.7 ms | 18.3 ms | 3.9 ms |
| Town, map open | 60 | 16.6 ms | 18.9 ms | 4.2 ms |
| Walk of 1.8 km into town, 10.5 minutes | 60 | 16.6 ms | 20.0 ms | about 4 ms |

- 60 is the rate of the screen. The client now waits for the screen once per frame, so it cannot go higher there.
- **Pauses:** on the walk, 12 frames took longer than 0.1 s, the longest 0.5 s. Every one came together with file reads.
- A longer run with the build before it lasted 41.5 minutes: 16.7 ms typical, 19.7 ms for the slowest 1 %, and 77 frames over 0.1 s, again all with file reads. The longest took 3.3 s.
- In both long runs the files came over the local network from another computer. The length of the pauses therefore says little about a normal installation.
- **Not measured:** HD, 4K, other planets, crowds and fights.

**HD figures from the current measuring build must be taken again.** They were measured without part of the HD models and are being measured again. Players with all packs draw more triangles and need more memory.

| Mos Eisley street, 1920 x 1080, test browser, RTX 4080 | Typical frame | Slowest 1 % | Work of the game |
| --- | ---: | ---: | ---: |
| Standing | 16.6 ms | 22.4 ms | 6.8 ms |
| Running | 16.7 ms | 30.4 ms | 16.3 ms |
| Turning | 16.6 ms | 24.4 ms | 9.1 ms |

By our own rules for a valid measurement, none of these three rows counts yet.

### Memory on the graphics card with all HD packs

**Calculated, not measured.** Mos Eisley at 3840 x 2160, all 35 packs, for the game alone. The desktop and other programs come on top.

| Moment | Card memory |
| --- | ---: |
| Just after entering | 7.2 to 7.7 GiB |
| After several minutes of walking | 8.1 to 9.4 GiB, a rough estimate; the upper value includes a reserve |

- The basis is an older start without part of the HD models, plus the missing textures and models counted from the files.
- One start with all packs was stopped while still loading. It had reached 7.2 GiB by then, which fits the calculation.
- It replaces the 6.9 GiB these pages named before. By this calculation a card with 8 GB is not enough for HD in Mos Eisley at 4K.

### One large buffer is slow on Apple graphics

Sending many small pieces of geometry into one large shared buffer is a common way to save time. On Apple graphics it does the opposite. Outside the game, on a page of our own, time per frame:

| Pieces per frame | Separate buffers | Large buffer for points | Large buffer for indices |
| --- | ---: | ---: | ---: |
| 50 | 0.6 ms | 30.4 ms | 134.6 ms |
| 200 | 1.1 ms | 121.2 ms | 538.8 ms |
| 1,000 | 3.4 ms | 614.4 ms | 2,709.4 ms |

- At 200 pieces that is 110 and 490 times slower (M6, desktop Chrome, buffers of 16 MB). On an RTX 4080 it was 1.4 and 2.0 times slower.
- The cost per piece is constant and shrinks with a smaller buffer. That fits a copy of the whole buffer for every piece. This cause is inferred.
- Seen in the game on the same Mac: 24 frames a second with the large buffer and 60 without it. With the map open it was 4.
- **It is now off by default on every system.** We never measured a gain from it anywhere.

### Pauses while loading

We took the 79 pauses from the long Mac run and replayed their file reads with different loading methods. **This is a replay outside the game.** Number and size of the files are real; which files they were is drawn at random by kind. The new methods are switched off and have not run in the game.

Each cell shows how many of the 79 pauses still last longer than 0.1 s, then the time of all pauses together. The columns stand for how long one file request takes.

| Loading method | 1 ms per request | 20 ms | 110 ms |
| --- | ---: | ---: | ---: |
| Before | 4, 2.5 s | 56, 20.7 s | 79, 102.0 s |
| Urgent files overtake the queue | 3, 2.0 s | 42, 15.5 s | 79, 75.7 s |
| Also small files kept in memory | 0, 1.0 s | 23, 7.2 s | 73, 35.9 s |
| Also animations and sounds fetched ahead | 0, 0.7 s | 16, 5.0 s | 47, 24.3 s |

- On a fast connection all pauses fall below 0.1 s in the replay. On a slow one many remain.
- The last row assumes that the game knows each kind of character 10 seconds before it is needed. At 20 and 110 ms the gain for sounds is not included.

### Shadows

Sun shadows can now be drawn on the graphics card, also for people, clothes, weapons, leaves and fences. **All of it is still switched off.** We have only looked at still test pictures drawn without a graphics card, with flat ground and people standing still. Movement has not been looked at, and the cost has not been measured. The published source still uses the older shadow map.

| What was wrong in the test pictures | Cause | State |
| --- | --- | --- |
| A dark ring on sunlit ground, and a comb of dark bands | The short ray that darkens the place where two things touch took only eight steps | Gone in the test pictures |
| Bands at house corners | The same ray, not the shadow map | Gone; the ray now searches for the exact point of contact |
| Dark hairs beside a boot | The ray passed behind the boot and counted it as a hit | Gone, at a price: on the lower rail of a fence, about 4 in 10 of the 1,070 points that became lighter really are in shade |
| Hard, stepped edges | Too few samples | Softer, with 25 samples instead of 9 |

How fine the shadow map should be is an open choice:

| Map size | One point covers | Thin fence rails kept | Person with a rifle kept | Card memory | Added card time, estimate |
| --- | ---: | ---: | ---: | ---: | --- |
| 1,024 | 4.7 cm | 72 % | 92 % | 4 MB | the basis |
| 2,048 | 2.3 cm | 91 % | 95 % | 16 MB | 0.1 to 0.2 ms |
| 4,096 | 1.2 cm | 98 % | 99 % | 64 MB | 0.3 to 0.8 ms |

With the switches off, 28 test pictures from before and after the change are equal in every pixel.

### Auto-aim, and the figure with its arms out

**The Y key.** In the original key settings Y carries the command `toggleSafety`. The original developers renamed that command, and the game translates the old name into `toggleAutoAim` when it loads the keys. So Y switches auto-aim on and off, as in the native client. Switching it also stops the repeated attack. This is in the published source. (Read in code and key files.)

**The figure with its arms out.** Under fire, a running character can stand with its arms spread for a moment. We have an explanation from the code and from a video. **It has not been proven by a test yet.**

1. With auto-aim off or no valid target, the character switches back and forth between its fighting and its normal state while it runs.
2. At each switch the new movement blends in from an animation that has no pose yet. For a moment the bare skeleton shows, and its resting pose has the arms out.
3. With auto-aim on and a valid target, the character should stay in the fighting state, so the fault should not appear.

The original code reads the same. A repair is prepared and switched off. A test that counts the switches and checks the pose is still to be run.

### Helper threads

Helper threads would let the game use more processor cores for one frame. A small pool of them is written, with none started by default. **No part of the game uses it yet, so we claim no gain in speed.**

| | |
| --- | --- |
| Shown outside the game | About 38 million small jobs without a wrong result. Sharing work, waiting, waking, errors inside a job and the loss of a helper all behaved. An independent check found six faults, which are reported as repaired |
| Checks of the tests | 20 of 22 faults planted by the independent check could be run, and all 20 were caught |
| Not shown | Anything in the game, other kinds of processor in a browser, the order when the program ends, any saving per frame. The latest run of the browser test is not complete yet |

The order stays the same: remove unneeded work first. Helpers follow only if one part of a frame still takes 1 ms or more after that. A separate drawing thread comes last.

### How complete the HD files are

Counted in our test folders. **None of this is in the published packs.** They will be replaced once everything is covered.

| Kind | Needed | HD version exists | Passed an older check | Found faulty |
| --- | ---: | ---: | ---: | ---: |
| Models, finest level | 15,872 | 67 % | 1,303 | 1,448 |
| Models, simpler levels | 36,984 | 69 % | not listed | not listed |
| Materials | 16,616 | 27 % | not listed | not listed |
| Colour textures of models | 11,853 | 98 % | 4,895 | 6,729 |
| Relief textures | 3,150 | about 100 % | 2,897 | 247 |
| Shine textures | 2,852 | 98 % | 1,530 | 1,262 |
| Ground and plant textures | 1,614 | 99 % | 642 | 963 |
| Effect textures | 625 | 34 % | not listed | not listed |
| Sky textures | 526 | 45 % | not listed | not listed |
| Interface pictures | 719 | 3 % | not listed | not listed |

- **No file has passed everything we ask for:** the current check, a look by a person, and being seen in the game. That count is 0 for every kind.
- **Models:** the main fault is that corners slid along the surface, by up to 32 cm, when a model was refined, while the picture on it stayed in place.
- **Faces and bodies:** 3,620 models were repaired in the test folders (counted, not seen in the game):

| Fault | Before | After |
| --- | ---: | ---: |
| Missing slider shapes | 17 | 0 |
| Torn seams | 43 | 4 |
| Folded triangles | 52,391 | 33,230 |
| Points more than 1 mm off, of 9.0 million | 525,349 | 370,843 |
| Finest models with dark faces | 101 | 26 |

- Still open: in 87 slider shapes of the finest models, and 982 of the simpler ones, 1 point in 100 is more than 5 mm off.
- **Possible gap at a distance:** 2,003 of 6,917 HD parts for people name a bone that a simpler skeleton lacks. By the code, such a part is not drawn at all from afar. Not seen in the game.

### Corrections

| What these pages said | What is right | How we know | Entry |
| --- | --- | --- | --- |
| The ground layers are never drawn another way | Allowed if the picture is proven equal or better. Grounds, masks, colours, order and blending stay | Decision by Akilleez | [MAT-02](materials-and-rendering.md#mat-02), [KEEP-56](feel-and-preservation.md#keep-56), [GEO-20](world.md#geo-20), [design guide](design-guide.md#what-may-never-change) |
| The game waits 23.6 ms per frame for the card and the page | 14.4 to 15.5 ms on a quiet computer | Test browser | [PORT-01](browser-port-and-network.md#port-01) |
| Native shows bushes to 1,024 m | That value comes from a community settings file. The original allowed 128 m | Read in code | [GEO-46](world.md#geo-46) |
| Native HD has 9 % fog and 18 % sky light | 85 % and 1 %, as in the browser | Read in both settings files | [MAT-102](materials-and-rendering.md#mat-102), [MAT-103](materials-and-rendering.md#mat-103) |
| Triangles are not the limit | True at Rori only. Mos Eisley has up to 7.06 million in range | Counted | [GEO-84](world.md#geo-84) |
| Spreading new ground over several frames brings a lot | Adding it took 40 to 60 ms in 24 s of running | Test browser | [GEO-13](world.md#geo-13) |
| The loading screen stops after five detail steps | It waits for all of about 51,000 pieces | Counted | [GEO-15](world.md#geo-15) |
| Mouse smoothing has a factor of 3.5 | 0, 7 or 10, depending on pointer and settings. Above 60 frames a second part of a short movement is lost | Counted and simulated | [KEEP-12](feel-and-preservation.md#keep-12) |
| Damage text follows time | Its duration does, its rise does not | Simulated | [KEEP-73](feel-and-preservation.md#keep-73) |
| Old shaders are translated with their limits | One limit is missing, for constants | Counted | [MAT-15](materials-and-rendering.md#mat-15) |
| Contact shading reads 34 times per pixel | The colour step adds at least 24 more | Counted | [MAT-138](materials-and-rendering.md#mat-138) |
| Noise in the last step would cure bands in the sky | It is there already. The picture was rounded before it | Counted | [MAT-106](materials-and-rendering.md#mat-106) |
| Less banding needs a 16-bit picture | 10 bits per colour fit better, because the highlight curve stays | Test build, off | [MAT-68](materials-and-rendering.md#mat-68) |
| It is unknown what a zero-length direction gives | 0 | Reference behaviour | [PORT-148](browser-port-and-network.md#port-148) |
| Closing the tab loses nothing | Late settings and chat can be lost | Read in code | [PORT-162](browser-port-and-network.md#port-162) |
| Loading the program earlier shortens the start | By about 0.1 s only | Outside the game | [PORT-105](browser-port-and-network.md#port-105) |
| The relay grants 4 MiB of receive space | Only where the system allows it | Read in code | [PORT-110](browser-port-and-network.md#port-110) |
| Resuming a broken connection is done | Ports and packets were not kept. A repair exists | Outside the game | [PORT-111](browser-port-and-network.md#port-111) |
| Options are saved when their pages close | Also at every press of Escape | Counted | [LOAD-67](loading-and-memory.md#load-67) |
| Stronger compiler settings might help | No steady gain | Outside the game, not in a browser | [PORT-53](browser-port-and-network.md#port-53) |
| Objects should unload far away | The simple repair would break houses | Read in code | [CORE-123](engine-core.md#core-123) |

Two claims from our working notes are also refuted. 173 shader files are **not** rejected: 18 shaders are affected, and one of them is not drawn. And a hidden tab does **not** end after 46 or 90 seconds as a rule: how long the server waits depends on its settings, and Chrome freezes a hidden tab only under Energy Saver, when the tab is silent and busy for more than five minutes.

## 22 December 2026, round 5

- **HD work that does not reach the game:** 18,468 material maps (21.0 GB) are read by nothing, and 8,627 distance models are named by no game file. Both look like missing connections. [Details, numbers and open questions](unused-hd-work.md)
- **All studies in one place:** the limits of 2003 against today, and what we learned from three.js, Babylon.js, PlayCanvas, Colyseus, Unity and Godot, noclip.website, Cesium, Filament and McMaster-Carr. [Then and now](then-and-now.md)
- **Ground layers, changed decision:** another way of drawing them is allowed if the picture is proven equal or better. Older notes on these pages that say the layers are never regrouped are out of date. [Details](then-and-now.md#the-ground-and-its-layers)
- **Correction:** the one-pass test differed in 0.3% of the pixels at Rori only. On one Endor view it was 3.4%.
- The other results of this round are being checked independently and will follow.

## 22 December 2026, round 4

### HD loading

Time from entering with a character until the world is shown. HD edition, Mos Eisley, local test server, test browser at 1920 x 1080. **Times and memory were measured without part of the HD models and are being measured again.** That the new loader roughly halved the time holds for that set of files.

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

The world appears with the original buildings, plants and ground, which HD then replaces, nearest first. It is not finished and not in the published source. **All times and frame counts in this part were measured without part of the HD models and are being measured again.** The first two runs showed the world after 27.2 and 36.0 s. One then stopped with a memory error; a fault in the ground exchange that can cause this is fixed. The other was ended by a test safeguard, because another program had filled the graphics card. With the fix, two more runs went through: everything was HD after about 65 s, what the player sees after about 30 s. The gain is still missing: the world appeared after 36.3 and 26.0 s, because the load screen stayed up for 16 to 24 s with nothing left to load. In the first seconds 41 and 46 frames took longer than 33 ms. The long wait came from the ground: HD asks for about 51,000 pieces of ground, the original for about 2,100, and every request searched the whole waiting list. With a direct lookup the world appeared after 19.3 s, and after 28.7 s in a normal HD start; everything was HD about 29 s later. Still open: about 9 s of ground building behind the load screen, and hitches while objects are exchanged (271 frames over 33 ms after entering, 30 in the normal HD start).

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
- **Small plants** reach 192 m instead of 64 m. 1,024 m stays the target. [Later: 1,024 m is a goal for HD, not a value of the original.] [GEO-46](world.md#geo-46)

### Not done

- Showing the picture directly: no valid timing yet. [PORT-01](browser-port-and-network.md#port-01)
- The ground in one pass: not adopted. The layers are not regrouped. [Later: allowed if the picture is proven equal or better.] [MAT-02](materials-and-rendering.md#mat-02)
- Water may be updated less often, but the rate has not been lowered. [MAT-69](materials-and-rendering.md#mat-69)
- Switching between the original look and HD while playing exists only in test builds.

### What copying the picture back costs

Two figures are quoted, and they measure different things:

| Figure | What it is | Setup |
| --- | --- | --- |
| About 24 ms | Time the game thread waits per frame: 12.3 ms for the copy and 11.3 ms for error checks, 23.6 ms together | Rori standing, 3120 x 1755, test browser, one run on a busy computer |
| About 6 ms | Time the graphics card itself needs for the copy | Measured with the card's own timer at full speed |

[Later: on a quiet computer the game thread waited 14.4 to 15.5 ms, not 24.]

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
