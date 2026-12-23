# Then and now: the 2003 trade-offs, and what we learned from others

[Back to the overview](README.md) · [Updates](updates.md) · [HD work that does not reach the game](unused-hd-work.md)

This page brings together two things: why the original game was built the way it was and whether those reasons still hold, and what we learned from studying other engines, old game ports and very fast websites. 22 December 2026, corrected on 23 December.

**In short**

- **Most limits of 2003 are gone.** Memory, card programs, screen size and processor cores no longer force the old choices.
- **One limit came back in a new form.** In 2003 every drawing call was expensive because processors were slow. In a browser it is expensive again, because each call is checked and handed to another process.
- **No engine we studied has a trick that makes the game fast in one step.** They all point to the same rule: do not decide, send or ask again for something that has not changed.
- **The look and feel stay.** We change how the work is done. Where something looks different, Akilleez decides.

**The yardstick:** worse than the original is not parity. Equal is parity. Better is parity too.

**How far to trust this:** *measured* means timed, usually once, in our test browser and not in desktop Chrome. *Counted* means counted in files or code. *Stated* means the makers said it. *Estimate* means our own calculation. The strongest claims are being checked independently now, so some may still change.

**On this page:** [Then and today](#then-and-today) · [Trade-offs one by one](#trade-offs-one-by-one) · [What the studies taught us](#what-the-studies-taught-us) · [Multithreading](#multithreading) · [Where this leaves 60 frames a second](#where-this-leaves-60-frames-a-second) · [What we do with it](#what-we-do-with-it) · [What we do not know](#what-we-do-not-know) · [Sources](#sources)

## Then and today

| Limit | Then | Today, on a computer | Today, in a browser |
| --- | --- | --- | --- |
| Work per pixel | 64 arithmetic and 32 texture steps in one card program | Gone | Gone |
| Pictures read by one program | 16 allowed, the original uses 8 at most | More | 16 are guaranteed. This matters if all ground layers go into one pass |
| Card memory | 32 MB minimum; relief from 40 MB, glow and shiny ground from 100 MB | 8 to 16 GB | A page cannot ask how much there is. HD in Mos Eisley needs about 7.2 to 7.7 GiB just after entering at 4K (calculated, not measured) |
| Main memory | 512 MB minimum in the setup program | 16 GB and more | 16 GB at most for the game |
| Processor | One core, 900 MHz minimum | Many fast cores | Many cores, but most of the game still runs on one thread |
| Drawing calls | A typical frame had 315 | Cheap | Dear again. A frame at Rori has about 4,060 |
| Disk | About 10 ms to reach a file | Almost nothing | Files must be fetched, unpacked and sent to the card, with waiting between threads |
| Screen | 1024 x 768 | 3840 x 2160 | The same. Sizes counted in pixels are too small now |
| Frame rate | Capped at 60; some code reckons with 15 | 60 to 240 | Follows the screen |
| Network | Modem, about 4 KB a second up | Gone | Gone, but the server still expects the old rhythm |
| Card programs | Shipped ready to run | The driver finishes them | They must be built on the player's computer, which causes pauses |

The 315 calls come from a talk by the original technical director in March 2004. About 50 of them were ground; at Rori we draw 2,466 ground pieces. HD draws ground out to 8 km instead of 2, in more detail and at another place, so this is not a like-for-like comparison. Counted as the 2004 talk counts, in groups with the same settings, ours would be 962 against 50.

## Trade-offs one by one

### The ground and its layers

- **Then:** at launch, up to four kinds of ground were blended in **one** pass. Later the ground got relief and shine. One program could no longer hold it all: the version for three grounds already used 62 of 64 steps. So the shiny ground was split into one pass per layer. (Counted. The reason fits the numbers, but nobody wrote it down.)
- **Today:** the step limit is gone.
- **What it costs:** the ground is the largest single cost at Rori, 26.5 ms of the main thread per frame.
- **What must stay:** the layers, their order and their blending. They are the art.
- **What we do:** the way they are drawn is open again. Akilleez accepts another way if the picture is proven equal or better. One pass is a return to the launch design, not a break with it.
- **Known difference so far:** one pass changed 0.3 % of the pixels at Rori, but 3.4 % at one place on Endor, and 1.75 % at one on Naboo, by 3 to 4 steps of 255 at most. That has to be explained or removed first.

### Sending the ground again every frame

- **Then:** a small shared buffer of 256 KB to 1 MB, because card memory was scarce.
- **Today:** we copy 18.7 MB of ground per frame at Rori. (Counted)
- **What we do:** keep the ground on the card. Estimated saving: 13 to 17 ms standing, 7 to 11 ms running. Fast turning needs its own test, because an earlier version made it slower.

### How much detail, and how far

- **Then:** the original built about 2,000 pieces of ground when entering a world. Bushes ended at 64 m by default and at 128 m at most.
- **Today:** HD builds about 51,000 pieces, and the loading screen waits for them, about 9 seconds. Measured without part of the HD models; being measured again.
- **The trade-off now:** not memory but order. Today the ground is as good as the original everywhere only after 34 to 97 % of the work, depending on the frame rate. Building that version first needs about 2,100 to 6,400 pieces (simulated). The rest can sharpen around the player. It only helps if the loading screen also ends earlier, and the ground near the player has to be final by then. Entering earlier is Akilleez's choice.

### Characters

- **Then:** bodies were bent on the processor, and only the nearest few got full quality, because cards could hold few bones.
- **Today:** cards can hold hundreds.
- **What we do:** draw small people down to the original's smallest size, use better joints for everybody, and make each character cheaper. A real crowd has not been measured yet.

### Shadows

- **Then:** simple blobs, and outlines worked out on the processor.
- **Today:** the HD client has sun shadows, but still fills them on the processor, up to 16 ms per frame in towns.
- **What we do:** draw them on the card, estimated 5 to 9 ms less in towns. Then keep the part for things that stand still and redraw only what moves. That makes sun shadows for characters affordable.
- **State on 23 December:** drawing them on the card works in test pictures, with shadows for people and leaves too. All of it is still switched off, and its cost has not been measured. [Details](updates.md#shadows)

### Loading

- **Then:** disks were slow and memory small, so files were read late and thrown away early. The technical director said in 2004 that loading in the background came late, and that players cannot tell a late object from a late server message.
- **Today:** one thread unpacks all HD files. For about 20 seconds of an HD start, everything else waits for it. Measured without part of the HD models; being measured again.
- **What we do:** unpack on three threads, start fetching at the login screen, load the street before the rooms, and load the nearest things first. Estimate: from 29 to about 17 to 19 seconds. A first estimate of 10 to 14 did not hold up in the independent check, because building the ground becomes the next limit. These estimates rest on starts without part of the HD models and will be made again.
- **While playing:** in long runs on a Mac, every pause over 0.1 seconds came together with file reads. [What we tried against them](updates.md#pauses-while-loading)

### Counting frames instead of time

- **Then:** the game never ran faster than 60, so counting frames was as good as a clock.
- **Today:** we found 36 places that change with the frame rate. Up to 60 nearly all come closer to the original. Above 60, 20 of them go wrong. Examples: loot from a group is looked for during 256 frames, which is 8.5 seconds at 30 frames a second and 1.8 at 144. Damage numbers rise less: 75 points at 60 frames, 31 at 144 (simulated). The game clock falls behind.
- **What we do:** fix these before the game gets much faster. Until then a limit of 60, as in the original, is proposed for new players.

### Interface

- **Then:** one interface dot was one screen dot.
- **Today:** at 4K the interface is enlarged. From reading the code, some places mix up the two sizes, which could make the game look for objects away from the pointer. This needs a check in the game.

### Music and sound

- **Then:** everything was mixed at 22 kHz with 32 voices, because one slow processor did it all.
- **Today:** sound has its own thread. More voices would be easy. The 22 kHz mix stays, because it is how the game sounds.

### Network

- **Then:** messages were joined to save a modem line.
- **Today:** the reason is gone, but the servers expect it. It stays as in the native client.

### World seeds

Terrain, plants and asteroids come from random numbers drawn in a fixed order. This also saved disk space, but it **is** the world now. It never changes.

## What the studies taught us

We read public source code, documentation and talks. No code was copied.

| Study | What we take | What we leave out |
| --- | --- | --- |
| **three.js** | Remember what the card already has, send only changes, draw copies together | Switching to it. Our materials would have to be rebuilt, and it does not solve our two biggest costs |
| **Babylon.js** | Keep unchanged things ready, prepare card programs early *and* draw them once, compare old and new in turns | Lowering quality automatically |
| **PlayCanvas** | Take the list of needed programs from the placed objects, limit picture uploads per frame, refresh far shadows in parts | Its light grid, which drops lamps without notice |
| **Colyseus** | Keep a dropped player's place, count every lost packet, test with a bad line | Its own server protocol. Our server is fixed |
| **Unity, Godot and other large C++ games** | Pause once per frame so the picture can be shown directly, use cheaper graphics calls | Little else. 64-bit memory with threads, the game off the page's thread and our own sound mixer go further than what they publish |
| **noclip.website** and old game ports | Prove the picture: compare shaders and recorded frames before every build | Skipping objects that are not ready yet |
| **Cesium** and map engines | Most important ground first, a fixed amount of work per frame, exact camera positions | Tricks for a round globe, less detail in fog |
| **Filament** | Calm highlights, corner shading without grain, finer colour steps | Its light model, automatic exposure and fog, which would change the look |
| **McMaster-Carr** and **NextFaster** | Do the work before the click, pack small files together, show the important part first | Fetching without a memory limit |

### three.js

Its speed comes from not repeating work. Our port did the opposite at first: 272,761 graphics calls per frame at Rori. Skipping repeats brought that to 61,329, and the main thread from 104.8 to 70.2 ms (measured). Drawing many *different* objects in one call is no quick win for us, because they must share all settings, and we have many materials.

### Babylon.js

Babylon is not an extension of three.js. They are separate engines.

- Preparing a program in the background is only half the cure. The first real draw still costs about 5 ms and up to 15. Our unfinished patch does both halves and cut the waiting at one start from about 1.8 to 0.8 seconds (measured once).
- Fewer draws are not automatically faster. Some of its users got slower with fewer draws, because the data was rewritten every frame.
- Far from the centre of a planet, rounding moves nearby edges by up to about 3 pixels at 4K (calculated). The original does the same sums. Exact sums would cost no time.

### Colyseus

Nothing in it makes a frame faster. The comparison did show a weakness of ours: after a short break between page and gateway, the server may keep sending to an old address and drop the player. A test with our real gateway code confirmed the changed address: after a short break, a player standing still lost 155 of 204 packets, 149 of them after the line was back. That the server then drops the player was only read in the code.

### Unity, Godot and other large C++ games

- We found no published measurement of a separate drawing thread in a comparable game. It moves work instead of removing it, so it comes last.
- Reports that 64-bit memory is much slower very likely do not apply to current Chrome.
- Our tests always opened a fresh browser, so they always measured a first visit. A second start may run better and has to be measured too.

### noclip.website

Its worlds convince because their makers check the picture closely. The same care showed us faults of our own:

- 18 shaders are affected by a mismatch: 17 are drawn in a simpler form, and one is not drawn at all. We first counted 193, because our tool had read an outdated file. So we need checks on our checks, too.
- The original paints lava nearly black in its small sizes, so it calms down in the distance. Three HD textures lost such a fade: both lavas and one sea floor.
- Old cards cut light values at 1. We copied most of these limits, but not all: the sun is brighter than 1 at some hour in 955 of 1,073 weather settings, so clouds and other surfaces can come out differently.

### Cesium

A map engine asks what is most needed *now*. Our ground did not. The new order needs about 2,100 to 6,400 of 51,000 pieces before it looks at least as good as the original everywhere.

### Filament

It helps with a cleaner picture, not with speed. Our corner shading is probably slightly grainy and also darkens lamps and smoke. Smoothing it would cost an estimated 0.2 to 0.4 ms on the card.

### McMaster-Carr and NextFaster

The shop feels instant because the work is done before the click: rest the pointer on a link for a tenth of a second, and the next page is already on its way. For us the "click" is choosing a character. We only saw what the site sends to the browser, not its servers.

- **Done:** 6,130 small shader files travel in 23 blocks, and several files load at once.
- **In progress:** entering with the original pictures while HD arrives.
- **Next:** fetching while the player is still at the login screen.

## Multithreading

- **Then:** home computers had one core. Extra threads were for slow disks, not for speed.
- **Today:** there are many cores, but threads alone would bring Rori only from 70 to about 50 ms (estimate). Removing unneeded work helps far more.
- **Order:** remove work, then stop the pauses for memory cleaning, then add two or three helper threads, and a drawing thread last. That one could delay the controls by up to one frame, so Akilleez decides. By the latest estimate it would gain only about 1 ms at Rori.
- **First of all:** two threads share a list of ground shaders without protection. The original has the same fault. It must be fixed before more threads are added.
- **State on 23 December:** a small pool of helper threads is written and has passed its tests outside the game. No part of the game uses it yet, so there is no gain to report. [Details](updates.md#helper-threads)

## Where this leaves 60 frames a second

A steady 60 needs even the slowest frames within 16.7 ms. The table shows the main thread, typical / slowest 1 %. The first column was measured in the test browser on older builds. The others are calculated from those recordings and could be about 10 % lower or 25 % higher.

| Place | Recorded | All known unneeded work removed | Plus two helper threads |
| --- | ---: | ---: | ---: |
| Mos Eisley, standing | 48 / 60 ms | 10 / 11 ms | 9 / 10 ms |
| Theed, standing | 54 / 135 ms | 10 / 17 ms | 9 / 16 ms |
| Rori, standing | 75 / 90 ms | 21 / 26 ms | 18 / 24 ms |
| Rori, running | 83 / 124 ms | 27 / 40 ms | 24 / 36 ms |

All at 4K, except Rori running, which was recorded at 3120 x 1755.

- **This is the best case.** An independent check rebuilt the sums and got close to them, except Theed's slowest frames: 21 ms instead of 17. It considers these typical times realistic: 9 to 22 ms in towns, 19 to 38 standing at Rori and 27 to 46 running there.
- **Towns** may reach a steady 60 while standing. Theed has no margin.
- **Crowds** probably cannot yet: 50 people would cost about 22 to 28 ms by estimate, more than a whole frame. Nobody has recorded a real crowd.
- **Open country** does not get there with what we know today. Standing at Rori lacks about 7 ms. For running across Rori we know no complete way yet.
- **An open contradiction:** Mos Eisley took 47 ms in the 4K recording, but 8 to 19 ms in newer builds, logged in at 1080p. Size and build explain only part of that. The newer builds ran without part of the HD models, so their figures are being measured again.
- **First figures from desktop Chrome:** a Mac with an M6 chip held 60 frames a second in a desert and a town on Tatooine, with the **original** files at 1920 x 1080. This says nothing yet about HD, 4K or the places in the table. [Numbers](updates.md#first-frame-rates-in-desktop-chrome)
- **More HD:** by an estimate made before all HD models were included, the graphics card may have about 5 ms left after the savings, the main thread has none. New HD detail should therefore cost card time only and add no drawing calls.

## What we do with it

1. **Repair faults first:** colour limits that are missing, lost chat when the tab closes, the pause at each hit, the missing text shadow.
2. **Fix what counts frames,** before the game gets faster.
3. **Remove work:** ground kept on the card, one pass per tile if the picture is proven, resting plants, the picture shown directly.
4. **Start faster:** unpack on several threads, use the login screen, load the nearest things first.
5. **Spend what is saved on HD:** smoother edges, sun shadows for characters, a cleaner picture, and HD work that is finished but [not connected yet](unused-hd-work.md).

Every change goes in alone, behind a switch, with old and new taking turns. "Cannot tell yet" is an allowed result. It stays only if the slowest frames get better and the picture is equal or better.

## What we do not know

- How fast the native HD client and the original run in the same places. Without that, "faster than native" is not proven anywhere.
- How fast HD runs in desktop Chrome. The figures we have there are for the original files.
- How a second start with a warm browser behaves.
- Fights, space, storms and long sessions, and what a real crowd costs.
- Windows, Firefox, and computers with 4 or 8 threads.
- Whether the players' eye notices several of the picture faults listed here.
- Why some choices were made. The makers left few notes, so some reasons are our best reading.
- Our copy of the "original" client is a later community version. Some of its settings differ from the first release, for example how far plants can be seen.

## Sources

- Original game: [talk by the technical director, 2004](http://web.archive.org/web/20120813065515/http://developer.amd.com/media/gpu_assets/D3DTutorial06_jgrills.pdf), [article by the lead designer on the dynamic world](https://www.raphkoster.com/2015/04/20/swgs-dynamic-world/), and the source and data themselves
- Card limits: [Direct3D 9 shader versions](https://learn.microsoft.com/en-us/windows/win32/direct3dhlsl/dx9-graphics-reference-asm-ps-differences), [cost of drawing calls, GPU Gems 2](https://developer.nvidia.com/gpugems/gpugems2/part-i-geometric-complexity/chapter-3-inside-geometry-instancing), [WebGL 2 in real devices](https://web3dsurvey.com/webgl2)
- Browser: [WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices), [preparing shaders in parallel](https://registry.khronos.org/webgl/extensions/KHR_parallel_shader_compile/), [freezing hidden tabs](https://developer.chrome.com/blog/freezing-on-energy-saver), [code kept between visits](https://v8.dev/blog/wasm-code-caching)
- Engines: [three.js](https://github.com/mrdoob/three.js), [Babylon.js](https://github.com/BabylonJS/Babylon.js), [PlayCanvas](https://github.com/playcanvas/engine), [Colyseus](https://github.com/colyseus/colyseus), [Godot on the web](https://godotengine.org/article/progress-report-web-export-in-4-3/), [noclip.website](https://github.com/magcius/noclip.website), [Cesium](https://github.com/CesiumGS/cesium), [Filament](https://google.github.io/filament/Filament.md.html)
- Fast websites: [why McMaster-Carr is fast](https://wesbos.com/tip/why-is-this-website-so-fast), [NextFaster](https://github.com/ethanniser/NextFaster)
