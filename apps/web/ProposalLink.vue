<script setup lang="ts">
import ViewContent from './ViewContent';
import Glyph from './src/glyph.js';
import type { Decisions } from './navigation';
defineProps<{ item: Decisions['rows'][number] }>();
</script>
<template>
  <component :is="item.href ? 'a' : 'button'" class="data-row interactive" :href="item.href"
    :data-action="item.href ? undefined : 'proposal'" :data-id="item.id">
    <ViewContent tag="span" :nodes="item.avatar"/>
    <span class="row-text"><strong>{{ item.title }}</strong><small>{{ item.subtitle }}</small></span><Glyph name="chevron"/>
  </component>
</template>
