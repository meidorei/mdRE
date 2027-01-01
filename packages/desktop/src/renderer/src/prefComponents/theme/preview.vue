<template>
  <svg
    class="theme-preview"
    :style="themePreviewStyle(name)"
    viewBox="0 0 300 150"
    fill="currentColor"
    aria-hidden="true"
  >
    <g
      stroke="currentColor"
      fill="none"
      opacity=".8"
    >
      <path d="M12 9h8m-8 3h8m-8 3h8M247 12h8m11-3h6v6h-6zM284 9l6 6m0-6-6 6" />
      <path
        d="M0 23.5h300"
        opacity=".15"
      />
    </g>
    <text
      x="150"
      y="15"
      font-size="9"
      text-anchor="middle"
    >mdRE.md</text>
    <path
      d="M0 24h72v126H0z"
      fill="var(--preview-sidebar)"
    />
    <rect
      x="6"
      y="47"
      width="60"
      height="14"
      rx="3"
      fill="var(--preview-accent)"
      opacity=".14"
    />
    <g
      fill="none"
      stroke-linecap="round"
      stroke-width="3"
    >
      <path
        d="M14 54h36"
        stroke="var(--preview-accent)"
      />
      <g
        stroke="currentColor"
        opacity=".28"
      >
        <path d="M14 38h43M20 70h36M20 83h28M14 99h38" />
        <path d="M96 70h172m-172 9h136" />
        <path d="M105 98h96m-89 23h62" />
      </g>
      <path
        d="M96 93v10"
        stroke="currentColor"
        opacity=".4"
        stroke-width="2"
      />
    </g>
    <text
      x="94"
      y="55"
      font-size="19"
      font-weight="700"
    >Markdown</text>
    <circle
      cx="100"
      cy="121"
      r="5.5"
      fill="var(--preview-accent)"
    />
    <path
      d="m97.5 121 1.7 1.8 3.6-3.8"
      fill="none"
      stroke="white"
      stroke-width="1.4"
    />
  </svg>
</template>

<script setup lang="ts">
import type { ApplicationTheme } from 'common/theme'
import { themePreviewStyle } from './previews'
defineProps<{ name: ApplicationTheme }>()
</script>

<style scoped>
.theme-preview {
  display: block;
  box-sizing: border-box;
  width: 100%;
  border-radius: 10px;
  box-shadow: 0 0 0 1px var(--ui-edge);
  transition: box-shadow var(--ui-feedback);
}
</style>
