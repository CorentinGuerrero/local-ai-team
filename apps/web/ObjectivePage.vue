<script setup lang="ts">
import type { Screen, Icon } from './navigation';
import RichContent from './RichContent';
import Glyph from './Glyph.vue';
defineProps<{ goal: NonNullable<Screen['objective']>, icon: Icon }>();
</script>
<template>
  <a class="text-link back" :href="goal.discussion || '#work'"><Glyph name="arrow" :icon="icon"/>{{ goal.discussion ? 'Revenir à la discussion' : 'Tous les travaux' }}</a>
  <div class="page-heading">
    <div><h1>{{ goal.title }}</h1><p>{{ goal.label }}</p></div>
    <div v-if="goal.cancel || goal.waiting" class="page-actions">
      <button v-if="goal.cancel" class="btn secondary" data-action="goal-cancel" :data-id="goal.id">Annuler</button>
      <button v-if="goal.waiting" class="btn" :class="goal.question ? 'primary' : 'secondary'" data-action="goal-approve" :data-id="goal.id">
        <Glyph :icon="icon" :name="goal.question ? 'check' : 'edit'"/>{{ goal.question ? 'Répondre et lancer' : 'Ajuster le plan' }}
      </button>
      <button v-if="goal.waiting && !goal.question" class="btn primary" data-action="goal-launch" :data-id="goal.id"><Glyph :icon="icon" name="play"/>Lancer le développement</button>
    </div>
  </div>
  <p v-if="goal.progress" class="progress-note" role="status"><span class="pulse"></span>{{ goal.progress }}</p>
  <section v-if="goal.plan" class="panel">
    <div class="panel-heading"><div><h2>Plan du responsable</h2><p>{{ goal.draft ? 'Livraison autorisée en PR brouillon' : 'Rien n’est publié sans ta validation' }}</p></div></div>
    <p v-if="goal.question" class="note question">{{ goal.question }}</p>
    <RichContent :html="goal.plan"/>
    <p v-if="goal.answer">Décision · {{ goal.answer }}</p>
  </section>
  <section v-if="goal.task" class="panel">
    <div class="panel-heading"><div><h2>Mission de livraison</h2><p>Développement, tests et revue</p></div></div>
    <RichContent :html="goal.task"/>
  </section>
  <section v-if="goal.replace" class="panel">
    <div class="panel-heading"><div><h2>PR fermée sans fusion</h2><p>L’objectif reprend avec un nouveau plan.</p></div></div>
    <button class="btn primary" data-action="goal-replace-delivery" :data-id="goal.id"><Glyph :icon="icon" name="play"/>Préparer une autre livraison</button>
  </section>
  <section v-if="goal.verify" class="panel">
    <div class="panel-heading"><div><h2>Vérifier le résultat</h2><p>{{ goal.command ? 'La commande de vérification est prévue sur le commit fusionné de la PR.' : 'Vérifie le critère après application de la livraison.' }}</p></div></div>
    <div v-if="goal.check" class="result">{{ goal.check }}</div>
    <button v-if="goal.retry" class="btn secondary" data-action="goal-retry-criterion" :data-id="goal.id"><Glyph :icon="icon" name="play"/>Relancer la vérification</button>
    <button class="btn primary" data-action="goal-verify" :data-id="goal.id"><Glyph :icon="icon" name="check"/>Enregistrer le résultat</button>
  </section>
  <section v-if="goal.deliveries.length" class="panel">
    <div class="panel-heading"><h2>Historique des livraisons</h2></div>
    <details v-for="delivery in goal.deliveries" :key="delivery.href" class="issue-triage-row">
      <summary>{{ delivery.label }}</summary><p>{{ delivery.result }}</p><RichContent :html="delivery.plan"/>
      <a class="text-link" :href="delivery.href">Voir la mission<Glyph :icon="icon" name="arrow"/></a>
    </details>
  </section>
  <section v-if="goal.failed" class="panel">
    <div class="panel-heading"><div><h2>Plan interrompu</h2><p>{{ goal.error }}</p></div></div>
    <button class="btn secondary" data-action="goal-retry" :data-id="goal.id"><Glyph :icon="icon" name="play"/>Reprendre</button>
  </section>
  <section class="panel">
    <div class="panel-heading"><div><h2>Demande</h2><p>{{ goal.team }}</p></div></div>
    <RichContent :html="goal.instructions"/>
    <template v-if="goal.criterion"><p><strong>Critère de réussite</strong></p><p>{{ goal.criterion }}</p></template>
  </section>
  <RichContent v-if="goal.memory" :html="goal.memory"/>
  <details v-else-if="goal.lessons?.length" class="panel applied-memory"><summary>Mémoire transmise au responsable</summary>
    <ul><li v-for="(text, i) of goal.lessons" :key="i">{{ text }}</li></ul>
  </details>
  <RichContent v-if="goal.files" :html="goal.files"/>
</template>
