/// <reference types="astro/client" />

type D1Database = import("@cloudflare/workers-types").D1Database;
type KVNamespace = import("@cloudflare/workers-types").KVNamespace;
type R2Bucket = import("@cloudflare/workers-types").R2Bucket;

type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

interface Env {
  DB: D1Database;
  KV: KVNamespace;
  R2?: R2Bucket;
  ENVIRONMENT: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  MICROSOFT_CLIENT_ID: string;
  MICROSOFT_CLIENT_SECRET: string;
  APPLE_CLIENT_ID: string;
  APPLE_TEAM_ID: string;
  APPLE_KEY_ID: string;
  APPLE_PRIVATE_KEY: string;
  API_FOOTBALL_KEY: string;
  FOOTBALL_DATA_API_KEY?: string;
  PUBLIC_APP_URL: string;
  // Verificación de propiedad en Google Search Console y Bing Webmaster Tools por meta tag (docs/29).
  // Opcionales y públicas (no son secretos): solo el valor de "content" que da cada consola
  GOOGLE_SITE_VERIFICATION?: string;
  BING_SITE_VERIFICATION?: string;
  ADMIN_SECRET?: string;
  // Firma la cookie con el estado del login OAuth (32 bytes aleatorios, secret de Pages)
  OAUTH_STATE_SECRET?: string;
  // Cifra los tokens OAuth en reposo: AES-256-GCM, 32 bytes aleatorios en base64 (docs/15). Sin ella los
  // tokens no se guardan (falla cerrado). PREVIOUS solo descifra: se usa para rotar la clave
  TOKEN_ENCRYPTION_KEY?: string;
  TOKEN_ENCRYPTION_KEY_PREVIOUS?: string;
  // "true" prende el auto-vínculo por email con ambos lados verificados (docs/18 D3.1). Apagado por defecto
  AUTO_VINCULAR_EMAIL_VERIFICADO?: string;
  // Límite de tasa y origen (docs/16). RATE_LIMIT_SALT: 32 bytes aleatorios para hashear IPs (si falta se usa ADMIN_SECRET)
  RATE_LIMIT_SALT?: string;
  // "true" apaga el límite de tasa (no la verificación de origen). RATE_LIMIT_MODE="observe" cuenta y loguea sin bloquear
  RATE_LIMIT_DISABLED?: string;
  RATE_LIMIT_MODE?: string;
  // Orígenes extra (separados por comas) que pasan la verificación de origen: alias de Pages, www.
  ALLOWED_ORIGINS?: string;
  // "off" apaga la caché del HTML público anónimo (docs/35 D8). Ausente = prendida
  HTML_CACHE?: string;
  // "off" hace que el prode ignore todo resultado automático de ESPN, incluso el confirmado (docs/40 D3). Ausente = prendido
  PRODE_RESULTADO_AUTO?: string;
  // "off" apaga el prode entre amigos (docs/41 D12): no se adoptan partidos y /prode muestra solo los cruces curados. Ausente = prendido
  PRODE_AMIGOS?: string;
  // "off" vuelve al login que pide los scopes de calendario (docs/41 D6). Ausente = login liviano (sin calendario)
  LOGIN_LIVIANO?: string;
}

// Lo define astro.config.mjs (vite.define); puede faltar en Vitest o en astro dev
declare const __BUILD_ID__: string;

declare namespace App {
  interface Locals extends Runtime {
    // Usuario de la sesión (lo carga el middleware si hay sesión válida)
    user?: import("../drizzle/schema").User;
    // Los pone withApi en las rutas de /api
    requestId?: string;
    logger?: import("./lib/observability/logger").Logger;
    // Si es true, withApi no agrega el userId a los logs del request (p. ej. cuenta ya borrada)
    omitirUserIdEnLog?: boolean;
  }
}
