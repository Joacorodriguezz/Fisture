-- Migration: 0024_prode_amigos
-- Description: modelo del prode entre amigos (docs/41 D3, D11 y §5.1).
-- - prode_group_leagues: competencias de un grupo. Un grupo sin filas cuenta solo los cruces curados
--   (todos los del piloto), como hasta ahora.
-- - prode_groups.prize: premio, texto libre de hasta 80 caracteres.
-- - prode_groups.start_at (ms): solo cuentan los partidos desde ese instante; NULL = sin límite.
-- - prode_groups.updated_at (ms): cambia al entrar o salir alguien o al editar las competencias; clave de caché.
-- Solo aditiva (tabla nueva y columnas nullable, sin backfill): el código anterior no las lee.
-- prode_matches.fase = 'liga' y users.calendar_auth_status = 'not_connected' son valores nuevos de columnas
-- de texto existentes: no necesitan migración.

CREATE TABLE IF NOT EXISTS prode_group_leagues (
  group_id  TEXT NOT NULL REFERENCES prode_groups(id) ON DELETE CASCADE,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, league_id)
);
CREATE INDEX IF NOT EXISTS prode_group_leagues_league_idx ON prode_group_leagues (league_id);

ALTER TABLE prode_groups ADD COLUMN prize TEXT;
ALTER TABLE prode_groups ADD COLUMN start_at INTEGER;
ALTER TABLE prode_groups ADD COLUMN updated_at INTEGER;
