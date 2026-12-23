# 41 - Prode entre amigos (TDD)

> Technical Design Document. Estado: **aprobado para implementar** (16/12/2026). Es la evolución del prode
> piloto de playoffs: no lo reemplaza, lo generaliza. Reglas del piloto en `docs/37`, lanzamiento y operación
> en `docs/38`, diseño en `docs/39`, resultados automáticos en `docs/40`. Este documento no repite esas
> decisiones: dice qué se reutiliza tal cual, qué cambia y qué es nuevo. Incluye el plan de producto (fases y
> criterios para avanzar); el detalle técnico cubre la Fase 1.

## 1. Contexto y problema

### 1.1 Qué pasa hoy

1. Fisture resuelve "no perderse el partido", y ese dolor es chico. Una búsqueda en X de "me olvidé que
   jugaba" casi no devuelve resultados (16/12/2026), y Promiedos, SofaScore y las apps de los clubes ya
   avisan.
2. El calendario es un producto de un solo jugador: no hay motivo para volver ni para invitar a nadie.
   @fistureapp tiene 3 seguidores, 10 posts y ninguna interacción visible (16/12/2026).
3. Se descartó agregar el canal de TV: la televisación se define pocos días antes y cambia, y cargarla a mano
   no escala.
4. **El prode piloto ya está en producción** (release #117, 16/12/2026): nombre visible, grupos privados con
   invitación, pronósticos con cierre irreversible, puntos 3/1/0 + quién pasa, rankings general, por fase y por
   grupo, y resultados automáticos desde ESPN (`prode-sync.yml`). Pero está atado a los **playoffs del
   Clausura**: solo juegan los cruces que el admin carga o adopta uno por uno (`prode_matches`, `docs/39` D2), y
   el torneo termina en diciembre.

### 1.2 La oportunidad

En Argentina casi todo grupo de amigos, de facultad o de oficina tiene un prode, y alguien lo lleva a mano en
una planilla o en el grupo de WhatsApp: junta los pronósticos, carga los resultados, suma los puntos y publica
la tabla. Ese organizador tiene un problema real que se repite cada fecha.

Fisture ya tiene casi todo para automatizarlo: 15 competencias sincronizadas, el motor del piloto (cierre,
puntos, ranking, resultados a 90' automáticos) y un canal de aviso que ninguna app de prode tiene, el
calendario del usuario. Lo que falta es que el prode deje de depender del admin: que cualquier grupo elija
sus competencias y juegue todos sus partidos, todas las semanas.

### 1.3 La idea

Fisture pasa de "el fixture en tu calendario" a **la previa de cada partido**: cuándo se juega (calendario),
quién acierta (prode) y la tabla para cargar a los amigos (compartir).

Principios:

1. **El grupo es la unidad de crecimiento.** Cada grupo trae entre 5 y 20 personas.
2. **El cliente es el organizador.** Todo lo que hoy hace a mano lo hace Fisture, y el admin de Fisture no
   interviene salvo por excepción (`docs/38` §3.5).
3. **El calendario es la notificación.** Sin app ni push: el evento del partido trae el link para pronosticar.
4. **Fisture alimenta el WhatsApp del grupo, no lo reemplaza.** Sin chat propio: la tabla se comparte al grupo.
5. **Sin plata.** Ni apuestas, ni pozos, ni cuotas, ni tienda de puntos.

### 1.4 Qué se reutiliza del piloto y qué falta

| Pieza | Estado | En este TDD |
| --- | --- | --- |
| Nombre visible (`users.display_name`, `nombre-visible.ts`) | Hecho | Se reutiliza; reemplaza al "apodo" del borrador anterior |
| Pronósticos (`prode_predictions`, PK `(user_id, match_id)`, `guardarPronostico` atómico) | Hecho | Se reutiliza: un pronóstico cuenta en todos los grupos |
| Cierre irreversible (`closed_at`, `cierraPronostico`) | Hecho | Se reutiliza sin cambios |
| Reglas y desempate (`reglas.ts`: 3/1/0, +1 quién pasa, exactos, aciertos) | Hecho | Se reutiliza; quién pasa solo en eliminatorias curadas (D2) |
| Puntos calculados al leer (`puntos.ts`, `docs/39` D1) | Hecho | Se reutiliza; se suma filtro por grupo y por semana |
| Resultado a 90' automático y pasadas (`docs/40`, `prode-sync.yml`) | Hecho | Se reutiliza; las pasadas cubren también los partidos de liga |
| Grupos (`prode_groups`, código de 128 bits, tope 10 por dueño, borrado de cuenta) | Hecho | Se amplía: competencias, premio, inicio, tope de integrantes |
| Ranking general, por fase y por grupo | Hecho | General y por fase quedan para los playoffs; los grupos suman tabla semanal |
| Qué partidos son del prode | Solo los que carga o adopta el admin | **Nuevo**: adopción perezosa al pronosticar (D1) |
| Login | Pide escribir el calendario | **Nuevo**: login liviano (D6) |
| Pronosticar desde la página del partido y desde el calendario | No existe | **Nuevo** (D8) |
| Compartir la tabla | No existe | **Nuevo** (D9) |
| Pronosticar antes de iniciar sesión | No existe | **Nuevo** (D10) |

### 1.5 Brechas en el código actual

1. **El login pide permiso de escritura sobre el calendario** (`lib/auth/iniciar.ts`: `calendar.events` en
   Google y `Calendars.ReadWrite` en Microsoft, con `prompt=consent`). Para un invitado al prode es una barrera:
   le piden editar su calendario para anotar tres resultados. La app de Google está verificada desde el
   05/11/2026, así que no hay tope de 100 usuarios; pedir menos scopes en el login no cambia la configuración
   de la pantalla de consentimiento y no exige reverificar (D6).
2. `registrarLogin` (`lib/auth/identity.ts`) deja `calendar_auth_status = 'ok'` en cada login, sin mirar qué
   scopes se otorgaron.
3. `guardarPronostico` exige que el partido tenga fila en `prode_matches`: hoy no se puede pronosticar un
   partido de liga.
4. Los grupos no tienen competencias, premio ni inicio: cuentan todo el prode.
5. Las páginas con sesión no pasan por la caché del HTML (`docs/35`), y el SSR ya supera a veces los 10 ms de
   CPU del plan Free (`docs/24`). Las pantallas nuevas tienen que ser livianas.

## 2. Objetivos y no objetivos

Objetivos de producto (Fase 1):

- Un organizador arma el prode de su grupo, eligiendo competencias, en menos de un minuto, y no tiene que hacer
  nada más durante el torneo.
- Un invitado pasa del link de WhatsApp a su primer pronóstico en menos de un minuto, sin dar permisos sobre su
  calendario.
- La tabla se actualiza sola la misma noche de cada partido (ya lo hacen las pasadas de `docs/40`).
- Listo para el arranque del torneo argentino 2027.

Objetivos técnicos:

- Que cualquier partido futuro de una competencia destacada se pueda pronosticar, sin carga del admin.
- Grupos con competencias propias, tabla semanal y general, sobre las tablas del piloto (solo migraciones
  aditivas).
- Login sin permisos de calendario, y conexión del calendario como paso aparte.
- Dentro del plan Free: sin subrequests ni lecturas de D1 proporcionales a la cantidad de usuarios.

No objetivos:

- Dinero en cualquier forma: apuestas, pozos administrados por Fisture, cuotas, afiliados de casas de apuestas.
- Tienda o canje de puntos. Premios puestos por Fisture en las fases 1 y 2.
- Chat, app nativa, notificaciones push, resultados minuto a minuto, fantasy, canales de TV.
- Más competencias. Quién pasa en partidos de liga o en cruces de ida y vuelta.
- Cambiar las reglas de puntaje o de cierre del piloto.

## 3. Plan de producto

### 3.1 Fases

| Fase | Qué incluye | Para qué | Cuándo |
| --- | --- | --- | --- |
| 0. Validación | 5 entrevistas a organizadores de prode; probar 3 apps de prode; reclutar 3 a 5 grupos beta. La verificación de Google ya está (05/11/2026) | No construir a ciegas | En paralelo con los pasos 1 a 3 |
| 1. Prode entre amigos | Pronosticar cualquier partido destacado, grupos con competencias, tabla semanal y general, link en el calendario, compartir por WhatsApp, login liviano | Probar que los grupos se arman y vuelven cada semana | Beta a mediados de enero con ligas europeas; lanzamiento con la primera fecha del torneo 2027 |
| 2. Visibilidad afuera de los grupos | "Fisture del día" (ranking diario) con grilla para compartir; pronóstico de la comunidad en las páginas públicas; tabla de hinchadas; imagen de la tabla | Crecer fuera de los grupos: X y Google | Si se cumple el criterio 1 |
| 3. Comunidades y premios | Grupos grandes (peñas, filiales, bares, streamers); premios con sponsor y bases legales | Distribución por comunidades que ya existen | Si se cumple el criterio 2, con revisión legal previa |

### 3.2 "Fisture del día" (Fase 2, fuera de este TDD)

Ranking diario sobre los mismos pronósticos: hasta 5 partidos por día elegidos solos (competencias destacadas,
equipos con más seguidores, prioridad de `docs/36` como desempate). Al terminar, cada uno comparte su resultado
como grilla sin revelar marcadores (🟩 exacto, 🟨 acierto, ⬛ error) y suma una racha. Tendrá su propio TDD.

### 3.3 Premios, en orden

1. **Fase 1: el premio lo pone el grupo.** Texto libre ("el último paga el asado"). Fisture solo muestra la
   tabla.
2. **Fases 1 y 2: reconocimiento.** Campeón de la semana, rachas. Costo cero.
3. **Fase 3: premio con sponsor.** Antes hace falta consultar a un abogado (regulación de juegos de cada
   provincia, LOTBA e IPLyC, aunque la participación sea gratis; impuesto a los premios de concursos deportivos,
   Ley 20.630), bases y condiciones, mayoría de edad y verificación del ganador.

Descartado: canjear puntos por productos (costo futuro, cuentas falsas, riesgo legal).

### 3.4 Métricas y criterios para avanzar

Métrica principal: **personas que pronosticaron en la semana** (semana Fisture, D4).

Se agregan a `metricas.prode` de `/api/admin/status`, agregadas y sin ids (`getMetricasProde`):

- grupos con competencias y grupos activos (al menos 3 integrantes con pronósticos en la semana);
- mediana de integrantes por grupo activo;
- personas que pronosticaron en la semana y cuántas también la semana anterior;
- altas que llegaron por una invitación (primer login con `next` a `/prode/unirse`);
- usuarios con `calendar_auth_status = 'not_connected'`, aparte de `calendariosSinAcceso`;
- partidos de liga adoptados y en espera (se suman a `automatizacion`).

| Criterio | Para pasar a | Umbral inicial |
| --- | --- | --- |
| 1 | Fase 2 | A las 4 semanas del lanzamiento: 15 grupos activos, mediana de 5 integrantes y 50 % de retención semanal |
| 2 | Fase 3 | 100 grupos activos o 1.000 personas por semana |

Si a las 4 semanas hay menos de 5 grupos activos: hablar con 5 personas que abandonaron, corregir el ingreso y
medir 2 semanas más antes de decidir. Los umbrales se ajustan con los datos del primer mes.

### 3.5 Lanzamiento y distribución

- **Beta, a mediados de enero:** 3 a 5 grupos propios con Premier, La Liga y Serie A.
- **Lanzamiento con la primera fecha del torneo 2027** (confirmar cuando AFA publique el fixture).
- **Canales:** grupos propios; filiales y cuentas de hinchas de Estudiantes; grupos de la facultad.
- **@fistureapp:** tabla de hinchadas, el resultado que nadie acertó. Corregir el banner (`fisture.com.ar` →
  `fisture.com`).
- **Visibilidad como desarrollador:** contar la construcción en X y LinkedIn (separar identidad de permisos en
  OAuth; un prode completo dentro del plan gratis de Cloudflare).

## 4. Decisiones

**D1. Adopción perezosa: un partido entra al prode cuando alguien lo pronostica.** Hoy un partido es del prode
si tiene fila en `prode_matches` (`docs/39` D2), y esa fila sostiene el cierre (`closed_at`), el resultado a 90'
y las pasadas. Para no perder nada de eso, `guardarPronostico` crea la fila si falta, en el mismo `db.batch` y
antes del INSERT condicional del pronóstico: `INSERT OR IGNORE INTO prode_matches (match_id, fase, created_at)
SELECT ... FROM matches JOIN leagues WHERE leagues.is_featured = 1 ...` con
`fase = 'liga'`. Solo se adoptan partidos futuros, `scheduled` o `postponed`, de competencias destacadas.

- **Por qué**: el costo (pasadas de `docs/40` D4, lecturas de los pendientes) crece con los partidos que alguien
  pronosticó, no con todo el fixture. Un partido que nadie pronosticó no gasta nada.
- **Descartado**: adoptar en el sync todo el fixture de las competencias destacadas (miles de filas y pasadas
  sin pronósticos); adoptar al crear un grupo (un grupo nuevo sin pronósticos ya generaría pasadas); quitar la
  dependencia de `prode_matches` (habría que reescribir cierre, puntos y pasadas, que funcionan).
- Un partido de ida o vuelta (`RONDA_CON_VUELTA` sobre `matches.round`, `partidos.ts`) también se adopta con `fase = 'liga'`: puntúa el marcador a 90' de ese partido,
  sin quién pasa. La exclusión de `docs/38` §3.4 (`partido_con_vuelta`) sigue valiendo solo para la adopción
  curada con fase de eliminatoria.

**D2. `fase = 'liga'`: sin quién pasa.** Los partidos adoptados por D1 llevan `fase = 'liga'` (la columna es
texto sin `CHECK`; no hace falta migración). En ellos:

- no se pide "¿quién pasa?" al pronosticar un empate, y `pasa` se rechaza (400 `pasa_no_aplica`);
- el partido puntúa con el marcador a 90' efectivo, sin esperar equipo que pasó (R4 de `docs/40` se aplica solo
  a las fases de eliminatoria). Es un cambio en la expresión de `pasaEfectivo` y en la condición de "puntúa" de
  `puntos.ts`, no en `reglas.ts`;
- el ranking general y por fase del piloto **no** los cuentan: siguen siendo el prode de los playoffs curados
  (`fase IN ('octavos','cuartos','semifinal','final')`). La regla del ranking general se escribe explícita.
- Los cruces curados por el admin no cambian.

**D3. Grupos con competencias.** Tabla nueva `prode_group_leagues (group_id, league_id)`. Un partido cuenta en
un grupo si su competencia está en el grupo y su inicio es igual o posterior a `prode_groups.start_at`.

- **Compatibilidad**: un grupo sin competencias (todos los del piloto) sigue contando solo los cruces curados de
  los playoffs, como hoy. Nada del piloto cambia de puntaje.
- `start_at` por defecto es la creación del grupo; `NULL` (grupos del piloto) es "sin límite". Cuentan también
  los pronósticos que un integrante hizo antes de unirse: son válidos porque cerraron antes de cada partido.
- Competencias por defecto de un grupo nuevo: las destacadas de los equipos que sigue el creador; si no sigue
  ninguno, Liga Profesional. Se pueden cambiar al crear y después.
- **Premio**: `prode_groups.prize`, texto libre de hasta 80 caracteres, con la misma validación de
  `nombre-visible.ts` (sin URLs, sin invisibles ni bidi).
- **Tope de integrantes**: 200 por grupo (`MAX_INTEGRANTES`), atómico como el tope de grupos (`docs/39` D8:
  `INSERT ... SELECT ... WHERE (SELECT count(*) ...) < 200`). Los grupos grandes son la Fase 3.
- **Admin = dueño** (`owner_id`, como hoy; un solo admin en la Fase 1). Puede renombrar, cambiar el premio y
  las competencias, regenerar el código y sacar integrantes. Cambiar las competencias reordena la tabla (los
  puntos se calculan al leer); se avisa en la pantalla.

**D4. Semana Fisture de martes a lunes, en hora argentina.** Cada grupo con competencias tiene tabla de la
semana y tabla general. Martes a lunes agrupa las copas de mitad de semana con la fecha local, que va de viernes
a lunes. Función pura `semanaFisture(ms)` en `horario.ts`, que ya maneja la hora argentina.

- **Descartado**: lunes a domingo (parte la fecha argentina en dos) y la "fecha" de cada competencia
  (`matches.round` no es uniforme entre proveedores; se puede sumar para la Liga Profesional en la Fase 2).

**D5. Pronósticos ajenos visibles solo después del inicio.** La vista del grupo muestra los pronósticos de los
demás integrantes solo para partidos cerrados (`cierraPronostico`). La API nunca los devuelve antes.

**D6. Login liviano.** El login pide solo `openid email profile` (Microsoft suma `User.Read`, que exige Graph
para leer `/me`). El calendario se conecta después, desde Configuración, el onboarding o al agregar un partido,
con autorización incremental: en Google, `include_granted_scopes=true` con `calendar.events`; en Microsoft,
consentimiento dinámico de `Calendars.ReadWrite offline_access`. Usa el flujo de vínculo existente
(`iniciarAutorizacion` con un `intent` nuevo, `calendar`) para no duplicar el manejo de estado.

- Un usuario sin permiso de calendario queda con `calendar_auth_status = 'not_connected'` (valor nuevo; la
  columna es texto). La reconciliación ya filtra por `= 'ok'` (`calendar/reconcile.ts`), así que lo saltea.
- `registrarLogin` deja de forzar `'ok'`: lo pone solo si el proveedor otorgó el scope de calendario (Google
  devuelve `scope` en la respuesta de tokens; Microsoft, también). Un usuario con calendario ya conectado que
  vuelve a iniciar sesión con el login liviano **no** pasa a `not_connected`: si no se otorgó el scope en este
  login, el estado no se toca.
- Agregar un partido al calendario sin calendario conectado lleva a "Conectar calendario" y vuelve al partido.
- No cambia la pantalla de consentimiento registrada en Google (mismos scopes declarados): no hay que
  reverificar la app.
- **Descartado**: mantener el login con calendario (barrera para los invitados); cuentas anónimas con apodo y
  cookie (identidad paralela, se pierde al cambiar de navegador, facilita el abuso). Se reevalúa si el login
  resulta la principal caída del embudo.

**D7. Qué partidos ve cada uno en `/prode`.** La lista de pronósticos suma, a los cruces curados, los partidos
futuros (próximos 10 días) de las competencias de sus grupos y de las de los equipos que sigue, tengan o no fila
en `prode_matches`. Es una consulta sobre `matches` por `league_id` y `date_time` con el índice existente, con
tope de 60 partidos. La jornada de `ProdePronosticos` (Hoy, Próxima fecha, Próximos) se reutiliza.

**D8. Pronosticar desde la página del partido y desde el calendario.**

- Página pública del partido: isla `ProdePartido` en `#pronostico` que pide el estado del usuario por API
  (`GET /api/prode/pronosticos?partidos=<id>`). El HTML cacheado sigue igual para todos (`docs/35`).
- La descripción de los eventos nuevos o actualizados suma "Pronosticá: <URL del partido>#pronostico" (con
  `rutaPublica`), y lo mismo el `.ics`. Los eventos existentes no se reescriben: gastaría la capacidad de la
  reconciliación (`docs/17`) en un cambio de texto.
- Se usa `#pronostico` y no un parámetro de query, porque una query no permitida saltea la caché del HTML.

**D9. Compartir.** En la Fase 1, un texto armado para WhatsApp (Web Share API o `wa.me`) con la tabla de la
semana del grupo, armado en el navegador por una función pura `textoParaCompartir(tabla)`. Las imágenes son
Fase 2 y se dibujan en el navegador con canvas, nunca en el Worker (10 ms de CPU).

**D10. Pronosticar antes de iniciar sesión.** El invitado ve el grupo y los partidos en `/prode/unirse/[codigo]`
y carga pronósticos sin cuenta. Se guardan en `localStorage` y se envían al volver del login (`PUT` normal: el
servidor rechaza los cerrados con 409 y la pantalla los informa como no guardados). Así el login llega cuando la
persona ya puso algo de su parte. Es recortable si no llega a tiempo (§8).

**D11. Tabla del grupo calculada al leer, con caché.** La tabla semanal y la general salen de la consulta de
`puntosPorUsuario` con un filtro nuevo de grupo (competencias, `start_at`) y de rango de fechas. Se guarda en la
Cache API con una clave formada por el grupo, la semana, el `id` del último run de `kind = 'prode'` o
`'leagues'` que cambió resultados, y `prode_groups.updated_at` (columna nueva, cambia al entrar o salir alguien
o al editar las competencias). Las visitas repetidas no leen D1.

- **Descartado en la Fase 1**: persistir los puntos (`docs/39` D1 ya lo descartó; corregir un resultado
  tendría que reprocesar).

**D12. Interruptor `PRODE_AMIGOS`.** Variable (`on` por defecto, `off` tras un deploy, como `HTML_CACHE`):
con `off`, `guardarPronostico` no adopta partidos (D1), `/prode` muestra solo los cruces curados y la isla de
la página del partido no se renderiza. El piloto sigue funcionando. Los datos quedan.

**D13. Borrado de cuenta y privacidad.** `deleteAccount` ya borra pronósticos y membresías y transfiere los
grupos (`docs/39` D8); se agrega `prode_group_leagues` por cascada. `/privacidad` explica qué ven los otros
integrantes (nombre visible, pronósticos después del inicio, puntos) y `/terminos`, que Fisture no da premios.

## 5. Modelo de datos

### 5.1 Migración `0024_prode_amigos.sql` (solo agrega)

```sql
CREATE TABLE IF NOT EXISTS prode_group_leagues (
  group_id  TEXT NOT NULL REFERENCES prode_groups(id) ON DELETE CASCADE,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, league_id)
);
CREATE INDEX IF NOT EXISTS prode_group_leagues_league_idx ON prode_group_leagues (league_id);

ALTER TABLE prode_groups ADD COLUMN prize TEXT;          -- hasta 80 caracteres (D3)
ALTER TABLE prode_groups ADD COLUMN start_at INTEGER;    -- ms; NULL = sin límite (grupos del piloto)
ALTER TABLE prode_groups ADD COLUMN updated_at INTEGER;  -- ms; clave de caché (D11)
```

`prode_matches.fase = 'liga'` y `users.calendar_auth_status = 'not_connected'` son valores nuevos en columnas
de texto existentes: no necesitan migración.

### 5.2 Consultas clave

Partidos que cuentan en un grupo (se agrega como filtro a `puntosPorUsuario`):

```sql
-- grupo con competencias
JOIN prode_group_leagues gl ON gl.group_id = :grupo AND gl.league_id = m.league_id
WHERE pm.fase = 'liga' OR pm.fase IN (...)          -- cualquier partido del prode de esas competencias
  AND (g.start_at IS NULL OR m.date_time * 1000 >= g.start_at)
  AND m.date_time * 1000 >= :desde AND m.date_time * 1000 < :hasta   -- semana, si se pide
-- grupo sin competencias (piloto): solo pm.fase IN ('octavos','cuartos','semifinal','final'), como hoy
```

La expresión exacta respeta las unidades de `matches.date_time` que ya usa `puntos.ts`.

## 6. Pantallas y API

Pantallas:

- `/prode`: tus grupos y los partidos para pronosticar (D7). Con sesión.
- `/prode/grupos` (existente): crear un grupo suma competencias (con las sugeridas de D3) y premio opcional.
- `/prode/unirse/[codigo]` (existente): sin sesión muestra el nombre del grupo, cuántos son, el premio y los
  partidos para pronosticar (D10). `noindex`.
- `/prode/grupos/[id]` (existente): suma tabla de la semana (con selector de semana) y general, pronósticos de
  los demás en partidos cerrados (D5), botón de compartir (D9) y, para el dueño, edición.
- Página pública del partido: isla `#pronostico` (D8).
- `/cuenta`: "Conectar calendario" (D6).

API. Todo con `withApi` y política de tasa en `lib/rate-limit/policies.ts`:

| Método y ruta | Cambio | Política |
| --- | --- | --- |
| `PUT /api/prode/pronosticos` | Acepta partidos de competencias destacadas sin fila en `prode_matches` (D1); 400 `pasa_no_aplica` en `liga` | La existente |
| `GET /api/prode/pronosticos?partidos=…` | Nuevo filtro por ids (hasta 20) para la isla del partido | Lectura con sesión |
| `GET /api/prode/partidos` | Nuevo: partidos para pronosticar de D7 | Lectura con sesión |
| `POST /api/prode/grupos` | Suma `ligas` (1 a 15 ids destacados) y `premio` | La existente |
| `PATCH /api/prode/grupos/[id]` | Nuevo: nombre, premio, ligas, `regenerarCodigo` (dueño) | `mutation` |
| `DELETE /api/prode/grupos/[id]/integrantes/[n]` | Nuevo: salir o sacar a alguien (dueño). El integrante se identifica por su posición en la lista del grupo, nunca por id de usuario (`docs/39` D7) | `mutation` |
| `GET /api/prode/grupos/[id]/tabla?semana=…` | Nuevo: tabla semanal o general con la caché de D11 | Lectura con sesión |
| `GET /api/prode/grupos/[id]/pronosticos?partido=…` | Nuevo: pronósticos de los integrantes en un partido cerrado (D5) | Lectura con sesión |
| `GET /api/auth/calendario/[provider]` | Nuevo: autorización incremental del calendario (D6) | La de login |

## 7. Estrategia de tests (test primero)

Rojo, verde, refactor en cada paso, con la D1 efímera de Miniflare como el resto de la suite.

Unitarios:

- `semanaFisture(ms)`: martes 00:00 a lunes 23:59:59 ART, bordes del lunes a la noche y del martes a la
  madrugada, cambio de año.
- `textoParaCompartir(tabla)`: posiciones compartidas, nombres con tildes, largo máximo.
- Validación de premio y de lista de ligas.
- `scopesOtorgados(respuesta)`: detecta el scope de calendario en Google y Microsoft.

Integración:

- Adopción perezosa: pronosticar un partido destacado futuro crea la fila `liga` y el pronóstico en un batch;
  repetir no duplica; un partido no destacado, empezado o cancelado da 409 sin crear la fila; `pasa` en `liga`
  da 400; el piloto sigue igual (un cruce curado no cambia de fase).
- Puntos: un partido `liga` empatado puntúa sin equipo que pasó; un cruce curado empatado sigue esperando; el
  ranking general y por fase no cuentan partidos `liga`.
- Pasadas (`docs/40` D4): un partido `liga` adoptado entra en las pendientes y se confirma con la regla A; el
  presupuesto de subrequests sigue dentro de 45.
- Grupos: crear con ligas y premio; ligas no destacadas, 400; tope de 200 integrantes atómico; solo el dueño
  edita; sacar a alguien; un grupo del piloto sin ligas no cambia su tabla.
- Tabla: filtra competencias, `start_at` y semana; incluye pronósticos anteriores a unirse; desempate de
  `docs/37` §6; la caché se invalida al cambiar resultados, integrantes o ligas.
- Privacidad: antes del cierre la API nunca devuelve pronósticos ajenos; ninguna respuesta lleva ids de usuario
  ni emails.
- Login liviano: sin scope de calendario el usuario nuevo queda `not_connected`; la reconciliación lo saltea;
  conectar el calendario lo pasa a `ok`; un usuario `ok` que entra con el login liviano sigue `ok`.
- Borrado de cuenta: incluye `prode_group_leagues`.
- Regla automática (CLAUDE.md, "Errores de agentes"): si el diseño encuentra un error repetible, se agrega su
  test de lectura de código en `tests/unit/`.

E2E (Playwright, escritorio y móvil, con axe):

- Organizador: crea el grupo con competencias, copia el link y ve la tabla semanal.
- Invitado: abre `/prode/unirse/[codigo]`, pronostica sin cuenta, inicia sesión con el proveedor simulado y
  encuentra sus pronósticos guardados y su nombre en la tabla.
- La página pública del partido sigue saliendo de la caché para anónimos (`x-fisture-cache`) con la isla.

Manual, antes del lanzamiento: abrir el link de invitación desde WhatsApp, Instagram y X en iPhone y Android.
Google bloquea el login en navegadores embebidos (`disallowed_useragent`): si pasa, mostrar "Abrilo en el
navegador".

## 8. Plan de implementación

Cada paso es un PR a `development` (squash and merge), con sus tests escritos primero. Lo implementa el agente
`ejecutor` paso por paso; la sesión principal revisa cada informe y el `revisor` mira el diff antes del PR.

| Paso | Qué | Notas |
| --- | --- | --- |
| 1 | Migración 0024, `fase = 'liga'` en `puntos.ts` (sin quién pasa, fuera del ranking general y por fase), `semanaFisture` | Modelo y reglas; no cambia nada visible |
| 2 | Adopción perezosa en `guardarPronostico` (D1), `pasa_no_aplica`, `GET /api/prode/partidos` y lista de `/prode` (D7), interruptor `PRODE_AMIGOS` (D12) | Ya se puede jugar sin grupos. Verificar que las pasadas cubren los `liga` |
| 3 | Grupos con ligas, premio, `start_at`, tope de integrantes, `PATCH` y sacar integrantes (D3) | |
| 4 | Tabla semanal y general del grupo con caché (D11), pronósticos ajenos tras el cierre (D5), compartir por WhatsApp (D9) | El núcleo del MVP |
| 5 | Isla en la página del partido y link en eventos y `.ics` (D8) | |
| 6 | Login liviano y "Conectar calendario" (D6) | Independiente; actualizar `/ayuda` y `/privacidad` |
| 7 | Pronosticar antes del login (D10) | Recortable |
| 8 | `/privacidad`, `/terminos`, métricas de §3.4, actualización de `docs/37` y `docs/38` | Requisito para abrir al público |
| 9 | Beta privada con 3 a 5 grupos y ligas europeas; correcciones | |

Si no llega a tiempo, se lanza sin el paso 7 (pidiendo el login antes de pronosticar). Los pasos 6 y 8 no se
recortan.

Calendario tentativo, desde el 16/12/2026: pasos 1 a 3 hasta el 5/1; pasos 4 a 8 hasta el 16/1; beta desde el
17/1; lanzamiento con la primera fecha del torneo 2027; criterio 1 a las 4 semanas.

## 9. Despliegue y rollback

- La migración 0024 solo agrega una tabla y tres columnas nullable. `deploy.yml` y `staging.yml` la aplican
  antes del código, y el código anterior la ignora. A diferencia de la 0017, el código nuevo sobre una D1 sin
  la 0024 falla solo en las rutas de grupos, no en todo request con sesión; igual se respeta el orden.
- `PRODE_AMIGOS=off` (D12) vuelve al piloto tras un deploy. Los datos quedan. Los partidos `liga` ya adoptados
  siguen en las pasadas hasta terminar; si hiciera falta cortarlas, `prode:resultado_auto=off` (`docs/40` D3).
- Login liviano: el rollback es volver a pedir los scopes de calendario en el login. Los usuarios con
  `not_connected` conectan el calendario desde `/cuenta`.
- Variables nuevas: `PRODE_AMIGOS` (opcional). Migración nueva: 0024. Se declaran en "Despliegue y riesgos" del
  PR que las introduce.

## 10. Riesgos

| Riesgo | Mitigación |
| --- | --- |
| Muchos partidos `liga` adoptados un fin de semana: las pasadas no entran en 45 subrequests | Las pasadas piden un scoreboard por competencia, no por partido (`docs/40` D4); los partidos de liga terminan en 90' (regla A, sin `summary`). Tope de 3 competencias por corrida: lo pendiente pasa a la siguiente (15 min). Test de presupuesto con 10 partidos de 3 ligas |
| Lecturas de D1 por la consulta de pendientes al crecer `prode_matches` | La consulta filtra por ventana de horario; índice si `wrangler d1 insights` lo pide. Vigilar contra la cuota compartida con staging (memoria del proyecto) |
| Lecturas por las tablas de grupo | Caché de D11; vigilar `/api/admin/status` contra el umbral de `docs/24` |
| ESPN informa mal un resultado de liga | Lista blanca de estados, confirmación en dos lecturas, corrección y `excluir` por excepción (`docs/40`) |
| Google bloquea el login en navegadores embebidos | Prueba manual (§7) y aviso "Abrilo en el navegador" |
| Arranque en frío y semanas sin fútbol local | Ligas europeas y copas, competencias por grupo, lanzamiento con el torneo |
| CPU de 10 ms en páginas con sesión | Islas livianas, cálculos en SQL, caché de la tabla. Si funciona, Workers Paid (USD 5 por mes, `docs/24` §3) |
| Más usuarios con calendario de los que atiende la reconciliación | Palancas de `docs/17`; el login liviano además reduce los calendarios conectados por inercia |
| Nombres de grupo, premios o nombres visibles ofensivos | Grupos privados en la Fase 1; validación existente; en la Fase 2, filtro y botón para reportar |
| Querer hacer todo a la vez | Criterios para avanzar (§3.4); cada fase nueva con su TDD |

## 11. Decisiones abiertas

- ¿Un grupo puede tener más de un admin? (Fase 1: no.)
- ¿Los partidos `liga` deberían sumar quién pasa en las finales a partido único de copas (por ejemplo, la final
  de la Libertadores)? Hoy esas finales se curan a mano con su fase.

## 12. Notas de implementación

Desvíos respecto del diseño, por paso (se completa a medida que se implementa).

**Paso 1 (modelo y reglas)**

- `puntuaSql` es una expresión nueva en `puntos.ts`: un `liga` puntúa con el marcador a 90' efectivo; el resto, con
  el equipo que pasó. `enEsperaSql` la reutiliza.
- Sin fase pedida, `puntosPorUsuario` filtra explícitamente a `FASES_ELIMINATORIA` (así los `liga` quedan fuera del
  ranking general y por fase del piloto).
- `crearGrupo` tuvo que listar las columnas nuevas en su `INSERT ... SELECT` (`prize`, `start_at`, `updated_at`).

**Paso 2 (adopción perezosa y lista)**

- La adopción usa `db.$client.batch`: drizzle no acepta SQL crudo en `db.batch`.
- No se adoptan cruces con `source = 'manual'`.
- La lista de `/prode` es plana: la jornada (Hoy, Próxima fecha, Próximos) no existía en la isla y no se agregó.
- Los `liga` pronosticados se siguen viendo hasta 3 días después del partido.
- `GET /api/prode/mis-puntos?fase=liga` existe y "Tus puntos" suma el prode del piloto y los `liga`.
- Con `PRODE_AMIGOS=off`, un `liga` ya adoptado da 404; un `liga` excluido por el admin no acepta pronósticos.
- El listado admin de partidos muestra también los `liga`.

**Paso 3 (grupos con ligas)**

- `GET /api/prode/ligas` (nuevo, no figuraba en §6): competencias elegibles y las sugeridas. Las sugeridas salen de
  `teams.league_id` (una sola consulta), así que un hincha de Boca no recibe la Libertadores, solo la liga de su equipo.
- El orden de los integrantes es `joined_at` y después `user_id`: la posición `n` de `DELETE .../integrantes/[n]` tiene
  que ser estable.
- Sacar a un integrante exige el `nombre` que el cliente vio en esa posición (400 `falta_nombre`); si ya no coincide,
  409 `integrante_cambio`.
- El paso 3 se escribió sin fase roja (tests y código juntos); los pasos siguientes sí la tuvieron.

**Paso 4 (tabla, pronósticos ajenos y compartir)**

- *Filtro de grupo*: `cuentaEnGrupoSql` (`puntos.ts`) decide en una sola expresión SQL si el grupo tiene competencias
  (liga o eliminatoria de esas competencias desde `start_at`) o es del piloto (solo eliminatoria). `puntosPorUsuario`
  y `rankingProde` aceptan `desde`/`hasta` (ms; `matches.date_time` está en segundos y se multiplica por 1000). Con
  grupo y `fase` juntos rigen los dos filtros. El ranking viejo del grupo (`/ranking`) ahora aplica el mismo filtro.
- *Tabla*: `GET /api/prode/grupos/[id]/tabla?alcance=semana|general&semana=<ms|actual>` (por defecto semana actual).
  Devuelve `{alcance, semana, total, filas, partidos}`; `semana` es `null` en la general. `partidos` (no estaba en
  §6) son los partidos de la semana con pronósticos de integrantes (con equipos, inicio, estado y resultado a 90'):
  la pantalla los necesita para ofrecer "Ver pronósticos" y evita otro endpoint. Tope 60. Las filas no llevan ids; el
  tope de 100 de `recortarRanking` no se aplica (un grupo tiene a lo sumo 200).
- *Caché (D11)*: Cache API con TTL 120 s. Clave: grupo, alcance, inicio de la semana, `prode_groups.updated_at`, id del
  último `sync_runs` de `kind` `prode` o `leagues` con estado `success` o `partial` (un `partial` también escribe
  resultados), `PRODE_RESULTADO_AUTO` y `__BUILD_ID__`. Una sola lectura previa trae pertenencia, `updated_at` y el último
  run, así que una visita repetida hace una lectura liviana a D1 en vez de la consulta de puntos (no cero lecturas: la
  pertenencia hay que comprobarla en cada pedido). El valor cacheado guarda las filas sin `esVos` y, aparte, el id de
  cada fila (`ids`, mismo orden); `esVos` se calcula al leer comparando con el id de quien pregunta, y los ids nunca
  salen en la respuesta. Un valor ilegible se recalcula. Si la caché falla o no existe, se calcula igual.
- *Interruptor*: se reutiliza `HTML_CACHE=off` (rige tras un deploy) en vez de crear `PRODE_TABLA_CACHE`: es el mismo
  patrón y evita una variable más. Tradeoff: apagar la caché del HTML apaga también la de la tabla.
- *Pronósticos ajenos*: `GET /api/prode/grupos/[id]/pronosticos?partido=<id>`. 409 `partido_abierto` sin datos antes
  del cierre (`cierraPronostico` con `closed_at`); 404 uniforme para ajenos; 404 `partido_inexistente` si el partido no
  es del prode; 400 `partido_invalido` sin parámetro. Devuelve `{pronosticos: [{nombre, homeGoals, awayGoals, pasa,
  puntos?}]}` ordenado por puntos y nombre; `puntos` solo si el partido ya puntúa. No restringe el partido a las
  competencias del grupo: lista solo pronósticos de integrantes, ya cerrados.
- *Compartir*: `textoParaCompartir(tabla, {grupo, semana, enlace})` (top 10, "y N más", sin emoji). El enlace es el del
  grupo (`/prode/grupos/[id]`, exige ser integrante), nunca el de invitación. Usa `navigator.share` y, si no existe,
  `wa.me`.
- *Página del grupo*: `resumenGrupo` (`grupos.ts`) decide en el servidor si el grupo tiene ligas: con ligas se monta
  `ProdeTablaGrupo` (Semana/General, flechas sin ir al futuro, partidos con "Ver pronósticos"); sin ligas, el
  `ProdeRanking` de siempre. No se probó con axe: la tabla usa `<th scope>`, `aria-live` y botones de 44 px.
- *Carrera de ligas (hallazgo del paso 3)*: `actualizarGrupo` condiciona el `UPDATE`, el `INSERT OR IGNORE` de las
  ligas nuevas y el `DELETE` de las que sobran a que todas las pedidas sigan siendo destacadas (una sola transacción);
  agrega primero y quita después, así el grupo nunca queda vacío. Después relee el conjunto y, si no es el pedido,
  devuelve `ligas_invalidas` y el PATCH responde 409. `crearGrupo` conserva su condición por liga: ahí una liga que
  deja de ser destacada entre la validación y el INSERT todavía puede dejar el grupo con menos ligas (ventana mínima,
  no corregida).
- *Pendiente*: pruebas manuales de compartir en iPhone y Android; el aviso de "Abrilo en el navegador" es del paso 7.

**Paso 5 (isla en la página del partido y link en el calendario)**

- *GET `?partidos=`*: devuelve `{partidos: [...]}` en el orden pedido y sin repetidos (hasta 20; más da 400
  `demasiados_partidos`, vacío o un id de más de 100 caracteres da 400 `partidos_invalidos`). Un partido es
  `{id, disponible: false}` si no existe, está excluido, es un `liga` con `PRODE_AMIGOS=off` o no se puede
  adoptar (liga no destacada, cruce manual sin vínculo, ya empezado, con `off`). Si está disponible trae `estado`,
  `cierre`, `pidePasa`, `pronostico`, `resultado`, `pasa` y `puntos` (`total`, `marcador`, `extra`, `exacto`). No
  adopta ni escribe: la adopción sigue siendo del `PUT`. La política pasó de ninguna a `prode_lectura` para todo el
  GET (también la lista sin `partidos`), que es lo que decía §6.
- *Isla `ProdePartido`*: el servidor renderiza, igual para todos, el título y "Cargando tu pronóstico…" dentro de
  `<section id="pronostico">`; el resto sale del navegador. Un partido no disponible **no muestra nada** (la isla
  devuelve `null`, incluido el título, así que el bloque se colapsa). Con `client:visible` hay que llegar a la
  sección para que se hidrate; el ancla `#pronostico` lo hace. Cerrado muestra el pronóstico propio sin editar;
  jugado, resultado y puntos (`textoJugado`, en `logica.ts`). Un `liga` no pide quién pasa; un cruce curado sí.
  Sin sesión (401) invita a iniciarla con `loginHref("/partidos/<id>#pronostico")`.
- *`safeNext` conserva el ancla* (`url.hash`): sin eso el login volvía a la página pero no a `#pronostico`. Sigue
  siendo una ruta interna (no cambia lo que se rechaza).
- *Calendario (D8), desvío*: la línea "Pronosticá: ..." entra **solo al crear** el evento (Google y Microsoft) y en
  el `.ics`, no "al crear o actualizar". La descripción y el cuerpo son del usuario desde que se creó el evento
  (`docs/17` D3: el PATCH solo manda título, horario y sede), así que una actualización no puede reescribirlos.
  Tampoco se agrega al adoptar o restaurar un evento existente (mismo PATCH). Con `PRODE_AMIGOS=off` o sin
  `PUBLIC_APP_URL` no hay línea. Se pasa por `ctx.pronostico` de `CalendarClient.create`.
- *Reconciliación*: no cambia. `markOutdatedEvents` y `upToDate` comparan fecha, estado y sede, nunca la
  descripción; un test confirma que un evento sin la línea no se reescribe ni pasa a `needs_update`.
- *La línea aparece en todo evento nuevo*, también en partidos de competencias no destacadas (donde la isla no
  muestra nada). No se condicionó: el calendario no sabe si el partido es adoptable y no se quiso sumar una consulta.
- *Caché del HTML*: sin cambios en `cache-publico`. La sección va igual con y sin sesión (un E2E compara el
  `<section id="pronostico">` de ambas respuestas) y el HTML cacheado no trae datos del usuario. El interruptor se
  lee del entorno, así que `off` rige tras un deploy (nuevo `__BUILD_ID__`).
- *E2E*: escenario `prode-partido` en `scripts/e2e-server.mjs` (competencia destacada e inactiva `pp-liga`, partido
  `partido-prode`, compartido entre usuarios; cada uno pronostica lo suyo).

**Paso 6 (login liviano y "Conectar calendario")**

- *Interruptor*: `LOGIN_LIVIANO` (ausente u otro valor = liviano; `off` = login con calendario como antes). Con `off`
  el callback trata todo login como que otorgó el calendario, aunque el proveedor no informe `scope`: comportamiento
  idéntico al anterior. Rige tras un deploy.
- *Scopes del login*: Google pide `openid email profile` con `include_granted_scopes=true` y **sin** `access_type=offline`
  ni `prompt=consent`: sin calendario no hace falta refresh token, y sin `prompt=consent` no se vuelve a mostrar la
  pantalla de consentimiento en cada ingreso. Si el usuario ya había dado el calendario, el token del login lo sigue
  incluyendo y entonces sí se guardan los tokens (comportamiento de siempre). Microsoft pide `openid email profile
  User.Read` (sin `Calendars.ReadWrite` ni `offline_access`).
- *Vincular no cambia*: `intent: link` sigue pidiendo los scopes de calendario (el TDD solo hablaba del login). Si el
  proveedor no otorga el calendario en ese vínculo, la identidad nueva queda sin tokens. Es una decisión a revisar si se
  quiere que vincular también sea liviano.
- *`otorgaCalendario(provider, respuesta)`* (`identity.ts`) lee `hasScopes()/scopes()` de Arctic (3.7). Sin `scope` en la
  respuesta da `false`. Google acepta `calendar.events` o `calendar`; Microsoft `Calendars.ReadWrite` sin distinguir
  mayúsculas ni el prefijo `https://graph.microsoft.com/`.
- *`registrarLogin`/altas*: reciben `{ calendario }`. Sin calendario no se tocan tokens (identidad ni `users.*`),
  `calendar_auth_status` ni `calendar_reconciled_at`; un usuario nuevo nace `not_connected` y sin tokens (identidad
  incluida: no se guardan access tokens que no sirven). Un usuario legado sin identidad la recibe con los tokens que ya
  tenía en `users.*`, no con los del login liviano (`getValidAccessToken` lee primero la identidad).
- *Conectar*: `GET /api/auth/calendario/[provider]?next=` (política `login`; sin sesión redirige al login) con estado
  `intent: "calendar"` + `userId`. Pide los mismos scopes del login con calendario más `include_granted_scopes=true` en
  Google. El callback exige sesión del mismo usuario y que la identidad devuelta sea suya (si no, `calendario_identidad`,
  genérico, sin crear ni vincular nada); si el usuario destildó el calendario en el consentimiento da
  `calendario_no_otorgado` (si el proveedor no informa scopes se confía en que este flujo lo pidió). Vuelve a `next`
  (`safeNext`, con ancla) o a `/cuenta?calendario=conectado`.
- *Proveedor activo al conectar*: si el proveedor conectado no es `users.provider`, pasa a ser el activo **solo** si el
  usuario está `not_connected` (no hay eventos que queden huérfanos); se actualizan `provider` y `provider_id` y se
  escriben los tokens también en `users.*`. Con `ok` o `reauth_required` y otro proveedor da
  `calendario_otro_proveedor` antes de gastar el código (cambiar de calendario sigue fuera de alcance, `docs/18`). Solo
  se puede conectar un proveedor ya vinculado (identidad propia) o el activo.
- *Gating con `not_connected`*: `POST /api/calendario/sync` (uno o varios) responde 409 `calendario_no_conectado` con el
  `provider` activo, sin llamar al proveedor (tras validar el cuerpo). `PATCH /api/equipos/[id]` con `autoSync: true` da
  el mismo 409 y `POST /api/equipos` sigue al equipo con `autoSync` apagado (no estaba en el TDD: sin eso la UI mostraría un
  auto-sync prendido que no corre). La reconciliación ya filtraba por `= 'ok'`; un test lo fija. `reauth_required`
  no cambia. La UI (`SincronizarPartido`, `SincronizarTodo`, `Segmentado`) muestra `AvisoConectarCalendario` con
  `next` a la página actual; solo aparece tras el intento, no hay prop que lo anticipe.
- *`/cuenta`*: sección "Calendario" (conectado con X / no conectado / hay que volver a autorizar) con "Conectar
  calendario" (uno por proveedor vinculado si es `not_connected`; el activo si es `reauth_required`).
- *Métrica*: `metricas.calendariosNoConectados` en `/api/admin/status`, aparte de `calendariosSinAcceso`.
- *Textos*: `/login` (según `LOGIN_LIVIANO`), `/ayuda` (pregunta nueva y la de permisos) y `/privacidad` (§3).
- *Tests*: `tokensFalsos` (`tests/helpers/id-token.ts`) devuelve por defecto un `scope` con calendario, así los tests
  existentes de login siguen representando "el proveedor otorgó el calendario"; los del login liviano piden
  `SCOPE_SOLO_LOGIN_*`. Los tests de URL del login existentes fijan `LOGIN_LIVIANO: "off"`. E2E: escenario
  `sin-calendario` (usuario `not_connected` sembrado; el E2E no pasa por OAuth).
- *Pendiente*: probar a mano con cuentas reales la respuesta de `scope` de Microsoft (mayúsculas, prefijo) y que un
  usuario Google con calendario previo recibe `calendar.events` con `include_granted_scopes` sin ver el consentimiento.

**Paso 7 (pronosticar antes del login)**

- *Endpoint público*: `GET /api/prode/invitacion/[codigo]` (no figuraba en §6; `GET /api/prode/partidos` pide sesión y
  no sirve a un anónimo). Devuelve `{grupo: {nombre, premio, ligas}, partidos}`: las competencias destacadas del grupo y
  sus partidos con las mismas reglas de D7 (próximos 10 días, sin empezar, no excluidos ni cerrados, tope 60), con la
  forma de `/api/prode/partidos` y `pronostico: null`. Sin integrantes, sin cantidad de integrantes (§6 decía "cuántos
  son"; se omitió a propósito) ni ids de usuario ni el código. Código inexistente, con formato inválido o
  `PRODE_AMIGOS=off` dan el mismo 404 `Invitación inválida`. Política nueva `prode_invitacion_ip` (60 cada 10 min por IP,
  en D1). La lista de `partidosDeLiga` se separó en `partidosDeLigaEn(db, ahora, ligas)` para compartir la consulta.
- *Hallazgo*: el middleware (`decidirAcceso`) responde 401 a toda API fuera de `APIS_PUBLICAS`; el test de integración
  del handler no lo ve (llama al handler sin pasar por el middleware) y lo detectó el E2E. Se agregó `/api/prode/invitacion`
  a `APIS_PUBLICAS` y un test en `guards.test.ts` que exige que el resto del prode siga pidiendo sesión.
- *Borrador* (`lib/prode/borrador.ts`): `localStorage` clave `fisture:prode:borrador:v1`, forma `{v: 1, grupos: {[codigo]:
  [{matchId, golesLocal, golesVisitante, pasa?, titulo}]}}`. `titulo` ("Local vs Visitante") no estaba en el diseño: sirve para
  nombrar el partido en el resumen sin volver a pedir la lista. Valida cada entrada al leer (enteros 0 a 20, `pasa`
  `home|away`), tolera JSON roto y storage bloqueado, y recuerda como mucho 5 invitaciones (`MAX_GRUPOS_BORRADOR`). Nada va
  al servidor antes del login.
- *Envío* (`enviarBorrador`): un `PUT` por partido, en orden, hasta `MAX_ENVIO` = 30 por vuelta (la política `mutation` deja
  60 por minuto y la pantalla comparte el cupo). Guardado: sale del borrador. 409 `pronostico_cerrado` y cualquier otro 4xx:
  "no guardado" (`cerrado` o `error`), sale del borrador. 429, 5xx y fallos de red: quedan para reintentar; un 429 o un 401
  cortan el envío y dejan lo que falta. El resto sobre el tope también queda y se avisa. No cambia el `PUT` ni la adopción:
  el servidor decide.
- *UI*: `/prode/unirse/[codigo]` sin sesión monta `ProdeInvitacion` (grupo, competencias, premio, aclaración de que los
  pronósticos se guardan recién al entrar, aviso si el navegador no deja guardar, "Entrar para guardar" con
  `loginHref(/prode/unirse/<codigo>)`). Reutiliza `TarjetaPartido` (ahora exportada) con la prop `invitado`: en lugar del
  PUT llama a `anotar` y el botón dice "Anotar". Con sesión, `ProdeUnirse` se une como siempre, manda el borrador y, si
  había algo, muestra el resumen (foco en el título, `aria-live`, "Ir al grupo") en vez de redirigir solo; sin borrador
  redirige directo. Con `PRODE_AMIGOS=off` un anónimo sigue yendo al login, como antes.
- *Textos*: el resumen sale de `textoResumenEnvio` (`components/prode/logica.ts`, puro y probado).
- *E2E*: escenarios `prode-previo` y `prode-previo-cerrado` en `scripts/e2e-server.mjs` (grupo ajeno con `pp-liga`; el
  código sale de un hash del id del usuario). "Un partido que cerró entre medio" se prueba con un borrador que incluye
  `prode-cerrado` (cruce que empezó hace 1 h): el rechazo 409 es el real del servidor, no un mock. El login se simula con la
  cookie de sesión, como en el resto de los E2E.
- *Pendiente*: `/ayuda` y `/privacidad` no mencionan el borrador local (no manda datos, pero conviene una línea); no se
  hizo la prueba manual de Safari en modo privado (el aviso de "no se guarda" depende de que `setItem` lance).

**Paso 8 (privacidad, términos, métricas y docs)**

- *Altas por invitación (§3.4)*: no había forma de saberlo, así que se guarda lo mínimo: columna nullable
  `users.signup_source` (migración **0025**, solo aditiva, sin backfill). El callback la escribe con `'invitacion'`
  únicamente cuando **crea** la cuenta y el `next` (ya normalizado por `safeNext`) empieza con `/prode/unirse/`; no
  cambia en logins posteriores. Descartado: inferirlo de `prode_group_members.joined_at` cerca de `created_at` (adivina) y
  un contador en KV (no se puede cruzar con nada). No sale con ids: solo `altasPorInvitacion {total, ultimos7Dias}`.
- *Métricas*: `metricas.prode.amigos` (`gruposConCompetencias`, `gruposActivos`, `medianaIntegrantesActivos`,
  `semana {personas, tambienSemanaAnterior}`, `altasPorInvitacion`) y `automatizacion.liga {adoptados, enEspera}`. Una
  persona es "de la semana" si pronosticó un partido cuyo **inicio** cae en la semana Fisture (`semanaFisture`), como la
  tabla del grupo, no por cuándo cargó el pronóstico. Un grupo es activo si tiene competencias (los del piloto no entran) y
  al menos 3 integrantes con pronóstico en la semana actual. La mediana se calcula en JS sobre los conteos de los grupos
  activos (solo enteros). Costo: dos consultas nuevas para `amigos` y una para `liga`; sin N+1. `automatizacion` de
  arriba sigue siendo solo de eliminatoria (los `liga` van aparte en `liga`, no sumados). `adoptados` no cuenta los
  excluidos. `calendariosNoConectados` ya existía (paso 6).
- *Borrado de cuenta (D13)*: sin cambios de código. Un test nuevo fija que se llevan los pronósticos (también `liga`) y
  que los de otros quedan, y una regla: toda FK a `users` es `CASCADE` salvo `prode_groups.owner_id` (que
  `deleteAccount` transfiere). La FK de `prode_group_leagues` ya era `ON DELETE CASCADE` y D1 tiene las claves foráneas
  activas (el test G5 de RESTRICT lo prueba).
- *Textos legales*: `/privacidad` suma la sección 4 "Prode y grupos con amigos" (lo que ven los integrantes, cuándo se ven
  los pronósticos, grupos privados por enlace, el administrador, qué se borra) y menciona el prode en datos, usos y
  conservación; las secciones siguientes se renumeraron. `/terminos` suma la sección 4 "El prode" (gratuito, sin apuestas,
  Fisture no da ni garantiza premios, convivencia). `LEGAL_ACTUALIZADO` pasó al 16 de diciembre de 2026. No se agregó razón
  social ni jurisdicción nueva. `tests/unit/legales-prode.test.ts` lee las páginas y fija esas frases.
- *Docs*: `docs/37` §8 (reglas de liga y grupos) y `docs/38` §7 (interruptores, métricas, criterios y checklist de la beta).
- *Correcciones de la revisión*: un grupo activo cuenta solo pronósticos de partidos que cuentan en ese grupo (sus
  competencias, desde `start_at`, sin excluidos, como `cuentaEnGrupoSql`); la mediana es de todos los integrantes de
  los grupos activos, como pide §3.4. `signup_source = 'invitacion'` exige que `next` sea exactamente
  `/prode/unirse/<código>` y que el código exista. G8 además falla ante una columna `user_id` u `owner_id` sin FK.
  `/privacidad` dice que los pronósticos ajenos se ven al cerrarse los pronósticos del partido (como tarde, al empezar).
