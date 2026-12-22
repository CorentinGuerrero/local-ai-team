<script setup lang="ts">
import type { Accounts } from './navigation';
import Glyph from './Glyph.vue';
defineProps<{ model: Accounts, icon: (name: string) => string }>();
</script>
<template>
  <div class="page-heading"><div><h1>Comptes</h1><p>{{ model.assistant ? 'Connecte ta messagerie et ton agenda.' : 'Export de documents' }}</p></div></div>
  <section class="panel standalone">
    <h2>Google Docs et Slides</h2>
    <p>Active les API Google Docs et Slides dans Google Cloud. Autorise ensuite les agents dans leurs réglages. Seuls les nouveaux fichiers sont créés, après validation.</p>
    <p v-if="model.error" class="form-error">{{ model.error }}</p>
    <button v-if="model.documents" class="btn secondary" data-action="forget-documents">Retirer l’accès local</button>
    <button v-else-if="model.google.configured" class="btn primary" data-action="connect-documents">Connecter Docs et Slides</button>
  </section>
  <section v-if="!model.assistant" class="panel standalone">
    <p>URI OAuth · {{ model.google.redirectUri }}</p>
    <button v-if="!model.google.fromEnv" class="btn secondary" data-action="google-client"><Glyph :icon="icon" name="key"/>Configurer le client Google</button>
  </section>
  <template v-else>
    <template v-for="panel in model.google.configured ? ['accounts','setup'] : ['setup','accounts']" :key="panel">
      <section v-if="panel === 'setup'" class="panel standalone">
        <div class="panel-heading"><h2>Client OAuth Google</h2>
          <span v-if="model.google.fromEnv" class="chip neutral">Variables d’environnement</span>
          <button v-else class="btn" :class="model.google.configured ? 'secondary' : 'primary'" data-action="google-client">
            <Glyph :icon="icon" name="key"/>{{ model.google.configured ? 'Modifier le client' : 'Renseigner le client' }}
          </button>
        </div>
        <p class="note">Local AI Team se connecte avec ton propre client Google. Les mails restent sur ta machine ou ton serveur.</p>
        <ol class="steps"><li v-for="step in model.steps" :key="step">{{ step }}</li></ol>
        <p>URI de redirection à déclarer <code>{{ model.google.redirectUri }}</code>
          <button class="btn secondary" type="button" data-action="copy-text" :data-text="model.google.redirectUri">Copier</button>
        </p>
        <p class="note">Gmail fait partie des API restreintes de Google. Une application non vérifiée affiche un avertissement au consentement. En statut « Testing », Google retire l’accès au bout de 7 jours. Publie l’application pour garder la connexion.</p>
      </section>
      <template v-else>
        <section class="panel standalone">
          <div class="panel-heading"><h2>Comptes connectés</h2>
            <div v-if="model.google.configured" class="page-actions">
              <button class="btn secondary" data-action="google-check"><Glyph :icon="icon" name="check"/>Vérifier la configuration</button>
              <button class="btn" :class="model.accounts.length ? 'secondary' : 'primary'" data-action="google-connect"><Glyph :icon="icon" name="mail"/>{{ model.accounts.length ? 'Changer de compte' : 'Connecter Google' }}</button>
            </div>
          </div>
          <div v-if="model.accounts.length" class="rows">
            <div v-for="account in model.accounts" :key="account.id" class="data-row">
              <span class="tile mint"><Glyph :icon="icon" name="mail"/></span>
              <span class="row-text"><strong>{{ account.email }}</strong><small>{{ account.error || 'Connecté le ' + account.connected + ' · lecture des mails et de l’agenda, brouillons' }}</small></span>
              <span class="chip" :class="account.error ? 'amber' : 'green'">{{ account.error ? 'À reconnecter' : 'Actif' }}</span>
              <button class="btn secondary" data-action="google-disconnect" :data-id="account.id">Déconnecter</button>
            </div>
          </div>
          <div v-else class="empty"><span class="tile lilac"><Glyph :icon="icon" name="mail"/></span><strong>Aucun compte connecté</strong>
            <p>{{ model.google.configured ? 'Connecte ton compte Google pour que l’assistant trie tes mails et prépare tes journées.' : 'Renseigne d’abord ton client OAuth Google.' }}</p>
          </div>
          <template v-for="account in model.accounts" :key="account.id">
            <p v-if="account.expires" class="note">Si ton application Google est encore en statut « Testing », Google coupera l’accès de {{ account.email }} vers le {{ account.expires }}. Publie-la depuis l’écran de consentement pour l’éviter. En cas de coupure, tu es prévenu ici et par notification.</p>
          </template>
          <p class="note">L’assistant prépare des brouillons que tu relis et envoies depuis Gmail.</p>
        </section>
        <section v-if="model.accounts.length && !model.routines" class="panel standalone">
          <div class="panel-heading"><h2>Routines de l’assistant</h2><button class="btn primary" data-action="prepare-assistant"><Glyph :icon="icon" name="users"/>Activer les routines</button></div>
          <p>Les routines trient les mails toutes les heures, résument la journée à 8 h et rappellent les relances à 9 h. Tu peux les modifier dans Planification.</p>
        </section>
      </template>
    </template>
    <section class="panel standalone">
      <div class="panel-heading"><h2>Confidentialité</h2><button class="btn secondary" data-action="assistant-privacy"><Glyph :icon="icon" name="key"/>Modifier</button></div>
      <p>Les agents ignorent les mails de ces adresses et domaines ainsi que les conversations marquées confidentielles dans Mails.</p>
      <p class="note">{{ model.privacy || 'Aucune règle pour l’instant.' }}</p>
      <p class="note">Le contenu des mails lus par un agent part vers son moteur (Claude, Codex, Copilot). Un agent Ollama garde tout sur ta machine.</p>
    </section>
  </template>
</template>
