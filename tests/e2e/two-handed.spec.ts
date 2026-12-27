import { expect, test } from '@playwright/test';

// Exercise the actual animation tracks and fitted socket offsets on signed
// grades. Both grip centres are in the shell's bind space, measured separately
// from the IK solver and from the rendered telescoping tool head.
for (const [grade, x, z, width, arms, left] of [
  ['uphill', 0, 2, 80, 80, 'Scanner'],
  ['downhill', 0, -2, 130, 130, 'Auger'],
  ['cross slope', 2, 0, 80, 130, 'Clamp'],
] as const) {
  test(`both wrists stay on the shaft while digging ${grade} (${width}/${arms})`, async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        'terraform-colony-v1',
        JSON.stringify({ xp: 60, dug: true, shoulders: 'Bastion', right: 'Clamp' })
      )
    );
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
    const slope = await page.evaluate(
      async ({ x, z, width, arms, left }) => {
        const w = window as any;
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        const inv = stores.get('inventory');
        Object.assign(stores.get('colony').data, {
          width,
          arms,
          left,
          depth: arms,
          head: width,
          legs: width,
          hips: width,
          boots: width,
        });
        const scene = w.scene;
        const mesh = (prefix: string) => scene.meshes.find((m: any) => m.name.startsWith(prefix));
        const foot = mesh('playerFoot_'),
          head = mesh('playerHead_'),
          root = mesh('characterRoot_');
        const height = (a: number, b: number) => w.terrainManager.sampleHeightAtEngine(a, b).y;
        if (!w.__GAME_DEBUG__.sculptSlopeAtPlayer(x, z, 6, 1.45)) throw Error('Missing slope');
        const p = foot.position;
        p.y = height(p.x, p.z) + 0.98;
        head.rotation.x = 1.06;
        for (const id of ['pickaxe', 'shovel'])
          await inv.addItem(inv.currentPlayerId, inv.createItemFromId(id));
        const V = p.constructor;
        const bones = mesh('Terr-A chassis').skeleton.bones;
        const joint = (name: string) => bones.find((b: any) => b.name.endsWith(':' + name));
        const at = (name: string, x: number, z: number) => {
          const b = joint(name);
          return V.TransformCoordinates(
            new V(x, 1.335, z),
            b.getAbsoluteInverseBindMatrix().multiply(b.getTransformNode().computeWorldMatrix(true))
          );
        };
        w.gripTest = {
          equip: async (id: string) => {
            await inv.equipItem(inv.currentPlayerId, inv.getItemById(id).stackId);
            head.rotation.x = 1.06;
          },
          track: (pick: boolean) => {
            const before = inv.getItemById('regolith')?.quantity ?? 0;
            const hit = scene.pickWithRay(
              scene.activeCamera.getForwardRay(10),
              (m: any) => m.metadata?.isTerrainChunk
            );
            const target = hit.pickedPoint.clone();
            const audit = (w.gripTest.audit = {
              error: 0,
              minGap: 1,
              maxGap: 0,
              minClearance: 10,
              contact: 10,
              frames: 0,
              granted: false,
              peak: 0,
            });
            const obs = scene.onAfterRenderObservable.add(() => {
              const rear = at('RightHand', -0.712, -0.014);
              const front = at('LeftHand', 0.712, -0.014);
              const axis = at('RightHand', -0.712, 0.986).subtract(rear).normalize();
              const delta = front.subtract(rear);
              const gap = V.Dot(delta, axis);
              audit.error = Math.max(audit.error, V.Cross(delta, axis).length());
              audit.minGap = Math.min(audit.minGap, gap);
              audit.maxGap = Math.max(audit.maxGap, gap);
              for (const hand of [rear, front])
                audit.minClearance = Math.min(audit.minClearance, hand.y - height(hand.x, hand.z));
              audit.frames++;
              if ((inv.getItemById('regolith')?.quantity ?? 0) > before) audit.granted = true;
              if (!audit.granted) {
                const tip = at('RightHandIndex1', pick ? -0.942 : -0.712, pick ? 0.889 : 1.007);
                audit.contact = Math.min(audit.contact, V.Distance(tip, target));
                audit.peak = Math.max(audit.peak, tip.y - root.position.y);
              }
            });
            w.gripTest.stop = () => {
              scene.onAfterRenderObservable.remove(obs);
              return audit;
            };
          },
        };
        return height(p.x + x / 4, p.z + z / 4) - height(p.x - x / 4, p.z - z / 4);
      },
      { x, z, width, arms, left }
    );
    expect(slope).toBeGreaterThan(0.12);
    for (const id of ['pickaxe', 'shovel']) {
      await page.evaluate((id) => (window as any).gripTest.equip(id), id);
      await page.locator('#canvas').focus();
      await expect(page.getByText('Dig · +1 regolith', { exact: true }).first()).toBeVisible({
        timeout: 5000,
      });
      await page.waitForTimeout(600);
      await page.evaluate((pick) => (window as any).gripTest.track(pick), id === 'pickaxe');
      await page.keyboard.press('KeyF');
      await page.waitForTimeout(900);
      const result = await page.evaluate(() => (window as any).gripTest.stop());
      console.log(grade, id, JSON.stringify(result));
      expect(result.frames).toBeGreaterThan(4);
      expect(result.error).toBeLessThan(0.008);
      expect(result.minGap).toBeGreaterThan(0.12);
      expect(result.maxGap).toBeLessThan(0.31);
      expect(result.minClearance).toBeGreaterThan(0.09);
      expect(result.granted).toBe(true);
      expect(result.contact).toBeLessThan(0.04);
      if (id === 'pickaxe') expect(result.peak).toBeGreaterThan(1.7);
    }
  });
}
