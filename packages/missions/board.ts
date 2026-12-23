import { deliveryBlocked, isMerged, hasClosedPull } from '../development/delivery.js';

export function missionPhase(task: import('../core/types.js').Task) {
  if (isMerged(task) || task.automatic?.stage === 'merged') return ['closed', 'Fusionnée'];
  if (task.replacedAt) return ['closed', 'Remplacée'];
  if (task.status === 'canceled') return ['closed', 'Annulée'];
  if (hasClosedPull(task)) return ['closed', 'PR fermée'];
  if (task.publication?.state === 'sending') return ['active', 'Publication'];
  if (task.status === 'queued') return ['queued', task.waiting ? 'Quota atteint' : 'En attente'];
  const activity: Partial<Record<typeof task.status, string>> = { building: 'Développement', testing: 'Tests', reviewing: 'Revue' };
  const label = activity[task.status];
  if (label) return ['active', label];
  if (task.publication?.state === 'failed') return ['attention', 'Publication échouée'];
  if (task.status === 'failed') return ['attention', 'Échec'];
  if (task.status === 'changes') return ['attention', task.retryTests ? 'Tests bloqués' : 'Corrections'];
  if (deliveryBlocked(task)) return ['attention', task.automatic ? 'Automatisation bloquée' : 'À valider'];
  if (task.publication?.state === 'done') return ['published', 'Publiée'];
  if (task.status === 'ready') return ['active', 'Prête'];
  return ['attention', 'À vérifier'];
}
