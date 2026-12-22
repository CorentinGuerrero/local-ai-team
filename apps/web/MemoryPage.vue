<script setup lang="ts">
import RichContent from './RichContent';
import Glyph from './Glyph.vue';
import type { Memory, Icon } from './navigation';
defineProps<{ memory: Memory, icon: Icon, notes: string }>();
</script>
<template>
  <div class="page-heading">
    <div><h1>Mémoire du projet</h1><p>Selon leur mission, les agents reçoivent des extraits des notes, des leçons retenues et du journal.</p></div>
    <button v-if="memory.context" class="btn primary" data-action="context"><Glyph name="book" :icon="icon"/>Contexte du projet</button>
  </div>
  <section v-for="group in memory.groups" :key="group.name" class="panel">
    <div class="panel-heading"><div><h2>{{ group.name }}</h2><p>{{ group.info }}</p></div>
      <div v-if="group.current" class="page-actions">
        <button v-if="memory.review" class="btn secondary" data-action="lesson-review">Vérifier maintenant</button>
        <button class="btn secondary" data-action="lesson-add">Ajouter</button>
      </div>
    </div>
    <RichContent :html="group.html"/>
  </section>
  <section v-if="memory.download" class="panel">
    <div class="panel-heading"><div><h2>Partager la mémoire</h2><p>Télécharge les notes et les leçons retenues au format Markdown. Tu peux versionner le fichier dans .local-ai-team/memoire.md.</p></div></div>
    <div class="page-actions">
      <a class="btn secondary" :href="memory.download" download>Exporter</a>
      <button v-if="memory.importable" class="btn secondary" data-action="memory-import">Importer depuis un dépôt</button>
    </div>
  </section>
  <form class="panel memory" id="memory-form">
    <label for="memory-text">Notes partagées · Markdown</label>
    <textarea id="memory-text" name="text" rows="12" maxlength="24000" placeholder="Contexte, architecture, glossaire, décisions de fond." :value="notes"></textarea>
    <div class="form-actions"><button class="btn primary" type="submit"><Glyph name="check" :icon="icon"/>Enregistrer</button></div>
  </form>
  <section class="panel">
    <div class="panel-heading"><div><h2>Journal de l’équipe</h2><p>Historique complet dans {{ memory.path }}.</p></div></div>
    <div v-if="memory.entries.length" class="rows">
      <div v-for="entry in memory.entries" :key="entry.id" class="data-row">
        <span class="row-text"><strong>{{ entry.title }}</strong><small>{{ entry.detail }}</small>
          <a v-for="url in entry.links" :key="url" class="text-link" :href="url" target="_blank" rel="noreferrer">{{ url.slice(19) }}<Glyph name="arrow" :icon="icon"/></a>
        </span>
        <span class="chip" :class="entry.tone">{{ entry.label }}</span>
      </div>
    </div>
    <p v-else class="note">Le journal est vide. Les analyses, décisions, missions et publications s’y inscriront.</p>
  </section>
</template>
