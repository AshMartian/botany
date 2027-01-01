// Run with vite-node (under host admission); reports placement metadata, not mesh bounds.
import fs from 'node:fs/promises';
import { BuildRegistry } from '../../src/models/building/BuildRegistry';
import { factoryFootprint, MAX_FLOOR_MODULES } from '../../src/models/building/FactoryLayout';
import { DEFAULT_FOOTPRINT_RADIUS } from '../../src/models/building/StructureBoundaries';

const rows = BuildRegistry.getAllBlueprints().map((bp) => {
  const shape = bp.foundationFootprint;
  const width = shape?.width ?? (bp.footprintRadius ?? DEFAULT_FOOTPRINT_RADIUS) * 2;
  const depth = shape?.depth ?? width;
  const cellsX = Math.ceil(width / 12),
    cellsZ = Math.ceil(depth / 12);
  return {
    id: bp.id,
    name: bp.name,
    width,
    depth,
    cellsX,
    cellsZ,
    cells: cellsX * cellsZ,
    basis: shape ? 'foundation metadata' : 'clearance diameter; not measured art',
  };
});
for (const modules of [0, 1, MAX_FLOOR_MODULES]) {
  const { width, depth } = factoryFootprint(modules);
  const cellsX = Math.ceil(width / 12),
    cellsZ = Math.ceil(depth / 12);
  rows.push({
    id: `factory-layout-${modules}`,
    name: `Factory floor (${modules} extension modules)`,
    width,
    depth,
    cellsX,
    cellsZ,
    cells: cellsX * cellsZ,
    basis: 'actual rectangular floor boundary',
  });
}
const out = process.env.GRID_SIZE_AUDIT;
if (!out) throw Error('Set GRID_SIZE_AUDIT to a disk evidence path');
await fs.writeFile(
  out,
  JSON.stringify(
    {
      cell: 12,
      foundationMaximumSpan: 18,
      caveat:
        'Axis-aligned reservations before clearance and rotation; not visual mesh dimensions or a guarantee of adjacent placement.',
      rows,
    },
    null,
    2
  )
);
