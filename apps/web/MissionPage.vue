<script setup lang="ts">
import type { Mission } from './navigation';
import ViewContent from './ViewContent';
import Glyph from './src/glyph.js';
defineProps<{ task: Mission }>();
</script>
<template>
  <a class="text-link back" :href="task.objective || '#work'"><Glyph name="arrow"/>{{ task.objective ? 'Revenir à l’objectif' : 'Tous les travaux' }}</a>
  <div class="page-heading"><div><h1>{{ task.title }}</h1><p>{{ task.subtitle }}</p></div></div>
  <div v-if="task.actions.length" class="page-actions mission-actions">
    <button v-for="action in task.actions" :key="action.action" class="btn" :class="action.style"
      :data-action="action.action" :data-id="task.id" :data-announce="action.announce">
      <Glyph v-if="action.glyph" :name="action.glyph"/>{{ action.label }}
    </button>
  </div>
  <div class="panel task-detail">
    <ViewContent v-if="task.timeline" :nodes="task.timeline"/>
    <p v-if="task.progress" class="progress-note" role="status"><span class="pulse"></span>{{ task.progress }}</p>
    <ViewContent v-if="task.pause" :nodes="task.pause"/>
    <p v-if="task.direct" class="note question">Non relue par un agent : lis les modifications ci-dessous avant de les intégrer, ou demande une revue.</p>
    <p v-if="task.unverified" class="note question">Aucun test n’a vérifié cette proposition. Configure la commande de test, puis relance la mission, ou vérifie toi-même les modifications ci-dessous.</p>
    <p v-if="task.error" class="form-error">{{ task.error }}</p>
    <div v-if="task.secrets.length" class="note question">
      <strong>Secret possible dans les lignes ajoutées. Cette version n’a pas été publiée.</strong>
      <ul class="review-lines"><li v-for="(item, index) in task.secrets" :key="index"><code>{{ item.path }}:{{ item.line }}</code> {{ item.kind }}</li></ul>
      Renvoie la mission au développeur pour qu’il retire la valeur. Si c’est une vraie clé, change-la aussi chez son fournisseur : l’agent l’a déjà vue.
    </div>
    <div v-if="task.dependencies.length" class="note question">
      <strong>Dépendance à vérifier. Les tests n’ont pas été lancés et cette version n’a pas été publiée.</strong>
      <ul class="review-lines"><li v-for="(item, index) in task.dependencies" :key="index"><code>{{ item.name }} {{ item.version }}</code> {{ item.detail }}</li></ul>
      Renvoie la mission au développeur pour qu’il la remplace, ou accepte-la si tu la connais.
    </div>
    <template v-if="task.recovery">
      <p class="note">{{ task.recovery }}</p>
      <button class="btn secondary" data-action="diagnostics"><Glyph name="check"/>Diagnostic local</button>
      <button v-if="task.developer" class="btn secondary" data-action="agent" :data-id="task.developer"><Glyph name="users"/>Configurer le développeur</button>
    </template>
    <button v-if="(task.unverified || task.recovery) && task.repo" class="btn secondary" data-action="repo-test" :data-id="task.repo"><Glyph name="check"/>Configurer les tests</button>
    <p v-if="task.queued">{{ task.queued }}</p>
    <button v-if="task.resume" class="btn secondary" data-action="resume-engine" :data-id="task.resume"><Glyph name="play"/>Reprendre maintenant</button>
    <p v-if="task.detail" class="note">{{ task.detail }}</p>
    <ViewContent v-if="task.corrections" :nodes="task.corrections"/>
    <ViewContent v-if="task.summary" :nodes="task.summary"/>
    <div v-if="task.tests.length">
      <h3>{{ task.testTitle }}</h3>
      <details v-for="(test, index) in task.tests" :key="index" class="diff"><summary>{{ test.label }}</summary><pre>{{ test.output }}</pre></details>
    </div>
    <p v-if="task.packages" class="note">{{ task.packages }}</p>
    <ul v-if="task.packageNotes.length" class="review-lines"><li v-for="(item, index) in task.packageNotes" :key="index"><code>{{ item.name }} {{ item.version }}</code> {{ item.detail }}</li></ul>
    <p v-if="task.unchecked" class="note">{{ task.unchecked }}</p>
    <p v-if="task.secretsClean" class="note">Recherche de secrets : rien trouvé dans les lignes ajoutées.</p>
    <div v-if="task.review">
      <h3>{{ task.reviewTitle }}</h3><ViewContent :nodes="task.review"/>
      <ul v-if="task.comments.length" class="review-lines">
        <li v-for="(item, index) in task.comments" :key="index"><code>{{ item.path }}:{{ item.line }}</code> {{ item.body }}</li>
      </ul>
    </div>
    <ViewContent v-if="task.comparison" :nodes="task.comparison"/>
    <ViewContent v-if="task.memoryUse" :nodes="task.memoryUse"/>
    <ViewContent v-if="task.memory" :nodes="task.memory"/>
    <details v-for="(patch, index) in task.patches" :key="index" class="diff" :open="patch.open">
      <summary>{{ patch.label }}</summary>
      <pre><template v-for="(line, i) in patch.lines" :key="i">{{ i ? '\n' : '' }}<span v-if="line.kind" :class="line.kind">{{ line.line }}</span><template v-else>{{ line.line }}</template></template></pre>
      <a v-if="patch.href" class="text-link patch-link" :href="patch.href" download>Télécharger le patch<Glyph name="arrow"/></a>
    </details>
    <div v-if="task.links.length" class="published-links">
      <a v-for="link in task.links" :key="link" class="text-link" :href="link" target="_blank" rel="noreferrer">{{ link.replace('https://github.com/', '') }}<Glyph name="arrow"/></a>
    </div>
    <p v-if="task.sample" class="note">Mission d’exemple · publication simulée dans l’aperçu.</p>
  </div>
</template>
