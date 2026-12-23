<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Outage } from './navigation';
const props = defineProps<{ outage: Outage; restart: () => Promise<void> }>();
const busy = ref(false);
const error = ref('');
const since = computed(() => {
  const minutes = Math.floor(props.outage.seconds / 60);
  return minutes < 1 ? 'Depuis moins d’une minute' : minutes < 60 ? 'Depuis ' + minutes + ' min' : 'Depuis ' + Math.floor(minutes / 60) + ' h';
});
async function submit() {
  busy.value = true;
  error.value = '';
  try {
    await props.restart();
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : 'Relance impossible.';
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div>
    <strong role="alert">Le travail des agents est arrêté. {{ outage.reason }}</strong>
    <p>{{ outage.advice }}</p>
    <p class="worker-facts">{{ since }}<template v-if="outage.attempts > 1"> · {{ outage.attempts }} arrêts de suite</template><template v-if="outage.retrySeconds"> · nouvel essai dans {{ outage.retrySeconds }} s</template></p>
    <details v-if="outage.detail"><summary>Message technique</summary><code>{{ outage.detail }}</code></details>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
  <button type="button" class="btn secondary" :disabled="busy" @click="submit">Relancer maintenant</button>
</template>
