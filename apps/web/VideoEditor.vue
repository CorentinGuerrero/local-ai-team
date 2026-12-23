<script setup lang="ts">
import { nextTick, ref } from 'vue';
import type { VideoDraft } from './src/dialog';

const { draft } = defineProps<{ draft: VideoDraft }>();
const voice = ref(draft.voice);
const list = ref<HTMLElement>();
const scenes = ref(draft.scenes.map((scene, key) => ({ ...scene, key })));
let key = scenes.value.length;
async function add() {
  if (scenes.value.length >= 9) return;
  scenes.value.push({ key: key++, title: '', text: '', style: 'auto' });
  await nextTick();
  list.value?.lastElementChild?.querySelector('input')?.focus();
}
function move(index: number, offset: number) {
  const target = index + offset;
  if (target < 0 || target >= scenes.value.length) return;
  const [scene] = scenes.value.splice(index, 1);
  scenes.value.splice(target, 0, scene);
}
</script>
<template>
  <p v-if="draft.direction" class="note">{{ draft.direction }}</p>
  <label>Univers visuel de cette vidéo<select name="theme">
    <option v-for="(label, id) in draft.themes" :key="id" :value="id" :selected="id === draft.theme">{{ label }}</option>
  </select></label>
  <p class="note">Le choix s’applique aux scènes en mode automatique. Les animations choisies à la main sont conservées.</p>
  <label>Voix off<select name="voice" @change="voice = ($event.target as HTMLSelectElement).value">
    <option v-for="(label, id) in draft.voices" :key="id" :value="id" :selected="id === voice">{{ label }}</option>
    <option value="none" :selected="voice === 'none'">Sans voix</option>
  </select></label>
  <audio :key="voice" controls preload="none" aria-label="Écouter la voix" :hidden="voice === 'none'" :src="voice === 'none' ? undefined : draft.sample(voice)"></audio>
  <label class="check-field"><input type="checkbox" name="music" :checked="draft.music"> Musique de fond</label>
  <p class="note">Portrait 4:5 · Sous-titres intégrés et fichier SRT · 9 scènes maximum</p>
  <div ref="list" class="video-scenes">
    <fieldset v-for="(scene, index) in scenes" :key="scene.key" class="video-scene"
      :data-motion="scene.motion && JSON.stringify(scene.motion)" :data-style="scene.motion && (scene.style || 'auto')">
      <legend>Scène</legend>
      <label>Titre à l’écran<input v-model="scene.title" name="sceneTitle" required maxlength="72"></label>
      <label>Narration et sous-titres<textarea v-model="scene.text" rows="2" name="sceneText" maxlength="180" required></textarea></label>
      <label>Animation<select name="sceneStyle">
        <option v-if="scene.motion" value="motion" selected>
          {{ scene.motion.layers.some(layer => layer.type === 'svg') ? 'Dessin personnalisé' : 'Composition de l’agent' }} · {{ scene.motion.layers.length }} élément(s)
        </option>
        <option v-for="(label, id) in draft.animations" :key="id" :value="id" :selected="!scene.motion && id === (scene.style || 'auto')">{{ label }}</option>
      </select></label>
      <div class="page-actions">
        <button type="button" class="btn secondary" :disabled="!index" @click="move(index, -1)">Monter</button>
        <button type="button" class="btn secondary" :disabled="index === scenes.length - 1" @click="move(index, 1)">Descendre</button>
        <button type="button" class="btn secondary" :disabled="scenes.length <= 1" @click="scenes.splice(index, 1)">Retirer</button>
      </div>
    </fieldset>
  </div>
  <button type="button" class="btn secondary" :disabled="scenes.length >= 9" @click="add">Ajouter une scène</button>
</template>
