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
  kind: 'analysis' | 'proposal' | 'github.issue';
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

export type Capabilities<S extends WorkContext = WorkContext> = SharedCapabilities &
  (S extends 'dev' ? { github: GitHubCapability } : { github?: never });
