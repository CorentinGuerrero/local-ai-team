import type { Project } from '../core/types.js';
import { vectorShapes } from '../visuals/vector.js';

export const drawingRules = [
  'Dessine des illustrations originales propres au métier, adaptées à la consigne et au style du projet. Garde des proportions cohérentes entre les dessins. Évite les robots sauf demande explicite ou sujet lié aux robots. Respecte toute exclusion.',
  'svg est une chaîne <svg viewBox="0 0 100 100">…</svg> sans xmlns. Utilise uniquement des balises autofermantes path, rect, circle, ellipse, polygon, polyline, line. Pas de groupe, texte, style, transform ni référence. Pour path, un seul M puis L H V Q C Z absolus. Coordonnées et contrôles entre 0 et 100. Remplis bien le cadre avec une marge de 5.',
  'Attributs fill et stroke parmi accent, fg (encre), bg (fond), muted, panel, none. stroke-width entre 1 et 6. Les couleurs sont adaptées à chaque fond. Privilégie une silhouette reconnaissable et des détails contrastés. Maximum 24 formes et 3000 caractères par dessin.',
].join(' ');

export function artContext(project: Project) {
  const { background, accent, font, tone, avoid, siteTopic } = project.brand || {};
  return { projet: project.name, description: String(project.description || '').slice(0,600),
    contexte: String(project.context?.about || '').slice(0,600), charte: { background, accent, font, tone, avoid, siteTopic } };
}

export function validDrawing(svg: string) {
  const shapes = vectorShapes(svg);
  return shapes.some(s => [s.fill,s.stroke].some(c => !['bg','none'].includes(c)));
}
