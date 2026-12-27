// Presentation fixture only: isolated form state, no simulation or inventory mutations.
import { createApp } from 'vue';
import AutomationControlsFixture from './AutomationControlsFixture.vue';
export function mount() {
  const host = document.createElement('div');
  host.id = 'automation-controls-fixture';
  document.body.append(host);
  host.style.cssText =
    'position:fixed;inset:0;z-index:2147482000;overflow:auto;background:#091a25;color:#e4f4fa;font:16px system-ui;padding:16px;box-sizing:border-box';
  createApp(AutomationControlsFixture).mount(host);
}
