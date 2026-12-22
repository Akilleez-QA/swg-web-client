# WebGL renderer and shader translator (browser port)

This folder is the source of the browser port's graphics layer: `libswg_webgl.a` (draw/, program/, source/) and
`libswg_shader.a` (translator/), as built for build E2. `build.sh SRC OUT` builds both.

## What is missing here, and why

Nine files are not published. Most are needed to build the layer, so this folder does not build as it stands.

| File | Included by | What it is |
|---|---|---|
| `translator/Assembly.inc` | `translator/Vertex.cpp` | GLSL translations of the original game's vertex shader programs |
| `translator/Layouts.inc` | `translator/Vertex.cpp` | GLSL translations of the original game's shader programs, per vertex layout |
| `draw/GradeCatalog.inc` | `draw/Grade.inc` | A table of the original game's archive and asset file names with sizes |
| `draw/GradeShader.inc` | `draw/Grade.inc` | GLSL translated from the remaster's compiled color grading programs |
| `draw/Reference.frag`, `draw/Published.frag`, `draw/Fullscreen.vert` | - | Single-file GLSL translations of the same kind as `GradeShader.inc` |
| `source/ProfileBytes.inc` | `source/Profile.cpp` | Bytes of the remaster's compiled color grading programs, used as an exact match check |
| `draw/ContactBytes.inc` | `draw/ContactIdentity.h` | Bytes of the remaster's compiled contact shadow program, used as an exact match check |

The last six appear to come from compiled remaster shaders. They are held back until their origin is documented, and the byte
copies are to be replaced by checksums.

The first three are derived from the original game's data. That data belongs to the player's own game client, not to this
project, so it is not published here. The plan is to produce the translations at first start from the player's own
installed client instead of shipping them.

The two terrain files that carry undecided QA controls (`ClientDynamicRadialFloraManager.cpp`,
`ClientProceduralTerrainAppearance.cpp`) are also held back until the owner decides on those controls.
