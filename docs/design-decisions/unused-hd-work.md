# HD work that does not reach the game

[Back to the overview](README.md) · [Updates](updates.md)

**Finished HD work is sitting unused, and the likely cause is a missing connection, not useless files.** The biggest case is 18,468 material maps (21.0 GB) that no part of the game reads. This page lists what we know, what is still a guess and what happens next. First version, 22 December 2026.

**The rule from now on:** "nothing uses it" is a question, not a reason to delete. Before anything we made is dropped, someone has to show what it was for and what replaced it.

## The numbers

| HD files in the online release | Size | Used by the client? |
| --- | ---: | --- |
| 35 packs the client downloads | 62.1 GB | Downloaded. Not every file inside is shown, see below |
| 10 packs with material maps | 21.0 GB | No |
| 2 texture packs replaced by newer versions | 4.2 GB | No. The new versions leave out three files that were not ours |
| 3 older model and shader packs | 2.4 GB | No. Eight newer packs replace them |
| Other files: old program, lists, one height map | 0.04 GB | No |
| **All 54 files** | **89.8 GB** | **62.1 GB downloaded, 27.7 GB not** |

About three quarters of the unused part is the material maps.

## Confirmed

"Confirmed" means counted in the files or read in the source. None of it has been checked in a running game.

### Material maps

- A material map tells the game, point by point, how rough and how metallic a surface is and where little light gets in. That lets metal, cloth, skin and stone react to light differently.
- We made 18,468 of them. The same packs hold 152 files for eyes.
- The HD source contains a shader that reads such maps (`box_cubemap_pbr_ps30`) and a function that hands them over (`bindBoxCubemapPbr`). **Nothing calls that function**, in either version of the source we checked.
- The newer renderer in the source has a place for a material map too, but fills it with the older shine texture.
- No game file or pack names the maps. The installed native HD client does not load these packs either, so this gap is not only in the browser.
- These packs were on a list of files to delete. That list is on hold.

### Distance models

- 8,713 HD models are named by no game file. 8,627 of them are simpler versions for a distance, in three steps. 7 are full-detail versions, and 80 have no step in their name.
- The game therefore has no way to switch to them and draws the full model at every distance.
- An earlier finding proposed leaving them out of the download. That is withdrawn.

### Other files that do not reach the player

| What | Count | What happens today |
| --- | ---: | --- |
| Middle detail levels | 12,103 models, 2.9 GB | Never shown, because HD always uses the finest level. This is a setting, not a fault |
| HD models that only the native HD client has | 54 fixed (46 of them rooms), 91 animated | The browser shows the original |
| Shaders that are not drawn | 193 | A fix exists and is being reviewed |
| See-through models without their drawing order | 676 | Parts may overlap wrongly. Not yet seen in the game |
| Parts of large ships and stations | 12 | Coarser than the original up close |

### The same mistake in the code

- One group of HD feel settings has a start function that nothing calls, so a setting never takes effect.
- 17 finished fixes had never been put into a build. Several renderer fixes were built, but every game build kept using an older renderer. They are now being reviewed for the next test version.

## Not known yet

- **Are the material maps good enough to use?** Nobody has compared them with their surfaces since they were made.
- **What would they cost?** They need memory on the graphics card and time for every pixel. Neither has been measured.
- **Were the distance models meant to be connected?** It looks like a forgotten step. The scripts and notes from that time are being checked.
- **Would distance models make the game faster?** Within loading range, Mos Eisley has up to 7.06 million triangles in placed objects, and Rori has 0.52 million. The time this costs has not been measured.
- **4,465 HD textures** are named in no file. The game can put names together while it runs, so this does not prove they are unused.
- **Why the native-only models are missing** from the browser edition.

## What happens next

1. **Two checks are running.** One covers every HD file, the other every HD feature in the code: what it was made for, whether it reaches the player, and what is missing.
2. **Connect what is missing, one thing at a time.** Each change gets a switch, a picture comparison and a time measurement.
3. **Akilleez decides wherever the look changes.** Material maps will change how surfaces look, and the original look is the reference. There will be pictures side by side first.
4. **A check for every build** should list HD files and finished fixes that nothing can reach, so this does not happen again.

Nothing listed here is deleted from the release while the checks are open.
