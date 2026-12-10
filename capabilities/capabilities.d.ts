import type { JournalEntry, Lesson, WorkContext } from '../types.mjs';

export interface ProposalInput {
  title: string;
  text: string;
}

export interface InboxItem extends ProposalInput {
  id: string;
  project: string;
  date?: string;
  module: WorkContext;
  kind: 'analysis' | 'proposal' | 'github.issue' | 'graph.link' | 'calendar.event' | 'post.draft';
  status: 'pending' | 'accepted' | 'dismissed';
}

export interface SharedCapabilities {
  memory: {
    read(): { notes: string; lessons: Pick<Lesson, 'id' | 'text'>[] };
  };
  inbox: {
    list(): InboxItem[];
    propose(input: ProposalInput): { id: string };
  };
  journal: {
    list(): Pick<JournalEntry, 'id' | 'title' | 'date' | 'kind' | 'detail'>[];
  };
}

export interface GitHubCapability {
  readIssue(repoId: string, number: number): Promise<{ number: number; title: string; body: string; state: string }>;
  proposeIssue(input: ProposalInput & { repoId: string }): Promise<{ id: string }>;
}

/** A message as every mail provider returns it. Bodies are read on demand and never stored. */
export interface MailSummary {
  id: string;
  threadId: string;
  from: string;
  fromName: string;
  to: string[];
  cc: string[];
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
  /** Local triage label set with mail.label(). */
  label: MailLabel | null;
  waitingUntil: string | null;
}
export type MailLabel = 'à traiter' | 'à lire' | 'sans action';
export interface MailMessage extends MailSummary {
  body: string;
}

/** Mail of the connected account. There is no send function: drafts are sent by the person from their mailbox. */
export interface MailCapability {
  /** Gmail search syntax, e.g. "in:inbox newer_than:1d". At most 50 results. Confidential mail is left out. */
  search(input?: { query?: string; max?: number }): Promise<MailSummary[]>;
  read(id: string): Promise<MailMessage>;
  thread(threadId: string): Promise<MailMessage[]>;
  /** Local label, visible in Mon assistant › Mails. Nothing changes in the mailbox. */
  label(id: string, label: MailLabel): { id: string; label: MailLabel };
  /** Creates a draft in the mailbox. */
  draft(input: { to: string | string[]; cc?: string[]; subject: string; body: string }): Promise<{ draftId: string }>;
  /** Creates a reply draft in the thread of the message. */
  draftReply(id: string, body: string): Promise<{ draftId: string; threadId: string }>;
  /** Messages the person is waiting on whose delay has passed without an answer. */
  followUps(): Promise<{ id: string; threadId: string; to: string[]; subject: string; sentAt: string; waitingSince: string; days: number }[]>;
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  organizer: string;
  attendees: string[];
}
export interface CalendarCapability {
  /** Defaults to the next 7 days. */
  events(input?: { from?: string; to?: string; max?: number }): Promise<CalendarEvent[]>;
  availability(input?: { from?: string; to?: string }): Promise<{ busy: { start: string; end: string }[]; free: { start: string; end: string }[] }>;
  /** Queues the event for validation in the inbox; Google Calendar is only written once it is accepted. */
  proposeEvent(input: { title: string; start: string; end: string; attendees?: string[]; text?: string }): { id: string };
  /**
   * Discussions only. Creates the event in Google Calendar right away, guests invited. Call it only when the person's last
   * message explicitly asks to add the event to the calendar (« ajoute », « mets dans l’agenda », « rappelle-moi »…);
   * otherwise use proposeEvent. Dates in ISO 8601 with the person's time zone offset.
   */
  createEvent?(input: { title: string; start: string; end: string; attendees?: string[]; text?: string }): Promise<{ id: string; link: string; title: string; start: string; end: string }>;
}

export interface GraphNeighbor {
  id: string;
  kind: 'person' | 'organization' | 'thread' | 'event' | 'project';
  name: string;
  relation: string;
  direction: 'in' | 'out';
  date: string;
  origin: 'mail' | 'calendar' | 'person' | 'agent';
}
export interface ContactContext {
  email: string;
  known?: boolean;
  confidential?: boolean;
  name?: string;
  me?: boolean;
  organization?: string | null;
  aliases?: string[];
  /** The last threads with this person, with their three latest messages. */
  threads?: { threadId: string; subject: string; date: string; lastFrom: string; messages: number; waiting: boolean;
    recent: { id: string; from: string; date: string; snippet: string }[] }[];
  events?: { title: string; start: string }[];
  projects?: { id: string; name: string }[];
}
/** Contacts graph built from mail headers, calendar attendees and the person's marks. */
export interface GraphCapability {
  contact(email: string): ContactContext;
  /** entity: "person:ana@x.fr", "thread:<id>", "organization:x.fr", "event:<id>", "project:<id>", or an email address. */
  neighbors(entity: string, options?: { limit?: number; since?: string }): GraphNeighbor[];
  /** Proposes a link that exists only after validation in the inbox. */
  proposeLink(input: { source: string; relation: 'project' | 'colleague' | 'alias'; target: string; reason?: string }): { id: string | null; existing?: boolean };
}

export type PostFormat = 'post' | 'release' | 'long';
/** Drafts of the Communication module. There is no publish function. */
export interface PostsCapability {
  formats(): Record<PostFormat, string>;
  list(input?: { status?: 'drafting' | 'review' | 'kept' | 'published' | 'dismissed' | 'failed' }): { id: string; format: PostFormat; status: string; title: string; date: string; text: string }[];
  /** Validated texts, same format first: the voice to imitate. */
  examples(format?: PostFormat): { format: PostFormat; text: string; corrected: boolean }[];
  /** Writing tics: em dashes and phrases to avoid. */
  check(text: string): { tic: string; count: number }[];
  /** Asks for a new draft, which goes to review in the inbox. */
  proposeDraft(input: { format: PostFormat; idea: string }): { id: string };
}

export interface AssistantCapabilities {
  mail: MailCapability;
  calendar: CalendarCapability;
  graph: GraphCapability;
}

export type Capabilities<S extends WorkContext = WorkContext> = SharedCapabilities &
  (S extends 'dev' ? { github: GitHubCapability } : { github?: never }) &
  (S extends 'assistant' ? Partial<AssistantCapabilities> : {}) &
  (S extends 'communication' ? { posts?: PostsCapability } : {});
