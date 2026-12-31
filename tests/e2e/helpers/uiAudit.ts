import { writeFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';

// Collect review candidates, not verdicts. A large tile may show essential art and
// a long paragraph may be intentionally expanded. Check the matching screenshot.
export async function captureUi(page: Page, info: TestInfo, name: string, quality?: number) {
  if (info.project.metadata.uiAudit) {
    const inventory = await page.evaluate(() => {
      function visible(el: HTMLElement) {
        const r = el.getBoundingClientRect();
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        let left = Math.max(0, r.left),
          right = Math.min(innerWidth, r.right);
        let top = Math.max(0, r.top),
          bottom = Math.min(innerHeight, r.bottom);
        for (let p = el.parentElement; p; p = p.parentElement) {
          const style = getComputedStyle(p);
          if (style.display === 'contents') continue;
          const parent = p.getBoundingClientRect();
          if (style.overflowX !== 'visible') {
            left = Math.max(left, parent.left);
            right = Math.min(right, parent.right);
          }
          if (style.overflowY !== 'visible') {
            top = Math.max(top, parent.top);
            bottom = Math.min(bottom, parent.bottom);
          }
        }
        return right > left && bottom > top;
      }
      const elements = (selector: string) =>
        [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
      const label = (el: HTMLElement) =>
        el.innerText.trim().replace(/\s+/g, ' ') || el.getAttribute('aria-label') || el.title;
      const bounds = (el: HTMLElement) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return {
          x: Math.round(x),
          y: Math.round(y),
          width: Math.round(width),
          height: Math.round(height),
        };
      };
      const siblings = new Map<Element, HTMLElement[]>();
      const buttons = elements('button,[role="button"],[role="tab"],summary').map((el) => {
        const parent = el.parentElement ?? el;
        const group = siblings.get(parent) ?? [];
        group.push(el);
        siblings.set(parent, group);
        const { x, y, width, height } = el.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
        return {
          label: label(el),
          ...bounds(el),
          large: height > 52,
          centerHit: !!hit && el.contains(hit),
        };
      });
      const groups = [...siblings.values()]
        .filter((g) => g.length >= 3)
        .map((g) => ({
          choices: g.map(label),
          rows: new Set(g.map((el) => bounds(el).y)).size,
        }));
      const prose = elements(
        'p, [role="status"], .tool-overlay .settings, .game-notices article'
      ).map((el) => {
        const text = label(el);
        return { text, ...bounds(el), words: text.split(/\s+/).filter(Boolean).length };
      });
      const navigation = elements(
        'header, [role="tablist"], .world-toolbar, .gameplay-action-dock'
      ).map((el) => ({ label: label(el), ...bounds(el) }));
      return { width: innerWidth, height: innerHeight, buttons, groups, prose, navigation };
    });
    await writeFile(info.outputPath(name + '.json'), JSON.stringify(inventory, null, 2) + '\n');
  }
  await page.screenshot({ path: info.outputPath(name), quality });
}

// Count trusted pointer activations from the visible control to the verified effect.
// Use one event stream for the whole interaction. Never count a tap twice or record field contents.
export async function countUiClicks(page: Page, touch: boolean | 'pointerup' = false) {
  // A terrain gesture consumes its compatibility click to avoid tapping through a new panel.
  const counter = await page.evaluateHandle((touch) => {
    // A pointerup handler can remove its button before touchend reaches the window.
    const input = touch === 'pointerup' ? touch : touch ? 'touchend' : 'click';
    let clicks = 0;
    const onClick = (event: UIEvent) => {
      if (event.isTrusted && (touch || event.detail > 0)) clicks++;
    };
    window.addEventListener(input, onClick, true);
    return {
      count: () => clicks,
      stop: () => window.removeEventListener(input, onClick, true),
    };
  }, touch);
  return {
    count: () => counter.evaluate((state) => state.count()),
    async stop() {
      await counter.evaluate((state) => state.stop());
      await counter.dispose();
    },
  };
}
