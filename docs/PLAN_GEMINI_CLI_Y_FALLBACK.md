# Plan: OpenRouter Free + Gemini CLI + Auto-Fallback de Límites

## Estado actual detectado (2026-12-27)
- **OpenCode (`opencode.ps1`)**: instalado. En `C:\Users\scris\.config\opencode\opencode.jsonc` hoy solo está configurado **Ollama (`qwen3.6`)** en `http://localhost:11434/v1`.
- **Gemini CLI (`gemini`)**: aún **no instalado** en el PC.
- **Mission Control**: ya es 100% agnóstico de harness — cualquier adaptador nuevo registrado en `HarnessModule` aparece solo.

---

## 1. Mejorar OpenCode con OpenRouter (`:free`)
Crear una API key gratuita en [openrouter.ai](https://openrouter.ai/) y guardarla como variable de entorno de Windows (sin meterla en archivos del repo):
```powershell
setx OPENROUTER_API_KEY "tu_api_key_aqui"
```

Luego agregar el proveedor `openrouter` a `C:\Users\scris\.config\opencode\opencode.jsonc` (junto a `ollama`), usando los modelos `:free` que estén activos en OpenRouter:
```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "ollama": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Ollama",
      "options": { "baseURL": "http://localhost:11434/v1" },
      "models": { "qwen3.6": { "name": "qwen3.6" } }
    },
    "openrouter": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "OpenRouter (Free)",
      "options": {
        "baseURL": "https://openrouter.ai/api/v1",
        "apiKey": "{env:OPENROUTER_API_KEY}"
      },
      "models": {
        "z-ai/glm-5.3:free": { "name": "GLM 5.3 (Free)" },
        "nvidia/nemotron-3-ultra-550b-a55b:free": { "name": "Nemotron 3 Ultra 550B (Free)" },
        "nvidia/nemotron-3.5-lightning:free": { "name": "Nemotron 3.5 Lightning (Free)" },
        "google/gemma-4-31b-it:free": { "name": "Gemma 4 31B (Free)" },
        "google/gemma-4-26b-a4b-it:free": { "name": "Gemma 4 26B A4B (Free)" },
        "prime-intellect/intellect-4:free": { "name": "INTELLECT-4 (Free)" }
      }
    }
  }
}
```
> Nota: los slugs `:free` en OpenRouter cambian con el tiempo; verificar en la página de modelos de OpenRouter antes de fijarlos.

---

## 2. Instalar y conectar **Gemini CLI**
### Instalación (en PowerShell)
```powershell
npm install -g @google/gemini-cli
gemini
```
Inicia sesión con tu cuenta de Google en el navegador (plan gratuito con cuota diaria generosa).

### Integración en Artag Stream Deck (`pc-server`)
- Nuevo adaptador: `apps/pc-server/src/infrastructure/adapters/out/gemini/LocalGeminiCliAdapter.ts` implementando `AgentHarnessPort`.
- Ejecuta `gemini -p "<prompt>" --output-format json` (o stream JSON) usando `execFile` con argumentos seguros (sin interpolación de shell).
- Registra el adaptador en `apps/pc-server/src/bootstrap.ts` junto a `antigravityAdapter` y `openCodeAdapter`.
- Aparecerá **automáticamente** en el selector de **Agentes IA** y en **Mission Control**.

---

## 3. Auto-Fallback cuando se acaban los límites
Objetivo: que si un harness/modelo responde error de cuota o *rate limit*, el sistema **salte solo** a la siguiente opción gratuita sin detener la tarea.

### Cadena sugerida de fallback (configurable)
1. Harness/modelo principal (ej. **Antigravity** o **OpenCode** con modelo principal)
2. **Gemini CLI** (free tier de Google)
3. **OpenCode → OpenRouter `:free`**
4. **OpenCode → Ollama local (`qwen3.6`)** (ilimitado, 100% offline)

### Base ya implementada en el repo
- `apps/pc-server/src/application/modules/agents/harnessFallback.ts`:
  - `isQuotaOrRateLimitError(message)` — detecta `429`, `RESOURCE_EXHAUSTED`, `rate limit`, `quota exceeded`, `insufficient_quota`, `credit balance`, `too many requests`.
  - `pickNextFallbackTarget(chain, failedId)` — devuelve el siguiente target disponible sin repetir el que falló.
- `apps/pc-server/tests/harness-fallback.test.ts` — pruebas unitarias.

### Siguiente paso para activarlo en vivo
- Cablear `harnessFallback.ts` dentro de `HarnessModule.ts` cuando `sendMessage` / `createConversation` devuelva un error donde `isQuotaOrRateLimitError(err)` sea `true`:
  1. Notificar en el Deck (toast + pulso amarillo en **Reloj & Luz RGB**: *"Límite alcanzado → cambiando a <fallback>"*).
  2. Reintentar el prompt una sola vez en el siguiente modelo/harness disponible de la cadena (evitar bucles infinitos).
