<script setup lang="ts">
import { ref } from 'vue';
const props = defineProps<{ login: (path: string, input: {password: string}) => Promise<void> }>();
const busy = ref(false);
const error = ref('');
const password = ref('');
async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try { await props.login('/api/login', { password: password.value }); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : 'Connexion impossible.'; }
  finally { busy.value = false; }
}
</script>
<template>
  <form id="login-form" class="panel login" method="post" @submit.prevent="submit">
    <div class="page-heading"><div><h1>Local AI Team</h1><p>Saisis le mot de passe du serveur.</p></div></div>
    <label for="login-password">Mot de passe</label>
    <input id="login-password" v-model="password" name="password" type="password" autocomplete="current-password" required>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <button class="btn primary" type="submit" :disabled="busy">Se connecter</button>
  </form>
</template>
