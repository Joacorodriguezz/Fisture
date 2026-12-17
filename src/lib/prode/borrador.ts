// Borrador local de pronósticos del invitado (docs/41 D10). Vive solo en localStorage del navegador y nunca se
// manda al servidor antes del login. Todo es tolerante: JSON roto, forma inesperada o storage bloqueado
// (modo privado, cuota llena) dan un borrador vacío o un `false`, nunca una excepción.
// Igual a GOLES_MAX de pronosticos.ts (no se importa: arrastraría la base al bundle del cliente)
const GOLES_MAX = 20;

export const CLAVE_BORRADOR = "fisture:prode:borrador:v1";
const VERSION = 1;
// Cuántas invitaciones distintas se recuerdan a la vez (la más vieja se descarta)
export const MAX_GRUPOS_BORRADOR = 5;

export interface EntradaBorrador {
  matchId: string;
  golesLocal: number;
  golesVisitante: number;
  pasa?: "home" | "away";
  // "Local vs Visitante": para informar qué partido no se pudo guardar sin volver a pedir la lista
  titulo: string;
}

export type Almacen = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Forma = { v: number; grupos: Record<string, EntradaBorrador[]> };

function almacenDelNavegador(): Almacen | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const gol = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= GOLES_MAX;

function entradaValida(e: unknown): e is EntradaBorrador {
  if (!e || typeof e !== "object") return false;
  const x = e as Record<string, unknown>;
  return (
    typeof x.matchId === "string" && x.matchId.length > 0 && x.matchId.length <= 100 &&
    gol(x.golesLocal) && gol(x.golesVisitante) &&
    typeof x.titulo === "string" && x.titulo.length <= 200 &&
    (x.pasa === undefined || x.pasa === "home" || x.pasa === "away")
  );
}

function leerTodo(almacen: Almacen | null): Forma {
  const vacio: Forma = { v: VERSION, grupos: {} };
  if (!almacen) return vacio;
  try {
    const crudo = almacen.getItem(CLAVE_BORRADOR);
    if (!crudo) return vacio;
    const datos = JSON.parse(crudo) as { v?: unknown; grupos?: unknown };
    if (!datos || datos.v !== VERSION || !datos.grupos || typeof datos.grupos !== "object" || Array.isArray(datos.grupos)) return vacio;
    const grupos: Record<string, EntradaBorrador[]> = {};
    for (const [codigo, lista] of Object.entries(datos.grupos)) {
      if (Array.isArray(lista)) grupos[codigo] = lista.filter(entradaValida);
    }
    return { v: VERSION, grupos };
  } catch {
    return vacio;
  }
}

function escribirTodo(almacen: Almacen | null, forma: Forma): boolean {
  if (!almacen) return false;
  try {
    if (Object.keys(forma.grupos).length === 0) almacen.removeItem(CLAVE_BORRADOR);
    else almacen.setItem(CLAVE_BORRADOR, JSON.stringify(forma));
    return true;
  } catch {
    return false;
  }
}

export function leerBorrador(codigo: string, almacen: Almacen | null = almacenDelNavegador()): EntradaBorrador[] {
  return leerTodo(almacen).grupos[codigo] ?? [];
}

/** Guarda (o reemplaza) el pronóstico de un partido. `false` si el navegador no deja guardar. */
export function guardarEnBorrador(codigo: string, entrada: EntradaBorrador, almacen: Almacen | null = almacenDelNavegador()): boolean {
  const forma = leerTodo(almacen);
  const lista = (forma.grupos[codigo] ?? []).filter((e) => e.matchId !== entrada.matchId);
  // Se reinserta el grupo al final: el orden de las claves es el de uso, y el más viejo es el primero
  delete forma.grupos[codigo];
  forma.grupos[codigo] = [...lista, entrada];
  for (const vieja of Object.keys(forma.grupos).slice(0, -MAX_GRUPOS_BORRADOR)) delete forma.grupos[vieja];
  return escribirTodo(almacen, forma);
}

export function quitarDelBorrador(codigo: string, matchIds: string[], almacen: Almacen | null = almacenDelNavegador()): void {
  const forma = leerTodo(almacen);
  if (!forma.grupos[codigo]) return;
  const restantes = forma.grupos[codigo].filter((e) => !matchIds.includes(e.matchId));
  if (restantes.length > 0) forma.grupos[codigo] = restantes;
  else delete forma.grupos[codigo];
  escribirTodo(almacen, forma);
}

export function limpiarBorrador(codigo: string, almacen: Almacen | null = almacenDelNavegador()): void {
  const forma = leerTodo(almacen);
  delete forma.grupos[codigo];
  escribirTodo(almacen, forma);
}

// Cuántos PUT se mandan por vuelta del login: la política `mutation` deja 60 por minuto por usuario y el resto
// de la pantalla también gasta. Lo que sobra queda en el borrador y se avisa.
export const MAX_ENVIO = 30;
// Tope por PUT del borrador: vencido, el pedido cuenta como pendiente (no como error)
export const TIMEOUT_PUT_MS = 10_000;

export interface NoGuardado {
  entrada: EntradaBorrador;
  // cerrado: 409 pronostico_cerrado; error: el servidor lo rechazó por otra razón (no se reintenta)
  motivo: "cerrado" | "error";
}

export interface ResultadoEnvio {
  guardados: EntradaBorrador[];
  noGuardados: NoGuardado[];
  // Siguen en el borrador: no se mandaron (tope, 429, 401) o fallaron por algo transitorio (5xx, red)
  pendientes: number;
  excedido: boolean;
  sesionVencida: boolean;
}

type Pedir = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Manda el borrador del grupo con el PUT normal, un partido por vez. El servidor es la autoridad: rechaza lo que
 * cerró. Borra del borrador lo guardado y lo rechazado sin remedio; lo transitorio queda para reintentar.
 */
export async function enviarBorrador(codigo: string, pedir: Pedir, almacen: Almacen | null = almacenDelNavegador()): Promise<ResultadoEnvio> {
  const todas = leerBorrador(codigo, almacen);
  const lote = todas.slice(0, MAX_ENVIO);
  const resultado: ResultadoEnvio = { guardados: [], noGuardados: [], pendientes: todas.length - lote.length, excedido: todas.length > MAX_ENVIO, sesionVencida: false };
  for (const [i, e] of lote.entries()) {
    let res: Response | null = null;
    try {
      res = await pedir("/api/prode/pronosticos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchId: e.matchId, homeGoals: e.golesLocal, awayGoals: e.golesVisitante, ...(e.pasa ? { pasa: e.pasa } : {}) }),
        // Una red colgada no deja la pantalla en "Uniéndote…": el pedido vencido queda pendiente para reintentar
        signal: AbortSignal.timeout(TIMEOUT_PUT_MS),
      });
    } catch {
      resultado.pendientes++;
      continue;
    }
    if (res.ok) {
      resultado.guardados.push(e);
    } else if (res.status === 401 || res.status === 429) {
      // Sin sesión o sin cupo: lo que falta no tiene sentido mandarlo ahora
      resultado.sesionVencida = res.status === 401;
      resultado.pendientes += lote.length - i;
      break;
    } else if (res.status >= 500) {
      resultado.pendientes++;
    } else {
      const datos = (await res.json().catch(() => ({}))) as { error?: unknown };
      resultado.noGuardados.push({ entrada: e, motivo: res.status === 409 && datos.error === "pronostico_cerrado" ? "cerrado" : "error" });
    }
  }
  quitarDelBorrador(codigo, [...resultado.guardados, ...resultado.noGuardados.map((n) => n.entrada)].map((e) => e.matchId), almacen);
  return resultado;
}

/** ¿El navegador deja guardar? Escribe y borra una clave de prueba; no toca el borrador. */
export function almacenDisponible(almacen: Almacen | null = almacenDelNavegador()): boolean {
  if (!almacen) return false;
  try {
    const prueba = `${CLAVE_BORRADOR}:prueba`;
    almacen.setItem(prueba, "1");
    almacen.removeItem(prueba);
    return true;
  } catch {
    return false;
  }
}
