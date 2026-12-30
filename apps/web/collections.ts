import type { VNodeChild } from 'vue';
type Action = { name: string, label: string, glyph: string, secondary?: boolean };
type Badge = [string, string];
type Row = {
  id: string, title: string, subtitle: string, glyph: string, avatar?: string, action?: string,
  href?: string, badge?: Badge, tone?: string, active?: boolean, buttons?: Action[]
};
export interface Collection {
  kind: string; title: string; description: string; actions: Action[];
  rows: Row[]; empty: [string, string, string]; search?: string; usage?: VNodeChild;
}
type Agent = { id: string, name?: string, model?: string, role?: string, cli: string, skills?: string[] };
type Run = {
  id: string, title: string, agent: string, status: string, discussion?: { id: string },
  skipped?: boolean, model?: string, date: string, trigger?: string, scheduleId?: string
};
type Schedule = {
  id: string, agent: string, day: string, time: string | null, module?: string,
  model?: string, title: string, active: boolean
};
type Repository = { id: string, path?: string, local?: boolean, name: string, test?: { mode: string, command: string } };
export type Collections = {
  agents: Agent[], runs: Run[], repos: Repository[], schedules: Schedule[], personal: boolean,
  projectName: string, dev: boolean, preview: boolean, modules: string[], search: string,
  engines: Record<string, string>, days: string[], moduleLabels: Record<string, string>,
  runLabels: Record<string, [string,string,string]>, usage: () => VNodeChild,
  dateLabel: (date: string) => string, discussionStatus: (id: string) => string, discussionLink: (id: string) => string
};
const action = (name: string, label: string, glyph: string, secondary = false): Action => ({ name, label, glyph, secondary });
// Teams prepared before the skills existed never had any: an empty list, on the other hand, is a choice.
const unskilled = (agent: Agent) => !agent.skills && /lead|revue|relect|qa|review|dev/i.test((agent.role || '').normalize('NFD').replace(/\p{M}/gu, ''));
const label = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');
export function collection(kind: string, data: Collections): Collection {
  const { agents, runs, personal, dev, preview, search, runLabels } = data;
  const team = new Map(agents.map(agent => [agent.id, agent]));
  switch (kind) {
    case 'agents':
      return { kind, title: personal ? 'Assistante' : 'Agents',
        description: personal ? 'Son moteur, son ton et ses consignes.' : 'Choisis qui intervient sur ' + data.projectName + '.',
        actions: [
          ...(!preview ? [action('welcome','Démarrage guidé','users',true)] : []),
          ...(dev && !preview ? [action('prepare-team','Préparer mon équipe','users',true)] : []),
          ...(dev && !preview && agents.some(unskilled) ? [action('team-skills','Ajouter les compétences des rôles','check',true)] : []),
          personal && !agents.length ? action('prepare-assistant','Préparer mon assistant','users') : action('agent','Ajouter un agent','plus'),
        ], usage: dev ? '' : data.usage(),
        rows: agents.map(agent => ({ id: agent.id, title: agent.name!, subtitle: label(agent.role, agent.model, dev && unskilled(agent) ? 'sans compétence' : ''),
          action: 'agent', glyph: 'users', avatar: agent.cli || 'neutral', badge: [data.engines[agent.cli], agent.cli],
          buttons: preview ? [] : [action('discussion-new','Discuter','chat')] })),
        empty: ['users','Ton équipe prend forme ici','Ajoute un agent et choisis les instructions de son rôle.'] };
    case 'repos':
      return { kind, title: 'Dépôts', description: 'Associe les clones Git locaux que les agents peuvent consulter.',
        actions: [action('repo','Ajouter un dépôt','plus')],
        rows: data.repos.map(repo => ({ id: repo.id, title: repo.name, glyph: 'branch', tone: 'mint',
          subtitle: label(repo.local ? 'Local, sans GitHub' : '', repo.path || 'Dépôt d’exemple'),
          buttons: [
            ...(!preview ? [action('first-audit','Examiner ce dépôt','book')] : []),
            action('repo-test', repo.test?.command ? (repo.test.mode === 'local' ? 'Tests locaux' : 'Tests en conteneur') : 'Tests et CI','check'),
            ...(repo.local ? [action('repo-github','Relier à GitHub','branch')] : []),
            action('repo-remove','Dissocier',''),
          ] })),
        empty: ['branch','Aucun dépôt associé','Ajoute le chemin d’un dépôt Git déjà cloné sur ta machine.'] };
    case 'schedules':
      return { kind, title: personal ? 'Routines' : 'Planification',
        description: personal ? 'Tri, résumé du jour et relances automatiques.' : 'Choisis une heure fixe ou laisse la mission démarrer dès que l’agent est libre.',
        actions: [action('schedule',personal ? 'Ajouter une routine' : 'Planifier une mission','plus')],
        rows: data.schedules.map(item => {
          const agent = team.get(item.agent);
          const day = item.day === 'daily' ? 'Tous les jours' : data.days[Number(item.day)];
          const when = item.day === 'available' ? 'Dès que disponible' : item.day === 'hourly' ? 'Toutes les heures' : label(day,item.time);
          const module = item.module ?? 'dev';
          const enabled = personal || data.modules.includes(module);
          const run = item.day === 'available' && runs.find(run => run.scheduleId === item.id);
          const status = run && run.status !== 'canceled' && (run.status !== 'queued' || item.active) && runLabels[run.status];
          return { id: item.id, title: item.title, action: 'schedule', glyph: 'calendar', active: enabled ? item.active : undefined,
            badge: !enabled ? ['Module désactivé',''] : status ? [status[0],status[1]] : undefined,
            subtitle: label(personal ? '' : data.moduleLabels[module],when,agent?.name,item.model || agent?.model) };
        }), empty: ['calendar','Aucune mission planifiée','Choisis une heure fixe ou planifie une mission dès qu’un agent se libère.'] };
    case 'activity':
      return { kind, search, title: 'Activité', description: 'Retrouve les résultats et les erreurs de chaque mission.',
        actions: [action('run','Lancer une mission','play')],
        rows: runs.filter(run => !run.discussion).map(run => {
          const [state,tone,glyph] = run.skipped ? ['Passage ignoré','peach','clock'] : runLabels[run.status];
          return { id: run.id, title: run.title, action: 'run-detail', glyph, tone, badge: [state,tone],
            subtitle: label(team.get(run.agent)?.name,run.model,run.trigger,data.dateLabel(run.date)) };
        }), empty: ['activity','Aucune mission exécutée','Les missions et leurs résultats apparaîtront ici.'] };
    case 'discussions':
      return { kind, search, title: 'Discussions',
        description: dev ? 'Pose une question à l’équipe, puis transforme une décision en mission.' : 'Pose une question à un agent. Tu valides les actions proposées dans la boîte de réception.',
        actions: [action('discussion-new','Nouvelle discussion','plus')],
        rows: runs.filter(run => run.discussion?.id === run.id).map(run => {
          const status = data.discussionStatus(run.id);
          const badge = runLabels[status];
          return { id: run.id, title: run.title, glyph: 'chat', tone: 'mint', href: data.discussionLink(run.id),
            subtitle: team.get(run.agent)?.name || 'Agent supprimé', badge: status !== 'done' && badge ? [badge[0],badge[1]] : undefined };
        }), empty: ['chat','Aucune discussion','Choisis un agent et envoie ton premier message.'] };
    default: throw new Error('Liste inconnue.');
  }
}
