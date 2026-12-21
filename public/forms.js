import { deckPanel, deliversLocally, visualTools } from './ui.js';
import { brandReady } from './ui.js';
import { detailRoute, discussionTurns, intakeField } from './missions.js';
import { api, button, byId, chip, dateLabel, filesPanel, scriptPanel, memoryPanel, prose, quotaNote, days, dialog, engines, esc, icon, isPreview, items, jobAgent, modelSuggestions, modes, removeButton, roleScripts, route, hasDev, moduleLabels, modulesOf, view } from './ui.js';

const field = (name, label, value = '', { placeholder = '', required = true, type = 'text' } = {}) =>
  '<label>' + label + '<input name="' + name + '" type="' + type + '" value="' + esc(value) + '" placeholder="' + esc(placeholder) + '"' + (required ? ' required' : '') + '></label>';
const area = (name, label, value = '', placeholder = '', maxLength = 6000) =>
  '<label>' + label + '<textarea name="' + name + '" rows="4" maxlength="' + maxLength + '" placeholder="' + esc(placeholder) + '">' + esc(value) + '</textarea></label>';
const select = (name, label, options, current, required = true) =>
  '<label>' + label + '<select name="' + name + '"' + (required ? ' required' : '') + '>' + options.map(([value, text]) => '<option value="' + esc(value) + '"' +
    (String(current) === String(value) ? ' selected' : '') + '>' + esc(text) + '</option>').join('') + '</select></label>';
function sourceFields(sources) {
  const repos = hasDev() ? items('repos').filter(repo => repo.path) : [];
  return '<details' + (sources ? ' open' : '') + '><summary>Sources · dépôt Git et sites web</summary>' +
    (repos.length ? select('sourceRepo', 'Dépôt à lire', [['', 'Aucun'], ...repos.map(repo => [repo.id, repo.name])], sources?.repo, false) : '') +
    area('sourcePages', 'Sites HTTPS publics (3 maximum)', sources?.pages.join('\n'), 'https://exemple.fr · un site par ligne') +
    '<p class="note">Jusqu’à 5 pages par site, liens fournis inclus. Les extraits sont transmis au modèle choisi. Utilise des liens directs sans jeton privé. La lecture Git nécessite l’accès GitHub au dépôt.</p></details>';
}
const agentSelect = current => select('agent', 'Agent', items('agents').map(agent => [agent.id, agent.name + ' · ' + agent.role]), current);
const agentsForRepo = repo => items('agents').filter(agent => !agent.repoIds || agent.repoIds.includes(repo));
// A new repository starts with a README from the description: the team chooses the stack in its first objective.
const newRepoFields = () => '<label class="check-field"><input type="checkbox" name="github"> Créer aussi le dépôt sur GitHub, en privé, avec gh</label>' +
  '<p class="note">Le dépôt part d’un README tiré de la description : décris ce que tu veux construire dans un premier objectif, l’équipe choisit le langage et crée la structure. Sans GitHub, le dépôt reste sur ta machine : tu valides chaque mission, et elle est intégrée directement dans sa branche main. Tu pourras le relier à GitHub plus tard.</p>';

// New agents start with the skills that fit their role; an existing agent keeps its choice.
function permissionFields(data) {
  if (!view.project.catalog) return '';
  return '<fieldset class="task-repos"><legend>Accès de cet agent</legend>' + view.project.catalog.map(({ key, label }) =>
    '<label class="check-field"><input type="checkbox" name="capabilities" value="' + esc(key) + '"' +
    ((data.capabilities?.includes(key) ?? (key !== 'documents')) ? ' checked' : '') + '> ' + esc(label) + '</label>').join('') + '</fieldset>';
}

function skillFields(data) {
  const catalog = view.state.skills || [];
  if (!catalog.length) return '';
  const role = (data.role || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const suggested = /lead|revue|relect|qa|review/.test(role) ? 'review' : /dev|develop/.test(role) ? 'develop' : '';
  const checked = skill => data.id ? data.skills?.includes(skill.id) : skill.step === suggested;
  const group = (step, legend) => '<fieldset class="task-repos"><legend>' + legend + '</legend>' + catalog.filter(skill => skill.step === step).map(skill =>
    '<label class="check-field"><input name="skill:' + esc(skill.id) + '" type="checkbox"' + (checked(skill) ? ' checked' : '') + '> ' +
    esc(skill.label) + ' · ' + esc(skill.summary) + '</label>').join('') + '</fieldset>';
  return group('develop', 'Compétences quand il développe') + group('review', 'Compétences quand il relit') +
    '<p class="note">Des fiches de méthode courtes, ajoutées à son prompt seulement à cette étape. Adaptées d’ECC (licence MIT).</p>';
}

const developmentModeOptions = [['auto', 'Automatique · recommandé'], ['workspace', 'Copie Git native · Codex ou Claude Code, un seul dépôt'],
  ['agentic', 'Outil par outil · exploration, édition et tests en conteneur'], ['files', 'Sélection de fichiers · un seul passage']];
// Agents saved before the modes keep what their two flags did.
const developmentModeOf = agent => agent.developmentMode || (!agent.id ? 'auto' : agent.workspaceDevelopment ? 'workspace' : agent.agenticDevelopment ? 'agentic' : 'files');

const objectiveModes = [['manual', 'Je valide le plan, puis la publication'], ['draft', 'L’équipe exécute le plan et ouvre une PR brouillon']];

function discussionRepoField(agent) {
  if (!hasDev()) return '<input type="hidden" name="repo" value="">';
  const repos = items('repos').filter(repo => repo.path && (!agent.repoIds || agent.repoIds.includes(repo.id)));
  return select('repo', 'Contexte', [['', 'Projet et mémoire'], ...repos.map(repo => [repo.id, repo.name])], repos[0]?.id || '', false);
}
function discussionTeamFields(repo) {
  const team = agentsForRepo(repo);
  const options = team.map(member => [member.id, member.name + ' · ' + member.role]);
  const dev = team.find(member => /dévelop|develop/i.test(member.role)) || team[0];
  const lead = team.find(member => member.id !== dev?.id && /lead|qa/i.test(member.role)) || team.find(member => member.id !== dev?.id);
  return select('developer', 'Développeur', options, dev?.id) + select('reviewer', 'Relecteur', options, lead?.id);
}
function modelField(name, label, current, from, selected, forAgent = true) {
  const agent = forAgent ? jobAgent(selected) : null;
  const cli = forAgent ? agent?.cli : selected;
  return '<label class="model-field" data-from="' + from + '" data-agent="' + forAgent + '">' + label +
    '<input name="' + name + '" list="models-' + name + '" value="' + esc(current) + '" maxlength="120" autocomplete="off" placeholder="' +
    esc(agent?.model || 'Par défaut du CLI') + '"><datalist id="models-' + name + '">' + modelOptions(cli) + '</datalist></label>';
}
function modelOptions(cli) {
  const models = cli === 'codex' ? view.state?.codexModels : modelSuggestions[cli];
  return (models || []).map(model => '<option value="' + esc(model) + '"></option>').join('');
}
function show(title, subtitle, body, form = null) {
  view.activeForm = form;
  dialog.innerHTML = '<div class="dialog-header"><div><h2 id="dialog-title">' + esc(title) + '</h2>' + (subtitle ? '<p>' + esc(subtitle) + '</p>' : '') +
    '</div><button class="icon-btn" data-action="close" type="button" aria-label="Fermer">' + icon('close') + '</button></div>' +
    (form ? '<form id="action-form"><div class="form-fields">' + body + '</div><p class="form-error" role="alert" hidden></p><div class="form-actions">' +
      '<button class="btn secondary" type="button" data-action="close">Annuler</button><button class="btn primary" type="submit">' + esc(form.submit || 'Enregistrer') +
      '</button></div></form>' : '<div class="dialog-content">' + body + '</div>');
  if (!dialog.open) dialog.showModal();
}
/** Takeover checkbox for the chosen repo; same rule as `takeoverLabel` on the server. */
function takeoverField(config, repoId, key = view.activeForm?.id) {
  if (config?.issueSource === 'unassigned') return intakeField(repoId, key);
  const label = typeof config?.label === 'string' ? config.label.trim() : '';
  const eligible = ['draft', 'merge'].includes(config?.mode) && !config.paused && config.repos?.includes(repoId) && label && label.toLowerCase() !== 'atelier-proposal';
  return eligible ? '<label class="check-field"><input name="takeover" type="checkbox" checked> Confier l’issue à l’équipe : le label « ' + esc(label) + ' » sera appliqué.</label>' :
    '<p class="note">Prise en charge automatique indisponible : projet en mode manuel, en pause ou dépôt non couvert.</p>';
}
function moduleField(current) {
  const options = modulesOf(view.project);
  if (options.length === 1 && (!current || options.includes(current))) return '';
  if (!options.length) return '';
  return select('module', 'Module', options.map(module => [module, moduleLabels[module]]), current);
}

const advancedTimeout = data => '<details class="advanced"><summary>Options avancées</summary>' +
  field('timeoutMinutes', 'Délai maximal par appel au moteur · minutes', data.timeoutMinutes || '', { required: false, type: 'number', placeholder: '5' }) + '</details>';
function videoSceneFields(scene = {}) {
  const animations = Object.entries(view.state.videoEngine.animations);
  if (scene.motion) animations.unshift(['motion', (scene.motion.layers.some(l => l.type === 'svg') ? 'Dessin personnalisé · ' : 'Composition de l’agent · ') + scene.motion.layers.length + ' élément(s)']);
  return '<fieldset class="video-scene"' + (scene.motion ? ' data-motion="' + esc(JSON.stringify(scene.motion)) +
    '" data-style="' + esc(scene.style || 'auto') + '"' : '') + '><legend>Scène</legend>' +
    '<label>Titre à l’écran<input name="sceneTitle" required maxlength="72" value="' + esc(scene.title) + '"></label>' +
    '<label>Narration et sous-titres<textarea rows="2" name="sceneText" maxlength="180" required>' + esc(scene.text) + '</textarea></label>' +
    select('sceneStyle', 'Animation', animations, scene.motion ? 'motion' : scene.style || 'auto') +
    '<div class="page-actions"><button type="button" class="btn secondary" data-action="scene-up">Monter</button>' +
    '<button type="button" class="btn secondary" data-action="scene-down">Descendre</button>' +
    '<button type="button" class="btn secondary" data-action="scene-remove">Retirer</button></div></fieldset>';
}

function voiceSample(voice) {
  return '/api/video?' + new URLSearchParams({ project: view.project.id, voice });
}

function showVideoEditor({ scenes, mode, motionMode = 'auto', theme = 'auto', voice = 'estelle', music = true }) {
  const hint = {
    creative: 'Concept proposé par l’agent. Ajuste le récit et les animations si tu le souhaites.',
    local: 'Découpage automatique du texte, sans agent.',
    completed: 'L’agent a proposé une partie du scénario. Le texte source a servi à le compléter.',
    fallback: 'Aucun scénario exploitable reçu de l’agent. Voici un découpage du texte original.',
    agent: 'Scénario proposé par l’agent. Vérifie les faits avant de lancer le rendu.',
  }[mode] || 'Cette version sera enregistrée séparément.';
  const composed = scenes.filter(scene => scene.motion).length;
  const direction = motionMode === 'auto' ? '' : '<p class="note">' +
    (motionMode === 'advanced' ? 'Avancé' : 'Créatif') + ' · ' + composed + ' scène(s) composée(s) sur ' + scenes.length + '. ' +
    (composed < scenes.length ? 'Les scènes sans composition exploitable utilisent une animation classique. ' : '') +
    (composed ? 'Pour remplacer une composition, choisis une autre animation dans la scène.' : '') + '</p>';
  show('Monter la vidéo', mode === 'local' && motionMode !== 'auto' ? 'Texte découpé automatiquement.' : hint,
    direction +
    select('theme', 'Univers visuel de cette vidéo', Object.entries(view.state.videoEngine.themes), theme) +
      '<p class="note">Le choix s’applique aux scènes en mode automatique. Les animations choisies à la main sont conservées.</p>' +
    select('voice', 'Voix off', [...Object.entries(view.state.videoEngine.voices), ['none', 'Sans voix']], voice) +
    '<audio controls preload="none" aria-label="Écouter la voix"' + (voice === 'none' ? ' hidden' : ' src="' + esc(voiceSample(voice)) + '"') + '></audio>' +
    '<label class="check-field"><input type="checkbox" name="music"' + (music ? ' checked' : '') + '> Musique de fond</label>' +
    '<p class="note">Portrait 4:5 · Sous-titres intégrés et fichier SRT · 9 scènes maximum</p>' +
    '<div class="video-scenes">' + scenes.map(videoSceneFields).join('') + '</div>' +
    '<button type="button" class="btn secondary" data-action="scene-add"' + (scenes.length >= 9 ? ' disabled' : '') + '>Ajouter une scène</button>',
    { action: 'videoRender', motionMode, submit: 'Générer le MP4' });
  dialog.scrollTop = 0;
}

function openForm(action, id) {
  if ((action === 'run' || action === 'schedule') && !items('agents').length) {
    show('Ajoute un premier agent', 'Une mission doit être confiée à un agent.', button('Configurer un agent', 'agent', 'plus', 'primary'));
    return;
  }
  switch (action) {
    case 'goal-cancel':
    case 'task-cancel': {
      const objective = action === 'goal-cancel';
      const item = (objective ? view.state.runs : view.state.tasks).find(item => item.id === id);
      if (!item) break;
      show(objective ? 'Annuler l’objectif' : 'Annuler la mission', item.title,
        '<p>Tu pourras retrouver cet élément dans son historique. Les issues et PR déjà publiées restent sur GitHub.</p>',
        { action: 'cancelDecision', kind: objective ? 'objectif' : 'mission', targetProject: item.project, id, submit: 'Confirmer l’annulation' });
      break;
    }
    case 'discussion-new': {
      const team = items('agents');
      const member = jobAgent(id) || team.find(agent => /product manager/i.test(agent.role)) || team[0];
      if (!member) {
        show('Ajoute un premier agent', '', route('agents', 'Configurer les agents'));
        break;
      }
      show('Nouvelle discussion', '', moduleField() + agentSelect(member.id) + '<div id="discussion-context">' + discussionRepoField(member) + '</div>' +
        area('message', 'Ton message', '', 'Ex. Fais-moi l’analyse d’impact de cette évolution.'), { action: 'discussionSend', submit: 'Envoyer' });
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
      const repo = repos.find(repo => repo.id === run.discussion.repo) || repos[0];
      show('Préparer une PR', member.name + ' utilisera la discussion pour établir le plan de livraison.',
        field('title', 'Titre de la livraison', run.title) +
        area('instructions', 'Précisions pour la livraison (facultatif)', '', 'Ajoute un critère de validation ou précise le périmètre.') +
        select('repo', 'Dépôt', repos.map(repo => [repo.id, repo.name]), repo.id) +
        '<div class="form-grid" id="discussion-team">' + discussionTeamFields(repo.id) + '</div>' +
        select('mode', 'Publication', [['manual', 'Valider le plan et la publication'], ['draft', 'Ouvrir une PR brouillon après la revue et les tests configurés']], 'manual'),
        { action: 'discussionDeliver', id, submit: 'Confier la livraison' });
      break;
    }
    case 'campaign': {
      const original = items('posts').find(p => p.id === id);
      show('Créer une campagne', 'Un message commun, une seule validation dans la boîte de réception.',
        area('idea', 'Message commun', original?.idea || original?.source?.title || original?.title, '', 4000) +
        [['post','Post LinkedIn'],['release','Note de version'],['long','Billet']].map(([key,label]) =>
          '<label class="check-field"><input type="checkbox" name="formats" value="' + key + '"' + (key === 'long' ? '' : ' checked') + '> ' + label + '</label>').join('') +
        select('visual', 'Visuel du post', [['image','Image'],['carousel','Carrousel'],['illustrated','Carrousel illustré par l’agent'],['none','Sans visuel']], 'image') +
        sourceFields(original?.sources) + agentSelect(original?.agent), { action: 'campaign', id, submit: 'Préparer la campagne' });
      break;
    }
    case 'post-idea':
      show('Noter une idée', 'Un agent prépare un brouillon dans ta voix. Tu le relis avant toute publication.',
        select('format', 'Format', [['post', 'Post LinkedIn'], ['long', 'Newsletter ou billet'], ['release', 'Note de version']], 'post') +
        area('idea', 'Idée', '', 'Ex. Parler de la mémoire d’équipe : ce que les agents retiennent d’une mission à l’autre') +
        sourceFields() + (items('agents').length ? select('agent', 'Agent', [['', 'Choisi automatiquement'], ...items('agents').map(agent => [agent.id, agent.name + ' · ' + agent.role])], '', false) : ''),
        { action: 'postIdea', submit: 'Préparer le brouillon' });
      break;
    case 'post-video':
    case 'video-edit': {
      if (view.state.videoEngine?.ready && !view.state.videoEngine.themes) {
        show('Mettre à jour la vidéo', 'Le service utilise encore la version précédente.', '<p>Relance Local AI Team avec <code>npm start</code>, puis recharge cette page pour activer les univers visuels.</p>');
        break;
      }
      if (!view.state.videoEngine?.ready) {
        show('Activer la vidéo', 'Sur la machine qui héberge Local AI Team', view.state.videoEngine?.autoInstall
          ? '<p>Le moteur vidéo finit de s’installer. Recharge cette page dans quelques minutes.</p>'
          : view.state.videoEngine
            ? '<p>Installe <code>uv</code>, <code>curl</code> et FFmpeg avec libx264, puis lance <code>npm run video:setup</code> depuis la racine du dépôt. Recharge ensuite cette page.</p>'
            : '<p>Redémarre le service avec <code>npm start</code>, puis recharge cette page.</p>');
        break;
      }
      if (action === 'video-edit') {
        const video = view.project.videos.find(v => v.id === id);
        if (video) showVideoEditor(video);
        break;
      }
      const agents = items('agents').filter(a => a.capabilities == null || a.capabilities.includes('posts'));
      const post = items('posts').find(p => p.id === id);
      const creative = !post && agents.length > 0;
      const writers = agents.map(a => [a.id, [a.name, engines[a.cli], a.model].filter(Boolean).join(' · ')]);
      show('Créer une vidéo animée', post ? 'À partir de « ' + post.title + ' »' : '',
        (creative ? select('sourceMode', 'Point de départ', [['creative', 'Idée ou carte blanche'], ['text', 'Texte déjà rédigé']], 'creative') : '') +
        (post ? '' : '<div data-video-text' + (creative ? ' hidden' : '') + '>' +
          area('text', 'Texte de départ', '', 'Colle un brouillon ou un post…', 20000) + '</div>') +
        (creative ? '<p class="note" data-video-creative>Donne une idée ou laisse le champ vide. L’agent choisit l’angle, écrit les scènes et propose les animations.</p>' : '') +
        area('instruction', creative ? 'Ton idée ou ta consigne (facultatif)' : 'Consigne de mise en scène (facultatif)', '',
          'Ex. Raconte le trajet d’un colis comme une enquête.', creative ? 2400 : 400) +
        (agents.length ? select('motionMode', 'Réalisation', [
          ['auto', 'Automatique · animations prédéfinies'],
          ['creative', 'Créatif · l’agent combine les éléments'],
          ['advanced', 'Avancé · dessins libres et animations sur mesure'],
        ], 'auto') +
          '<p class="note">Créatif et Avancé demandent une passe supplémentaire à l’agent. En mode avancé, un contrôle des aperçus peut déclencher une correction supplémentaire.</p>' +
          '<details><summary>Agent et modèle</summary>' +
          select('agent', 'Agent', [['', creative ? 'Choisi automatiquement' : 'Découper mon texte · sans modèle'], ...writers], '', false) +
          '<div data-video-direction hidden>' + modelField('model', 'Modèle pour cette vidéo (facultatif)', '', 'agent', '') + '</div></details>'
          : '<p class="note">Ajoute un agent de communication pour créer une vidéo à partir d’une idée.</p>'),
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
        area('text', 'Texte', text, '') + '<p class="note">Évite les tirets cadratins et les formules creuses : ils sont signalés.</p>', { action: 'postEdit', id });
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
      const google = view.project.google || {};
      show('Client OAuth Google', 'Le secret est chiffré sur ta machine ou ton serveur.',
        field('clientId', 'Client ID', google.clientId, { placeholder: '…apps.googleusercontent.com' }) +
        field('clientSecret', 'Secret du client', '', { type: 'password', required: !google.configured, placeholder: google.configured ? 'Inchangé si vide' : '' }) +
        '<p class="note">URI de redirection à déclarer dans Google Cloud : <code>' + esc(google.redirectUri) + '</code></p>', { action: 'googleClient' });
      break;
    }
    case 'assistant-privacy': {
      const rules = view.project.confidential || {};
      show('Confidentialité', 'Ces mails ne sont jamais lus par les agents.',
        area('addresses', 'Adresses', (rules.addresses || []).join('\n'), 'Une adresse par ligne') +
        area('domains', 'Domaines', (rules.domains || []).join('\n'), 'Ex. banque.fr'), { action: 'assistantPrivacy' });
      break;
    }
    case 'prepare-assistant':
      show('Préparer mon assistant', view.project.accounts?.length ? 'Une assistante et ses trois routines : tri des mails, résumé du jour, relances.' : 'Une assistante prête à l’emploi. Ses routines s’activeront quand tu auras connecté ta messagerie.',
        select('cli', 'Moteur d’exécution', Object.entries(engines), 'claude') +
        '<div id="team-model">' + modelField('model', 'Modèle facultatif', '', 'cli', 'claude', false) + '</div>' +
        '<p class="note">Avec Ollama, le contenu des mails reste sur ta machine. Les autres moteurs l’envoient à leur fournisseur.</p>', { action: 'prepareAssistant', submit: 'Préparer' });
      break;
    case 'setup-project':
      void openSetup();
      break;
    case 'prepare-team':
      show('Préparer mon équipe', 'Un court message teste le moteur avant la création des rôles manquants. Les agents existants sont conservés.',
        select('cli', 'Moteur', Object.entries(engines), 'codex') +
        '<div id="team-model">' + modelField('model', 'Modèle facultatif', '', 'cli', 'codex', false) + '</div>',
        { action: 'prepareTeam', submit: 'Tester et préparer' });
      break;
    case 'goal-new': {
      const team = items('agents');
      const repos = items('repos');
      if (!repos.length || team.length < 2) {
        show('Préparer ton équipe', 'Associe un dépôt et configure deux agents distincts.', route('repos', 'Dépôts') + ' ' + route('agents', 'Agents'));
        break;
      }
      const options = team.map(member => [member.id, member.name + ' · ' + member.role]);
      const dev = team.find(member => /dévelop|develop/i.test(member.role)) || team[0];
      const lead = team.find(member => member.id !== dev.id && /lead|qa/i.test(member.role)) || team.find(member => member.id !== dev.id);
      show('Confier un objectif', 'Le responsable analyse le dépôt et prépare le plan.',
        field('title', 'Objectif') + area('instructions', 'Résultat attendu', '', 'Comment vérifier la livraison ?') +
        field('criterion', 'Critère de réussite pour plusieurs livraisons', '', { required: false, placeholder: 'Ex. Terminer une première mission en moins de 10 minutes' }) +
        field('criterionCommand', 'Commande de vérification après fusion', '', { required: false, placeholder: 'Facultatif · utilise le mode de test du dépôt' }) +
        select('repo', 'Dépôt', repos.map(repo => [repo.id, repo.name]), repos[0].id) +
        select('agent', 'Responsable du plan', options, (team.find(member => /product|manager/i.test(member.role)) || lead).id) +
        select('developer', 'Développeur', options, dev.id) + select('reviewer', 'Relecteur', options, lead.id) +
        select('mode', 'Autonomie', [['manual','Je valide le plan et la publication'], ['draft','Exécuter le plan et ouvrir une PR brouillon']], view.project.objectiveMode || 'manual'),
        { action: 'objective', submit: 'Confier à l’équipe' });
      break;
    }
    case 'goal-approve': {
      const goal = items('runs').find(item => item.id === id).objective;
      show(goal.question ? 'Répondre et valider le plan' : 'Ajuster le plan', 'Le développeur reçoit le plan tel que tu le laisses ici.',
        area('plan', 'Plan et critères', goal.plan).replace('rows="4"', 'rows="14"') + (goal.question ? area('answer', esc(goal.question), '', '', 1200) +
          '<label class="check-field"><input type="checkbox" name="remember"> Valider et conserver cette décision dans la mémoire du projet</label>' +
          '<details><summary>Fiche de décision</summary>' + field('decisionAuthor', 'Auteur', '', { placeholder: 'Utilisateur local', required: false }) +
          area('decisionReason', 'Raison de la décision', '', '', 1200) + area('decisionAlternatives', 'Alternatives écartées', '', '', 1200) + '</details>' : ''),
        { action: 'objectiveApprove', id, submit: 'Lancer le développement' });
      break;
    }
    case 'goal-verify': {
      const goal = items('runs').find(item => item.id === id)?.objective;
      if (!goal) break;
      show('Enregistrer le résultat', goal.criterion,
        area('verification', 'Résultat observé', '', 'Décris ce que tu as mesuré après la livraison.') +
        select('result', 'Décision', [['continue', 'Préparer la prochaine livraison'], ['met', 'Critère atteint · Terminer l’objectif']], 'continue'),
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
      const draft = source?.issueDrafts.find(item => item.id === id);
      if (!draft) break;
      show('Écarter la proposition', draft.title,
        field('reason', 'Motif', '', { required: false, placeholder: 'Facultatif' }),
        { action: 'draftDecision', id: source.id, draft: id, status: 'dismissed', submit: 'Écarter' });
      break;
    }
    case 'context': {
      const context = view.project.context || {};
      show('Contexte du projet', 'Un agent lit tes sources et prépare une fiche. Tu la relis, puis elle rejoint la mémoire de tous les agents.',
        area('about', 'Explique le projet', context.about, 'À quoi sert-il, pour qui, ce qui le distingue, ce que les agents doivent savoir…') +
        sourceFields(context.sources || { pages: view.project.brand?.site ? [view.project.brand.site] : [] }) + agentSelect(context.agent), { action: 'contextDraft', submit: 'Analyser' });
      break;
    }
    case 'brand': {
      const brand = view.project.brand || {};
      const auto = !brandReady(brand) || brand.mode === 'auto';
      show('Charte de communication', 'Elle s’applique à tous les visuels et aux textes du projet.',
        select('mode', 'Identité visuelle', [['auto', 'Automatique · déduite du site, sinon choisie par l’agent'], ['manual', 'Personnalisée']], auto ? 'auto' : 'manual') +
        '<label>Site du projet (facultatif)<input name="site" type="url" value="' + esc(brand.site || '') + '" placeholder="https://exemple.fr"></label>' +
        '<button type="button" class="btn secondary" data-action="import-brand">Détecter la charte du site</button><p class="note" role="status" data-brand-result></p>' +
        '<fieldset class="brand-fields" data-brand' + (auto ? ' hidden' : '') + '><legend>Couleurs, police et logo</legend>' +
        field('background', 'Fond', brand.background || '#152239', { type: 'color' }) + field('accent', 'Accent', brand.accent || '#69edc5', { type: 'color' }) +
        select('font', 'Police', [['sans-serif', 'Manrope · moderne'], ['Georgia', 'Georgia · éditoriale'], ['monospace', 'Monospace · technique']], brand.font) +
        '<label>Logo PNG ou JPEG<input type="file" name="logo" accept="image/png,image/jpeg"></label>' +
        '<div hidden data-brand-logo><img width="100" alt="Logo détecté"><label class="check-field"><input type="checkbox" name="useSiteLogo"> Utiliser ce logo</label></div>' +
        (brand.logo ? '<label class="check-field"><input type="checkbox" name="removeLogo"> Retirer le logo actuel</label>' : '') + '</fieldset>' +
        '<div class="visual-preview" data-brand-preview aria-live="polite"></div>' +
        (view.state.videoEngine?.themes ? select('videoTheme', 'Univers des vidéos du projet', Object.entries(view.state.videoEngine.themes), brand.videoTheme || 'auto') : '') +
        area('tone', 'Ton', brand.tone, 'Clair et factuel', 500) + area('avoid', 'Sujets à éviter', brand.avoid, '', 500), { action: 'brand', submit: 'Enregistrer la charte' });
      break;
    }
    case 'project':
    case 'edit-project': {
      const data = action === 'edit-project' ? view.project : {};
      if (data.type === 'assistant') return;
      const modules = modulesOf(data);
      show(data.id ? 'Réglages du projet' : 'Nouveau projet', '',
        field('name', 'Nom du projet', data.name, { placeholder: 'Ex. Running Coach' }) +
        area('description', 'Description', data.description, 'Quel est le but du projet ?') +
        (data.id && !isPreview && items('agents').length ? '<div class="page-actions">' + button('Contexte et site web', 'context', 'book', 'secondary') +
          button('Charte', 'brand', 'edit', 'secondary') + '</div>' : '') +
        '<fieldset class="project-modules"><legend>Que veux-tu faire ?</legend>' +
        ['dev', 'communication', 'assistant'].map(module => '<label class="check-field"><input type="checkbox" name="module-' + module + '"' +
          (modules.includes(module) ? ' checked' : '') + '> ' + ({ dev: 'Développement · gérer des dépôts et livrer des missions', assistant: 'Assistant · organiser mes mails et mon agenda', communication: 'Communication · préparer des textes, visuels et campagnes' })[module] + '</label>').join('') + '</fieldset>' +
        (!isPreview ? '<div data-dev-mode' + (modules.includes('dev') ? '' : ' hidden') + '>' + select('objectiveMode', 'Demandes confiées depuis l’accueil', objectiveModes, data.objectiveMode || 'manual') +
          '<p class="note">Le plan reste visible dans l’objectif. Une question de l’équipe ou une modification de la CI demande toujours ta réponse.</p></div>' : '') +
        (!data.id && !isPreview ? '<div data-dev-source>' + select('source', 'Dépôt initial', [['local', 'Dossier Git existant'], ['github', 'Cloner depuis GitHub'], ['new', 'Créer un nouveau dépôt'], ['none', 'Ajouter un dépôt plus tard']], 'local') +
          '<div data-new-source hidden>' + field('repoName', 'Nom du dépôt', '', { required: false, placeholder: 'Par défaut, le nom du projet en minuscules' }) +
          '<label class="check-field"><input type="checkbox" name="github"> Créer aussi le dépôt sur GitHub, en privé, avec gh</label>' +
          '<p class="note">Le dépôt part d’un README tiré de la description : décris ce que tu veux construire dans un premier objectif, l’équipe choisit le langage et crée la structure. Sans GitHub, le projet reste sur ta machine : tu valides chaque mission, et elle est intégrée directement dans la branche main du dépôt. Tu pourras le relier à GitHub plus tard depuis Dépôts.</p></div>' +
          '<div data-github-source hidden>' + field('githubUrl', 'URL GitHub', '', { required: false, placeholder: 'https://github.com/organisation/depot' }) + '</div>' +
          '<div data-source-path>' + field('sourcePath', 'Chemin du dossier Git', '', { placeholder: '/Users/…/mon-depot' }) +
          (view.state.serverMode ? '' : '<button class="btn secondary" type="button" data-action="browse-folder">Choisir un dossier sur macOS</button>') +
          '<p class="note" data-source-hint>Choisis un dépôt déjà cloné ou saisis son chemin absolu.</p></div></div>' : '') +
        removeButton('Supprimer le projet', 'project-remove', data.id), { action: 'project', id: data.id });
      break;
    }
    case 'agent': {
      const data = items('agents').find(item => item.id === id) || {};
      if (view.project.type === 'assistant') {
        show(data.id ? 'Configurer ' + data.name : 'Ajouter une assistante', 'Elle lit tes mails et ton agenda par un script en bac à sable, et prépare des brouillons que tu envoies toi-même.',
          field('name', 'Nom', data.name ?? 'Iris', { placeholder: 'Ex. Iris' }) +
          select('cli', 'Moteur d’exécution', Object.entries(engines), data.cli) +
          modelField('model', 'Modèle', data.model, 'cli', data.cli || 'claude', false) +
          '<p class="note">Avec Ollama, le contenu de tes mails reste sur ta machine. Claude, Codex et Copilot l’envoient à leur fournisseur.</p>' +
          area('instructions', 'Consignes', data.instructions, 'Ton, signature, règles de tri. Ex. Tutoie mes proches, vouvoie les clients. Signe « Corentin ». Les factures vont dans « à lire ».') +
          permissionFields(data) + advancedTimeout(data) + removeButton('Supprimer l’assistante', 'agent-remove', data.id), { action, id: data.id });
        break;
      }
      if (!hasDev()) {
        show(data.id ? 'Configurer ' + data.name : 'Ajouter un agent', 'Choisis son rôle et ses accès.',
          '<div class="form-grid">' + field('name', 'Nom', data.name ?? 'Léa', { placeholder: 'Ex. Léa' }) +
          field('role', 'Rôle', data.role ?? 'Rédacteur', { placeholder: 'Ex. Rédacteur' }) + '</div>' +
          select('cli', 'Moteur d’exécution', Object.entries(engines), data.cli) +
          modelField('model', 'Modèle', data.model, 'cli', data.cli || 'claude', false) +
          '<label class="check-field"><input name="codeMode" type="checkbox"' + (data.codeMode ? ' checked' : '') +
          '> Code mode · rassemble l’activité utile par un script avant d’écrire, pour moins de tokens</label>' +
          area('instructions', 'Consignes', data.instructions, 'Voix et sujets à éviter. Ex. Phrases courtes, à la première personne. Pas de jargon. Ne parle jamais des clients par leur nom.') +
          permissionFields(data) + advancedTimeout(data) + removeButton('Supprimer l’agent', 'agent-remove', data.id), { action, id: data.id });
        break;
      }
      show(data.id ? 'Configurer ' + data.name : 'Ajouter un agent', 'Définis son rôle, le CLI et les consignes à suivre.',
        '<div class="form-grid">' + field('name', 'Nom', data.name, { placeholder: 'Ex. Alex' }) +
        field('role', 'Rôle', data.role, { placeholder: 'Ex. Product Manager' }) + '</div>' +
        select('cli', 'Moteur d’exécution', Object.entries(engines), data.cli) +
        modelField('model', 'Modèle', data.model, 'cli', data.cli || 'claude', false) +
        (hasDev() ? '<div class="template-row">' + select('roleTemplate', 'Script de départ', [['', 'Choisir un rôle'], ...Object.entries(roleScripts).map(([key, script]) => [key, script.role])], '', false) +
        '<button class="btn secondary" type="button" data-action="apply-agent-template">Utiliser ce script</button></div>' : '') +
        (hasDev() ? select('securityMode', 'Confidentialité du rôle Sécurité', [['strict', 'Stricte · Ollama uniquement'], ['external', 'Autoriser les moteurs externes']], data.externalSecurity ? 'external' : 'strict') +
          '<p class="note">En mode externe, les fournisseurs choisis peuvent recevoir les alertes, le code et les corrections. Ce réglage concerne uniquement le rôle Sécurité.</p>' : '') +
        area('instructions', 'Instructions', data.instructions, 'Explique à l’agent ce qu’il doit rechercher et restituer.') +
        '<details class="advanced"><summary>Options avancées</summary>' +
        permissionFields(data) +
        (hasDev() ? select('developmentMode', 'Façon de développer', developmentModeOptions, developmentModeOf(data)) +
          '<p class="note">Automatique : Codex travaille dans une copie Git sur une mission à un dépôt, les autres moteurs avancent outil par outil et lancent les tests en conteneur quand le dépôt en a un.</p>' : '') +
        (modulesOf(view.project).some(m => m !== 'dev') ? '<label class="check-field"><input name="codeMode" type="checkbox"' + (data.codeMode ? ' checked' : '') +
        '> Code mode · l’agent lit les données par un script en bac à sable et ne reçoit que le résultat utile (communication)</label>' : '') +
        (hasDev() ? skillFields(data) : '') +
        field('timeoutMinutes', 'Délai maximal par appel au CLI · minutes', data.timeoutMinutes || '', { required: false, type: 'number', placeholder: '5' }) +
        '<p class="note">Une mission relancée après un dépassement de délai double ce délai, jusqu’à 60 minutes.</p>' +
        (hasDev() ? '<label class="check-field"><input name="githubBacklog" type="checkbox"' + (data.githubBacklog ? ' checked' : '') + '> Inclure les issues GitHub ouvertes dans ses analyses</label>' +
        '<label class="check-field"><input name="createIssues" type="checkbox"' + (data.createIssues ? ' checked' : '') + '> Préparer jusqu’à trois propositions d’issues par analyse. Tu choisis lesquelles publier sur GitHub.</label>' : '') +
        (items('repos').length ? select('repoScope', 'Dépôts accessibles', [['all', 'Tous les dépôts du projet'], ['selected', 'Une sélection de dépôts']], data.repoIds ? 'selected' : 'all') +
          '<div class="repo-choices"' + (data.repoIds ? '' : ' hidden') + '>' + items('repos').map(repo => '<label class="check-field"><input type="checkbox" name="repo:' + esc(repo.id) + '"' +
            (data.repoIds?.includes(repo.id) ? ' checked' : '') + '> ' + esc(repo.name) + '</label>').join('') + '</div>' : '') +
        '</details>' +
        removeButton('Supprimer l’agent', 'agent-remove', data.id), { action, id: data.id });
      break;
    }
    case 'project-budget':
      show('Plafond quotidien', 'Nombre maximal d’appels aux moteurs avec quota pour ce projet.',
        field('dailyCalls', 'Appels par jour', view.project.budget?.dailyCalls ?? '', { type: 'number', required: false, placeholder: 'Sans limite' }),
        { action: 'projectBudget' });
      break;
    case 'repo':
      show('Ajouter un dépôt', 'Associe un clone existant ou laisse Local AI Team en créer un nouveau.',
        select('source', 'Dépôt', [['local', 'Dossier Git existant'], ['new', 'Créer un nouveau dépôt']], 'local') +
        field('name', 'Nom du dépôt', '', { placeholder: 'organisation / dépôt' }) +
        field('path', 'Chemin local absolu', '', { placeholder: '/Users/…/mon-depot' }) +
        '<div data-new-repo hidden>' + newRepoFields() + '</div>', { action, submit: 'Associer' });
      break;
    case 'repo-github': {
      const repo = items('repos').find(item => item.id === id);
      if (!repo) return;
      show('Relier à GitHub', repo.name + ' · ' + repo.path,
        field('name', 'Nom du nouveau dépôt GitHub', repo.name, { required: false }) +
        field('url', 'Ou l’URL d’un dépôt GitHub vide existant', '', { required: false, placeholder: 'https://github.com/organisation/depot' }) +
        '<p class="note">Sans URL, gh crée un dépôt privé à ton nom. La branche actuelle y est poussée. Ensuite, les missions se publient en PR et le workflow GitHub devient disponible.</p>',
        { action: 'repoGithub', id, submit: 'Relier' });
      break;
    }
    case 'repo-test': {
      const repo = items('repos').find(item => item.id === id);
      if (!repo) return;
      const mode = repo.test?.mode || (repo.test?.image ? 'container' : 'local');
      show('Tests et CI', repo.name,
        (repo.test?.detected ? '<p class="note">Commande détectée automatiquement d’après ' + esc(repo.test.detected) + ' lors d’une mission. Modifie-la si besoin : ton réglage est conservé.</p>' : '') +
        select('mode', 'Exécution des tests', [['local', 'Sur cette machine'], ['container', 'Dans un conteneur Docker ou Podman']], mode) +
        '<p class="note" data-local-test' + (mode === 'local' ? '' : ' hidden') + '>Les tests tournent sur une copie temporaire du commit avec les droits de ton compte. Utilise ce mode pour les dépôts de confiance.</p>' +
        '<div class="template-row">' + select('testTemplate', 'Script de test de départ', [['', 'Choisir une stack'], ['node', 'Node.js'], ['python', 'Python'], ['maven', 'Java Maven'], ['go', 'Go']], '', false) +
        '<button class="btn secondary" type="button" data-action="apply-test-template">Utiliser ce script</button></div>' +
        '<div data-container-test' + (mode === 'container' ? '' : ' hidden') + '>' +
        field('image', 'Image de conteneur locale', repo.test?.image, { required: false, placeholder: 'node:22-bookworm' }) +
        '<label class="check-field"><input type="checkbox" name="pull"' + (repo.test?.pull ? ' checked' : '') + '> Autoriser le téléchargement de l’image si elle manque</label>' +
        '<p class="note">Seulement pour les images officielles node:22-alpine, python:3.12-slim, maven:3-eclipse-temurin-21, gradle:8-jdk21, golang:1-alpine et rust:1-slim, de 150 à 800 Mo.</p>' +
        (repo.test?.missing ? '<p class="note">' + esc(repo.test.missing) + ' n’est pas installé sur cette machine, d’où le conteneur. Mieux vaut l’installer, puis choisir « Sur cette machine » : les tests sont plus rapides, sans image à télécharger.</p>' : '') +
        '</div>' +
        field('install', 'Installation des dépendances · avant les tests, avec réseau', repo.test?.install, { required: false, placeholder: 'auto, ou npm ci --ignore-scripts' }) +
        '<p class="note">« auto » installe ce que déclarent package.json ou requirements.txt, sans scripts d’installation, et garde le résultat en cache tant qu’ils ne changent pas. Vide : rien n’est installé. Les tests restent sans réseau en conteneur.</p>' +
        area('command', 'Commande de test', repo.test?.command, 'npm test') +
        area('checks', 'Contrôles CI exigés pour le merge · un nom par ligne', (repo.test?.checks || []).join('\n'), 'test\nlint'),
        { action: 'repoTest', id });
      break;
    }
    case 'autonomy': {
      const data = view.project.autonomy || {};
      const agents = items('agents').map(agent => [agent.id, agent.name + ' · ' + agent.role]);
      const team = data.developers ?? [data.developer].filter(Boolean);
      show('Configurer le workflow', 'Chaque issue est prise par un développeur disponible. Le relecteur relit les missions une par une.',
        select('mode', 'Niveau d’autonomie', Object.entries(modes), data.mode || 'manual') +
        select('issueSource', 'Issues à prendre en charge', [['label', 'Issues avec un label GitHub'], ['unassigned', 'Issues ouvertes non assignées']], data.issueSource || 'label') +
        '<div data-workflow-label' + (data.issueSource === 'unassigned' ? ' hidden' : '') + '>' +
        field('label', 'Label GitHub', data.label || 'local-ai-team-ready', { required: false }) + '</div>' +
        '<fieldset class="task-repos"><legend>Développeurs</legend>' + items('agents').map(agent =>
          '<label class="check-field"><input name="developer:' + esc(agent.id) + '" type="checkbox"' + (team.includes(agent.id) ? ' checked' : '') + '> ' +
          esc(agent.name + ' · ' + agent.role + ' · ' + (engines[agent.cli] || agent.cli)) + '</label>').join('') + '</fieldset>' +
        '<div class="form-grid">' + select('reviewer', 'Relecteur', [['', 'Sélectionner'], ...agents], data.reviewer, false) +
        select('parallel', 'Missions en parallèle', [1, 2, 3, 4].map(count => [count, count === 1 ? '1 · une à la fois' : String(count)]), data.parallel ?? 1) + '</div>' +
        '<p class="note">Plusieurs développeurs sur le même moteur partagent son abonnement : mélange Claude Code et Codex pour aller plus vite. Avec Ollama, une seule machine traite les demandes une par une. En merge autonome, les missions restent une à la fois.</p>' +
        '<fieldset class="task-repos"><legend>Dépôts autorisés</legend>' + items('repos').map(repo =>
          '<label class="check-field"><input name="repo:' + esc(repo.id) + '" type="checkbox"' +
          (data.repos?.includes(repo.id) ? ' checked' : '') + '> ' + esc(repo.name) + '</label>').join('') + '</fieldset>' +
        '<fieldset class="task-repos"><legend>Branche de travail (départ et arrivée des missions)</legend>' + items('repos').map(repo =>
          field('branch:' + repo.id, repo.name, data.branches?.[repo.id] || '', { required: false, placeholder: 'Ex. dev' })).join('') +
        '<p class="note">Chaque mission part de cette branche et propose ses changements vers elle. Si la branche n’existe pas sur GitHub, la mission s’arrête. Pour une issue GitHub, indique la branche avant le lancement. En local, un champ vide conserve la branche active. Pour proposer des changements vers la branche principale, saisis explicitement son nom.</p></fieldset>' +
        select('maxCorrections', 'Boucles avant intervention', [0, 1, 2, 3, 4, 5].map(n => [String(n), n ? String(n) : '0 (manuel)']), Math.min(5, view.project.maxCorrections ?? 5)) +
        field('dailyCalls', 'Réserver une part de ton quota · appels par jour au plus pour ce projet', view.project.budget?.dailyCalls ?? '', { type: 'number', required: false, placeholder: 'Sans limite' }) +
        '<p class="note">Utile si tu utilises aussi tes CLI à la main ou sur d’autres projets. Ollama en local n’est pas compté. Quand un CLI atteint la limite de ton abonnement, son moteur se met en pause jusqu’au reset et les missions reprennent ensuite.</p>' +
        '<label class="check-field"><input name="polish" type="checkbox"' + (data.polish ? ' checked' : '') +
        '> Faire traiter automatiquement les suggestions d’une PR validée (un développement et une revue de plus)</label>' +
        '<label class="check-field"><input name="repairGithub" type="checkbox"' + (data.repairGithub ? ' checked' : '') +
        '> Autoriser une correction sur la même PR après un échec CI ou une demande de corrections</label>' +
        '<label class="check-field"><input name="confirmMerge" type="checkbox"> J’autorise le merge autonome après la CI et les règles GitHub.</label>',
        { action: 'autonomy' });
      break;
    }
    case 'schedule': {
      const data = items('schedules').find(item => item.id === id) || {};
      const securityTeam = items('agents').map(a => [a.id, a.name + ' · ' + a.cli]);
      const day = data.day ?? 'available';
      const proposalMode = data.proposalMode === undefined ? 'auto' : data.proposalMode ? 'on' : 'off';
      const choices = [['available', 'Dès que l’agent est disponible'], ['hourly', 'Toutes les heures'], ['daily', 'Tous les jours'], ...[1, 2, 3, 4, 5, 6, 0].map(index => [index, days[index]])];
      show(data.id ? 'Modifier la mission planifiée' : 'Planifier une mission', hasDev() ? 'Planifie une analyse. Pour développer des issues automatiquement, utilise le Workflow GitHub.' : 'Le résultat sera soumis à validation dans la boîte de réception.',
        field('title', 'Mission', data.title, { placeholder: 'Ex. Explorer de nouvelles fonctionnalités' }) +
        moduleField(data.id ? data.module ?? 'dev' : undefined) + agentSelect(data.agent) + modelField('model', 'Modèle pour cette planification', data.model, 'agent', data.agent || items('agents')[0]?.id) +
        select('day', 'Déclenchement', choices, day) +
        (hasDev() ? '<details' + (data.updateDeveloper ? ' open' : '') + '><summary>Sécurité · mises à jour Dependabot</summary>' +
          '<p class="note">En mode strict, les trois rôles utilisent Ollama. Choisis un développeur distinct du relecteur. Après tests et revue, une PR brouillon sera ouverte sur chaque dépôt GitHub privé concerné.</p>' +
          select('updateDeveloper', 'Développeur des corrections', [['', 'Rapport seul'], ...securityTeam], data.updateDeveloper, false) +
          modelField('updateDevModel', 'Modèle de développement', data.updateDevModel, 'updateDeveloper', data.updateDeveloper) +
          select('updateReviewer', 'Relecteur', [['', 'Agent Sécurité de la mission'], ...securityTeam], data.updateReviewer, false) +
          modelField('updateReviewModel', 'Modèle de revue', data.updateReviewModel, 'updateReviewer', data.updateReviewer || data.agent || items('agents')[0]?.id) + '</details>' : '') +
        select('proposalMode', 'Mode propositions', [['auto', 'Selon le rôle de l’agent'], ['on', 'Activé'], ['off', 'Désactivé']], proposalMode) +
        field('proposalLimit', 'Propositions maximum par passage', data.proposalLimit ?? 3, { type: 'number' }) +
        field('pendingLimit', 'Propositions en attente maximum pour cet agent', data.pendingLimit ?? 9, { type: 'number' }) +
        '<div data-fixed-time' + (['available', 'hourly'].includes(day) ? ' hidden' : '') + '>' +
        field('time', 'Heure · Europe/Paris', data.time ?? '09:00', { type: 'time', required: false }) + '</div>' +
        area('instructions', 'Consignes', data.instructions, 'Que doit livrer l’agent ?') +
        '<label class="check-field"><input name="active" type="checkbox"' + (data.active !== false ? ' checked' : '') + '> Activer cette planification</label>' +
        removeButton('Supprimer la planification', 'schedule-remove', data.id),
        { action, id: data.id });
      break;
    }
    case 'run': {
      const source = items('inbox').find(item => item.id === id);
      const lead = items('agents').find(item => /tech lead/i.test(item.role));
      const context = hasDev() ? 'Le CLI analyse un aperçu Git et les notes du projet.' : 'L’agent utilise les consignes et la mémoire du projet.';
      show('Lancer une mission', view.project.sample ? 'Cette exécution utilise les données d’exemple.' : context + ' Le résultat arrive dans ta boîte de réception.',
        field('title', 'Mission', source ? 'Approfondir · ' + source.title : '', { placeholder: hasDev() ? 'Ex. Examiner les prochaines évolutions' : 'Ex. Préparer un brouillon' }) +
        moduleField(source?.module) + agentSelect(source ? lead?.id : undefined) + modelField('model', 'Modèle pour cette mission', '', 'agent', (source ? lead?.id : null) || items('agents')[0]?.id) +
        area('instructions', 'Consignes', '', 'Précise le résultat attendu.'),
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
    case 'task-compare': {
      const task = items('tasks').find(item => item.id === id);
      if (!task) return;
      const team = agentsForRepo(task.repos[0]).filter(agent => !task.confidential || task.externalSecurity || agent.cli === 'ollama');
      const options = role => [['', 'Choisir un agent'], ...team.filter(agent => agent.id !== task[role]).map(agent => [agent.id, agent.name + ' · ' + agent.role])];
      show('Comparer avec une autre équipe', 'Les deux équipes travaillent à partir du même commit. Publier une variante annule l’autre.',
        select('developer', 'Autre développeur', options('developer'), '') + select('reviewer', 'Autre relecteur', options('reviewer'), ''),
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
        show('Intégrer dans le dépôt', task.patches.map(patch => patch.name + ' · branche ' + patch.branch).join(', '),
          '<input type="hidden" name="text" value="' + esc(task.summary || task.title) + '">' +
          '<p class="note">Le commit relu est ajouté à la branche, comme une PR fusionnée. Si la branche a avancé ou si des modifications locales gênent, rien n’est changé et la mission l’explique.</p>' +
          '<label class="check-field"><input type="checkbox" name="approved" required> J’ai vérifié le diff et j’autorise l’intégration.</label>',
          { action: 'taskPublish', id, revision: task.candidate, submit: 'Intégrer' });
        break;
      }
      const title = task.kind === 'pull' ? 'Publier la revue GitHub' : 'Publier les PR en brouillon';
      show(title, (remote || 'GitHub') + (task.kind === 'pull' ? ' · PR #' + task.number : ''),
        '<label>Texte publié<textarea name="text" rows="7" maxlength="16000" required' + (task.publication ? ' readonly' : '') + '>' +
        esc(task.publication?.text || (task.kind === 'pull' ? task.review.comment : [task.summary, task.issue ? 'Closes #' + task.issue.number : '', '### Revue de l’équipe', task.review.comment].filter(Boolean).join('\n\n'))) +
        '</textarea></label><label class="check-field"><input type="checkbox" name="approved" required> J’ai vérifié le diff et j’autorise cette publication.</label>' +
        (task.comparison ? '<p class="note">Cette publication annule l’autre variante.</p>' : ''),
        { action: 'taskPublish', id, revision: task.kind === 'pull' ? task.pull.sha : task.candidate, submit: 'Publier sur GitHub' });
      break;
    }
    case 'recover-draft': {
      const proposal = items('inbox').find(item => item.id === id);
      const repos = items('repos').filter(repo => repo.path);
      const candidates = proposal?.recoverableProposals || [];
      if (!candidates.length || !repos.length) return;
      show('Récupérer un brouillon', 'Choisis une proposition qui n’a pas encore d’issue GitHub.',
        select('number', 'Proposition', [['', 'Choisir une proposition'], ...candidates.map(item => [item.number, item.number + '. ' + item.title])], '') +
        select('repo', 'Dépôt', repos.map(repo => [repo.id, repo.name]), repos[0].id),
        { action: 'recoverDraft', id, submit: 'Ajouter le brouillon' });
      break;
    }
    case 'issue': {
      const proposal = items('inbox').find(item => item.id === id && item.status === 'accepted');
      const repos = items('repos').filter(repo => repo.path);
      if (!proposal || !repos.length) return;
      const pending = proposal.issue;
      const config = view.project.autonomy;
      const resumeLabel = pending?.label && config?.issueSource !== 'unassigned' &&
        ['draft', 'merge'].includes(config?.mode) && !config.paused &&
        config.repos?.includes(pending.repo) && config.label === pending.label;
      show(pending ? 'Reprendre la création de l’issue' : 'Créer une issue GitHub', 'Vérifie le dépôt et le texte de la proposition avant publication.',
        (pending ? '<p>' + esc(repos.find(repo => repo.id === pending.repo)?.name || pending.origin) + '</p>' :
          select('repo', 'Dépôt', repos.map(repo => [repo.id, repo.name]), repos[0].id)) +
        '<label>Titre<input name="title" value="' + esc(pending?.title || proposal.title) + '" required' + (pending ? ' readonly' : '') + '></label>' +
        '<label>Description<textarea name="text" rows="8" maxlength="16000" required' + (pending ? ' readonly' : '') + '>' +
        esc(pending?.text || proposal.text.slice(0, 16000)) + '</textarea></label>' +
        '<label class="check-field"><input name="approved" type="checkbox" required> ' + (pending?.url ? 'J’autorise la reprise de cette publication.' : 'J’autorise la création de cette issue sur GitHub.') + '</label>' +
        (pending?.url ? '<p class="form-error">L’issue existe déjà sur GitHub : ' + (resumeLabel ? 'seule l’application du label « ' + esc(pending.label) + ' » sera relancée.' : 'la publication sera terminée sans réappliquer le label.') + '</p>' :
          '<div data-intake-field id="takeover-field">' + takeoverField(view.project.autonomy, pending?.repo || repos[0].id, id) + '</div>'),
        { action: 'publishIssue', id, ...(pending ? { repo: pending.repo } : {}), submit: pending?.url ? (resumeLabel ? 'Appliquer le label' : 'Terminer') : 'Créer l’issue' });
      break;
    }
    case 'dismiss': {
      const item = view.state.inbox.find(item => item.id === id);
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
        '<p>Confirmer la suppression de l’agent.</p>', { action: 'agentRemove', id, submit: 'Supprimer' });
      break;
    }
    case 'discussion-remove': {
      const first = discussionTurns(id).find(turn => turn.id === id);
      if (!first) return;
      show('Supprimer la discussion', first.title, '<p>Tous les messages et les réponses de l’agent sont supprimés. Un objectif préparé depuis cette discussion est conservé.</p>',
        { action: 'discussionRemove', id, submit: 'Supprimer' });
      break;
    }
    case 'schedule-remove': {
      const schedule = items('schedules').find(item => item.id === id);
      if (!schedule) return;
      show('Supprimer la planification', schedule.title, '<p>Une exécution en attente sera annulée.</p>', { action: 'scheduleRemove', id, submit: 'Supprimer' });
      break;
    }
    case 'project-remove':
      show('Supprimer ' + view.project.name, 'Les agents, dépôts associés, planifications, propositions et missions du projet sont supprimés. Les clones Git restent sur ta machine.',
        field('confirm', 'Saisis le nom du projet pour confirmer', '', { placeholder: view.project.name }), { action: 'projectRemove', submit: 'Supprimer définitivement' });
      break;
    case 'lesson-merge':
    case 'lesson-replace':
    case 'lesson-contradict': {
      const relation = action.slice('lesson-'.length);
      const lessons = items('lessons');
      const lesson = lessons.find(item => item.id === id);
      if (!lesson) break;
      const duplicates = (view.state.lessonDuplicates || []).filter(pair => pair.includes(id)).flat();
      const options = lessons.filter(item => item.id !== id && !item.replacedBy && (relation === 'merge' ?
        duplicates.includes(item.id) && (lesson.status === 'accepted' || item.status === 'pending') && (!item.decision || lesson.decision) :
        item.status === 'accepted' && (relation !== 'contradict' || !lesson.contradicts?.some(link => link.id === item.id))));
      if (!options.length) break;
      const [title, label, submit] = {
        merge: ['Fusionner les quasi-doublons', 'Leçon à fusionner dans celle-ci', 'Confirmer la fusion'],
        replace: ['Remplacer une leçon', 'Leçon que celle-ci remplace', 'Confirmer le remplacement'],
        contradict: ['Relier deux leçons contradictoires', 'Leçon que celle-ci contredit', 'Confirmer la contradiction'],
      }[relation];
      show(title, lesson.text, select('target', label, options.map(item => [item.id, item.text])),
        { action: 'lessonRelate', id, relation, submit });
      break;
    }
    case 'lesson-add':
      show('Ajouter une leçon', 'Une convention, un piège ou une décision que chaque agent doit connaître.',
        '<label>Leçon<textarea name="text" rows="3" maxlength="300" required placeholder="Ex. Les dates sont stockées en UTC et affichées en Europe/Paris."></textarea></label>',
        { action: 'lessonAdd', submit: 'Ajouter' });
      break;
    case 'memory-import':
      show('Importer la mémoire partagée', 'Lit .local-ai-team/memoire.md au dernier commit du dépôt choisi. Les leçons arrivent à valider. Les notes ne remplacent que des notes vides.',
        select('repo', 'Dépôt', items('repos').filter(repo => repo.path).map(repo => [repo.id, repo.name])), { action: 'memoryImport', submit: 'Importer' });
      break;
    case 'repo-remove':
      show('Dissocier le dépôt', 'Il sera retiré du projet. Le clone Git reste sur ta machine.', '<p>Confirmer la dissociation du dépôt.</p>', { action: 'repoRemove', id, submit: 'Dissocier' });
      break;
  }
}
// The first setup in one dialog: the engines found here, the team, then the tests read from the repository.
async function openSetup() {
  show('Préparer le projet', 'Vérification de cette machine et du dépôt…', '<p class="loading" role="status">Recherche des moteurs et de la commande de test…</p>');
  let found;
  try {
    found = await api({ action: 'setupSuggestion', project: view.project.id });
  } catch (error) {
    if (dialog.open) show('Préparer le projet', '', '<p class="form-error">' + esc(error.message) + '</p>');
    return;
  }
  if (!dialog.open) return;
  const ordered = Object.entries(engines).sort(([left], [right]) => Number(found.available.includes(right)) - Number(found.available.includes(left)))
    .map(([cli, label]) => [cli, label + (found.available.includes(cli) ? ' · détecté' : ' · non détecté')]);
  const cli = found.available.find(engine => engine !== 'ollama') || found.available[0] || 'claude';
  const test = found.test || {};
  const mode = test.mode || 'container';
  const team = found.agents >= 2 ? '<p class="note">Ton équipe compte déjà ' + found.agents + ' agents : elle est conservée.</p>' :
    '<h3>1 · L’équipe</h3><p class="note">Un développeur et un relecteur, sur le moteur choisi. Un court message le teste d’abord.</p>' +
    select('cli', 'Moteur', ordered, cli) + '<div id="team-model">' + modelField('model', 'Modèle facultatif', '', 'cli', cli, false) + '</div>';
  const tests = !found.repo ? '' : '<h3>' + (found.agents >= 2 ? '1' : '2') + ' · Les tests de ' + esc(found.repo.name) + '</h3>' +
    '<input type="hidden" name="testRepo" value="' + esc(found.repo.id) + '">' +
    (test.configured ? '<p class="note">Déjà configurés. Tu peux les ajuster ici.</p>' : test.detected ? '<p class="note">Détectés d’après ' + esc(test.detected) + '.</p>' :
      '<p class="note">Aucune commande reconnue. Saisis-la, ou laisse vide pour la régler plus tard dans Dépôts.</p>') +
    select('testMode', 'Exécution', [['local', 'Sur cette machine'], ['container', 'Dans un conteneur sans réseau']], mode) +
    '<div data-container-test' + (mode === 'container' ? '' : ' hidden') + '>' + field('image', 'Image de conteneur', test.image, { required: false, placeholder: 'node:22-alpine' }) + '</div>' +
    field('command', 'Commande de test', test.command, { required: false, placeholder: 'npm test' }) +
    (test.install ? '<input type="hidden" name="install" value="' + esc(test.install) + '">' : '');
  const problems = found.results.filter(line => !/· disponible/.test(line));
  const doctor = '<details class="advanced"><summary>Diagnostic de la machine · ' + (problems.length ? problems.length + ' point(s) à vérifier' : 'tout est disponible') + '</summary>' +
    '<div class="result">' + esc(found.results.join('\n')) + '</div></details>';
  show('Préparer le projet', 'Un seul écran pour l’équipe et les tests. Tu pourras tout ajuster ensuite.', team + tests + doctor,
    { action: 'setupProject', submit: 'Préparer le projet' });
  if (found.agents < 2 && cli === 'ollama') document.dispatchEvent(new CustomEvent('load-models'));
}
function openTaskForm(kind, id) {
  const source = items('inbox').find(item => item.id === id);
  const agents = items('agents').filter(agent => !source?.confidential || source?.externalSecurity || agent.cli === 'ollama');
  const repos = items('repos');
  const code = kind !== 'pull';
  if (agents.length < (code ? 2 : 1) || !repos.length || (kind === 'issue' && view.project.sample)) {
    show('Configure le projet', source?.confidential ? 'Choisis deux agents et un dépôt. En mode strict, les deux agents doivent utiliser Ollama.' : code ? 'Une mission de code nécessite deux agents et au moins un dépôt. Les issues utilisent un projet réel connecté à GitHub.' : 'Une revue nécessite un agent et un dépôt GitHub associé.',
      '<div class="form-actions wrap">' + route('repos', 'Gérer les dépôts') + route('agents', 'Gérer les agents') + '</div>');
    return;
  }
  const lead = agents.find(agent => /tech lead/i.test(agent.role)) || agents.at(-1);
  const dev = agents.find(agent => agent.id !== lead.id && /dev/i.test(agent.role.normalize('NFD').replace(/\p{M}/gu, ''))) ||
    agents.find(agent => agent.id !== lead.id);
  const allAgents = agents.map(agent => [agent.id, agent.name + ' · ' + agent.role]);
  const selected = '<fieldset class="task-repos"><legend>Dépôts du projet</legend>' + repos.map((repo, index) =>
    '<label class="check-field"><input name="repo:' + esc(repo.id) + '" type="checkbox"' + (index === 0 ? ' checked' : '') + '> ' + esc(repo.name) + '</label>').join('') + '</fieldset>';
  const repository = select('repo', 'Dépôt GitHub', repos.map(repo => [repo.id, repo.name]), repos[0].id);
  const fields = code
    ? (kind === 'issue' ? '<div class="form-grid">' + repository +
      field('number', 'Numéro d’issue', '', { type: 'number', placeholder: '42' }) + '</div>' :
      field('title', 'Mission', source?.title, { placeholder: 'Ex. Afficher la prochaine séance' }) + selected) +
      '<div class="form-grid">' + select('developer', 'Développeur', allAgents, dev.id) + select('reviewer', 'Relecteur', allAgents, lead.id) + '</div>' +
      '<div class="form-grid">' + modelField('devModel', 'Modèle du développeur', '', 'developer', dev.id) +
      modelField('reviewModel', 'Modèle du relecteur', '', 'reviewer', lead.id) + '</div>' +
      select('autoFix', 'Corrections demandées par le Tech Lead', [['on', 'Automatiques selon la limite du projet'], ['off', 'Attendre mon intervention']], 'on')
    : repository + '<div class="form-fields" data-pull-requests></div>' +
      select('reviewer', 'Relecteur', allAgents, lead.id) + modelField('reviewModel', 'Modèle du relecteur', '', 'reviewer', lead.id);
  show(kind === 'issue' ? 'Développer depuis une issue' : code ? 'Nouvelle mission de code' : 'Relire une PR GitHub',
    code ? 'Un agent prépare le changement, les tests configurés tournent, puis le second relit le diff.' : 'L’agent prépare un commentaire sur le commit actuel de la PR.',
    fields + area('instructions', 'Consignes', '', 'Précise les critères ou les points à vérifier.'),
    { action: kind === 'issue' ? 'taskIssue' : 'task', kind, source: source?.id, submit: 'Lancer la mission' });
  if (!code) void loadPullRequests(byId('action-form'));
}
async function loadPullRequests(form) {
  const panel = form.querySelector('[data-pull-requests]');
  panel.innerHTML = '<div data-pull-options hidden></div><div data-pull-number>' +
    field('number', 'Numéro de PR', '', { type: 'number', placeholder: '42' }) +
    '</div><p class="note" role="status">Chargement des PR ouvertes…</p>';
  const status = panel.querySelector('[role="status"]');
  try {
    const { pulls } = await api({ action: 'openPullRequests', project: view.project.id, repo: form.elements.repo.value });
    if (!status.isConnected || !dialog.open) return;
    if (!pulls.length) {
      status.textContent = 'Aucune PR ouverte dans ce dépôt.';
      return;
    }
    const choices = [['', 'Choisir une PR'], ...pulls.map(pull => [pull.number, '#' + pull.number + ' · ' + pull.title +
      (pull.isDraft ? ' (brouillon)' : '')]), ['manual', 'Saisir un numéro de PR']];
    const manual = !!form.elements.number.value || form.elements.number === document.activeElement;
    const options = panel.querySelector('[data-pull-options]');
    options.innerHTML = select('pullRequest', 'PR ouverte', choices, manual ? 'manual' : '');
    options.hidden = false;
    status.textContent = pulls.length === 100 ? '100 PR ouvertes récentes affichées.' : '';
    status.hidden = pulls.length < 100;
    toggleManualPullNumber(form, manual);
  } catch (error) {
    if (status.isConnected && dialog.open) {
      status.textContent = 'Liste des PR indisponible. Tu peux saisir le numéro manuellement. ' + error.message;
    }
  }
}
function toggleManualPullNumber(form, manual) {
  form.querySelector('[data-pull-number]').hidden = !manual;
  form.elements.number.disabled = !manual;
}
function detail(action, id) {
  const source = action === 'proposal' ? items('inbox').find(item => item.id === id) : items('runs').find(item => item.id === id);
  if (!source) return;
  if (action === 'run-detail') {
    if (source.objective) { location.hash = detailRoute('objectif', source.id); return; }
    const result = items('inbox').find(item => item.run === id);
    if (result) return detail('proposal', result.id);
    const status = source.skipped || (source.status === 'queued' ? quotaNote(source) || 'La mission démarrera quand l’agent sera disponible.' : 'L’agent travaille sur la mission. Le résultat apparaîtra dans la boîte de réception.');
    show(source.title, dateLabel(source.date), '<div class="result">' + esc(source.error || status) + '</div>' + scriptPanel(source.script) + filesPanel(source.files) +
      (source.status === 'failed' && !isPreview ? '<p class="note">Le brief est conservé. Vérifie le moteur de l’agent, puis relance l’analyse.</p>' +
        button('Configurer l’agent', 'agent', 'users', 'secondary', source.agent) + button('Reprendre', 'retry-analysis', 'play', 'primary', source.id) : ''));
    return;
  }
  const created = (source.createdIssues || []).filter(issue => /^https:\/\/github\.com\//.test(issue.url || ''));
  const drafts = hasDev() ? source.issueDrafts || [] : [];
  const canRecover = hasDev() && !view.project.sample && source.recoverableProposals?.length && items('repos').some(repo => repo.path);
  const draftRows = drafts.map(draft => {
    const published = /^https:\/\/github\.com\//.test(draft.url || '');
    const openIssue = published ? '<a class="text-link" href="' + esc(draft.url) +
      '" target="_blank" rel="noreferrer">Ouvrir l’issue GitHub</a>' : '';
    return '<div class="issue-triage-row"><details><summary>' + esc((draft.number ? draft.number + '. ' : '') + draft.title) + '</summary><p class="note">' + esc(draft.origin) + '</p>' +
      prose(draft.text) + '</details>' +
      (draft.task ? route(detailRoute('mission', draft.task), 'Suivre la mission') :
        draft.state === 'sending' ? chip('Publication en cours') :
        draft.status === 'dismissed' ? chip('Écartée') + button('Remettre à examiner', 'draft-pending', '', 'secondary', draft.id) :
        '<div class="page-actions">' + button('Écarter', 'draft-dismiss', '', 'secondary', draft.id) +
          (draft.status === 'saved' ? chip('Gardée') : button('Garder pour plus tard', 'draft-saved', '', 'secondary', draft.id)) +
          button('Lancer dès que disponible', 'draft-launch', 'play', 'primary', draft.id) + '</div>') + openIssue +
      (draft.reason ? '<p class="note">' + esc(draft.reason) + '</p>' : '') +
      (draft.error ? '<p class="form-error">' + esc(draft.error) + '</p>' : '') + '</div>';
  }).join('');
  const exportButtons = post => {
    const author = jobAgent(post?.agent || source.agent);
    if (!view.project.documentsEnabled || !author?.capabilities?.includes('documents') || source.confidential ||
        source.status !== 'accepted' || source.kind === 'google.file') return '';
    const key = source.id + (post ? ':' + post.id : '');
    return button('Proposer un Doc', 'export-doc', '', 'secondary', key) + button('Proposer des Slides', 'export-slides', '', 'secondary', key);
  };
  const output = (source.fileUrl ? '<p><a class="text-link" target="_blank" rel="noreferrer" href="' + esc(source.fileUrl) + '">Ouvrir le fichier Google</a></p>' : '') +
    (source.exportError ? '<p class="form-error">' + esc(source.exportError) + '</p>' : '') +
    deckPanel('inbox', source) +
    (source.campaign ? '' : exportButtons(null));
  const campaignBody = source.campaign ? items('posts').filter(p => p.campaign === source.id && p.status !== 'dismissed').map(p =>
    '<section class="panel standalone"><h3>' + esc(p.title) + '</h3>' + exportButtons(p) + prose(p.final ?? [...p.hooks, p.text].join('\n\n')) +
    (p.visual ? visualTools(p, [p.visual]) + (p.status === 'review' ? button('Écarter le visuel', 'removeVisual', '', 'secondary', p.id) : '') : '') +
    (p.status === 'review' ? button('Écarter cette pièce', 'discardPiece', '', 'secondary', p.id) : '') + '</section>').join('') : '';
  show(source.title, jobAgent(source.agent)?.name || 'Résultat de mission', (source.confidential ? '<p class="note">Constat confidentiel · ' + (source.externalSecurity ? 'Moteurs externes autorisés' : 'Ollama uniquement') + '</p>' : '') + output + prose(source.text) + campaignBody + (source.post ? visualTools(items('posts').find(item => item.id === source.post)) : '') + memoryPanel(items('runs').find(run => run.id === source.run)?.memoryUsed) + filesPanel(items('runs').find(run => run.id === source.run)?.files) + scriptPanel(items('runs').find(run => run.id === source.run)?.script) +
    (draftRows ? '<section class="issue-triage" data-proposal="' + esc(id) + '"><h3>Propositions d’issues</h3>' + draftRows + '</section>' : '') +
    (created.length ? '<section class="issue-triage" data-proposal="' + esc(id) + '"><h3>Issues créées par l’agent</h3>' +
      '<p class="note">Les choix sont enregistrés dans Local AI Team. Les issues restent ouvertes sur GitHub.</p>' +
      created.map(issue => '<div class="issue-triage-row"><a class="text-link" href="' + esc(issue.url) +
        '" target="_blank" rel="noreferrer"><span>' + esc(issue.repo + ' · ' + issue.title) + '</span>' + icon('arrow') + '</a>' +
        '<select data-issue-url="' + esc(issue.url) + '" aria-label="' + esc('Décision pour ' + issue.title) + '">' +
        [['pending', 'À examiner'], ['accepted', 'Retenue'], ['dismissed', 'Écartée']].map(([value, label]) =>
          '<option value="' + value + '"' + (value === (issue.status || 'pending') ? ' selected' : '') + '>' + label + '</option>').join('') +
        '</select></div>').join('') + '</section>' : '') +
    (source.issueError ? '<p class="form-error">' + esc(source.issueError) + '</p>' : '') +
    (canRecover ? button('Récupérer un brouillon', 'recover-draft', '', 'secondary', id) : '') +
    (source.reason ? '<p class="note">Motif · ' + esc(source.reason) + '</p>' : '') +
    (/^https:\/\/github\.com\//.test(source.issue?.url || '') ? '<a class="text-link issue-link" href="' +
      esc(source.issue.url) + '" target="_blank" rel="noreferrer">Ouvrir l’issue GitHub' + icon('arrow') + '</a>' : '') +
    '<div class="form-actions wrap">' + (source.status === 'pending' ? button(created.length || drafts.length ? 'Écarter l’analyse' : 'Écarter', 'dismiss', '', 'secondary', id) +
    button(created.length || drafts.length ? 'Retenir l’analyse' : 'Retenir', 'accept', 'check', 'secondary', id) : '') + (source.confidential || (source.module === 'dev' && !hasDev()) ? '' : button('Confier à un agent', 'run', 'play', 'secondary', id)) +
    (hasDev() && !source.confidential && !created.length && !drafts.length && source.status === 'accepted' && !view.project.sample && !['sending', 'done'].includes(source.issue?.state) && items('repos').some(repo => repo.path) ?
      button(source.issue ? 'Reprendre l’issue' : 'Créer une issue', 'issue', 'branch', 'secondary', id) : '') +
    (hasDev() ? button(source.confidential ? 'Préparer une correction confidentielle' : 'Passer au développement', 'task-code', 'changes', 'primary', id) : '') + '</div>');
}

export { area, detail, discussionRepoField, discussionTeamFields, field, loadPullRequests, modelField, modelOptions, openForm, select, show, takeoverField, toggleManualPullNumber, videoSceneFields, voiceSample, showVideoEditor };
