// Skills an agent can be given: short method sheets added to its prompt only at the step that needs them.
// Adapted and condensed from ECC (https://github.com/affaan-m/everything-claude-code, MIT license):
// agents/code-reviewer.md, agents/silent-failure-hunter.md, agents/pr-test-analyzer.md,
// agents/security-reviewer.md and agents/tdd-guide.md. What our agents cannot do (run commands, reach
// the network) and what the service already handles (untrusted data, memory, tests and CI) is left out.

type Skill = { id: string, label: string, step: 'develop' | 'review', summary: string, text: string };

export const agentSkills: Skill[] = [
  {
    id: 'tests-et-cas-limites', step: 'develop', label: 'Tests et cas limites',
    summary: 'Ajoute un test pour chaque comportement changé et pense aux cas limites.',
    text: 'Pour chaque comportement ajouté ou corrigé, ajoute ou mets à jour un test dans les fichiers de test du dépôt, en suivant leurs conventions. ' +
      'Pour corriger un bug, écris d’abord le test qui le reproduit. Pense aux cas limites qui s’appliquent : valeur vide, null ou absente, bornes, ' +
      'caractères spéciaux, échec réseau, fichier ou base, opérations concurrentes. Fais des assertions précises, et des tests indépendants de l’ordre, de l’heure et du réseau. ' +
      'Ne teste pas le code que la mission ne touche pas : le diff reste petit.',
  },
  {
    id: 'revue-sans-bruit', step: 'review', label: 'Revue sans bruit',
    summary: 'Ne garde que les remarques prouvées et ignore les faux positifs courants.',
    text: 'Avant chaque remarque, vérifie que tu peux citer la ligne exacte et décrire la panne concrète : quelle entrée, quel état, quel mauvais résultat. Sinon, ne la fais pas. ' +
      'Ne signale ni une préférence de style hors des conventions du projet, ni un problème dans du code non modifié, sauf faille de sécurité grave. Regroupe les remarques semblables. ' +
      'Ignore ces faux positifs : gestion d’erreur déjà assurée par l’appelant, validation manquante dans une fonction interne dont les appelants valident, ' +
      'constantes connues (200, 404, 1000 ms), documentation absente d’une petite fonction au nom explicite, await absent sur un appel volontairement détaché, valeurs fixes dans les tests. ' +
      'Une revue sans remarque est une réponse valable.',
  },
  {
    id: 'erreurs-silencieuses', step: 'review', label: 'Erreurs silencieuses',
    summary: 'Cherche les erreurs avalées et les valeurs par défaut qui masquent une panne.',
    text: 'Cherche les erreurs silencieuses dans le code modifié : catch vide ou qui ignore l’erreur ; erreur transformée en null ou en liste vide sans contexte, comme .catch(() => []) ; ' +
      'valeur par défaut qui masque une panne réelle ; promesse sans await ni gestion d’erreur ; cause perdue par un nouveau throw générique ; ' +
      'appel réseau, fichier ou base sans délai ni gestion d’échec ; écriture en plusieurs étapes sans retour arrière. Pour chacune, indique l’impact et la correction.',
  },
  {
    id: 'tests-du-changement', step: 'review', label: 'Tests du changement',
    summary: 'Vérifie que les tests couvrent vraiment le comportement modifié.',
    text: 'Vérifie que les tests couvrent le comportement modifié, et pas seulement que le code s’exécute. Chaque nouveau chemin a un test, cas d’erreur et cas limites importants compris. ' +
      'Les assertions vérifient un résultat précis plutôt que l’absence d’exception. Les tests ne dépendent ni de l’ordre, ni de l’heure, ni du réseau. ' +
      'Classe chaque manque en critique, important ou souhaitable. Ne demande des corrections que pour les manques critiques, et cite les autres dans ton commentaire.',
  },
  {
    id: 'securite', step: 'review', label: 'Motifs de sécurité',
    summary: 'Signale les motifs dangereux : secrets, injections, chemins, accès.',
    text: 'Signale en priorité ces motifs dans le code modifié : secret, clé ou mot de passe écrit en dur ; ' +
      'commande shell construite avec une entrée extérieure, à remplacer par execFile et des arguments ; requête SQL concaténée au lieu d’être paramétrée ; ' +
      'HTML inséré depuis une entrée sans échappement (innerHTML) ; requête réseau vers une URL fournie par l’utilisateur sans liste autorisée ; ' +
      'chemin de fichier fourni de l’extérieur sans contrôle de ../ ; route ou action sans contrôle d’accès ; mot de passe comparé en clair ; secret ou donnée personnelle écrit dans les journaux. ' +
      'Pour chaque dépendance ajoutée, vérifie que son nom exact est celui du paquet connu, sans faute de frappe, qu’elle sert vraiment, et qu’un outil fourni avec le langage ne suffit pas.',
  },
];

/** The skill ids checked in an agent form, keeping only known ones. */
export function chosenSkills(input: Record<string, unknown>) {
  return agentSkills.filter(skill => input['skill:' + skill.id] === 'on').map(skill => skill.id);
}

/** The skills a new agent starts with, as the agent form suggests them for the same role. */
export function roleSkills(role: string | undefined) {
  const name = (role || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const step = /lead|revue|relect|qa|review/.test(name) ? 'review' : /dev/.test(name) ? 'develop' : '';
  return agentSkills.filter(skill => skill.step === step).map(skill => skill.id);
}

/** The prompt section with the agent's skills for a step, or an empty string. */
export function skillPrompt(agent: { skills?: string[] } | undefined, step: Skill['step']) {
  const sheets = agentSkills.filter(skill => skill.step === step && agent?.skills?.includes(skill.id));
  return sheets.length ? 'Méthode à appliquer :\n' + sheets.map(skill => '- ' + skill.label + ' : ' + skill.text).join('\n') : '';
}

/** The catalog shown in the agent form, without the prompt texts. */
export const skillCatalog = agentSkills.map(({ id, label, step, summary }) => ({ id, label, step, summary }));
