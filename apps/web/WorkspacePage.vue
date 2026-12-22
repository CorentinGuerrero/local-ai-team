<script setup lang="ts">
import { ref, watch } from 'vue';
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
const result = ref<string | Mission>();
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
  <HomePage v-if="screen.home" :home="screen.home" :icon="screen.icon"/>
  <AccountsPage v-else-if="screen.accounts" :model="screen.accounts" :icon="screen.icon"/>
  <WorkflowPage v-else-if="screen.workflow" :model="screen.workflow" :icon="screen.icon"/>
  <DiscussionPage v-else-if="screen.thread" :thread="screen.thread" :icon="screen.icon"/>
  <WorkPage v-else-if="screen.work" :work="screen.work"/>
  <CollectionPage v-else-if="screen.collections" :list="collection(screen.page, screen.collections)" :icon="screen.icon"/>
  <MailPage v-else-if="screen.mailbox" :mailbox="screen.mailbox" :icon="screen.icon"/>
  <p v-else-if="error" class="loading" role="alert">{{ error }} <button class="btn secondary" @click="retry++">Réessayer</button></p>
  <p v-else-if="screen.resource && result === undefined" class="loading">Chargement…</p>
  <MemoryPage v-else-if="screen.memory" :memory="screen.memory" :icon="screen.icon" :notes="typeof result === 'string' ? result : screen.notes ?? ''"/>
  <CommunicationPage v-else-if="screen.communication" :content="screen.communication" :screen="screen"/>
  <DecisionsPage v-else-if="screen.inbox" :inbox="screen.inbox" :icon="screen.icon"/>
  <ObjectivePage v-else-if="screen.objective" :goal="screen.objective" :icon="screen.icon"/>
  <MissionPage v-else-if="screen.mission" :task="screen.mission" :icon="screen.icon"/>
  <MissionPage v-else-if="result && typeof result !== 'string'" :task="result" :icon="screen.icon"/>
  <div v-else class="page-heading"><div><h1>Élément introuvable</h1><p>Vérifie le projet et le lien.</p></div></div>
</template>
