<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import type { Mission, Screen } from './navigation';
import CollectionPage from './CollectionPage.vue';
import MailPage from './MailPage.vue';
import { collection } from './collections';
import DecisionsPage from './DecisionsPage.vue';
import MemoryPage from './MemoryPage.vue';
import CommunicationPage from './CommunicationPage.vue';
import MissionPage from './MissionPage.vue';
import ObjectivePage from './ObjectivePage.vue';
import AccountsPage from './AccountsPage.vue';
import WorkflowPage from './WorkflowPage.vue';
import DiscussionPage from './DiscussionPage.vue';
import HomePage from './HomePage.vue';
import WorkPage from './WorkPage.vue';

const props = defineProps<{ screen: Screen }>();
// Not a deep ref: a mission contains rendered nodes, and Vue updating nodes it observes would render forever.
const result = shallowRef<string | Mission>();
const error = ref('');
const retry = ref(0);
watch([() => props.screen, retry], async ([screen], _, cleanup) => {
  error.value = '';
  if (!screen.resource) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  try {
    const response = await fetch(screen.resource.url, { signal: controller.signal });
    if (controller.signal.aborted) return;
    if (response.status === 401) {
      document.dispatchEvent(new Event('session-required'));
      return;
    }
    const body = await response.json();
    if (controller.signal.aborted) return;
    if (!response.ok) throw new Error(body.error || 'Lecture impossible.');
    result.value = screen.resource.display(body);
  } catch (reason) {
    if (!controller.signal.aborted) error.value = reason instanceof Error ? reason.message : 'Lecture impossible.';
  }
}, { immediate: true });
</script>
<template>
  <HomePage v-if="screen.home" :home="screen.home"/>
  <AccountsPage v-else-if="screen.accounts" :model="screen.accounts"/>
  <WorkflowPage v-else-if="screen.workflow" :model="screen.workflow"/>
  <DiscussionPage v-else-if="screen.thread" :thread="screen.thread"/>
  <WorkPage v-else-if="screen.work" :work="screen.work"/>
  <CollectionPage v-else-if="screen.collections" :list="collection(screen.page, screen.collections)"/>
  <MailPage v-else-if="screen.mailbox" :mailbox="screen.mailbox"/>
  <p v-else-if="error" class="loading" role="alert">{{ error }} <button class="btn secondary" @click="retry++">Réessayer</button></p>
  <p v-else-if="screen.resource && result === undefined" class="loading">Chargement…</p>
  <MemoryPage v-else-if="screen.memory" :memory="screen.memory" :notes="typeof result === 'string' ? result : screen.notes ?? ''"/>
  <CommunicationPage v-else-if="screen.communication" :content="screen.communication" :screen="screen"/>
  <DecisionsPage v-else-if="screen.inbox" :inbox="screen.inbox"/>
  <ObjectivePage v-else-if="screen.objective" :goal="screen.objective"/>
  <MissionPage v-else-if="screen.mission" :task="screen.mission"/>
  <MissionPage v-else-if="result && typeof result !== 'string'" :task="result"/>
  <div v-else class="page-heading"><div><h1>Élément introuvable</h1><p>Vérifie le projet et le lien.</p></div></div>
</template>
