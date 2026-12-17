// Métricas de producto para /api/admin/status: solo conteos agregados, nunca ids ni emails.
// Responden "¿funciona?": cuánta gente se registra, cuántos llegan a agregar un partido y cuántos eventos
// mantiene la app. Las bajas no quedan en la base (el borrado es total): se cuentan desde el log
// `account_deleted` (wrangler pages deployment tail o el dashboard de Workers Logs).
import { sql } from "drizzle-orm";
import { matches, prodeMatches } from "../../../drizzle/schema";
import type { Database } from "../db";
import { FASES, FASE_LIGA, esFase, semanaFisture, type Fase } from "../prode/horario";
import { enEsperaSql, goles90Local, goles90Visitante, pasaEfectivo } from "../prode/puntos";
import { SOURCE_MANUAL } from "../prode/reglas";
import { pronosticoAbiertoSql } from "../prode/pronosticos";

const DIA_S = 24 * 60 * 60;

export interface Metricas {
  usuarios: number;
  registrosUltimos7Dias: number;
  registrosUltimos30Dias: number;
  // Siguen al menos un equipo
  usuariosConEquipos: number;
  // Tienen al menos un partido en su calendario (calendar_syncs en synced)
  usuariosConPartidos: number;
  eventosEnCalendarios: number;
  equiposSeguidos: number;
  // Usuarios cuyo calendario perdió acceso y esperan volver a iniciar sesión (docs/17 B4)
  calendariosSinAcceso: number;
  // Usuarios que entraron con el login liviano y todavía no conectaron el calendario (docs/41 D6)
  calendariosNoConectados: number;
  // Piloto del prode (docs/37, docs/38): agregados sin ids, nombres ni códigos de grupo
  prode: MetricasProde;
}

export type PorFase = Record<Fase, number>;

export interface MetricasProde {
  gruposCreados: number;
  // Usuarios distintos con al menos un pronóstico
  participantes: number;
  // Usuarios distintos que pronosticaron en esa fase
  participantesPorFase: PorFase;
  // Pronosticaron en esa fase y en alguna anterior (orden de FASES): señal de retención
  regresanPorFase: PorFase;
  integrantesPorGrupo: { promedio: number; maximo: number };
  // abiertos/cerrados: según se pueda pronosticar; conResultado: finished con goles a 90' cargados
  partidos: { abiertos: number; cerrados: number; conResultado: number };
  pronosticos: number;
  automatizacion: MetricasAutomatizacion;
  // Prode entre amigos (docs/41 §3.4): grupos con competencias y actividad de la semana Fisture
  amigos: MetricasAmigos;
}

/**
 * Prode entre amigos (docs/41 §3.4). La semana es la Fisture (martes a lunes, hora argentina) y un pronóstico
 * es "de la semana" por el inicio de su partido, igual que la tabla del grupo. `gruposActivos`: grupos con
 * competencias con al menos 3 integrantes que pronosticaron esa semana partidos que cuentan en el grupo (sus
 * competencias, desde start_at, sin excluidos). `medianaIntegrantesActivos`: mediana de todos los integrantes
 * de los grupos activos.
 */
export interface MetricasAmigos {
  gruposConCompetencias: number;
  gruposActivos: number;
  medianaIntegrantesActivos: number;
  semana: { personas: number; tambienSemanaAnterior: number };
  // Altas cuyo primer login llegó con `next` a /prode/unirse (users.signup_source = 'invitacion')
  altasPorInvitacion: { total: number; ultimos7Dias: number };
}

/**
 * Resultado automático (docs/40 D5), sobre los partidos adoptados en `finished`. `automaticos`: puntúan sin
 * intervención, por regla. `manuales`: con alguna corrección manual. `corregidos`: de esos, los que difieren
 * de lo leído de ESPN en el marcador o en quién pasó. Los excluidos solo cuentan en `excluidos`.
 */
export interface MetricasAutomatizacion {
  automaticos: { A: number; B: number };
  manuales: number;
  corregidos: number;
  enEspera: number;
  excluidos: number;
  // Partidos `liga` (docs/41 D2), aparte: los números de arriba son solo de los cruces de eliminatoria.
  // adoptados: sin contar los excluidos por el admin; enEspera: misma regla que arriba
  liga: { adoptados: number; enEspera: number };
}

// Las métricas del piloto cuentan solo los cruces de eliminatoria: los partidos `liga` (docs/41 D2) quedan afuera
const EN_FASES = sql.raw(FASES.map((f) => `'${f}'`).join(", "));

const porFaseVacio = (): PorFase => ({ octavos: 0, cuartos: 0, semifinal: 0, final: 0 });

// Posición de la fase en FASES (1..n), para comparar "anterior" en SQL
const ORDEN_FASE = sql.raw(`CASE fase ${FASES.map((f, i) => `WHEN '${f}' THEN ${i + 1}`).join(" ")} ELSE 0 END`);

// Una sola consulta con las mismas expresiones de resultado efectivo que puntúan (puntos.ts). Con
// `auto` en false esas expresiones dan solo lo manual.
async function getMetricasAutomatizacion(db: Database, auto: boolean, ahora: number): Promise<MetricasAutomatizacion> {
  const incluido = sql`${prodeMatches.excludedAt} IS NULL`;
  const manual = sql`((${prodeMatches.homeGoals90} IS NOT NULL AND ${prodeMatches.awayGoals90} IS NOT NULL) OR ${prodeMatches.pasa} IS NOT NULL)`;
  const automatico = (regla: "A" | "B") =>
    sql`SUM(${incluido} AND NOT ${manual} AND ${prodeMatches.autoRegla} = ${regla} AND ${pasaEfectivo(auto)} IS NOT NULL)`;
  // Sin automático (false), el marcador efectivo es el manual; quién pasa, el derivado de él o el cargado a mano
  const golesDistintos = sql`(${prodeMatches.autoHomeGoals90} IS NOT NULL AND ${prodeMatches.autoAwayGoals90} IS NOT NULL
    AND (${goles90Local(false)} <> ${prodeMatches.autoHomeGoals90} OR ${goles90Visitante(false)} <> ${prodeMatches.autoAwayGoals90}))`;
  const pasaDistinto = sql`COALESCE(${pasaEfectivo(false)}, ${prodeMatches.pasa}) <> ${prodeMatches.autoPasa}`;
  const [f] = await db.all<Record<string, number | null>>(sql`
    SELECT
      ${automatico("A")} AS reglaA,
      ${automatico("B")} AS reglaB,
      SUM(${incluido} AND ${manual}) AS manuales,
      SUM(${incluido} AND (${golesDistintos} OR ${pasaDistinto})) AS corregidos,
      SUM(${enEsperaSql(auto, ahora)}) AS enEspera,
      SUM(${prodeMatches.excludedAt} IS NOT NULL) AS excluidos
    FROM ${prodeMatches} JOIN ${matches} ON ${matches.id} = ${prodeMatches.matchId}
    WHERE ${matches.source} IS NOT ${SOURCE_MANUAL} AND ${matches.status} = 'finished' AND ${prodeMatches.fase} IN (${EN_FASES})
  `);
  const [l] = await db.all<Record<string, number | null>>(sql`
    SELECT
      SUM(${prodeMatches.excludedAt} IS NULL) AS adoptados,
      SUM(${enEsperaSql(auto, ahora)}) AS enEspera
    FROM ${prodeMatches} JOIN ${matches} ON ${matches.id} = ${prodeMatches.matchId}
    WHERE ${prodeMatches.fase} = ${FASE_LIGA}
  `);
  return {
    automaticos: { A: Number(f.reglaA ?? 0), B: Number(f.reglaB ?? 0) },
    manuales: Number(f.manuales ?? 0),
    corregidos: Number(f.corregidos ?? 0),
    enEspera: Number(f.enEspera ?? 0),
    excluidos: Number(f.excluidos ?? 0),
    liga: { adoptados: Number(l.adoptados ?? 0), enEspera: Number(l.enEspera ?? 0) },
  };
}

const mediana = (valores: number[]): number => {
  if (valores.length === 0) return 0;
  const orden = [...valores].sort((a, b) => a - b);
  const m = Math.floor(orden.length / 2);
  return orden.length % 2 ? orden[m] : (orden[m - 1] + orden[m]) / 2;
};

// Dos consultas: los escalares (semana, grupos, altas) y las cantidades de integrantes activos de cada grupo activo
// (solo números, para la mediana; la mediana se calcula acá porque SQLite no la trae)
async function getMetricasAmigos(db: Database, ahora: number): Promise<MetricasAmigos> {
  const actual = semanaFisture(ahora);
  const anterior = semanaFisture(actual.desde - 1);
  // matches.date_time está en segundos
  const desde = Math.floor(actual.desde / 1000);
  const hasta = Math.floor(actual.hasta / 1000);
  const desdeAnterior = Math.floor(anterior.desde / 1000);
  // (persona, semana) distintas: esta = 1, anterior = 0
  const pronosticaron = sql`
    SELECT DISTINCT p.user_id AS u, CASE WHEN m.date_time >= ${desde} THEN 1 ELSE 0 END AS actual
    FROM prode_predictions p JOIN matches m ON m.id = p.match_id JOIN prode_matches pm ON pm.match_id = p.match_id
    WHERE m.date_time >= ${desdeAnterior} AND m.date_time < ${hasta} AND pm.excluded_at IS NULL`;
  const [fila] = await db.all<Record<string, number | null>>(sql`
    WITH pw AS (${pronosticaron})
    SELECT
      (SELECT COUNT(DISTINCT group_id) FROM prode_group_leagues) AS conCompetencias,
      (SELECT COUNT(*) FROM pw WHERE actual = 1) AS personas,
      (SELECT COUNT(*) FROM pw a WHERE a.actual = 1 AND EXISTS (SELECT 1 FROM pw b WHERE b.u = a.u AND b.actual = 0)) AS tambien,
      (SELECT COUNT(*) FROM users WHERE signup_source = 'invitacion') AS altas,
      (SELECT COUNT(*) FROM users WHERE signup_source = 'invitacion' AND created_at >= ${Math.floor(ahora / 1000) - 7 * DIA_S}) AS altas7
  `);
  // Activo: al menos 3 integrantes con pronósticos de la semana que cuentan en ese grupo (sus competencias, desde
  // start_at, sin excluidos: como cuentaEnGrupoSql). La mediana es de todos sus integrantes, no solo de los activos
  const activos = await db.all<{ n: number }>(sql`
    WITH activos AS (
      SELECT gm.group_id AS g
      FROM prode_group_members gm
      JOIN prode_groups pg ON pg.id = gm.group_id
      JOIN prode_predictions p ON p.user_id = gm.user_id
      JOIN matches m ON m.id = p.match_id
      JOIN prode_matches pm ON pm.match_id = p.match_id
      JOIN prode_group_leagues gl ON gl.group_id = gm.group_id AND gl.league_id = m.league_id
      WHERE m.date_time >= ${desde} AND m.date_time < ${hasta} AND pm.excluded_at IS NULL
        AND (pg.start_at IS NULL OR m.date_time * 1000 >= pg.start_at)
      GROUP BY gm.group_id HAVING COUNT(DISTINCT gm.user_id) >= 3
    )
    SELECT (SELECT COUNT(*) FROM prode_group_members x WHERE x.group_id = a.g) AS n FROM activos a
  `);
  return {
    gruposConCompetencias: Number(fila.conCompetencias),
    gruposActivos: activos.length,
    medianaIntegrantesActivos: mediana(activos.map((a) => Number(a.n))),
    semana: { personas: Number(fila.personas), tambienSemanaAnterior: Number(fila.tambien) },
    altasPorInvitacion: { total: Number(fila.altas), ultimos7Dias: Number(fila.altas7) },
  };
}

async function getMetricasProde(db: Database, auto: boolean, ahora: number): Promise<MetricasProde> {
  // Dos consultas más la de automatización: los escalares y un GROUP BY por fase (sin N+1 ni filas por usuario hacia afuera)
  const [fila] = await db.all<Record<string, number | null>>(sql`
    SELECT
      (SELECT COUNT(*) FROM prode_groups) AS grupos,
      (SELECT COUNT(DISTINCT p.user_id) FROM prode_predictions p JOIN prode_matches pm ON pm.match_id = p.match_id
        WHERE pm.fase IN (${EN_FASES})) AS participantes,
      (SELECT COUNT(*) FROM prode_predictions p JOIN prode_matches pm ON pm.match_id = p.match_id
        WHERE pm.fase IN (${EN_FASES})) AS pronosticos,
      (SELECT AVG(n) FROM (SELECT COUNT(*) AS n FROM prode_group_members GROUP BY group_id)) AS promedio,
      (SELECT MAX(n) FROM (SELECT COUNT(*) AS n FROM prode_group_members GROUP BY group_id)) AS maximo,
      (SELECT COUNT(*) FROM prode_matches JOIN matches ON matches.id = prode_matches.match_id
        WHERE prode_matches.fase IN (${EN_FASES}) AND ${pronosticoAbiertoSql(ahora)}) AS abiertos,
      (SELECT COUNT(*) FROM prode_matches WHERE fase IN (${EN_FASES})) AS totalPartidos,
      (SELECT COUNT(*) FROM prode_matches JOIN matches ON matches.id = prode_matches.match_id
        WHERE prode_matches.fase IN (${EN_FASES}) AND matches.status = 'finished'
          AND ${goles90Local(auto)} IS NOT NULL
          AND ${goles90Visitante(auto)} IS NOT NULL) AS conResultado
  `);
  const fases = await db.all<{ fase: string; participantes: number; regresan: number }>(sql`
    WITH up AS (
      SELECT DISTINCT p.user_id AS u, pm.fase AS fase, ${ORDEN_FASE} AS ord
      FROM prode_predictions p JOIN prode_matches pm ON pm.match_id = p.match_id
      WHERE pm.fase IN (${EN_FASES})
    )
    SELECT fase, COUNT(*) AS participantes,
      SUM(EXISTS (SELECT 1 FROM up a WHERE a.u = up.u AND a.ord < up.ord)) AS regresan
    FROM up GROUP BY fase
  `);
  const participantesPorFase = porFaseVacio();
  const regresanPorFase = porFaseVacio();
  for (const f of fases) {
    if (!esFase(f.fase)) continue;
    participantesPorFase[f.fase] = Number(f.participantes);
    regresanPorFase[f.fase] = Number(f.regresan);
  }
  return {
    gruposCreados: Number(fila.grupos),
    participantes: Number(fila.participantes),
    participantesPorFase,
    regresanPorFase,
    integrantesPorGrupo: { promedio: Math.round(Number(fila.promedio ?? 0) * 100) / 100, maximo: Number(fila.maximo ?? 0) },
    partidos: { abiertos: Number(fila.abiertos), cerrados: Number(fila.totalPartidos) - Number(fila.abiertos), conResultado: Number(fila.conResultado) },
    pronosticos: Number(fila.pronosticos),
    automatizacion: await getMetricasAutomatizacion(db, auto, ahora),
    amigos: await getMetricasAmigos(db, ahora),
  };
}

export async function getMetricas(db: Database, ahora = Date.now(), resultadoAuto = true): Promise<Metricas> {
  // users.created_at está en segundos
  const hoy = Math.floor(ahora / 1000);
  const prode = await getMetricasProde(db, resultadoAuto, ahora);
  const [fila] = await db.all<Record<Exclude<keyof Metricas, "prode">, number>>(sql`
    SELECT
      (SELECT COUNT(*) FROM users) AS usuarios,
      (SELECT COUNT(*) FROM users WHERE created_at >= ${hoy - 7 * DIA_S}) AS registrosUltimos7Dias,
      (SELECT COUNT(*) FROM users WHERE created_at >= ${hoy - 30 * DIA_S}) AS registrosUltimos30Dias,
      (SELECT COUNT(DISTINCT user_id) FROM user_teams) AS usuariosConEquipos,
      (SELECT COUNT(DISTINCT user_id) FROM calendar_syncs WHERE status = 'synced') AS usuariosConPartidos,
      (SELECT COUNT(*) FROM calendar_syncs WHERE status = 'synced') AS eventosEnCalendarios,
      (SELECT COUNT(*) FROM user_teams) AS equiposSeguidos,
      (SELECT COUNT(*) FROM users WHERE calendar_auth_status = 'reauth_required') AS calendariosSinAcceso,
      (SELECT COUNT(*) FROM users WHERE calendar_auth_status = 'not_connected') AS calendariosNoConectados
  `);
  return {
    usuarios: Number(fila.usuarios),
    registrosUltimos7Dias: Number(fila.registrosUltimos7Dias),
    registrosUltimos30Dias: Number(fila.registrosUltimos30Dias),
    usuariosConEquipos: Number(fila.usuariosConEquipos),
    usuariosConPartidos: Number(fila.usuariosConPartidos),
    eventosEnCalendarios: Number(fila.eventosEnCalendarios),
    equiposSeguidos: Number(fila.equiposSeguidos),
    calendariosSinAcceso: Number(fila.calendariosSinAcceso),
    calendariosNoConectados: Number(fila.calendariosNoConectados),
    prode,
  };
}
