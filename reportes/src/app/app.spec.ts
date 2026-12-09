import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { formatearCuit, limpiarCuit } from './core/cuit';
import { leerClientesJson } from './features/clientes/clientes-json';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should render title', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Reportes Monotributo');
  });
});

describe('CUIT', () => {
  it('formatea y limpia', () => {
    expect(formatearCuit('20173187727')).toBe('20-17318772-7');
    expect(limpiarCuit('20-17318772-7')).toBe('20173187727');
    expect(formatearCuit('123')).toBe('123');
  });
});

describe('leerClientesJson', () => {
  it('acepta el formato de clientes.json y descarta la URL', () => {
    const r = leerClientesJson(
      '{"clientes":[{"cuit":"20-17318772-7","nombre":"Altieri","email":"a@b.co","url_ficha":"https://x"}]}',
    );
    expect(r).toEqual([{ nombre: 'Altieri', cuit: '20173187727', email: 'a@b.co' }]);
  });

  it('acepta una lista o un solo cliente sin mail', () => {
    expect(leerClientesJson('[{"nombre":"A","cuit":"20111111112"}]')).toEqual([{ nombre: 'A', cuit: '20111111112' }]);
    expect(leerClientesJson('{"nombre":"B","cuit":"20111111112"}')).toHaveLength(1);
  });

  it('avisa CUIT inválido o JSON roto', () => {
    expect(() => leerClientesJson('[{"nombre":"A","cuit":"123"}]')).toThrow(/11 dígitos/);
    expect(() => leerClientesJson('{nope')).toThrow(/JSON válido/);
  });
});

describe('Gmail', () => {
  it('arma el compose con cuenta, destinatario, copia y asunto', async () => {
    const { urlComposeGmail } = await import('./core/gmail');
    const url = urlComposeGmail({ cuenta: 'estudio@mail.com', para: 'cliente@mail.com', cc: 'cc@mail.com', asunto: 'Reporte de Diciembre' });
    const q = new URL(url).searchParams;
    expect(q.get('view')).toBe('cm');
    expect(q.get('authuser')).toBe('estudio@mail.com');
    expect(q.get('to')).toBe('cliente@mail.com');
    expect(q.get('cc')).toBe('cc@mail.com');
    expect(q.get('su')).toBe('Reporte de Diciembre');
    expect(url).not.toContain('+');
  });
});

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

  it('lee la situación', async () => {
    const { leerSituacion } = await import('../server/ficha-texto');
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
      mensaje: 'Se excedió el límite de facturación de la categoría C.', proyectada: 'E',
    });
  });

  it('lee la deuda y los semestres', async () => {
    const { leerDeuda, leerSemestres } = await import('../server/ficha-texto');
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
  it('lee correos_clientes por id de ficha', async () => {
    const { leerCorreosAcont, idDeFicha } = await import('./core/correos-acont');
    const c = leerCorreosAcont({
      status: { codigo: 200 },
      body: { correos_clientes: { 'C5EB937C-8320-45cd-b795-5728ff7670e8': { user_pc__email: 'Ana@Mail.com' }, malo: { user_pc__email: 'x@y.com' } } },
    });
    expect(c).toEqual({ 'c5eb937c-8320-45cd-b795-5728ff7670e8': 'ana@mail.com' });
    expect(idDeFicha('https://www.acont.app/estudio/clientes/ficha/c5eb937c-8320-45cd-b795-5728ff7670e8/')).toBe('c5eb937c-8320-45cd-b795-5728ff7670e8');
    expect(leerCorreosAcont({ clientes: [] })).toBeNull();
  });
});
