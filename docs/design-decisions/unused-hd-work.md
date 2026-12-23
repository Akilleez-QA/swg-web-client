# HD work that does not reach the game

[Back to the overview](README.md) · [Updates](updates.md)

**Finished HD work is sitting unused, and the likely cause is a missing connection, not useless files.** The biggest case is 18,468 material maps (21.0 GB). The older JavaScript client read them. We removed that code on 22 December and did not carry it over to the present client. This page lists what we know, what is still a guess and what happens next. First version, 22 December 2026; [state of the HD files on 23 December](updates.md#how-complete-the-hd-files-are).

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
- **They had a reader.** The older JavaScript client used them for four mossy rocks, matching solid surfaces, room walls, Mandalorian armour, one table and three Rori grounds. It was removed from this repository without a replacement.
- No game file has to name the maps: each belongs to the base texture with the same name. The native HD client never read them.
- **They are only partly good.** Roughness is nearly flat in 7,129 maps, metal is sometimes wrong, and 2,989 were made from relief textures and make no sense. About 6,200 carry useful detail. Twenty were looked at, the rest was counted.
- **They can be much smaller.** Roughness and metal at a quarter of the size need about 55 MiB for the outdoor objects of Mos Eisley, instead of 873 MiB (calculated).
- These packs were on a list of files to delete. That list is on hold.

### Distance models

- About 8,700 HD models are named by no game file. Nearly all are simpler versions for a distance, in three steps, made for every remastered model above 4,000 triangles.
- **The step that names them was never built.** The tool only adds levels to lists that already exist, and most of these models have none.
- **They cannot simply be switched on.** Most of those checked were made from older versions of the models: 1,606 have more triangles than today's full model, and a few miss whole parts. They are being made again from today's models. In a first sample, 20 rebuilt pieces lower the placed triangles within loading range of Mos Eisley from 7.06 to 4.40 million, with a shape error of at most half a pixel at 4K (counted, not yet seen in the game).
- The game therefore has no way to switch to them and draws the full model at every distance.
- An earlier finding proposed leaving them out of the download. That is withdrawn.

### Other files that do not reach the player

| What | Count | What happens today |
| --- | ---: | --- |
| Middle detail levels | 12,103 models, 2.9 GB | Never shown, because HD always uses the finest level. This is a setting, not a fault |
| HD models that only the native HD client has | 236: 146 fixed, 90 animated | The browser shows the original. Our packing tool leaves out files that still hold longer pieces of original data |
| Finer room parts of version 1 | 1,606 | Replaced by simpler ones with bevelled edges. No written reason found |
| Shaders drawn in a simpler form or not at all | 18 | A fix exists. An earlier version of this page said 193; that count had read an outdated file |
| See-through models that lost their drawing order | 698 | Parts may overlap wrongly. Not yet seen in the game |
| Parts of large ships and stations | 56 files, 10 parts clearly | Coarser than the original |

### The same mistake in the code

- **229 HD loading pictures** (1.07 GB) are not in the packs the browser loads, and the settings lines they need are shipped nowhere.
- **86 more HD textures**, among them faces and 43 tattoos, are not in those packs either. The reason is not known yet.
- **Finished switches were never turned on:** five speedups, a repair of the loot window, controller vibration, and several changes to the look that Akilleez has to see first.
- **Half finished:** wet ground, snow, wind in the plants and four newer light systems cannot take effect, because the last step is missing.
- One group of HD feel settings has a start function that nothing calls, so a setting never takes effect.
- 17 finished fixes had never been put into a build. Several renderer fixes were built, but every game build kept using an older renderer. They are now being reviewed for the next test version.

## Not known yet

- **What would the material maps cost?** About 0.1 to 0.4 ms per frame at 4K by estimate. Not measured.
- **Would distance models make the game faster?** Within loading range, Mos Eisley has up to 7.06 million triangles in placed objects, and Rori has 0.52 million. The time this costs has not been measured.
- **869 HD textures** (1.17 GB) are named in no file. An earlier version of this page said 4,465; that count was wrong. The game can put names together while it runs, so this does not prove they are unused.

## What happens next

1. **The check of all files is done, and so is the check of the HD features in the code.** Work on the missing connections has started, metal and armour first.
2. **Connect what is missing, one thing at a time.** Each change gets a switch, a picture comparison and a time measurement.
3. **Akilleez decides wherever the look changes.** Material maps will change how surfaces look, and the original look is the reference. There will be pictures side by side first.
4. **A check for every build** should list HD files and finished fixes that nothing can reach, so this does not happen again.

Nothing listed here is deleted from the release while the checks are open.
