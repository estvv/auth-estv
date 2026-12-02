import { describe, expect, it } from 'vitest';
import { safeNext } from './next';

describe('safeNext', () => {
  it('keeps estv apps', () => {
    expect(safeNext('https://notes.estv.fr/folder/3')).toBe('https://notes.estv.fr/folder/3');
    expect(safeNext('https://estv.fr')).toBe('https://estv.fr/');
  });

  it('refuses anything else', () => {
    expect(safeNext('https://evil.com')).toBeNull();
    expect(safeNext('https://estv.fr.evil.com')).toBeNull();
    expect(safeNext('https://evilestv.fr')).toBeNull();
    expect(safeNext('http://notes.estv.fr')).toBeNull();
    expect(safeNext('javascript:alert(1)')).toBeNull();
    expect(safeNext(null)).toBeNull();
  });
});
