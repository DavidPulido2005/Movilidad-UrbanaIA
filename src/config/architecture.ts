export interface ArchitectureComponent {
  id: string;
  layer: string;
  status: 'implemented' | 'contract_ready' | 'skeleton';
  modules: string[];
  description: string;
}

export interface ArchitectureOverview {
  phase: string;
  title: string;
  scope: {
    inScope: string[];
    outOfScope: string[];
  };
  users: Array<{
    profile: string;
    goal: string;
  }>;
  components: ArchitectureComponent[];
}

export function getArchitectureOverview(): ArchitectureOverview {
  return {
    phase: 'Fase 7 (Completa)',
    title: 'Movilidad y localización de servicios urbanos',
    scope: {
      inScope: [
        'Análisis multimodal (texto + imagen) de necesidades de movilidad y servicios cercanos',
        'Validación de suficiencia, contradicciones y pertinencia al dominio urbano',
        'Consulta RAG de documentos propios (CSV, TXT, PDF) y mapas/rutas reales',
        'Acciones internas verificables con confirmación explícita del usuario',
        'Chat contextual, orquestación multi-agente, persistencia y trazabilidad',
      ],
      outOfScope: [
        'Despacho en tiempo real de servicios de emergencia',
        'Compra o reserva pagada de boletos de transporte',
        'Rastreo GPS continuo en segundo plano',
      ],
    },
    users: [
      {
        profile: 'Ciudadano o visitante general',
        goal: 'Encontrar rutas de desplazamiento y servicios cercanos según ubicación, horario y preferencias.',
      },
      {
        profile: 'Persona con movilidad reducida',
        goal: 'Priorizar rutas accesibles, rampas, ascensores y servicios con condiciones adaptadas.',
      },
      {
        profile: 'Operador / analista urbano',
        goal: 'Cargar documentos propios de servicios y auditar casos, itinerarios guardados y trazabilidad.',
      },
    ],
    components: [
      {
        id: 'web-ui',
        layer: 'Interfaz Web',
        status: 'implemented',
        modules: ['public/index.html', 'public/apis.html', 'public/app.js', 'public/apis.js', 'public/styles.css'],
        description: 'Asistente multimodal con chat contextual por caso y página separada de catálogo de APIs.',
      },
      {
        id: 'backend',
        layer: 'Backend',
        status: 'implemented',
        modules: ['src/server.ts', 'src/config/env.ts', 'src/config/architecture.ts', 'src/config/apiCatalog.ts', 'src/types/domain.ts'],
        description: 'API REST en Express + TypeScript con análisis, RAG, geo, herramientas, acciones confirmadas, chat y catálogo.',
      },
      {
        id: 'ai-model',
        layer: 'Modelo de IA',
        status: 'implemented',
        modules: ['src/ai/provider.ts', 'src/ai/prompts.ts', 'src/ai/analyzer.ts', 'src/ai/chat.ts'],
        description: 'Gemini API multimodal, selección de herramientas, JSON validado y chat contextual anclado a evidencia.',
      },
      {
        id: 'knowledge-sources',
        layer: 'Fuentes de conocimiento',
        status: 'implemented',
        modules: [
          'data/knowledge/servicios_urbanos_base.csv',
          'data/knowledge/guia_movilidad_accesibilidad.txt',
          'src/rag/retriever.ts',
        ],
        description: 'Datos propios, carga de documentos PDF/TXT/CSV y recuperación RAG TF-IDF con citación de fuentes.',
      },
      {
        id: 'tools',
        layer: 'Herramientas',
        status: 'implemented',
        modules: [
          'src/tools/registry.ts',
          'src/tools/knowledgeTool.ts',
          'src/tools/geoTool.ts',
          'src/tools/actionTool.ts',
        ],
        description: 'Registro de herramientas seleccionables por el modelo (RAG, OSM y acción interna verificable con confirmación).',
      },
      {
        id: 'agents',
        layer: 'Agentes',
        status: 'implemented',
        modules: ['src/agents/mobilityAgent.ts', 'src/agents/geoServicesAgent.ts'],
        description: 'Dos agentes especializados (Triaje Multimodal y Servicios/RAG/Geo) con decisiones propias.',
      },
      {
        id: 'orchestrator',
        layer: 'Orquestador',
        status: 'implemented',
        modules: ['src/agents/orchestrator.ts'],
        description: 'Orquestador condicional que coordina orden, bifurcación por triaje, intercambio y síntesis.',
      },
      {
        id: 'storage',
        layer: 'Almacenamiento',
        status: 'implemented',
        modules: ['src/memory/store.ts', 'data/storage/movilidad-db.json'],
        description: 'Persistencia atómica en disco (JSON) de casos, análisis, chats, acciones, itinerarios y trazabilidad tras reinicio.',
      },
    ],
  };
}
