<script setup lang="ts">
import RichContent from './RichContent';
import Glyph from './Glyph.vue';
import type { Collection, Icon } from './navigation';
defineProps<{ list: Collection, icon: Icon }>();
</script>
<template>
  <div class="page-heading">
    <div><h1>{{ list.title }}</h1><p>{{ list.description }}</p></div>
    <div class="page-actions">
      <button v-for="action in list.actions" :key="action.name" :data-action="action.name"
        class="btn" :class="action.secondary ? 'secondary' : 'primary'">
        <Glyph :icon="icon" :name="action.glyph"/>{{ action.label }}
      </button>
    </div>
  </div>
  <div v-if="list.search !== undefined && (list.rows.length > 1 || list.search)" class="list-search">
    <input id="list-search" type="search" aria-label="Filtrer la liste" placeholder="Rechercher par titre, agent ou statut" :value="list.search">
    <span role="status"></span>
  </div>
  <section class="panel standalone">
    <div v-if="list.rows.length" class="rows">
      <div v-for="row in list.rows" :key="row.id" class="data-row">
        <component :is="row.href ? 'a' : row.action ? 'button' : 'div'" class="row-main"
          :href="row.href" :data-action="row.action" :data-id="row.id">
          <span v-if="row.avatar" class="avatar" :class="row.avatar">{{ [...row.title][0]?.toUpperCase() }}</span>
          <span v-else class="tile" :class="row.tone || 'lilac'"><Glyph :icon="icon" :name="row.glyph"/></span>
          <span class="row-text"><strong>{{ row.title }}</strong><small>{{ row.subtitle }}</small></span>
          <span v-if="row.badge" class="chip" :class="row.badge[1]">{{ row.badge[0] }}</span>
          <Glyph v-if="row.href || row.action === 'agent' || row.action === 'run-detail'" name="chevron" :icon="icon"/>
        </component>
        <div v-if="row.buttons?.length" class="page-actions" :class="{ 'repo-actions': list.kind === 'repos' }">
          <button v-for="button in row.buttons" :key="button.name" :data-action="button.name" :data-id="row.id" class="btn secondary">
            <Glyph v-if="button.glyph" :icon="icon" :name="button.glyph"/>{{ button.label }}
          </button>
        </div>
        <template v-if="row.active !== undefined">
          <button class="icon-btn schedule-run" data-action="schedule-now" :data-id="row.id" :aria-label="'Lancer maintenant · ' + row.title" title="Lancer maintenant"><Glyph name="play" :icon="icon"/></button>
          <button class="switch" role="switch" :aria-checked="row.active" :aria-label="row.title" data-action="toggle" :data-id="row.id"><span></span></button>
        </template>
      </div>
    </div>
    <div v-else class="empty">
      <span class="tile lilac"><Glyph :icon="icon" :name="list.empty[0]"/></span>
      <strong>{{ list.empty[1] }}</strong><p>{{ list.empty[2] }}</p>
    </div>
  </section>
  <RichContent v-if="list.usage" :html="list.usage"/>
</template>
