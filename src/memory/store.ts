import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AgentTraceEntry,
  CaseRecord,
  ChatMessageRecord,
  ItineraryPayload,
  PendingActionRecord,
  SavedItineraryRecord,
} from '../types/domain.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_STORAGE_PATH = path.resolve(
  __dirname,
  '../../data/storage/movilidad-db.json',
);

export class CaseNotFoundError extends Error {
  constructor(caseId: string) {
    super(`No se encontró el caso "${caseId}".`);
    this.name = 'CaseNotFoundError';
  }
}

export class ActionNotFoundError extends Error {
  constructor(actionId: string) {
    super(`No se encontró la acción "${actionId}".`);
    this.name = 'ActionNotFoundError';
  }
}

export class ActionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActionStateError';
  }
}

interface PersistedDatabase {
  version: 1;
  updatedAt: string;
  cases: CaseRecord[];
  actions: PendingActionRecord[];
  itineraries: SavedItineraryRecord[];
}

export interface CaseStoreOptions {
  storagePath?: string | null;
}

/**
 * Repositorio persistente de casos, historial de chat, acciones, itinerarios y trazabilidad.
 */
export class CaseStore {
  private readonly storagePath: string | null;
  private readonly cases = new Map<string, CaseRecord>();
  private readonly actions = new Map<string, PendingActionRecord>();
  private readonly itineraries = new Map<string, SavedItineraryRecord>();

  constructor(options: CaseStoreOptions = {}) {
    this.storagePath =
      options.storagePath === undefined ? DEFAULT_STORAGE_PATH : options.storagePath;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.storagePath || !fs.existsSync(this.storagePath)) {
      return;
    }

    try {
      const raw = fs.readFileSync(this.storagePath, 'utf-8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;

      for (const item of parsed.cases ?? []) {
        if (item?.id) {
          this.cases.set(item.id, item);
        }
      }
      for (const action of parsed.actions ?? []) {
        if (action?.id) {
          this.actions.set(action.id, action);
        }
      }
      for (const itin of parsed.itineraries ?? []) {
        if (itin?.id) {
          this.itineraries.set(itin.id, itin);
        }
      }
    } catch {
      // Si el archivo está corrupto o ilegible, se inicia limpio sin romper el arranque
    }
  }

  flush(): void {
    if (!this.storagePath) return;

    const dir = path.dirname(this.storagePath);
    fs.mkdirSync(dir, { recursive: true });

    const payload: PersistedDatabase = {
      version: 1,
      updatedAt: new Date().toISOString(),
      cases: Array.from(this.cases.values()),
      actions: Array.from(this.actions.values()),
      itineraries: Array.from(this.itineraries.values()),
    };

    const tempPath = `${this.storagePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tempPath, this.storagePath);
  }

  saveCase(record: CaseRecord): CaseRecord {
    record.messages = record.messages ?? [];
    this.cases.set(record.id, record);
    if (record.pendingActions) {
      for (const action of record.pendingActions) {
        this.actions.set(action.id, action);
      }
    }
    this.flush();
    return record;
  }

  appendChatMessage(caseId: string, message: ChatMessageRecord): ChatMessageRecord {
    const targetCase = this.cases.get(caseId);
    if (!targetCase) {
      throw new CaseNotFoundError(caseId);
    }
    targetCase.messages = [...(targetCase.messages ?? []), message];
    this.flush();
    return message;
  }

  getChatMessages(caseId: string): ChatMessageRecord[] {
    const targetCase = this.cases.get(caseId);
    if (!targetCase) {
      throw new CaseNotFoundError(caseId);
    }
    return targetCase.messages ?? [];
  }

  getCase(caseId: string): CaseRecord | undefined {
    return this.cases.get(caseId);
  }

  listCases(): CaseRecord[] {
    return Array.from(this.cases.values()).sort((a, b) =>
      b.request.createdAt.localeCompare(a.request.createdAt),
    );
  }

  createPendingSaveItineraryAction(params: {
    caseId: string;
    description: string;
    payload: ItineraryPayload;
  }): PendingActionRecord {
    const targetCase = this.cases.get(params.caseId);
    if (!targetCase) {
      throw new CaseNotFoundError(params.caseId);
    }

    const action: PendingActionRecord = {
      id: `act-${randomUUID().slice(0, 8)}`,
      caseId: params.caseId,
      actionType: 'save_itinerary',
      status: 'pending_confirmation',
      description: params.description,
      payload: params.payload,
      createdAt: new Date().toISOString(),
    };

    this.actions.set(action.id, action);
    targetCase.pendingActions = [...(targetCase.pendingActions ?? []), action];
    this.flush();
    return action;
  }

  getAction(actionId: string): PendingActionRecord | undefined {
    return this.actions.get(actionId);
  }

  resolveSaveItineraryAction(
    actionId: string,
    confirm: boolean,
  ): { action: PendingActionRecord; itinerary?: SavedItineraryRecord } {
    const action = this.actions.get(actionId);
    if (!action) {
      throw new ActionNotFoundError(actionId);
    }

    if (action.status !== 'pending_confirmation') {
      throw new ActionStateError(
        `La acción "${actionId}" ya fue resuelta con estado "${action.status}".`,
      );
    }

    const targetCase = this.cases.get(action.caseId);
    if (!targetCase) {
      throw new CaseNotFoundError(action.caseId);
    }

    const now = new Date().toISOString();

    if (!confirm) {
      action.status = 'cancelled';
      action.resolvedAt = now;
      const trace: AgentTraceEntry = {
        timestamp: now,
        agent: 'action-executor',
        action: 'cancel_save_itinerary',
        toolsUsed: ['save_itinerary_action'],
        sourcesUsed: action.payload.sources,
        summary: `Usuario canceló la acción ${action.id}. No se modificaron itinerarios.`,
      };
      targetCase.traces.push(trace);
      this.flush();
      return { action };
    }

    const itinerary: SavedItineraryRecord = {
      id: `itin-${randomUUID().slice(0, 8)}`,
      caseId: action.caseId,
      actionId: action.id,
      ...action.payload,
      savedAt: now,
    };

    this.itineraries.set(itinerary.id, itinerary);
    action.status = 'executed';
    action.resolvedAt = now;
    action.resultId = itinerary.id;

    targetCase.savedItineraryIds = [...(targetCase.savedItineraryIds ?? []), itinerary.id];
    targetCase.status = 'completed';
    targetCase.traces.push({
      timestamp: now,
      agent: 'action-executor',
      action: 'execute_save_itinerary',
      toolsUsed: ['save_itinerary_action'],
      sourcesUsed: itinerary.sources,
      summary: `Acción confirmada: itinerario ${itinerary.id} ("${itinerary.title}") guardado.`,
    });

    this.flush();
    return { action, itinerary };
  }

  listItineraries(caseId?: string): SavedItineraryRecord[] {
    const all = Array.from(this.itineraries.values());
    const filtered = caseId ? all.filter((item) => item.caseId === caseId) : all;
    return filtered.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }
}
