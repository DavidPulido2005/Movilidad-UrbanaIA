export interface PromptDesignSpec {
  id: string;
  instructions: string;
  context: string;
  constraints: string[];
  outputFormatDescription: string;
  responseJsonSchema: Record<string, unknown>;
}

export const MOBILITY_ANALYSIS_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    validationStatus: {
      type: 'string',
      enum: ['valid', 'insufficient', 'contradictory', 'out_of_domain'],
      description:
        'Estado de validación de la entrada combinada (texto e imagen): valid si es suficiente y coherente; insufficient si faltan datos críticos; contradictory si hay contradicciones internas o entre texto e imagen; out_of_domain si no trata sobre movilidad o servicios urbanos.',
    },
    needsClarification: {
      type: 'boolean',
      description: 'true cuando validationStatus es insufficient, contradictory o out_of_domain.',
    },
    issues: {
      type: 'array',
      items: { type: 'string' },
      description: 'Lista puntual de vacíos de información, contradicciones o desvíos de dominio.',
    },
    clarificationQuestions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Preguntas claras y concretas al usuario para resolver las dudas detectadas.',
    },
    summary: {
      type: 'string',
      description: 'Resumen breve en español de la necesidad de movilidad o del problema detectado.',
    },
    mobilityProfile: {
      type: 'object',
      properties: {
        originHint: {
          type: 'string',
          description: 'Referencia de ubicación u origen mencionada o inferida de la imagen; cadena vacía si no existe.',
        },
        destinationOrService: {
          type: 'string',
          description: 'Destino o servicio urbano buscado; cadena vacía si no se especificó.',
        },
        serviceCategory: {
          type: 'string',
          enum: ['transporte', 'salud', 'tramites', 'accesibilidad', 'comercio', 'otro'],
        },
        preferredModes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Modos de desplazamiento mencionados o recomendables (a_pie, transporte_publico, bicicleta, vehiculo, accesible).',
        },
        accessibilityNeeds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Necesidades de accesibilidad detectadas en texto o imagen (rampa, ascensor, silla de ruedas, coche de bebé, etc.).',
        },
        constraints: {
          type: 'array',
          items: { type: 'string' },
          description: 'Restricciones de tiempo, presupuesto, clima, cierres viales o estado físico.',
        },
        urgency: {
          type: 'string',
          enum: ['baja', 'media', 'alta'],
        },
      },
      required: [
        'originHint',
        'destinationOrService',
        'serviceCategory',
        'preferredModes',
        'accessibilityNeeds',
        'constraints',
        'urgency',
      ],
    },
    visualFindings: {
      type: 'object',
      properties: {
        imageProvided: { type: 'boolean' },
        detectedElements: {
          type: 'array',
          items: { type: 'string' },
          description: 'Elementos visibles relevantes (señales, paraderos, rampas, escaleras, mapas, avisos, calles).',
        },
        urbanContext: {
          type: 'string',
          description: 'Interpretación del entorno urbano mostrado en la imagen; cadena vacía si no hay imagen.',
        },
        textImageAlignment: {
          type: 'string',
          enum: ['consistent', 'contradictory', 'unrelated', 'not_applicable'],
        },
        visualNotes: {
          type: 'string',
          description: 'Observaciones adicionales de la imagen útiles para decidir ruta o servicio.',
        },
      },
      required: [
        'imageProvided',
        'detectedElements',
        'urbanContext',
        'textImageAlignment',
        'visualNotes',
      ],
    },
    preliminaryRecommendations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          rationale: { type: 'string' },
          suggestedMode: { type: 'string' },
          requiresExternalVerification: { type: 'boolean' },
        },
        required: ['title', 'rationale', 'suggestedMode', 'requiresExternalVerification'],
      },
      description: 'Alternativas preliminares de desplazamiento o búsqueda; vacío si la entrada es out_of_domain o insuficiente sin base.',
    },
    nextQueriesForTools: {
      type: 'array',
      items: { type: 'string' },
      description: 'Consultas concretas sugeridas para buscar en documentos propios o mapas en fases posteriores.',
    },
    sourcesCited: {
      type: 'array',
      items: { type: 'string' },
      description: 'Nombres exactos de las fuentes documentales propias o servicios geográficos utilizados para fundamentar la respuesta.',
    },
  },
  required: [
    'validationStatus',
    'needsClarification',
    'issues',
    'clarificationQuestions',
    'summary',
    'mobilityProfile',
    'visualFindings',
    'preliminaryRecommendations',
    'nextQueriesForTools',
    'sourcesCited',
  ],
};

export const MOBILITY_PROMPT_SPEC: PromptDesignSpec = {
  id: 'mobility-multimodal-v1',
  instructions: [
    'Eres un analizador experto en movilidad urbana y localización de servicios urbanos.',
    'Tu tarea es evaluar conjuntamente la descripción textual del usuario y, si existe, la imagen adjunta.',
    'Debes extraer las necesidades de desplazamiento, restricciones y contexto visual, o detectar si la entrada requiere aclaraciones antes de recomendar.',
  ].join(' '),
  context: [
    'Dominio: movilidad urbana y acceso a servicios en ciudad (transporte público, caminabilidad, bicicleta, rutas accesibles, centros de salud, trámites municipales, paraderos, señalización y barreras arquitectónicas).',
    'Usuarios posibles: ciudadanos, visitantes, personas con movilidad reducida y operadores urbanos.',
    'En el análisis debes apoyarte en las fuentes documentales propias recuperadas por RAG y en los datos geográficos reales cuando estén presentes en el contexto.',
  ].join(' '),
  constraints: [
    'Responde exclusivamente en formato JSON válido ajustado al esquema definido, en español.',
    'No inventes direcciones exactas, números de línea, tarifas, tiempos reales de viaje ni horarios que no aparezcan en el texto, la imagen, los fragmentos RAG o los datos geográficos entregados.',
    'Cuando uses datos de fragmentos RAG o de geolocalización, cita exactamente su fuente en sourcesCited.',
    'Clasifica validationStatus como "out_of_domain" si ni el texto ni la imagen tienen relación con movilidad, transporte, rutas o servicios urbanos.',
    'Clasifica validationStatus como "contradictory" si el texto se contradice consigo mismo (ej. pedir ir caminando 300 km en 10 minutos, o requerir accesibilidad en silla de ruedas y a la vez exigir subir escaleras o usar motocicleta sin adaptación) o si la imagen contradice directamente lo afirmado en el texto.',
    'Clasifica validationStatus como "insufficient" si falta el punto de origen/ubicación actual cuando el usuario solicita un desplazamiento, ruta o servicios cercanos (por ejemplo, si indicó destino pero no hay origen en el texto libre, ni en "Origen indicado en formulario/mapa", ni en "Lugar indicado en formulario/mapa", ni identificable en la imagen).',
    'También clasifica validationStatus como "insufficient" si falta el destino o servicio requerido, o si el texto es demasiado vago para recomendar.',
    'Si el usuario indicó origen, destino o lugar en los campos estructurados del formulario/mapa aunque no los haya repetido en el texto libre, considéralos parte válida de la solicitud.',
    'Siempre que validationStatus sea distinto de "valid", establece needsClarification en true, detalla los motivos en issues y formula preguntas concretas en clarificationQuestions.',
    'Si se adjunta una imagen, establece visualFindings.imageProvided en true y evalúa textImageAlignment ("consistent", "contradictory" o "unrelated"). Si no hay imagen, usa imageProvided en false y textImageAlignment en "not_applicable".',
  ],
  outputFormatDescription:
    'Objeto JSON estricto con validationStatus, needsClarification, issues, clarificationQuestions, summary, mobilityProfile, visualFindings, preliminaryRecommendations, nextQueriesForTools y sourcesCited.',
  responseJsonSchema: MOBILITY_ANALYSIS_JSON_SCHEMA,
};

export interface BuiltPromptPayload {
  systemPrompt: string;
  userPrompt: string;
  responseJsonSchema: Record<string, unknown>;
}

export function buildMobilityPromptPayload(params: {
  description: string;
  hasImage: boolean;
  imageName?: string;
  originQuery?: string;
  destinationQuery?: string;
  locationQuery?: string;
  routeProfile?: string;
  ragContext?: string;
  geoContextSummary?: string;
  toolResultsSummary?: string;
}): BuiltPromptPayload {
  const constraintsBlock = MOBILITY_PROMPT_SPEC.constraints
    .map((item, idx) => `${idx + 1}. ${item}`)
    .join('\n');

  const systemPrompt = [
    `[INSTRUCCIONES]\n${MOBILITY_PROMPT_SPEC.instructions}`,
    `[CONTEXTO]\n${MOBILITY_PROMPT_SPEC.context}`,
    `[RESTRICCIONES]\n${constraintsBlock}`,
    `[FORMATO DE RESPUESTA]\n${MOBILITY_PROMPT_SPEC.outputFormatDescription}`,
  ].join('\n\n');

  const imageContextLine = params.hasImage
    ? `Imagen adjunta: Sí (${params.imageName ?? 'archivo sin nombre'}). Analiza su contenido visual junto con el texto.`
    : 'Imagen adjunta: No.';

  const structuredLocations = [
    params.originQuery ? `Origen indicado en formulario/mapa: ${params.originQuery}` : '',
    params.destinationQuery ? `Destino indicado en formulario/mapa: ${params.destinationQuery}` : '',
    params.locationQuery ? `Lugar indicado en formulario/mapa: ${params.locationQuery}` : '',
    params.routeProfile ? `Modo de ruta seleccionado: ${params.routeProfile}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const sections = [
    'Analiza el siguiente caso de movilidad y localización de servicios urbanos:',
    `Descripción del usuario: """${params.description.trim()}"""`,
    structuredLocations,
    imageContextLine,
  ].filter(Boolean);

  if (params.ragContext) {
    sections.push(`[FUENTES DOCUMENTALES PROPIAS (RAG)]\n${params.ragContext}`);
  }

  if (params.geoContextSummary) {
    sections.push(`[DATOS GEOGRÁFICOS EXTERNOS (OpenStreetMap)]\n${params.geoContextSummary}`);
  }

  if (params.toolResultsSummary) {
    sections.push(`[RESULTADOS DE HERRAMIENTAS EJECUTADAS]\n${params.toolResultsSummary}`);
  }

  const userPrompt = sections.join('\n\n');

  return {
    systemPrompt,
    userPrompt,
    responseJsonSchema: MOBILITY_PROMPT_SPEC.responseJsonSchema,
  };
}
