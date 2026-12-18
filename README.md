# Hollow House — Chapter IV: The Last Dinner

An original, self-contained browser survival-horror game inspired by dual-hunter escape games. It is **not** an official Granny or Grandpa game and uses no borrowed franchise art. The maze, characters, collectible effects, and jump-scare visuals are rendered procedurally with Canvas and CSS. A locally bundled, CC0 wall texture and locally bundled, attributed sound samples add some real-world material and vocal texture; the rest of the soundscape is synthesized with Web Audio.

## Play

Serve this folder with any static HTTP server and open `index.html`. A separate, animated, icon-only main menu sits above an original pixel-art corridor scene; the full-screen maze uses a low-resolution renderer, detailed grouted checkerboard floors with worn cracks and mottling, dark wainscoting, and scattered old or boarded room doors. Original spectral keepers loom closer, with a full-screen pixel-art lunge scare when they catch sight of you. Choosing the play icon opens a full-viewport game screen and requests browser fullscreen where supported. No build step, package installation, account, or runtime internet connection is required. Sourced media is bundled under `assets/`.

- **W / A / S / D:** move and strafe
- **Mouse / drag:** look around
- **Shift:** sprint (the hunters hear it)
- **E:** take an item, unlock the cellar gate, or escape
- **F:** toggle the torch
- **M:** toggle the house map
- **Escape:** pause

On touch devices, use the on-screen pad, action buttons, and drag the view to look. Reduced-motion preferences soften sudden visual scares.

## Chapter objective

Find three brass seals and an iron key in a randomized, looped maze. Reach the cellar gate and escape. The Matron and the Warden patrol, investigate noise, pursue when they see you, and can catch you at close range. Running is faster, but loud. The torch battery drains while it is on and recovers slowly while off.

## Assets and credits

The original pixel-art corridor, ghost jumpscare portrait, and locally bundled Press Start 2P pixel font live under `assets/`; the font's SIL OFL license is included there. `assets/ashen-plaster.jpg` is a downsampled CC0 Painted Plaster 006 texture by ambientCG. `assets/audio/` contains three OGG previews from Oculus Audio Pack 01 by Oculus VR, LLC (CC BY 4.0), used for a distant creature, old-wood creak, and scare scream. Full attributions, source links, and file mapping are in [`assets/ATTRIBUTION.md`](assets/ATTRIBUTION.md).

## Technical notes

- First-person ray-cast rendering, textured walls, and billboarded procedural character/item art run in a single HTML Canvas.
- The maze is built at run time, so item placement and routes change on replay.
- Synthesized low drones, footsteps, heartbeat, creaks, whispers, pickups, and stingers are created with Web Audio after the player starts. Bundled OGG sounds are loaded locally; failed audio decode gracefully falls back to synthesis.
- No external runtime requests or JavaScript dependencies are used.
