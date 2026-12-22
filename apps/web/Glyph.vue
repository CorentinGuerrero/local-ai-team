<script setup lang="ts">
// Only the application's fixed SVG catalogue is accepted here.
defineProps<{ name: string, icon: (name: string) => string }>();
</script>
<template>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
    stroke-linejoin="round" aria-hidden="true" v-html="icon(name).replace(/^<svg[^>]*>|<\/svg>$/g, '')"></svg>
</template>
