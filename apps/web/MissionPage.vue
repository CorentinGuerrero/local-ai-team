<script setup lang="ts">
import type { Mission, Icon } from './navigation';
import RichContent from './RichContent';
import Glyph from './Glyph.vue';
defineProps<{ task: Mission, icon: Icon }>();
</script>
<template>
  <a class="text-link back" :href="task.objective || '#work'"><Glyph :icon="icon" name="arrow"/>{{ task.objective ? 'Revenir à l’objectif' : 'Tous les travaux' }}</a>
  <div class="page-heading"><div><h1>{{ task.title }}</h1><p>{{ task.subtitle }}</p></div></div>
  <div v-if="task.actions.length" class="page-actions mission-actions">
    <button v-for="action in task.actions" :key="action.action" class="btn" :class="action.style"
      :data-action="action.action" :data-id="task.id" :data-announce="action.announce">
      <Glyph v-if="action.glyph" :icon="icon" :name="action.glyph"/>{{ action.label }}
    </button>
  </div>
  <div class="panel task-detail">
    <RichContent v-if="task.timeline" :html="task.timeline"/>
    <p v-if="task.progress" class="progress-note" role="status"><span class="pulse"></span>{{ task.progress }}</p>
    <RichContent v-if="task.pause" :html="task.pause"/>
    <p v-if="task.unverified" class="note question">Aucun test n’a vérifié cette proposition. Configure la commande de test, puis relance la mission, ou vérifie toi-même les modifications ci-dessous.</p>
    <p v-if="task.error" class="form-error">{{ task.error }}</p>
    <template v-if="task.recovery">
      <p class="note">{{ task.recovery }}</p>
      <button class="btn secondary" data-action="diagnostics"><Glyph :icon="icon" name="check"/>Diagnostic local</button>
      <button v-if="task.developer" class="btn secondary" data-action="agent" :data-id="task.developer"><Glyph :icon="icon" name="users"/>Configurer le développeur</button>
    </template>
    <button v-if="(task.unverified || task.recovery) && task.repo" class="btn secondary" data-action="repo-test" :data-id="task.repo"><Glyph :icon="icon" name="check"/>Configurer les tests</button>
    <p v-if="task.queued">{{ task.queued }}</p>
    <button v-if="task.resume" class="btn secondary" data-action="resume-engine" :data-id="task.resume"><Glyph :icon="icon" name="play"/>Reprendre maintenant</button>
    <p v-if="task.detail" class="note">{{ task.detail }}</p>
    <RichContent v-if="task.corrections" :html="task.corrections"/>
    <RichContent v-if="task.summary" :html="task.summary"/>
    <div v-if="task.tests.length">
      <h3>{{ task.testTitle }}</h3>
      <details v-for="(test, index) in task.tests" :key="index" class="diff"><summary>{{ test.label }}</summary><pre>{{ test.output }}</pre></details>
    </div>
    <div v-if="task.review">
      <h3>{{ task.reviewTitle }}</h3><RichContent :html="task.review"/>
      <ul v-if="task.comments.length" class="review-lines">
        <li v-for="(item, index) in task.comments" :key="index"><code>{{ item.path }}:{{ item.line }}</code> {{ item.body }}</li>
      </ul>
    </div>
    <RichContent v-if="task.comparison" :html="task.comparison"/>
    <RichContent v-if="task.memory" :html="task.memory"/>
    <details v-for="(patch, index) in task.patches" :key="index" class="diff" :open="patch.open">
      <summary>{{ patch.label }}</summary>
      <pre><template v-for="(line, i) in patch.lines" :key="i">{{ i ? '\n' : '' }}<span v-if="line.kind" :class="line.kind">{{ line.line }}</span><template v-else>{{ line.line }}</template></template></pre>
      <a v-if="patch.href" class="text-link patch-link" :href="patch.href" download>Télécharger le patch<Glyph :icon="icon" name="arrow"/></a>
    </details>
    <div v-if="task.links.length" class="published-links">
      <a v-for="link in task.links" :key="link" class="text-link" :href="link" target="_blank" rel="noreferrer">{{ link.replace('https://github.com/', '') }}<Glyph :icon="icon" name="arrow"/></a>
    </div>
    <p v-if="task.sample" class="note">Mission d’exemple · publication simulée dans l’aperçu.</p>
  </div>
</template>
