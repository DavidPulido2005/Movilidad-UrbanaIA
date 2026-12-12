import {
  createPartFromFunctionResponse,
  GoogleGenAI,
  type Content,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';

export interface AIInput {
  systemPrompt: string;
  userPrompt: string;
  responseJsonSchema?: Record<string, unknown>;
  imageBase64?: string;
  imageMimeType?: string;
}

export interface ToolCallTrace {
  toolName: string;
  args: Record<string, unknown>;
  response: Record<string, unknown>;
}

export interface ToolLoopInput {
  systemPrompt: string;
  userPrompt: string;
  imageBase64?: string;
  imageMimeType?: string;
  functionDeclarations: FunctionDeclaration[];
  executeTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  maxIterations?: number;
}

export interface ToolLoopResult {
  finalText: string;
  toolCalls: ToolCallTrace[];
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  generateStructuredJson<T = Record<string, unknown>>(input: AIInput): Promise<T>;
  runWithTools?(input: ToolLoopInput): Promise<ToolLoopResult>;
}

export class AIConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIConfigurationError';
  }
}

export class AIUpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIUpstreamError';
  }
}

export class GeminiAIProvider implements AIProvider {
  readonly name = 'gemini';
  readonly model: string;
  private readonly apiKey: string;
  private client: GoogleGenAI | null = null;

  constructor(options: { apiKey: string; model?: string }) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || 'gemini-3.5-flash-lite';
  }

  private getClient(): GoogleGenAI {
    if (!this.apiKey) {
      throw new AIConfigurationError(
        'Falta GEMINI_API_KEY en el archivo .env para ejecutar análisis con Gemini API.',
      );
    }
    if (!this.client) {
      this.client = new GoogleGenAI({ apiKey: this.apiKey });
    }
    return this.client;
  }

  async generateStructuredJson<T = Record<string, unknown>>(input: AIInput): Promise<T> {
    const ai = this.getClient();
    const parts: Part[] = [{ text: input.userPrompt }];

    if (input.imageBase64 && input.imageMimeType) {
      parts.push({
        inlineData: {
          mimeType: input.imageMimeType,
          data: input.imageBase64,
        },
      });
    }

    try {
      const response = await ai.models.generateContent({
        model: this.model,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction: input.systemPrompt,
          temperature: 0.2,
          responseMimeType: 'application/json',
          ...(input.responseJsonSchema ? { responseJsonSchema: input.responseJsonSchema } : {}),
        },
      });

      const rawText = response.text?.trim();
      if (!rawText) {
        throw new AIUpstreamError('El modelo Gemini no devolvió contenido JSON.');
      }

      return JSON.parse(rawText) as T;
    } catch (error) {
      if (error instanceof AIConfigurationError || error instanceof AIUpstreamError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new AIUpstreamError(`Error al consultar Gemini API: ${message}`);
    }
  }

  async runWithTools(input: ToolLoopInput): Promise<ToolLoopResult> {
    const ai = this.getClient();
    const maxIterations = input.maxIterations ?? 4;
    const initialParts: Part[] = [{ text: input.userPrompt }];

    if (input.imageBase64 && input.imageMimeType) {
      initialParts.push({
        inlineData: {
          mimeType: input.imageMimeType,
          data: input.imageBase64,
        },
      });
    }

    const contents: Content[] = [{ role: 'user', parts: initialParts }];
    const toolCalls: ToolCallTrace[] = [];

    try {
      for (let step = 0; step < maxIterations; step += 1) {
        const response = await ai.models.generateContent({
          model: this.model,
          contents,
          config: {
            systemInstruction: input.systemPrompt,
            temperature: 0.2,
            tools: [{ functionDeclarations: input.functionDeclarations }],
          },
        });

        const calls = response.functionCalls;
        if (!calls || calls.length === 0) {
          return {
            finalText: response.text?.trim() ?? '',
            toolCalls,
          };
        }

        const modelContent = response.candidates?.[0]?.content;
        if (modelContent) {
          contents.push(modelContent);
        }

        const responseParts: Part[] = [];
        for (let idx = 0; idx < calls.length; idx += 1) {
          const call = calls[idx];
          const toolName = call.name ?? 'unknown_tool';
          const args = (call.args && typeof call.args === 'object'
            ? call.args
            : {}) as Record<string, unknown>;
          const callId = call.id ?? `call-${step}-${idx}`;

          const output = await input.executeTool(toolName, args);
          toolCalls.push({ toolName, args, response: output });
          responseParts.push(createPartFromFunctionResponse(callId, toolName, output));
        }

        contents.push({ role: 'user', parts: responseParts });
      }

      return {
        finalText: '',
        toolCalls,
      };
    } catch (error) {
      if (error instanceof AIConfigurationError || error instanceof AIUpstreamError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new AIUpstreamError(`Error ejecutando herramientas con Gemini API: ${message}`);
    }
  }
}
