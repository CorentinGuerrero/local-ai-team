<script setup lang="ts">
import VideoEditor from './VideoEditor.vue';
import Glyph from './src/glyph.js';
import ViewContent from './ViewContent';
import type { DialogContent } from './src/dialog';
defineProps<{ content: DialogContent }>();
</script>
<template>
  <div class="dialog-header">
    <div><h2 id="dialog-title">{{ content.title }}</h2><p v-if="content.subtitle">{{ content.subtitle }}</p></div>
    <button class="icon-btn" data-action="close" type="button" aria-label="Fermer"><Glyph name="close"/></button>
  </div>
  <form v-if="content.submit" id="action-form">
    <div v-if="content.video" class="form-fields"><VideoEditor :draft="content.video"/></div>
    <ViewContent v-else class="form-fields" :nodes="content.body"/>
    <p class="form-error" role="alert" hidden></p>
    <div class="form-actions">
      <button class="btn secondary" type="button" data-action="close">Annuler</button>
      <button class="btn primary" type="submit">{{ content.submit }}</button>
    </div>
  </form>
  <ViewContent v-else class="dialog-content" :nodes="content.body"/>
</template>
