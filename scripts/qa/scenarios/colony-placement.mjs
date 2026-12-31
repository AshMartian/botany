// Fixture funding; the structure itself must pass the normal placement and payment path.
export default {
  mode: 'fixture',
  hypothesis:
    'A player can place and rotate a funded storage zone, pay once, inspect it and reload it.',
  inventory: { iron: 2, regolith: 2 },
  async run(qa) {
    await qa.view('overview');
    const id = await qa.place('storage_depot_01', { name: 'built', x: -8, z: 8, turns: 1 });
    const s = await qa.state();
    const site = s.sites.find((s) => s.id === id);
    qa.check(
      'placement-records-paid-materials',
      site.paidMaterials?.Iron === 2 && site.paidMaterials?.Regolith === 2,
      site
    );
    qa.check(
      'materials-spent-once',
      s.inventory.every((i) => !['iron', 'regolith'].includes(i.id) || i.quantity === 0),
      s.inventory
    );
    qa.check('rotation-applied', Math.abs(site.rotation.y) > 0.01, site.rotation);
    await qa.view('orbit');
    await qa.checkpoint('rotated-placement');
    await qa.inspect('built');
  },
  async afterReload(qa, before, after) {
    const id = qa.aliases.built;
    qa.check(
      'payment-receipt-survives-reload',
      JSON.stringify(before.sites.find((s) => s.id === id).paidMaterials) ===
        JSON.stringify(after.sites.find((s) => s.id === id).paidMaterials),
      after.sites.find((s) => s.id === id)
    );
    await qa.inspect('built');
  },
};
