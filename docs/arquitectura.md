# Fase 1 — Diseño y Arquitectura de la Solución

> **Nota de trazabilidad:** Este documento describe el diseño funcional completo del sistema y **representa explícitamente la arquitectura realmente implementada en el repositorio en cada etapa**, diferenciando los módulos ya operativos de los esqueletos preparados para las Fases 2 a 7.

---

## 1. Alcance de la solución

### 1.1 Propósito
Diseñar e implementar un asistente web inteligente para **movilidad urbana y localización de servicios** capaz de:
1. Interpretar necesidades de desplazamiento o búsqueda de servicios urbanos descritas mediante **texto libre** e **imagen adjunta** (por ejemplo: fotografía de una señal de tránsito, estación, intersección, mapa impreso, aviso de cierre vial o entorno peatonal).
2. Validar si la información proporcionada es suficiente, coherente y perteneciente al dominio urbano, solicitando aclaraciones cuando falten datos o existan contradicciones.
3. Combinar **datos propios y documentos cargados** (CSV, TXT, PDF) mediante recuperación aumentada (**RAG**) con **servicios geográficos externos reales** (geocodificación, puntos de interés, distancias y rutas).
4. Coordinar **agentes especializados** mediante un **orquestador** con lógica de decisión, uso de herramientas y ejecución de acciones verificables con confirmación del usuario.
5. Mantener **chat contextual**, **persistencia tras reinicio** y **trazabilidad** completa de agentes, herramientas y fuentes empleadas.

### 1.2 Dentro del alcance
- Análisis de origen/destino, modo de desplazamiento (a pie, transporte público, bicicleta, vehículo o accesible) y restricciones (horario, presupuesto, movilidad reducida, urgencia).
- Recomendación de rutas, distancias aproximadas y servicios urbanos cercanos (transporte, salud, trámites municipales, espacios públicos, puntos de atención).
- Carga y consulta de documentos normativos, guías de movilidad o directorios locales propios.
- Registro y consulta de casos, itinerarios guardados y conversaciones asociadas.

### 1.3 Fuera del alcance
- Despacho en tiempo real de servicios de emergencia (ambulancias, policía, bomberos).
- Compra, reserva o pago electrónico de boletos o viajes.
- Rastreo GPS continuo en segundo plano o telemetría vehicular en vivo.
- Predicción propietaria de tráfico en tiempo real con sensores privados.

---

## 2. Usuarios objetivo y casos de uso

| Perfil de usuario | Necesidad principal | Cómo usa el sistema |
|---|---|---|
| **Ciudadano / visitante general** | Llegar a un destino o encontrar un servicio cercano (salud, trámites, estación) | Describe su ubicación/necesidad y opcionalmente sube una foto de referencia; recibe opciones de desplazamiento y servicios ordenadas por viabilidad. |
| **Persona con movilidad reducida o requerimientos de accesibilidad** | Identificar rutas y servicios con rampas, ascensores, menor distancia o transbordos accesibles | Indica su condición de movilidad (o adjunta foto de una barrera/acceso); el sistema prioriza fuentes propias de accesibilidad y rutas adaptadas. |
| **Operador / analista de servicios urbanos** | Mantener información local actualizada y auditar recomendaciones | Carga documentos (CSV/TXT/PDF) con horarios, rutas o directorios propios, guarda itinerarios validados y revisa la trazabilidad de agentes y fuentes. |

---

## 3. Funcionalidades por fase

- **Fase 1 (Actual):** Definición de alcance, usuarios, funcionalidades y arquitectura viva expuesta en documentación, API (`GET /api/architecture`) e interfaz web.
- **Fase 2:** Captura de texto + imagen, prompts estructurados (instrucciones, contexto, restricciones, esquema), salida JSON tipada y detección de entradas insuficientes, contradictorias o fuera de dominio.
- **Fase 3:** Gestión de documentos propios (PDF, TXT, CSV), pipeline RAG con citación de fragmentos/fuentes e integración con proveedor geográfico real (OpenStreetMap/Nominatim y/o OpenRouteService).
- **Fase 4:** Catálogo de herramientas invocables (`knowledgeTool`, `geoTool`, `actionTool`) y ejecución verificable de acciones internas (p. ej. guardar itinerario/recomendación) con confirmación explícita del usuario.
- **Fase 5:** Chat contextual por caso apoyado en historial, datos del caso y resultados de herramientas sin inventar hechos no verificados.
- **Fase 6:** Dos agentes especializados (`mobility-agent` y `geo-services-agent`) gobernados por un `orchestrator` con flujo condicional e intercambio estructurado de estado.
- **Fase 7:** Persistencia en disco tras reinicio, registro de trazabilidad por ejecución y suite de pruebas automatizadas (casos válidos, ambiguos/contradictorios y fallos de red/API externa).

---

## 4. Arquitectura realmente implementada

### 4.1 Diagrama de componentes (arquitectura actual y rutas de integración)

```mermaid
flowchart TD
    UI["Interfaz Web (public/index.html, app.js, styles.css)"] -->|"HTTP / JSON"| API["Backend Express (src/server.ts)"]

    API -->|"Estado y rutas"| CFG["Configuración (src/config/env.ts)"]
    API -->|"Fase 6 (esqueleto actual)"| ORCH["Orquestador (src/agents/orchestrator.ts)"]

    ORCH -->|"Coordina"| AG1["Agente Movilidad (src/agents/mobilityAgent.ts)"]
    ORCH -->|"Coordina"| AG2["Agente Geo-Servicios (src/agents/geoServicesAgent.ts)"]

    AG1 -->|"Fase 2 (interfaz lista)"| AI["Modelo de IA (src/ai/provider.ts, prompts.ts)"]
    AG2 -->|"Fase 3-4 (esqueleto)"| TOOLS["Herramientas (src/tools/*.ts)"]

    TOOLS -->|"Consulta local"| RAG["Fuentes y RAG (src/rag/retriever.ts, data/knowledge/)"]
    TOOLS -->|"Consulta externa"| GEO["Servicio Geográfico (geoTool.ts -> Nominatim/ORS)"]
    TOOLS -->|"Acción confirmada"| STORE["Almacenamiento (src/memory/store.ts, data/storage/)"]
    ORCH -->|"Casos, chat y trazas"| STORE
```

### 4.2 Inventario real de componentes implementados (Estado Fase 1)

| Componente exigido | Archivos reales en el repo | Estado actual | Qué hace hoy |
|---|---|---|---|
| **Interfaz Web** | `public/index.html`, `public/apis.html`, `public/app.js`, `public/apis.js` | **Implementado (Fases 1-5)** | Asistente multimodal, RAG, mapas, confirmación de acciones, chat contextual por caso y página separada de APIs. |
| **Backend** | `src/server.ts`, `src/config/apiCatalog.ts`, `src/config/architecture.ts`, `src/types/domain.ts` | **Implementado (Fases 1-5)** | Servidor Express con análisis, RAG, geo, acciones confirmadas, `/api/cases/:id/chat` y `/api/endpoints`. |
| **Modelo de IA** | `src/ai/provider.ts`, `src/ai/prompts.ts`, `src/ai/analyzer.ts`, `src/ai/chat.ts` | **Implementado (Fases 2-5)** | `GeminiAIProvider` con selección de herramientas, multimodalidad, JSON validado y chat contextual con memoria. |
| **Fuentes de conocimiento** | `data/knowledge/*.csv`, `*.txt`, `uploads/`, `src/rag/retriever.ts` | **Implementado (Fase 3)** | Datos propios, ingesta de PDF (`unpdf`), TXT y CSV, segmentación y recuperación RAG con citación de fuentes. |
| **Herramientas** | `src/tools/registry.ts`, `knowledgeTool.ts`, `geoTool.ts`, `actionTool.ts` | **Implementado (Fase 4)** | Catálogo de herramientas invocables por Gemini/agentes (RAG, Nominatim/OSRM y acción `save_itinerary` con confirmación obligatoria). |
| **Agentes** | `src/agents/mobilityAgent.ts`, `src/agents/geoServicesAgent.ts` | **Implementado (Fase 6)** | `mobility-triage-agent` (validación y plan de enrutamiento) y `geo-services-agent` (RAG, OSM, herramientas y fallback). |
| **Orquestador** | `src/agents/orchestrator.ts` | **Implementado (Fase 6)** | `orchestrateCase` gobierna bifurcación condicional, transferencia de estado y consolidación final. |
| **Almacenamiento** | `src/memory/store.ts`, `data/storage/movilidad-db.json` | **Implementado (Fase 7)** | Persistencia atómica en disco de casos, análisis, chats, acciones, itinerarios y trazabilidad tras reinicio. |

### 4.3 Contratos principales definidos en `src/types/domain.ts`
- `MobilityRequest`: `{ id, description, imageName?, createdAt }`
- `AgentTraceEntry`: `{ timestamp, agent, action, toolsUsed, sourcesUsed, summary }`
- `CaseRecord`: `{ id, status, request, analysis?, traces }`

---

## 5. Decisiones técnicas clave
1. **Monolito modular en Node.js + TypeScript nativo:** Reduce fricción operativa (un solo proceso sirve API y UI en `http://localhost:3000`, sin problemas de CORS ni compilaciones complejas).
2. **Capa `AIProvider` desacoplada:** Permite elegir e intercambiar el proveedor de IA (Gemini, OpenAI u otro) en Fase 2 sin alterar el resto del sistema.
3. **Separación estricta de responsabilidades:** Aunque las fases se construyen incrementalmente, los límites entre UI, backend, orquestador, agentes, herramientas, RAG y almacenamiento ya están aislados por módulo.
