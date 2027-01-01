<template>
  <svg
    class="toc-chevron"
    viewBox="0 0 15 15"
    aria-hidden="true"
  >
    <path
      d="M5.2 3.5 9.2 7.5l-4 4"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
</template>

<style scoped>
.toc-chevron {
  width: 15px;
  height: 15px;
  flex: none;
}
.el-tree-node__expand-icon:not(.is-leaf) .toc-chevron {
  color: var(--outline-chevron, currentColor);
}
.el-tree-node__expand-icon:not(.is-leaf):hover .toc-chevron {
  color: var(--ui-ink);
}
</style>
