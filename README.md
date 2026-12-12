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
