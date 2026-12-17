// Lógica pura de la UI del prode (sin React ni DOM), para poder probarla en Vitest.
import { estadoSinEmpezar, horarioArgentino } from "../../lib/prode/horario";
import { MAX_ENVIO, type ResultadoEnvio } from "../../lib/prode/borrador";

// Igual a GOLES_MAX de lib/prode/pronosticos.ts (no se importa: arrastraría la base al bundle del cliente)
export const GOLES_MAX = 20;

export type EstadoPartido = "abierto" | "cerrado" | "jugado";

export const ETIQUETA_ESTADO: Record<EstadoPartido, string> = {
  abierto: "Abierto",
  cerrado: "Cerrado",
  jugado: "Jugado",
};

const GENERICO = "No se pudo completar la operación. Probá de nuevo.";

// Mensaje en español para un error de la API. Nunca revela si un código de invitación existe.
export function mensajeDeError(status: number, codigo?: unknown, contexto: "pronostico" | "grupo" | "unirse" = "pronostico"): string {
  if (status === 401) return "Tu sesión venció. Volvé a iniciar sesión.";
  if (status === 429) return "Demasiados intentos. Esperá un minuto.";
  if (codigo === "pronostico_cerrado") return "Cerró el pronóstico";
  if (codigo === "marcador_invalido") return `Ingresá goles enteros entre 0 y ${GOLES_MAX}.`;
  if (codigo === "falta_quien_pasa") return "Si empatan, elegí qué equipo pasa.";
  if (codigo === "partido_inexistente") return "Ese partido ya no está disponible.";
  if (codigo === "limite_de_grupos") return "Llegaste al máximo de grupos que podés crear.";
  if (codigo === "ligas_invalidas") return "Elegí entre 1 y 15 competencias de la lista.";
  if (codigo === "premio_invalido") return "El premio puede tener hasta 80 caracteres, sin emails ni direcciones web.";
  if (codigo === "grupo_lleno") return "El grupo ya tiene 200 integrantes.";
  if (codigo === "dueno_no_sale") return "El dueño no puede salir del grupo.";
  if (codigo === "no_permitido") return "No tenés permiso para hacer eso.";
  if (codigo === "integrante_cambio") return "La lista de integrantes cambió. Se actualizó: probá de nuevo.";
  if (codigo === "sin_cambios") return "No hay nada para guardar.";
  if (contexto === "unirse") return "La invitación no es válida. Pedí un enlace nuevo a quien te invitó.";
  // El API de grupos devuelve su propio texto en español en 400; un código técnico no se muestra
  if (typeof codigo === "string" && /\s/.test(codigo)) return codigo;
  return GENERICO;
}

// "Dom 22/11 21:00 hs" (hora argentina) a partir del instante de cierre en ISO
export function formatearCierre(iso: string): string {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return "";
  const h = horarioArgentino(fecha);
  return `${h.fecha} ${h.hora} hs`;
}

// Un campo vacío es "sin completar"; fuera de rango o no entero es inválido (null)
export function parsearGol(texto: string): number | null {
  const t = texto.trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n <= GOLES_MAX ? n : null;
}

export type Lado = "home" | "away";

// Qué pide el formulario según el marcador (docs/40 R6): con ganador pasa ese equipo (no se pide nada); con
// empate hay que elegir quién pasa; sin los dos goles no hay nada que mostrar
export function ladoPorMarcador(local: number | null, visitante: number | null): Lado | "empate" | null {
  if (local === null || visitante === null) return null;
  return local === visitante ? "empate" : local > visitante ? "home" : "away";
}

// Texto de un partido terminado. La API manda resultado y quién pasó solo cuando el partido puntúa
export function textoResultado(resultado: { local: number; visitante: number } | null, pasaNombre: string | null): string {
  return resultado && pasaNombre ? `Resultado: ${resultado.local} - ${resultado.visitante}. Pasó: ${pasaNombre}. ` : "";
}

// "3 + 1" cuando el partido sumó el extra de quién pasa; sin extra, nada que desglosar
export function desglosePuntos(marcador: number, extra: number): string | null {
  return extra > 0 ? `${marcador} + ${extra}` : null;
}

export function enlaceInvitacion(origen: string, codigo: string): string {
  return `${origen.replace(/\/$/, "")}/prode/unirse/${encodeURIComponent(codigo)}`;
}

export interface FilaRanking {
  posicion: number;
  nombre: string;
  puntos: number;
  exactos?: number;
  aciertos?: number;
  esVos: boolean;
}

function normalizarFila(f: unknown): FilaRanking | null {
  if (!f || typeof f !== "object") return null;
  const { posicion, nombre, puntos, exactos, aciertos, esVos } = f as Record<string, unknown>;
  if (typeof posicion !== "number" || typeof nombre !== "string" || typeof puntos !== "number") return null;
  return { posicion, nombre, puntos, ...(typeof exactos === "number" ? { exactos } : {}), ...(typeof aciertos === "number" ? { aciertos } : {}), esVos: esVos === true };
}

// Acepta { filas: [...] } y descarta lo que no tenga forma de fila, sin tirar errores
export function normalizarRanking(datos: unknown): FilaRanking[] {
  const filas = (datos as { filas?: unknown } | null)?.filas;
  if (!Array.isArray(filas)) return [];
  return filas.flatMap((f) => normalizarFila(f) ?? []);
}

export interface RespuestaRanking {
  filas: FilaRanking[];
  /** Participantes del ranking completo (la API recorta las filas a 100). */
  total: number;
  /** Fila propia según la API; puede estar fuera de `filas`. */
  yo: FilaRanking | null;
}

// Lee { filas, total, yo }; sin total válido usa la cantidad de filas
export function normalizarRespuestaRanking(datos: unknown): RespuestaRanking {
  const filas = normalizarRanking(datos);
  const crudo = (datos ?? {}) as { total?: unknown; yo?: unknown };
  const total = typeof crudo.total === "number" && Number.isFinite(crudo.total) ? crudo.total : filas.length;
  return { filas, total, yo: normalizarFila(crudo.yo) };
}

// La fila propia se muestra aparte solo si la API la mandó y no está entre las visibles
export function filaPropiaAparte(filas: FilaRanking[], yo: FilaRanking | null): FilaRanking | null {
  if (!yo || filas.some((f) => f.esVos)) return null;
  return yo;
}

// Minutos que faltan para un instante ISO (mínimo 0, redondeo hacia arriba)
export function minutosHasta(iso: string, ahora: number): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : Math.max(0, Math.ceil((t - ahora) / 60000));
}

// Botones − / + del marcador: parte de vacío y acota a 0..GOLES_MAX
export function nuevoGol(delta: 1 | -1, actual: string): string {
  const n = parsearGol(actual);
  const base = n === null ? (delta === 1 ? -1 : 0) : n;
  return String(Math.max(0, Math.min(GOLES_MAX, base + delta)));
}

// Si el otro lado está vacío queda en 0, como en el diseño
export function sumarGol(delta: 1 | -1, actual: string, otro: string, poner: (v: string) => void, ponerOtro: (v: string) => void): void {
  poner(nuevoGol(delta, actual));
  if (otro.trim() === "") ponerOtro("0");
}

// Pie de una tarjeta sin mensaje del servidor. Un empate sin elegir quién pasa gana sobre lo demás (incluido
// un empate guardado antes de la 0022, con pasa null): el botón queda deshabilitado y el pie dice por qué.
export function textoPie({ editable, guardado, sinCambios, sinElegir }: { editable: boolean; guardado: boolean; sinCambios: boolean; sinElegir: boolean }): string {
  if (!editable) return "";
  if (sinElegir) return "Elegí qué equipo pasa.";
  if (!guardado) return "Todavía no pronosticaste";
  return sinCambios ? "Podés cambiarlo hasta que empiece" : "Cambios sin guardar";
}

// Mismo criterio que cierraPronostico (lib/prode/horario.ts) sin el cierre fijado en D1: lo usa la pantalla para
// decidir si ofrece "Ver pronósticos". El servidor vuelve a decidir (409 partido_abierto).
export function partidoCerrado(iso: string, status: string | null | undefined, ahora: number): boolean {
  const inicio = new Date(iso).getTime();
  return !estadoSinEmpezar(status) || (!Number.isNaN(inicio) && ahora >= inicio);
}

export interface Semana {
  desde: number;
  hasta: number;
}

export interface PartidoTabla {
  id: string;
  local: string;
  visitante: string;
  inicio: string;
  status: string;
  resultado: { local: number; visitante: number } | null;
}

export interface Tabla {
  semana: Semana | null;
  filas: FilaRanking[];
  partidos: PartidoTabla[];
}

function normalizarSemana(s: unknown): Semana | null {
  const { desde, hasta } = (s ?? {}) as Record<string, unknown>;
  return typeof desde === "number" && typeof hasta === "number" ? { desde, hasta } : null;
}

function normalizarPartido(p: unknown): PartidoTabla | null {
  if (!p || typeof p !== "object") return null;
  const { id, local, visitante, inicio, status, resultado } = p as Record<string, unknown>;
  if (typeof id !== "string" || typeof local !== "string" || typeof visitante !== "string" || typeof inicio !== "string" || typeof status !== "string") return null;
  const r = resultado as { local?: unknown; visitante?: unknown } | null;
  return { id, local, visitante, inicio, status, resultado: r && typeof r.local === "number" && typeof r.visitante === "number" ? { local: r.local, visitante: r.visitante } : null };
}

// Respuesta de GET /api/prode/grupos/[id]/tabla; descarta lo que no tenga forma, sin tirar errores
export function normalizarTabla(datos: unknown): Tabla {
  const d = (datos ?? {}) as { semana?: unknown; partidos?: unknown };
  return {
    semana: normalizarSemana(d.semana),
    filas: normalizarRanking(datos),
    partidos: Array.isArray(d.partidos) ? d.partidos.flatMap((p) => normalizarPartido(p) ?? []) : [],
  };
}

// "20/10 a 26/10": la semana Fisture va de martes a lunes (hasta es exclusivo)
export function etiquetaSemana(semana: Semana): string {
  return `${diaMes(semana.desde)} a ${diaMes(semana.hasta - 1)}`;
}

// Un instante dentro de la semana anterior
export const semanaAnterior = (semana: Semana): number => semana.desde - 1;

// Inicio de la semana siguiente; null si todavía no empezó (no se navega al futuro)
export function semanaSiguiente(semana: Semana, ahora: number): number | null {
  return semana.hasta <= ahora ? semana.hasta : null;
}

const TOPE_COMPARTIR = 10;

// "20/10" en hora argentina
function diaMes(ms: number): string {
  const [, mes, dia] = new Date(ms - 3 * 60 * 60 * 1000).toISOString().slice(0, 10).split("-");
  return `${dia}/${mes}`;
}

// Texto corto para WhatsApp con la tabla (docs/41 D9). `semana.hasta` es exclusivo: la semana termina el lunes.
// El enlace es el del grupo (requiere ser integrante); nunca lleva el código de invitación.
export function textoParaCompartir(
  tabla: FilaRanking[],
  { grupo, semana, enlace }: { grupo: string; semana: { desde: number; hasta: number } | null; enlace: string }
): string {
  const cuando = semana ? `semana ${etiquetaSemana(semana)}` : "tabla general";
  const lineas = [`Prode ${grupo} - ${cuando}`];
  for (const f of tabla.slice(0, TOPE_COMPARTIR)) lineas.push(`${f.posicion}. ${f.nombre} - ${f.puntos} ${f.puntos === 1 ? "pt" : "pts"}`);
  if (tabla.length > TOPE_COMPARTIR) lineas.push(`y ${tabla.length - TOPE_COMPARTIR} más`);
  lineas.push(`Mirá la tabla completa: ${enlace}`);
  return lineas.join("\n");
}

// Estado de un partido para la isla de la página pública del partido (docs/41 D8): un elemento de la respuesta de
// GET /api/prode/pronosticos?partidos=<id>. null = la isla no muestra nada (no disponible, ausente o malformado).
export interface PuntosIsla {
  total: number;
  marcador: number;
  extra: number;
  exacto: boolean;
}

export interface EstadoPartidoIsla {
  id: string;
  disponible: true;
  estado: EstadoPartido;
  cierre: string;
  pidePasa: boolean;
  pronostico: { homeGoals: number; awayGoals: number; pasa: Lado | null } | null;
  resultado: { local: number; visitante: number } | null;
  pasa: Lado | null;
  puntos: PuntosIsla | null;
}

const esNumero = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const esLadoValido = (v: unknown): v is Lado => v === "home" || v === "away";

export function normalizarEstadoPartido(datos: unknown, id: string): EstadoPartidoIsla | null {
  const lista = (datos as { partidos?: unknown } | null)?.partidos;
  const p = (Array.isArray(lista) ? lista.find((x) => (x as { id?: unknown } | null)?.id === id) : null) as Record<string, unknown> | null | undefined;
  if (!p || p.disponible !== true) return null;
  if (p.estado !== "abierto" && p.estado !== "cerrado" && p.estado !== "jugado") return null;
  if (typeof p.cierre !== "string") return null;
  const pr = p.pronostico as { homeGoals?: unknown; awayGoals?: unknown; pasa?: unknown } | null;
  const re = p.resultado as { local?: unknown; visitante?: unknown } | null;
  const pu = p.puntos as { total?: unknown; marcador?: unknown; extra?: unknown; exacto?: unknown } | null;
  return {
    id,
    disponible: true,
    estado: p.estado,
    cierre: p.cierre,
    pidePasa: p.pidePasa === true,
    pronostico: pr && esNumero(pr.homeGoals) && esNumero(pr.awayGoals) ? { homeGoals: pr.homeGoals, awayGoals: pr.awayGoals, pasa: esLadoValido(pr.pasa) ? pr.pasa : null } : null,
    resultado: re && esNumero(re.local) && esNumero(re.visitante) ? { local: re.local, visitante: re.visitante } : null,
    pasa: esLadoValido(p.pasa) ? p.pasa : null,
    puntos: pu && esNumero(pu.total) && esNumero(pu.marcador) && esNumero(pu.extra) ? { total: pu.total, marcador: pu.marcador, extra: pu.extra, exacto: pu.exacto === true } : null,
  };
}

// Texto de un partido jugado: resultado, quién pasó (si aplica) y los puntos del usuario
export function textoJugado({ resultado, puntos, tienePronostico, pasaNombre }: { resultado: { local: number; visitante: number } | null; puntos: PuntosIsla | null; tienePronostico: boolean; pasaNombre: string | null }): string {
  if (!resultado) return "Esperando el resultado.";
  const partes = [`Resultado: ${resultado.local} - ${resultado.visitante}.`];
  if (pasaNombre) partes.push(`Pasó: ${pasaNombre}.`);
  if (!tienePronostico) partes.push("No cargaste pronóstico.");
  else if (puntos) {
    const detalle = [desglosePuntos(puntos.marcador, puntos.extra), puntos.exacto ? "resultado exacto" : null].filter(Boolean).join(", ");
    partes.push(`Sumaste ${puntos.total} ${puntos.total === 1 ? "punto" : "puntos"}${detalle ? ` (${detalle})` : ""}.`);
  }
  return partes.join(" ");
}

// Qué se le cuenta a quien vuelve del login con un borrador (docs/41 D10): lo guardado, cada partido que no se pudo
// guardar y, si quedó algo sin enviar, por qué y qué hacer.
export function textoResumenEnvio(r: ResultadoEnvio): { titulo: string; noGuardados: string[]; aviso: string | null } {
  const n = r.guardados.length;
  const titulo = n === 0 ? "No se guardó ningún pronóstico." : `Guardamos ${n} ${n === 1 ? "pronóstico" : "pronósticos"}.`;
  const noGuardados = r.noGuardados.map((x) => `${x.entrada.titulo}: ${x.motivo === "cerrado" ? "cerró antes de que entraras" : "no se pudo guardar"}.`);
  let aviso: string | null = null;
  if (r.pendientes > 0) {
    const cuantos = `${r.pendientes} ${r.pendientes === 1 ? "pronóstico quedó" : "pronósticos quedaron"}`;
    if (r.sesionVencida) aviso = `Tu sesión venció: ${cuantos} sin enviar. Volvé a iniciar sesión desde esta invitación.`;
    else if (r.excedido) aviso = `Mandamos los primeros ${MAX_ENVIO}; ${cuantos} sin enviar. Volvé a abrir esta invitación en un minuto para mandar el resto.`;
    else aviso = `${cuantos} sin enviar (conexión o demasiados pedidos). Volvé a abrir esta invitación en un minuto para reintentar.`;
  }
  return { titulo, noGuardados, aviso };
}
