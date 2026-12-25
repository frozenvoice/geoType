import { describe, expect, it } from 'vitest';

import type { GeoFeature, GeoFeatureType, GeoGeometry } from '../geodata/types';
import { createBrowseCameraPlan, createFeatureCameraPlan, resolveHudPadding } from '../map/framing';

function feature(
  featureType: GeoFeatureType,
  geometry: GeoGeometry,
  bbox: [number, number, number, number],
): GeoFeature {
  return {
    id: `test-${featureType}`,
    source: 'custom',
    sourceVersion: 'test-1',
    featureType,
    name: `Test ${featureType}`,
    localizedNames: { en: `Test ${featureType}` },
    aliases: [],
    geometry,
    centroid: [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2],
    bbox,
    parentIds: [],
    recommendedMinZoom: 1,
    recommendedMaxZoom: 18,
  };
}

describe('map camera framing', () => {
  const desktop = { viewport: { width: 1440, height: 900 } };

  it('fits country polygons with context instead of replacing them with a point', () => {
    const korea = feature(
      'country',
      {
        type: 'Polygon',
        coordinates: [[[126, 34], [130, 34], [130, 38], [126, 38], [126, 34]]],
      },
      [126, 34, 130, 38],
    );
    const plan = createFeatureCameraPlan(korea, 'question', desktop);

    expect(plan.method).toBe('fitBounds');
    if (plan.method !== 'fitBounds') return;
    expect(plan.bounds[0]).toBeLessThan(126);
    expect(plan.bounds[2]).toBeGreaterThan(130);
    expect(plan.maxZoom).toBeLessThanOrEqual(6.2);
  });

  it('fits a river LineString to its real extent', () => {
    const river = feature(
      'river',
      { type: 'LineString', coordinates: [[126.8, 37.5], [127.2, 37.55], [127.5, 37.6]] },
      [126.8, 37.5, 127.5, 37.6],
    );
    expect(createFeatureCameraPlan(river, 'question', desktop).method).toBe('fitBounds');
  });

  it('flies to a station at a close but bounded zoom', () => {
    const station = feature('station', { type: 'Point', coordinates: [126.97, 37.55] }, [126.97, 37.55, 126.97, 37.55]);
    const plan = createFeatureCameraPlan(station, 'question', desktop);

    expect(plan.method).toBe('flyTo');
    if (plan.method !== 'flyTo') return;
    expect(plan.zoom).toBe(16);
    expect(plan.pitch).toBeGreaterThanOrEqual(45);
  });

  it('reserves a larger bottom HUD safe area on mobile', () => {
    const mobile = resolveHudPadding({ width: 390, height: 844 });
    expect(mobile.bottom).toBeGreaterThan(mobile.top);
    expect(mobile.left).toBeGreaterThanOrEqual(24);
  });

  it('uses a whole-world ease plan for browse without a selected feature', () => {
    expect(createBrowseCameraPlan({ viewport: { width: 1440, height: 900 } })).toMatchObject({
      method: 'easeTo',
      center: [0, 18],
      pitch: 0,
    });
  });
});

describe('countries with far-away parts', () => {
  const mobile = { viewport: { width: 390, height: 844 } };
  const box = (west: number, south: number, east: number, north: number): [number, number][][] => [[
    [west, south], [east, south], [east, north], [west, north], [west, south],
  ]];
  const boundsOf = (
    coordinates: [number, number][][][],
    bbox: [number, number, number, number],
    centroid: [number, number],
  ) => {
    const country = { ...feature('country', { type: 'MultiPolygon', coordinates }, bbox), centroid };
    const plan = createFeatureCameraPlan(country, 'question', mobile);
    if (plan.method !== 'fitBounds') throw new Error('expected fitBounds');
    return plan.bounds;
  };

  it('frames the mainland and nearby islands, not a remote dependency', () => {
    const [, south, , north] = boundsOf(
      [box(5, 58, 31, 71), box(11, 76, 28, 81), box(3, -54.5, 3.5, -54)],
      [3, -54.5, 31, 81],
      [15, 65],
    );
    expect(south).toBeGreaterThan(50);
    expect(north).toBeGreaterThan(80);
  });

  it('frames the main island of a small country with outlying islets', () => {
    const [, , east, north] = boundsOf(
      [box(57.3, -20.5, 57.8, -20), box(63.3, -19.8, 63.4, -19.7), box(56.5, -10.5, 56.6, -10.4)],
      [56.5, -20.5, 63.4, -10.4],
      [57.5, -20.3],
    );
    expect(north).toBeLessThan(-18);
    expect(east).toBeLessThan(59);
  });

  it('keeps the whole country when no part holds most of the land', () => {
    const [west, , east] = boundsOf(
      [box(172, 0, 173, 1), box(-158, 1, -157, 2), box(-172, -4, -171, -3)],
      [-172, -4, 173, 2],
      [-172, 0],
    );
    expect(west).toBeLessThan(172);
    expect(east).toBeGreaterThan(203);
  });

  it('keeps the marker position in frame even when it lies off the main part', () => {
    const [, , east] = boundsOf(
      [box(-38, -55, -36, -54), box(-27, -59, -26.8, -58.8)],
      [-38, -59, -26.8, -54],
      [-31, -55.7],
    );
    expect(east).toBeGreaterThan(-31);
  });
});

describe('features across the antimeridian', () => {
  const desktop = { viewport: { width: 1440, height: 900 } };
  const box = (west: number, south: number, east: number, north: number): [number, number][][] => [[
    [west, south], [east, south], [east, north], [west, north], [west, south],
  ]];

  it('frames the longitudes the feature occupies instead of the opposite hemisphere', () => {
    const acrossAntimeridian = feature(
      'country',
      { type: 'MultiPolygon', coordinates: [box(166, -47, 179, -34), box(-179, -44, -176, -43)] },
      [-179, -47, 179, -34],
    );
    const plan = createFeatureCameraPlan(acrossAntimeridian, 'question', desktop);
    if (plan.method !== 'fitBounds') throw new Error('expected fitBounds');
    const [west, , east] = plan.bounds;
    expect(west).toBeGreaterThan(160);
    expect(west).toBeLessThan(166);
    expect(east).toBeGreaterThan(184);
    expect(east).toBeLessThan(190);
  });

  it('keeps the bbox when the feature really circles the globe', () => {
    const ring: [number, number][] = [-180, -120, -60, 0, 60, 120, 180].map((longitude) => [longitude, -70]);
    const everywhere = feature(
      'continent',
      { type: 'Polygon', coordinates: [[...ring, [180, -85], [-180, -85], [-180, -70]]] },
      [-180, -85, 180, -70],
    );
    const plan = createFeatureCameraPlan(everywhere, 'question', desktop);
    if (plan.method !== 'fitBounds') throw new Error('expected fitBounds');
    expect(plan.bounds[0]).toBe(-180);
    expect(plan.bounds[2]).toBe(180);
  });
});
