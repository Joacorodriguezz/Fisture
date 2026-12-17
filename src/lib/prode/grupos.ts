// Grupos privados del prode: se crean con un nombre y se entra solo con el código de invitación.
// Los integrantes se ven entre sí sin exponer email ni ids.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db";
import { leagues, prodeGroupLeagues, prodeGroupMembers, prodeGroups, teams, userTeams, users } from "../../../drizzle/schema";
import { validarTextoPublico } from "./nombre-visible";

export const NOMBRE_MIN = 3;
export const NOMBRE_MAX = 40;
// Para quien todavía no eligió nombre visible (users.display_name es null)
export const NOMBRE_GENERICO = "Participante";

// 16 bytes aleatorios (128 bits) en base64url: 22 caracteres, imposible de adivinar
const BYTES_CODIGO = 16;
const FORMATO_CODIGO = /^[A-Za-z0-9_-]{22}$/;

export interface GrupoCreado {
  id: string;
  name: string;
  inviteCode: string;
}

export interface GrupoResumen {
  id: string;
  name: string;
  esDueno: boolean;
  integrantes: number;
}

export interface LigaGrupo {
  id: string;
  name: string;
}

export interface Integrante {
  nombre: string;
  esDueno: boolean;
  esVos: boolean;
}

export interface GrupoDetalle {
  id: string;
  name: string;
  esDueno: boolean;
  // Premio (texto libre) y competencias que cuentan; un grupo del piloto no tiene ninguno de los dos
  premio: string | null;
  ligas: LigaGrupo[];
  // Solo para el dueño: es quien comparte el enlace
  inviteCode?: string;
  // La posición n es la de DELETE .../integrantes/[n]. Nunca ids de usuario (docs/39 D7)
  integrantes: Integrante[];
}

export const PREMIO_MAX = 80;
export const MAX_LIGAS = 15;
// Tope de integrantes por grupo (docs/41 D3); los grupos grandes son la Fase 3
export const MAX_INTEGRANTES = 200;
// external_id (ESPN) de Liga Profesional Argentina: competencia por defecto de quien no sigue ningún equipo
export const LIGA_POR_DEFECTO = "arg.1";

export function normalizarNombre(valor: unknown): string | null {
  // Mismas reglas que el nombre visible (code points, sin invisibles/bidi, sin emails ni URLs), rango propio
  const r = validarTextoPublico(valor, NOMBRE_MIN, NOMBRE_MAX);
  return r.ok ? r.texto : null;
}

export function generarCodigoInvitacion(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(BYTES_CODIGO));
  let binario = "";
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function codigoValido(valor: unknown): valor is string {
  return typeof valor === "string" && FORMATO_CODIGO.test(valor);
}

// Tope de grupos creados por dueño (los grupos a los que solo se une no cuentan)
export const MAX_GRUPOS_POR_DUENO = 10;

export type PremioNormalizado = { ok: true; premio: string | null } | { ok: false };

// Vacío o null = sin premio. Mismas reglas que el nombre visible (sin URLs, emails, invisibles ni bidi)
export function normalizarPremio(valor: unknown): PremioNormalizado {
  if (valor === undefined || valor === null) return { ok: true, premio: null };
  if (typeof valor === "string" && valor.trim() === "") return { ok: true, premio: null };
  const r = validarTextoPublico(valor, 1, PREMIO_MAX);
  return r.ok ? { ok: true, premio: r.texto } : { ok: false };
}

// Devuelve los ids sin repetir si son de 1 a MAX_LIGAS ligas destacadas existentes; null en cualquier otro caso
export async function validarLigas(db: Database, valor: unknown): Promise<string[] | null> {
  if (!Array.isArray(valor) || valor.length === 0 || valor.length > MAX_LIGAS) return null;
  if (!valor.every((v) => typeof v === "string" && v.length > 0 && v.length <= 80)) return null;
  const ids = [...new Set(valor as string[])];
  const filas = await db.select({ id: leagues.id }).from(leagues).where(and(inArray(leagues.id, ids), eq(leagues.isFeatured, true)));
  return filas.length === ids.length ? ids : null;
}

export interface OpcionesGrupo {
  premio?: string | null;
  // Ya validadas con validarLigas. Sin ligas el grupo se crea como en el piloto (solo cruces curados)
  ligas?: string[];
}

// Condición del batch de edición: el grupo sigue siendo del dueño y TODAS las ligas pedidas siguen siendo destacadas.
// Evaluada en cada sentencia del mismo batch (una sola transacción): o se aplica el conjunto completo o nada.
function ligasVigentes(groupId: string, ownerId: string, ids: string[]) {
  return sql`EXISTS (SELECT 1 FROM prode_groups WHERE id = ${groupId} AND owner_id = ${ownerId})
    AND (SELECT count(*) FROM leagues WHERE id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) AND is_featured = 1) = ${ids.length}`;
}

// Inserta las ligas solo si el grupo sigue siendo del dueño y la liga es destacada
function insertarLigas(db: Database, groupId: string, ownerId: string, ids: string[]) {
  return db.insert(prodeGroupLeagues).select(
    sql`SELECT ${groupId}, l.id FROM leagues AS l
      WHERE l.id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) AND l.is_featured = 1
        AND EXISTS (SELECT 1 FROM prode_groups WHERE id = ${groupId} AND owner_id = ${ownerId})`,
  );
}

// null: nombre inválido; "limite": el dueño ya tiene MAX_GRUPOS_POR_DUENO grupos.
// El tope se evalúa dentro del propio INSERT (una sola sentencia atómica): dos creaciones simultáneas no lo superan.
// start_at y updated_at son la creación (docs/41 D3 y D11). La membresía del dueño y las ligas solo se insertan
// si el grupo quedó creado (mismo batch).
export async function crearGrupo(
  db: Database,
  ownerId: string,
  nombre: unknown,
  opciones: OpcionesGrupo = {},
  ahora = Date.now(),
): Promise<GrupoCreado | null | "limite"> {
  const name = normalizarNombre(nombre);
  if (!name) return null;
  const premio = opciones.premio ?? null;
  const ligas = opciones.ligas ?? [];
  const grupo = { id: crypto.randomUUID(), name, inviteCode: generarCodigoInvitacion(), ownerId, createdAt: ahora };
  const [resGrupo] = await db.batch([
    db.insert(prodeGroups).select(
      sql`SELECT ${grupo.id}, ${name}, ${grupo.inviteCode}, ${ownerId}, ${ahora}, ${premio}, ${ahora}, ${ahora}
        WHERE (SELECT count(*) FROM prode_groups WHERE owner_id = ${ownerId}) < ${MAX_GRUPOS_POR_DUENO}`,
    ),
    db.insert(prodeGroupMembers).select(
      sql`SELECT ${grupo.id}, ${ownerId}, ${ahora} WHERE EXISTS (SELECT 1 FROM prode_groups WHERE id = ${grupo.id})`,
    ),
    ...(ligas.length > 0 ? [insertarLigas(db, grupo.id, ownerId, ligas)] : []),
  ]);
  const cambios = (resGrupo as { meta?: { changes?: number } }).meta?.changes ?? 0;
  if (cambios === 0) return "limite";
  return { id: grupo.id, name, inviteCode: grupo.inviteCode };
}

// Competencias que se sugieren al crear (D3): las destacadas de los equipos que sigue el usuario; si no sigue
// ninguno (o ninguna es destacada), Liga Profesional. Usa la competencia de cada equipo (teams.league_id): una
// sola consulta, sin recorrer matches.
export async function ligasSugeridas(db: Database, userId: string): Promise<string[]> {
  const deEquipos = await db
    .selectDistinct({ id: leagues.id })
    .from(userTeams)
    .innerJoin(teams, eq(teams.id, userTeams.teamId))
    .innerJoin(leagues, eq(leagues.id, teams.leagueId))
    .where(and(eq(userTeams.userId, userId), eq(leagues.isFeatured, true)))
    .limit(MAX_LIGAS);
  if (deEquipos.length > 0) return deEquipos.map((l) => l.id);
  const [porDefecto] = await db
    .select({ id: leagues.id })
    .from(leagues)
    .where(and(eq(leagues.externalId, LIGA_POR_DEFECTO), eq(leagues.isFeatured, true)))
    .limit(1);
  return porDefecto ? [porDefecto.id] : [];
}

// Competencias destacadas entre las que se puede elegir
export async function ligasElegibles(db: Database): Promise<LigaGrupo[]> {
  return db.select({ id: leagues.id, name: leagues.name }).from(leagues).where(eq(leagues.isFeatured, true)).orderBy(asc(leagues.name));
}

// Idempotente: unirse dos veces (o el dueño a su propio grupo) no duplica ni falla.
// El tope de MAX_INTEGRANTES se evalúa dentro del propio INSERT (atómico): dos uniones simultáneas no lo superan.
// "lleno": el grupo está completo y el usuario no era integrante.
export async function unirseConCodigo(db: Database, userId: string, codigo: unknown, ahora = Date.now()): Promise<{ id: string; name: string } | null | "lleno"> {
  if (!codigoValido(codigo)) return null;
  const [grupo] = await db
    .select({ id: prodeGroups.id, name: prodeGroups.name })
    .from(prodeGroups)
    .where(eq(prodeGroups.inviteCode, codigo))
    .limit(1);
  if (!grupo) return null;
  const [res] = await db.batch([
    db
      .insert(prodeGroupMembers)
      .select(
        sql`SELECT ${grupo.id}, ${userId}, ${ahora}
          WHERE (SELECT count(*) FROM prode_group_members WHERE group_id = ${grupo.id}) < ${MAX_INTEGRANTES}`,
      )
      .onConflictDoNothing(),
    // Solo si la membresía se insertó recién (changes() es el de la sentencia anterior)
    db.update(prodeGroups).set({ updatedAt: ahora }).where(sql`${prodeGroups.id} = ${grupo.id} AND changes() > 0`),
  ]);
  const cambios = (res as { meta?: { changes?: number } }).meta?.changes ?? 0;
  if (cambios === 0) {
    // Ya era integrante (idempotente) o el grupo está lleno
    const [ya] = await db
      .select({ u: prodeGroupMembers.userId })
      .from(prodeGroupMembers)
      .where(and(eq(prodeGroupMembers.groupId, grupo.id), eq(prodeGroupMembers.userId, userId)))
      .limit(1);
    if (!ya) return "lleno";
  }
  return grupo;
}

export async function misGrupos(db: Database, userId: string): Promise<GrupoResumen[]> {
  const filas = await db
    .select({
      id: prodeGroups.id,
      name: prodeGroups.name,
      ownerId: prodeGroups.ownerId,
      integrantes: sql<number>`(SELECT count(*) FROM prode_group_members AS m2 WHERE m2.group_id = ${prodeGroups.id})`,
    })
    .from(prodeGroupMembers)
    .innerJoin(prodeGroups, eq(prodeGroups.id, prodeGroupMembers.groupId))
    .where(eq(prodeGroupMembers.userId, userId))
    .orderBy(asc(prodeGroupMembers.joinedAt), asc(prodeGroups.name));
  return filas.map((f) => ({ id: f.id, name: f.name, esDueno: f.ownerId === userId, integrantes: Number(f.integrantes) }));
}

// Lista de integrantes en el orden que usa el detalle: la posición n de DELETE .../integrantes/[n]
function integrantesDe(db: Database, groupId: string) {
  return db
    .select({ userId: prodeGroupMembers.userId, displayName: users.displayName })
    .from(prodeGroupMembers)
    .innerJoin(users, eq(users.id, prodeGroupMembers.userId))
    .where(eq(prodeGroupMembers.groupId, groupId))
    .orderBy(asc(prodeGroupMembers.joinedAt), asc(prodeGroupMembers.userId));
}

// null tanto si el grupo no existe como si el usuario no es integrante (el endpoint responde 404 uniforme)
export async function detalleGrupo(db: Database, userId: string, groupId: string): Promise<GrupoDetalle | null> {
  const [grupo] = await db
    .select({ id: prodeGroups.id, name: prodeGroups.name, ownerId: prodeGroups.ownerId, inviteCode: prodeGroups.inviteCode, prize: prodeGroups.prize })
    .from(prodeGroups)
    .innerJoin(prodeGroupMembers, and(eq(prodeGroupMembers.groupId, prodeGroups.id), eq(prodeGroupMembers.userId, userId)))
    .where(eq(prodeGroups.id, groupId))
    .limit(1);
  if (!grupo) return null;

  const [miembros, ligasGrupo] = await Promise.all([
    integrantesDe(db, groupId),
    db
      .select({ id: leagues.id, name: leagues.name })
      .from(prodeGroupLeagues)
      .innerJoin(leagues, eq(leagues.id, prodeGroupLeagues.leagueId))
      .where(eq(prodeGroupLeagues.groupId, groupId))
      .orderBy(asc(leagues.name)),
  ]);

  const esDueno = grupo.ownerId === userId;
  return {
    id: grupo.id,
    name: grupo.name,
    esDueno,
    premio: grupo.prize,
    ligas: ligasGrupo,
    ...(esDueno ? { inviteCode: grupo.inviteCode } : {}),
    integrantes: miembros.map((m) => ({ nombre: m.displayName ?? NOMBRE_GENERICO, esDueno: m.userId === grupo.ownerId, esVos: m.userId === userId })),
  };
}

// Lo mínimo que necesita la página del grupo para elegir su pantalla: el nombre (para compartir) y si el grupo
// tiene competencias (tabla semanal) o es del piloto (ranking de los cruces curados). null si no es integrante.
export async function resumenGrupo(db: Database, userId: string, groupId: string): Promise<{ nombre: string; conLigas: boolean } | null> {
  const [grupo] = await db
    .select({ name: prodeGroups.name, ligas: sql<number>`(SELECT count(*) FROM prode_group_leagues WHERE group_id = ${prodeGroups.id})` })
    .from(prodeGroups)
    .innerJoin(prodeGroupMembers, and(eq(prodeGroupMembers.groupId, prodeGroups.id), eq(prodeGroupMembers.userId, userId)))
    .where(eq(prodeGroups.id, groupId))
    .limit(1);
  return grupo ? { nombre: grupo.name, conLigas: Number(grupo.ligas) > 0 } : null;
}

export interface CambiosGrupo {
  nombre?: string;
  // null = quitar el premio
  premio?: string | null;
  // Reemplaza el conjunto (ya validadas con validarLigas)
  ligas?: string[];
  regenerarCodigo?: boolean;
}

// Solo el dueño. false si el grupo no existe o no es suyo (el endpoint responde el mismo 404 que el GET).
// "ligas_invalidas": alguna liga pedida dejó de ser válida entre la validación y la escritura; no se aplica nada
// del conjunto (el grupo conserva el que tenía, nunca queda vacío; el endpoint responde 409).
// Todo en un batch, cada sentencia condicionada a que siga siendo el dueño; actualiza updated_at.
export async function actualizarGrupo(db: Database, userId: string, groupId: string, cambios: CambiosGrupo, ahora = Date.now()): Promise<boolean | "ligas_invalidas"> {
  const [grupo] = await db
    .select({ id: prodeGroups.id })
    .from(prodeGroups)
    .where(and(eq(prodeGroups.id, groupId), eq(prodeGroups.ownerId, userId)))
    .limit(1);
  if (!grupo) return false;

  const set: Partial<typeof prodeGroups.$inferInsert> = { updatedAt: ahora };
  if (cambios.nombre !== undefined) set.name = cambios.nombre;
  if (cambios.premio !== undefined) set.prize = cambios.premio;
  if (cambios.regenerarCodigo) set.inviteCode = generarCodigoInvitacion();
  const { ligas } = cambios;
  const vigentes = ligas ? ligasVigentes(groupId, userId, ligas) : sql`1`;

  // Primero se agregan las que faltan y después se quitan las que sobran: el grupo nunca queda sin ligas a mitad
  // de camino (un grupo sin ligas se leería como uno del piloto).
  await db.batch([
    db.update(prodeGroups).set(set).where(and(eq(prodeGroups.id, groupId), eq(prodeGroups.ownerId, userId), sql`${vigentes}`)),
    ...(ligas
      ? [
          db
            .insert(prodeGroupLeagues)
            .select(sql`SELECT ${groupId}, l.id FROM leagues AS l WHERE l.id IN (${sql.join(ligas.map((id) => sql`${id}`), sql`, `)}) AND l.is_featured = 1 AND ${vigentes}`)
            .onConflictDoNothing(),
          db
            .delete(prodeGroupLeagues)
            .where(and(eq(prodeGroupLeagues.groupId, groupId), sql`${prodeGroupLeagues.leagueId} NOT IN (${sql.join(ligas.map((id) => sql`${id}`), sql`, `)})`, sql`${vigentes}`)),
        ]
      : []),
  ]);

  if (ligas) {
    // El conjunto final tiene que ser el pedido y el UPDATE tiene que haberse aplicado (lo condiciona `vigentes`):
    // si una liga dejó de ser destacada en el medio, nada cambió y se avisa en vez de responder 200
    const [aplicado] = await db.select({ updatedAt: prodeGroups.updatedAt }).from(prodeGroups).where(eq(prodeGroups.id, groupId)).limit(1);
    if (aplicado?.updatedAt !== ahora) return "ligas_invalidas";
    const quedaron = await db.select({ id: prodeGroupLeagues.leagueId }).from(prodeGroupLeagues).where(eq(prodeGroupLeagues.groupId, groupId));
    if (quedaron.length !== ligas.length || !quedaron.every((l) => ligas.includes(l.id))) return "ligas_invalidas";
  }
  return true;
}

export type ResultadoQuitar = "ok" | "no_encontrado" | "no_permitido" | "dueno_no_sale" | "integrante_cambio";

// Sale del grupo o saca a alguien. `n` es la posición en la lista del detalle (nunca un id de usuario).
// `nombreEsperado` (opcional) es el nombre que el cliente vio en esa posición: si ya no coincide, la lista
// cambió entre la lectura y el pedido y no se borra nada. El dueño saca a cualquiera menos a sí mismo; un
// integrante solo a sí mismo. Un ajeno al grupo recibe "no_encontrado" (404 uniforme).
export async function quitarIntegrante(
  db: Database,
  userId: string,
  groupId: string,
  n: number,
  nombreEsperado?: string,
  ahora = Date.now(),
): Promise<ResultadoQuitar> {
  const [grupo] = await db
    .select({ ownerId: prodeGroups.ownerId })
    .from(prodeGroups)
    .innerJoin(prodeGroupMembers, and(eq(prodeGroupMembers.groupId, prodeGroups.id), eq(prodeGroupMembers.userId, userId)))
    .where(eq(prodeGroups.id, groupId))
    .limit(1);
  if (!grupo) return "no_encontrado";

  const miembros = await integrantesDe(db, groupId);
  const objetivo = Number.isInteger(n) && n >= 0 ? miembros[n] : undefined;
  if (!objetivo) return "no_encontrado";
  if (nombreEsperado !== undefined && (objetivo.displayName ?? NOMBRE_GENERICO) !== nombreEsperado) return "integrante_cambio";

  if (objetivo.userId === grupo.ownerId) return "dueno_no_sale";
  if (grupo.ownerId !== userId && objetivo.userId !== userId) return "no_permitido";

  await db.batch([
    // Nunca borra al dueño aunque la lista haya cambiado entre la lectura y la escritura
    db
      .delete(prodeGroupMembers)
      .where(and(eq(prodeGroupMembers.groupId, groupId), eq(prodeGroupMembers.userId, objetivo.userId), sql`${prodeGroupMembers.userId} != (SELECT owner_id FROM prode_groups WHERE id = ${groupId})`)),
    db.update(prodeGroups).set({ updatedAt: ahora }).where(eq(prodeGroups.id, groupId)),
  ]);
  return "ok";
}

export interface InvitacionPublica {
  id: string;
  nombre: string;
  premio: string | null;
  // Nombres de las competencias destacadas del grupo
  ligas: string[];
}

// Lo que se le muestra a quien llega sin cuenta con un código (docs/41 D10): nombre, premio y competencias, nunca
// integrantes ni ids de usuario. null si el código no existe (o no tiene el formato): el mismo resultado para ambos.
export async function invitacionPublica(db: Database, codigo: unknown): Promise<InvitacionPublica | null> {
  if (!codigoValido(codigo)) return null;
  const [grupo] = await db
    .select({ id: prodeGroups.id, nombre: prodeGroups.name, premio: prodeGroups.prize })
    .from(prodeGroups)
    .where(eq(prodeGroups.inviteCode, codigo))
    .limit(1);
  if (!grupo) return null;
  const ligas = await db
    .select({ name: leagues.name })
    .from(prodeGroupLeagues)
    .innerJoin(leagues, eq(leagues.id, prodeGroupLeagues.leagueId))
    .where(and(eq(prodeGroupLeagues.groupId, grupo.id), eq(leagues.isFeatured, true)))
    .orderBy(asc(leagues.name));
  return { ...grupo, ligas: ligas.map((l) => l.name) };
}
