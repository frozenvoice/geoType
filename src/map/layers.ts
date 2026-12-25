import type { GeoPosition } from '../geodata/types';
import type {
  GeoFeature,
  GeoJsonFeature,
  GeoJsonFeatureCollection,
  MapDifficulty,
  MapMode,
} from './types';

export const MAP_SOURCE_IDS = {
  countries: 'game-countries-source',
  catalog: 'geotype-catalog',
  target: 'geotype-target',
  targetLabel: 'geotype-target-label-anchor',
  hover: 'geotype-hover',
} as const;

export const MAP_LAYER_IDS = {
  countryHit: 'game-countries-hit',
  countryHover: 'game-countries-hover',
  countrySelected: 'game-countries-selected',
  catalogFill: 'geotype-catalog-fill',
  catalogOutline: 'geotype-catalog-outline',
  catalogLine: 'geotype-catalog-line',
  catalogPoint: 'geotype-catalog-point',
  catalogLabel: 'geotype-catalog-label',
  targetFill: 'geotype-target-fill',
  targetOutline: 'geotype-target-outline',
  targetLineCasing: 'geotype-target-line-casing',
  targetLine: 'geotype-target-line',
  targetPointHalo: 'geotype-target-point-halo',
  targetPoint: 'geotype-target-point',
  targetLabel: 'geotype-target-label',
  hoverFill: 'geotype-hover-fill',
  hoverOutline: 'geotype-hover-outline',
  hoverLine: 'geotype-hover-line',
  hoverPoint: 'geotype-hover-point',
} as const;

/** MapLibre v5 rejects constant comparison arrays as legacy filters. */
export function createNoMatchFeatureFilter(): unknown[] {
  return ['==', ['get', 'id'], '__geotype:no-match__'];
}

export type MapLayerSpecification = {
  id: string;
  type: 'fill' | 'line' | 'circle' | 'symbol' | 'fill-extrusion';
  source: string;
  'source-layer'?: string;
  minzoom?: number;
  maxzoom?: number;
  filter?: unknown[];
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
};

export type MapStyleLayer = {
  id: string;
  type?: string;
  source?: string;
  'source-layer'?: string;
  layout?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
};

export type LabelLayerRule = {
  layerId: string;
  action: 'show' | 'hide' | 'hide-target-name';
  /** Keep only country and continent names of a mixed place layer. */
  countriesOnly?: boolean;
  targetNames?: string[];
};

export type LabelStrategyContext = {
  mode: MapMode;
  difficulty: MapDifficulty;
  target: GeoFeature | null;
  answerNames?: readonly string[];
  styleLayers: MapStyleLayer[];
};

export type LabelHidingStrategy = (context: LabelStrategyContext) => LabelLayerRule[];

function normalizedNames(feature: GeoFeature | null): string[] {
  if (!feature) return [];
  return Array.from(
    new Set(
      [feature.name, ...Object.values(feature.localizedNames), ...feature.aliases]
        .concat((feature.names ?? []).map((name) => name.value))
        .map((name) => name.normalize('NFC').trim())
        .filter(Boolean),
    ),
  );
}

function isTextLabel(layer: MapStyleLayer) {
  return layer.type === 'symbol' && layer.layout?.['text-field'] !== undefined;
}

/** Whether cities and towns belong on the map for this target. */
export function showsPlaceDetail(mode: MapMode, target: GeoFeature | null | undefined): boolean {
  if (mode === 'browse') return true;
  return Boolean(target) && target?.featureType !== 'country' && target?.featureType !== 'continent';
}

export const defaultLabelHidingStrategy: LabelHidingStrategy = ({
  mode,
  target,
  answerNames,
  styleLayers,
}) => {
  // The game's own answer label carries the target's name on purpose.
  const labels = styleLayers.filter((layer) => isTextLabel(layer) && layer.id !== MAP_LAYER_IDS.targetLabel);
  // A city name inside the highlighted country gives the country away, so only
  // neighbouring countries and waters stay as context for such a question.
  const coarse = !showsPlaceDetail(mode, target);
  const isPointDetail = (layer: MapStyleLayer) =>
    coarse && ['poi', 'aerodrome_label'].includes(layer['source-layer'] ?? '');
  const countriesOnly = (layer: MapStyleLayer) =>
    (coarse && layer['source-layer'] === 'place' ? { countriesOnly: true } : {});
  if (mode === 'browse') {
    return labels.map((layer) => ({ layerId: layer.id, action: 'show' }));
  }

  const targetNames = Array.from(new Set([
    ...normalizedNames(target),
    ...(answerNames ?? []).map((name) => name.normalize('NFC').trim()).filter(Boolean),
  ]));
  // The reveal draws the answer with its own label, so the basemap's copy of the
  // name stays masked there too instead of doubling up next to it.
  // For a city-level question the surrounding localities are what makes the
  // geography meaningful, so every difficulty masks only the target's names.
  return labels.map((layer) => (isPointDetail(layer)
    ? { layerId: layer.id, action: 'hide' as const }
    : {
        layerId: layer.id,
        action: 'hide-target-name' as const,
        targetNames,
        ...countriesOnly(layer),
      }));
};

export const COUNTRY_LABEL_FILTER: unknown[] = [
  'in', ['get', 'class'], ['literal', ['country', 'continent']],
];

export function createTargetNameExclusionFilter(targetNames: string[]): unknown[] | null {
  const names = Array.from(new Set(
    targetNames
      .flatMap((name) => [name.normalize('NFC'), name.normalize('NFD')])
      .map((name) => name.trim().toLocaleLowerCase('en-US'))
      .filter(Boolean),
  ));
  if (names.length === 0) return null;

  // A style can keep several language variants on the same vector feature.
  // Checking only the first populated field can leave an English or local
  // alias visible while another locale happens to exist, so every common
  // OpenMapTiles name property is excluded independently.
  const nameProperties = [
    'name',
    'name:ko',
    'name_ko',
    'name:en',
    'name_en',
    'name:latin',
    'name:nonlatin',
    'name_int',
    'name_local',
  ];
  const excludes = nameProperties.map((property) => [
    '!',
    [
      'in',
      ['downcase', ['coalesce', ['get', property], '']],
      ['literal', names],
    ],
  ]);
  return ['all', ...excludes];
}

export function combineMapFilters(
  original: unknown[] | null | undefined,
  additional: unknown[] | null,
): unknown[] | null | undefined {
  if (!additional) return original;
  if (!original) return additional;
  return ['all', original, additional];
}

export function toMapGeoJsonFeature(
  feature: GeoFeature,
  mode: MapMode,
  displayNameOverride?: string,
): GeoJsonFeature {
  const displayName = displayNameOverride
    ?? feature.localizedNames.ko
    ?? feature.localizedNames.en
    ?? feature.name;
  const properties: Record<string, unknown> = {
    id: feature.id,
    featureType: feature.featureType,
    source: feature.source,
    mode,
  };
  if (mode === 'reveal' || mode === 'browse') {
    properties.name = displayName;
    properties.parentIds = feature.parentIds;
  }

  return {
    type: 'Feature',
    id: feature.id,
    properties,
    geometry: feature.geometry,
  };
}

/** Below this on-screen size a polygon cannot be read as a place on the map. */
const TARGET_LOCATOR_MAX_PIXELS = 16;

type TargetPart = { extentDegrees: number; firstVertex: GeoPosition };

function largestTargetPart(feature: GeoFeature): TargetPart | null {
  const { geometry } = feature;
  const polygons = geometry.type === 'Polygon'
    ? [geometry.coordinates]
    : geometry.type === 'MultiPolygon'
      ? geometry.coordinates
      : [];
  let largest: TargetPart | null = null;
  for (const polygon of polygons) {
    const positions = polygon.flat();
    const firstVertex = positions[0];
    if (!firstVertex) continue;
    const longitudes = positions.map(([longitude]) => longitude);
    const latitudes = positions.map(([, latitude]) => latitude);
    const south = Math.min(...latitudes);
    const north = Math.max(...latitudes);
    const longitudeScale = Math.cos((((south + north) / 2) * Math.PI) / 180);
    const extentDegrees = Math.max(
      (Math.max(...longitudes) - Math.min(...longitudes)) * longitudeScale,
      north - south,
    );
    if (!largest || extentDegrees > largest.extentDegrees) largest = { extentDegrees, firstVertex };
  }
  return largest;
}

/**
 * Whether an area target is too small to see at this zoom. It measures the
 * largest single part because an island nation can span half the globe while
 * every island in it stays under a pixel.
 */
export function shouldShowTargetLocator(feature: GeoFeature, zoom: number): boolean {
  const largest = largestTargetPart(feature);
  if (!largest) return false;
  const pixelsPerDegree = (512 * 2 ** zoom) / 360;
  return largest.extentDegrees * pixelsPerDegree < TARGET_LOCATOR_MAX_PIXELS;
}

/**
 * A position on the target's drawn outline. An archipelago's centroid is often
 * open water, so a render check that only looks there misses a visible country.
 */
export function targetOutlineProbe(feature: GeoFeature): GeoPosition | null {
  return largestTargetPart(feature)?.firstVertex ?? null;
}

export function createTargetFeatureCollection(
  feature: GeoFeature | null,
  mode: MapMode,
  displayName?: string,
  options: { locator?: boolean } = {},
): GeoJsonFeatureCollection {
  if (!feature) return { type: 'FeatureCollection', features: [] };
  const target = toMapGeoJsonFeature(feature, mode, displayName);
  return {
    type: 'FeatureCollection',
    features: options.locator
      ? [target, { ...target, geometry: { type: 'Point', coordinates: feature.centroid } }]
      : [target],
  };
}

export function createTargetLabelCollection(feature: GeoFeature | null, displayName?: string): GeoJsonFeatureCollection {
  if (!feature) return { type: 'FeatureCollection', features: [] };
  return { type: 'FeatureCollection', features: [{
    ...toMapGeoJsonFeature(feature, 'reveal', displayName),
    geometry: { type: 'Point', coordinates: feature.centroid },
  }] };
}

export function createCatalogFeatureCollection(
  features: readonly GeoFeature[],
  mode: MapMode,
  targetFeatureId: string | null = null,
): GeoJsonFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: features.map((feature) => {
      const hideName = mode === 'question' && feature.id === targetFeatureId;
      const displayName = feature.localizedNames.ko ?? feature.localizedNames.en ?? feature.name;
      return {
        type: 'Feature',
        id: feature.id,
        properties: {
          id: feature.id,
          featureId: feature.id,
          featureType: feature.featureType,
          importance: feature.importance ?? 0,
          recommendedMinZoom: feature.recommendedMinZoom,
          recommendedMaxZoom: feature.recommendedMaxZoom,
          ...(hideName ? {} : { name: displayName }),
        },
        geometry: feature.geometry,
      };
    }),
  };
}

/**
 * Country polygons are an application-owned input surface. They intentionally
 * do not depend on, or try to reverse-map, labels from the basemap style.
 */
export function createCountryFeatureCollection(
  features: readonly GeoFeature[],
): GeoJsonFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: features
      .filter((feature) => feature.featureType === 'country')
      .map((feature) => ({
        type: 'Feature',
        id: feature.id,
        properties: {
          id: feature.id,
          featureId: feature.id,
          name: feature.localizedNames.ko ?? feature.localizedNames.en ?? feature.name,
          nameEn: feature.localizedNames.en ?? feature.name,
          countryCode: feature.countryCode ?? '',
          isoAlpha3: feature.countryCodeAlpha3 ?? feature.adminCodes?.[0] ?? '',
        },
        geometry: feature.geometry,
      })),
  };
}

export function createCountryLayerSpecifications(
  selectedCountryId: string | null,
): MapLayerSpecification[] {
  const selectedFilter: unknown[] = selectedCountryId
    ? ['==', ['get', 'id'], selectedCountryId]
    : createNoMatchFeatureFilter();
  return [
    {
      id: MAP_LAYER_IDS.countryHit,
      type: 'fill',
      source: MAP_SOURCE_IDS.countries,
      paint: {
        // Must remain rendered for MapLibre hit testing while staying visually
        // subordinate to the basemap.
        'fill-color': '#00693c',
        'fill-opacity': 0.008,
      },
    },
    {
      id: MAP_LAYER_IDS.countryHover,
      type: 'line',
      source: MAP_SOURCE_IDS.countries,
      filter: createNoMatchFeatureFilter(),
      paint: {
        'line-color': '#00693c',
        'line-width': 2.6,
        'line-opacity': 0.98,
      },
    },
    {
      id: MAP_LAYER_IDS.countrySelected,
      type: 'fill',
      source: MAP_SOURCE_IDS.countries,
      filter: selectedFilter,
      paint: {
        'fill-color': '#00693c',
        'fill-opacity': 0.3,
        'fill-outline-color': '#00693c',
      },
    },
  ];
}

function targetColor(mode: MapMode) {
  if (mode === 'reveal') return '#00693c';
  if (mode === 'question') return '#ffc800';
  return '#00693c';
}

export function createTargetLayerSpecifications(mode: MapMode): MapLayerSpecification[] {
  const color = targetColor(mode);
  // Yellow roads and pale land surround the yellow target, so its edge is dark.
  const edge = mode === 'question' ? '#1f2523' : color;
  const source = MAP_SOURCE_IDS.target;
  const polygonFilter = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];
  const lineFilter = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
  const pointFilter = ['==', ['geometry-type'], 'Point'];
  const layers: MapLayerSpecification[] = [
    {
      id: MAP_LAYER_IDS.targetFill,
      type: 'fill',
      source,
      filter: polygonFilter,
      paint: {
        'fill-color': color,
        'fill-opacity': mode === 'question' ? 0.6 : 0.3,
      },
    },
    {
      id: MAP_LAYER_IDS.targetOutline,
      type: 'line',
      source,
      filter: polygonFilter,
      paint: {
        'line-color': edge,
        'line-opacity': 1,
        'line-width': mode === 'question' ? 2.5 : 3,
      },
    },
    {
      id: MAP_LAYER_IDS.targetLineCasing,
      type: 'line',
      source,
      filter: lineFilter,
      paint: {
        'line-color': '#06101c',
        'line-width': 9,
        'line-opacity': 0.75,
      },
    },
    {
      id: MAP_LAYER_IDS.targetLine,
      type: 'line',
      source,
      filter: lineFilter,
      paint: {
        'line-color': color,
        'line-width': 5,
        'line-opacity': 0.95,
      },
    },
    {
      id: MAP_LAYER_IDS.targetPointHalo,
      type: 'circle',
      source,
      filter: pointFilter,
      paint: {
        'circle-radius': 16,
        'circle-color': color,
        'circle-opacity': 0.45,
        'circle-stroke-color': edge,
        'circle-stroke-width': 2,
      },
    },
    {
      id: MAP_LAYER_IDS.targetPoint,
      type: 'circle',
      source,
      filter: pointFilter,
      paint: {
        'circle-radius': 7,
        'circle-color': color,
        'circle-stroke-color': mode === 'question' ? edge : '#ffffff',
        'circle-stroke-width': 2,
      },
    },
  ];

  if (mode === 'reveal') {
    layers.push({
      id: MAP_LAYER_IDS.targetLabel,
      type: 'symbol',
      source: MAP_SOURCE_IDS.targetLabel,
      layout: {
        'text-field': ['get', 'name'],
        'text-size': 20,
        'text-font': ['Noto Sans Regular'],
        'text-offset': [0, 1.35],
        'text-anchor': 'top',
        'text-allow-overlap': true,
      },
      paint: {
        // The basemap is light, so dark letters stay legible where a dark halo
        // would fill in the strokes of dense Hangul.
        'text-color': '#00502d',
        'text-halo-color': '#ffffff',
        'text-halo-width': 2,
      },
    });
  }

  return layers;
}

export function createHoverLayerSpecifications(): MapLayerSpecification[] {
  const source = MAP_SOURCE_IDS.hover;
  return [
    {
      id: MAP_LAYER_IDS.hoverFill,
      type: 'fill',
      source,
      filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]],
      paint: { 'fill-color': '#00693c', 'fill-opacity': 0.12 },
    },
    {
      id: MAP_LAYER_IDS.hoverOutline,
      type: 'line',
      source,
      filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]],
      paint: { 'line-color': '#00693c', 'line-width': 2.5, 'line-opacity': 0.95 },
    },
    {
      id: MAP_LAYER_IDS.hoverLine,
      type: 'line',
      source,
      filter: ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]],
      paint: { 'line-color': '#00693c', 'line-width': 4, 'line-opacity': 0.95 },
    },
    {
      id: MAP_LAYER_IDS.hoverPoint,
      type: 'circle',
      source,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 8,
        'circle-color': '#00693c',
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
      },
    },
  ];
}

function catalogLabelFilter(mode: MapMode, difficulty: MapDifficulty): unknown[] {
  const hasName = ['has', 'name'];
  if (mode !== 'question' || difficulty === 'easy') return hasName;
  if (difficulty === 'normal') {
    return [
      'all',
      hasName,
      ['in', ['get', 'featureType'], ['literal', ['country', 'admin1', 'admin2', 'city', 'town']]],
    ];
  }
  if (difficulty === 'hard') {
    return [
      'all',
      hasName,
      ['in', ['get', 'featureType'], ['literal', ['country', 'admin1', 'admin2']]],
    ];
  }
  return createNoMatchFeatureFilter();
}

export function createCatalogLayerSpecifications(
  mode: MapMode,
  difficulty: MapDifficulty,
): MapLayerSpecification[] {
  const source = MAP_SOURCE_IDS.catalog;
  const polygonFilter = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];
  const lineFilter = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
  const pointFilter = ['==', ['geometry-type'], 'Point'];
  return [
    {
      id: MAP_LAYER_IDS.catalogFill,
      type: 'fill',
      source,
      filter: polygonFilter,
      paint: {
        'fill-color': '#4fc9e6',
        'fill-opacity': mode === 'browse' ? 0.08 : 0.025,
      },
    },
    {
      id: MAP_LAYER_IDS.catalogOutline,
      type: 'line',
      source,
      filter: polygonFilter,
      paint: {
        'line-color': '#76c9dc',
        'line-width': mode === 'browse' ? 1.2 : 0.8,
        'line-opacity': mode === 'browse' ? 0.68 : 0.42,
      },
    },
    {
      id: MAP_LAYER_IDS.catalogLine,
      type: 'line',
      source,
      filter: lineFilter,
      paint: {
        'line-color': ['match', ['get', 'featureType'], 'river', '#55b6dd', '#91a9b8'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.7, 14, 3],
        'line-opacity': mode === 'browse' ? 0.7 : 0.48,
      },
    },
    {
      id: MAP_LAYER_IDS.catalogPoint,
      type: 'circle',
      source,
      filter: pointFilter,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 2, 13, 5, 17, 8],
        'circle-color': '#56625d',
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 1.5,
        'circle-opacity': mode === 'question' ? 0.66 : 0.9,
      },
    },
    {
      id: MAP_LAYER_IDS.catalogLabel,
      type: 'symbol',
      source,
      filter: catalogLabelFilter(mode, difficulty),
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 2, 12, 14, 14],
        'text-offset': [0, 0.9],
        'text-anchor': 'top',
        'text-optional': true,
        'text-allow-overlap': false,
      },
      paint: {
        'text-color': '#1f2523',
        'text-halo-color': '#ffffff',
        'text-halo-width': 1.5,
      },
    },
  ];
}

export function deriveInteractiveLayerIds(
  styleLayers: MapStyleLayer[],
  configuredLayerIds: string[] = [],
): string[] {
  if (configuredLayerIds.length > 0) {
    const available = new Set(styleLayers.map((layer) => layer.id));
    return Array.from(new Set(configuredLayerIds)).filter((id) => available.has(id));
  }

  // Basemap IDs and properties are provider-specific and must never become
  // gameplay identities. GeoType appends only its own catalog layers after
  // this function returns; callers may still opt into a known custom layer by
  // explicitly passing configuredLayerIds.
  return [];
}

export type BuildingLayerOptions = {
  sourceId: string;
  sourceLayer: string;
  layerId?: string;
  minZoom?: number;
};

export function createBuildingLayerSpecification(
  options: BuildingLayerOptions,
): MapLayerSpecification {
  return {
    id: options.layerId ?? 'geotype-3d-buildings',
    type: 'fill-extrusion',
    source: options.sourceId,
    minzoom: Math.max(14, options.minZoom ?? 14),
    filter: ['any', ['has', 'render_height'], ['has', 'height']],
    layout: { visibility: 'visible' },
    paint: {
      'fill-extrusion-color': [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'render_height'], ['get', 'height']],
        0,
        '#466176',
        120,
        '#91b4c5',
      ],
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height']],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
      'fill-extrusion-opacity': 0.78,
    },
    'source-layer': options.sourceLayer,
  };
}
