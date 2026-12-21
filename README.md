# Carto Studio

Interactive vector map maker with a clean white studio GUI, smooth Bezier spline road deformation, real-world heightmap & OpenStreetMap vector import, elevation color-shift sliders, image-to-vector tracing, and layered SVG/PNG/GeoJSON export.

**Live App (GitHub Pages):** https://michael-kambayashi.github.io/carto-map-studio/

## Features
- **Dark & Color themes** with stepped vector bathymetry shelves and smooth rounded dashed contour lines
- **Interactive spline road tools**: draw roads (`R`), bend segments smoothly or sculpt with a clay brush (`D`), draw buildings (`H`), zones (`Z`), water (`W`), and sculpt terrain (`E`)
- **Real-world data import**: paste Google Maps URLs, search locations, or import `.osm` XML files directly (including multipolygons, beaches, wetlands, parks, railways, runways, and landmark accents)
- **Hover Feature Inspector & OSM Blacklist**: hover over any map feature to inspect its type and OSM tag (`I`), and press `B` / `Shift+B` to blacklist tags or categories on future imports
- **Image Auto-Tracer**: drop any map screenshot (including Google Maps) to trace editable vector roads, parks, and buildings
- **Vector Export**: layered SVG, high-res PNG, GeoJSON, and `.carto.json` project save/load

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:5174/`.

```bash
npm test        # Run Vitest unit tests
npm run build   # Type-check and build dist/
```
