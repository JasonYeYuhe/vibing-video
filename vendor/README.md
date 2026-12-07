# vendor

Third-party code kept in the repository, unmodified. Nothing here is loaded unless a film asks for it.

## three/ — Three.js 0.187.0 (MIT, © three.js authors)

Used only by acts written with Three.js (`acts/clay.js`, the film in `films/three/`). The core, the tools and
every other act do not touch it.

Fetched 2026-12-06 from the npm package `three@0.187.0`, the two files of `build/` that the WebGL renderer needs:

| file | bytes | sha256 |
|---|---|---|
| `three.module.js` | 658,900 | `104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341` |
| `three.core.js` | 1,474,799 | `613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578` |

The hashes are the ones unpkg.com and data.jsdelivr.com both list for the package, and the bytes downloaded from
either mirror matched. The package has no minified builds; `*.min.js` on a CDN is made by the CDN.

To update: download the same two files of a newer version, check them the same way, and run
`node --test test/` and `node tools/check.mjs films/three/film.html`.
