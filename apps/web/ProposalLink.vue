<script setup lang="ts">
import RichContent from './RichContent';
import Glyph from './Glyph.vue';
import type { Icon, Decisions } from './navigation';
defineProps<{ item: Decisions['rows'][number], icon: Icon }>();
</script>
<template>
  <component :is="item.href ? 'a' : 'button'" class="data-row interactive" :href="item.href"
    :data-action="item.href ? undefined : 'proposal'" :data-id="item.id">
    <RichContent tag="span" :html="item.avatar"/>
    <span class="row-text"><strong>{{ item.title }}</strong><small>{{ item.subtitle }}</small></span><Glyph name="chevron" :icon="icon"/>
  </component>
</template>
