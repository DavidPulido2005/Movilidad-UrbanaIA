import type { CaseStore } from '../memory/store.ts';
import type {
  ItineraryPayload,
  PendingActionRecord,
  SavedItineraryRecord,
} from '../types/domain.ts';

export interface SaveItineraryRequest {
  caseId: string;
  confirmed: boolean;
  actionId?: string;
  payload?: ItineraryPayload;
}

export interface SaveItineraryActionResult {
  executed: boolean;
  requiresConfirmation: boolean;
  status: 'pending_confirmation' | 'executed' | 'cancelled';
  message: string;
  action: PendingActionRecord;
  itinerary?: SavedItineraryRecord;
}

/**
 * Acción interna verificable con confirmación obligatoria del usuario.
 * - Si confirmed !== true y no hay actionId, crea una solicitud pendiente sin modificar registros.
 * - Si se provee actionId con confirmed = true/false, ejecuta o cancela efectivamente la acción.
 */
export function executeSaveItineraryAction(
  store: CaseStore,
  req: SaveItineraryRequest,
): SaveItineraryActionResult {
  if (req.actionId) {
    const resolved = store.resolveSaveItineraryAction(req.actionId, req.confirmed);
    if (resolved.itinerary) {
      return {
        executed: true,
        requiresConfirmation: false,
        status: 'executed',
        message: `Itinerario "${resolved.itinerary.title}" guardado con ID ${resolved.itinerary.id}.`,
        action: resolved.action,
        itinerary: resolved.itinerary,
      };
    }

    return {
      executed: false,
      requiresConfirmation: false,
      status: 'cancelled',
      message: `La acción ${resolved.action.id} fue cancelada por el usuario.`,
      action: resolved.action,
    };
  }

  if (!req.payload) {
    throw new Error('Se requiere payload del itinerario para preparar la acción.');
  }

  const pendingAction = store.createPendingSaveItineraryAction({
    caseId: req.caseId,
    description: `Guardar itinerario "${req.payload.title}" (${req.payload.recommendedMode})`,
    payload: req.payload,
  });

  return {
    executed: false,
    requiresConfirmation: true,
    status: 'pending_confirmation',
    message:
      'Acción preparada y pendiente de confirmación del usuario. Confirma para guardar efectivamente el itinerario.',
    action: pendingAction,
  };
}

export async function saveItineraryAction(
  caseId: string,
  confirmed: boolean,
  store?: CaseStore,
  payload?: ItineraryPayload,
): Promise<{ executed: boolean; message: string }> {
  if (!store) {
    return {
      executed: false,
      message: 'Se requiere un CaseStore activo para ejecutar esta acción.',
    };
  }
  const result = executeSaveItineraryAction(store, { caseId, confirmed, payload });
  return { executed: result.executed, message: result.message };
}
