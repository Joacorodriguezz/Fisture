// Pronósticos del prode: un marcador por usuario y partido, editable hasta el inicio.
// El cierre se decide siempre con la hora del servidor (cierraPronostico, horario.ts): el cuerpo del
// pedido nunca trae la hora, así un formulario enviado tarde se rechaza aunque se haya abierto a tiempo.
import { and, asc, eq, gt, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { leagues, leagueTeams, matches, prodeGroupLeagues, prodeGroupMembers, prodeMatches, prodePredictions, teams, userTeams } from "../../../drizzle/schema";
import type { Database } from "../db";
import { cierraPronostico, ESTADOS_SIN_EMPEZAR, FASE_LIGA, horarioArgentino } from "./horario";
import { listarCruces, type PartidoProde } from "./partidos";
import { goles90Local, goles90Visitante, pasaEfectivo, puntuaSql } from "./puntos";
import { puntosDelPartido, PUNTOS_EXACTO, SOURCE_MANUAL, type Lado } from "./reglas";

const DIA_MS = 86_400_000;
// Ventana y tope de los partidos de liga que se ofrecen sin que nadie los haya pronosticado (docs/41 D7)
export const VENTANA_LIGA_MS = 10 * DIA_MS;
export const MAX_PARTIDOS_LIGA = 60;
// Un liga que el usuario pronosticó sigue en su lista hasta unos días después de jugarse
const RECIENTE_LIGA_MS = 3 * DIA_MS;

export const GOLES_MAX = 20;

export interface Marcador {
  homeGoals: number;
  awayGoals: number;
}

/** Pronóstico guardado: `pasa` solo con empate (con ganador se deriva del marcador); null si no hay (docs/40 R2). */
export interface Pronostico extends Marcador {
  pasa: Lado | null;
}

export type EstadoPronostico = "abierto" | "cerrado" | "jugado";

export interface PartidoConPronostico extends PartidoProde {
  cierre: string; // ISO UTC: el instante del partido, desde el que no se acepta el pronóstico
  estado: EstadoPronostico;
  pronostico: Pronostico | null;
}

export type ResultadoGuardar =
  | { ok: true; pronostico: Pronostico & { matchId: string } }
  | { ok: false; status: 400 | 404 | 409; error: string };

const esLado = (v: unknown): v is Lado => v === "home" || v === "away";

const esGol = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= GOLES_MAX;

export function validarMarcador(home: unknown, away: unknown): Marcador | null {
  return esGol(home) && esGol(away) ? { homeGoals: home, awayGoals: away } : null;
}

export function estadoDe(partido: { dateTime: Date; status: string | null; closedAt?: number | null }, ahora: Date): EstadoPronostico {
  if (partido.status === "finished") return "jugado";
  return cierraPronostico(partido, ahora) ? "cerrado" : "abierto";
}

const CERRADO = { ok: false, status: 409, error: "pronostico_cerrado" } as const;

// Equivalente SQL de !cierraPronostico: el horario de matches se guarda en segundos.
export function pronosticoAbiertoSql(ahoraMs: number) {
  return sql`${prodeMatches.closedAt} IS NULL
    AND (${matches.status} IS NULL OR ${inArray(matches.status, ESTADOS_SIN_EMPEZAR)})
    AND ${matches.dateTime} * 1000 > ${ahoraMs}`;
}

export async function guardarPronostico(
  db: Database,
  userId: string,
  datos: Record<string, unknown>,
  // Solo para tests: sin él, cada comprobación usa la hora del servidor en ese momento
  ahora?: Date,
  // PRODE_AMIGOS (docs/41 D12): en false no se adopta ningún partido
  amigos = true
): Promise<ResultadoGuardar> {
  const { matchId } = datos;
  if (typeof matchId !== "string" || matchId.length === 0) return { ok: false, status: 400, error: "faltan_datos" };
  const marcador = validarMarcador(datos.homeGoals, datos.awayGoals);
  if (!marcador) return { ok: false, status: 400, error: "marcador_invalido" };
  // Quién pasa solo se pide con empate; con ganador se deriva y se guarda null (docs/40 R2)
  const empate = marcador.homeGoals === marcador.awayGoals;
  const [partido] = await db
    .select({
      dateTime: matches.dateTime,
      status: matches.status,
      source: matches.source,
      destacada: leagues.isFeatured,
      closedAt: prodeMatches.closedAt,
      fase: prodeMatches.fase,
    })
    .from(matches)
    .innerJoin(leagues, eq(leagues.id, matches.leagueId))
    .leftJoin(prodeMatches, eq(prodeMatches.matchId, matches.id))
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!partido) return { ok: false, status: 404, error: "partido_inexistente" };
  // Sin fila en prode_matches: adopción perezosa como liga (docs/41 D1). Un cruce manual sin vínculo no se adopta.
  const adopta = partido.fase === null;
  if (adopta && (!amigos || partido.source === SOURCE_MANUAL)) return { ok: false, status: 404, error: "partido_inexistente" };
  // Con PRODE_AMIGOS=off un liga ya adoptado tampoco se pronostica: vuelve el piloto (docs/41 D12)
  if (!amigos && partido.fase === FASE_LIGA) return { ok: false, status: 404, error: "partido_inexistente" };
  if (cierraPronostico(partido, ahora ?? new Date()) || (adopta && !partido.destacada)) return CERRADO;
  const esLiga = adopta || partido.fase === FASE_LIGA;
  // El cierre manda sobre la falta de pasa; estas validaciones van antes de escribir
  // En un liga no se pide quién pasa (docs/41 D2)
  if (esLiga && datos.pasa !== undefined && datos.pasa !== null) return { ok: false, status: 400, error: "pasa_no_aplica" };
  if (!esLiga && empate && !esLado(datos.pasa)) return { ok: false, status: 400, error: "falta_quien_pasa" };
  const pasa: Lado | null = !esLiga && empate ? (datos.pasa as Lado) : null;

  // Cierre atómico: la hora y el estado se vuelven a comprobar en la misma sentencia que escribe, con la
  // hora del servidor al escribir. Un pedido demorado que llega después del inicio, o después de que el
  // admin pasó el partido a live, no afecta ninguna fila (INSERT ... SELECT ... WHERE). Mismo criterio
  // que cierraPronostico: sin empezar es status NULL, scheduled o postponed, date_time > ahora y sin
  // cierre definitivo (closed_at).
  const ms = (ahora ?? new Date()).getTime();
  // La adopción va en el mismo batch y antes del pronóstico, con las mismas condiciones: si el partido dejó de
  // ser adoptable (empezó, se canceló) no crea la fila y el pronóstico no escribe nada.
  const adoptar = db.run(sql`
    INSERT OR IGNORE INTO prode_matches (match_id, fase, created_at)
    SELECT ${matches.id}, ${FASE_LIGA}, ${ms}
    FROM matches
    JOIN leagues ON ${leagues.id} = ${matches.leagueId}
    WHERE ${matches.id} = ${matchId} AND ${leagues.isFeatured} = 1 AND ${matches.source} <> ${SOURCE_MANUAL}
      AND (${matches.status} IS NULL OR ${inArray(matches.status, ESTADOS_SIN_EMPEZAR)})
      AND ${matches.dateTime} * 1000 > ${ms}`);
  const escribir = db.run(sql`
    INSERT INTO prode_predictions (user_id, match_id, home_goals, away_goals, pasa, created_at, updated_at)
    SELECT ${userId}, ${matches.id}, ${marcador.homeGoals}, ${marcador.awayGoals}, ${pasa}, ${ms}, ${ms}
    FROM matches
    JOIN prode_matches ON ${prodeMatches.matchId} = ${matches.id}
    WHERE ${matches.id} = ${matchId} AND ${pronosticoAbiertoSql(ms)} AND ${prodeMatches.excludedAt} IS NULL
    ON CONFLICT (user_id, match_id) DO UPDATE SET
      home_goals = excluded.home_goals,
      away_goals = excluded.away_goals,
      pasa = excluded.pasa,
      updated_at = excluded.updated_at`);
  // drizzle no admite sentencias crudas en db.batch: se arma el batch de D1 con las mismas sentencias
  const preparar = (q: { getQuery(): { sql: string; params: unknown[] } }) => {
    const { sql: texto, params } = q.getQuery();
    return db.$client.prepare(texto).bind(...params);
  };
  const escrito = adopta ? (await db.$client.batch([preparar(adoptar), preparar(escribir)]))[1] : await escribir;
  if (!escrito.meta.changes) return CERRADO;
  return { ok: true, pronostico: { matchId, ...marcador, pasa } };
}

// Partidos del prode con el pronóstico del usuario (o null) y su estado. Una consulta más que
// listarCruces, nunca una por partido.
// Resultado y quién pasó se muestran solo cuando el partido puntúa (finished, marcador efectivo y equipo que
// pasó: docs/40 R4, las mismas condiciones que puntosPorUsuario). `auto` en false: PRODE_RESULTADO_AUTO=off.
// Los partidos de liga adoptados (docs/41 D1) aparecen solo si el usuario los pronosticó y aún son recientes; con
// `amigos` en false (PRODE_AMIGOS=off) no aparece ninguno.
export async function listarPronosticos(db: Database, userId: string, ahora: Date = new Date(), auto = true, amigos = true): Promise<PartidoConPronostico[]> {
  const [partidos, propios] = await Promise.all([
    listarCruces(db, auto),
    db
      .select({ matchId: prodePredictions.matchId, homeGoals: prodePredictions.homeGoals, awayGoals: prodePredictions.awayGoals, pasa: prodePredictions.pasa })
      .from(prodePredictions)
      .where(eq(prodePredictions.userId, userId)),
  ]);
  const visible = (p: PartidoProde) =>
    p.fase !== FASE_LIGA || (amigos && propios.some((x) => x.matchId === p.id) && p.horario.cierraEn >= ahora.getTime() - RECIENTE_LIGA_MS);
  return partidos.filter(visible).map(({ automatico: _automatico, excluido: _excluido, enEspera: _enEspera, pasadaEn: _pasadaEn, ...p }) => {
    // El instante exacto de matches.date_time (horario.iso está truncado al minuto: un adoptado de ESPN
    // puede empezar a las 21:00:45 y cerraría 45 s antes)
    const dateTime = new Date(p.horario.cierraEn);
    const mio = propios.find((x) => x.matchId === p.id);
    // En un liga alcanza el marcador a 90': no hay quién pasa (docs/41 D2, misma regla que puntuaSql)
    const puntua = p.estado === "finished" && p.resultado !== null && (p.fase === FASE_LIGA || p.pasa !== null);
    return {
      ...p,
      resultado: puntua ? p.resultado : null,
      pasa: puntua ? p.pasa : null,
      cierre: dateTime.toISOString(),
      estado: estadoDe({ dateTime, status: p.estado, closedAt: p.cerradoEn }, ahora),
      pronostico: mio ? { homeGoals: mio.homeGoals, awayGoals: mio.awayGoals, pasa: esLado(mio.pasa) ? mio.pasa : null } : null,
    };
  });
}

// Partidos futuros de liga que se ofrecen para pronosticar (docs/41 D7): próximos 10 días de las competencias
// destacadas de los grupos del usuario y de los equipos que sigue, tengan o no fila en prode_matches. Los que
// ya adoptó otro usuario también entran, siempre que no estén cerrados ni excluidos. Una consulta, tope 60.
async function partidosDeLiga(db: Database, userId: string, ahora: Date): Promise<PartidoConPronostico[]> {
  const ligasDeGrupos = db
    .select({ id: prodeGroupLeagues.leagueId })
    .from(prodeGroupLeagues)
    .innerJoin(prodeGroupMembers, eq(prodeGroupMembers.groupId, prodeGroupLeagues.groupId))
    .where(eq(prodeGroupMembers.userId, userId));
  const ligasSeguidas = db
    .select({ id: leagueTeams.leagueId })
    .from(userTeams)
    .innerJoin(leagueTeams, eq(leagueTeams.teamId, userTeams.teamId))
    .where(eq(userTeams.userId, userId));
  return partidosDeLigaEn(db, ahora, or(inArray(matches.leagueId, ligasDeGrupos), inArray(matches.leagueId, ligasSeguidas))!);
}

// Partidos que se ofrecen a quien llega con un código de invitación y todavía no tiene cuenta (docs/41 D10): los
// de las competencias del grupo, con las mismas reglas que partidosDeLiga y sin pronóstico propio.
export async function partidosDeInvitacion(db: Database, groupId: string, ahora: Date): Promise<PartidoConPronostico[]> {
  const ligasDelGrupo = db.select({ id: prodeGroupLeagues.leagueId }).from(prodeGroupLeagues).where(eq(prodeGroupLeagues.groupId, groupId));
  return partidosDeLigaEn(db, ahora, inArray(matches.leagueId, ligasDelGrupo));
}

async function partidosDeLigaEn(db: Database, ahora: Date, ligas: SQL): Promise<PartidoConPronostico[]> {
  const local = alias(teams, "local");
  const visitante = alias(teams, "visitante");
  const filas = await db
    .select({
      id: matches.id,
      dateTime: matches.dateTime,
      competencia: leagues.name,
      localId: local.id,
      localNombre: local.name,
      visitanteId: visitante.id,
      visitanteNombre: visitante.name,
    })
    .from(matches)
    .innerJoin(leagues, eq(leagues.id, matches.leagueId))
    .innerJoin(local, eq(local.id, matches.homeTeamId))
    .innerJoin(visitante, eq(visitante.id, matches.awayTeamId))
    .leftJoin(prodeMatches, eq(prodeMatches.matchId, matches.id))
    .where(
      and(
        eq(leagues.isFeatured, true),
        ne(matches.source, SOURCE_MANUAL),
        or(isNull(matches.status), inArray(matches.status, [...ESTADOS_SIN_EMPEZAR])),
        gt(matches.dateTime, ahora),
        lte(matches.dateTime, new Date(ahora.getTime() + VENTANA_LIGA_MS)),
        or(isNull(prodeMatches.matchId), and(eq(prodeMatches.fase, FASE_LIGA), isNull(prodeMatches.closedAt), isNull(prodeMatches.excludedAt))),
        ligas
      )
    )
    .orderBy(asc(matches.dateTime))
    .limit(MAX_PARTIDOS_LIGA);
  return filas.map((f) => ({
    id: f.id,
    fase: FASE_LIGA,
    faseEtiqueta: null,
    competencia: f.competencia,
    horario: horarioArgentino(f.dateTime),
    local: { id: f.localId, nombre: f.localNombre },
    visitante: { id: f.visitanteId, nombre: f.visitanteNombre },
    resultado: null,
    pasa: null,
    cerradoEn: null,
    cierre: f.dateTime.toISOString(),
    estado: "abierto",
    pronostico: null,
  }));
}

// GET /api/prode/partidos: los cruces curados y los liga pronosticados (listarPronosticos) más los partidos de
// liga por pronosticar, ordenados por horario. Con `amigos` en false (PRODE_AMIGOS=off), solo los curados.
export async function listarParaPronosticar(db: Database, userId: string, ahora: Date = new Date(), auto = true, amigos = true): Promise<PartidoConPronostico[]> {
  const [propios, ofrecidos] = await Promise.all([
    listarPronosticos(db, userId, ahora, auto, amigos),
    amigos ? partidosDeLiga(db, userId, ahora) : [],
  ]);
  const vistos = new Set(propios.map((p) => p.id));
  return [...propios, ...ofrecidos.filter((p) => !vistos.has(p.id))].sort((a, b) => a.horario.cierraEn - b.horario.cierraEn);
}

// Hasta cuántos partidos pide la isla de la página del partido en un solo GET (docs/41 D8)
export const MAX_PARTIDOS_CONSULTA = 20;

export type EstadoParaPartido =
  | { id: string; disponible: false }
  | {
      id: string;
      disponible: true;
      estado: EstadoPronostico;
      cierre: string;
      // Un cruce curado de eliminatoria pide quién pasa con un empate; un liga no (docs/41 D2)
      pidePasa: boolean;
      pronostico: Pronostico | null;
      // Solo con el partido jugado y puntuando (mismas condiciones que puntosPorUsuario)
      resultado: { local: number; visitante: number } | null;
      pasa: Lado | null;
      puntos: { total: number; marcador: number; extra: number; exacto: boolean } | null;
    };

// Estado de cada partido pedido para quien pregunta (docs/41 D8): si se puede pronosticar, su pronóstico y sus puntos.
// Una sola consulta con todos los ids. Nunca adopta ni escribe, y no trae datos de otros usuarios.
// Un partido sin fila es adoptable si lo sería PUT (destacado, no manual, sin empezar); con `amigos` en false
// (PRODE_AMIGOS=off) solo están disponibles los cruces curados. Devuelve en el orden pedido.
export async function estadoParaPartidos(db: Database, userId: string, ids: string[], ahora: Date = new Date(), auto = true, amigos = true): Promise<EstadoParaPartido[]> {
  if (ids.length === 0) return [];
  const filas = await db
    .select({
      id: matches.id,
      dateTime: matches.dateTime,
      status: matches.status,
      source: matches.source,
      destacada: leagues.isFeatured,
      fase: prodeMatches.fase,
      closedAt: prodeMatches.closedAt,
      excluidoAt: prodeMatches.excludedAt,
      local90: goles90Local(auto),
      visitante90: goles90Visitante(auto),
      pasaReal: pasaEfectivo(auto),
      puntua: puntuaSql(auto),
      homeGoals: prodePredictions.homeGoals,
      awayGoals: prodePredictions.awayGoals,
      pasaPronostico: prodePredictions.pasa,
    })
    .from(matches)
    .innerJoin(leagues, eq(leagues.id, matches.leagueId))
    .leftJoin(prodeMatches, eq(prodeMatches.matchId, matches.id))
    .leftJoin(prodePredictions, and(eq(prodePredictions.matchId, matches.id), eq(prodePredictions.userId, userId)))
    .where(inArray(matches.id, ids));
  const porId = new Map(filas.map((f) => [f.id, f]));
  return ids.map((id): EstadoParaPartido => {
    const f = porId.get(id);
    if (!f) return { id, disponible: false };
    const delProde = f.fase !== null;
    const noDisponible = delProde ? (f.fase === FASE_LIGA && !amigos) || f.excluidoAt !== null : !amigos || !f.destacada || f.source === SOURCE_MANUAL;
    if (noDisponible) return { id, disponible: false };
    const estado = estadoDe({ dateTime: f.dateTime, status: f.status, closedAt: f.closedAt }, ahora);
    // Sin fila solo se ofrece lo que todavía se puede adoptar: un partido sin empezar
    if (!delProde && estado !== "abierto") return { id, disponible: false };
    const esLiga = !delProde || f.fase === FASE_LIGA;
    const propio: Pronostico | null = f.homeGoals === null || f.awayGoals === null ? null : { homeGoals: f.homeGoals, awayGoals: f.awayGoals, pasa: esLado(f.pasaPronostico) ? f.pasaPronostico : null };
    const puntua = estado === "jugado" && Boolean(f.puntua) && f.local90 !== null && f.visitante90 !== null;
    const resultado = puntua ? { local: f.local90!, visitante: f.visitante90! } : null;
    const detalle = propio && resultado ? puntosDelPartido({ local: propio.homeGoals, visitante: propio.awayGoals, pasa: propio.pasa }, resultado, esLiga ? null : f.pasaReal) : null;
    return {
      id,
      disponible: true,
      estado,
      cierre: f.dateTime.toISOString(),
      pidePasa: !esLiga,
      pronostico: propio,
      resultado,
      pasa: puntua && !esLiga ? f.pasaReal : null,
      puntos: detalle ? { total: detalle.total, marcador: detalle.marcador, extra: detalle.extra, exacto: detalle.marcador === PUNTOS_EXACTO } : null,
    };
  });
}
