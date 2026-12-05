-- Finantia 2.0 · Planeación académica (módulo aparte; no toca el Presupuesto).
-- La base académica se arma en el servidor desde el historial, los planes de estudio y el listado de matrícula
-- de Registro, y se guarda SIN documentos ni nombres: programa, estado, núcleos pendientes y mezcla de sede|jornada
-- de cada estudiante, más tasas y valores de matrícula agregados. Los archivos originales no se guardan.
INSERT INTO modulo (codigo, nombre, activo, orden) VALUES ('ACADEMICA', 'Planeación académica', true, 5);

CREATE TABLE academica_base (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre      text NOT NULL,                 -- nombres de los archivos de Registro usados
  contenido   jsonb NOT NULL,                -- base académica sin datos personales
  resumen     jsonb NOT NULL,                -- conteos y periodo en curso, para listar sin leer el contenido
  cargado_por bigint NOT NULL REFERENCES usuario(id),
  cargado_en  timestamptz NOT NULL DEFAULT now()
);

-- Entradas editables y recargables: supuestos de la proyección, parámetros de asignación y planta docente
-- agregada por cargo y sede (sin personas). Un registro por tipo.
CREATE TABLE academica_entrada (
  tipo            text PRIMARY KEY CHECK (tipo IN ('supuestos', 'asignacion', 'planta')),
  contenido       jsonb NOT NULL,
  nombre          text,                      -- archivo de origen (planta)
  actualizado_por bigint NOT NULL REFERENCES usuario(id),
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);
