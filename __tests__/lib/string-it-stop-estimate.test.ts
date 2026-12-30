import { describe, it, expect, beforeEach } from 'vitest';
import { requestStop, clearStop, isStopRequested } from '@/lib/string-it/stop';
import { saveRate, loadRate, estimateMinutes } from '@/lib/string-it/estimate';

describe('stop request', () => {
  it('matches the same game however the path is written, until cleared', () => {
    requestStop('D:\\Games\\X\\');
    expect(isStopRequested('d:/games/x')).toBe(true);
    expect(isStopRequested('d:/games/y')).toBe(false);
    clearStop('D:/Games/X');
    expect(isStopRequested('D:\\Games\\X')).toBe(false);
  });
});

describe('run estimate', () => {
  beforeEach(() => localStorage.clear());

  it('keeps a measured speed and ignores runs too short to mean anything', () => {
    saveRate('renpy', 5, 120_000);
    saveRate('renpy', 500, 1_000);
    expect(loadRate('renpy')).toBeNull();
    saveRate('renpy', 360, 120_000);
    expect(loadRate('renpy')).toBe(180);
    expect(estimateMinutes(6121, 180)).toBe(35);
  });

  it('ignores a resume made of lines rejected before: it measures rejects, not speed', () => {
    // Scarlet Hollow, 30/12/2026: 45 righe entrate su 545 in un minuto scarso.
    saveRate('renpy', 45, 58_000, 545);
    expect(loadRate('renpy')).toBeNull();
    saveRate('renpy', 300, 60_000, 545);
    expect(loadRate('renpy')).toBe(300);
  });
});
