import {
  retrieveRelevantChunks,
  type RetrievedChunk,
} from '../rag/retriever.ts';

export async function queryLocalKnowledge(
  query: string,
  options?: { topK?: number; knowledgeDir?: string },
): Promise<{ sources: string[]; matches: RetrievedChunk[] }> {
  const matches = await retrieveRelevantChunks(query, options);
  const sources = Array.from(new Set(matches.map((chunk) => chunk.source)));
  return { sources, matches };
}
