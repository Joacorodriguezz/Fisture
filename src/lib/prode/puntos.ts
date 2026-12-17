// Puntos del prode (docs/37 §2, §5 y §7). No se guardan: se calculan al leer, uniendo
// prode_predictions con los partidos del prode que tienen resultado confirmado. Así corregir un
// resultado (PATCH /api/admin/prode/partidos) recalcula todo sin duplicar nada, y no hay datos
// derivados que puedan quedar desfasados. Una consulta fija (dos con filtro de grupo), nunca una por
// usuario ni por partido: cuida las lecturas de D1 y las subrequests de Workers Free.
import { and, eq, inArray, isNotNull, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { matches, prodeGroupMembers, prodeMatches, prodePredictions } from "../../../drizzle/schema";
import type { Database } from "../db";
import { FASE_LIGA, FASES_ELIMINATORIA } from "./horario";
import { puntosDelPartido, PUNTOS_EXACTO, SOURCE_MANUAL, type Lado } from "./reglas";

export interface FiltroPuntos {
  /** Fase (`prode_matches.fase`). Sin fase, solo cuentan las de eliminatoria: los `liga` quedan afuera (docs/41 D2). */
  fase?: string;
  /** Solo los miembros del grupo; incluye en 0 a los que todavía no puntuaron. */
  grupoId?: string;
  /** Solo ese usuario; aparece en 0 si todavía no puntuó. */
  userId?: string;
  /** Solo partidos que empezaron en [desde, hasta) (ms epoch; hasta exclusivo). */
  desde?: number;
  hasta?: number;
}

/**
 * Un pronóstico sobre un partido con resultado confirmado. `puntos` = `marcador` + `extra` (quién pasa).
 * `acierto` (incluye los exactos) es solo del marcador: acertó ganador o empate a los 90' (docs/40 R5).
 */
export interface PuntosPartido {
  userId: string;
  matchId: string;
  fase: string | null;
  puntos: number;
  marcador: number;
  extra: number;
  exacto: boolean;
  acierto: boolean;
}

/**
 * Totales de un usuario (mismos criterios que `Participante` en reglas.ts, sin el nombre). `pasa` cuenta
 * los partidos donde acertó quién pasa: solo informativo, no entra en el desempate (docs/40 R5).
 */
export interface PuntosUsuario {
  userId: string;
  puntos: number;
  exactos: number;
  aciertos: number;
  pasa: number;
}

export interface PuntosProde {
  partidos: PuntosPartido[];
  /** Ordenados por userId; el orden del ranking lo da `compararParticipantes`. */
  usuarios: PuntosUsuario[];
}

// Apagado total del resultado automático (docs/40 D3): con PRODE_RESULTADO_AUTO=off (rige tras un deploy) la
// lectura ignora todo lo automático, incluso lo ya confirmado. Cada handler lo lee y pasa el booleano.
export function resultadoAutoHabilitado(env: { PRODE_RESULTADO_AUTO?: string } | undefined): boolean {
  return env?.PRODE_RESULTADO_AUTO?.trim().toLowerCase() !== "off";
}

// Interruptor del prode entre amigos (docs/41 D12): con PRODE_AMIGOS=off (rige tras un deploy) no se adoptan
// partidos y las listas muestran solo los cruces curados. Cada handler lo lee y pasa el booleano.
export function prodeAmigosHabilitado(env: { PRODE_AMIGOS?: string } | undefined): boolean {
  return env?.PRODE_AMIGOS?.trim().toLowerCase() !== "off";
}

// Un automático puntúa solo si está confirmado (docs/40 §4.3)
const autoConfirmado = sql`${prodeMatches.autoConfirmadoAt} IS NOT NULL`;

// Marcador a 90' más adicionado efectivo (docs/37 §2, docs/40 D2): una sola expresión SQL para toda lectura
// (puntos, ranking, listados de partidos y métricas). Precedencia, siempre por par (nunca un gol manual con uno automático):
// excluido > cruce manual (matches) > corrección manual completa > automático confirmado > ninguno.
// El marcador de ESPN (matches.home_score) no se usa en un adoptado: puede incluir alargue o penales.
function golEfectivo(
  auto: boolean,
  delManual: AnyColumn,
  manualCompleta: AnyColumn,
  delAutomatico: AnyColumn,
  conExclusion: boolean
) {
  const manualDelVinculo = sql`WHEN ${prodeMatches.homeGoals90} IS NOT NULL AND ${prodeMatches.awayGoals90} IS NOT NULL THEN ${manualCompleta}`;
  const automatico = auto
    ? sql`WHEN ${prodeMatches.autoHomeGoals90} IS NOT NULL AND ${prodeMatches.autoAwayGoals90} IS NOT NULL AND ${autoConfirmado} THEN ${delAutomatico}`
    : sql``;
  const excluido = conExclusion ? sql`WHEN ${prodeMatches.excludedAt} IS NOT NULL THEN NULL` : sql``;
  return sql<number | null>`CASE
  ${excluido}
  WHEN ${matches.source} = ${SOURCE_MANUAL} THEN ${delManual}
  ${manualDelVinculo}
  ${automatico}
  ELSE NULL END`;
}

// `conExclusion` en false da el marcador que tendría el partido sin excluir (para validar una corrección).
export const goles90Local = (auto = true, conExclusion = true) =>
  golEfectivo(auto, matches.homeScore, prodeMatches.homeGoals90, prodeMatches.autoHomeGoals90, conExclusion);
export const goles90Visitante = (auto = true, conExclusion = true) =>
  golEfectivo(auto, matches.awayScore, prodeMatches.awayGoals90, prodeMatches.autoAwayGoals90, conExclusion);

// Equipo que pasó efectivo (docs/40 R3), con el mismo orden: excluido; derivado del marcador efectivo si hay
// ganador; `pasa` manual; `auto_pasa` confirmado; si no, NULL. Sin marcador efectivo no hay equipo que pasó.
export const pasaEfectivo = (auto = true) => {
  const local = goles90Local(auto);
  const visitante = goles90Visitante(auto);
  const delAutomatico = auto
    ? sql`WHEN ${prodeMatches.autoPasa} IN ('home', 'away') AND ${autoConfirmado} THEN ${prodeMatches.autoPasa}`
    : sql``;
  return sql<Lado | null>`CASE
  WHEN ${prodeMatches.excludedAt} IS NOT NULL THEN NULL
  WHEN ${local} IS NULL OR ${visitante} IS NULL THEN NULL
  WHEN ${local} > ${visitante} THEN 'home'
  WHEN ${local} < ${visitante} THEN 'away'
  WHEN ${prodeMatches.pasa} IN ('home', 'away') THEN ${prodeMatches.pasa}
  ${delAutomatico}
  ELSE NULL END`;
};

// Un partido puntúa (docs/40 R4): con fase de eliminatoria, con marcador a 90' y equipo que pasó; en un `liga`
// (docs/41 D2) alcanza el marcador a 90' efectivo, sin equipo que pasó. Excluido da marcador NULL, así que no puntúa.
export const puntuaSql = (auto = true) => {
  const local = goles90Local(auto);
  const visitante = goles90Visitante(auto);
  return sql<number>`(CASE WHEN ${prodeMatches.fase} = ${FASE_LIGA}
    THEN ${local} IS NOT NULL AND ${visitante} IS NOT NULL
    ELSE ${pasaEfectivo(auto)} IS NOT NULL END)`;
};

// Qué partidos del prode cuentan en un grupo (docs/41 D3 y §5.2). Con competencias en el grupo: los del prode
// (liga o eliminatoria) de esas competencias que empezaron desde start_at (NULL = sin límite). Sin competencias
// (el piloto): solo los cruces curados de eliminatoria, como siempre. matches.date_time está en segundos.
export const cuentaEnGrupoSql = (grupoId: string) => {
  const eliminatoria = sql.join(FASES_ELIMINATORIA.map((f) => sql`${f}`), sql`, `);
  const ligasDelGrupo = sql`SELECT league_id FROM prode_group_leagues WHERE group_id = ${grupoId}`;
  const startAt = sql`(SELECT start_at FROM prode_groups WHERE id = ${grupoId})`;
  return sql<number>`(CASE WHEN EXISTS (${ligasDelGrupo})
    THEN (${prodeMatches.fase} = ${FASE_LIGA} OR ${prodeMatches.fase} IN (${eliminatoria}))
      AND ${matches.leagueId} IN (${ligasDelGrupo})
      AND (${startAt} IS NULL OR ${matches.dateTime} * 1000 >= ${startAt})
    ELSE ${prodeMatches.fase} IN (${eliminatoria}) END)`;
};

/** Pasadas estas horas desde el inicio, un partido terminado sin resultado efectivo está en espera (docs/40 D5). */
export const ESPERA_MS = 6 * 60 * 60_000;

// En espera (docs/40 D5): adoptado, finished, sin excluir, empezado hace más de 6 h y sin marcador a 90' efectivo
// o sin equipo que pasó (pasaEfectivo es NULL en los dos casos)
export const enEsperaSql = (auto: boolean, ahora: number) => sql<number>`(
  ${matches.source} IS NOT ${SOURCE_MANUAL}
  AND ${matches.status} = 'finished'
  AND ${prodeMatches.excludedAt} IS NULL
  AND ${matches.dateTime} * 1000 < ${ahora - ESPERA_MS}
  AND NOT ${puntuaSql(auto)})`;

/**
 * Solo puntúa un partido del prode `finished` con ambos goles a 90' cargados y con equipo que pasó
 * (docs/40 R4: un partido puntúa completo o no puntúa; un empate sin `pasa` queda en espera). Cancelado,
 * postergado, suspendido, sin jugar o con resultado incompleto no puntúa (aunque tenga un resultado
 * administrativo cargado, docs/37 §5). Sin pronóstico no hay fila: suma 0. `auto` en false
 * (PRODE_RESULTADO_AUTO=off, docs/40 D3) ignora todo lo automático.
 */
export async function puntosPorUsuario(db: Database, filtro: FiltroPuntos = {}, auto = true): Promise<PuntosProde> {
  const local = goles90Local(auto);
  const visitante = goles90Visitante(auto);
  const pasaReal = pasaEfectivo(auto);
  // Del prode es lo vinculado en prode_matches (innerJoin abajo): manual o adoptado de ESPN
  const condiciones: SQL[] = [
    eq(matches.status, "finished"),
    isNotNull(local),
    isNotNull(visitante),
    sql`${puntuaSql(auto)}`,
  ];
  // Sin fase pedida, el prode del piloto: solo los cruces de eliminatoria (docs/41 D2). Con grupo, lo que cuenta
  // en ese grupo (D3): sus competencias si las tiene, y si no, el piloto
  if (filtro.fase !== undefined) condiciones.push(eq(prodeMatches.fase, filtro.fase));
  if (filtro.grupoId !== undefined) condiciones.push(sql`${cuentaEnGrupoSql(filtro.grupoId)}`);
  else if (filtro.fase === undefined) condiciones.push(inArray(prodeMatches.fase, [...FASES_ELIMINATORIA]));
  if (filtro.desde !== undefined) condiciones.push(sql`${matches.dateTime} * 1000 >= ${filtro.desde}`);
  if (filtro.hasta !== undefined) condiciones.push(sql`${matches.dateTime} * 1000 < ${filtro.hasta}`);
  if (filtro.userId !== undefined) condiciones.push(eq(prodePredictions.userId, filtro.userId));
  const delGrupo =
    filtro.grupoId !== undefined
      ? db.select({ userId: prodeGroupMembers.userId }).from(prodeGroupMembers).where(eq(prodeGroupMembers.groupId, filtro.grupoId))
      : null;
  if (delGrupo) condiciones.push(inArray(prodePredictions.userId, delGrupo));

  const [filas, miembros] = await Promise.all([
    db
      .select({
        userId: prodePredictions.userId,
        matchId: prodePredictions.matchId,
        homeGoals: prodePredictions.homeGoals,
        awayGoals: prodePredictions.awayGoals,
        pasaPronostico: prodePredictions.pasa,
        fase: prodeMatches.fase,
        homeScore: local,
        awayScore: visitante,
        pasaReal,
      })
      .from(prodePredictions)
      .innerJoin(matches, eq(matches.id, prodePredictions.matchId))
      .innerJoin(prodeMatches, eq(prodeMatches.matchId, matches.id))
      .where(and(...condiciones)),
    delGrupo ?? Promise.resolve([] as { userId: string }[]),
  ]);

  const partidos: PuntosPartido[] = filas.map((f) => {
    const pasaPronostico = f.pasaPronostico === "home" || f.pasaPronostico === "away" ? f.pasaPronostico : null;
    const { marcador, extra, total } = puntosDelPartido(
      { local: f.homeGoals, visitante: f.awayGoals, pasa: pasaPronostico },
      { local: f.homeScore!, visitante: f.awayScore! },
      // En un liga no hay extra por quién pasa, ni cuando el marcador a 90' tiene ganador
      f.fase === FASE_LIGA ? null : f.pasaReal
    );
    return { userId: f.userId, matchId: f.matchId, fase: f.fase, puntos: total, marcador, extra, exacto: marcador === PUNTOS_EXACTO, acierto: marcador > 0 };
  });

  // Participantes que deben figurar aunque no hayan puntuado (se sumaron tarde o no pronosticaron)
  const base = delGrupo ? miembros.map((m) => m.userId) : filtro.userId !== undefined ? [filtro.userId] : [];
  return { partidos, usuarios: totalizar(partidos, base) };
}

/** Agrega los puntos por usuario. `base` son usuarios que figuran en 0 si no tienen partidos. */
export function totalizar(partidos: PuntosPartido[], base: string[] = []): PuntosUsuario[] {
  const totales = new Map<string, PuntosUsuario>();
  const de = (userId: string) => {
    let t = totales.get(userId);
    if (!t) totales.set(userId, (t = { userId, puntos: 0, exactos: 0, aciertos: 0, pasa: 0 }));
    return t;
  };
  for (const userId of base) de(userId);
  for (const p of partidos) {
    const t = de(p.userId);
    t.puntos += p.puntos;
    if (p.exacto) t.exactos++;
    if (p.acierto) t.aciertos++;
    if (p.extra > 0) t.pasa++;
  }
  return [...totales.values()].sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
}
