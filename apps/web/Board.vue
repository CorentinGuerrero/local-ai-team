<script setup lang="ts">
import { useBoard, stamp } from './board';
const { data, live, error, refresh, groups, visible, query, selected, project } = useBoard();
</script>

<template>
  <nav>
    <a :href="'/#work/' + project">← Travaux</a>
    <span role="status" :class="{ live: live && !error }">{{ error ? 'Données indisponibles' : live ? 'En direct' : 'Connexion…' }}</span>
  </nav>
  <header>
    <div><p>{{ data?.project.name }}</p><h1>Suivi des missions</h1></div>
    <input v-model="query" type="search" aria-label="Rechercher une mission, un agent ou une étape" placeholder="Mission, agent, étape…">
  </header>
  <p v-if="error" role="alert">{{ error }} <button @click="refresh">Réessayer</button></p>
  <template v-if="data">
    <div class="filters" aria-label="Filtrer par état">
      <button v-for="group in groups" :key="group.key" :class="group.key"
        :aria-pressed="selected === group.key" @click="selected = selected === group.key ? undefined : group.key">
        <b>{{ group.count }}</b>{{ group.label }}
      </button>
    </div>
    <section v-for="group in visible" :key="group.key" :class="group.key">
      <h2>{{ group.label }} · {{ group.items.length }}</h2>
      <a v-for="item in group.items" :key="item.id" :href="'/#mission/' + project + '/' + encodeURIComponent(item.id)">
        <span><strong>{{ item.title }}</strong><small>{{ [item.agent, stamp(item.date)].filter(Boolean).join(' · ') }}</small></span>
        <small v-if="item.corrections">{{ item.corrections }} correction{{ item.corrections > 1 ? 's' : '' }}</small>
        <em>{{ item.label }}</em><span aria-hidden="true">→</span>
      </a>
    </section>
    <p v-if="!visible.length" class="empty">
      {{ data.missions.length ? 'Aucune mission avec ces filtres.' : 'Aucune mission pour ce projet.' }}
      <button v-if="selected || query" @click="selected = undefined; query = ''">Tout afficher</button>
    </p>
  </template>
  <p v-else-if="!error">Chargement des missions…</p>
</template>

<style scoped>
:global(#board) { width: min(1080px, 92%); margin: auto; padding: 28px 0 64px; font-family: Manrope, sans-serif }
nav, header, section a { display: flex; align-items: center; justify-content: space-between; gap: 16px }
nav, header p, h2, button, em { font-size: 14px; font-weight: 700 }
nav a, header p, button { color: var(--purple) }
nav span, small { color: var(--muted) }
nav span::before { content: ''; display: inline-block; background: currentColor; border-radius: 50%; width: 8px; height: 8px; margin-right: 7px }
.live, .published { color: #157456 }
header { margin: 40px 0 24px; flex-wrap: wrap }
header div, strong { overflow-wrap: anywhere }
h1 { font-size: clamp(26px,4vw,36px); letter-spacing: -.04em }
input, button, section a { border: 1px solid #e6e2ef; background: white; border-radius: 12px; padding: 12px 16px }
input { width: min(100%, 300px) }
.filters { display: grid; gap: 10px; grid-template-columns: repeat(5,1fr) }
.filters button { color: var(--tone); text-align: left }
b { display: block; font-size: 28px }
.attention { --tone: #ae431b }
.queued { --tone: #715620 }
.active { --tone: var(--purple) }
.published { --tone: #157456 }
.closed { --tone: #55516a }
button:hover, button[aria-pressed=true], section a:hover { border-color: var(--tone, var(--purple)); background: #fcfbff }
button[aria-pressed=true] { box-shadow: inset 0 0 0 1px var(--tone) }
h2 { margin: 28px 0 10px; color: var(--tone) }
section a { margin-top: 6px; color: var(--ink) }
section a span:first-child { flex: 1; min-width: 0 }
small { display: block; margin-top: 3px; overflow-wrap: anywhere }
em { color: var(--tone); font-style: normal; font-size: 13px }
.empty { padding: 48px 0; text-align: center }
@media(max-width:680px) {
  .filters { grid-template-columns: repeat(2,1fr) }
  .filters button:last-child { grid-column: span 2 }
  section a { flex-wrap: wrap; gap: 8px }
  section a span:first-child { flex: 1 0 100% }
  input { width: 100% }
}
</style>
