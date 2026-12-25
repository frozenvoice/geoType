import type { GeoBounds, GeoFeature, MapMode, MapPadding, MapViewport } from './types';
import { WORLD_SCOPE_FEATURE_ID } from '../geodata/providers';

export type CameraFramingOptions = {
  viewport: MapViewport;
  hudPadding?: Partial<MapPadding>;
  reducedMotion?: boolean;
  parentBounds?: GeoBounds;
};

export type FitBoundsCameraPlan = {
  method: 'fitBounds';
  bounds: GeoBounds;
  padding: MapPadding;
  maxZoom: number;
  pitch: number;
  bearing: number;
  duration: number;
};

export type FlyToCameraPlan = {
  method: 'flyTo';
  center: [number, number];
  zoom: number;
  padding: MapPadding;
  pitch: number;
  bearing: number;
  duration: number;
  essential: boolean;
};

export type EaseToCameraPlan = {
  method: 'easeTo';
  center: [number, number];
  zoom: number;
  padding: MapPadding;
  pitch: number;
  bearing: number;
  duration: number;
};

export type CameraPlan = FitBoundsCameraPlan | FlyToCameraPlan | EaseToCameraPlan;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

export function resolveHudPadding(
  viewport: MapViewport,
  supplied: Partial<MapPadding> = {},
): MapPadding {
  const mobile = viewport.width < 640;
  const defaults: MapPadding = mobile
    ? { top: 72, right: 24, bottom: 280, left: 24 }
    : { top: 72, right: 72, bottom: 250, left: 72 };
  const maxHorizontal = Math.max(24, Math.floor(viewport.width * 0.38));
  const maxVertical = Math.max(24, Math.floor(viewport.height * 0.64));

  return {
    top: clamp(supplied.top ?? defaults.top, 0, maxVertical),
    right: clamp(supplied.right ?? defaults.right, 0, maxHorizontal),
    bottom: clamp(supplied.bottom ?? defaults.bottom, 0, maxVertical),
    left: clamp(supplied.left ?? defaults.left, 0, maxHorizontal),
  };
}

function expandBounds(bounds: GeoBounds, ratio: number): GeoBounds {
  const [west, south, east, north] = bounds;
  const horizontal = Math.max(Math.abs(east - west), 0.02) * ratio;
  const vertical = Math.max(Math.abs(north - south), 0.02) * ratio;
  return [
    clamp(west - horizontal, -180, 180),
    clamp(south - vertical, -85, 85),
    // An eastern edge past 180 is how bounds continue across the antimeridian.
    clamp(east + horizontal, -180, east > 180 ? 540 : 180),
    clamp(north + vertical, -85, 85),
  ];
}

function collectLongitudes(coordinates: unknown, longitudes: number[]) {
  if (!Array.isArray(coordinates)) return;
  if (typeof coordinates[0] === 'number') {
    longitudes.push(coordinates[0]);
    return;
  }
  for (const item of coordinates) collectLongitudes(item, longitudes);
}

/** Empty longitude a feature must leave before it is treated as not circling the globe. */
const MIN_ANTIMERIDIAN_GAP_DEGREES = 90;

/**
 * A feature on both sides of the antimeridian has a bbox that wraps most of the
 * globe, and centering on that bbox aims the camera at the opposite hemisphere.
 * Cutting the circle at the widest empty span of longitude gives the bounds the
 * feature really occupies, with the eastern edge past 180 when it crosses.
 */
function boundsAcrossAntimeridian(feature: GeoFeature): GeoBounds {
  const [west, south, east, north] = feature.bbox;
  if (east - west <= 180) return feature.bbox;

  const longitudes: number[] = [];
  collectLongitudes(feature.geometry.coordinates, longitudes);
  longitudes.sort((first, second) => first - second);

  let widestGap = 0;
  let gapStartIndex = longitudes.length - 1;
  longitudes.forEach((longitude, index) => {
    const next = index + 1 < longitudes.length ? longitudes[index + 1]! : longitudes[0]! + 360;
    if (next - longitude > widestGap) {
      widestGap = next - longitude;
      gapStartIndex = index;
    }
  });
  if (widestGap < MIN_ANTIMERIDIAN_GAP_DEGREES || gapStartIndex === longitudes.length - 1) {
    return feature.bbox;
  }
  return [longitudes[gapStartIndex + 1]!, south, longitudes[gapStartIndex]! + 360, north];
}

type FramedPart = { bounds: GeoBounds; area: number };

/** Share of the land the main part needs before the outlying rest is left out of frame. */
const MAIN_PART_AREA_SHARE = 0.8;

function boundsGap(first: GeoBounds, second: GeoBounds) {
  return Math.max(
    first[0] - second[2],
    second[0] - first[2],
    first[1] - second[3],
    second[1] - first[3],
    0,
  );
}

function mergeBounds(first: GeoBounds, second: GeoBounds): GeoBounds {
  return [
    Math.min(first[0], second[0]),
    Math.min(first[1], second[1]),
    Math.max(first[2], second[2]),
    Math.max(first[3], second[3]),
  ];
}

function ringArea(ring: readonly (readonly number[])[]) {
  let doubled = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const [x1 = 0, y1 = 0] = ring[index]!;
    const [x2 = 0, y2 = 0] = ring[(index + 1) % ring.length]!;
    doubled += x1 * y2 - x2 * y1;
  }
  return Math.abs(doubled / 2);
}

/**
 * Bounds of the land a player recognises as the place. Norway's bbox reaches an
 * island near Antarctica, and framing all of it leaves Norway off screen. Parts
 * join the largest one while they lie close to it; the rest is dropped only when
 * what remains is nearly all of the land, so scattered island nations stay whole.
 */
function mainPartBounds(feature: GeoFeature): GeoBounds {
  const whole = boundsAcrossAntimeridian(feature);
  if (feature.geometry.type !== 'MultiPolygon' || feature.featureType === 'continent') return whole;

  const crossesAntimeridian = whole[2] > 180;
  const parts: FramedPart[] = feature.geometry.coordinates.flatMap((polygon) => {
    const ring = polygon[0];
    if (!ring || ring.length === 0) return [];
    const longitudes = ring.map(([longitude]) => (
      crossesAntimeridian && longitude < whole[0] ? longitude + 360 : longitude
    ));
    const latitudes = ring.map(([, latitude]) => latitude);
    const south = Math.min(...latitudes);
    const north = Math.max(...latitudes);
    return [{
      bounds: [Math.min(...longitudes), south, Math.max(...longitudes), north] as GeoBounds,
      area: ringArea(ring) * Math.cos((((south + north) / 2) * Math.PI) / 180),
    }];
  }).sort((first, second) => second.area - first.area);

  const largest = parts.shift();
  if (!largest) return whole;
  const totalArea = parts.reduce((sum, part) => sum + part.area, largest.area);
  const reach = Math.min(8, Math.max(2, Math.max(
    largest.bounds[2] - largest.bounds[0],
    largest.bounds[3] - largest.bounds[1],
  ) * 0.25));
  // Distance is measured to each joined part, not to their combined box: the box
  // around the lower 48 and Alaska would otherwise reach all the way to Hawaii.
  const main = [largest];
  for (let index = 0; index < main.length; index += 1) {
    const joined = main[index]!;
    for (let rest = parts.length - 1; rest >= 0; rest -= 1) {
      if (boundsGap(joined.bounds, parts[rest]!.bounds) > reach) continue;
      main.push(...parts.splice(rest, 1));
    }
  }
  const mainArea = main.reduce((sum, part) => sum + part.area, 0);
  if (mainArea < totalArea * MAIN_PART_AREA_SHARE) return whole;
  const bounds = main.map((part) => part.bounds).reduce(mergeBounds);
  // The marker and the answer label sit on the centroid, so it must stay in frame.
  const [centroidLongitude, latitude] = feature.centroid;
  const longitude = crossesAntimeridian && centroidLongitude < whole[0]
    ? centroidLongitude + 360
    : centroidLongitude;
  const centroidInFrame = longitude >= bounds[0] && longitude <= bounds[2]
    && latitude >= bounds[1] && latitude <= bounds[3];
  return centroidInFrame ? bounds : whole;
}

function hasArea(feature: GeoFeature) {
  return feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon';
}

function isLinear(feature: GeoFeature) {
  return feature.geometry.type === 'LineString' || feature.geometry.type === 'MultiLineString';
}

function boundsExpansion(feature: GeoFeature) {
  switch (feature.featureType) {
    case 'country':
    case 'continent':
      return 0.08;
    case 'admin1':
    case 'admin2':
      return 0.15;
    case 'neighborhood':
      return 0.25;
    case 'river':
    case 'road':
      return 0.12;
    default:
      return 0.18;
  }
}

function maxZoomForFeature(feature: GeoFeature) {
  const hardMaximum = (() => {
    switch (feature.featureType) {
      case 'continent':
        return 3.2;
      case 'country':
        return 6.2;
      case 'admin1':
        return 8.5;
      case 'admin2':
        return 11;
      case 'neighborhood':
        return 14.5;
      case 'river':
      case 'road':
        return 14;
      default:
        return 16.5;
    }
  })();
  return clamp(feature.recommendedMaxZoom, feature.recommendedMinZoom, hardMaximum);
}

function pointZoom(feature: GeoFeature) {
  const base = (() => {
    switch (feature.featureType) {
      case 'city':
        return feature.population && feature.population > 2_000_000 ? 10 : 11.5;
      case 'town':
        return 12.5;
      case 'village':
        return 13.5;
      case 'station':
        return 16;
      case 'landmark':
      case 'poi':
        return 16.5;
      case 'mountain':
      case 'lake':
        return 13.5;
      default:
        return 12;
    }
  })();
  return clamp(base, feature.recommendedMinZoom, feature.recommendedMaxZoom);
}

function pitchForFeature(feature: GeoFeature) {
  switch (feature.featureType) {
    case 'station':
    case 'landmark':
    case 'poi':
      return 48;
    case 'city':
    case 'town':
    case 'village':
      return 38;
    case 'road':
    case 'river':
      return 28;
    case 'country':
    case 'continent':
      return 8;
    default:
      return 18;
  }
}

export function createBrowseCameraPlan(options: CameraFramingOptions): EaseToCameraPlan {
  const padding = resolveHudPadding(options.viewport, options.hudPadding);
  const availableWidth = Math.max(160, options.viewport.width - padding.left - padding.right);
  const availableHeight = Math.max(160, options.viewport.height - padding.top - padding.bottom);
  const diameter = Math.min(availableWidth, availableHeight) * 0.9;
  return {
    method: 'easeTo',
    center: [0, 18],
    zoom: clamp(Math.log2(diameter * Math.PI / 512), 0.35, 2.5),
    padding,
    pitch: 0,
    bearing: 0,
    duration: options.reducedMotion ? 0 : 900,
  };
}

export function createFeatureCameraPlan(
  feature: GeoFeature,
  mode: MapMode,
  options: CameraFramingOptions,
): CameraPlan {
  const padding = resolveHudPadding(options.viewport, options.hudPadding);
  const duration = options.reducedMotion ? 0 : mode === 'browse' ? 700 : 1_150;

  if (feature.id === WORLD_SCOPE_FEATURE_ID) return createBrowseCameraPlan(options);

  if (hasArea(feature) || isLinear(feature)) {
    return {
      method: 'fitBounds',
      bounds: expandBounds(mainPartBounds(feature), boundsExpansion(feature)),
      padding,
      maxZoom: maxZoomForFeature(feature),
      pitch: pitchForFeature(feature),
      bearing: 0,
      duration,
    };
  }

  return {
    method: 'flyTo',
    center: feature.centroid,
    zoom: pointZoom(feature),
    padding,
    pitch: pitchForFeature(feature),
    bearing: 0,
    duration,
    essential: false,
  };
}
