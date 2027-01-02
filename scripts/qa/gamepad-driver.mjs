// Supplies hardware samples only. Never focuses/clicks a DOM control or writes game state.
export class GamepadDriver {
  constructor(page, log = () => {}, family = 'xbox') {
    this.page = page;
    this.log = log;
    this.actions = 0;
    this.family = family;
    this.avoidNavigationButton = null;
  }
  async install() {
    await this.page.addInitScript((family) => {
      const pad = {
        index: 0,
        id:
          family === 'playstation'
            ? 'DualSense Wireless Controller (Vendor: 054c)'
            : 'SIM Xbox standard controller',
        timestamp: 0,
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
      };
      window.__simPad = pad;
      window.__simPhysicalInputs = [];
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
      for (const type of ['keydown', 'pointerdown', 'mousedown', 'touchstart'])
        window.addEventListener(
          type,
          (e) => {
            if (e.isTrusted) window.__simPhysicalInputs.push({ type, key: e.code });
          },
          true
        );
    }, this.family);
  }
  async button(index, pressed) {
    await this.page.evaluate(
      ({ index, pressed }) => {
        const p = window.__simPad;
        p.buttons[index] = { pressed, touched: pressed, value: Number(pressed) };
        p.timestamp = performance.now();
      },
      { index, pressed }
    );
  }
  async tap(index) {
    this.actions++;
    await this.button(index, true);
    try {
      await this.frames();
    } finally {
      await this.button(index, false);
    }
    await this.frames();
  }
  async frames() {
    // Hold each hardware sample across actual production frames, including a
    // model/shader load hitch. Never invoke the game's sampler or inject ticks.
    await this.page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );
  }
  async axes(x = 0, y = 0, rx = 0, ry = 0) {
    await this.page.evaluate(
      (axes) => {
        window.__simPad.axes = axes;
      },
      [x, y, rx, ry]
    );
  }
  async reconnect(family) {
    await this.axes();
    await this.page.evaluate(() => {
      window.__simPad.connected = false;
      for (const b of window.__simPad.buttons) {
        b.pressed = false;
        b.value = 0;
        b.touched = false;
      }
    });
    await this.page.waitForTimeout(120);
    this.family = family;
    await this.page.evaluate((family) => {
      window.__simPad.id =
        family === 'playstation'
          ? 'DualSense Wireless Controller (Vendor: 054c)'
          : 'SIM Xbox standard controller';
      window.__simPad.connected = true;
    }, family);
    await this.page.waitForTimeout(150);
    this.log('gamepad-reconnected', { family });
  }
  async focus(control) {
    await this.pointer(false);
    await control.waitFor({ state: 'visible' });
    for (let n = 0; ; n++) {
      if (
        await control.evaluate(
          (e) => !e.matches(':disabled,[aria-disabled=true]') && !e.closest('[inert]')
        )
      )
        break;
      if (n >= 200) throw Error('Controller target stayed unavailable');
      await this.page.waitForTimeout(50);
    }
    for (let n = 0; n < 220; n++) {
      const route = await control.evaluate((target) => {
        if (document.activeElement === target) return { done: true };
        const visible = (e) => {
          if (
            e.matches(':disabled') ||
            !e.getClientRects().length ||
            e.closest('[inert],[aria-hidden=true],[aria-disabled=true]') ||
            getComputedStyle(e).visibility === 'hidden'
          )
            return false;
          for (
            let p = e.parentElement?.closest('details:not([open])');
            p;
            p = p.parentElement?.closest('details:not([open])')
          )
            if (!p.querySelector(':scope > summary')?.contains(e)) return false;
          return true;
        };
        const layers = [
          ...document.querySelectorAll(
            '[role=dialog]:not(.catalog-popover),[role=listbox],[role=menu],[data-testid=borer-cab]:not(.embedded),.inventory-panel,.building-drawer,.mission-menu,#settings_page'
          ),
        ].filter(visible);
        const z = (e) => {
          let v = 0;
          for (let p = e; p; p = p.parentElement)
            v = Math.max(v, Number(getComputedStyle(p).zIndex) || 0);
          return v;
        };
        layers.sort((a, b) => z(a) - z(b));
        const root = document.querySelector('.gamepad-keyboard') ?? layers.at(-1) ?? document.body;
        const panels = [...document.querySelectorAll('.catalog-popover[id]')].filter(
          (p) =>
            visible(p) &&
            [...root.querySelectorAll('[aria-controls]')].some(
              (a) => a.getAttribute('aria-controls') === p.id
            )
        );
        const items = [
          ...new Set(
            [root, ...panels].flatMap((p) => [
              ...p.querySelectorAll(
                'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary,[role=button],[tabindex]:not([tabindex="-1"])'
              ),
            ])
          ),
        ].filter(visible);
        const a = items.indexOf(document.activeElement),
          b = items.indexOf(target);
        if (b < 0)
          return {
            error:
              'Target outside current controller layer: ' +
              target.outerHTML.slice(0, 250) +
              ' active=' +
              document.activeElement?.outerHTML.slice(0, 180) +
              ' visibility=' +
              getComputedStyle(target).visibility,
            root: root.className,
          };
        return {
          next:
            a < 0 || (b - a + items.length) % items.length <= (a - b + items.length) % items.length,
        };
      });
      if (route.done) return;
      if (route.error) throw Error(route.error + ' layer=' + route.root);
      let button = route.next ? 5 : 4;
      // A remapped console opener may own one bumper while its menu is open.
      // Traverse using the remaining real bumper, even if the route is longer.
      if (button === this.avoidNavigationButton) button = button === 4 ? 5 : 4;
      await this.tap(button);
    }
    throw Error(
      'Controller navigation did not reach ' + (await control.getAttribute('aria-label'))
    );
  }
  async activate(control) {
    await this.focus(control);
    if (!(await control.isEnabled())) throw Error('Controller target disabled');
    const label = await control.textContent();
    await this.tap(0);
    this.log('gamepad-activate', { label, actions: this.actions });
  }
  async pointer(on) {
    if ((await this.page.locator('.gamepad-pointer').isVisible()) !== on) await this.tap(11);
  }
  async movePointer(x, y) {
    await this.pointer(true);
    try {
      for (let n = 0; n < 180; n++) {
        const box = await this.page.locator('.gamepad-pointer').boundingBox();
        const dx = x - box.x - box.width / 2,
          dy = y - box.y - box.height / 2;
        if (Math.hypot(dx, dy) < 3) return;
        const a = (d) =>
          Math.abs(d) < 1 ? 0 : Math.sign(d) * (0.22 + 0.78 * Math.min(1, Math.abs(d) / 100));
        await this.page.evaluate(
          (axes) =>
            new Promise((resolve) => {
              // A short hardware pulse, bounded by rendered frames. Long wall-clock
              // pulses can overshoot repeatedly when a busy colony drops frames.
              window.__simPad.axes = axes;
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  window.__simPad.axes = [0, 0, 0, 0];
                  resolve();
                })
              );
            }),
          [a(dx), a(dy), 0, 0]
        );
      }
      throw Error('Controller pointer did not reach target');
    } finally {
      await this.axes();
    }
  }
  async pick(x, y) {
    await this.movePointer(x, y);
    await this.tap(0);
    await this.pointer(false);
  }
  async drag(x, y, dx, dy) {
    await this.movePointer(x, y);
    await this.button(6, true);
    await this.page.waitForTimeout(80);
    try {
      await this.movePointer(x + dx, y + dy);
    } finally {
      await this.button(6, false);
      await this.axes();
    }
    await this.page.waitForTimeout(100);
    await this.pointer(false);
  }
  async choose(control, value) {
    await control.waitFor({ state: 'visible' });
    // A fixed endpoint or an already selected value needs no activation.
    if ((await control.getAttribute('data-value')) === String(value)) return;
    await this.activate(control);
    // data-value belongs to the shared IconSelect; selecting it still uses RB/A.
    await this.activate(
      this.page.locator('[role=option][data-value=' + JSON.stringify(value) + ']')
    );
  }
  async physicalInputs() {
    return this.page.evaluate(() => window.__simPhysicalInputs);
  }
  async walkTo(target, radius = 10) {
    await this.pointer(false);
    try {
      let best = Infinity,
        stalled = 0,
        waypoint = null,
        detours = 0;
      const axis = (v) => Math.sign(v) * (0.22 + 0.78 * Math.min(1, Math.abs(v)));
      for (let n = 0; n < 320; n++) {
        const route = await this.page.evaluate((target) => {
          const p = window.__GAME_DEBUG__.getState().playerPosition;
          const f = window.scene.activeCamera.getForwardRay().direction;
          const norm = Math.hypot(f.x, f.z) || 1;
          const dx = target.x - p.x,
            dz = target.z - p.z,
            distance = Math.hypot(dx, dz);
          return {
            distance,
            px: p.x,
            pz: p.z,
            fx: f.x / norm,
            fz: f.z / norm,
            x: (dx * f.z - dz * f.x) / norm / distance,
            y: -(dx * f.x + dz * f.z) / norm / distance,
          };
        }, waypoint ?? target);
        if (waypoint && route.distance <= 1.5) {
          waypoint = null;
          best = Infinity;
          stalled = 0;
          continue;
        }
        if (!waypoint && route.distance <= radius) {
          this.log('gamepad-walk-to-build', { target, distance: route.distance });
          return;
        }
        if (route.distance < best - 0.05) {
          best = route.distance;
          stalled = 0;
        } else stalled++;
        if (stalled >= 20) {
          const dx = target.x - route.px,
            dz = target.z - route.pz,
            d = Math.hypot(dx, dz),
            sign = detours++ % 2 ? -1 : 1;
          waypoint = { x: route.px + ((sign * dz) / d) * 8, z: route.pz - ((sign * dx) / d) * 8 };
          this.log('gamepad-walk-detour', { target, waypoint, jump: true });
          const sx = (waypoint.x - route.px) / 8,
            sz = (waypoint.z - route.pz) / 8;
          await this.axes(
            axis(sx * route.fz - sz * route.fx),
            axis(-sx * route.fx - sz * route.fz)
          );
          await this.tap(0);
          best = Infinity;
          stalled = 0;
        } else {
          await this.axes(axis(route.x), axis(route.y));
          await this.page.waitForTimeout(100);
        }
      }
      throw Error('Controller walking could not reach the build work area');
    } finally {
      await this.axes();
    }
  }
}
