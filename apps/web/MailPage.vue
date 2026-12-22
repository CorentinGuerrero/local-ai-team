<script setup lang="ts">
import Glyph from './Glyph.vue';
import type { Mailbox, Icon } from './navigation';
defineProps<{ mailbox: Mailbox, icon: Icon }>();
const tones: Record<string, string> = { 'à traiter': 'amber', 'à lire': 'neutral', 'sans action': 'green' };
</script>
<template>
  <div class="page-heading"><div><h1>Mails</h1><p>Retrouve les mails lus par l’assistant et indique ceux qui attendent une réponse.</p></div></div>
  <section class="panel standalone">
    <div v-if="!mailbox.connected || !mailbox.mails.length" class="empty">
      <span class="tile lilac"><Glyph :icon="icon" name="mail"/></span>
      <strong>{{ mailbox.connected ? 'Aucun mail lu pour l’instant' : 'Aucun compte connecté' }}</strong>
      <p v-if="mailbox.connected">Les mails apparaîtront ici après le prochain tri.</p>
      <a v-else class="text-link" :href="mailbox.accounts">Ouvrir Comptes <Glyph name="arrow" :icon="icon"/></a>
    </div>
    <div v-else class="rows">
      <div v-for="mail in mailbox.mails" :key="mail.id" class="data-row mail-row">
        <span class="tile mint"><Glyph name="mail" :icon="icon"/></span>
        <span class="row-text"><strong>{{ mail.subject || '(sans objet)' }}</strong><small>{{ mail.from }} · {{ mail.date }}{{ mail.until ? ' · relance le ' + mail.until : '' }}</small></span>
        <span v-if="mail.confidential || mail.label" class="chip" :class="!mail.confidential && mail.label ? tones[mail.label] : 'neutral'">{{ mail.confidential ? 'Confidentiel' : mail.label }}</span>
        <div class="page-actions">
          <button class="btn secondary" data-action="mail-mark" data-op="waitDays" :data-value="mail.until ? 0 : 3" :data-id="mail.id">{{ mail.until ? 'Ne plus attendre' : 'Attendre une réponse' }}</button>
          <button class="btn secondary" data-action="mail-mark" data-op="confidential" :data-value="mail.confidential ? 'off' : 'on'" :data-id="mail.id">{{ mail.confidential ? 'Rendre accessible' : 'Confidentiel' }}</button>
          <select v-if="mailbox.projects.length" class="mail-project" :data-mail-project="mail.id" aria-label="Lier à un projet">
            <option value="">Lier à un projet</option>
            <option v-for="project in mailbox.projects" :key="project.id" :value="project.id">{{ project.name }}</option>
          </select>
        </div>
      </div>
    </div>
  </section>
</template>
