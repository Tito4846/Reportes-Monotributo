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
