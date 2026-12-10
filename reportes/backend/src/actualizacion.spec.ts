import { describe, expect, it } from 'vitest';
import { esMasNueva } from './actualizacion';

describe('esMasNueva', () => {
  it('compara número por número, no como texto', () => {
    expect(esMasNueva('1.0.10', '1.0.9')).toBe(true);
    expect(esMasNueva('1.1.0', '1.0.99')).toBe(true);
    expect(esMasNueva('v2.0.0', '1.9.9')).toBe(true);
  });
  it('la misma versión o una anterior no es nueva', () => {
    expect(esMasNueva('1.0.1', '1.0.1')).toBe(false);
    expect(esMasNueva('1.0.0', '1.0.1')).toBe(false);
  });
});
