import { describe, expect, it } from 'vitest';
import { leerDeuda, leerSemestres, leerSituacion } from './ficha-texto';
import { idDeFicha, leerCorreosAcont } from '../../../shared/src/correos-acont';

describe('Lectura de la ficha de Acont', () => {
  const situacion = `Situación
· datos de ARCA
Pagos ARCA
Situación de pago frente al Monotributo
Al día
0
10 periodos
Períodos adeudados consecutivos: 0
Pendiente de pago
$ 33,30
Cuota mensual cat. C
$ 47.506,86
Débito automático
NO
Actualizada
2 dic, 17:19
VEP mes en curso
Composición deuda
Facturación acumulada
Categoría según facturación
Excede la C
Publicada
Proyectada
E
D
F
Acumulado: $ 32.709.610,21
ANÁLISIS DEL CÁLCULO
Aún se puede facturar $ 3.318.621,12 antes de pasar el límite de la Cat. E.
Excedió el límite de la cat. C
Monto excedido $ -8.039.115,90
MARGEN FACTURACIÓN 365 DÍAS
$ 93.361.443,54
Comparar tablas de categorías
Próxima recategorización
Análisis orientativo
Categoría excedida
1 Jul
faltan 22 días
31 Dic
Se excedió el límite de facturación de la categoría C.
Categoría proyectada*
E
*De continuar facturando al mismo ritmo.
Calculadora`;

  it('lee la situación', () => {
    const d = leerSituacion(situacion);
    expect(d.pagos).toEqual({
      estado: 'Al día', periodosAdeudados: 0, pendiente: '$ 33,30', categoria: 'C', cuota: '$ 47.506,86', debito: 'NO', actualizada: '2 dic, 17:19',
    });
    expect(d.facturacion.etiqueta).toBe('Excede la C');
    expect([d.facturacion.categoria, d.facturacion.anterior, d.facturacion.siguiente]).toEqual(['E', 'D', 'F']);
    expect(d.facturacion.acumulado).toBe('$ 32.709.610,21');
    expect(d.facturacion.aunPuede).toEqual({ monto: '$ 3.318.621,12', categoria: 'E' });
    expect(d.facturacion.excedido).toEqual({ categoria: 'C', monto: '$ -8.039.115,90' });
    expect(d.facturacion.margen365).toBe('$ 93.361.443,54');
    expect(d.recategorizacion).toEqual({
      etiqueta: 'Categoría excedida', desde: '1 Jul', hasta: '31 Dic', faltanDias: 22,
      mensaje: 'Se excedió el límite de facturación de la categoría C.', proyectada: 'E', riesgo: null,
    });
  });

  it('lee el margen y el riesgo cuando está dentro de la categoría', () => {
    const d = leerSituacion(`Facturación acumulada
Categoría según facturación
79 % de la C
Acumulado: $ 25.091.151,63
Análisis del cálculo
Aún se puede facturar $ 1.586.534,10 antes de pasar el límite de la Cat. C.
Dentro de los márgenes de la cat. E
Aún queda por facturar $ 13.868.336,60
Próxima recategorización
Análisis orientativo
Riesgo muy bajo
Riesgo de subir de categoría
muy bajo
Categoría proyectada*
C`);
    expect(d.facturacion.dentro).toEqual({ categoria: 'E', queda: '$ 13.868.336,60' });
    expect(d.recategorizacion.riesgo).toBe('muy bajo');
    expect(d.recategorizacion.proyectada).toBe('C');
  });

  it('lee la deuda y los semestres', () => {
    const deuda = leerDeuda(`Deuda total: $ 33,30
Períodos adeudados: 1
Elegí los períodos para generar un VEP
Mes 02/2026
$ 33,30
? Capital · ? Capital otros · ✓ Intereses`);
    expect(deuda).toEqual({ total: '$ 33,30', cantidad: 1, periodos: [{ periodo: 'Mes 02/2026', monto: '$ 33,30', detalle: '? Capital · ? Capital otros · ✓ Intereses' }] });
    const sem = leerSemestres(`Ingresos
Gastos
1º sem. 26
$ 10.752.834
$ 4.322.621
2º sem. 26
$ 21.956.776
$ 3.933.209
Anual
$ 32.709.610
$ 8.255.830`);
    expect(sem.map((s) => s.nombre)).toEqual(['1º sem. 26', '2º sem. 26', 'Anual']);
    expect(sem[2]).toEqual({ nombre: 'Anual', ingresos: '$ 32.709.610', gastos: '$ 8.255.830' });
  });
});

describe('Correos de Acont', () => {
  it('lee correos_clientes por id de ficha', () => {
    const c = leerCorreosAcont({
      status: { codigo: 200 },
      body: { correos_clientes: { 'C5EB937C-8320-45cd-b795-5728ff7670e8': { user_pc__email: 'Ana@Mail.com' }, malo: { user_pc__email: 'x@y.com' } } },
    });
    expect(c).toEqual({ 'c5eb937c-8320-45cd-b795-5728ff7670e8': 'ana@mail.com' });
    expect(idDeFicha('https://www.acont.app/estudio/clientes/ficha/c5eb937c-8320-45cd-b795-5728ff7670e8/')).toBe('c5eb937c-8320-45cd-b795-5728ff7670e8');
    expect(leerCorreosAcont({ clientes: [] })).toBeNull();
  });
});
