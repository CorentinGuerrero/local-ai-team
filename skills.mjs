// Skills an agent can be given: short method sheets added to its prompt only at the step that needs them.
// Adapted and condensed from ECC (https://github.com/affaan-m/everything-claude-code, MIT license):
// agents/code-reviewer.md, agents/silent-failure-hunter.md, agents/pr-test-analyzer.md,
// agents/security-reviewer.md, agents/tdd-guide.md, agents/build-error-resolver.md and the language
// reviewers agents/typescript-reviewer.md, python-reviewer.md, go-reviewer.md, rust-reviewer.md, java-reviewer.md. What our agents cannot do (run commands, reach
// the network) and what the service already handles (untrusted data, memory, tests and CI) is left out.

/**
 * `correction` sheets go to the developer only when it takes a proposal back after a review, failed tests or CI.
 * `languages` sheets are followed by the pitfalls of the languages found in the given files, and left out without any.
 * @typedef {{ id: string, label: string, step: 'develop' | 'correction' | 'review', summary: string, text: string, languages?: boolean }} Skill
 */

// The language pitfalls the tech lead checks, chosen from the extensions of the changed files. The generic
// security and silent error sheets already cover what all languages share.
export const languageSheets = [
  { name: 'JavaScript et TypeScript', match: /\.(?:[cm]?[jt]sx?)$/i,
    text: 'promesse sans await ni .catch ; async dans forEach, à remplacer par for...of ou Promise.all ; await en boucle pour des opérations indépendantes ; ' +
      'JSON.parse sans gestion d’erreur ; throw d’autre chose qu’une Error ; == au lieu de === ; any, assertion non nulle (!) ou cast as qui masque une erreur de type ; ' +
      'tsconfig rendu moins strict ; fusion d’objets non fiables (pollution de prototype) ; eval ou new Function sur une entrée ; fs synchrone dans un gestionnaire de requête ; ' +
      'en React, dépendances de hook incomplètes, état modifié en place, key={index} dans une liste dynamique.' },
  { name: 'Python', match: /\.pyi?$/i,
    text: 'except nu ou except: pass ; argument par défaut modifiable (def f(x=[])) ; ressource ouverte sans with ; requête SQL en f-string ; ' +
      'subprocess avec shell=True et une entrée ; yaml.load ou pickle sur des données non fiables ; MD5 ou SHA1 pour la sécurité ; appel bloquant dans une fonction async ; ' +
      'en Django, requêtes en boucle sans select_related ni prefetch_related, écritures multiples hors de atomic().' },
  { name: 'Go', match: /\.go$/i,
    text: 'erreur ignorée avec _ ; return err sans contexte, à envelopper avec fmt.Errorf et %w ; err == cible au lieu de errors.Is ou errors.As ; ' +
      'panic pour une erreur récupérable ; goroutine sans annulation par context.Context ; état partagé sans synchronisation ; Unlock sans defer ; defer dans une boucle ; ' +
      'InsecureSkipVerify: true.' },
  { name: 'Rust', match: /\.rs$/i,
    text: 'unwrap ou expect sur un chemin de production ; unsafe sans commentaire SAFETY ; let _ = sur un Result ; erreur renvoyée sans contexte ; ' +
      'panic!, todo! ou unreachable! pour un cas récupérable ; appel bloquant (std::thread::sleep, std::fs) dans du code async ; canal non borné sans justification ; ' +
      'verrous imbriqués sans ordre constant ; _ => qui masque les nouvelles variantes d’un enum métier ; clone pour contourner l’emprunteur.' },
  { name: 'Java', match: /\.java$/i,
    text: 'catch vide ; Optional.get() sans contrôle, à remplacer par orElseThrow ; requête concaténée au lieu de paramètres liés ; ProcessBuilder ou Runtime.exec avec une entrée ; ' +
      '@Transactional hors de la couche service ; entité JPA renvoyée directement par un contrôleur ; FetchType.EAGER sur une collection ; liste sans pagination ; ' +
      'champ modifiable dans un singleton ; 200 avec un corps vide au lieu de 404.' },
];

/** @type {Skill[]} */
export const agentSkills = [
  {
    id: 'tests-et-cas-limites', step: 'develop', label: 'Tests et cas limites',
    summary: 'Ajoute un test pour chaque comportement changé et pense aux cas limites.',
    text: 'Pour chaque comportement ajouté ou corrigé, ajoute ou mets à jour un test dans les fichiers de test du dépôt, en suivant leurs conventions. ' +
      'Pour corriger un bug, écris d’abord le test qui le reproduit. Pense aux cas limites qui s’appliquent : valeur vide, null ou absente, bornes, ' +
      'caractères spéciaux, échec réseau, fichier ou base, opérations concurrentes. Fais des assertions précises, et des tests indépendants de l’ordre, de l’heure et du réseau. ' +
      'Ne teste pas le code que la mission ne touche pas : le diff reste petit.',
  },
  {
    id: 'eviter-pieges-du-langage', step: 'develop', label: 'Pièges du langage', languages: true,
    summary: 'Évite les pièges propres aux langages du code : JS et TS, Python, Go, Rust, Java.',
    text: 'Évite en écrivant les pièges propres au langage du code que tu modifies.',
  },
  {
    id: 'correction-ciblee', step: 'correction', label: 'Correction ciblée',
    summary: 'Après un échec ou une revue, corrige la cause sans rien changer d’autre.',
    text: 'Tu reprends une proposition après une revue, des tests ou une CI en échec. Lis d’abord le message d’erreur et le résultat attendu, ' +
      'puis corrige la cause par le plus petit changement possible : contrôle de valeur absente, import, type, configuration. ' +
      'Traite chaque remarque de la revue précédente, ou explique dans le résumé pourquoi tu ne la suis pas. Ne refactore rien d’autre, ne renomme rien, ' +
      'n’ajoute pas de fonctionnalité, ne change ni le style ni la performance. Ne modifie pas un test pour le faire passer, sauf s’il est faux : dis-le alors dans le résumé.',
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
      'chemin de fichier fourni de l’extérieur sans contrôle de ../ ; route ou action sans contrôle d’accès ; mot de passe comparé en clair ; secret ou donnée personnelle écrit dans les journaux.',
  },
  {
    id: 'pieges-du-langage', step: 'review', label: 'Pièges du langage', languages: true,
    summary: 'Vérifie les pièges propres aux langages modifiés : JS et TS, Python, Go, Rust, Java.',
    text: 'Vérifie aussi les pièges propres au langage des fichiers modifiés.',
  },
];

/** The skill ids checked in an agent form, keeping only known ones. */
export function chosenSkills(input) {
  return agentSkills.filter(skill => input['skill:' + skill.id] === 'on').map(skill => skill.id);
}

/**
 * The language pitfalls for the given files, one line per language found. With `limit`, only the languages
 * with the most files are kept: a whole repository can mix many of them.
 */
export function languagePitfalls(files = [], limit = Infinity) {
  return languageSheets.map(sheet => ({ sheet, count: files.filter(file => sheet.match.test(file)).length })).filter(item => item.count)
    .sort((a, b) => b.count - a.count).slice(0, limit).map(({ sheet }) => '  - ' + sheet.name + ' : ' + sheet.text);
}

/**
 * The prompt section with the agent's skills for one or several steps, or an empty string. `files` are the paths the
 * language pitfalls are chosen from: changed files for a review, files read or the repository for a development.
 */
export function skillPrompt(agent, step, { files = [], limit = Infinity } = {}) {
  const steps = [step].flat();
  const lines = agentSkills.filter(skill => steps.includes(skill.step) && agent?.skills?.includes(skill.id)).flatMap(skill => {
    if (!skill.languages) return ['- ' + skill.label + ' : ' + skill.text];
    const pitfalls = languagePitfalls(files, limit);
    return pitfalls.length ? ['- ' + skill.label + ' : ' + skill.text, ...pitfalls] : [];
  });
  return lines.length ? 'Méthode à appliquer :\n' + lines.join('\n') : '';
}

/** The catalog shown in the agent form, without the prompt texts. */
export const skillCatalog = agentSkills.map(({ id, label, step, summary }) => ({ id, label, step, summary }));
