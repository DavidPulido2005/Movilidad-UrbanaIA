# Movilidad y Localización de Servicios Urbanos — IA

Asistente web inteligente basado en IA generativa, ingeniería de prompts y análisis multimodal (texto e imagen) para analizar necesidades de desplazamiento urbano y recomendar rutas o servicios cercanos. Combina fuentes documentales propias (RAG sobre CSV, TXT y PDF), mapas reales de OpenStreetMap, orquestación multi-agente, chat contextual y acciones verificables con confirmación del usuario.

---

## Requisitos previos

- **Node.js:** v22.18 o superior (probado en **v26.7.0** con ejecución nativa de TypeScript).
- **Gestor de paquetes:** `npm` (en Windows PowerShell usar `npm.cmd` si la política de ejecución restringe scripts `.ps1`).
- **Git:** para clonar el repositorio.
- **Base de datos:** no requiere motor externo; la persistencia se realiza de forma local en `data/storage/movilidad-db.json`.
- **Servicios externos:**
  - **Google Gemini API** (requiere API key gratuita o de pago desde [Google AI Studio](https://aistudio.google.com/apikey), modelo por defecto `gemini-3.5-flash-lite`).
  - **OpenStreetMap (Nominatim + OSRM)** e **`ipwho.is`**: servicios públicos HTTP utilizados para geocodificación, rutas y respaldo aproximado por IP (no requieren API key).

---

## Instalación

```powershell
git clone <URL_DEL_REPOSITORIO_GITHUB>
cd movilidad-urbana-ia
npm.cmd install
copy .env.example .env
```

*(En Linux/macOS sustituye `npm.cmd` por `npm` y `copy` por `cp`.)*

---

## Uso

1. Edita el archivo `.env` y agrega tu clave de Gemini en `GEMINI_API_KEY`.
2. Inicia el servidor en modo desarrollo:

```powershell
npm.cmd run dev
```

3. Abre en tu navegador:
   - **Asistente principal:** `http://localhost:3000`
   - **Catálogo vivo de APIs:** `http://localhost:3000/apis.html`

### Ejemplo de uso y resultado esperado

- **Entrada:**
  - **Descripción:** *"Estoy en silla de ruedas y necesito ir a un centro de salud con atención 24 horas y rampa, evitando escaleras."*
  - **Origen real:** fija un pin en el mapa interactivo (o escribe *"Estación Central"*).
  - **Destino real:** *"Hospital General Metropolitano"*.
  - *(Opcional)* Adjunta una fotografía de la calle, paradero o señalización.
- **Resultado esperado:**
  - El **Agente 1 (`mobility-triage-agent`)** valida la coherencia de texto e imagen y aprueba el flujo (`validationStatus: "valid"`).
  - El **Agente 2 (`geo-services-agent`)** recupera fragmentos de [servicios_urbanos_base.csv](data/knowledge/servicios_urbanos_base.csv) y [guia_movilidad_accesibilidad.txt](data/knowledge/guia_movilidad_accesibilidad.txt) mediante RAG y consulta OpenStreetMap.
  - Se muestra un **resumen estructurado en JSON**, las **fuentes citadas**, el **itinerario propuesto pendiente de confirmación** (que solo se guarda en `data/storage/movilidad-db.json` al presionar **Confirmar y guardar itinerario**), la **trazabilidad** y el **chat contextual** para preguntas posteriores.
  - Si envías una entrada incompleta (por ejemplo, *"Quiero ir al hospital"* sin indicar origen), el sistema responde con `validationStatus: "insufficient"`, omite al Agente 2 y solicita aclaraciones.

### Verificación de tipos y pruebas

```powershell
npm.cmd run check
npm.cmd test
```

---

## Configuración

En el repositorio de GitHub están incluidos todos los archivos necesarios para configurar el entorno de forma segura (como `.env.example`, `tsconfig.json`, `package.json` y los datos semilla en `data/knowledge/`), **sin incluir claves reales**.

Antes de ejecutar la aplicación, copia `.env.example` a `.env` (archivo ignorado por Git en `.gitignore`) y define las siguientes variables:

| Variable | Descripción | Valor por defecto / ejemplo |
|---|---|---|
| `PORT` | Puerto HTTP donde se sirven la API y la interfaz web | `3000` |
| `AI_PROVIDER` | Proveedor de IA generativa y multimodal | `gemini` |
| `GEMINI_API_KEY` | Tu clave personal de Google AI Studio (obligatoria para inferencia en vivo) | *(vacío en `.env.example`)* |
| `AI_MODEL` | Modelo de Gemini utilizado | `gemini-3.5-flash-lite` |
| `GEO_PROVIDER` | Proveedor de mapas y geocodificación | `nominatim` |
| `GEO_API_KEY` | Opcional, reservada si se cambia a proveedor con clave | *(vacío)* |
| `GEO_USER_AGENT` | Identificador requerido por las políticas de uso de OpenStreetMap Nominatim | `movilidad-urbana-ia/0.1` |

---

## Caso elegido: Movilidad y localización de servicios urbanos

El proyecto resuelve el análisis de necesidades de desplazamiento y acceso a servicios urbanos (transporte, salud, trámites municipales, accesibilidad y comercio) integrando **3 tipos de IA**:

1. **IA Generativa:** produce resúmenes, recomendaciones accionables, respuestas en chat contextual y preguntas de aclaración basadas en evidencia real (RAG + mapas), evitando inventar datos no verificados.
2. **Ingeniería de Prompts:** separa explícitamente **instrucciones**, **contexto**, **restricciones** y **esquema JSON estricto** (`MOBILITY_PROMPT_SPEC` y `CHAT_RESPONSE_JSON_SCHEMA` en `src/ai/prompts.ts` y `src/ai/chat.ts`) para detectar entradas insuficientes, contradictorias o fuera de dominio.
3. **Análisis Multimodal:** procesa conjuntamente texto libre, ubicaciones del mapa/formulario e imágenes adjuntas (`JPEG`, `PNG`, `WEBP`, `GIF` de calles, paraderos, señales o rampas) evaluando la coherencia entre texto e imagen (`visualFindings`).

**Usuarios objetivo:** ciudadanos o visitantes generales, personas con movilidad reducida (priorización de rampas, ascensores y rutas accesibles) y operadores o analistas urbanos (carga de documentos propios y auditoría de trazabilidad).

---

## Tecnología utilizada

| Capa | Tecnología / Librería | Rol en el proyecto |
|---|---|---|
| **Runtime y Lenguaje** | Node.js (v26.7.0) + TypeScript nativo | Ejecución directa de `.ts` sin compilación compleja y verificación estática con `tsc --noEmit`. |
| **Backend Web** | Express (`express`) + `dotenv` | Servidor único que expone la API REST (`/api/*`) y sirve la interfaz estática (`public/`) sin problemas de CORS. |
| **Modelo de IA** | `@google/genai` (`gemini-3.5-flash-lite`) | Inferencia multimodal, salidas JSON estructuradas (`responseJsonSchema`) y selección dinámica de herramientas (*function calling*). |
| **RAG y Documentos** | `unpdf` + algoritmo TF-IDF propio (`src/rag/retriever.ts`) | Lectura de archivos `.pdf`, `.txt` y `.csv`, segmentación en fragmentos y citación exacta de fuentes. |
| **Mapas y Geolocalización** | Leaflet (`1.9.4`) + OpenStreetMap (Nominatim / OSRM) + `ipwho.is` | Mapa interactivo para *pinpoint* de inicio, geocodificación directa/inversa, cálculo de rutas (a pie, transporte público, bicicleta, vehículo), fallback Haversine y respaldo por IP pública. |
| **Persistencia** | Archivo JSON atómico (`data/storage/movilidad-db.json`) | Almacenamiento local sin motor externo para recuperar casos, análisis, chats, acciones, itinerarios y trazas tras reiniciar. |
| **Pruebas** | `node:test` + `node:assert/strict` | Suite automatizada de 25 pruebas que validan todas las fases con *stubs* deterministas. |

---

## Arquitectura del sistema

El proyecto implementa una arquitectura **monolítica modular de 8 capas** (documentada en detalle en [docs/arquitectura.md](docs/arquitectura.md)):

```mermaid
flowchart TD
    UI["Interfaz Web (public/index.html, apis.html, app.js)"] -->|"HTTP / JSON"| API["Backend Express (src/server.ts)"]
    API --> ORCH["Orquestador (src/agents/orchestrator.ts)"]

    ORCH -->|"1. Triaje multimodal"| AG1["Agente 1: mobility-triage-agent"]
    AG1 -->|"Si falta info / contradicción"| CLARIFY["Corta flujo y pide aclaraciones"]
    AG1 -->|"Si es válido"| AG2["Agente 2: geo-services-agent"]

    AG2 --> RAG["Fuentes y RAG (src/rag/retriever.ts, data/knowledge/)"]
    AG2 --> GEO["Mapas (src/tools/geoTool.ts -> Nominatim / OSRM / ipwho.is)"]
    AG2 --> TOOLS["Registro de herramientas (src/tools/registry.ts)"]

    ORCH -->|"Síntesis, chat y acciones"| STORE["Almacenamiento (src/memory/store.ts -> movilidad-db.json)"]
```

- **Orquestador (`src/agents/orchestrator.ts`):** coordina el flujo condicional (`clarification_short_circuit` vs `full_multi_agent`), transfiere el `MobilityRoutingPlan` entre agentes y consolida la síntesis final y las trazas.
- **Agente 1 (`mobility-triage-agent`, `src/agents/mobilityAgent.ts`):** evalúa texto, imagen y campos del mapa/formulario; valida que exista punto de origen para desplazamientos y decide si el caso pasa al Agente 2.
- **Agente 2 (`geo-services-agent`, `src/agents/geoServicesAgent.ts`):** consulta documentos propios (ampliando términos de accesibilidad/urgencia cuando aplica), consulta OpenStreetMap, permite al modelo invocar herramientas dinámicamente y degrada con gracia a fuentes locales RAG si falla el servicio de mapas externo.

---

## Herramientas y acciones

El modelo y los agentes disponen de 4 herramientas registradas en `src/tools/registry.ts` (expuestas también en `GET /api/tools` y documentadas en vivo en `http://localhost:3000/apis.html`):

1. **`query_local_knowledge` (`src/tools/knowledgeTool.ts`):** consulta los datos propios y documentos cargados (`.csv`, `.txt`, `.pdf`) mediante RAG devolviendo fragmentos y fuentes.
2. **`search_urban_location` (`src/tools/geoTool.ts`):** consulta OpenStreetMap Nominatim para obtener coordenadas y enlaces reales de lugares o servicios urbanos.
3. **`calculate_urban_route` (`src/tools/geoTool.ts`):** calcula distancia y duración estimada entre origen y destino para los modos `foot`, `transit`, `cycling` y `driving` usando OSRM con respaldo geodésico Haversine.
4. **`propose_save_itinerary` (`src/tools/actionTool.ts`):** acción interna verificable para guardar una recomendación o recorrido en el registro del caso. **Nunca modifica registros automáticamente:** crea una solicitud en estado `pending_confirmation` que solo se ejecuta tras la confirmación explícita del usuario (`POST /api/actions/:actionId/confirm`).
