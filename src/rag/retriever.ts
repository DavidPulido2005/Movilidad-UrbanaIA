import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractText, getDocumentProxy } from 'unpdf';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_KNOWLEDGE_DIR = path.resolve(__dirname, '../../data/knowledge');

const ALLOWED_EXTENSIONS = new Set(['.csv', '.txt', '.pdf']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const SPANISH_STOPWORDS = new Set([
  'a', 'al', 'algo', 'ante', 'bajo', 'con', 'contra', 'como', 'cual', 'de', 'del',
  'desde', 'donde', 'el', 'ella', 'ellas', 'ellos', 'en', 'entre', 'era', 'es',
  'esa', 'ese', 'eso', 'esta', 'este', 'esto', 'estoy', 'fue', 'ha', 'hacia',
  'hasta', 'hay', 'ir', 'la', 'las', 'le', 'les', 'lo', 'los', 'mas', 'me',
  'mi', 'mis', 'muy', 'necesito', 'no', 'nos', 'o', 'para', 'pero', 'por',
  'que', 'quiero', 'se', 'sin', 'sobre', 'su', 'sus', 'te', 'tengo', 'tu',
  'un', 'una', 'unas', 'uno', 'unos', 'y', 'ya',
]);

export class KnowledgeInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KnowledgeInputError';
  }
}

export interface KnowledgeChunk {
  id: string;
  source: string;
  fileName: string;
  content: string;
}

export interface RetrievedChunk extends KnowledgeChunk {
  score: number;
  matchedTerms: string[];
}

export interface KnowledgeSourceInfo {
  fileName: string;
  format: 'csv' | 'txt' | 'pdf';
  origin: 'base' | 'uploaded';
  sizeBytes: number;
  chunksCount: number;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function tokenize(value: string): string[] {
  const normalized = normalizeText(value);
  const rawTokens = normalized.match(/[a-z0-9]{2,}/g) ?? [];
  return rawTokens.filter((token) => !SPANISH_STOPWORDS.has(token));
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function chunkPlainText(text: string, displayName: string): KnowledgeChunk[] {
  const cleaned = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!cleaned) return [];

  const paragraphs = cleaned
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: KnowledgeChunk[] = [];
  let buffer = '';
  let index = 1;

  for (const para of paragraphs) {
    if (buffer && buffer.length + para.length + 2 > 550) {
      chunks.push({
        id: `${displayName}#frag-${index}`,
        source: `${displayName} (fragmento ${index})`,
        fileName: displayName,
        content: buffer.trim(),
      });
      index += 1;
      buffer = para;
    } else {
      buffer = buffer ? `${buffer}\n\n${para}` : para;
    }
  }

  if (buffer.trim()) {
    chunks.push({
      id: `${displayName}#frag-${index}`,
      source: `${displayName} (fragmento ${index})`,
      fileName: displayName,
      content: buffer.trim(),
    });
  }

  return chunks;
}

async function extractPdfTextFromBuffer(buffer: Buffer): Promise<string> {
  const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const pdf = await getDocumentProxy(uint8);
  try {
    const { text } = await extractText(pdf, { mergePages: true });
    return typeof text === 'string' ? text : '';
  } finally {
    await pdf.loadingTask.destroy();
  }
}

async function parseFileToChunks(filePath: string, displayName: string): Promise<KnowledgeChunk[]> {
  const ext = path.extname(displayName).toLowerCase();

  if (ext === '.csv') {
    const raw = await fs.readFile(filePath, 'utf-8');
    const lines = raw
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return [];

    const headers = parseCsvLine(lines[0]);
    const chunks: KnowledgeChunk[] = [];
    for (let i = 1; i < lines.length; i += 1) {
      const cells = parseCsvLine(lines[i]);
      const pairs = headers.map((h, idx) => `${h}: ${cells[idx] ?? ''}`);
      chunks.push({
        id: `${displayName}#fila-${i}`,
        source: `${displayName} (fila ${i})`,
        fileName: displayName,
        content: pairs.join(' | '),
      });
    }
    return chunks;
  }

  if (ext === '.txt') {
    const raw = await fs.readFile(filePath, 'utf-8');
    return chunkPlainText(raw, displayName);
  }

  if (ext === '.pdf') {
    const buffer = await fs.readFile(filePath);
    const text = await extractPdfTextFromBuffer(buffer);
    return chunkPlainText(text, displayName);
  }

  return [];
}

async function collectKnowledgeFiles(
  knowledgeDir: string,
): Promise<Array<{ filePath: string; displayName: string; origin: 'base' | 'uploaded' }>> {
  const results: Array<{ filePath: string; displayName: string; origin: 'base' | 'uploaded' }> = [];

  const scan = async (dir: string, origin: 'base' | 'uploaded') => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'uploads') {
          await scan(fullPath, 'uploaded');
        }
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (ALLOWED_EXTENSIONS.has(ext)) {
        results.push({
          filePath: fullPath,
          displayName: entry.name,
          origin,
        });
      }
    }
  };

  await scan(knowledgeDir, 'base');
  return results;
}

export async function listKnowledgeSources(
  knowledgeDir = DEFAULT_KNOWLEDGE_DIR,
): Promise<KnowledgeSourceInfo[]> {
  const files = await collectKnowledgeFiles(knowledgeDir);
  const list: KnowledgeSourceInfo[] = [];

  for (const file of files) {
    const stat = await fs.stat(file.filePath);
    const chunks = await parseFileToChunks(file.filePath, file.displayName);
    const format = path.extname(file.displayName).slice(1).toLowerCase() as 'csv' | 'txt' | 'pdf';
    list.push({
      fileName: file.displayName,
      format,
      origin: file.origin,
      sizeBytes: stat.size,
      chunksCount: chunks.length,
    });
  }

  return list.sort((a, b) => a.fileName.localeCompare(b.fileName));
}

export async function ingestKnowledgeDocument(params: {
  filename: string;
  contentBase64?: string;
  textContent?: string;
  knowledgeDir?: string;
}): Promise<KnowledgeSourceInfo> {
  const rawName = path.basename(params.filename || '').trim();
  const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = path.extname(safeName).toLowerCase();

  if (!safeName || !ALLOWED_EXTENSIONS.has(ext)) {
    throw new KnowledgeInputError('Formato de documento no soportado. Carga archivos .pdf, .txt o .csv.');
  }

  let buffer: Buffer;
  if (typeof params.contentBase64 === 'string' && params.contentBase64.trim()) {
    const raw = params.contentBase64.trim();
    const commaIdx = raw.indexOf(',');
    const clean = raw.startsWith('data:') && commaIdx !== -1 ? raw.slice(commaIdx + 1) : raw;
    buffer = Buffer.from(clean, 'base64');
  } else if (typeof params.textContent === 'string' && params.textContent.trim() && ext !== '.pdf') {
    buffer = Buffer.from(params.textContent, 'utf-8');
  } else {
    throw new KnowledgeInputError('Debes enviar el contenido del documento.');
  }

  if (buffer.byteLength === 0 || buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new KnowledgeInputError('El documento está vacío o supera el tamaño máximo permitido (5 MB).');
  }

  const knowledgeDir = params.knowledgeDir ?? DEFAULT_KNOWLEDGE_DIR;
  const uploadsDir = path.join(knowledgeDir, 'uploads');
  await fs.mkdir(uploadsDir, { recursive: true });
  const targetPath = path.join(uploadsDir, safeName);

  await fs.writeFile(targetPath, buffer);

  let chunks: KnowledgeChunk[];
  try {
    chunks = await parseFileToChunks(targetPath, safeName);
  } catch (error) {
    await fs.unlink(targetPath).catch(() => {});
    const detail = error instanceof Error ? error.message : String(error);
    throw new KnowledgeInputError(`No se pudo procesar el documento ${safeName}: ${detail}`);
  }

  if (chunks.length === 0) {
    await fs.unlink(targetPath).catch(() => {});
    throw new KnowledgeInputError(`El documento ${safeName} no contiene texto utilizable.`);
  }

  return {
    fileName: safeName,
    format: ext.slice(1) as 'csv' | 'txt' | 'pdf',
    origin: 'uploaded',
    sizeBytes: buffer.byteLength,
    chunksCount: chunks.length,
  };
}

export async function retrieveRelevantChunks(
  query: string,
  options: { topK?: number; knowledgeDir?: string } = {},
): Promise<RetrievedChunk[]> {
  const topK = options.topK ?? 4;
  const knowledgeDir = options.knowledgeDir ?? DEFAULT_KNOWLEDGE_DIR;
  const queryTokens = Array.from(new Set(tokenize(query)));
  if (queryTokens.length === 0) return [];

  const files = await collectKnowledgeFiles(knowledgeDir);
  const allChunks: KnowledgeChunk[] = [];
  for (const file of files) {
    const fileChunks = await parseFileToChunks(file.filePath, file.displayName);
    allChunks.push(...fileChunks);
  }

  if (allChunks.length === 0) return [];

  const docTokenSets = allChunks.map((chunk) => tokenize(chunk.content));
  const docFreq = new Map<string, number>();

  for (const qToken of queryTokens) {
    let df = 0;
    for (const tokens of docTokenSets) {
      const hasMatch = tokens.some(
        (t) => t === qToken || (qToken.length >= 5 && t.startsWith(qToken.slice(0, 5))),
      );
      if (hasMatch) df += 1;
    }
    docFreq.set(qToken, df);
  }

  const normalizedQuery = normalizeText(query);
  const scored: RetrievedChunk[] = [];

  for (let i = 0; i < allChunks.length; i += 1) {
    const chunk = allChunks[i];
    const tokens = docTokenSets[i];
    const normalizedContent = normalizeText(chunk.content);
    let score = 0;
    const matchedTerms: string[] = [];

    for (const qToken of queryTokens) {
      let tf = 0;
      for (const t of tokens) {
        if (t === qToken) tf += 1;
        else if (qToken.length >= 5 && t.startsWith(qToken.slice(0, 5))) tf += 0.65;
      }
      if (tf > 0) {
        const df = docFreq.get(qToken) ?? 0;
        const idf = Math.log((allChunks.length + 1) / (df + 1)) + 1;
        score += (1 + Math.log(tf)) * idf;
        matchedTerms.push(qToken);
      }
    }

    if (normalizedQuery.length >= 6 && normalizedContent.includes(normalizedQuery)) {
      score += 2.5;
    }

    if (score > 0) {
      scored.push({
        ...chunk,
        score: Number(score.toFixed(3)),
        matchedTerms,
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, topK);
}

export function buildRagContextBlock(chunks: RetrievedChunk[]): string {
  if (chunks.length === 0) {
    return 'No se encontraron fragmentos relevantes en las fuentes documentales propias.';
  }

  return chunks
    .map(
      (chunk, idx) =>
        `${idx + 1}. [Fuente: ${chunk.source} | relevancia=${chunk.score}] ${chunk.content}`,
    )
    .join('\n');
}
