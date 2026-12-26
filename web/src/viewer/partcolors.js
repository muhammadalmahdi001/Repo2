// A colour per part, matching the palette of typical CAD assembly renders.
import { CadScene } from './scene.js';

const PALETTE = [0xd9a33f, 0x8d98a1, 0xb4babd, 0x555c65, 0xc9a84c, 0x5f8fa8, 0x8fa36b, 0xa9645a];

export class PartColorScene extends CadScene {
  addBody(display, options) {
    super.addBody(display, options);
    if (display.kind === 'mesh') return; // meshes keep their single colour
    this.partColors ??= new Map();
    if (!this.partColors.has(display.id)) this.partColors.set(display.id, PALETTE[this.partColors.size % PALETTE.length]);
    this.bodies.get(display.id).mesh.material.color.setHex(this.partColors.get(display.id));
    this.publishBodies();
    this.invalidate();
  }
}

// Lets the drawing sheet shade the parts that are on screen in the colours shown here.
PartColorScene.prototype.publishBodies = function () {
  globalThis.cadbookBodies = () => [...this.bodies.values()]
    .filter((b) => b.group.visible && b.display.kind !== 'mesh')
    .map((b) => ({ positions: b.display.positions, indices: b.display.indices, color: b.mesh.material.color.getHex(), edges: b.display.edgePositions }));
};
