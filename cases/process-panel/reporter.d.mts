export function reportRun(options?: {
  path?: string;
  name?: string;
  ports?: number[];
  panelUrl?: string;
}): () => Promise<void>;
