-- Finantia 2.0 · Terceros del balance de prueba (decisión de Diego, 2026-12-01).
-- Las filas por NIT de las cuentas de resultados se guardan cifradas (AES-256-GCM, llave del servidor):
-- [[cuenta, cc, nit, nombreTercero, movimiento, saldoAnterior|null]]. Solo las ve quien tiene el detalle sensible.
ALTER TABLE ejecucion_mes ADD COLUMN terceros bytea, ADD COLUMN terceros_iv bytea, ADD COLUMN terceros_etiqueta bytea,
  ADD COLUMN n_terceros integer NOT NULL DEFAULT 0;
