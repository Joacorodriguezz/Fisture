-- Migration: 0025_signup_source
-- Description: origen del alta (docs/41 §3.4, paso 8). 'invitacion' = el primer login llegó con `next` a
-- /prode/unirse/...; NULL = cualquier otro (y todas las altas anteriores). Alimenta una métrica agregada del
-- prode; nunca sale con ids. Solo aditiva (columna nullable, sin backfill): el código anterior no la lee.

ALTER TABLE users ADD COLUMN signup_source TEXT;
