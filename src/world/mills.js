// mills.js - owner: land
// The two machines that turn: the windmill on the north-east hill (120,-150) with four sails and a
// tail vane, and the windpump at (44,-44) which spins faster in a gust. Both head into the wind,
// which is the only animation they need.
import * as THREE from 'three';
import { groundAt } from './height.js';
import { Vox, MAT, Pads, rnd } from './vox.js';
import { addCircle } from './solids.js';

const C = {
  brick: '#9a6a4a', brickDark: '#7a5238', wood: '#7a5a3a', woodDark: '#66492f',
  sail: '#e8dcc0', sailDark: '#c8b898', metal: '#5f5e58', cap: '#6b4a3a',
};

/** one sail: a spar with a ladder of slats, built along +Y from the hub */
function sail(v, len, wide) {
  v.box(0, 0.3, 0, 0.2, len, 0.14, C.woodDark, 0, 0.06);
  const n = 7;
  for (let i = 0; i < n; i++) {
    const y = 0.8 + (i / (n - 1)) * (len - 1.3);
    v.box(wide * 0.5, y, 0.03, wide, 0.8, 0.07, i % 2 ? C.sail : C.sailDark, 0, 0.08);
  }
  v.box(wide * 0.5, len - 0.15, 0.03, wide, 0.18, 0.1, C.woodDark);
}

export function createMills() {
  const group = new THREE.Group();
  group.name = 'mills';
  const pads = new Pads();

  /* ---------------------------------------------------- the windmill */
  const MX = 120,MZ = -150;
  const my = groundAt(MX, MZ);
  const tower = new Vox();
  // octagonal brick tower
  tower.cyl(MX, my - 0.2, MZ, 2.1, 3.0, 1.2, 8, C.stone || '#9a958a');
  tower.cyl(MX, my + 1.0, MZ, 1.9, 2.6, 7.4, 8, C.brick);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    tower.box(MX + Math.cos(a) * 2.35, my + 1.0, MZ + Math.sin(a) * 2.35, 0.3, 7.4, 0.3, C.brickDark, -a, 0.08);
  }
  tower.cyl(MX, my + 8.4, MZ, 2.05, 2.05, 0.35, 8, C.woodDark);
  // door and a couple of windows
  tower.box(MX, my, MZ + 2.5, 1.2, 1.9, 0.2, C.woodDark);
  tower.box(MX - 1.6, my + 4.2, MZ + 1.7, 0.5, 0.7, 0.2, '#5c5c55');
  tower.box(MX + 1.6, my + 4.2, MZ - 1.7, 0.5, 0.7, 0.2, '#5c5c55');
  const towerMesh = tower.build('millTower', MAT.solid, true, true);
  group.add(towerMesh);
  addCircle(MX, MZ, 3.0, 'mill');
  pads.add(MX, MZ, 8, 8);

  // the head: cap + hub + four sails + tail vane. It yaws into the wind.
  const head = new THREE.Group();
  head.position.set(MX, my + 8.75, MZ);
  const cap = new Vox();
  cap.cyl(0, 0, 0, 1.5, 2.1, 0.9, 8, C.cap);
  cap.ball(0, 0.95, 0, 1.55, C.cap, 1, 0.08);
  cap.box(0, 0.2, 2.0, 0.5, 0.5, 1.4, C.metal);          // the shaft out front
  head.add(cap.build('millCap', MAT.solid, true, false));

  // ROUND 3 (b51): the sails were small and read as static. Bigger (8.2 m), wider, and they turn
  // faster overall so the motion is obvious from the valley floor.
  const sails = new THREE.Group();
  sails.position.set(0, 0.45, 2.7);
  for (let i = 0; i < 4; i++) {
    const arm = new Vox();
    sail(arm, 8.2, 1.9);
    const g = arm.build('sail' + i, MAT.solid, true, false);
    g.rotation.z = (i * Math.PI) / 2;
    g.updateMatrix();               // build() froze the matrix, so refresh it by hand
    sails.add(g);
  }
  head.add(sails);

  const tail = new Vox();
  tail.box(0, 0.3, -2.6, 0.16, 0.16, 3.4, C.metal);
  tail.box(0, 0.3, -4.1, 0.1, 1.5, 1.6, C.sailDark);
  head.add(tail.build('millTail', MAT.solid, true, false));
  group.add(head);

  /* ---------------------------------------------------- the windpump */
  const PX = 44, PZ = -44;
  const py = groundAt(PX, PZ);
  const pv = new Vox();
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    pv.boxR(PX + sx * 0.9, py + 2.6, PZ + sz * 0.9, 0.16, 5.6, 0.16, C.wood, sz * 0.14, 0, -sx * 0.14);
  }
  for (let i = 0; i < 3; i++) {
    const y = py + 1.4 + i * 1.6;
    pv.box(PX, y, PZ - 0.75, 1.7, 0.1, 0.1, C.wood);
    pv.box(PX, y, PZ + 0.75, 1.7, 0.1, 0.1, C.wood);
    pv.box(PX - 0.75, y, PZ, 0.1, 0.1, 1.7, C.wood);
    pv.box(PX + 0.75, y, PZ, 0.1, 0.1, 1.7, C.wood);
  }
  pv.cyl(PX, py, PZ, 0.5, 0.7, 0.5, 8, '#9a958a');       // the pump house
  const pumpMesh = pv.build('windpump', MAT.solid, true, true);
  group.add(pumpMesh);
  addCircle(PX, PZ, 1.1, 'windpump');

  const phead = new THREE.Group();
  phead.position.set(PX, py + 5.5, PZ);
  const pf = new Vox();
  pf.box(0, -0.1, 0, 0.3, 0.3, 0.8, C.metal);
  // ROUND 3 (b51): a bigger fan (2.6 m across, 18 slats) and a fatter tail, so the windpump reads
  // as a machine from the yard and not as a spinner
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    pf.boxR(Math.cos(a) * 1.3, Math.sin(a) * 1.3, 0.35, 0.72, 0.2, 0.06, i % 2 ? C.sail : C.sailDark, 0, 0, a);
  }
  pf.box(0, 0.1, -1.9, 0.12, 1.2, 2.2, C.sailDark);       // tail
  const fan = pf.build('pumpFan', MAT.solid, true, false);
  fan.matrixAutoUpdate = true;       // it spins every frame
  phead.add(fan);
  // the pump rod: it pumps up and down with the fan, which is what makes it read as a windpump
  const rodG = new THREE.Group();
  const rod = new Vox();
  rod.box(0, -1.6, 0, 0.09, 3.2, 0.09, C.metal);
  rod.box(0, -0.2, 0, 0.22, 0.22, 0.22, '#5c5c55');
  const rodMesh = rod.build('pumpRod', MAT.solid, true, false);
  rodMesh.matrixAutoUpdate = true;
  rodG.add(rodMesh);
  phead.add(rodG);
  group.add(phead);

  const cm = pads.build('contact');
  if (cm) group.add(cm);

  let sailAngle = 0, fanAngle = 0;
  return {
    group, head, sails, phead,
    update(dt, elapsed, wind) {
      const w = wind ? wind.strength : 0.55;
      const wx = wind ? wind.x : 1, wz = wind ? wind.z : 0;
      // head into the wind
      const want = Math.atan2(-wx, -wz);
      let d = want - head.rotation.y;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      head.rotation.y += d * Math.min(1, dt * 0.8);
      phead.rotation.y = head.rotation.y;
      // sails turn faster in a gust
      sailAngle += dt * (0.55 + w * 2.2);
      sails.rotation.z = sailAngle;
      fanAngle += dt * (1.4 + w * 6.5);
      fan.rotation.z = fanAngle;
      // and the rod pumps with it
      rodG.position.y = Math.sin(fanAngle) * 0.34;
    },
    setQuality() { /* two small meshes, nothing to drop */ },
  };
}