export type TopicSourceId = 'manual' | 'gsc' | 'webmaster';
export type PublisherId = 'owner' | 'wordpress' | 'tilda' | 'telegraph';
export type TopicStatus = 'new' | 'drafted' | 'published' | 'skipped';

/** One article idea: a search phrase the owner wants to be found by. */
export interface Topic {
  /** Id in the source, used for dedup. */
  id: string;
  /** The search phrase, e.g. «как выбрать окрашивание». */
  keyword: string;
  /** Optional hint from the owner: angle, audience, what to mention. Data for the model, never an instruction. */
  note: string;
}

export interface AccessNeeds { summary: string; needs: string[] }

/** Where ideas come from. Never throws on ordinary failure: `ok: false`. */
export interface TopicSource {
  readonly id: TopicSourceId;
  readonly access: AccessNeeds;
  fetch(): Promise<{ ok: true; topics: Topic[] } | { ok: false; error: string }>;
}

export interface Article { title: string; meta: string; body: string }

/** Publishing of an approved article. Called only after the owner approved this exact text. */
export interface BlogPublisher {
  readonly id: PublisherId;
  readonly access: AccessNeeds;
  publish(a: Article): Promise<{ ok: true; url?: string } | { ok: false; error: string }>;
}

export interface LintResult { ok: boolean; issues: string[] }
export interface Stats { topics: number; drafted: number; published: number; skipped: number; waiting: number }
