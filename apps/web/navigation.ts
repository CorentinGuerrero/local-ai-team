import type { VNodeChild } from 'vue';
import type { WorkerDiagnostic as Outage } from '../../packages/core/types';
export type { Outage };
import { h, render } from 'vue';
import Login from './Login.vue';
import WorkspacePage from './WorkspacePage.vue';
import Sidebar from './Sidebar.vue';
import Topbar from './Topbar.vue';
import WorkerWarning from './WorkerWarning.vue';

type Project = { id: string, name: string, sample?: boolean };
export interface Navigation {
  projects: Project[];
  project?: Project | null;
  personal: boolean;
  assistant: boolean;
  server: boolean;
  preview: boolean;
  open: boolean;
  page: string;
  counts: Record<string, number>;
  groups: [string, [string, string, string][]][];
  route(key: string): string;
}

export function followChanges(refresh: () => void, connection: (live: boolean) => void) {
  const events = new EventSource('/api/events');
  events.addEventListener('change', refresh);
  events.onopen = () => connection(true);
  events.onerror = () => connection(false);
  return () => events.close();
}

/** Explains why the agents' work stopped, above the page and even when no page could be read. */
export function workerWarning(outage: Outage | null, restart: () => Promise<void>) {
  const root = document.getElementById('worker-warning')!;
  root.hidden = !outage;
  render(outage ? h(WorkerWarning, { outage, restart }) : null, root);
}

export function navigation(nav?: Navigation) {
  const sidebar = document.getElementById('sidebar')!;
  sidebar.classList.toggle('open', Boolean(nav?.open));
  render(nav ? h(Sidebar, { nav }) : null, sidebar);
  render(nav ? h(Topbar, { nav }) : null, document.getElementById('topbar')!);
}
export interface Work {
  id: string;
  goals: VNodeChild;
  tasks: VNodeChild;
  preview: boolean;
  board: boolean;
  count: number;
  search: string;
}
export type { Collection } from './collections';
export interface Mailbox {
  connected: boolean; accounts: string; projects: Project[];
  mails: {id:string, subject:string, from:string, date:string, until?:string, label?:string, confidential?:boolean}[];
}
export interface Accounts {
  google: { configured?: boolean, fromEnv?: boolean, redirectUri?: string };
  steps: string[];
  error?: string;
  documents: boolean;
  assistant: boolean;
  routines: boolean;
  privacy: string;
  accounts: { id: string, email: string, connected: string, error?: string, expires?: string }[];
}
export interface Workflow {
  rows: string[][];
  enabled?: boolean;
  paused?: boolean;
  preview: boolean;
  sample?: boolean;
  usage: VNodeChild;
}
export type Mission = ReturnType<typeof import('./src/missions').taskDetail>;
export interface Screen {
  thread?: import('./src/missions').Discussion;
  accounts?: Accounts;
  workflow?: Workflow;
  /** Absent before the first project. */
  projectId?: string;
  mailbox?: Mailbox;
  collections?: import('./collections').Collections;
  page: string;
  home?: import('./src/dashboard').Home;
  mission?: Mission;
  objective?: ReturnType<typeof import('./src/missions').objectivePage>;
  work?: Work;
  resource?: { url: string; display(body: unknown): string | Mission };
  inbox?: Decisions;
  memory?: Memory;
  notes?: string;
  communication?: Communication;
}
const main = () => document.getElementById('app')!;
export function loadingError(message: string) {
  const root = main();
  render(null, root);
  root.replaceChildren();
  render(h('p', { class: 'loading', role: 'alert' }, message), root);
}
export function page(screen: Screen) {
  const root = main();
  if (!root.hasAttribute('data-mounted')) root.replaceChildren();
  root.setAttribute('data-mounted', '');
  render(h(WorkspacePage, { key: JSON.stringify([location.hash, screen.projectId, screen.page]), screen }), root);
}
export function login(request: InstanceType<typeof Login>['$props']['login']) {
  navigation();
  const root = main();
  render(null, root);
  root.replaceChildren();
  render(h(Login, { login: request }), root);
  document.getElementById('login-password')?.focus();
}

export interface Decisions {
  rows: {id:string, project:string, title:string, subtitle:string, avatar: VNodeChild, href?:string}[];
  choices: {status:string, label:string, glyph:string}[];
  tabs: {key:string, name:string, count:number}[];
  scopes: [string,string][];
  scope: string;
  filter: string;
  batch: boolean;
  plans: VNodeChild;
  saved: VNodeChild;
}
export interface Memory {
  context: boolean;
  review: boolean;
  download: string;
  importable: boolean;
  path: string;
  groups: {name:string, info:string, current?:boolean, content: VNodeChild}[];
  entries: {id:string, title:string, detail:string, label:string, tone:string, links:string[]}[];
}
export interface Communication {
  intro: string;
  brand: VNodeChild;
  videos: VNodeChild;
  preview: boolean;
  dev: boolean;
  writing: {id:string, title:string, format:string, failed:boolean, error?:string}[];
  groups: {name:string, cards:{id:string, content: VNodeChild}[]}[];
}
