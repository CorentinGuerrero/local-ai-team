<script setup lang="ts">
import RichContent from './RichContent';
import Glyph from './Glyph.vue';
import type { Work } from './navigation';
defineProps<{ work: Work }>();
</script>
<template>
  <div class="page-heading">
    <div><h1>Travaux</h1><p>Retrouve tes missions ou lance un nouveau travail.</p></div>
    <div class="page-actions">
      <a v-if="work.board" class="btn secondary" :href="'/missions?project=' + encodeURIComponent(work.id)">Suivi en direct</a>
      <button class="btn secondary" data-action="task-pull"><Glyph name="branch" :icon="work.icon"/>Relire une PR</button>
      <button class="btn secondary" data-action="task-issue"><Glyph name="inbox" :icon="work.icon"/>Depuis une issue</button>
      <button class="btn secondary" data-action="task-code"><Glyph name="changes" :icon="work.icon"/>Mission sans plan</button>
      <button v-if="!work.preview" class="btn primary" data-action="goal-new"><Glyph name="plus" :icon="work.icon"/>Confier un objectif</button>
    </div>
  </div>
  <div v-if="work.count > 1 || work.search" class="list-search">
    <input id="list-search" type="search" aria-label="Filtrer la liste" placeholder="Rechercher par titre, agent ou statut" :value="work.search">
    <span role="status"></span>
  </div>
  <section class="panel">
    <div class="panel-heading"><div><h2>Objectifs</h2><p>Le responsable prépare le plan, le développeur livre, un autre agent relit.</p></div></div>
    <RichContent class="rows" :html="work.goals"/>
  </section>
  <div class="spacer"></div>
  <section class="panel">
    <div class="panel-heading"><div><h2>Missions de code</h2><p>Les missions lancées directement depuis une issue, une PR à relire ou sans plan.</p></div></div>
    <RichContent :html="work.tasks"/>
  </section>
</template>
