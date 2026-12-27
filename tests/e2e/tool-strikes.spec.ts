import { expect, test } from '@playwright/test';

test('shovel and pick reach the selected surface before inventory changes', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory');
    for (const id of ['pickaxe', 'shovel']) {
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId(id));
      await inv.equipItem(inv.currentPlayerId, inv.getItemById(id).stackId);
    }
    const s = w.scene;
    const head = s.meshes.find((m: any) => m.name.startsWith('playerHead_'));
    head.rotation.x = 0.89;
    const root = s.meshes.find((m: any) => m.name.startsWith('characterRoot_'));
    const bone = s
      .getMeshByName('Terr-A chassis')
      .skeleton.bones.find((b: any) => b.name.endsWith(':RightHandIndex1'));
    const V = root.position.constructor;
    w.tools = {
      root,
      head,
      inv,
      stores,
      count: (id: string) =>
        inv.items
          .filter((item: any) => item.id === id)
          .reduce((n: number, i: any) => n + i.quantity, 0),
      track: (pick: boolean) => {
        const hit = s.pickWithRay(s.activeCamera.getForwardRay(10), (m: any) =>
          pick ? m.metadata?.isResource : m.metadata?.isTerrainChunk
        );
        const target = hit.pickedPoint.clone();
        const tip = pick ? new V(-0.942, 1.335, 0.889) : new V(-0.712, 1.335, 1.007);
        const audit = (w.audit = { min: 100, peak: 0, contactAtGrant: 100 });
        const id = pick ? 'iron' : 'regolith';
        const before = w.tools.count(id);
        const obs = s.onAfterRenderObservable.add(() => {
          if (w.tools.count(id) > before) {
            audit.contactAtGrant = audit.min;
            s.onAfterRenderObservable.remove(obs);
            return;
          }
          const point = V.TransformCoordinates(
            tip,
            bone
              .getAbsoluteInverseBindMatrix()
              .multiply(bone.getTransformNode().computeWorldMatrix(true))
          );
          audit.min = Math.min(audit.min, V.Distance(point, target));
          audit.peak = Math.max(audit.peak, point.y - root.position.y);
        });
      },
    };
  });
  const count = (id: string) => page.evaluate((id) => (window as any).tools.count(id), id);
  const focus = () => page.locator('#canvas').focus();
  const mode = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(mode('Dig')).toHaveAttribute('aria-pressed', 'true');
  await mode('Raise').click();
  await expect(page.getByText('Need 1 regolith', { exact: true }).first()).toBeVisible();
  await mode('Dig').click();
  await focus();
  await page.waitForTimeout(600);
  await page.screenshot({ path: info.outputPath('aim.jpg') });
  await page.evaluate(() => (window as any).tools.track(false));
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => (window as any).audit.contactAtGrant < 100, null, {
    timeout: 5000,
  });
  expect(await page.evaluate(() => (window as any).audit.contactAtGrant)).toBeLessThan(0.04);
  expect(await count('regolith')).toBe(1);
  await page.keyboard.press('KeyR');
  await expect(mode('Raise')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(500);
  await page.keyboard.press('KeyF');
  await expect.poll(() => count('regolith'), { timeout: 5000 }).toBe(0);
  for (const name of ['Smooth', 'Flatten']) {
    await mode(name).click();
    await expect(mode(name)).toHaveAttribute('aria-pressed', 'true');
  }
  await focus();
  await page.keyboard.press('Digit1');
  await page.evaluate(async () => {
    const w = window as any;
    const { stores, root, head } = w.tools;
    head.rotation.x = 0.68;
    // Put a deterministic fixed ore target on the reticle in this isolated world.
    const terrain = stores.get('terrain');
    const chunk = await terrain.getOrCreateChunk(0, 0);
    chunk.resourceNodes.push({
      nodeId: 'test-ore',
      type: 'iron',
      loose: false,
      mined: false,
      quantity: 4,
      x: 0,
      y: 0,
      z: 0,
    });
    const source = w.scene.meshes.find((m: any) => m.name.startsWith('playerFoot_'));
    const rock = source.clone('strike-rock');
    rock.isPickable = true;
    rock.isVisible = true;
    rock.visibility = 1;
    rock.position.copyFrom(root.position);
    rock.position.x += 0.54;
    rock.position.z += 1.13;
    rock.position.y += 0.42;
    rock.scaling.setAll(0.7);
    rock.checkCollisions = false;
    rock.metadata = {
      isResource: true,
      isLoose: false,
      resourceType: 'iron',
      resourceId: 'test-ore',
      chunkId: '0_0',
    };
    rock.computeWorldMatrix(true);
  });
  await expect(page.getByText('Mine iron · up to 2', { exact: true }).first()).toBeVisible({
    timeout: 4500,
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => (window as any).tools.track(true));
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => (window as any).audit.contactAtGrant < 100, null, {
    timeout: 5000,
  });
  const pick = await page.evaluate(() => (window as any).audit);
  expect(pick.contactAtGrant).toBeLessThan(0.04);
  expect(pick.peak).toBeGreaterThan(1.7);
  expect(await count('iron')).toBe(2);
  expect(errors).toEqual([]);
});
