# TDD: Prode entre amigos

> Technical Design Document. Estado: **pendiente de aprobación**. Incluye el plan de producto (por qué,
> fases y criterios para avanzar). El detalle técnico cubre la Fase 1; las fases 2 y 3 tendrán su propio
> TDD si se cumple el criterio para pasar a cada una.

## 1. Contexto y problema

### 1.1 Qué pasa hoy

1. Fisture resuelve "no perderse el partido", y ese dolor es chico. Una búsqueda en X de "me olvidé que
   jugaba" casi no devuelve resultados (16/12/2026), y Promiedos, SofaScore y las apps de los clubes ya
   avisan.
2. Es un producto de un solo jugador: conectás tu calendario y no hay motivo para volver ni para invitar a
   nadie. No tiene un mecanismo de crecimiento propio. @fistureapp tiene 3 seguidores, 10 posts y ninguna
   interacción visible (16/12/2026).
3. Se descartó agregar el canal de TV: la televisación se define pocos días antes y cambia, y cargarla a mano
   no escala.

### 1.2 La oportunidad

En Argentina casi todo grupo de amigos, de facultad o de oficina tiene un prode, y alguien lo lleva a mano en
una planilla o en el grupo de WhatsApp: junta los pronósticos, carga los resultados, suma los puntos y publica
la tabla. Ese organizador tiene un problema real que se repite cada fecha.

Fisture ya tiene casi todo para automatizarlo: partidos y resultados de 15 competencias sincronizados a diario
(`matches.home_score`, `away_score`, `status`), páginas públicas de cada partido y un canal de aviso que
ninguna app de prode tiene, el calendario del usuario.

### 1.3 La idea

Fisture pasa de "el fixture en tu calendario" a **la previa de cada partido**: cuándo se juega (calendario),
quién acierta (prode) y la tabla para cargar a los amigos (compartir). El calendario sigue siendo la base; el
prode le da a la gente un motivo para volver y para invitar a otros.

Principios:

1. **El grupo es la unidad de crecimiento.** Cada grupo trae entre 5 y 20 personas.
2. **El cliente es el organizador.** Todo lo que hoy hace a mano lo hace Fisture.
3. **El calendario es la notificación.** Sin app ni push: el evento del partido trae el link para
   pronosticar y el recordatorio que ya existe sirve de aviso.
4. **Fisture alimenta el WhatsApp del grupo, no lo reemplaza.** Sin chat propio: la tabla se comparte al grupo.
5. **Sin plata.** Ni apuestas, ni pozos, ni cuotas, ni tienda de puntos. Los premios llegan al final y los pone
   otro.

### 1.4 Brechas en el código actual

1. **El login pide permiso de escritura sobre el calendario** (`lib/auth/iniciar.ts`: `calendar.events` en
   Google y `Calendars.ReadWrite` en Microsoft, con `prompt=consent`). Para un invitado al prode es una
   barrera fuerte: le piden editar su calendario para anotar tres resultados. Además, `calendar.events` es un
   scope sensible: si la app de Google no está verificada, Google muestra la pantalla de app no verificada y
   limita los usuarios nuevos a 100. **A confirmar en el paso 0.**
2. `registrarLogin` (`lib/auth/identity.ts`) deja `calendar_auth_status = 'ok'` en cada login, sin mirar qué
   scopes se otorgaron.
3. Los resultados se actualizan una vez por día (`sync-cron.yml`, 6:00 ART). Para un prode, la tabla se tiene
   que mover la misma noche.
4. No hay modelo de pronósticos ni de grupos. El borrado de cuenta (`lib/db/account.ts`) y `/privacidad` no
   los contemplan.
5. Las páginas con sesión no pasan por la caché del HTML (docs/35), y el SSR ya supera a veces los 10 ms de
   CPU del plan Free (docs/24). Las pantallas nuevas tienen que ser livianas.

Relevado contra ESPN (16/12/2026): `scoreboard?dates=AAAAMMDD` devuelve los partidos de un día (5 de la
Premier el 13/12, con `STATUS_FULL_TIME`). El rango `dates=AAAAMMDD-AAAAMMDD` devuelve 0 eventos, así que el
job de resultados tiene que pedir día por día.

## 2. Objetivos y no objetivos

Objetivos de producto (Fase 1):

- Un organizador arma el prode de su grupo en menos de un minuto y no tiene que hacer nada más durante el
  torneo.
- Un invitado pasa del link de WhatsApp a su primer pronóstico en menos de un minuto, sin dar permisos sobre su
  calendario.
- La tabla se actualiza sola la misma noche de cada partido.
- El producto está listo para el arranque del torneo argentino 2027.

Objetivos técnicos:

- Login sin permisos de calendario, y conexión del calendario como paso aparte.
- Pronósticos, grupos, tablas y puntuación automática sobre la D1 y el sync existentes, dentro del plan Free.
- Resultados con menos de una hora de demora.

No objetivos:

- Dinero en cualquier forma: apuestas, pozos administrados por Fisture, cuotas, afiliados de casas de apuestas.
- Tienda o canje de puntos.
- Premios puestos por Fisture en las fases 1 y 2.
- Chat, app nativa, notificaciones push, resultados minuto a minuto, fantasy al estilo Gran DT, canales de TV.
- Más competencias.

## 3. Plan de producto

### 3.1 Fases

| Fase | Qué incluye | Para qué | Cuándo |
| --- | --- | --- | --- |
| 0. Validación | 5 entrevistas a organizadores de prode; probar 3 apps de prode y el Gran DT; confirmar la verificación de la app de Google; reclutar 3 a 5 grupos beta | No construir a ciegas | 16 al 22/12 |
| 1. Prode entre amigos | Login liviano, pronósticos, grupos por link, tabla semanal y general, puntuación automática, link en el calendario, compartir la tabla por WhatsApp | Probar que los grupos se arman y vuelven cada semana | Beta a mediados de enero con ligas europeas; lanzamiento con la primera fecha del torneo 2027 |
| 2. Visibilidad afuera de los grupos | "Fisture del día" (ranking diario) con resultado para compartir; pronóstico de la comunidad en las páginas públicas; tabla de hinchadas; imagen de la tabla | Crecer fuera de los grupos: X y Google | Si se cumple el criterio 1 (unas 4 semanas después del lanzamiento) |
| 3. Comunidades y premios | Grupos grandes para peñas, filiales, bares y streamers, con una vista para mostrar en transmisiones; premios con sponsor y bases legales | Distribución por comunidades que ya existen; premios sin riesgo | Si se cumple el criterio 2, con revisión legal previa |

### 3.2 "Fisture del día" (Fase 2)

Es el ranking diario, pensado para que circule en X:

- Cada día, hasta 5 partidos elegidos solos: los de las competencias destacadas cuyos equipos tienen más
  seguidores entre los usuarios, con la prioridad de docs/36 como desempate. Todos pronostican los mismos
  partidos, así el ranking del día es justo.
- Usa los mismos pronósticos del prode; no es un juego aparte.
- Al terminar los partidos, cada uno comparte su resultado como grilla, sin revelar los marcadores:

  ```
  Fisture del día · 16/12 · 7 pts
  🟩🟨⬛🟨🟩
  fisture.com/dia
  ```

  🟩 resultado exacto, 🟨 ganador o empate acertado, ⬛ error.
- Racha de días seguidos jugando.
- Un día sin partidos destacados no tiene desafío, y la racha no se corta.

### 3.3 Premios, en orden

1. **Fase 1: el premio lo pone el grupo.** Un campo de texto libre ("el último paga el asado"). Fisture solo
   muestra la tabla: sin costo y sin riesgo legal.
2. **Fases 1 y 2: reconocimiento.** Campeón de la semana, rachas e insignias. Costo cero.
3. **Fase 3: premio con sponsor.** Por ejemplo, una camiseta por torneo para el primero del ranking general,
   puesta por una tienda de deportes o un bar. Antes de lanzarlo hace falta:
   - consultar a un abogado. En Argentina, dar premios por pronosticar resultados puede caer bajo la
     regulación de juegos de cada provincia (LOTBA en CABA, IPLyC en Buenos Aires) aunque la participación sea
     gratis, y existe un impuesto específico a los premios de concursos deportivos (Ley 20.630);
   - bases y condiciones, participación gratuita y mayoría de edad para recibir el premio;
   - verificar al ganador (identidad al entregar) y tener reglas contra las cuentas múltiples.

Descartado: canjear puntos por productos. Cada punto acumulado se vuelve un costo futuro, incentiva a abrir
cuentas falsas y complica la parte legal.

### 3.4 Métricas y criterios para avanzar

Métrica principal: **personas que pronosticaron en la semana** (semana Fisture, D9).

Se agregan a `/api/admin/status`, agregadas y sin ids (`lib/observability/metricas.ts`):

- grupos creados y grupos activos (al menos 3 miembros con pronósticos en la semana);
- mediana de miembros por grupo activo;
- personas que pronosticaron en la semana, y cuántas de ellas también lo hicieron la semana anterior;
- altas que llegaron por una invitación;
- usuarios del prode que además conectaron el calendario;
- usuarios con `calendar_auth_status = 'not_connected'`, aparte de `calendariosSinAcceso`.

| Criterio | Para pasar a | Umbral inicial |
| --- | --- | --- |
| 1 | Fase 2 | A las 4 semanas del lanzamiento: 15 grupos activos, mediana de 5 miembros y 50 % de retención semanal |
| 2 | Fase 3 | 100 grupos activos o 1.000 personas por semana |

Si a las 4 semanas hay menos de 5 grupos activos: hablar con 5 personas que abandonaron, corregir el ingreso y
medir 2 semanas más antes de decidir si seguir. Los umbrales son un punto de partida y se ajustan con los datos
del primer mes.

### 3.5 Lanzamiento y distribución

- **Beta, a mediados de enero:** 3 a 5 grupos propios (amigos, facultad, trabajo) con Premier, La Liga y
  Serie A, que juegan en enero.
- **Lanzamiento con la primera fecha del torneo 2027.** Confirmar la fecha cuando AFA publique el fixture
  (suele ser a fines de enero). Es cuando los grupos arman su prode nuevo.
- **Canales:** grupos propios; filiales y cuentas de hinchas de Estudiantes, donde la historia de origen hace
  creíble el producto; grupos de la facultad.
- **@fistureapp:** dejar los posts de "hoy juega X". Publicar la tabla de hinchadas, el resultado que nadie
  acertó y las grillas del Fisture del día (Fase 2). Corregir el banner, que dice `fisture.com.ar` en lugar de
  `fisture.com`.
- **Visibilidad como desarrollador:** contar la construcción en X y LinkedIn. Temas posibles: separar
  identidad de permisos en OAuth, corregir miles de pronósticos con un solo `UPDATE` en D1, un prode completo
  dentro del plan gratis de Cloudflare. El repo es público, así que el README y los TDD funcionan como
  portfolio.

## 4. Decisiones

**D1. Un pronóstico por persona y partido, que cuenta en todos sus grupos.** Tabla `predictions` con clave
`(user_id, match_id)`. Cada grupo filtra qué partidos cuentan (D8). Descartado: pronósticos por grupo, porque
obliga a cargar lo mismo varias veces, permite cubrirse con resultados distintos en cada grupo y multiplica
las escrituras.

**D2. Puntaje.** Resultado exacto, 3 puntos; ganador o empate acertado, 1; cualquier otro caso, 0. Cuenta el
marcador final que informa la fuente, con alargue si lo hubo y sin penales (a verificar en el paso 4 con un
partido de copa real). Desempate en la tabla: más resultados exactos; si siguen iguales, comparten el puesto.
Descartado para la Fase 1: bonus por diferencia de gol y comodines. Son más reglas para explicar; se evalúan
en la Fase 2.

**D3. Cierre al inicio del partido.** El servidor rechaza crear o cambiar un pronóstico (409) si
`ahora >= matches.date_time` o si el estado no es `scheduled`. Como un adelanto de horario puede llegar tarde
por el sync, al puntuar se vuelve a validar contra el horario final: un pronóstico con `updated_at` posterior
al inicio real queda anulado. Si el partido se posterga, el pronóstico sigue valiendo y se puede cambiar hasta
el nuevo inicio. Si se cancela, queda anulado: no suma ni cuenta como error. `predictions.updated_at` se
guarda en segundos, igual que `matches.date_time`, para poder compararlos.

**D4. Pronósticos ajenos ocultos hasta el inicio.** La API del grupo devuelve los pronósticos de los demás
miembros solo para partidos ya empezados. Evita que alguien copie.

**D5. Login liviano.** El login pide solo `openid email profile` (Microsoft suma `User.Read`, que exige Graph
para leer `/me`). El calendario se conecta después, desde Configuración, el onboarding o al agregar un
partido, con autorización incremental: en Google, `include_granted_scopes=true`; en Microsoft, consentimiento
dinámico de `Calendars.ReadWrite offline_access`. Un usuario sin permiso de calendario queda con
`calendar_auth_status = 'not_connected'` (valor nuevo; la columna es texto y no necesita migración). La
reconciliación ya filtra por `= 'ok'` (`calendar/reconcile.ts`), así que lo saltea sin cambios.
`registrarLogin` deja de forzar `'ok'`: lo pone solo si el proveedor otorgó el scope de calendario. Es un paso
independiente y también mejora el producto actual, porque permite seguir equipos antes de dar permisos.

- Descartado: mantener el login con calendario. Es una barrera para los invitados y expone al tope de usuarios
  de las apps no verificadas.
- Descartado por ahora: cuentas anónimas con apodo y cookie. Crean una identidad paralela, se pierden al
  cambiar de navegador y facilitan el abuso. Se reevalúa si el login resulta la principal caída del embudo.

**D6. Pronosticar antes de iniciar sesión.** El invitado ve el grupo y los partidos y carga sus pronósticos
sin cuenta. Se guardan en `localStorage` y se envían al volver del login. Los partidos que empezaron mientras
tanto se informan como no guardados. Así el login llega cuando la persona ya puso algo de su parte.

**D7. Grupos privados por link.** Código de invitación aleatorio de 10 caracteres en base32 (50 bits, no se
puede adivinar), que el admin puede regenerar. El creador es admin: renombra, edita el premio y las
competencias, regenera el código y saca miembros. Tope de 200 miembros en la Fase 1; los grupos grandes son la
Fase 3. Las páginas de grupo y de invitación llevan `noindex` y nunca pasan por la caché del HTML.

**D8. Qué partidos cuentan en un grupo.** Los de las competencias que elige el grupo, con inicio posterior a
`start_at` (por defecto, la creación del grupo). También cuentan los pronósticos que un miembro hizo antes de
unirse: son válidos porque cerraron antes de cada partido.

**D9. Semana Fisture de martes a lunes, en hora argentina.** Hay tabla de la semana y tabla general. Martes a
lunes agrupa las copas de mitad de semana con la fecha local, que va de viernes a lunes. Descartado: lunes a
domingo, que parte la fecha argentina en dos; y la "fecha" de cada competencia, porque `matches.round` no es
uniforme entre competencias (se puede sumar para la Liga Profesional en la Fase 2).

**D10. Job de resultados.** Nuevo workflow `resultados.yml`, cada 30 minutos entre las 12:00 y las 03:00 ART,
que llama a `POST /api/admin/sync` con `{"resultados": true}`. Busca en D1 los partidos que empezaron hace
menos de 6 horas y no terminaron, y los que empiezan en las próximas 3 horas (para detectar cambios de
horario). Pide a ESPN una vez por competencia y día (`dates=AAAAMMDD`) y actualiza solo esos partidos. Queda
en `sync_runs` con `kind = 'results'`. En `/api/health` es informativo (`checks.results`), como mucho llega a
`degraded` y nunca da 503, igual que los calendarios en docs/17. Costo estimado: de 3 a 8 pedidos a ESPN por
corrida en días con partidos (hoy son unos 90 por día) y ninguno en días sin partidos. GitHub Actions no cuesta
nada porque el repo es público. Los cron de GitHub pueden demorarse; con esta tolerancia no importa.

**D11. Puntuación set-based e idempotente.** Después de cada corrida, diaria o de resultados, un solo
`UPDATE predictions ... FROM matches` puntúa los pronósticos de los partidos cuyo estado o marcador cambió en
esa corrida (el sync ya los conoce: `cambios` en `syncPartidos`). Si la fuente corrige un resultado, la
corrida siguiente lo vuelve a puntuar. Un endpoint admin fija un resultado a mano si ESPN se equivoca: marca
`matches.manual_result = 1`, que hace que el sync no pise el marcador, y repuntúa el partido.

**D12. Tablas calculadas al leer, con caché.** La tabla de un grupo sale de una sola consulta (§5.2) y se
guarda en la Cache API con una clave formada por el grupo, la versión de puntaje (id del último run que
puntuó) y `prode_groups.updated_at`, que se actualiza cuando entra o sale alguien. Solo cambia cuando se
puntúa o cambian los miembros, así que las visitas repetidas no leen D1. Descartado en la Fase 1: tablas
materializadas, que suman escrituras y código cuando todavía hay pocos usuarios.

**D13. Link para pronosticar desde el calendario.** La descripción de los eventos nuevos o actualizados suma
"Pronosticá: fisture.com/partidos/<id>#pronostico" (armado con `rutaPublica`), y lo mismo el `.ics`. Los
eventos existentes no se reescriben: sería gastar la capacidad de la reconciliación (120 a 160 usuarios con
trabajo por día, docs/17) en un cambio de texto. Se usa `#pronostico` y no un parámetro de query, porque una
query no permitida saltea la caché del HTML público (docs/35). El widget de pronóstico es una isla que pide el
estado del usuario por API, y el HTML cacheado sigue siendo igual para todos.

**D14. Compartir.** En la Fase 1, un texto armado para WhatsApp (Web Share API o `wa.me`) con la tabla de la
semana. En la Fase 2, una imagen dibujada en el navegador con canvas. Las imágenes nunca se generan en el
Worker: no entran en los 10 ms de CPU del plan Free.

**D15. Apodo.** Nueva columna `users.nickname`. Por defecto, el nombre y la inicial del apellido. Las tablas
muestran el apodo, nunca el email.

**D16. Borrado de cuenta.** `deleteAccount` borra los pronósticos y las membresías. Los grupos que
administraba la persona pasan al miembro más antiguo, y si quedan vacíos se borran. `/privacidad` explica qué
ven los otros miembros y `/terminos`, que Fisture no da premios.

**D17. Interruptor.** `PRODE=off`, que rige tras un deploy como `HTML_CACHE`, oculta la navegación y las
páginas del prode y hace que el endpoint de resultados no haga nada.

## 5. Modelo de datos

### 5.1 Migración `0017_prode.sql` (solo agrega)

```sql
CREATE TABLE predictions (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id    TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  home_goals  INTEGER NOT NULL CHECK (home_goals BETWEEN 0 AND 20),
  away_goals  INTEGER NOT NULL CHECK (away_goals BETWEEN 0 AND 20),
  created_at  INTEGER NOT NULL,  -- segundos
  updated_at  INTEGER NOT NULL,  -- segundos (D3)
  points      INTEGER,           -- NULL con scored_at NULL: sin puntuar; con scored_at: anulado
  scored_at   INTEGER,
  PRIMARY KEY (user_id, match_id)
);
CREATE INDEX idx_predictions_match ON predictions(match_id);

CREATE TABLE prode_groups (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,     -- hasta 40 caracteres
  invite_code TEXT NOT NULL UNIQUE,
  owner_id    TEXT NOT NULL REFERENCES users(id),
  prize       TEXT,              -- texto libre, hasta 80 caracteres (§3.3)
  start_at    INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL   -- también cambia al entrar o salir un miembro (D12)
);

CREATE TABLE prode_group_leagues (
  group_id  TEXT NOT NULL REFERENCES prode_groups(id) ON DELETE CASCADE,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, league_id)
);

CREATE TABLE prode_group_members (
  group_id  TEXT NOT NULL REFERENCES prode_groups(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL DEFAULT 'member',  -- 'admin' | 'member'
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX idx_prode_members_user ON prode_group_members(user_id);

ALTER TABLE users ADD COLUMN nickname TEXT;
ALTER TABLE matches ADD COLUMN manual_result INTEGER NOT NULL DEFAULT 0;
```

### 5.2 Consultas clave

Puntuación (D11), una sentencia por corrida:

```sql
UPDATE predictions SET
  points = CASE
    WHEN m.status = 'cancelled' OR predictions.updated_at >= m.date_time THEN NULL
    WHEN predictions.home_goals = m.home_score AND predictions.away_goals = m.away_score THEN 3
    WHEN (predictions.home_goals > predictions.away_goals) = (m.home_score > m.away_score)
     AND (predictions.home_goals < predictions.away_goals) = (m.home_score < m.away_score) THEN 1
    ELSE 0
  END,
  scored_at = :ahora
FROM matches m
WHERE predictions.match_id = m.id
  AND m.id IN (:partidosCambiados)
  AND m.status IN ('finished', 'cancelled');
```

Tabla de un grupo (D12). Lee solo los pronósticos de los miembros, por el prefijo `user_id` de la clave:

```sql
SELECT p.user_id, SUM(p.points) AS puntos, SUM(p.points = 3) AS exactos, COUNT(p.points) AS jugados
FROM prode_group_members gm
JOIN predictions p          ON p.user_id = gm.user_id
JOIN matches m              ON m.id = p.match_id
JOIN prode_group_leagues gl ON gl.group_id = gm.group_id AND gl.league_id = m.league_id
JOIN prode_groups g         ON g.id = gm.group_id
WHERE gm.group_id = :grupo
  AND m.date_time >= MAX(g.start_at, :desde) AND m.date_time < :hasta
  AND p.points IS NOT NULL
GROUP BY p.user_id
ORDER BY puntos DESC, exactos DESC;
```

## 6. Pantallas y API

Pantallas:

- `/prode`: tus grupos y los próximos partidos para pronosticar (de las competencias de tus grupos y de tus
  equipos). Con sesión.
- `/prode/nuevo`: crear un grupo (nombre, competencias, premio opcional) y obtener el link para compartir.
- `/prode/unirse/[codigo]`: la invitación. Sin sesión muestra el nombre del grupo, cuántos son, el premio y
  los partidos para pronosticar (D6). `noindex`.
- `/prode/[id]`: tabla de la semana y general, pronósticos de los demás en partidos empezados, botón de
  compartir. Solo para miembros.
- Página pública del partido: isla `#pronostico`.
- Configuración: apodo y "Conectar calendario" (D5).

API. Todo con `withApi`, política de tasa propia en `lib/rate-limit/policies.ts`, y verificación de origen y
de JSON en las mutaciones:

| Método y ruta | Qué hace | Política |
| --- | --- | --- |
| `GET /api/pronosticos?partidos=…` | Tus pronósticos | lectura con sesión |
| `PUT /api/pronosticos` | Crea o cambia hasta 20 pronósticos; 409 con los partidos cerrados | `prediction`: 60/min por usuario |
| `POST /api/prode/grupos` | Crea un grupo | `group_create`: 5/día por usuario |
| `PATCH /api/prode/grupos/[id]` | Renombra, cambia el premio o las competencias, regenera el código (admin) | `mutation` |
| `POST /api/prode/unirse` | Se une con el código | `group_join`: 20/h por usuario y por IP |
| `DELETE /api/prode/grupos/[id]/miembros/[userId]` | Salir del grupo o sacar a alguien (admin) | `mutation` |
| `GET /api/prode/grupos/[id]/tabla?semana=…` | Tabla, con la caché de D12 | lectura con sesión |
| `POST /api/admin/sync` `{"resultados": true}` | Job de resultados (D10) | Bearer `ADMIN_SECRET` |
| `POST /api/admin/resultado` | Fija un resultado a mano y repuntúa (D11) | Bearer `ADMIN_SECRET` |

## 7. Estrategia de tests (test primero)

Rojo, verde, refactor en cada paso, con la D1 efímera de Miniflare como el resto de la suite.

Unitarios (funciones puras):

- `puntuar(pronostico, partido)`: exacto 3; ganador 1; empate acertado con otro marcador 1; error 0;
  cancelado anulado; modificado después del inicio anulado.
- `semanaFisture(fecha)`: de martes 00:00 a lunes 23:59 ART, con los bordes del lunes a la noche y del martes
  a la madrugada.
- `codigoInvitacion()`: largo, alfabeto y ninguna repetición en 10.000 códigos.
- `textoParaCompartir(tabla)`.

Integración:

- Pronósticos: crear, cambiar, 409 con el partido empezado o no `scheduled`, 401 sin sesión, tope de 20 por
  pedido.
- Puntuación: un `UPDATE` puntúa solo los partidos indicados; repetirlo no cambia nada; una corrección del
  resultado repuntúa; `manual_result` impide que el sync pise el marcador.
- Tabla: filtra competencias y `start_at`; incluye pronósticos anteriores a unirse; desempata por exactos; la
  caché se invalida al puntuar y al cambiar los miembros.
- Privacidad: antes del inicio, la API nunca devuelve pronósticos ajenos.
- Grupos: código inválido da 404; tope de miembros; solo el admin edita; transferencia al borrar la cuenta.
- Job de resultados: solo pide las competencias con partidos en la ventana, una vez por competencia y día;
  queda en `sync_runs` con `kind = 'results'`; `/api/health` nunca da 503 por él.
- Login liviano: un login sin scope de calendario crea el usuario con `not_connected`; la reconciliación lo
  saltea; conectar el calendario lo pasa a `ok`; los usuarios actuales no cambian.
- Borrado de cuenta: incluye las tablas nuevas.

E2E (Playwright, escritorio y móvil, con axe):

- Invitado: abre `/prode/unirse/[codigo]`, pronostica sin cuenta, inicia sesión con el proveedor simulado y
  encuentra sus pronósticos guardados y su nombre en la tabla.
- Organizador: crea el grupo, copia el link y ve la tabla.
- La página pública del partido sigue saliendo de la caché para anónimos (`x-fisture-cache`).

Manual, antes del lanzamiento: abrir el link de invitación desde WhatsApp, Instagram y X en iPhone y Android.
Google bloquea el login dentro de los navegadores embebidos (error `disallowed_useragent`). Si pasa, mostrar
"Abrilo en el navegador".

## 8. Plan de implementación

Cada paso es un PR a `development` (squash and merge), con sus tests escritos primero.

| Paso | Qué | Notas |
| --- | --- | --- |
| 0 | Validación, sin código: entrevistas, apps de la competencia, verificación de la app de Google, grupos beta | Si la app no está verificada, el tope de usuarios nuevos frena todo hasta que salga el paso 1 |
| 1 | Login liviano y "Conectar calendario" (D5) | Independiente y útil para el producto actual. Actualizar `/ayuda` y `/privacidad` |
| 2 | Migración `0017_prode.sql`, `puntuar`, `semanaFisture` | Modelo y funciones puras |
| 3 | API de pronósticos, isla en la página del partido, link en eventos y `.ics` (D13) | Sirve sin grupos: pronóstico personal |
| 4 | Job de resultados, puntuación, resultado manual, salud (D10, D11) | Verificar con un partido de copa real cómo informa ESPN el alargue y los penales |
| 5 | Grupos: crear, invitar, unirse, tabla, compartir por WhatsApp | El núcleo del MVP |
| 6 | Pronosticar antes del login (D6) y apodo (D15) | |
| 7 | Borrado de cuenta, `/privacidad`, `/terminos`, métricas, interruptor `PRODE` | Requisito para abrir al público |
| 8 | Beta privada con 3 a 5 grupos y ligas europeas; correcciones | |

Si no llega a tiempo, se puede lanzar sin el paso 6 (pidiendo el login antes de pronosticar) y con el
resultado manual solo por endpoint. Los pasos 1 y 7 no se recortan.

Calendario tentativo, desde el 16/12/2026:

- 16 al 22/12: paso 0, aprobación de este TDD y paso 1.
- 23/12 al 5/1: pasos 2 a 4.
- 6 al 16/1: pasos 5 a 7.
- Desde el 17/1: beta (paso 8).
- Lanzamiento: primera fecha del torneo 2027.
- 4 semanas después: evaluar el criterio 1.

## 9. Despliegue y rollback

- La migración solo agrega tablas y dos columnas con valor por defecto. `deploy.yml` la aplica antes del
  deploy y el código anterior la ignora.
- `PRODE=off` oculta todo el prode tras un deploy (D17). Los datos quedan.
- `resultados.yml` se puede desactivar sin afectar el sync diario, que también puntúa.
- Login liviano: el rollback es volver a pedir los scopes de calendario en el login. Los usuarios con
  `not_connected` pueden conectar el calendario desde Configuración.
- Variable nueva: `PRODE` (opcional). Migración nueva: `0017_prode.sql`. Ambas se declaran en "Despliegue y
  riesgos" de cada PR que las introduzca.

## 10. Riesgos

| Riesgo | Mitigación |
| --- | --- |
| App de Google no verificada: pantalla de advertencia y tope de 100 usuarios nuevos | Confirmarlo en el paso 0. El login liviano no usa scopes sensibles; iniciar la verificación si falta |
| Google bloquea el login en navegadores embebidos (Instagram y otros) | Prueba manual (§7) y aviso "Abrilo en el navegador" |
| ESPN, que no es una fuente oficial, informa mal un resultado, se demora o cambia la API | Puntuación idempotente, resultado manual y alerta si un partido sigue `live` más de 4 horas |
| Un adelanto de horario llega tarde y alguien pronostica con el partido empezado | El job de resultados mira las próximas 3 horas y la puntuación vuelve a validar (D3) |
| Arranque en frío y semanas sin fútbol local (fin de año, fechas FIFA) | Ligas europeas y copas, competencias elegidas por cada grupo, lanzamiento con el torneo |
| Lecturas de D1 por las tablas | Caché por versión de puntaje (D12); vigilar `/api/admin/status` contra el umbral de docs/24 (2,5 M por día) |
| CPU de 10 ms en páginas con sesión | Islas livianas y cálculos en SQL. Si el prode funciona, pasar a Workers Paid (USD 5 por mes) es el costo esperado (docs/24 §3) |
| Más usuarios con calendario de los que atiende la reconciliación | Palancas de docs/17: un segundo schedule, más lotes, Workers Paid |
| Premios y regulación | Sin premios de Fisture hasta la Fase 3, con revisión legal previa |
| Apodos o nombres de grupo ofensivos | Grupos privados en la Fase 1; en los rankings públicos (Fase 2), filtro básico y botón para reportar |
| Querer hacer todo a la vez | Criterios para avanzar (§3.4); cada fase nueva con su TDD |

## 11. Decisiones abiertas

- ¿La app de Google está verificada? Se responde en el paso 0.
- Competencias por defecto de un grupo nuevo: ¿Liga Profesional y Libertadores, o las de los equipos que sigue
  el creador?
- ¿Un grupo puede tener más de un admin?

## 12. Notas de implementación

_(Vacía. Se completa al terminar, con los desvíos respecto de este diseño.)_
