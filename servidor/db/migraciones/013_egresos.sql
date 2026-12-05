-- Finantia 2.0 · Auxiliar de egresos (pedido de Diego, 2026-12-02): lo pagado a cada tercero por mes.
-- Una fila por año y mes; una carga nueva reemplaza los meses que trae el archivo. Los terceros van cifrados
-- (AES-256-GCM, llave del servidor): [[nit, nombre, valorPagado, comprobantes]]. Solo los ve quien tiene el detalle sensible.
CREATE TABLE ejecucion_egreso_mes (
  anio         integer NOT NULL CHECK (anio BETWEEN 2000 AND 2100),
  mes          integer NOT NULL CHECK (mes BETWEEN 1 AND 12),
  nombre       text NOT NULL,
  huella       text NOT NULL,
  n_terceros   integer NOT NULL,
  total        numeric NOT NULL,
  cifrado      bytea NOT NULL,
  iv           bytea NOT NULL,
  etiqueta     bytea NOT NULL,
  cargado_por  bigint NOT NULL REFERENCES usuario(id),
  cargado_en   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (anio, mes)
);
