<script setup lang="ts">
import RichContent from './RichContent';
import ProposalLink from './ProposalLink.vue';
import Glyph from './Glyph.vue';
import type { Decisions, Icon } from './navigation';
defineProps<{ inbox: Decisions, icon: Icon }>();
</script>
<template>
  <div class="page-heading">
    <div><h1>À décider</h1><p>Les plans, missions et propositions qui attendent ta réponse.</p></div>
    <label class="inbox-scope">Afficher <select id="inbox-scope" :value="inbox.scope">
      <option v-for="[key,name] in inbox.scopes" :key="key" :value="key">{{ name }}</option>
    </select></label>
  </div>
  <section v-if="inbox.plans" class="panel">
    <div class="panel-heading"><div><h2>Plans et missions</h2><p>Une réponse, une validation ou une publication attend.</p></div></div>
    <RichContent class="rows decision-list" :html="inbox.plans"/>
  </section>
  <RichContent v-if="inbox.saved" :html="inbox.saved"/>
  <div class="tabs" aria-label="Filtrer les propositions">
    <button v-for="tab in inbox.tabs" :key="tab.key" data-action="filter" :data-id="tab.key" :aria-pressed="inbox.filter === tab.key">{{ tab.name }} <span>{{ tab.count }}</span></button>
  </div>
  <section :key="inbox.scope + inbox.filter" class="panel standalone">
    <div v-if="inbox.batch" class="batch-bar" role="toolbar" aria-label="Décider sur la sélection">
      <label class="check-field"><input type="checkbox" data-select-all> Tout sélectionner</label>
      <button class="btn secondary" data-action="batch-decision" data-status="dismissed" disabled>Écarter la sélection</button>
      <button class="btn primary" data-action="batch-decision" data-status="accepted" disabled><Glyph name="check" :icon="icon"/>Retenir la sélection</button>
    </div>
    <div v-if="inbox.rows.length" class="rows decision-list">
      <template v-for="item in inbox.rows" :key="item.project + '/' + item.id">
        <div v-if="inbox.batch" class="decision-row" :data-decision="item.id" :data-project="item.project">
          <input type="checkbox" class="row-select" data-select :aria-label="'Sélectionner · ' + item.title">
          <ProposalLink :item="item" :icon="icon"/>
          <button v-for="choice in inbox.choices" :key="choice.status" class="icon-btn quick-decision" data-action="quick-decision"
            :data-status="choice.status" :data-id="item.id" :data-project="item.project" :aria-label="choice.label + ' · ' + item.title" :title="choice.label">
            <Glyph :name="choice.glyph" :icon="icon"/>
          </button>
        </div>
        <ProposalLink v-else :item="item" :icon="icon"/>
      </template>
    </div>
    <div v-else class="empty"><span class="tile lilac"><Glyph name="inbox" :icon="icon"/></span><strong>Rien à décider ici</strong><p>Les propositions des agents arrivent ici. Tu les retiens ou tu les écartes.</p></div>
  </section>
  <p v-if="inbox.batch" class="note shortcuts"><kbd>j</kbd> et <kbd>k</kbd> pour naviguer, <kbd>Entrée</kbd> pour ouvrir, <kbd>x</kbd> pour sélectionner, <kbd>a</kbd> pour retenir, <kbd>e</kbd> pour écarter.</p>
</template>
