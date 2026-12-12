Movilidad y Localización de Servicios Urbanos — Proyecto de IA

Proyecto modular construido con **Node.js + TypeScript** (ejecución nativa en Node.js) y una interfaz web integrada para implementar de forma incremental las 7 fases del sistema de asistencia inteligente de movilidad y servicios urbanos.

## Requisitos
- Node.js 22.18+ (probado con v26.7.0)
- `npm.cmd` (en Windows PowerShell usar `npm.cmd` si la política de scripts restringe `npm.ps1`)

## Comandos rápidos
powershell
npm.cmd install
copy .env.example .env
npm.cmd run dev

Luego abre `http://localhost:3000`.

Para verificar tipos y ejecutar pruebas:
powershell
npm.cmd run check
npm.cmd test


## Estructura del proyecto
- `docs/`: Documentación de arquitectura y alcance (Fase 1).
- `public/`: Interfaz web (HTML, CSS, JS modular) servida directamente por el backend.
- `src/config/`: Variables de entorno y configuración.
- `src/types/`: Modelos y contratos de datos del dominio.
- `src/ai/`: Adaptador de proveedor de IA (agnóstico hasta elegir modelo) y diseño de prompts (Fase 2).
- `src/rag/`: Carga de documentos (PDF/TXT/CSV) y recuperación de fragmentos (Fase 3).
- `src/tools/`: Herramientas de conocimiento propio, geolocalización externa y acciones con confirmación (Fases 3 y 4).
- `src/agents/`: Agentes especializados y orquestador con toma de decisiones (Fase 6).
- `src/memory/`: Memoria conversacional, persistencia de casos y trazabilidad (Fases 5 y 7).
- `data/knowledge/`: Fuentes de datos propias y documentos cargados.
- `data/storage/`: Almacenamiento local persistente.
- `tests/`: Pruebas automatizadas (Fase 7).

## Hoja de ruta por fases
1. **Fase 1:** Diseño y arquitectura de la solución (`docs/arquitectura.md`).
2. **Fase 2:** IA generativa, prompts y análisis multimodal (texto + imagen -> JSON estructurado + detección de ambigüedades).
3. **Fase 3:** Datos propios, carga de documentos, RAG e integración de servicio geográfico externo.
4. **Fase 4:** Herramientas invocables por agentes y acciones verificables con confirmación del usuario.
5. **Fase 5:** Chat contextual con memoria por caso.
6. **Fase 6:** Dos o más agentes especializados y orquestador con flujo condicional.
7. **Fase 7:** Persistencia completa, trazabilidad y suite de pruebas.
