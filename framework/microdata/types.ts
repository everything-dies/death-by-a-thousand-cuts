export type Vocabulary = {
  members: Record<string, string>;
  pending: string[];
  properties: Record<string, { domains: string[]; ranges: string[] }>;
  superseded: string[];
  types: Record<string, string[]>;
  version: string;
};
