import type { WorkerDiagnostic } from '../../packages/core/types.js';

/** What the supervisor knows of a worker that stopped. */
export interface Outage { since: number; attempts: number; nextAt?: number; detail?: string; code?: string; signal?: string; exit?: number }

const restartAdvice = 'Il redémarre seul. Si l’arrêt se répète, consulte les logs du service.';

/** Says in plain words why the work stopped and what to do. */
export function diagnose(outage: Outage | undefined, silentSince: number, clock = Date.now()): WorkerDiagnostic {
  const seconds = Math.max(0, Math.round((clock - (outage?.since ?? silentSince)) / 1000));
  if (!outage) {
    return { reason: 'Le worker ne répond plus.', advice: 'Il est peut-être occupé par une longue opération, ou bloqué. Attends un peu, puis relance-le. Une mission en cours reprendra à sa dernière étape enregistrée, ou sera à relancer.', seconds, attempts: 0 };
  }
  const { detail, code, signal, exit, attempts, nextAt } = outage;
  const text = (detail || '') + ' ' + (code || '');
  const causes: [boolean, string, string][] = [
    [/utilise déjà ce répertoire/i.test(text), 'Une autre copie de Local AI Team utilise les mêmes données.', 'Ferme l’autre copie. Celle-ci reprendra seule.'],
    [/ENOSPC|disk is full/i.test(text), 'Le disque est plein.', 'Libère de la place. Le travail reprendra seul.'],
    [/EACCES|EPERM|EROFS|readonly database|unable to open database/i.test(text), 'Le dossier de données n’est pas accessible en écriture.', 'Vérifie les droits de ce dossier. Le travail reprendra seul.'],
    [/malformed|not a database/i.test(text), 'La base de données est illisible.', 'Arrête le service et restaure une sauvegarde de la base. Ne supprime pas le fichier actuel.'],
    [/Réservation du worker expirée/i.test(text), 'Un autre worker a repris les données pendant que celui-ci était figé.', 'Vérifie qu’une seule copie de Local AI Team est ouverte. Celle-ci reprendra seule.'],
    [signal === 'SIGABRT' || exit === 134 || /heap out of memory/i.test(text), 'Le worker a manqué de mémoire.', 'Ferme des applications ou lance moins de missions à la fois. Il redémarre seul.'],
    [signal === 'SIGKILL' || exit === 137, 'Le worker a été arrêté de force, souvent par manque de mémoire.', restartAdvice],
  ];
  const known = causes.find(([match]) => match);
  return { reason: known?.[1] || 'Le worker s’est arrêté sur une erreur inattendue.', advice: known?.[2] || restartAdvice, detail, seconds, attempts,
    ...(nextAt ? { retrySeconds: Math.max(0, Math.ceil((nextAt - clock) / 1000)) } : {}) };
}
