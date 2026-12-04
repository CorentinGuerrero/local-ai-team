import { runPrompt } from './runner.mjs';

export async function runSpaceAnalysis({ project, agent, module, title, brief, memory, prior, scheduled, proposalLimit, activity, projects }) {
  const format = scheduled
    ? 'Donne au plus ' + proposalLimit + ' propositions. Numérote-les avec des titres « ## Proposition 1 : Titre ». Si rien ne justifie une proposition, rends simplement une synthèse.'
    : 'Donne une synthèse et les actions que la personne pourrait valider.';
  return (await runPrompt(agent, [
    'Réponds en français. Prépare uniquement un texte à examiner dans la boîte de réception. Ne réalise aucune action externe.',
    'Appuie-toi sur les éléments fournis. Signale les données manquantes et évite les doublons avec les décisions précédentes.',
    format,
    'Termine éventuellement par « ## À retenir » et jusqu’à trois leçons durables sous forme de puces.',
    JSON.stringify({ module, project: project.name, description: project.description, role: agent.role,
      agentInstructions: agent.instructions, title, brief, memory, previousDecisions: prior, activity, projects }),
  ].join('\n\n'))).slice(0, 30_000);
}
