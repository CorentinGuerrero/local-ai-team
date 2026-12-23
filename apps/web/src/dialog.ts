import type { VNodeChild } from 'vue';
export interface VideoDraft {
  scenes: { title: string, text: string, style?: string, motion?: { layers: { type: string }[] } }[];
  direction: string;
  theme: string;
  music: boolean;
  voice: string;
  sample: (voice: string) => string;
  voices: Record<string, string>;
  themes: Record<string, string>;
  animations: Record<string, string>;
}

export interface FormAction {
  action: string;
  submit?: string;
  targetProject?: string;
  id?: string;
  kind?: string;
  [key: string]: unknown;
}

export interface DialogContent {
  video?: VideoDraft;
  title: string;
  subtitle: string;
  body: VNodeChild;
  submit?: string;
}

type DialogRenderer = (content?: DialogContent) => void;
let renderer: DialogRenderer;
export let replaceFields: (target: HTMLElement, nodes: VNodeChild) => void;
export function registerDialog(render: DialogRenderer, updateFields: typeof replaceFields) {
  replaceFields = updateFields;
  renderer = render;
}
export function displayDialog(content?: DialogContent) {
  renderer(content);
}
