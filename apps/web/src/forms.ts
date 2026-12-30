import type { Agent, IssueDraft, Post, Project, ProjectModule, Scene, Schedule, SourceSelection } from '../../../packages/core/types.js';
import type { VNodeChild } from 'vue';
import { h } from 'vue';
import { glyph } from './glyph.js';
import { replaceFields, displayDialog, type FormAction, type VideoDraft } from './dialog.js';
import { deckPanel, deliversLocally, visualTools } from './ui.js';
import { brandReady } from './ui.js';
import { detailRoute, discussionTurns, intakeField } from './missions.js';
import { api, button, byId, chip, dateLabel, filesPanel, scriptPanel, memoryPanel, prose, quotaNote, days, dialog, engines, textValue, isPreview, items, jobAgent, modelSuggestions, modes, removeButton, roleScripts, route, hasDev, moduleLabels, modulesOf, view } from './ui.js';

import { errorMessage } from '../../../packages/core/errors.js';
import { type EditorForm, field, area, select } from './controls.js';

function sourceFields(sources?: Partial<SourceSelection>) {
  const repos = hasDev() ? items('repos').filter(repo => repo.path) : [];
  return h('details', { open: Boolean(sources) }, [
      h('summary', null, ['Sources · dépôt Git et sites web']),
      (repos.length ? select('sourceRepo', 'Dépôt à lire', [['', 'Aucun'], ...repos.map(repo => [repo.id, repo.name])], sources?.repo, false) : ''),
      area('sourcePages', 'Sites HTTPS publics (3 maximum)', sources?.pages!.join('\n'), 'https://exemple.fr · un site par ligne'),
      h('p', { class: 'note' }, [
        'Jusqu’à 5 pages par site, liens fournis inclus. Les extraits sont transmis au modèle choisi. Utilise des liens directs sans jeton privé. La lecture Git nécessite l’accès GitHub au dépôt.'
      ])
    ]);
}
const agentSelect = (current?: string) => select('agent', 'Agent', items('agents').map(agent => [agent.id, agent.name + ' · ' + agent.role]), current);
const agentsForRepo = (repo: string) => items('agents').filter(agent => !agent.repoIds || agent.repoIds.includes(repo));
// A new repository starts with a README from the description: the team chooses the stack in its first objective.
const newRepoFields = () => [
    h('label', { class: 'check-field' }, [
    h('input', { type: 'checkbox', name: 'github' }),
    ' Créer aussi le dépôt sur GitHub, en privé, avec gh'
  ]),
    h('p', { class: 'note' }, [
    'Le dépôt part d’un README tiré de la description : décris ce que tu veux construire dans un premier objectif, l’équipe choisit le langage et crée la structure. Sans GitHub, le dépôt reste sur ta machine : tu valides chaque mission, et elle est intégrée directement dans sa branche main. Tu pourras le relier à GitHub plus tard.'
  ])
  ];

// New agents start with the skills that fit their role; an existing agent keeps its choice.
function permissionFields(data: Partial<Agent>) {
  if (!view.project!.catalog) return '';
  return h('fieldset', { class: 'task-repos' }, [
      h('legend', null, ['Accès de cet agent']),
      view.project!.catalog.map(({ key, label }: { key: string; label: string }) =>
    h('label', { class: 'check-field' }, [
        h('input', { type: 'checkbox', name: 'capabilities', value: key, checked: Boolean((data.capabilities?.includes(key) ?? (key !== 'documents'))) }),
        ' ',
        textValue(label)
      ]))
    ]);
}

type Skill = { id: string; step: string; label: string; summary: string };
function skillFields(data: Partial<Agent>) {
  const catalog: Skill[] = view.state!.skills || [];
  if (!catalog.length) return '';
  const role = (data.role || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const suggested = /lead|revue|relect|qa|review/.test(role) ? 'review' : /dev|develop/.test(role) ? 'develop' : '';
  const checked = (skill: Skill) => data.id ? data.skills?.includes(skill.id) : skill.step === suggested;
  const group = (step: string, legend: string) => h('fieldset', { class: 'task-repos' }, [
      h('legend', null, [legend]),
      catalog.filter(skill => skill.step === step).map(skill =>
    h('label', { class: 'check-field' }, [
        h('input', { name: 'skill:' + skill.id, type: 'checkbox', checked: Boolean(checked(skill)) }),
        ' ',
        textValue(skill.label),
        ' · ',
        textValue(skill.summary)
      ]))
    ]);
  return [
      group('develop', 'Compétences quand il développe'),
      group('review', 'Compétences quand il relit'),
      h('p', { class: 'note' }, [
      'Des fiches de méthode courtes, ajoutées à son prompt seulement à cette étape. Adaptées d’ECC (licence MIT).'
    ])
    ];
}

const developmentModeOptions = [['auto', 'Automatique · recommandé'], ['workspace', 'Copie Git native · Codex ou Claude Code, un seul dépôt'],
  ['agentic', 'Outil par outil · exploration, édition et tests en conteneur'], ['files', 'Sélection de fichiers · un seul passage']];
// Agents saved before the modes keep what their two flags did.
const developmentModeOf = (agent: Partial<Agent>) => agent.developmentMode || (!agent.id ? 'auto' : agent.workspaceDevelopment ? 'workspace' : agent.agenticDevelopment ? 'agentic' : 'files');

const objectiveModes = [['manual', 'Je valide le plan, puis la publication'], ['draft', 'L’équipe exécute le plan et ouvre une PR brouillon']];

function discussionRepoField(agent: Agent) {
  if (!hasDev()) return h('input', { type: 'hidden', name: 'repo', value: '' });
  const repos = items('repos').filter(repo => repo.path && (!agent.repoIds || agent.repoIds.includes(repo.id)));
  return select('repo', 'Contexte', [['', 'Projet et mémoire'], ...repos.map(repo => [repo.id, repo.name])], repos[0]?.id || '', false);
}
function discussionTeamFields(repo: string) {
  const team = agentsForRepo(repo);
  const options = team.map(member => [member.id, member.name + ' · ' + member.role]);
  const dev = team.find(member => /dévelop|develop/i.test(member.role!)) || team[0];
  const lead = team.find(member => member.id !== dev?.id && /lead|qa/i.test(member.role!)) || team.find(member => member.id !== dev?.id);
  return [select('developer', 'Développeur', options, dev?.id), select('reviewer', 'Relecteur', options, lead?.id)];
}
function modelField(name: string, label: string, current: string | undefined, from: string, selected?: string, forAgent = true) {
  const agent = forAgent ? jobAgent(selected) : null;
  const cli = forAgent ? agent?.cli : selected;
  return h('label', { class: 'model-field', 'data-from': from, 'data-agent': forAgent }, [
      label,
      h('input', { name: name, list: 'models-' + name, value: current, maxlength: '120', autocomplete: 'off', placeholder: agent?.model || 'Par défaut du CLI' }),
      h('datalist', { id: 'models-' + name }, [modelOptions(cli)])
    ]);
}
function modelOptions(cli?: string) {
  const models = cli === 'codex' ? view.state?.codexModels : modelSuggestions[cli!];
  return (models || []).map((model: string) => h('option', { value: model }));
}
function show(title: string, subtitle: string, body: VNodeChild, form: FormAction | null = null, video?: VideoDraft) {
  view.activeForm = form;
  displayDialog({ title, subtitle, body, video, submit: form ? form.submit || 'Enregistrer' : undefined });
  if (!dialog.open) dialog.showModal();
}
/** Takeover checkbox for the chosen repo; same rule as `takeoverLabel` on the server. */
function takeoverField(config: Project['autonomy'], repoId: string, key = view.activeForm?.id) {
  if (config?.issueSource === 'unassigned') return intakeField(repoId, key);
  const label = typeof config?.label === 'string' ? config.label.trim() : '';
  const eligible = config && ['draft', 'merge'].includes(config.mode) && !config.paused && config.repos?.includes(repoId) && label && label.toLowerCase() !== 'atelier-proposal';
  return eligible ? h('label', { class: 'check-field' }, [
      h('input', { name: 'takeover', type: 'checkbox', checked: true }),
      ' Confier l’issue à l’équipe : le label « ',
      textValue(label),
      ' » sera appliqué.'
    ]) :
    h('p', { class: 'note' }, [
        'Prise en charge automatique indisponible : projet en mode manuel, en pause ou dépôt non couvert.'
      ]);
}
function moduleField(current?: ProjectModule) {
  const options = modulesOf(view.project);
  if (options.length === 1 && (!current || options.includes(current))) return '';
  if (!options.length) return '';
  return select('module', 'Module', options.map(module => [module, moduleLabels[module]]), current);
}

const advancedTimeout = (data: Partial<Agent>) => h('details', { class: 'advanced' }, [
    h('summary', null, ['Options avancées']),
    field('timeoutMinutes', 'Délai maximal par appel au moteur · minutes', data.timeoutMinutes || '', { required: false, type: 'number', placeholder: '5' })
  ]);
function voiceSample(voice: string) {
  return '/api/video?' + new URLSearchParams({ project: view.project!.id, voice });
}

function showVideoEditor({ scenes, mode, motionMode = 'auto', theme = 'auto', voice = 'estelle', music = true }: { scenes: Scene[]; mode?: string; motionMode?: string; theme?: string; voice?: string; music?: boolean }) {
  const hint = ({
    creative: 'Concept proposé par l’agent. Ajuste le récit et les animations si tu le souhaites.',
    local: 'Découpage automatique du texte, sans agent.',
    completed: 'L’agent a proposé une partie du scénario. Le texte source a servi à le compléter.',
    fallback: 'Aucun scénario exploitable reçu de l’agent. Voici un découpage du texte original.',
    agent: 'Scénario proposé par l’agent. Vérifie les faits avant de lancer le rendu.',
  } as Record<string, string>)[mode!] || 'Cette version sera enregistrée séparément.';
  const composed = scenes.filter(scene => scene.motion).length;
  const direction = motionMode === 'auto' ? '' :
    (motionMode === 'advanced' ? 'Avancé' : 'Créatif') + ' · ' + composed + ' scène(s) composée(s) sur ' + scenes.length + '. ' +
    (composed < scenes.length ? 'Les scènes sans composition exploitable utilisent une animation classique. ' : '') +
    (composed ? 'Pour remplacer une composition, choisis une autre animation dans la scène.' : '');
  const { voices, animations, themes } = view.state!.videoEngine;
  show('Monter la vidéo', mode === 'local' && motionMode !== 'auto' ? 'Texte découpé automatiquement.' : hint, '',
    { action: 'videoRender', motionMode, submit: 'Générer le MP4' },
    { scenes, direction, sample: voiceSample, theme, music, voice, voices, animations, themes });
  dialog.scrollTop = 0;
}

function openForm(action: string, id?: string) {
  if ((action === 'run' || action === 'schedule') && !items('agents').length) {
    show('Ajoute un premier agent', 'Une mission doit être confiée à un agent.', button('Configurer un agent', 'agent', 'plus', 'primary'));
    return;
  }
  switch (action) {
    case 'goal-cancel':
    case 'task-cancel': {
      const objective = action === 'goal-cancel';
      const item = (objective ? view.state!.runs : view.state!.tasks).find(item => item.id === id);
      if (!item) break;
      show(objective ? 'Annuler l’objectif' : 'Annuler la mission', item.title,
        h('p', null, [
            'Tu pourras retrouver cet élément dans son historique. Les issues et PR déjà publiées restent sur GitHub.'
          ]),
        { action: 'cancelDecision', kind: objective ? 'objectif' : 'mission', targetProject: item.project, id, submit: 'Confirmer l’annulation' });
      break;
    }
    case 'discussion-new': {
      const team = items('agents');
      const member = jobAgent(id) || team.find(agent => /product manager/i.test(agent.role!)) || team[0];
      if (!member) {
        show('Ajoute un premier agent', '', route('agents', 'Configurer les agents'));
        break;
      }
      show('Nouvelle discussion', '', [
          moduleField(),
          agentSelect(member.id),
          h('div', { id: 'discussion-context' }, [discussionRepoField(member)]),
          area('message', 'Ton message', '', 'Ex. Fais-moi l’analyse d’impact de cette évolution.')
        ], { action: 'discussionSend', submit: 'Envoyer' });
      break;
    }
    case 'discussion-deliver': {
      const run = discussionTurns(id).find(turn => turn.id === id);
      const member = jobAgent(run?.agent);
      const repos = member ? items('repos').filter(repo => repo.path && (!member.repoIds || member.repoIds.includes(repo.id)) && agentsForRepo(repo.id).length >= 2) : [];
      if (!repos.length) {
        show('Préparer la livraison', 'Associe un dépôt accessible au responsable et configure deux agents distincts pour le développement et la revue.', route('agents', 'Configurer les agents'));
        break;
      }
      const repo = repos.find(repo => repo.id === run!.discussion.repo) || repos[0];
      show('Préparer une PR', member!.name + ' utilisera la discussion pour établir le plan de livraison.',
        [
            field('title', 'Titre de la livraison', run!.title),
            area('instructions', 'Précisions pour la livraison (facultatif)', '', 'Ajoute un critère de validation ou précise le périmètre.'),
            select('repo', 'Dépôt', repos.map(repo => [repo.id, repo.name]), repo.id),
            h('div', { class: 'form-grid', id: 'discussion-team' }, [discussionTeamFields(repo.id)]),
            select('mode', 'Publication', [['manual', 'Valider le plan et la publication'], ['draft', 'Ouvrir une PR brouillon après la revue et les tests configurés']], 'manual')
          ],
        { action: 'discussionDeliver', id, submit: 'Confier la livraison' });
      break;
    }
    case 'campaign': {
      const original = items('posts').find(p => p.id === id);
      show('Créer une campagne', 'Un message commun, une seule validation dans la boîte de réception.',
        [area('idea', 'Message commun', original?.idea || original?.source?.title || original?.title, '', 4000), [['post','Post LinkedIn'],['release','Note de version'],['long','Billet']].map(([key,label]) =>
          h('label', { class: 'check-field' }, [
              h('input', { type: 'checkbox', name: 'formats', value: key, checked: !(key === 'long') }),
              ' ',
              label
            ])), select('visual', 'Visuel du post', [['image','Image'],['carousel','Carrousel'],['illustrated','Carrousel illustré par l’agent'],['none','Sans visuel']], 'image'), sourceFields(original?.sources), agentSelect(original?.agent)], { action: 'campaign', id, submit: 'Préparer la campagne' });
      break;
    }
    case 'post-idea':
      show('Noter une idée', 'Un agent prépare un brouillon dans ta voix. Tu le relis avant toute publication.',
        [select('format', 'Format', [['post', 'Post LinkedIn'], ['long', 'Newsletter ou billet'], ['release', 'Note de version']], 'post'), area('idea', 'Idée', '', 'Ex. Parler de la mémoire d’équipe : ce que les agents retiennent d’une mission à l’autre'), sourceFields(), (items('agents').length ? select('agent', 'Agent', [['', 'Choisi automatiquement'], ...items('agents').map(agent => [agent.id, agent.name + ' · ' + agent.role])], '', false) : '')],
        { action: 'postIdea', submit: 'Préparer le brouillon' });
      break;
    case 'post-video':
    case 'video-edit': {
      if (view.state!.videoEngine?.ready && !view.state!.videoEngine.themes) {
        show('Mettre à jour la vidéo', 'Le service utilise encore la version précédente.', h('p', null, [
            'Relance Local AI Team avec ',
            h('code', null, ['npm start']),
            ', puis recharge cette page pour activer les univers visuels.'
          ]));
        break;
      }
      if (!view.state!.videoEngine?.ready) {
        show('Activer la vidéo', 'Sur la machine qui héberge Local AI Team', view.state!.videoEngine?.autoInstall
          ? h('p', null, ['Le moteur vidéo finit de s’installer. Recharge cette page dans quelques minutes.'])
          : view.state!.videoEngine
            ? h('p', null, [
                'Installe ',
                h('code', null, ['uv']),
                ', ',
                h('code', null, ['curl']),
                ' et FFmpeg avec libx264, puis lance ',
                h('code', null, ['npm run video:setup']),
                ' depuis la racine du dépôt. Recharge ensuite cette page.'
              ])
            : h('p', null, [
                'Redémarre le service avec ',
                h('code', null, ['npm start']),
                ', puis recharge cette page.'
              ]));
        break;
      }
      if (action === 'video-edit') {
        const video = view.project!.videos!.find(v => v.id === id);
        if (video) showVideoEditor(video);
        break;
      }
      const agents = items('agents').filter(a => a.capabilities == null || a.capabilities.includes('posts'));
      const post = items('posts').find(p => p.id === id);
      const creative = !post && agents.length > 0;
      const writers = agents.map(a => [a.id, [a.name, engines[a.cli], a.model].filter(Boolean).join(' · ')]);
      show('Créer une vidéo animée', post ? 'À partir de « ' + post.title + ' »' : '',
        [(creative ? select('sourceMode', 'Point de départ', [['creative', 'Idée ou carte blanche'], ['text', 'Texte déjà rédigé']], 'creative') : ''), (post ? '' : h('div', { 'data-video-text': '', hidden: Boolean(creative) }, [area('text', 'Texte de départ', '', 'Colle un brouillon ou un post…', 20000)])), (creative ? h('p', { class: 'note', 'data-video-creative': '' }, [
            'Donne une idée ou laisse le champ vide. L’agent choisit l’angle, écrit les scènes et propose les animations.'
          ]) : ''), area('instruction', creative ? 'Ton idée ou ta consigne (facultatif)' : 'Consigne de mise en scène (facultatif)', '',
          'Ex. Raconte le trajet d’un colis comme une enquête.', creative ? 2400 : 400), (agents.length ? [
            select('motionMode', 'Réalisation', [
          ['auto', 'Automatique · animations prédéfinies'],
          ['creative', 'Créatif · l’agent combine les éléments'],
          ['advanced', 'Avancé · dessins libres et animations sur mesure'],
        ], 'auto'),
            h('p', { class: 'note' }, [
            'Créatif et Avancé demandent une passe supplémentaire à l’agent. En mode avancé, un contrôle des aperçus peut déclencher une correction supplémentaire.'
          ]),
            h('details', null, [
            h('summary', null, ['Agent et modèle']),
            select('agent', 'Agent', [['', creative ? 'Choisi automatiquement' : 'Découper mon texte · sans modèle'], ...writers], '', false),
            h('div', { 'data-video-direction': '', hidden: true }, [modelField('model', 'Modèle pour cette vidéo (facultatif)', '', 'agent', '')])
          ])
          ]
          : h('p', { class: 'note' }, ['Ajoute un agent de communication pour créer une vidéo à partir d’une idée.']))],
        { action: 'videoPlan', id, submit: creative ? 'Proposer une vidéo' : 'Préparer le scénario' });
      break;
    }
    case 'video-remove':
      show('Supprimer cette vidéo ?', 'Le scénario, le MP4 et les sous-titres seront supprimés. Le brouillon reste disponible.', '',
        { action: 'videoRemove', id, submit: 'Supprimer' });
      break;
    case 'post-edit': {
      const post = items('posts').find(item => item.id === id);
      if (!post) break;
      const text = post.final ?? ((post.hooks?.length ? post.hooks[post.hook ?? 0] + '\n\n' : '') + post.text);
      show('Modifier le brouillon', 'Ta version corrigée sert d’exemple de voix aux brouillons suivants.',
        [
            area('text', 'Texte', text, ''),
            h('p', { class: 'note' }, ['Évite les tirets cadratins et les formules creuses : ils sont signalés.'])
          ], { action: 'postEdit', id });
      break;
    }
    case 'post-published':
      show('Marquer comme publié', 'Le lien est facultatif.', field('url', 'Lien de la publication', '', { required: false, placeholder: 'https://…' }), { action: 'postPublished', id, submit: 'Marquer publié' });
      break;
    case 'post-release':
      show('Publier la release GitHub', 'La note gardée devient une release du dépôt. Le tag est créé sur la branche par défaut s’il n’existe pas.',
        field('tag', 'Tag', '', { placeholder: 'v1.4.0' }), { action: 'postRelease', id, submit: 'Publier la release' });
      break;
    case 'google-client': {
      const google = view.project!.google || {};
      show('Client OAuth Google', 'Le secret est chiffré sur ta machine ou ton serveur.',
        [
            field('clientId', 'Client ID', google.clientId, { placeholder: '…apps.googleusercontent.com' }),
            field('clientSecret', 'Secret du client', '', { type: 'password', required: !google.configured, placeholder: google.configured ? 'Inchangé si vide' : '' }),
            h('p', { class: 'note' }, [
            'URI de redirection à déclarer dans Google Cloud : ',
            h('code', null, [textValue(google.redirectUri)])
          ])
          ], { action: 'googleClient' });
      break;
    }
    case 'assistant-privacy': {
      const rules = view.project!.confidential || {};
      show('Confidentialité', 'Ces mails ne sont jamais lus par les agents.',
        [area('addresses', 'Adresses', (rules.addresses || []).join('\n'), 'Une adresse par ligne'), area('domains', 'Domaines', (rules.domains || []).join('\n'), 'Ex. banque.fr')], { action: 'assistantPrivacy' });
      break;
    }
    case 'prepare-assistant':
      show('Préparer mon assistant', view.project!.accounts?.length ? 'Une assistante et ses trois routines : tri des mails, résumé du jour, relances.' : 'Une assistante prête à l’emploi. Ses routines s’activeront quand tu auras connecté ta messagerie.',
        [
            select('cli', 'Moteur d’exécution', Object.entries(engines), 'claude'),
            h('div', { id: 'team-model' }, [modelField('model', 'Modèle facultatif', '', 'cli', 'claude', false)]),
            h('p', { class: 'note' }, [
            'Avec Ollama, le contenu des mails reste sur ta machine. Les autres moteurs l’envoient à leur fournisseur.'
          ])
          ], { action: 'prepareAssistant', submit: 'Préparer' });
      break;
    case 'setup-project':
      void openSetup();
      break;
    case 'prepare-team':
      show('Préparer mon équipe', 'Un court message teste le moteur avant la création des rôles manquants. Les agents existants sont conservés.',
        [
            select('cli', 'Moteur', Object.entries(engines), 'codex'),
            h('div', { id: 'team-model' }, [modelField('model', 'Modèle facultatif', '', 'cli', 'codex', false)])
          ],
        { action: 'prepareTeam', submit: 'Tester et préparer' });
      break;
    case 'goal-new': {
      const team = items('agents');
      const repos = items('repos');
      if (!repos.length || team.length < 2) {
        show('Préparer ton équipe', 'Associe un dépôt et configure deux agents distincts.', [route('repos', 'Dépôts'), ' ', route('agents', 'Agents')]);
        break;
      }
      const options = team.map(member => [member.id, member.name + ' · ' + member.role]);
      const dev = team.find(member => /dévelop|develop/i.test(member.role!)) || team[0];
      const lead = team.find(member => member.id !== dev.id && /lead|qa/i.test(member.role!)) || team.find(member => member.id !== dev.id);
      show('Confier un objectif', 'Le responsable analyse le dépôt et prépare le plan.',
        [field('title', 'Objectif'), area('instructions', 'Résultat attendu', '', 'Comment vérifier la livraison ?'), field('criterion', 'Critère de réussite pour plusieurs livraisons', '', { required: false, placeholder: 'Ex. Terminer une première mission en moins de 10 minutes' }), field('criterionCommand', 'Commande de vérification après fusion', '', { required: false, placeholder: 'Facultatif · utilise le mode de test du dépôt' }), select('repo', 'Dépôt', repos.map(repo => [repo.id, repo.name]), repos[0].id), select('agent', 'Responsable du plan', options, (team.find(member => /product|manager/i.test(member.role!)) || lead)!.id), select('developer', 'Développeur', options, dev.id), select('reviewer', 'Relecteur', options, lead!.id), select('mode', 'Autonomie', [['manual','Je valide le plan et la publication'], ['draft','Exécuter le plan et ouvrir une PR brouillon']], view.project!.objectiveMode || 'manual')],
        { action: 'objective', submit: 'Confier à l’équipe' });
      break;
    }
    case 'goal-approve': {
      const goal = items('runs').find(item => item.id === id)!.objective;
      show(goal.question ? 'Répondre et valider le plan' : 'Ajuster le plan', 'Le développeur reçoit le plan tel que tu le laisses ici.',
        [area('plan', 'Plan et critères', goal.plan, '', 6000, 14), (goal.question ? [
            area('answer', textValue(goal.question), '', '', 1200),
            h('label', { class: 'check-field' }, [
            h('input', { type: 'checkbox', name: 'remember' }),
            ' Valider et conserver cette décision dans la mémoire du projet'
          ]),
            h('details', null, [
            h('summary', null, ['Fiche de décision']),
            field('decisionAuthor', 'Auteur', '', { placeholder: 'Utilisateur local', required: false }),
            area('decisionReason', 'Raison de la décision', '', '', 1200),
            area('decisionAlternatives', 'Alternatives écartées', '', '', 1200)
          ])
          ] : '')],
        { action: 'objectiveApprove', id, submit: 'Lancer le développement' });
      break;
    }
    case 'goal-verify': {
      const goal = items('runs').find(item => item.id === id)?.objective;
      if (!goal) break;
      show('Enregistrer le résultat', goal.criterion,
        [area('verification', 'Résultat observé', '', 'Décris ce que tu as mesuré après la livraison.'), select('result', 'Décision', [['continue', 'Préparer la prochaine livraison'], ['met', 'Critère atteint · Terminer l’objectif']], 'continue')],
        { action: 'objectiveVerify', id, task: goal.task, submit: 'Enregistrer' });
      break;
    }
    case 'goal-replace-delivery': {
      const goal = items('runs').find(item => item.id === id)?.objective;
      if (!goal) break;
      show('Préparer une autre livraison', 'La PR fermée reste dans l’historique de l’objectif.',
        field('reason', 'Motif de la fermeture', '', { required: false, placeholder: 'Facultatif' }),
        { action: 'objectiveReplaceDelivery', id, task: goal.task, submit: 'Préparer la suite' });
      break;
    }
    case 'draft-dismiss': {
      const source = items('inbox').find(item => item.issueDrafts?.some(draft => draft.id === id));
      const draft = source?.issueDrafts!.find(item => item.id === id);
      if (!draft) break;
      show('Écarter la proposition', draft.title,
        field('reason', 'Motif', '', { required: false, placeholder: 'Facultatif' }),
        { action: 'draftDecision', id: source!.id, draft: id, status: 'dismissed', submit: 'Écarter' });
      break;
    }
    case 'context': {
      const context = view.project!.context || {};
      show('Contexte du projet', 'Un agent lit tes sources et prépare une fiche. Tu la relis, puis elle rejoint la mémoire de tous les agents.',
        [area('about', 'Explique le projet', context.about, 'À quoi sert-il, pour qui, ce qui le distingue, ce que les agents doivent savoir…'), sourceFields(context.sources || { pages: view.project!.brand?.site ? [view.project!.brand.site] : [] }), agentSelect(context.agent)], { action: 'contextDraft', submit: 'Analyser' });
      break;
    }
    case 'brand': {
      const brand = view.project!.brand || {};
      const auto = !brandReady(brand) || brand.mode === 'auto';
      show('Charte de communication', 'Elle s’applique à tous les visuels et aux textes du projet.',
        [
            select('mode', 'Identité visuelle', [['auto', 'Automatique · déduite du site, sinon choisie par l’agent'], ['manual', 'Personnalisée']], auto ? 'auto' : 'manual'),
            h('label', null, [
            'Site du projet (facultatif)',
            h('input', { name: 'site', type: 'url', value: brand.site || '', placeholder: 'https://exemple.fr' })
          ]),
            h('button', { type: 'button', class: 'btn secondary', 'data-action': 'import-brand' }, ['Détecter la charte du site']),
            h('p', { class: 'note', role: 'status', 'data-brand-result': '' }),
            h('fieldset', { class: 'brand-fields', 'data-brand': '', hidden: Boolean(auto) }, [
            h('legend', null, ['Couleurs, police et logo']),
            field('background', 'Fond', brand.background || '#152239', { type: 'color' }),
            field('accent', 'Accent', brand.accent || '#69edc5', { type: 'color' }),
            select('font', 'Police', [['sans-serif', 'Manrope · moderne'], ['Georgia', 'Georgia · éditoriale'], ['monospace', 'Monospace · technique']], brand.font),
            h('label', null, [
              'Logo PNG ou JPEG',
              h('input', { type: 'file', name: 'logo', accept: 'image/png,image/jpeg' })
            ]),
            h('div', { hidden: true, 'data-brand-logo': '' }, [
              h('img', { width: '100', alt: 'Logo détecté' }),
              h('label', { class: 'check-field' }, [h('input', { type: 'checkbox', name: 'useSiteLogo' }), ' Utiliser ce logo'])
            ]),
            (brand.logo ? h('label', { class: 'check-field' }, [h('input', { type: 'checkbox', name: 'removeLogo' }), ' Retirer le logo actuel']) : '')
          ]),
            h('div', { class: 'visual-preview', 'data-brand-preview': '', 'aria-live': 'polite' }),
            (view.state!.videoEngine?.themes ? select('videoTheme', 'Univers des vidéos du projet', Object.entries(view.state!.videoEngine.themes), brand.videoTheme || 'auto') : ''),
            area('tone', 'Ton', brand.tone, 'Clair et factuel', 500),
            area('avoid', 'Sujets à éviter', brand.avoid, '', 500)
          ], { action: 'brand', submit: 'Enregistrer la charte' });
      break;
    }
    case 'project':
    case 'edit-project': {
      const data: Partial<Project> = action === 'edit-project' && view.project ? view.project : {};
      if (data.type === 'assistant') return;
      const modules = modulesOf(data);
      show(data.id ? 'Réglages du projet' : 'Nouveau projet', '',
        [
            field('name', 'Nom du projet', data.name, { placeholder: 'Ex. Running Coach' }),
            area('description', 'Description', data.description, 'Quel est le but du projet ?'),
            (data.id && !isPreview && items('agents').length ? h('div', { class: 'page-actions' }, [
            button('Contexte et site web', 'context', 'book', 'secondary'),
            button('Charte', 'brand', 'edit', 'secondary')
          ]) : ''),
            h('fieldset', { class: 'project-modules' }, [
            h('legend', null, ['Que veux-tu faire ?']),
            (['dev', 'communication', 'assistant'] as const).map(module => h('label', { class: 'check-field' }, [
            h('input', { type: 'checkbox', name: 'module-' + module, checked: Boolean(modules.includes(module)) }),
            ' ',
            ({ dev: 'Développement · gérer des dépôts et livrer des missions', assistant: 'Assistant · organiser mes mails et mon agenda', communication: 'Communication · préparer des textes, visuels et campagnes' })[module]
          ]))
          ]),
            (!isPreview ? h('div', { 'data-dev-mode': '', hidden: !(modules.includes('dev')) }, [
            select('objectiveMode', 'Demandes confiées depuis l’accueil', objectiveModes, data.objectiveMode || 'manual'),
            h('p', { class: 'note' }, [
              'Le plan reste visible dans l’objectif. Une question de l’équipe ou une modification de la CI demande toujours ta réponse.'
            ])
          ]) : ''),
            (!data.id && !isPreview ? h('div', { 'data-dev-source': '' }, [
            select('source', 'Dépôt initial', [['local', 'Dossier Git existant'], ['github', 'Cloner depuis GitHub'], ['new', 'Créer un nouveau dépôt'], ['none', 'Ajouter un dépôt plus tard']], 'local'),
            h('div', { 'data-new-source': '', hidden: true }, [
              field('repoName', 'Nom du dépôt', '', { required: false, placeholder: 'Par défaut, le nom du projet en minuscules' }),
              h('label', { class: 'check-field' }, [
                h('input', { type: 'checkbox', name: 'github' }),
                ' Créer aussi le dépôt sur GitHub, en privé, avec gh'
              ]),
              h('p', { class: 'note' }, [
                'Le dépôt part d’un README tiré de la description : décris ce que tu veux construire dans un premier objectif, l’équipe choisit le langage et crée la structure. Sans GitHub, le projet reste sur ta machine : tu valides chaque mission, et elle est intégrée directement dans la branche main du dépôt. Tu pourras le relier à GitHub plus tard depuis Dépôts.'
              ])
            ]),
            h('div', { 'data-github-source': '', hidden: true }, [
              field('githubUrl', 'URL GitHub', '', { required: false, placeholder: 'https://github.com/organisation/depot' })
            ]),
            h('div', { 'data-source-path': '' }, [
              field('sourcePath', 'Chemin du dossier Git', '', { placeholder: '/Users/…/mon-depot' }),
              (view.state!.serverMode ? '' : h('button', { class: 'btn secondary', type: 'button', 'data-action': 'browse-folder' }, ['Choisir un dossier sur macOS'])),
              h('p', { class: 'note', 'data-source-hint': '' }, ['Choisis un dépôt déjà cloné ou saisis son chemin absolu.'])
            ])
          ]) : ''),
            removeButton('Supprimer le projet', 'project-remove', data.id!)
          ], { action: 'project', id: data.id });
      break;
    }
    case 'agent': {
      const data: Partial<Agent> = items('agents').find(item => item.id === id) || {};
      if (view.project!.type === 'assistant') {
        show(data.id ? 'Configurer ' + data.name : 'Ajouter une assistante', 'Elle lit tes mails et ton agenda par un script en bac à sable, et prépare des brouillons que tu envoies toi-même.',
          [
              field('name', 'Nom', data.name ?? 'Iris', { placeholder: 'Ex. Iris' }),
              select('cli', 'Moteur d’exécution', Object.entries(engines), data.cli),
              modelField('model', 'Modèle', data.model, 'cli', data.cli || 'claude', false),
              h('p', { class: 'note' }, [
              'Avec Ollama, le contenu de tes mails reste sur ta machine. Claude, Codex et Copilot l’envoient à leur fournisseur.'
            ]),
              area('instructions', 'Consignes', data.instructions, 'Ton, signature, règles de tri. Ex. Tutoie mes proches, vouvoie les clients. Signe « Corentin ». Les factures vont dans « à lire ».'),
              permissionFields(data),
              advancedTimeout(data),
              removeButton('Supprimer l’assistante', 'agent-remove', data.id!)
            ], { action, id: data.id });
        break;
      }
      if (!hasDev()) {
        show(data.id ? 'Configurer ' + data.name : 'Ajouter un agent', 'Choisis son rôle et ses accès.',
          [
              h('div', { class: 'form-grid' }, [
              field('name', 'Nom', data.name ?? 'Léa', { placeholder: 'Ex. Léa' }),
              field('role', 'Rôle', data.role ?? 'Rédacteur', { placeholder: 'Ex. Rédacteur' })
            ]),
              select('cli', 'Moteur d’exécution', Object.entries(engines), data.cli),
              modelField('model', 'Modèle', data.model, 'cli', data.cli || 'claude', false),
              h('label', { class: 'check-field' }, [
              h('input', { name: 'codeMode', type: 'checkbox', checked: Boolean(data.codeMode) }),
              ' Code mode · rassemble l’activité utile par un script avant d’écrire, pour moins de tokens'
            ]),
              area('instructions', 'Consignes', data.instructions, 'Voix et sujets à éviter. Ex. Phrases courtes, à la première personne. Pas de jargon. Ne parle jamais des clients par leur nom.'),
              permissionFields(data),
              advancedTimeout(data),
              removeButton('Supprimer l’agent', 'agent-remove', data.id!)
            ], { action, id: data.id });
        break;
      }
      show(data.id ? 'Configurer ' + data.name : 'Ajouter un agent', 'Définis son rôle, le CLI et les consignes à suivre.',
        [
            h('div', { class: 'form-grid' }, [
            field('name', 'Nom', data.name, { placeholder: 'Ex. Alex' }),
            field('role', 'Rôle', data.role, { placeholder: 'Ex. Product Manager' })
          ]),
            select('cli', 'Moteur d’exécution', Object.entries(engines), data.cli),
            modelField('model', 'Modèle', data.model, 'cli', data.cli || 'claude', false),
            (hasDev() ? h('div', { class: 'template-row' }, [
            select('roleTemplate', 'Script de départ', [['', 'Choisir un rôle'], ...Object.entries(roleScripts).map(([key, script]) => [key, script.role])], '', false),
            h('button', { class: 'btn secondary', type: 'button', 'data-action': 'apply-agent-template' }, ['Utiliser ce script'])
          ]) : ''),
            (hasDev() ? [
            select('securityMode', 'Confidentialité du rôle Sécurité', [['strict', 'Stricte · Ollama uniquement'], ['external', 'Autoriser les moteurs externes']], data.externalSecurity ? 'external' : 'strict'),
            h('p', { class: 'note' }, [
            'En mode externe, les fournisseurs choisis peuvent recevoir les alertes, le code et les corrections. Ce réglage concerne uniquement le rôle Sécurité.'
          ])
          ] : ''),
            area('instructions', 'Instructions', data.instructions, 'Explique à l’agent ce qu’il doit rechercher et restituer.'),
            h('details', { class: 'advanced' }, [
            h('summary', null, ['Options avancées']),
            permissionFields(data),
            (hasDev() ? [
            select('developmentMode', 'Façon de développer', developmentModeOptions, developmentModeOf(data)),
            h('p', { class: 'note' }, [
            'Automatique : Codex travaille dans une copie Git sur une mission à un dépôt, les autres moteurs avancent outil par outil et lancent les tests en conteneur quand le dépôt en a un.'
          ])
          ] : ''),
            (modulesOf(view.project).some(m => m !== 'dev') ? h('label', { class: 'check-field' }, [
            h('input', { name: 'codeMode', type: 'checkbox', checked: Boolean(data.codeMode) }),
            ' Code mode · l’agent lit les données par un script en bac à sable et ne reçoit que le résultat utile (communication)'
          ]) : ''),
            (hasDev() ? skillFields(data) : ''),
            field('timeoutMinutes', 'Délai maximal par appel au CLI · minutes', data.timeoutMinutes || '', { required: false, type: 'number', placeholder: '5' }),
            h('p', { class: 'note' }, ['Une mission relancée après un dépassement de délai double ce délai, jusqu’à 60 minutes.']),
            (hasDev() ? [
            h('label', { class: 'check-field' }, [
            h('input', { name: 'githubBacklog', type: 'checkbox', checked: Boolean(data.githubBacklog) }),
            ' Inclure les issues GitHub ouvertes dans ses analyses'
          ]),
            h('label', { class: 'check-field' }, [
            h('input', { name: 'createIssues', type: 'checkbox', checked: Boolean(data.createIssues) }),
            ' Préparer jusqu’à trois propositions d’issues par analyse. Tu choisis lesquelles publier sur GitHub.'
          ])
          ] : ''),
            (items('repos').length ? [
            select('repoScope', 'Dépôts accessibles', [['all', 'Tous les dépôts du projet'], ['selected', 'Une sélection de dépôts']], data.repoIds ? 'selected' : 'all'),
            h('div', { class: 'repo-choices', hidden: !(data.repoIds) }, [
            items('repos').map(repo => h('label', { class: 'check-field' }, [
              h('input', { type: 'checkbox', name: 'repo:' + repo.id, checked: Boolean(data.repoIds?.includes(repo.id)) }),
              ' ',
              textValue(repo.name)
            ]))
          ])
          ] : '')
          ]),
            removeButton('Supprimer l’agent', 'agent-remove', data.id!)
          ], { action, id: data.id });
      break;
    }
    case 'project-budget':
      show('Plafond quotidien', 'Nombre maximal d’appels aux moteurs avec quota pour ce projet.',
        field('dailyCalls', 'Appels par jour', view.project!.budget?.dailyCalls ?? '', { type: 'number', required: false, placeholder: 'Sans limite' }),
        { action: 'projectBudget' });
      break;
    case 'repo':
      show('Ajouter un dépôt', 'Associe un clone existant ou laisse Local AI Team en créer un nouveau.',
        [
            select('source', 'Dépôt', [['local', 'Dossier Git existant'], ['new', 'Créer un nouveau dépôt']], 'local'),
            field('name', 'Nom du dépôt', '', { placeholder: 'organisation / dépôt' }),
            field('path', 'Chemin local absolu', '', { placeholder: '/Users/…/mon-depot' }),
            h('div', { 'data-new-repo': '', hidden: true }, [newRepoFields()])
          ], { action, submit: 'Associer' });
      break;
    case 'repo-github': {
      const repo = items('repos').find(item => item.id === id);
      if (!repo) return;
      show('Relier à GitHub', repo.name + ' · ' + repo.path,
        [
            field('name', 'Nom du nouveau dépôt GitHub', repo.name, { required: false }),
            field('url', 'Ou l’URL d’un dépôt GitHub vide existant', '', { required: false, placeholder: 'https://github.com/organisation/depot' }),
            h('p', { class: 'note' }, [
            'Sans URL, gh crée un dépôt privé à ton nom. La branche actuelle y est poussée. Ensuite, les missions se publient en PR et le workflow GitHub devient disponible.'
          ])
          ],
        { action: 'repoGithub', id, submit: 'Relier' });
      break;
    }
    case 'repo-test': {
      const repo = items('repos').find(item => item.id === id);
      if (!repo) return;
      const mode = repo.test?.mode || (repo.test?.image ? 'container' : 'local');
      show('Tests et CI', repo.name,
        [
            (repo.test?.detected ? h('p', { class: 'note' }, [
            'Commande détectée automatiquement d’après ',
            textValue(repo.test.detected),
            ' lors d’une mission. Modifie-la si besoin : ton réglage est conservé.'
          ]) : ''),
            select('mode', 'Exécution des tests', [['local', 'Sur cette machine'], ['container', 'Dans un conteneur Docker ou Podman']], mode),
            h('p', { class: 'note', 'data-local-test': '', hidden: !(mode === 'local') }, [
            'Les tests tournent sur une copie temporaire du commit avec les droits de ton compte. Utilise ce mode pour les dépôts de confiance.'
          ]),
            h('div', { class: 'template-row' }, [
            select('testTemplate', 'Script de test de départ', [['', 'Choisir une stack'], ['node', 'Node.js'], ['python', 'Python'], ['maven', 'Java Maven'], ['go', 'Go']], '', false),
            h('button', { class: 'btn secondary', type: 'button', 'data-action': 'apply-test-template' }, ['Utiliser ce script'])
          ]),
            h('div', { 'data-container-test': '', hidden: !(mode === 'container') }, [
            field('image', 'Image de conteneur locale', repo.test?.image, { required: false, placeholder: 'node:22-bookworm' }),
            h('label', { class: 'check-field' }, [
              h('input', { type: 'checkbox', name: 'pull', checked: Boolean(repo.test?.pull) }),
              ' Autoriser le téléchargement de l’image si elle manque'
            ]),
            h('p', { class: 'note' }, [
              'Seulement pour les images officielles node:22-alpine, python:3.12-slim, maven:3-eclipse-temurin-21, gradle:8-jdk21, golang:1-alpine et rust:1-slim, de 150 à 800 Mo.'
            ]),
            (repo.test?.missing ? h('p', { class: 'note' }, [
            textValue(repo.test.missing),
            ' n’est pas installé sur cette machine, d’où le conteneur. Mieux vaut l’installer, puis choisir « Sur cette machine » : les tests sont plus rapides, sans image à télécharger.'
          ]) : '')
          ]),
            field('install', 'Installation des dépendances · avant les tests, avec réseau', repo.test?.install, { required: false, placeholder: 'auto, ou npm ci --ignore-scripts' }),
            h('p', { class: 'note' }, [
            '« auto » installe ce que déclarent package.json ou requirements.txt, sans scripts d’installation, et garde le résultat en cache tant qu’ils ne changent pas. Vide : rien n’est installé. Les tests restent sans réseau en conteneur.'
          ]),
            select('dependencyCheck', 'Contrôle des dépendances ajoutées', [['on', 'Oui, avant de les installer'], ['off', 'Non, n’envoyer aucun nom de paquet']], repo.dependencyCheck || 'on'),
            h('p', { class: 'note' }, ['Vérifie que chaque paquet npm ou Python ajouté existe et n’a pas de faille grave connue. Seuls son nom et sa version sont envoyés à npm, PyPI et OSV.dev.']),
            area('command', 'Commande de test', repo.test?.command, 'npm test'),
            area('checks', 'Contrôles CI exigés pour le merge · un nom par ligne', (repo.test?.checks || []).join('\n'), 'test\nlint')
          ],
        { action: 'repoTest', id });
      break;
    }
    case 'autonomy': {
      const data: Partial<NonNullable<Project['autonomy']>> = view.project!.autonomy || {};
      const agents = items('agents').map(agent => [agent.id, agent.name + ' · ' + agent.role]);
      const team = data.developers ?? [data.developer].filter(Boolean);
      show('Configurer le workflow', 'Chaque issue est prise par un développeur disponible. Le relecteur relit les missions une par une.',
        [
            select('mode', 'Niveau d’autonomie', Object.entries(modes), data.mode || 'manual'),
            select('issueSource', 'Issues à prendre en charge', [['label', 'Issues avec un label GitHub'], ['unassigned', 'Issues ouvertes non assignées']], data.issueSource || 'label'),
            h('div', { 'data-workflow-label': '', hidden: Boolean(data.issueSource === 'unassigned') }, [field('label', 'Label GitHub', data.label || 'local-ai-team-ready', { required: false })]),
            h('fieldset', { class: 'task-repos' }, [
            h('legend', null, ['Développeurs']),
            items('agents').map(agent =>
          h('label', { class: 'check-field' }, [
              h('input', { name: 'developer:' + agent.id, type: 'checkbox', checked: Boolean(team.includes(agent.id)) }),
              ' ',
              textValue(agent.name + ' · ' + agent.role + ' · ' + (engines[agent.cli] || agent.cli))
            ]))
          ]),
            h('div', { class: 'form-grid' }, [
            select('reviewer', 'Relecteur', [['', 'Sélectionner'], ...agents], data.reviewer, false),
            select('parallel', 'Missions en parallèle', [1, 2, 3, 4].map(count => [count, count === 1 ? '1 · une à la fois' : String(count)]), data.parallel ?? 1)
          ]),
            h('p', { class: 'note' }, [
            'Plusieurs développeurs sur le même moteur partagent son abonnement : mélange Claude Code et Codex pour aller plus vite. Avec Ollama, une seule machine traite les demandes une par une. En merge autonome, les missions restent une à la fois.'
          ]),
            h('fieldset', { class: 'task-repos' }, [
            h('legend', null, ['Dépôts autorisés']),
            items('repos').map(repo =>
          h('label', { class: 'check-field' }, [
              h('input', { name: 'repo:' + repo.id, type: 'checkbox', checked: Boolean(data.repos?.includes(repo.id)) }),
              ' ',
              textValue(repo.name)
            ]))
          ]),
            h('fieldset', { class: 'task-repos' }, [
            h('legend', null, ['Branche de travail (départ et arrivée des missions)']),
            items('repos').map(repo =>
          field('branch:' + repo.id, repo.name, data.branches?.[repo.id] || '', { required: false, placeholder: 'Ex. dev' })),
            h('p', { class: 'note' }, [
              'Chaque mission part de cette branche et propose ses changements vers elle. Si la branche n’existe pas sur GitHub, la mission s’arrête. Pour une issue GitHub, indique la branche avant le lancement. En local, un champ vide conserve la branche active. Pour proposer des changements vers la branche principale, saisis explicitement son nom.'
            ])
          ]),
            select('maxCorrections', 'Boucles avant intervention', [0, 1, 2, 3, 4, 5].map(n => [String(n), n ? String(n) : '0 (manuel)']), Math.min(5, view.project!.maxCorrections ?? 5)),
            field('dailyCalls', 'Réserver une part de ton quota · appels par jour au plus pour ce projet', view.project!.budget?.dailyCalls ?? '', { type: 'number', required: false, placeholder: 'Sans limite' }),
            h('p', { class: 'note' }, [
            'Utile si tu utilises aussi tes CLI à la main ou sur d’autres projets. Ollama en local n’est pas compté. Quand un CLI atteint la limite de ton abonnement, son moteur se met en pause jusqu’au reset et les missions reprennent ensuite.'
          ]),
            h('label', { class: 'check-field' }, [
            h('input', { name: 'polish', type: 'checkbox', checked: Boolean(data.polish) }),
            ' Faire traiter automatiquement les suggestions d’une PR validée (un développement et une revue de plus)'
          ]),
            h('label', { class: 'check-field' }, [
            h('input', { name: 'repairGithub', type: 'checkbox', checked: Boolean(data.repairGithub) }),
            ' Autoriser une correction sur la même PR après un échec CI ou une demande de corrections'
          ]),
            h('label', { class: 'check-field' }, [
            h('input', { name: 'confirmMerge', type: 'checkbox' }),
            ' J’autorise le merge autonome après la CI et les règles GitHub.'
          ])
          ],
        { action: 'autonomy' });
      break;
    }
    case 'schedule': {
      const data: Partial<Schedule> = items('schedules').find(item => item.id === id) || {};
      const securityTeam = items('agents').map(a => [a.id, a.name + ' · ' + a.cli]);
      const day = data.day ?? 'available';
      const proposalMode = data.proposalMode === undefined ? 'auto' : data.proposalMode ? 'on' : 'off';
      const choices = [['available', 'Dès que l’agent est disponible'], ['hourly', 'Toutes les heures'], ['daily', 'Tous les jours'], ...[1, 2, 3, 4, 5, 6, 0].map(index => [index, days[index]])];
      show(data.id ? 'Modifier la mission planifiée' : 'Planifier une mission', hasDev() ? 'Planifie une analyse. Pour développer des issues automatiquement, utilise le Workflow GitHub.' : 'Le résultat sera soumis à validation dans la boîte de réception.',
        [
            field('title', 'Mission', data.title, { placeholder: 'Ex. Explorer de nouvelles fonctionnalités' }),
            moduleField(data.id ? data.module ?? 'dev' : undefined),
            agentSelect(data.agent),
            modelField('model', 'Modèle pour cette planification', data.model, 'agent', data.agent || items('agents')[0]?.id),
            select('day', 'Déclenchement', choices, day),
            (hasDev() ? h('details', { open: Boolean(data.updateDeveloper) }, [
            h('summary', null, ['Sécurité · mises à jour Dependabot']),
            h('p', { class: 'note' }, [
              'En mode strict, les trois rôles utilisent Ollama. Choisis un développeur distinct du relecteur. Après tests et revue, une PR brouillon sera ouverte sur chaque dépôt GitHub privé concerné.'
            ]),
            select('updateDeveloper', 'Développeur des corrections', [['', 'Rapport seul'], ...securityTeam], data.updateDeveloper, false),
            modelField('updateDevModel', 'Modèle de développement', data.updateDevModel, 'updateDeveloper', data.updateDeveloper),
            select('updateReviewer', 'Relecteur', [['', 'Agent Sécurité de la mission'], ...securityTeam], data.updateReviewer, false),
            modelField('updateReviewModel', 'Modèle de revue', data.updateReviewModel, 'updateReviewer', data.updateReviewer || data.agent || items('agents')[0]?.id)
          ]) : ''),
            select('proposalMode', 'Mode propositions', [['auto', 'Selon le rôle de l’agent'], ['on', 'Activé'], ['off', 'Désactivé']], proposalMode),
            field('proposalLimit', 'Propositions maximum par passage', data.proposalLimit ?? 3, { type: 'number' }),
            field('pendingLimit', 'Propositions en attente maximum pour cet agent', data.pendingLimit ?? 9, { type: 'number' }),
            h('div', { 'data-fixed-time': '', hidden: Boolean(['available', 'hourly'].includes(day)) }, [
            field('time', 'Heure · Europe/Paris', data.time ?? '09:00', { type: 'time', required: false })
          ]),
            area('instructions', 'Consignes', data.instructions, 'Que doit livrer l’agent ?'),
            h('label', { class: 'check-field' }, [
            h('input', { name: 'active', type: 'checkbox', checked: Boolean(data.active !== false) }),
            ' Activer cette planification'
          ]),
            removeButton('Supprimer la planification', 'schedule-remove', data.id!)
          ],
        { action, id: data.id });
      break;
    }
    case 'run': {
      const source = items('inbox').find(item => item.id === id);
      const lead = items('agents').find(item => /tech lead/i.test(item.role!));
      const context = hasDev() ? 'Le CLI analyse un aperçu Git et les notes du projet.' : 'L’agent utilise les consignes et la mémoire du projet.';
      show('Lancer une mission', view.project!.sample ? 'Cette exécution utilise les données d’exemple.' : context + ' Le résultat arrive dans ta boîte de réception.',
        [field('title', 'Mission', source ? 'Approfondir · ' + source.title : '', { placeholder: hasDev() ? 'Ex. Examiner les prochaines évolutions' : 'Ex. Préparer un brouillon' }), moduleField(source?.module), agentSelect(source ? lead?.id : undefined), modelField('model', 'Modèle pour cette mission', '', 'agent', (source ? lead?.id : null) || items('agents')[0]?.id), area('instructions', 'Consignes', '', 'Précise le résultat attendu.')],
        { action, source: source?.id, submit: 'Lancer' });
      break;
    }
    case 'task-code':
    case 'task-pull':
    case 'task-issue':
      openTaskForm(action.slice(5), id);
      break;
    case 'task-new-cycle':
      show('Autoriser un nouveau cycle', 'Le développeur reprend le travail conservé et la dernière revue, avec un nouveau budget d’allers-retours.',
        area('instructions', 'Consignes complémentaires (facultatif)', '', 'Ce qu’il faut privilégier, abandonner ou préciser', 2000),
        { action: 'taskNewCycle', id, submit: 'Lancer un nouveau cycle' });
      break;
    case 'task-allow-secrets': {
      const check = items('tasks').find(item => item.id === id)?.secretCheck;
      if (check?.state !== 'found') return;
      show('Ce ne sont pas des secrets ?', 'Confirme seulement si ces valeurs peuvent être lues par tous ceux qui ont accès au dépôt. Elles ne seront plus signalées dans ce dépôt, et la mission reprendra sans nouveau développement.',
        [h('ul', { class: 'review-lines' }, check.findings.map(item => h('li', null, [h('code', null, [item.path + ':' + item.line]), ' ' + item.kind]))),
          h('input', { type: 'hidden', name: 'check', value: check.date })],
        { action: 'taskAllowSecrets', id, submit: 'Confirmer et continuer' });
      break;
    }
    case 'task-allow-dependencies': {
      const check = items('tasks').find(item => item.id === id)?.dependencyCheck;
      if (check?.state !== 'found') return;
      show('Accepter ces dépendances ?', 'Vérifie chaque paquet avant de confirmer : il sera installé pour lancer les tests. Ces points ne seront plus signalés dans ce dépôt pour les mêmes versions.',
        [h('ul', { class: 'review-lines' }, check.findings.map(item => h('li', null, [h('code', null, [item.name + (item.version ? ' ' + item.version : '')]), ' ' + item.detail]))),
          h('input', { type: 'hidden', name: 'check', value: check.date })],
        { action: 'taskAllowDependencies', id, submit: 'Accepter et continuer' });
      break;
    }
    case 'task-review-direct': {
      const task = items('tasks').find(item => item.id === id);
      if (!task) return;
      const others = items('agents').filter(agent => agent.id !== task.developer && task.repos.every(repo => !agent.repoIds || agent.repoIds.includes(repo)));
      if (!others.length) {
        show('Demander une revue', 'Il faut un second agent ayant accès au dépôt.', h('div', { class: 'form-actions wrap' }, [route('agents', 'Gérer les agents')]));
        return;
      }
      show('Demander une revue', 'Le relecteur vérifie les modifications actuelles. S’il demande des corrections, le développeur reprend selon tes réglages.',
        [select('reviewer', 'Relecteur', others.map(agent => [agent.id, agent.name + ' · ' + agent.role]), (others.find(agent => /lead|qa/i.test(agent.role!)) || others[0]).id)],
        { action: 'taskReviewDirect', id, submit: 'Lancer la revue' });
      break;
    }
    case 'task-compare': {
      const task = items('tasks').find(item => item.id === id);
      if (!task) return;
      const team = agentsForRepo(task.repos[0]).filter(agent => !task.confidential || task.externalSecurity || agent.cli === 'ollama');
      const options = (role: 'developer' | 'reviewer') => [['', 'Choisir un agent'], ...team.filter(agent => agent.id !== task[role]).map(agent => [agent.id, agent.name + ' · ' + agent.role])];
      show('Comparer avec une autre équipe', 'Les deux équipes travaillent à partir du même commit. Publier une variante annule l’autre.',
        [select('developer', 'Autre développeur', options('developer'), ''), select('reviewer', 'Autre relecteur', options('reviewer'), '')],
        { action: 'taskCompare', id, submit: 'Lancer la comparaison' });
      break;
    }
    case 'task-publish': {
      const task = items('tasks').find(item => item.id === id);
      if (!task) return;
      const remote = task.kind === 'pull' ? task.pull?.origin : task.patches?.map(patch => patch.origin).filter(Boolean).join(', ');
      // Repositories without GitHub receive the reviewed commit directly on their branch.
      const local = deliversLocally(task);
      if (local) {
        show('Intégrer dans le dépôt', task.patches!.map(patch => patch.name + ' · branche ' + patch.branch).join(', '),
          [
              h('input', { type: 'hidden', name: 'text', value: task.summary || task.title }),
              h('p', { class: 'note' }, [
              'Le commit relu est ajouté à la branche, comme une PR fusionnée. Si la branche a avancé ou si des modifications locales gênent, rien n’est changé et la mission l’explique.'
            ]),
              h('label', { class: 'check-field' }, [
              h('input', { type: 'checkbox', name: 'approved', required: true }),
              ' J’ai vérifié le diff et j’autorise l’intégration.'
            ])
            ],
          { action: 'taskPublish', id, revision: task.candidate, submit: 'Intégrer' });
        break;
      }
      const title = task.kind === 'pull' ? 'Publier la revue GitHub' : 'Publier les PR en brouillon';
      show(title, (remote || 'GitHub') + (task.kind === 'pull' ? ' · PR #' + task.number : ''),
        [
            h('label', null, [
            'Texte publié',
            h('textarea', { name: 'text', rows: '7', maxlength: '16000', required: true, readonly: Boolean(task.publication), value: textValue(task.publication?.text || (task.kind === 'pull' ? task.review!.comment : [task.summary, task.issue ? 'Closes #' + task.issue.number : '', task.review ? '### Revue de l’équipe' : '', task.review?.comment].filter(Boolean).join('\n\n'))) })
          ]),
            h('label', { class: 'check-field' }, [
            h('input', { type: 'checkbox', name: 'approved', required: true }),
            ' J’ai vérifié le diff et j’autorise cette publication.'
          ]),
            (task.comparison ? h('p', { class: 'note' }, ['Cette publication annule l’autre variante.']) : '')
          ],
        { action: 'taskPublish', id, revision: task.kind === 'pull' ? task.pull.sha : task.candidate, submit: 'Publier sur GitHub' });
      break;
    }
    case 'recover-draft': {
      const proposal = items('inbox').find(item => item.id === id);
      const repos = items('repos').filter(repo => repo.path);
      const candidates = proposal?.recoverableProposals || [];
      if (!candidates.length || !repos.length) return;
      show('Récupérer un brouillon', 'Choisis une proposition qui n’a pas encore d’issue GitHub.',
        [select('number', 'Proposition', [['', 'Choisir une proposition'], ...candidates.map((item: { number: string; title: string }) => [item.number, item.number + '. ' + item.title])], ''), select('repo', 'Dépôt', repos.map(repo => [repo.id, repo.name]), repos[0].id)],
        { action: 'recoverDraft', id, submit: 'Ajouter le brouillon' });
      break;
    }
    case 'issue': {
      const proposal = items('inbox').find(item => item.id === id && item.status === 'accepted');
      const repos = items('repos').filter(repo => repo.path);
      if (!proposal || !repos.length) return;
      const pending = proposal.issue;
      const config = view.project!.autonomy;
      const resumeLabel = pending?.label && config?.issueSource !== 'unassigned' &&
        ['draft', 'merge'].includes(config?.mode!) && !config!.paused &&
        config!.repos?.includes(pending.repo) && config!.label === pending.label;
      show(pending ? 'Reprendre la création de l’issue' : 'Créer une issue GitHub', 'Vérifie le dépôt et le texte de la proposition avant publication.',
        [
            (pending ? h('p', null, [textValue(repos.find(repo => repo.id === pending.repo)?.name || pending.origin)]) :
          select('repo', 'Dépôt', repos.map(repo => [repo.id, repo.name]), repos[0].id)),
            h('label', null, [
            'Titre',
            h('input', { name: 'title', value: pending?.title || proposal.title, required: true, readonly: Boolean(pending) })
          ]),
            h('label', null, [
            'Description',
            h('textarea', { name: 'text', rows: '8', maxlength: '16000', required: true, readonly: Boolean(pending), value: textValue(pending?.text || proposal.text.slice(0, 16000)) })
          ]),
            h('label', { class: 'check-field' }, [
            h('input', { name: 'approved', type: 'checkbox', required: true }),
            ' ',
            (pending?.url ? 'J’autorise la reprise de cette publication.' : 'J’autorise la création de cette issue sur GitHub.')
          ]),
            (pending?.url ? h('p', { class: 'form-error' }, [
            'L’issue existe déjà sur GitHub : ',
            (resumeLabel ? 'seule l’application du label « ' + textValue(pending.label) + ' » sera relancée.' : 'la publication sera terminée sans réappliquer le label.')
          ]) :
          h('div', { 'data-intake-field': '', id: 'takeover-field' }, [takeoverField(view.project!.autonomy, pending?.repo || repos[0].id, id)]))
          ],
        { action: 'publishIssue', id, ...(pending ? { repo: pending.repo } : {}), submit: pending?.url ? (resumeLabel ? 'Appliquer le label' : 'Terminer') : 'Créer l’issue' });
      break;
    }
    case 'dismiss': {
      const item = view.state!.inbox.find(item => item.id === id);
      if (!item) break;
      show('Écarter la proposition', 'Le motif sera pris en compte dans les prochaines analyses.',
        area('reason', 'Motif', '', 'Ex. Prévu dans un chantier existant.'),
        { action: 'decision', id, targetProject: item.project, status: 'dismissed', submit: 'Écarter' });
      break;
    }
    case 'agent-remove': {
      const agent = items('agents').find(item => item.id === id);
      if (!agent) return;
      show('Supprimer ' + agent.name, 'Ses planifications sont supprimées avec lui. L’historique des missions est conservé.',
        h('p', null, ['Confirmer la suppression de l’agent.']), { action: 'agentRemove', id, submit: 'Supprimer' });
      break;
    }
    case 'discussion-remove': {
      const first = discussionTurns(id).find(turn => turn.id === id);
      if (!first) return;
      show('Supprimer la discussion', first.title, h('p', null, [
          'Tous les messages et les réponses de l’agent sont supprimés. Un objectif préparé depuis cette discussion est conservé.'
        ]),
        { action: 'discussionRemove', id, submit: 'Supprimer' });
      break;
    }
    case 'schedule-remove': {
      const schedule = items('schedules').find(item => item.id === id);
      if (!schedule) return;
      show('Supprimer la planification', schedule.title, h('p', null, ['Une exécution en attente sera annulée.']), { action: 'scheduleRemove', id, submit: 'Supprimer' });
      break;
    }
    case 'project-remove':
      show('Supprimer ' + view.project!.name, 'Les agents, dépôts associés, planifications, propositions et missions du projet sont supprimés. Les clones Git restent sur ta machine.',
        field('confirm', 'Saisis le nom du projet pour confirmer', '', { placeholder: view.project!.name }), { action: 'projectRemove', submit: 'Supprimer définitivement' });
      break;
    case 'lesson-merge':
    case 'lesson-replace':
    case 'lesson-contradict': {
      const relation = action.slice('lesson-'.length);
      const lessons = items('lessons');
      const lesson = lessons.find(item => item.id === id);
      if (!lesson) break;
      const duplicates = ((view.state!.lessonDuplicates || []) as (string | undefined)[][]).filter(pair => pair.includes(id)).flat();
      const options = lessons.filter(item => item.id !== id && !item.replacedBy && (relation === 'merge' ?
        duplicates.includes(item.id) && (lesson.status === 'accepted' || item.status === 'pending') && (!item.decision || lesson.decision) :
        item.status === 'accepted' && (relation !== 'contradict' || !lesson.contradicts?.some(link => link.id === item.id))));
      if (!options.length) break;
      const [title, label, submit] = ({
        merge: ['Fusionner les quasi-doublons', 'Leçon à fusionner dans celle-ci', 'Confirmer la fusion'],
        replace: ['Remplacer une leçon', 'Leçon que celle-ci remplace', 'Confirmer le remplacement'],
        contradict: ['Relier deux leçons contradictoires', 'Leçon que celle-ci contredit', 'Confirmer la contradiction'],
      } as Record<string, string[]>)[relation];
      show(title, lesson.text, select('target', label, options.map(item => [item.id, item.text])),
        { action: 'lessonRelate', id, relation, submit });
      break;
    }
    case 'lesson-add':
      show('Ajouter une leçon', 'Une convention, un piège ou une décision que chaque agent doit connaître.',
        h('label', null, [
            'Leçon',
            h('textarea', { name: 'text', rows: '3', maxlength: '300', required: true, placeholder: 'Ex. Les dates sont stockées en UTC et affichées en Europe/Paris.' })
          ]),
        { action: 'lessonAdd', submit: 'Ajouter' });
      break;
    case 'memory-import':
      show('Importer la mémoire partagée', 'Lit .local-ai-team/memoire.md au dernier commit du dépôt choisi. Les leçons arrivent à valider. Les notes ne remplacent que des notes vides.',
        select('repo', 'Dépôt', items('repos').filter(repo => repo.path).map(repo => [repo.id, repo.name])), { action: 'memoryImport', submit: 'Importer' });
      break;
    case 'repo-remove':
      show('Dissocier le dépôt', 'Il sera retiré du projet. Le clone Git reste sur ta machine.', h('p', null, ['Confirmer la dissociation du dépôt.']), { action: 'repoRemove', id, submit: 'Dissocier' });
      break;
  }
}
// The first setup in one dialog: the engines found here, the team, then the tests read from the repository.
async function openSetup() {
  show('Préparer le projet', 'Vérification de cette machine et du dépôt…', h('p', { class: 'loading', role: 'status' }, ['Recherche des moteurs et de la commande de test…']));
  let found;
  try {
    found = await api({ action: 'setupSuggestion', project: view.project!.id });
  } catch (error) {
    if (dialog.open) show('Préparer le projet', '', h('p', { class: 'form-error' }, [textValue(errorMessage(error))]));
    return;
  }
  if (!dialog.open) return;
  const ordered = Object.entries(engines).sort(([left], [right]) => Number(found.available.includes(right)) - Number(found.available.includes(left)))
    .map(([cli, label]) => [cli, label + (found.available.includes(cli) ? ' · détecté' : ' · non détecté')]);
  const cli = found.available.find((engine: string) => engine !== 'ollama') || found.available[0] || 'claude';
  const test = found.test || {};
  const mode = test.mode || 'container';
  const team = found.agents >= 2 ? h('p', { class: 'note' }, ['Ton équipe compte déjà ', found.agents, ' agents : elle est conservée.']) :
    [
        h('h3', null, ['1 · L’équipe']),
        h('p', { class: 'note' }, [
        'Un développeur et un relecteur, sur le moteur choisi. Un court message le teste d’abord.'
      ]),
        select('cli', 'Moteur', ordered, cli),
        h('div', { id: 'team-model' }, [modelField('model', 'Modèle facultatif', '', 'cli', cli, false)])
      ];
  const tests = !found.repo ? '' : [
      h('h3', null, [(found.agents >= 2 ? '1' : '2'), ' · Les tests de ', textValue(found.repo.name)]),
      h('input', { type: 'hidden', name: 'testRepo', value: found.repo.id }),
      (test.configured ? h('p', { class: 'note' }, ['Déjà configurés. Tu peux les ajuster ici.']) : test.detected ? h('p', { class: 'note' }, ['Détectés d’après ', textValue(test.detected), '.']) :
      h('p', { class: 'note' }, [
          'Aucune commande reconnue. Saisis-la, ou laisse vide pour la régler plus tard dans Dépôts.'
        ])),
      select('testMode', 'Exécution', [['local', 'Sur cette machine'], ['container', 'Dans un conteneur sans réseau']], mode),
      h('div', { 'data-container-test': '', hidden: !(mode === 'container') }, [
      field('image', 'Image de conteneur', test.image, { required: false, placeholder: 'node:22-alpine' })
    ]),
      field('command', 'Commande de test', test.command, { required: false, placeholder: 'npm test' }),
      (test.install ? h('input', { type: 'hidden', name: 'install', value: test.install }) : '')
    ];
  const problems = found.results.filter((line: string) => !/· disponible/.test(line));
  const doctor = h('details', { class: 'advanced' }, [
      h('summary', null, [
        'Diagnostic de la machine · ',
        (problems.length ? problems.length + ' point(s) à vérifier' : 'tout est disponible')
      ]),
      h('div', { class: 'result' }, [textValue(found.results.join('\n'))])
    ]);
  show('Préparer le projet', 'Un seul écran pour l’équipe et les tests. Tu pourras tout ajuster ensuite.', [team, tests, doctor],
    { action: 'setupProject', submit: 'Préparer le projet' });
  if (found.agents < 2 && cli === 'ollama') document.dispatchEvent(new CustomEvent('load-models'));
}
function openTaskForm(kind: string, id?: string) {
  const source = items('inbox').find(item => item.id === id);
  const agents = items('agents').filter(agent => !source?.confidential || source?.externalSecurity || agent.cli === 'ollama');
  const repos = items('repos');
  const code = kind !== 'pull';
  if (!agents.length || (source?.confidential && agents.length < 2) || !repos.length || (kind === 'issue' && view.project!.sample)) {
    show('Configure le projet', source?.confidential ? 'Choisis deux agents et un dépôt. En mode strict, les deux agents doivent utiliser Ollama.' : code ? 'Une mission de code nécessite au moins un agent et un dépôt. Les issues utilisent un projet réel connecté à GitHub.' : 'Une revue nécessite un agent et un dépôt GitHub associé.',
      h('div', { class: 'form-actions wrap' }, [route('repos', 'Gérer les dépôts'), route('agents', 'Gérer les agents')]));
    return;
  }
  const lead = agents.find(agent => /tech lead/i.test(agent.role!)) || agents.at(-1);
  // Alone, an agent can only take a direct mission; a security fix always goes through a review.
  const alone = code && agents.length < 2;
  const dev = alone ? agents[0] : agents.find(agent => agent.id !== lead!.id && /dev/i.test(agent.role!.normalize('NFD').replace(/\p{M}/gu, ''))) ||
    agents.find(agent => agent.id !== lead!.id);
  const allAgents = agents.map(agent => [agent.id, agent.name + ' · ' + agent.role]);
  const selected = h('fieldset', { class: 'task-repos' }, [
      h('legend', null, ['Dépôts du projet']),
      repos.map((repo, index) =>
    h('label', { class: 'check-field' }, [
        h('input', { name: 'repo:' + repo.id, type: 'checkbox', checked: Boolean(index === 0) }),
        ' ',
        textValue(repo.name)
      ]))
    ]);
  const repository = select('repo', 'Dépôt GitHub', repos.map(repo => [repo.id, repo.name]), repos[0].id);
  const fields = code
    ? [
        (kind === 'issue' ? h('div', { class: 'form-grid' }, [repository, field('number', 'Numéro d’issue', '', { type: 'number', placeholder: '42' })]) :
      [field('title', 'Mission', source?.title, { placeholder: 'Ex. Afficher la prochaine séance' }), selected]),
        (source?.confidential ? '' : select('direct', 'Façon de travailler', [...(alone ? [] : [['off', 'Avec la revue d’un second agent']]), ['on', 'Directe : un seul agent, sans revue']], alone ? 'on' : 'off')),
        h('p', { class: 'note', 'data-direct-note': '', hidden: !alone }, ['Tu relis toi-même les modifications avant de les intégrer. Codex et Claude Code travaillent en une seule session, dans une copie du dépôt. Claude Code peut techniquement accéder à des fichiers hors de cette copie : réserve ce choix aux dépôts de confiance.']),
        h('div', { class: 'form-grid' }, [
        select('developer', 'Développeur', allAgents, dev!.id),
        modelField('devModel', 'Modèle du développeur', '', 'developer', dev!.id)
      ]),
        (alone ? '' : h('div', { class: 'form-grid', 'data-review-fields': '' }, [
        select('reviewer', 'Relecteur', allAgents, lead!.id),
        modelField('reviewModel', 'Modèle du relecteur', '', 'reviewer', lead!.id)
      ])),
        select('autoFix', 'Corrections après un échec des tests ou une revue', [['on', 'Automatiques selon la limite du projet'], ['off', 'Attendre mon intervention']], 'on')
      ]
    : [
        repository,
        h('div', { class: 'form-fields', 'data-pull-requests': '' }),
        select('reviewer', 'Relecteur', allAgents, lead!.id),
        modelField('reviewModel', 'Modèle du relecteur', '', 'reviewer', lead!.id)
      ];
  show(kind === 'issue' ? 'Développer depuis une issue' : code ? 'Nouvelle mission de code' : 'Relire une PR GitHub',
    code ? 'Un agent prépare le changement, puis les tests configurés tournent. Un second agent relit le diff si tu le souhaites.' : 'L’agent prépare un commentaire sur le commit actuel de la PR.',
    [fields, area('instructions', 'Consignes', '', 'Précise les critères ou les points à vérifier.')],
    { action: kind === 'issue' ? 'taskIssue' : 'task', kind, source: source?.id, submit: 'Lancer la mission' });
  if (!code) void loadPullRequests(byId<EditorForm>('action-form'));
}
async function loadPullRequests(form: EditorForm) {
  const panel = form.querySelector<HTMLElement>('[data-pull-requests]')!;
  replaceFields(panel, [
      h('div', { 'data-pull-options': '', hidden: true }),
      h('div', { 'data-pull-number': '' }, [field('number', 'Numéro de PR', '', { type: 'number', placeholder: '42' })]),
      h('p', { class: 'note', role: 'status' }, ['Chargement des PR ouvertes…'])
    ]);
  const status = panel.querySelector<HTMLElement>('[role="status"]')!;
  try {
    const { pulls } = await api({ action: 'openPullRequests', project: view.project!.id, repo: form.elements.repo.value });
    if (!status.isConnected || !dialog.open) return;
    if (!pulls.length) {
      status.textContent = 'Aucune PR ouverte dans ce dépôt.';
      return;
    }
    const choices = [['', 'Choisir une PR'], ...pulls.map((pull: { number: number; title: string; isDraft?: boolean }) => [pull.number, '#' + pull.number + ' · ' + pull.title +
      (pull.isDraft ? ' (brouillon)' : '')]), ['manual', 'Saisir un numéro de PR']];
    const manual = !!form.elements.number.value || form.elements.number === document.activeElement;
    const options = panel.querySelector<HTMLElement>('[data-pull-options]')!;
    replaceFields(options, select('pullRequest', 'PR ouverte', choices, manual ? 'manual' : ''));
    options.hidden = false;
    status.textContent = pulls.length === 100 ? '100 PR ouvertes récentes affichées.' : '';
    status.hidden = pulls.length < 100;
    toggleManualPullNumber(form, manual);
  } catch (error) {
    if (status.isConnected && dialog.open) {
      status.textContent = 'Liste des PR indisponible. Tu peux saisir le numéro manuellement. ' + errorMessage(error);
    }
  }
}
function toggleManualPullNumber(form: EditorForm, manual: boolean) {
  form.querySelector<HTMLElement>('[data-pull-number]')!.hidden = !manual;
  form.elements.number.disabled = !manual;
}
function detail(action: string, id?: string) {
  const source = action === 'proposal' ? items('inbox').find(item => item.id === id) : items('runs').find(item => item.id === id);
  if (!source) return;
  if (action === 'run-detail') {
    if (source.objective) { location.hash = detailRoute('objectif', source.id); return; }
    const result = items('inbox').find(item => item.run === id);
    if (result) return detail('proposal', result.id);
    const status = source.skipped || (source.status === 'queued' ? quotaNote(source) || 'La mission démarrera quand l’agent sera disponible.' : 'L’agent travaille sur la mission. Le résultat apparaîtra dans la boîte de réception.');
    show(source.title, dateLabel(source.date!), [
        h('div', { class: 'result' }, [textValue(source.error || status)]),
        scriptPanel(source.script),
        filesPanel(source.files),
        (source.status === 'failed' && !isPreview ? [
          h('p', { class: 'note' }, ['Le brief est conservé. Vérifie le moteur de l’agent, puis relance l’analyse.']),
          button('Configurer l’agent', 'agent', 'users', 'secondary', source.agent),
          button('Reprendre', 'retry-analysis', 'play', 'primary', source.id)
        ] : '')
      ]);
    return;
  }
  const created = (source.createdIssues || []).filter((issue: { url?: string }) => /^https:\/\/github\.com\//.test(issue.url || ''));
  const drafts = hasDev() ? source.issueDrafts || [] : [];
  const canRecover = hasDev() && !view.project!.sample && source.recoverableProposals?.length && items('repos').some(repo => repo.path);
  const draftRows = drafts.map((draft: IssueDraft) => {
    const published = /^https:\/\/github\.com\//.test(draft.url || '');
    const openIssue = published ? h('a', { class: 'text-link', href: draft.url, target: '_blank', rel: 'noreferrer' }, ['Ouvrir l’issue GitHub']) : '';
    return h('div', { class: 'issue-triage-row' }, [
        h('details', null, [
          h('summary', null, [textValue((draft.number ? draft.number + '. ' : '') + draft.title)]),
          h('p', { class: 'note' }, [textValue(draft.origin)]),
          prose(draft.text)
        ]),
        (draft.task ? route(detailRoute('mission', draft.task), 'Suivre la mission') :
        draft.state === 'sending' ? chip('Publication en cours') :
        draft.status === 'dismissed' ? [chip('Écartée'), button('Remettre à examiner', 'draft-pending', '', 'secondary', draft.id)] :
        h('div', { class: 'page-actions' }, [
            button('Écarter', 'draft-dismiss', '', 'secondary', draft.id),
            (draft.status === 'saved' ? chip('Gardée') : button('Garder pour plus tard', 'draft-saved', '', 'secondary', draft.id)),
            button('Lancer dès que disponible', 'draft-launch', 'play', 'primary', draft.id)
          ])),
        openIssue,
        (draft.reason ? h('p', { class: 'note' }, [textValue(draft.reason)]) : ''),
        (draft.error ? h('p', { class: 'form-error' }, [textValue(draft.error)]) : '')
      ]);
  });
  const exportButtons = (post?: Post) => {
    const author = jobAgent(post?.agent || source.agent);
    if (!view.project!.documentsEnabled || !author?.capabilities?.includes('documents') || source.confidential ||
        source.status !== 'accepted' || source.kind === 'google.file') return '';
    const key = source.id + (post ? ':' + post.id : '');
    return [button('Proposer un Doc', 'export-doc', '', 'secondary', key), button('Proposer des Slides', 'export-slides', '', 'secondary', key)];
  };
  const output = [(source.fileUrl ? h('p', null, [
      h('a', { class: 'text-link', target: '_blank', rel: 'noreferrer', href: source.fileUrl }, ['Ouvrir le fichier Google'])
    ]) : ''), (source.exportError ? h('p', { class: 'form-error' }, [textValue(source.exportError)]) : ''), deckPanel('inbox', source), (source.campaign ? '' : exportButtons())];
  const campaignBody = source.campaign ? items('posts').filter(p => p.campaign === source.id && p.status !== 'dismissed').map(p =>
    h('section', { class: 'panel standalone' }, [
        h('h3', null, [textValue(p.title)]),
        exportButtons(p),
        prose(p.final ?? [...p.hooks!, p.text].join('\n\n')),
        (p.visual ? [visualTools(p, [p.visual]), (p.status === 'review' ? button('Écarter le visuel', 'removeVisual', '', 'secondary', p.id) : '')] : ''),
        (p.status === 'review' ? button('Écarter cette pièce', 'discardPiece', '', 'secondary', p.id) : '')
      ])) : '';
  show(source.title, jobAgent(source.agent)?.name || 'Résultat de mission', [
      (source.confidential ? h('p', { class: 'note' }, [
      'Constat confidentiel · ',
      (source.externalSecurity ? 'Moteurs externes autorisés' : 'Ollama uniquement')
    ]) : ''),
      output,
      prose(source.text),
      campaignBody,
      (source.post ? visualTools(items('posts').find(item => item.id === source.post)!) : ''),
      memoryPanel(items('runs').find(run => run.id === source.run)?.memoryUsed),
      filesPanel(items('runs').find(run => run.id === source.run)?.files),
      scriptPanel(items('runs').find(run => run.id === source.run)?.script),
      (draftRows ? h('section', { class: 'issue-triage', 'data-proposal': id }, [h('h3', null, ['Propositions d’issues']), draftRows]) : ''),
      (created.length ? h('section', { class: 'issue-triage', 'data-proposal': id }, [
        h('h3', null, ['Issues créées par l’agent']),
        h('p', { class: 'note' }, ['Les choix sont enregistrés dans Local AI Team. Les issues restent ouvertes sur GitHub.']),
        created.map((issue: { url: string; repo: string; title: string; status?: string; [key: string]: any }) => h('div', { class: 'issue-triage-row' }, [
          h('a', { class: 'text-link', href: issue.url, target: '_blank', rel: 'noreferrer' }, [h('span', null, [textValue(issue.repo + ' · ' + issue.title)]), glyph('arrow')]),
          h('select', { 'data-issue-url': issue.url, 'aria-label': 'Décision pour ' + issue.title }, [
            [['pending', 'À examiner'], ['accepted', 'Retenue'], ['dismissed', 'Écartée']].map(([value, label]) =>
          h('option', { value: value, selected: Boolean(value === (issue.status || 'pending')) }, [label]))
          ])
        ]))
      ]) : ''),
      (source.issueError ? h('p', { class: 'form-error' }, [textValue(source.issueError)]) : ''),
      (canRecover ? button('Récupérer un brouillon', 'recover-draft', '', 'secondary', id) : ''),
      (source.reason ? h('p', { class: 'note' }, ['Motif · ', textValue(source.reason)]) : ''),
      (/^https:\/\/github\.com\//.test(source.issue?.url || '') ? h('a', { class: 'text-link issue-link', href: source.issue.url, target: '_blank', rel: 'noreferrer' }, ['Ouvrir l’issue GitHub', glyph('arrow')]) : ''),
      h('div', { class: 'form-actions wrap' }, [
      (source.status === 'pending' ? [button(created.length || drafts.length ? 'Écarter l’analyse' : 'Écarter', 'dismiss', '', 'secondary', id), button(created.length || drafts.length ? 'Retenir l’analyse' : 'Retenir', 'accept', 'check', 'secondary', id)] : ''),
      (source.confidential || (source.module === 'dev' && !hasDev()) ? '' : button('Confier à un agent', 'run', 'play', 'secondary', id)),
      (hasDev() && !source.confidential && !created.length && !drafts.length && source.status === 'accepted' && !view.project!.sample && !['sending', 'done'].includes(source.issue?.state) && items('repos').some(repo => repo.path) ?
      button(source.issue ? 'Reprendre l’issue' : 'Créer une issue', 'issue', 'branch', 'secondary', id) : ''),
      (hasDev() ? button(source.confidential ? 'Préparer une correction confidentielle' : 'Passer au développement', 'task-code', 'changes', 'primary', id) : '')
    ])
    ]);
}

export { area, detail, discussionRepoField, discussionTeamFields, field, loadPullRequests, modelField, modelOptions, openForm, select, show, takeoverField, toggleManualPullNumber, showVideoEditor };
