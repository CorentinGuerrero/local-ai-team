import { followChanges } from './navigation';
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { boardSchema, phase } from '../../packages/contracts/missions.js';
import type { z } from 'zod';

type Board = z.infer<typeof boardSchema>;
type Phase = z.infer<typeof phase>;
const labels: Record<Phase, string> = {
  attention: 'À traiter', queued: 'En attente', active: 'En cours', published: 'Publiées', closed: 'Terminées',
};
const format = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export function stamp(date: string | null) {
  return date && Number.isFinite(Date.parse(date)) ? format.format(new Date(date)) : '';
}

export function useBoard() {
  const project = encodeURIComponent(new URLSearchParams(location.search).get('project') || '');
  const data = shallowRef<Board>();
  const error = ref('');
  const live = ref(false);
  const query = ref('');
  const selected = ref<Phase>();
  const groups = computed(() => {
    const term = query.value.trim().toLocaleLowerCase('fr');
    const missions = data.value?.missions || [];
    return phase.options.map(key => {
      const items = missions.filter(item => item.phase === key);
      return { key, label: labels[key], count: items.length, items: items.filter(item =>
        [item.title, item.agent, item.label].some(value => value.toLocaleLowerCase('fr').includes(term))) };
    });
  });
  const visible = computed(() => groups.value.filter(g => (!selected.value || g.key === selected.value) && g.items.length));
  let closeStream: (() => void) | undefined;
  let pending = false;
  let dirty = false;
  const controller = new AbortController();
  async function refresh() {
    if (pending) { dirty = true; return; }
    pending = true;
    try {
      const response = await fetch('/api/v1/missions?project=' + project, { signal: controller.signal });
      if (response.status === 401) {
        data.value = undefined;
        closeStream?.();
        location.replace('/#work/' + project);
        return;
      }
      if (!response.ok) {
        if (response.status === 404) data.value = undefined;
        error.value = response.status === 404 ? 'Projet indisponible.' : 'Impossible de charger les missions.';
        return;
      }
      data.value = boardSchema.parse(await response.json());
      error.value = '';
    } catch {
      error.value = 'Actualisation impossible. Vérifie la connexion au serveur.';
    } finally {
      pending = false;
      if (dirty && !controller.signal.aborted) { dirty = false; void refresh(); }
    }
  }
  onMounted(() => {
    closeStream = followChanges(refresh, connected => {
      live.value = connected;
      if (!connected) void refresh();
    });
    void refresh();
  });
  onUnmounted(() => { controller.abort(); closeStream?.(); });
  return { data, live, error, refresh, groups, visible, query, selected, project };
}
