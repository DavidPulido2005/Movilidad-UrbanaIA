import type { RetrievedChunk } from '../rag/retriever.ts';
import type { GeoRouteResponse, GeoSearchResponse } from '../tools/geoTool.ts';

export type CaseStatus = 'draft' | 'needs_clarification' | 'analyzed' | 'completed';

export type ValidationStatus = 'valid' | 'insufficient' | 'contradictory' | 'out_of_domain';

export type ServiceCategory =
  | 'transporte'
  | 'salud'
  | 'tramites'
  | 'accesibilidad'
  | 'comercio'
  | 'otro';

export type UrgencyLevel = 'baja' | 'media' | 'alta';

export type TextImageAlignment =
  | 'consistent'
  | 'contradictory'
  | 'unrelated'
  | 'not_applicable';

export interface MobilityProfile {
  originHint: string;
  destinationOrService: string;
  serviceCategory: ServiceCategory;
  preferredModes: string[];
  accessibilityNeeds: string[];
  constraints: string[];
  urgency: UrgencyLevel;
}

export interface VisualFindings {
  imageProvided: boolean;
  detectedElements: string[];
  urbanContext: string;
  textImageAlignment: TextImageAlignment;
  visualNotes: string;
}

export interface PreliminaryRecommendation {
  title: string;
  rationale: string;
  suggestedMode: string;
  requiresExternalVerification: boolean;
}

export interface MobilityAnalysisResult {
  validationStatus: ValidationStatus;
  needsClarification: boolean;
  issues: string[];
  clarificationQuestions: string[];
  summary: string;
  mobilityProfile: MobilityProfile;
  visualFindings: VisualFindings;
  preliminaryRecommendations: PreliminaryRecommendation[];
  nextQueriesForTools: string[];
  sourcesCited: string[];
}

export interface CaseGeoContext {
  search?: GeoSearchResponse;
  route?: GeoRouteResponse;
}

export interface ToolExecutionRecord {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  status: 'ok' | 'error' | 'pending_confirmation';
  summary: string;
  sourcesUsed: string[];
  output: unknown;
  executedAt: string;
}

export type PendingActionStatus = 'pending_confirmation' | 'executed' | 'cancelled';

export interface ItineraryPayload {
  title: string;
  origin: string;
  destination: string;
  recommendedMode: string;
  notes: string;
  sources: string[];
}

export interface PendingActionRecord {
  id: string;
  caseId: string;
  actionType: 'save_itinerary';
  status: PendingActionStatus;
  description: string;
  payload: ItineraryPayload;
  createdAt: string;
  resolvedAt?: string;
  resultId?: string;
}

export interface SavedItineraryRecord extends ItineraryPayload {
  id: string;
  caseId: string;
  actionId: string;
  savedAt: string;
}

export interface ChatMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  toolsUsed?: string[];
  sourcesCited?: string[];
  unverifiedNotes?: string[];
}

export interface MobilityRequest {
  id: string;
  description: string;
  imageName?: string;
  locationQuery?: string;
  originQuery?: string;
  destinationQuery?: string;
  createdAt: string;
}

export interface AgentTraceEntry {
  timestamp: string;
  agent: string;
  action: string;
  toolsUsed: string[];
  sourcesUsed: string[];
  summary: string;
}

export interface OrchestrationAgentDecision {
  agent: string;
  executed: boolean;
  decision: string;
  reason: string;
  toolsUsed: string[];
}

export interface OrchestrationSummary {
  flow: 'clarification_short_circuit' | 'full_multi_agent';
  executedAgents: string[];
  skippedAgents: string[];
  decisions: OrchestrationAgentDecision[];
}

export interface CaseRecord {
  id: string;
  status: CaseStatus;
  request: MobilityRequest;
  analysis?: MobilityAnalysisResult;
  ragSources?: RetrievedChunk[];
  geoContext?: CaseGeoContext;
  toolExecutions?: ToolExecutionRecord[];
  pendingActions?: PendingActionRecord[];
  savedItineraryIds?: string[];
  messages?: ChatMessageRecord[];
  orchestration?: OrchestrationSummary;
  traces: AgentTraceEntry[];
}
