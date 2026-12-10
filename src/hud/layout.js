// The map data the minimap and the shop thumbnails need. These are the numbers of
// DESIGN.md sections 1.2 - 1.5, copied here so the minimap still works before land and
// crops export their own debug geometry (requested in API.md: World.debugLanes,
// World.debugFields). If land exports better data the minimap prefers it.

// Round 10 (g14b): `rowAxis` copied from core's data.js FIELDS (the same key crops reads to
// plant the rows) so the minimap's drill rows and the shop thumbnails run the way the field
// is planted even before the live tables are in. land's pond/jetty stay preferred when he
// exports them; these two lines are the fallback the brief names.
export const FIELDS = [
  { id:'home',      name:'Home Wheat',      crop:'wheat',     x0:  34, z0:   8, x1:  88, z1:  56, buy:    0, colour:'#e8c15a', rowAxis:'x' },
  { id:'barley',    name:'North Barley',    crop:'barley',    x0: -34, z0: -92, x1:  26, z1: -46, buy: 1200, colour:'#e6d79a', rowAxis:'x' },
  { id:'sunflower', name:'Sunflower Rise',  crop:'sunflower', x0:  96, z0: -34, x1: 142, z1:  16, buy: 2600, colour:'#f2c022', rowAxis:'z' },
  { id:'corn',      name:'Stream Corn',     crop:'corn',      x0:  44, z0:  74, x1:  96, z1: 120, buy: 5000, colour:'#d8c85a', rowAxis:'x' },
  { id:'pumpkin',   name:'Stone Pumpkins',  crop:'pumpkin',   x0:-100, z0:   6, x1: -50, z1:  52, buy: 7000, colour:'#e07a1e', rowAxis:'x' },
  { id:'lavender',  name:'Ridge Lavender',  crop:'lavender',  x0:-124, z0: -96, x1: -62, z1: -50, buy:12000, colour:'#9a6fc8', rowAxis:'z' },
];

export const YARD = { x0:-30, z0:-26, x1:30, z1:26 };

// dirt lanes: 5 m wide strips, two ruts and a grassy middle (DESIGN 1.4)
export const LANES = [
  [[28,10],[44,20],[70,24],[96,4],[110,-8]],
  [[-4,-24],[-4,-40],[-4,-46]],
  [[2,26],[18,52],[40,70],[60,96]],
  [[-28,10],[-44,20],[-50,28]],
  [[-20,-24],[-46,-52],[-62,-70]],
  [[-12,26],[-40,56],[-62,84]],
];

export const POND   = { x:-70, z:120, r:26 };
export const STREAM = [[-60,150],[0,132],[60,112],[140,96],[240,90]];
// Round 9 (b145): the jetty as a tick on the map. Copy of land's `JETTY` in
// src/world/height.js (bank (-58,97) to the far end (-71,113)); the minimap prefers
// `World.jetty` when land exports it and falls back to this (request in API.md).
export const JETTY  = { ax:-58, az:97, bx:-71, bz:113 };

// rough footprints, only used when World.debugSolids is empty
export const BUILDINGS = [
  { x:-18, z:-12, w:12, d: 9, kind:'house'   },
  { x: 14, z:-11, w:16, d:12, kind:'barn'    },
  { x:-27, z:  6, w: 7, d: 6, kind:'shed'    },
  { x:  3, z:  5, w: 5, d:2.6,kind:'trailer' },
  { x: 21, z:  9, w: 6, d: 4, kind:'shop'    },
  { x: -7, z:  9, w: 2, d: 2, kind:'well'    },
  { x:-25, z: 18, w: 6, d: 5, kind:'coop'    },
  { x:-14, z: 17, w: 2, d: 2, kind:'doghouse'},
];

export const POINTS = {
  sell:   { x:  3, z:  5 },
  shop:   { x: 21, z:  9 },
  sleep:  { x:-20, z:-14 },
  fish:   { x:-72, z:112 },
  bell:   { x:-96, z:-120 },
  hives:  { x:100, z: -6 },
  spawn:  { x:  0, z: 18 },
};

// the whole farm, for the minimap zoom-out
export const EXTENT = { x0:-135, z0:-105, x1:150, z1:130 };

export function fieldById(id){ for (const f of FIELDS) if (f.id === id) return f; return null; }
