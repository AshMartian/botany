<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { sharedActive } from '@/services/shared/WorldScope';
import { sharedStatus } from '@/services/shared/SharedClient';
import { EMOTES, type ChatMessage } from '@/services/shared/SocialTypes';
import {
  socialState as social,
  socialCommand,
  rememberMessage,
  performEmote,
  emoteSlot,
} from '@/services/shared/SocialClient';
import { chatCommand } from '@/services/shared/ChatCommands';
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import { gamepadUI } from '@/services/GamepadState';
import { isMovementBlocked } from '@/models/playerSelf/ControllerJoystick';
import { useAppStore } from '@/stores/appStore';
import { useMachineStore } from '@/stores/machineStore';
import { useDialogFocus } from './useDialogFocus';
const app = useAppStore(),
  shared = sharedActive();
const panel = ref<HTMLElement | null>(null),
  input = ref<HTMLInputElement | null>(null),
  log = ref<HTMLElement | null>(null);
const open = computed(() => social.chatOpen || social.wheelOpen);
const trap = useDialogFocus(open, panel);
const feedback = ref('');
const unread = ref(false);
let followMessages = true;
function readScroll() {
  const el = log.value;
  if (!el) return;
  followMessages = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  if (followMessages) unread.value = false;
}
function latestMessages() {
  followMessages = true;
  unread.value = false;
  if (log.value) log.value.scrollTop = log.value.scrollHeight;
}
const draft = ref(''),
  channel = ref<'global' | 'local'>('global'),
  busy = ref(false),
  help = ref(false);
const connected = computed(() => ['connected', 'saving'].includes(sharedStatus.connection));
const messages = computed(() => social.messages.slice(-80));
let receipt: { key: string; id: string } | undefined;
async function send() {
  if (busy.value || !connected.value) return;
  try {
    feedback.value = '';
    const command = chatCommand(draft.value, channel.value, social.players);
    if ('emote' in command) {
      await performEmote(command.emote!);
      draft.value = '';
      return;
    }
    if (command.channel !== 'dm') channel.value = command.channel;
    if (!command.text) {
      draft.value = '';
      social.error = '';
      return;
    }
    const key = JSON.stringify(command);
    if (receipt?.key !== key) receipt = { key, id: crypto.randomUUID() };
    busy.value = true;
    rememberMessage(await socialCommand('chat', { ...command, requestId: receipt!.id }));
    receipt = undefined;
    if (command.kind === 'agent-control') feedback.value = 'Goal request sent';
    draft.value = '';
    social.error = '';
  } catch (error) {
    social.error = (error as Error).message;
  } finally {
    busy.value = false;
    nextTick(() => input.value?.focus());
  }
}
function close() {
  social.chatOpen = false;
  social.wheelOpen = false;
}
watch(open, (show) => {
  if (show) {
    window.dispatchEvent(new Event('blur'));
    if (document.pointerLockElement) document.exitPointerLock?.();
  } else social.selected = -1;
});
watch(
  () => social.wheelOpen,
  (show) => {
    if (show) {
      social.error = '';
      feedback.value = '';
    }
    if (show)
      nextTick(() =>
        panel.value?.querySelector<HTMLElement>('.wheel-close')?.focus({ preventScroll: true })
      );
  }
);
watch(
  () => social.selected,
  (slot) => {
    if (!social.wheelOpen) return;
    nextTick(() =>
      panel.value
        ?.querySelector<HTMLElement>(slot < 0 ? '.wheel-close' : `[data-emote-slot="${slot}"]`)
        ?.focus({ preventScroll: true })
    );
  }
);
watch(
  () => social.chatOpen,
  (show) => {
    if (show)
      nextTick(() => {
        latestMessages();
        input.value?.focus();
      });
  }
);
watch(
  () => social.messages.at(-1)?.id,
  () => {
    const el = log.value;
    const top = el?.getBoundingClientRect().top ?? 0;
    const anchor =
      !followMessages && el
        ? Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]')).find(
            (row) => row.getBoundingClientRect().bottom > top
          )
        : undefined;
    const id = anchor?.dataset.messageId;
    const offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
    nextTick(() => {
      if (!log.value) return;
      if (followMessages) latestMessages();
      else {
        unread.value = true;
        const row = Array.from(log.value.querySelectorAll<HTMLElement>('[data-message-id]')).find(
          (row) => row.dataset.messageId === id
        );
        if (row)
          log.value.scrollTop +=
            row.getBoundingClientRect().top - log.value.getBoundingClientRect().top - offset;
      }
    });
  }
);
watch(
  () => app.menuOpen,
  (show) => {
    if (show) close();
  }
);
function key(event: KeyboardEvent) {
  if (!shared || gamepadUI.editing) return;
  const code = gameplayCode(event);
  if (open.value) {
    if (event.type === 'keydown') {
      if (code === 'Escape' || (social.wheelOpen && code === 'KeyH')) {
        event.preventDefault();
        close();
      } else if (social.wheelOpen && /^Digit[1-6]$/.test(code)) {
        event.preventDefault();
        void performEmote(EMOTES[Number(code.slice(-1)) - 1].id);
      } else if (social.wheelOpen && code === 'Enter' && social.selected >= 0) {
        event.preventDefault();
        void performEmote(EMOTES[social.selected].id);
      } else trap(event);
    }
    event.stopImmediatePropagation();
  } else if (
    event.type === 'keydown' &&
    !event.repeat &&
    acceptsShortcut(event) &&
    !isMovementBlocked() &&
    !useMachineStore().isOpen &&
    !app.touchNavigationOpen
  ) {
    if (
      code === 'Enter' &&
      event.target instanceof Element &&
      event.target.closest('button,a[href],summary,[role=button]')
    )
      return;
    if (code === 'Enter' || code === 'KeyH') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (code === 'Enter') social.chatOpen = true;
      else social.wheelOpen = true;
    }
  }
}
window.addEventListener('keydown', key, true);
window.addEventListener('keyup', key, true);
onBeforeUnmount(() => {
  window.removeEventListener('keydown', key, true);
  window.removeEventListener('keyup', key, true);
  close();
});
function mouse(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return;
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  social.selected = emoteSlot(
    (event.clientX - box.x - box.width / 2) / 90,
    (event.clientY - box.y - box.height / 2) / 90
  );
}
function pickSelected(event: MouseEvent) {
  if (event.target === event.currentTarget && social.selected >= 0)
    void performEmote(EMOTES[social.selected].id);
}
function messagePrefix(message: ChatMessage) {
  const audience =
    message.channel === 'dm'
      ? `DM → ${message.target === social.self ? 'you' : message.targetName}`
      : message.channel;
  return `${message.kind === 'agent-control' ? 'Goal request · ' : ''}${audience}`;
}
function whisper(id: string) {
  draft.value = `/w ${id} `;
  social.error = '';
  input.value?.focus();
}
</script>
<template>
  <template v-if="shared">
    <aside
      v-if="!app.isMobile && !open && !app.menuOpen && !app.mapOpen"
      class="social-peek no_focus_game"
      aria-label="Colony communication"
      @pointerdown.stop
    >
      <div class="peek-log" aria-live="polite">
        <p v-for="message in social.messages.slice(-3)" :key="message.id">
          <span class="channel">{{ messagePrefix(message) }}</span> <b>{{ message.name }}:</b>
          {{ message.text }}
        </p>
      </div>
      <div>
        <button @click="social.chatOpen = true">Chat <kbd>Enter</kbd></button
        ><button @click="social.wheelOpen = true">Emotes <kbd>H</kbd></button>
      </div>
    </aside>
    <Teleport to="body">
      <div v-if="open" class="social-backdrop" @pointerdown.stop.prevent="close" />
      <section
        v-if="open"
        ref="panel"
        class="colony-social no_focus_game"
        :class="{ wheel: social.wheelOpen }"
        role="dialog"
        aria-modal="true"
        :aria-label="social.wheelOpen ? 'Emotes' : 'Colony chat'"
        tabindex="-1"
        @pointerdown.stop
        @click.stop
        @contextmenu.prevent
      >
        <template v-if="social.chatOpen">
          <header>
            <strong>Colony chat</strong
            ><button @click="help = !help" :aria-expanded="help" aria-label="Chat commands">
              ?</button
            ><button
              @click="
                social.chatOpen = false;
                social.wheelOpen = true;
              "
            >
              Emotes</button
            ><button @click="close" aria-label="Close chat">×</button>
          </header>
          <p v-if="help" class="help">
            /global · /local · /w "Callsign" message · /emote wave · /goal "Callsign" objective (or
            --pause / --resume)
          </p>
          <details>
            <summary>{{ social.players.length }} online</summary>
            <div class="roster">
              <button
                v-for="player in social.players.filter((p) => p.id !== social.self)"
                :key="player.id"
                @click="whisper(player.id)"
              >
                {{ player.name }} <small>{{ player.id.slice(-6) }}</small>
              </button>
            </div>
          </details>
          <div
            ref="log"
            class="chat-log"
            @scroll="readScroll"
            role="log"
            aria-live="polite"
            aria-label="Messages"
          >
            <p v-for="message in messages" :key="message.id" :data-message-id="message.id">
              <span class="channel">{{ messagePrefix(message) }}</span>
              <b dir="auto">{{ message.name }}:</b> <span dir="auto">{{ message.text }}</span>
            </p>
            <p v-if="!messages.length" class="empty">Say hello to your crew.</p>
          </div>
          <button v-if="unread" class="new-messages" @click="latestMessages">New messages ↓</button>
          <form @submit.prevent="send">
            <label class="sr-only" for="chat-channel">Chat channel</label
            ><select id="chat-channel" v-model="channel">
              <option value="global">Global</option>
              <option value="local">Local · nearby</option></select
            ><label class="sr-only" for="colony-message">Message</label
            ><input
              id="colony-message"
              ref="input"
              v-model="draft"
              maxlength="500"
              autocomplete="off"
              placeholder="Message"
              :disabled="busy"
            /><button :disabled="busy || !draft.trim() || !connected">
              {{ busy ? 'Sending…' : 'Send' }}
            </button>
          </form>
        </template>
        <template v-else>
          <div class="emote-wheel" @pointermove="mouse" @click="pickSelected">
            <button
              v-for="(emote, i) in EMOTES"
              :key="emote.id"
              class="emote"
              :data-emote-slot="i"
              :aria-current="social.selected === i ? 'true' : undefined"
              @focus="social.selected = i"
              :disabled="social.emotePending || !connected"
              :class="{ selected: social.selected === i }"
              :style="{
                '--x': Math.sin((i * Math.PI) / 3) * 108 + 'px',
                '--y': -Math.cos((i * Math.PI) / 3) * 108 + 'px',
              }"
              @pointerenter="
                social.selected = i;
                ($event.currentTarget as HTMLElement).focus({ preventScroll: true });
              "
              @click="performEmote(emote.id)"
            >
              <span aria-hidden="true">{{ emote.glyph }}</span
              ><span>{{ i + 1 }} {{ emote.label }}</span>
            </button>
            <button
              class="wheel-close"
              @focus="social.selected = -1"
              @click="social.emote && !social.emotePending ? performEmote(null) : close()"
              :aria-label="social.emote && !social.emotePending ? 'Stop emote' : 'Cancel emote'"
            >
              {{ social.emote && !social.emotePending ? '■' : '×' }}
            </button>
          </div>
          <p class="wheel-hint">
            {{
              social.emotePending
                ? 'Playing…'
                : 'H / R3 · stick to choose · A to play · B to cancel'
            }}
          </p>
        </template>
        <p v-if="feedback" role="status" class="help">{{ feedback }}</p>
        <p v-if="social.error" class="error" role="alert">{{ social.error }}</p>
        <p v-else-if="!connected" class="error" role="status">Reconnect to send.</p>
      </section>
    </Teleport>
  </template>
</template>
<style scoped>
.social-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1199;
  background: transparent;
}
.social-peek,
.colony-social {
  font:
    14px/1.4 Arial,
    sans-serif;
  text-transform: none;
  letter-spacing: normal;
  color: #e3f0f7;
  box-sizing: border-box;
}
.social-peek {
  position: absolute;
  left: max(12px, env(safe-area-inset-left));
  bottom: 112px;
  z-index: 104;
  width: min(310px, 25vw);
  pointer-events: none;
}
.peek-log {
  max-height: 100px;
  overflow: hidden;
  text-shadow:
    0 1px 3px #000,
    0 0 4px #000;
  background: #081928b8;
  border-radius: 6px;
  padding: 4px 8px;
  overflow-wrap: anywhere;
}
.peek-log:empty {
  display: none;
}
.peek-log p {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin: 3px 0;
  font-size: 13px;
}
.social-peek > div:last-child {
  display: flex;
  gap: 4px;
  pointer-events: auto;
}
button,
input,
select {
  font: inherit;
  color: inherit;
  border: 1px solid #496877;
  border-radius: 6px;
  background: #18394c;
  min-height: 44px;
  box-sizing: border-box;
}
button {
  cursor: pointer;
  padding: 6px 10px;
}
button:focus-visible,
input:focus-visible,
select:focus-visible {
  outline: 2px solid #89e3e7;
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
kbd {
  font: 11px monospace;
  color: #bcd3dc;
}
.colony-social {
  position: fixed;
  z-index: 1200;
  left: max(12px, env(safe-area-inset-left));
  bottom: max(100px, env(safe-area-inset-bottom));
  width: min(440px, calc(100vw - 24px));
  max-height: calc(100dvh - 32px);
  padding: 8px;
  background: #102331f5;
  border: 1px solid #496877;
  border-radius: 9px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  box-shadow: 0 6px 24px #0006;
}
header {
  display: flex;
  gap: 4px;
  align-items: center;
}
header strong {
  margin-right: auto;
}
header button {
  min-width: 44px;
  padding: 4px 10px;
}
.help,
.error {
  margin: 0;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.error {
  color: #ffd2ad;
}
.chat-log {
  height: 190px;
  min-height: 48px;
  overflow: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
}
.new-messages {
  align-self: flex-end;
  width: auto;
}
.chat-log p {
  margin: 4px 0;
}
.channel {
  margin-right: 4px;
  font-size: 11px;
  color: #a9cedc;
}
.empty {
  color: #bcd3dc;
}
.roster {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  max-height: 90px;
  overflow: auto;
}
.roster small {
  color: #bcd3dc;
  font-size: 10px;
}
summary {
  min-height: 44px;
  display: flex;
  align-items: center;
  cursor: pointer;
}
form {
  display: flex;
  gap: 4px;
}
input {
  min-width: 0;
  flex: 1;
  padding: 6px 8px;
}
select {
  max-width: 100px;
  font-size: 12px;
}
form button {
  background: #24596b;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  clip-path: inset(50%);
  overflow: hidden;
}
.colony-social.wheel {
  left: 50%;
  top: 50%;
  bottom: auto;
  transform: translate(-50%, -50%);
  width: 340px;
  max-width: 100vw;
  border: 0;
  background: none;
  box-shadow: none;
  padding: 0;
  align-items: center;
  pointer-events: none;
}
.emote-wheel {
  position: relative;
  flex: none;
  width: 330px;
  height: 330px;
  border-radius: 50%;
  background: radial-gradient(circle, transparent 0 55px, #102331e8 57px 100%);
  border: 1px solid #496877;
  pointer-events: auto;
}
.emote {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(calc(-50% + var(--x)), calc(-50% + var(--y)));
  width: 96px;
  height: 58px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2px;
  font-size: 13px;
}
.emote > span:first-child {
  font-size: 20px;
  line-height: 24px;
}
.emote.selected {
  background: #24596b;
  border-color: #89e3e7;
  outline: 2px solid #89e3e7;
}
.wheel-close {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 44px;
  border-radius: 50%;
  font-size: 22px;
  background: #102331d9;
}
.wheel-hint {
  margin: 0;
  background: #102331ed;
  border-radius: 5px;
  padding: 4px 8px;
  text-align: center;
  font-size: 12px;
  max-width: 300px;
}
@media (min-width: 701px) and (pointer: fine) {
  .colony-social:not(.wheel) {
    width: min(420px, calc(50vw - 24px));
  }
}
@media (max-width: 700px), (pointer: coarse) {
  .colony-social {
    left: max(8px, env(safe-area-inset-left));
    right: max(8px, env(safe-area-inset-right));
    bottom: max(8px, env(safe-area-inset-bottom));
    width: auto;
    max-height: calc(100dvh - 16px);
  }
  .chat-log {
    height: 140px;
  }
  .colony-social.wheel {
    left: 50%;
    right: auto;
    bottom: auto;
    width: 340px;
  }
  .colony-social:not(.wheel) {
    font-size: 13px;
    padding: 6px;
  }
  .help {
    font-size: 12px;
  }
  form :is(input, select) {
    font-size: 16px;
  }
}
@media (max-height: 430px) {
  /* The ring scales to90%; preserve a44px centre hit target. */
  .wheel-close {
    width: 50px;
    min-height: 50px;
  }
  .colony-social:not(.wheel) {
    top: 8px;
    bottom: 8px;
    max-height: none;
    width: min(480px, calc(100vw - 16px));
  }
  .chat-log {
    flex: 1;
    height: auto;
  }
  .colony-social.wheel {
    gap: 0;
  }
  .emote-wheel {
    transform: scale(0.9);
    margin: -16px;
  }
  .wheel-hint {
    font-size: 11px;
  }
}
</style>
