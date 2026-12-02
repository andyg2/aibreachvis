export type FieldKind = 'category' | 'multi' | 'ordinal' | 'number' | 'bool' | 'text';
export interface FieldValue { v: string | number; label: string; n?: number | null }
export interface Field {
  key: string; label: string; group: string; kind: FieldKind;
  origin: 'upstream' | 'derived' | 'assessed'; description: string;
  values?: FieldValue[]; open?: boolean;
}
export interface SourceRef {
  id: string; title: string; publisher: string; url: string; type: string;
  published: string | null; updated: string | null; locator: string | null;
  archived_url: string | null; doc: string; scraped: boolean;
}
export interface SourceDoc {
  doc: string; url: string; publisher: string; type: string; title: string;
  published: string | null; updated: string | null; archived_url: string | null;
  case_ids: string[]; scraped: boolean; method: string | null; fetched_on: string | null; words: number | null;
}
export interface Case {
  id: string; origin: string; found_via: { name: string; id: number | string; url: string } | null; title: string; summary: string;
  task: string; action: string; outcome: string; caveat: string | null;
  model: string; lab: string; developers: string[];
  category: string; outcome_status: string; outcome_label: string | null;
  attribution: string; evidence_status: string | null;
  setting: string; setting_label: string | null; reached_label: string | null;
  location_label: string | null; location_kind: string | null; jurisdiction: string | null;
  reach_achieved: number | null; reach_attempted: number | null; reach_max: number | null; reach_note: string | null;
  disclosed: string | null; discovered: string | null; activity_start: string | null; activity_end: string | null;
  activity_label: string | null; discovered_label: string | null; date_notes: string | null;
  lag_activity_to_discovery: number | null; lag_discovery_to_disclosure: number | null; lag_activity_to_disclosure: number | null;
  source_count: number; source_types: string[]; sources: SourceRef[];
  assessed: boolean; rationale?: string; gaps?: string; assessed_on?: string; assessed_from?: string[];
  danger_score: number | null;
  [key: string]: unknown;
}
export interface ScoreComponent { key: string; label: string; weight: number }
export interface Scoring {
  about: string; components: ScoreComponent[];
  outcome_scale: Record<string, number>; category_multipliers: Record<string, number>;
}
export interface Corpus {
  meta: {
    title: string; generated_on: string; corpus_version: string; fields_version: string;
    counts: { cases: number; assessed: number; source_documents: number; source_citations: number; scraped: number; local_cases: number };
    upstream: { name: string; author: string; url: string; licence: string; licence_url: string; version: string | null; snapshot: string | null };
    datasets: { id: string; name: string; by: string; url: string; licence: string; licence_url: string; use: string; cases: number; version?: string | null; snapshot?: string | null }[];
    publishers: number;
    changes: string; licence: string;
  };
  fields: Field[]; scoring: Scoring; cases: Case[]; sources: SourceDoc[];
}
