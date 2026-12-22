<script setup lang="ts">
import Glyph from './Glyph.vue';
import type { Navigation } from './navigation';
defineProps<{ nav: Navigation }>();
</script>
<template>
  <div class="brand"><span class="brand-icon"><Glyph :icon="nav.icon" name="layers"/></span><span><strong>Local AI Team<span class="brand-dot">.</span></strong></span></div>
  <a v-if="nav.assistant" class="assistant-link" href="#assistant" :aria-current="nav.personal ? 'location' : undefined">
    <span class="tile lilac"><Glyph :icon="nav.icon" name="chat"/></span><strong>Mon assistant</strong><Glyph name="chevron" :icon="nav.icon"/>
  </a>
  <div class="project-menu">
    <label class="nav-label" for="project-switch">Projets</label>
    <div class="project-picker">
      <span class="tile project-mark"><Glyph :icon="nav.icon" name="folder"/></span>
      <select id="project-switch" :value="nav.personal ? '' : nav.project?.id || ''">
        <option v-if="nav.personal || !nav.project" value="">{{ nav.projects.length ? 'Choisir un projet' : 'Aucun projet' }}</option>
        <option v-for="project in nav.projects" :key="project.id" :value="project.id">{{ project.name }}</option>
        <option value="new">＋ Nouveau projet</option>
      </select>
      <Glyph name="down" :icon="nav.icon"/>
    </div>
  </div>
  <div v-if="nav.project" class="workspace-nav">
    <div v-for="[label, entries] in nav.groups" :key="label" class="workspace-nav-group">
      <div v-if="label" class="nav-label">{{ label }}</div>
      <nav :aria-label="label || 'Espace de travail'">
        <a v-for="[key, glyph, name] in entries" :key="key" :href="'#' + nav.route(key)" :aria-current="nav.page === key ? 'page' : undefined">
          <Glyph :name="glyph" :icon="nav.icon"/><span>{{ name }}</span><b v-if="nav.counts[key]">{{ nav.counts[key] }}</b>
        </a>
      </nav>
    </div>
  </div>
  <div class="sidebar-footer">
    <span class="online-dot"></span>
    <div><strong>{{ nav.preview ? 'Aperçu hors ligne' : nav.server ? 'Serveur protégé' : 'Service local actif' }}</strong><small>Europe/Paris</small></div>
    <button v-if="nav.server" class="btn secondary logout" type="button" data-action="logout">Déconnexion</button>
  </div>
</template>
