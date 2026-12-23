<script setup lang="ts">
import type { Discussion } from './src/missions';
import ViewContent from './ViewContent';
import Glyph from './src/glyph.js';
defineProps<{ thread: Discussion }>();
</script>
<template>
  <a class="text-link" :href="thread.back">Toutes les discussions<Glyph name="arrow"/></a>
  <div class="page-heading">
    <div><h1>{{ thread.title }}</h1><p>{{ thread.subtitle }}</p></div>
    <a v-if="thread.goal" class="text-link" :href="thread.goal">Suivre la livraison<Glyph name="arrow"/></a>
    <button v-else-if="thread.deliver" class="btn primary" data-action="discussion-deliver" :data-id="thread.id"><Glyph name="branch"/>Préparer une PR</button>
  </div>
  <section class="panel discussion">
    <ol class="discussion-turns" aria-label="Messages">
      <li v-for="turn in thread.turns" :key="turn.id">
        <article class="discussion-message user"><strong>Toi</strong><ViewContent :nodes="turn.prompt"/></article>
        <article class="discussion-message">
          <strong>{{ thread.agent || 'Agent' }}</strong>
          <ViewContent v-if="turn.reply" :nodes="turn.reply"/>
          <p v-else role="status">{{ turn.status }}</p>
          <button v-if="turn.retry" class="btn secondary" data-action="retry-analysis" :data-id="turn.id"><Glyph name="play"/>Réessayer</button>
          <ViewContent v-if="turn.attachments" :nodes="turn.attachments"/>
        </article>
      </li>
    </ol>
    <form v-if="thread.agent" class="discussion-form" id="discussion-form" :data-id="thread.id">
      <label for="discussion-message">Ton message</label>
      <textarea id="discussion-message" name="message" rows="3" maxlength="6000" required placeholder="Précise le périmètre ou pose une autre question." :value="thread.draft"></textarea>
      <div class="form-actions"><button class="btn primary" type="submit" aria-keyshortcuts="Control+Enter Meta+Enter" title="Envoyer (Ctrl ou ⌘ + Entrée)" :disabled="thread.busy">Envoyer</button></div>
    </form>
  </section>
  <div v-if="!thread.busy" class="danger-zone"><button class="btn secondary danger" type="button" data-action="discussion-remove" :data-id="thread.id">Supprimer la discussion</button></div>
</template>
