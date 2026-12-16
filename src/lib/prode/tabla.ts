// Tabla del grupo del prode entre amigos (docs/41 D4, D5 y D11): semanal (martes a lunes) o general, con los
// partidos de la semana y, después del cierre, los pronósticos de los integrantes. Los puntos se calculan al
// leer (puntosPorUsuario con el filtro de grupo); la tabla se guarda en la Cache API para que las visitas
// repetidas no los recalculen. La respuesta al cliente nunca lleva ids de usuario ni emails: los ids viven solo
// dentro del valor cacheado (para marcar `esVos` al leer) y nunca salen.
import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { matches, prodeGroupMembers, prodeGroups, prodeMatches, prodePredictions, teams, users } from "../../../drizzle/schema";
import type { CacheLike } from "../cache-publico";
import type { Database } from "../db";
import { NOMBRE_GENERICO } from "./grupos";
import { cierraPronostico, FASE_LIGA, semanaFisture } from "./horario";
import { cuentaEnGrupoSql, goles90Local, goles90Visitante, pasaEfectivo, puntuaSql } from "./puntos";
import { rankingConIds, type FilaRanking } from "./ranking";
import { puntosDelPartido, type Lado } from "./reglas";

export type Alcance = "semana" | "general";

// Segundos de vida de la tabla en la caché: una corrección manual del admin (que no crea un run) se ve en 2 min
export const TTL_TABLA = 120;
const TOPE_PARTIDOS = 60;
const HOST_CACHE = "https://prode-tabla.fisture.internal";

export interface PartidoTabla {
  id: string;
  local: string;
  visitante: string;
  /** ISO del inicio; la pantalla decide con esto y el estado si ofrece "Ver pronósticos" */
  inicio: string;
  status: string;
  resultado: { local: number; visitante: number } | null;
}

export interface RespuestaTabla {
  alcance: Alcance;
  /** Semana Fisture mostrada (hasta exclusivo); null en la general */
  semana: { desde: number; hasta: number } | null;
  total: number;
  filas: FilaRanking[];
  /** Partidos de la semana con pronósticos del grupo; vacío en la general */
  partidos: PartidoTabla[];
}

type FilaGuardada = Omit<FilaRanking, "esVos">;
// Lo que se guarda en la caché: las filas sin esVos y, aparte, el dueño de cada una (mismo orden)
interface Guardado {
  filas: FilaGuardada[];
  ids: string[];
  partidos: PartidoTabla[];
}

export interface EntradaTabla {
  db: Database;
  grupoId: string;
  userId: string;
  alcance: Alcance;
  /** Instante dentro de la semana pedida (ms); sin él, la actual */
  semanaMs?: number;
  ahora: number;
  auto: boolean;
  /** `caches.default`; undefined si el entorno no la tiene */
  cache?: CacheLike;
  waitUntil?: (promesa: Promise<unknown>) => void;
  buildId: string;
  /** HTML_CACHE=off */
  apagado?: boolean;
  onError?: (operacion: "match" | "put", error: unknown) => void;
}

async function partidosDeSemana(db: Database, grupoId: string, desde: number, hasta: number, auto: boolean): Promise<PartidoTabla[]> {
  const local = alias(teams, "equipo_local");
  const visita = alias(teams, "equipo_visita");
  const filas = await db
    .select({
      id: matches.id,
      dateTime: matches.dateTime,
      status: matches.status,
      local: local.name,
      visitante: visita.name,
      golesLocal: goles90Local(auto),
      golesVisitante: goles90Visitante(auto),
    })
    .from(prodeMatches)
    .innerJoin(matches, eq(matches.id, prodeMatches.matchId))
    .innerJoin(local, eq(local.id, matches.homeTeamId))
    .innerJoin(visita, eq(visita.id, matches.awayTeamId))
    .where(
      and(
        sql`${cuentaEnGrupoSql(grupoId)}`,
        sql`${matches.dateTime} * 1000 >= ${desde} AND ${matches.dateTime} * 1000 < ${hasta}`,
        // Solo los que alguien del grupo pronosticó
        sql`EXISTS (SELECT 1 FROM prode_predictions AS pp INNER JOIN prode_group_members AS gm ON gm.user_id = pp.user_id
          WHERE pp.match_id = ${matches.id} AND gm.group_id = ${grupoId})`,
      ),
    )
    .orderBy(asc(matches.dateTime), asc(matches.id))
    .limit(TOPE_PARTIDOS);
  return filas.map((f) => ({
    id: f.id,
    local: f.local,
    visitante: f.visitante,
    inicio: new Date(f.dateTime).toISOString(),
    status: f.status ?? "scheduled",
    resultado: f.status === "finished" && f.golesLocal !== null && f.golesVisitante !== null ? { local: f.golesLocal, visitante: f.golesVisitante } : null,
  }));
}

async function calcular(entrada: EntradaTabla, semana: { desde: number; hasta: number } | null): Promise<Guardado> {
  const { db, grupoId, auto } = entrada;
  const [ranking, partidos] = await Promise.all([
    rankingConIds(db, { grupoId, ...(semana ?? {}) }, auto),
    semana ? partidosDeSemana(db, grupoId, semana.desde, semana.hasta, auto) : Promise.resolve([] as PartidoTabla[]),
  ]);
  return {
    filas: ranking.map(({ userId: _userId, ...fila }) => fila),
    ids: ranking.map((f) => f.userId),
    partidos,
  };
}

function leerGuardado(valor: unknown): Guardado | null {
  const g = valor as Partial<Guardado> | null;
  if (!g || !Array.isArray(g.filas) || !Array.isArray(g.ids) || !Array.isArray(g.partidos) || g.filas.length !== g.ids.length) return null;
  return g as Guardado;
}

/**
 * Tabla del grupo para un integrante; null si el grupo no existe o no es integrante (404 uniforme).
 * Una sola lectura previa trae la pertenencia, `updated_at` del grupo y el último run exitoso (de `prode` o
 * `leagues`): con eso se arma la clave de la caché, así que cambiar integrantes, competencias o resultados
 * sincronizados invalida sola (docs/41 D11). Si la caché falla, se calcula igual.
 */
export async function tablaDelGrupo(entrada: EntradaTabla): Promise<RespuestaTabla | null> {
  const { db, grupoId, userId, alcance, cache, waitUntil, buildId, apagado, onError } = entrada;
  const [base] = await db
    .select({
      actualizado: prodeGroups.updatedAt,
      run: sql<string | null>`(SELECT id FROM sync_runs WHERE kind IN ('prode', 'leagues') AND status IN ('success', 'partial') ORDER BY started_at DESC, id DESC LIMIT 1)`,
    })
    .from(prodeGroups)
    .innerJoin(prodeGroupMembers, and(eq(prodeGroupMembers.groupId, prodeGroups.id), eq(prodeGroupMembers.userId, userId)))
    .where(eq(prodeGroups.id, grupoId))
    .limit(1);
  if (!base) return null;

  const semana = alcance === "semana" ? semanaFisture(entrada.semanaMs ?? entrada.ahora) : null;
  const usarCache = cache !== undefined && !apagado;
  const clave = new URL(`${HOST_CACHE}/${encodeURIComponent(grupoId)}`);
  clave.search = new URLSearchParams({
    alcance,
    desde: String(semana?.desde ?? 0),
    u: String(base.actualizado ?? 0),
    run: base.run ?? "",
    auto: entrada.auto ? "1" : "0",
    build: buildId,
  }).toString();

  let guardado: Guardado | null = null;
  if (usarCache) {
    try {
      const copia = await cache.match(clave.toString());
      if (copia) guardado = leerGuardado(await copia.json());
    } catch (error) {
      onError?.("match", error);
    }
  }
  if (!guardado) {
    guardado = await calcular(entrada, semana);
    if (usarCache) {
      try {
        const copia = new Response(JSON.stringify(guardado), { headers: { "Content-Type": "application/json", "Cache-Control": `public, s-maxage=${TTL_TABLA}` } });
        const guardar = Promise.resolve()
          .then(() => cache.put(clave.toString(), copia))
          .catch((error) => onError?.("put", error));
        if (waitUntil) waitUntil(guardar);
        else await guardar;
      } catch (error) {
        onError?.("put", error);
      }
    }
  }

  const { filas, ids, partidos } = guardado;
  return { alcance, semana, total: filas.length, filas: filas.map((f, i) => ({ ...f, esVos: ids[i] === userId })), partidos };
}

export interface PronosticoAjeno {
  nombre: string;
  homeGoals: number;
  awayGoals: number;
  pasa: Lado | null;
  /** Solo si el partido ya puntúa */
  puntos?: number;
}

export type ResultadoPronosticos = { ok: true; pronosticos: PronosticoAjeno[] } | { ok: false; error: "no_encontrado" | "partido_inexistente" | "partido_abierto" };

const nombres = new Intl.Collator("es", { sensitivity: "base" });

/**
 * Pronósticos de los integrantes del grupo en un partido ya cerrado (docs/41 D5). Antes del cierre
 * (`cierraPronostico`) no devuelve nada. Sin ids ni emails: solo el nombre visible.
 */
export async function pronosticosDelPartido(db: Database, userId: string, grupoId: string, matchId: string, ahora: Date, auto = true): Promise<ResultadoPronosticos> {
  const [miembro] = await db
    .select({ u: prodeGroupMembers.userId })
    .from(prodeGroupMembers)
    .where(and(eq(prodeGroupMembers.groupId, grupoId), eq(prodeGroupMembers.userId, userId)))
    .limit(1);
  if (!miembro) return { ok: false, error: "no_encontrado" };

  const [partido] = await db
    .select({
      dateTime: matches.dateTime,
      status: matches.status,
      closedAt: prodeMatches.closedAt,
      fase: prodeMatches.fase,
      local: goles90Local(auto),
      visitante: goles90Visitante(auto),
      pasaReal: pasaEfectivo(auto),
      puntua: puntuaSql(auto),
    })
    .from(prodeMatches)
    .innerJoin(matches, eq(matches.id, prodeMatches.matchId))
    // Solo partidos que cuentan en este grupo (ligas y start_at): no se muestran pronósticos de otros prodes
    .where(and(eq(prodeMatches.matchId, matchId), sql`${cuentaEnGrupoSql(grupoId)}`))
    .limit(1);
  if (!partido) return { ok: false, error: "partido_inexistente" };
  if (!cierraPronostico({ dateTime: new Date(partido.dateTime).getTime(), status: partido.status, closedAt: partido.closedAt }, ahora)) {
    return { ok: false, error: "partido_abierto" };
  }

  const filas = await db
    .select({ nombre: users.displayName, homeGoals: prodePredictions.homeGoals, awayGoals: prodePredictions.awayGoals, pasa: prodePredictions.pasa })
    .from(prodePredictions)
    .innerJoin(prodeGroupMembers, and(eq(prodeGroupMembers.userId, prodePredictions.userId), eq(prodeGroupMembers.groupId, grupoId)))
    .innerJoin(users, eq(users.id, prodePredictions.userId))
    .where(eq(prodePredictions.matchId, matchId));

  // Puntúa solo un partido terminado con marcador efectivo (mismas condiciones que puntosPorUsuario)
  const puntua = partido.status === "finished" && Number(partido.puntua) === 1 && partido.local !== null && partido.visitante !== null;
  const pronosticos = filas.map((f) => {
    const pasa: Lado | null = f.pasa === "home" || f.pasa === "away" ? f.pasa : null;
    const base = { nombre: f.nombre?.trim() || NOMBRE_GENERICO, homeGoals: f.homeGoals, awayGoals: f.awayGoals, pasa };
    if (!puntua) return { ...base, orden: -1 };
    const { total } = puntosDelPartido({ local: f.homeGoals, visitante: f.awayGoals, pasa }, { local: partido.local!, visitante: partido.visitante! }, partido.fase === FASE_LIGA ? null : partido.pasaReal);
    return { ...base, puntos: total, orden: total };
  });
  pronosticos.sort((a, b) => b.orden - a.orden || nombres.compare(a.nombre, b.nombre));
  return { ok: true, pronosticos: pronosticos.map(({ orden: _orden, ...p }) => p) };
}
