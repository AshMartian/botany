<template>
  <main class="mission-home">
    <div class="home-stars" aria-hidden="true"></div>
    <div class="home-planet" aria-hidden="true"></div>
    <header>
      <span class="home-brand">TT <i>/</i> TERRAFORM TOGETHER</span
      ><button @click="app.goToSettingsPage()">
        <WorldBuildIcon name="settings" />
        Settings
      </button>
    </header>
    <div class="home-content">
      <p class="home-eyebrow">MARS / A SHARED FUTURE</p>
      <h1>A world<br />worth building.</h1>
      <p class="home-intro">
        Survey a quiet planet. Build a living network.<br />Turn the red world green, together.
      </p>
      <div class="home-actions">
        <div class="play">
          <button class="button home-primary" @click="app.goToLevelPage('1')">
            <WorldBuildIcon name="play" />
            {{ $t('message.play') }} <span>↗</span>
          </button>
        </div>
        <a v-if="showDemos" class="habitat-link" href="/habitat-tour.html?shift">
          Explore the habitat <span aria-hidden="true">↗</span>
        </a>
        <div class="play">
          <button class="button" @click="app.goToPlayWithFriendsPage()">
            <WorldBuildIcon name="add" />
            {{ $t('message.play_with_friends') }} <span>+</span>
          </button>
        </div>
      </div>
      <p class="home-hint">Solo saves stay on this device. Shared colonies save on Ashbox.</p>
    </div>
    <footer>
      <div><b>01 / SURVEY</b><span>Find your place on Mars.</span></div>
      <div><b>02 / BUILD</b><span>Connect a surface network.</span></div>
      <div><b>03 / TERRAFORM</b><span>Grow a world that lasts.</span></div>
      <p>IN MISSION <kbd>M</kbd> ORBITAL ATLAS</p>
    </footer>
  </main>
</template>
<script setup lang="ts">
import WorldBuildIcon from './gui/WorldBuildIcon.vue';
import { useAppStore } from '@/stores/appStore';
const app = useAppStore();
const showDemos = import.meta.env.VUE_APP_DEMOS !== false;
</script>
<style scoped>
.mission-home {
  position: relative;
  height: 100vh;
  height: 100dvh;
  overflow-x: hidden;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  background: radial-gradient(ellipse at 90% 30%, #162a36, #060d18 65%);
  color: #e8f0f2;
  font:
    14px/1.6 Arial,
    sans-serif;
}
.home-stars {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.7;
  background-image:
    radial-gradient(1px 1px at 13px 17px, #dceeff 70%, transparent),
    radial-gradient(1px 1px at 107px 83px, #9aaac7 50%, transparent),
    radial-gradient(1.5px 1.5px at 63px 43px, #b1c3cf 40%, transparent);
  background-size:
    221px 173px,
    337px 271px,
    419px 397px;
}
.home-planet {
  position: absolute;
  width: 78vw;
  height: 78vw;
  max-width: 1100px;
  max-height: 1100px;
  right: -26vw;
  top: 7vh;
  border-radius: 50%;
  background: url('/resources/images/mars/mars_2k_color.jpg') center / auto 100%;
  box-shadow:
    inset 45px -10px 100px 40px #030910,
    inset -25px 0 50px #ebc0a377,
    -5px 0 30px #8fb6c522;
  transform: rotate(-17deg);
  pointer-events: none;
  opacity: 0.9;
}
header {
  position: relative;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 28px 5vw;
}
.home-brand {
  font: 12px monospace;
  letter-spacing: 2px;
}
.home-brand i {
  color: #7ba5b4;
  margin: 0 12px;
}
button {
  font: inherit;
  color: #c5dce7;
  border: 1px solid #506677;
  background: #11222ec9;
  border-radius: 5px;
  padding: 10px 20px;
  cursor: pointer;
}
button:hover {
  background: #294452;
}
button:focus-visible {
  outline: 2px solid #b2efff;
  outline-offset: 4px;
}
.home-content {
  position: relative;
  padding: 5vh 8vw 7vh;
  flex: 1;
}
.home-eyebrow {
  color: #a2c8d1;
  font: 11px monospace;
  letter-spacing: 3px;
}
h1 {
  font-size: clamp(48px, 6vw, 90px);
  line-height: 1.04;
  letter-spacing: -3px;
  font-weight: 400;
  margin: 27px 0;
}
.home-intro {
  font-size: 17px;
  line-height: 1.8;
  color: #abbfc9;
}
.home-actions {
  margin-top: 32px;
  width: 330px;
  max-width: 100%;
}
.habitat-link {
  box-sizing: border-box;
  color: #cae5eb;
  text-decoration: none;
  background: #142936cf;
  border: 1px solid #537787;
  border-radius: 8px;
}
.habitat-link:hover {
  background: #224455;
}
.home-actions .habitat-link,
.home-actions button {
  display: flex;
  justify-content: space-between;
  width: 100%;
  margin: 12px 0;
  padding: 15px 20px;
  text-align: left;
}
.home-primary {
  background: #b0dce7;
  color: #112b38;
  border-color: #b0dce7;
  font-weight: 600;
}
.home-primary:hover {
  background: #d4f1f8;
}
.home-hint {
  color: #819aa9;
  font-size: 11px;
  margin-top: 20px;
}
footer {
  position: relative;
  display: flex;
  gap: 40px;
  padding: 25px 5vw;
  border-top: 1px solid #304253;
  background: #08121bc9;
}
footer div {
  display: flex;
  flex-direction: column;
}
footer b {
  font: 10px monospace;
  letter-spacing: 1.4px;
  color: #bdd1da;
}
footer span {
  color: #7e98a8;
  font-size: 12px;
  margin-top: 5px;
}
footer p {
  margin-left: auto;
  font: 10px monospace;
  color: #adc6d2;
}
kbd {
  padding: 4px 6px;
  border: 1px solid #547483;
  margin: 0 6px;
}
@media (max-width: 700px) {
  .home-planet {
    width: 110vw;
    height: 110vw;
    right: -60vw;
    top: 23vh;
    opacity: 0.5;
  }
  header {
    padding: 20px;
  }
  .home-brand {
    font-size: 9px;
    letter-spacing: 1px;
  }
  header button {
    font-size: 12px;
    padding: 7px 10px;
  }
  .home-content {
    padding: 5vh 7vw;
  }
  footer {
    padding: 20px;
    gap: 15px;
    flex-wrap: wrap;
  }
  footer p {
    width: 100%;
    margin: 0;
  }
  footer span {
    font-size: 10px;
  }
  footer b {
    font-size: 9px;
  }
}
</style>
