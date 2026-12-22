<script setup lang="ts">
import Glyph from './Glyph.vue';
import type { Communication, Screen } from './navigation';
import RichContent from './RichContent';
defineProps<{ content: Communication, screen: Screen }>();
</script>
<template>
  <div class="page-heading">
    <div><h1>Communication</h1><p>{{ content.intro }}</p></div>
    <div v-if="!content.preview" class="page-actions">
      <button class="btn primary" data-action="post-idea"><Glyph name="plus" :icon="screen.icon"/>Noter une idée</button>
      <button class="btn secondary" data-action="post-video"><Glyph name="play" :icon="screen.icon"/>Créer une vidéo</button>
      <button class="btn secondary" data-action="campaign"><Glyph name="plus" :icon="screen.icon"/>Campagne</button>
    </div>
  </div>
  <RichContent :html="content.brand + content.videos"/>
  <section v-if="content.writing.length" class="panel standalone">
    <div class="rows">
      <div v-for="post in content.writing" :key="post.id" class="data-row">
        <span class="tile lilac"><Glyph name="chat" :icon="screen.icon"/></span>
        <span class="row-text"><strong>{{ post.title }}</strong><small>{{ post.format }} · {{ post.error || 'rédaction en cours' }}</small></span>
        <template v-if="post.failed">
          <button class="btn secondary" data-action="post-retry" :data-id="post.id">Relancer</button>
          <button class="btn secondary" data-action="post-dismiss" :data-id="post.id">Écarter</button>
        </template>
        <span v-else class="chip neutral">En rédaction</span>
      </div>
    </div>
  </section>
  <template v-for="group in content.groups" :key="group.name">
    <h2 class="section-title">{{ group.name }} · {{ group.cards.length }}</h2>
    <RichContent v-for="card in group.cards" :key="card.id" :html="card.html"/>
  </template>
  <section v-if="!content.writing.length && !content.groups.length" class="panel standalone">
    <div class="empty"><span class="tile lilac"><Glyph name="chat" :icon="screen.icon"/></span><strong>Aucun brouillon pour l’instant</strong>
      <p>{{ content.dev ? 'Note une idée ou marque une mission « À annoncer ». Les brouillons seront préparés à la fusion de sa PR.' : 'Note une idée pour obtenir un brouillon avec trois accroches.' }}</p>
    </div>
  </section>
  <p class="note">Rien n’est publié automatiquement. Copie le texte vers LinkedIn ou une autre plateforme. Une note de version gardée peut devenir une release GitHub. Les textes gardés servent d’exemples de voix aux brouillons suivants.</p>
</template>
