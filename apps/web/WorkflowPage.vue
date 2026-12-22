<script setup lang="ts">
import type { Workflow } from './navigation';
import Glyph from './Glyph.vue';
import RichContent from './RichContent';
defineProps<{ model: Workflow, icon: (name: string) => string }>();
</script>
<template>
  <div class="page-heading"><div><h1>Workflow GitHub</h1><p>Définis jusqu’où l’équipe peut aller après la prise en charge d’une issue.</p></div></div>
  <section v-if="model.sample" class="panel standalone">
    <div class="empty"><span class="tile lilac"><Glyph :icon="icon" name="branch"/></span><strong>Configure un projet réel</strong>
      <p>{{ model.preview ? 'Lance le service local avec npm start pour activer ce workflow.' : 'Associe un clone GitHub pour activer ce workflow.' }}</p>
    </div>
    <div v-if="!model.preview" class="panel-cta"><button class="btn primary" data-action="project"><Glyph :icon="icon" name="plus"/>Créer un projet réel</button></div>
  </section>
  <section class="panel">
    <div class="panel-heading"><div><h2>Niveau d’autonomie</h2><p>Les agents prennent en charge les issues des dépôts sélectionnés.</p></div></div>
    <div class="workflow-body">
      <div class="workflow-steps"><span v-for="step in ['Issue','Développement','Tests','Revue','PR','CI et merge']" :key="step">{{ step }}</span></div>
      <dl><div v-for="[key, value] in model.rows" :key="key"><dt>{{ key }}</dt><dd>{{ value }}</dd></div></dl>
      <div v-if="!model.sample" class="page-actions">
        <button class="btn primary" data-action="autonomy"><Glyph :icon="icon" name="edit"/>Configurer</button>
        <button v-if="model.enabled" class="btn secondary" data-action="workflow-pause"><Glyph :icon="icon" name="clock"/>{{ model.paused ? 'Reprendre' : 'Mettre en pause' }}</button>
        <button v-if="model.enabled && !model.paused" class="btn secondary" data-action="workflow-now"><Glyph :icon="icon" name="play"/>Vérifier maintenant</button>
      </div>
    </div>
  </section>
  <RichContent v-if="model.usage" :html="model.usage"/>
</template>
