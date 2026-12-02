/** Planeación académica: base de estudiantes, proyección de la programación, asignación de TC e ingreso de pregrado. */
import { proyectar } from './proyeccion.js';
import { asignar } from './asignacion.js';
import { ingresoPregrado } from './economia.js';
import { proyectarPosgrado } from './posgrado.js';
export * from './base.js';
export * from './proyeccion.js';
export * from './asignacion.js';
export * from './economia.js';
export * from './posgrado.js';

/** Corre todo: proyección, asignación de TC por modelo e ingreso, con el precio y el IPC del escenario. */
export function planeacionAcademica(base, { supuestos = {}, asignacion = {}, planta = [], price, ipc }) {
  const proy = proyectar(base, supuestos);
  const obj = proy.programacion.filter(g => g.periodo.startsWith(`${proy.anioObjetivo}-`));
  return { proyeccion: proy, asignacion: asignar(obj, planta, asignacion, { ipc }), ingreso: ingresoPregrado(proy, base.precios, { price, nombresProg: base.nombresProg }),
    posgrado: proyectarPosgrado(base.posgrado, supuestos.posgrado, { price, nombresProg: base.nombresProg }), price, ipc };
}
