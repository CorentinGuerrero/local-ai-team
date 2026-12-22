<script setup lang="ts">
import Glyph from './Glyph.vue';
import type { Navigation } from './navigation';
defineProps<{ nav: Navigation }>();
</script>
<template>
  <div class="breadcrumbs">
    <button data-action="menu" class="icon-btn mobile-menu" aria-controls="sidebar" aria-label="Ouvrir la navigation" :aria-expanded="nav.open">
      <Glyph name="menu" :icon="nav.icon"/>
    </button>
    <template v-if="nav.project && !nav.personal"><span>Projets</span><Glyph name="chevron" :icon="nav.icon"/></template>
    <strong>{{ nav.project?.name || 'Projets' }}</strong>
  </div>
  <div v-if="nav.project" class="top-actions">
    <span v-if="nav.project.sample" class="chip sample">Projet d’exemple</span>
    <button v-if="!nav.personal" class="icon-btn" data-action="edit-project" aria-label="Réglages du projet" title="Réglages du projet">
      <Glyph name="edit" :icon="nav.icon"/>
    </button>
  </div>
</template>
