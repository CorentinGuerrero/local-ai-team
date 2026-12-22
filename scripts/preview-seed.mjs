import { skillCatalog } from '../packages/agents/skills.ts';

const now = new Date().toISOString();

export const previewSeed = {
  skills: skillCatalog,
  projects: [
    { id: 'running', name: 'Running Coach', description: 'Le copilote d’entraînement pour préparer ta prochaine course.', sample: true,
      budget: { dailyCalls: 80 },
      engineStatus: [
        { engine: 'claude', today: 46, projectToday: 31, paused: { until: new Date(Date.now() + 5_400_000).toISOString(), detail: 'You’ve hit your session limit · resets 6pm' }, limitsThisWeek: 2, lastLimit: now },
        { engine: 'codex', today: 12, projectToday: 12, paused: null, limitsThisWeek: 0, lastLimit: null },
        { engine: 'copilot', today: 4, projectToday: 4, paused: null, limitsThisWeek: 0, lastLimit: null },
      ],
      modelUsage: { today: 47, models: [
        { agent: 'pm', engine: 'claude', model: 'opus', calls: 30, missions: 9, mergedWithoutRetry: 6 },
        { agent: 'tl', engine: 'codex', model: 'par défaut', calls: 12, missions: 5, mergedWithoutRetry: 4 },
      ] } },
    { id: 'entity', name: 'Suivi de colis', description: 'Retracer le parcours d’une entité à partir de ses événements.', sample: true },
  ],
  repos: [
    { id: 'r1', project: 'running', name: 'running-coach/app', path: '' },
    { id: 'r2', project: 'running', name: 'running-coach/analytics', path: '' },
    { id: 'r3', project: 'running', name: 'running-coach/docs', path: '' },
    { id: 'r4', project: 'entity', name: 'parcel-tracking/platform', path: '' },
  ],
  agents: [
    { id: 'pm', project: 'running', name: 'Alex', role: 'Product Manager', cli: 'claude', instructions: 'Explore les améliorations utiles aux coureurs et donne des éléments concrets.' },
    { id: 'tl', project: 'running', name: 'Sam', role: 'Tech Lead', cli: 'codex', instructions: 'Évalue la faisabilité, les contrats et les cas limites.' },
    { id: 'dev', project: 'running', name: 'Camille', role: 'Développeur', cli: 'copilot', instructions: 'Analyse l’intégration et les tests pertinents.' },
  ],
  schedules: [
    { id: 's1', project: 'running', agent: 'pm', title: 'Explorer de nouvelles fonctionnalités', instructions: 'Propose des pistes concrètes pour mieux guider les coureurs.', day: '1', time: '09:00', active: true, changed: now },
    { id: 's2', project: 'running', agent: 'tl', title: 'Faire le point sur la dette technique', instructions: 'Identifie les chantiers qui simplifieraient les prochaines évolutions.', day: '5', time: '16:00', active: true, changed: now },
  ],
  runs: [
    { id: 'first-goal', project: 'running', title: 'Expliquer la prochaine séance', agent: 'pm', status: 'done', date: now,
      trigger: 'Manuel', instructions: 'Permettre au coureur de comprendre le choix de sa prochaine séance.',
      objective: { repo: 'r1', developer: 'dev', reviewer: 'tl', mode: 'manual',
        plan: '1. Ajouter une explication à la prochaine séance.\n2. Couvrir le planning vide.',
        question: 'Quelle indication afficher quand le planning est vide ?' },
      memoryUsed: { date: now, brief: 'Expliquer la prochaine séance', files: [],
        lessons: [{ id: 'l1', text: 'Afficher un état indisponible si l’historique est trop court pour calculer le ratio de charge.', matched: true }],
        notes: [{ excerpt: 'Mémoire du projet', matched: false }],
        journal: [{ id: 'j1', title: '« Explorer de nouvelles fonctionnalités » rendue par Alex', matched: false }] } },
    { id: 'x1', project: 'running', agent: 'pm', title: 'Explorer de nouvelles fonctionnalités', date: now, status: 'done', trigger: 'Planifié' },
    { id: 'x2', project: 'running', agent: 'tl', title: 'Relire le calcul du ratio de charge', date: new Date(Date.now() - 86_400_000).toISOString(), status: 'done', trigger: 'Manuel' },
  ],
  inbox: [
    { id: 'i1', project: 'running', run: 'x1', agent: 'pm', title: 'Relier la charge à la prochaine séance', text: 'Exemple · Afficher une indication près de la prochaine séance quand la charge récente dépasse la tendance habituelle. Vérifier au préalable comment représenter un historique insuffisant.\n\nDépôts concernés · app et analytics\nEffort estimé · moyen', status: 'pending' },
    { id: 'i2', project: 'running', run: 'x2', agent: 'tl', title: 'Rendre explicite un historique incomplet', text: 'Exemple · Quand les données sont insuffisantes, afficher un état indisponible accompagné d’une explication courte. Prévoir une vérification du cas où une première activité vient d’être importée.', status: 'pending' },
  ],
  tasks: [],
  lessons: [
    { id: 'l1', project: 'running', agent: 'tl', origin: 'Relire le calcul du ratio de charge', date: now,
      text: 'Afficher un état indisponible si l’historique est trop court pour calculer le ratio de charge.', status: 'accepted' },
    { id: 'l3', project: 'running', agent: 'dev', origin: 'Calculer la charge hebdomadaire', date: now, status: 'accepted',
      text: 'La charge se calcule dans `analytics/load.py`, jamais côté application.', files: ['analytics/load.py'],
      review: { checked: now, commits: 5, missing: [], stale: true } },
    { id: 'l2', project: 'running', agent: 'pm', origin: 'Explorer de nouvelles fonctionnalités', date: now,
      text: 'Expliquer les recommandations avec des mots compréhensibles pour les coureurs débutants.', status: 'pending' },
  ],
  journal: [
    { id: 'j1', project: 'running', date: now, kind: 'analysis', title: '« Explorer de nouvelles fonctionnalités » rendue par Alex' },
  ],
  memories: { running: '# Mémoire du projet\n\n- Les recommandations doivent rester compréhensibles pour un coureur débutant.', entity: '' },
};
