<script setup lang="ts">
import type { Home } from './src/dashboard';
import Glyph from './src/glyph.js';
import ViewContent from './ViewContent';
defineProps<{ home: Home }>();
const faces = ['mint', 'apricot', 'iris'];
const steps = [
  ['folder', 'Choisir un dépôt', 'Utilise un clone local ou importe un dépôt GitHub.'],
  ['users', 'Composer l’équipe', 'Choisis les rôles, les modèles et les consignes.'],
  ['changes', 'Suivre une mission', 'Retrouve les changements, les tests et la revue.'],
];
const intents = [['auto', 'Laisser choisir'], ['question', 'Question'], ['objective', 'Objectif'], ['direct', 'Développer directement']];
</script>
<template>
  <section class="studio-cover" :class="{compact: home.compact}">
    <div class="studio-copy">
      <h1>{{ home.title }}</h1><p v-if="home.description">{{ home.description }}</p>
      <template v-if="home.first">
        <button v-if="!home.preview" class="btn primary" data-action="welcome"><Glyph name="users"/>Composer mon équipe</button>
        <button class="btn secondary" data-action="project"><Glyph name="plus"/>Créer mon projet</button>
      </template>
      <button v-if="home.prepare" class="btn primary" data-action="prepare-assistant"><Glyph name="users"/>Préparer mon assistant</button>
      <button v-if="home.audit" class="btn primary" data-action="first-audit" :data-id="home.audit"><Glyph name="book"/>Examiner mon dépôt</button>
      <a v-if="home.link" class="text-link" :href="home.link.href">{{ home.link.label }}<Glyph name="arrow"/></a>
    </div>
    <div class="studio-art" aria-hidden="true"><div class="studio-orbit"></div><div class="crew">
      <span v-for="face in faces" :key="face" class="pod"><span class="robot" :class="face"><i class="antenna"></i><i class="visor"></i><i class="robot-foot"></i></span></span>
    </div></div>
  </section>
  <ol v-if="home.first" class="first-steps">
    <li v-for="[glyph, title, hint] of steps" :key="glyph"><span class="step-icon"><Glyph :name="glyph"/></span><h2>{{ title }}</h2><p>{{ hint }}</p></li>
  </ol>
  <div v-if="home.recap" class="home-recap"><ViewContent :nodes="home.recap"/></div>
  <form v-if="home.ask" id="ask-form" class="panel ask-box">
    <label for="ask-text"><strong>Que veux-tu faire ?</strong></label>
    <textarea id="ask-text" name="text" rows="3" maxlength="6000" required :placeholder="home.ask.placeholder" :value="home.ask.text || ''"></textarea>
    <div class="ask-actions">
      <p class="note" data-ask-hint :hidden="home.ask.dev && home.ask.intent === 'direct'">{{ home.ask.hint }}</p>
      <p v-if="home.ask.dev" class="note" data-direct-hint :hidden="home.ask.intent !== 'direct'">Un seul agent développe, sans plan ni revue : tu relis les modifications avant de les intégrer. Claude Code est moins isolé dans ce mode ; réserve-le aux dépôts de confiance.</p>
      <select v-if="home.ask.dev" name="intent" aria-label="Type de demande">
        <option v-for="[id, label] in intents" :key="id" :value="id" :selected="home.ask.intent === id">{{ label }}</option>
      </select>
      <button class="btn primary" type="submit" aria-keyshortcuts="Control+Enter Meta+Enter" title="Envoyer (Ctrl ou ⌘ + Entrée)"><Glyph name="arrow"/>Envoyer</button>
    </div>
    <p class="form-error" role="alert" hidden></p>
  </form>
  <section v-else-if="home.setup" class="panel">
    <div class="panel-heading"><div><h2>Préparer le projet</h2>
      <p v-if="home.setup === 'team'">Choisis le moteur, le développeur, le relecteur et la commande de test du dépôt.</p>
      <p v-else>Associe d’abord un dépôt, puis prépare l’équipe et les tests en un seul écran.</p>
    </div></div>
    <div class="page-actions">
      <button v-if="home.setup === 'team'" class="btn primary" data-action="setup-project"><Glyph name="users"/>Préparer le projet</button>
      <button v-else class="btn primary" data-action="repo"><Glyph name="branch"/>Associer un dépôt</button>
      <button class="btn secondary" data-action="diagnostics"><Glyph name="check"/>Diagnostic local</button>
    </div>
  </section>
  <ViewContent v-if="home.portfolio && !home.lanes" :nodes="home.portfolio"/>
  <template v-if="home.lanes">
    <template v-for="(lanes, index) in [home.lanes.slice(0, 1), home.lanes.slice(1)]" :key="index">
    <div v-if="index && home.portfolio" class="home-others"><ViewContent :nodes="home.portfolio"/></div>
    <div :class="{columns: index}">
      <div v-for="lane in lanes" :key="lane.key" class="lane" :class="'lane-' + lane.key">
        <section class="panel">
          <div class="panel-heading"><div><h2>{{ lane.title }}</h2><p>{{ lane.subtitle }}</p></div><span class="lane-count">{{ lane.total }}</span></div>
          <ViewContent v-if="lane.rows" :nodes="lane.rows"/><p v-else class="quiet">{{ lane.fallback }}</p>
          <p v-if="lane.more" class="quiet"><a class="text-link" :href="lane.more.href">{{ lane.more.label }}<Glyph name="arrow"/></a></p>
        </section>
      </div>
    </div>
    </template>
  </template>
  <details v-if="home.metrics" class="home-stats"><summary>Productivité et bilan de la semaine</summary><ViewContent :nodes="home.metrics"/></details>
  <section v-if="home.team?.length" class="team-deck">
    <div class="deck-head"><h2>L’équipe</h2><a class="text-link" href="#agents">Gérer les agents<Glyph name="arrow"/></a></div>
    <div class="team-scroll">
      <button v-for="(member, i) of home.team" :key="member.id" class="member-card" data-action="agent" :data-id="member.id">
        <span aria-hidden="true" class="robot" :class="faces[i % faces.length]"><i class="antenna"></i><i class="visor"></i><i class="robot-foot"></i></span>
        <span class="member-body"><strong>{{ member.name }}</strong><small>{{ member.role }}</small><span class="presence" :class="{occupied: member.occupied}">{{ member.status }}</span></span>
      </button>
    </div>
  </section>
</template>
