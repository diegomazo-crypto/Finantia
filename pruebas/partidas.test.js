/* Partidas por proceso del equipo (CP…) frente a las líneas del modelo (datos inventados) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bloqueDe, lineasDePartida, valorPartida } from '../motor/partidas.js';

const L = [['PRESTACION', 'C'], ['PRESTACION', 'N'], ['ADM_ACADEMICA', 'F'], ['ADM_ACADEMICA', 'N'], ['ADM_ACADEMICA', 'N'], ['CORPORATIVO', 'F'], ['OTROS_INGRESOS', 'OI'], ['OTROS_INGRESOS', 'PI'], ['DIRECCION', 'N']];
const LN = ['Docentes otras vinculaciones (nómina)', 'Docentes tiempo completo (nómina)', 'Registro y control (costo)', 'Registro y control (nómina)', 'Vicerectoria academica (nómina)',
  'Arrendamiento,servicios publicos e impuestos (fijo plus e isolution)', 'OTROS INGRESOS (costo)', 'Participación ESIC', 'Rectoria (nómina)'];
/* 7 unidades × 9 líneas: la unidad u vale (u + 1) en cada línea */
const uln = Array.from({ length: 7 }, (_, u) => L.map(() => u + 1));

test('bloque por código', () => {
  assert.equal(bloqueDe('CP212'), 'PRESTACION'); assert.equal(bloqueDe('CP1001'), 'OTROS_INGRESOS'); assert.equal(bloqueDe('CP903'), 'DIRECCION'); assert.equal(bloqueDe('X'), null);
});

test('busca por nombre dentro del bloque, con tildes, paréntesis y la doble erre', () => {
  assert.deepEqual(lineasDePartida('CP423', 'Registro y Control', L, LN).map(x => x.linea), [2, 3]);
  assert.deepEqual(lineasDePartida('CP425', 'Vicerrectoría Académica', L, LN).map(x => x.linea), [4]);
  assert.deepEqual(lineasDePartida('CP701', 'Arrendamiento, Servicios Públicos e Impuestos', L, LN).map(x => x.linea), [5]);
  assert.deepEqual(lineasDePartida('CP903', 'Registro y Control', L, LN), [], 'otro bloque');
});

test('la docencia se reparte por unidad y otros ingresos toma todo el bloque', () => {
  assert.equal(valorPartida('CP203', 'Docentes de Catedra Maestría', L, LN, uln), 3, 'maestrías = unidad 2');
  assert.equal(valorPartida('CP212', 'Docentes Tiempo Completo Pregrado', L, LN, uln), 1 + 5 + 6, 'pregrado, extensión y URE');
  assert.equal(valorPartida('CP1001', 'Otros Ingresos', L, LN, uln), 2 * 28);
  assert.equal(valorPartida('CP999', 'Nada', L, LN, uln), null);
});
