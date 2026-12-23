import { LitElement, TemplateResult, html, css, unsafeCSS } from 'lit';
import { property, state } from 'lit/decorators.js';
import {
  HomeAssistant,
  LovelaceCard,
  LovelaceCardEditor,
  LovelaceCardConfig,
  BackgroundGraphEntitiesConfig,
  EntityConfig,
  ColorThreshold,
  HassEntity,
  LovelaceGridOptions,
} from './types.js';
import { scaleLinear, scaleTime, ScaleLinear } from 'd3-scale';
import { select, Selection } from 'd3-selection';
import { line as d3Line, curveBasis, curveLinear, curveNatural, curveStep, CurveFactory } from 'd3-shape';
import styles from './styles/card.styles.scss';
import {
  compileValueTransform,
  downsampleHistory,
  entityDisplayName,
  formatNumber,
  MS_IN_H,
  MS_IN_S,
  coerceNumber,
  positiveOr,
  S_IN_MIN,
  ValueTransform,
} from './utils.js';
import { extent, max as d3max, min as d3min } from 'd3-array';
import { EntityProblem, resolveEntity } from './entity.js';
import { localize } from './localize.js';

// Default configuration values
const DEFAULT_HOURS_TO_SHOW = 24;
const DEFAULT_LINE_WIDTH = 3;
const DEFAULT_LINE_OPACITY = 0.2;
const DEFAULT_POINTS_PER_HOUR = 1;
// Matches the default the README documents. Without it the card fetched history
// exactly once and then never again, so an unconfigured card froze forever.
const DEFAULT_UPDATE_INTERVAL = 600;
// Seconds to wait after a failed history request.
const RETRY_INTERVAL = 30;
const DEFAULT_CURVE = 'spline';

// D3/Rendering constants
const Y_AXIS_PADDING_FACTOR = 0.1;
const GRAPH_DOT_RADIUS = 2;

// Other constants
const ELEMENT_NAME = 'background-graph-entities';
const EDITOR_ELEMENT_NAME = `${ELEMENT_NAME}-editor`;
const UNAVAILABLE_ICON = 'mdi:alert-circle-outline';
// Only reached when `hass.localize` has no answer, so they still go through
// the card's own translations rather than staying English.
const UNAVAILABLE_KEY = 'component.bge.card.unavailable';
const UNKNOWN_KEY = 'component.bge.card.unknown';
// Upper bound for an inferred fraction-digit count handed to Intl.NumberFormat.
const MAX_FRACTION_DIGITS = 20;
// Home Assistant's entity-id pattern (`VALID_ENTITY_ID` in homeassistant/core.py).
const VALID_ENTITY_ID = /^(?!.+__)(?!_)[\da-z_]+(?<!_)\.(?!_)[\da-z_]+(?<!_)$/;

// Domains that can be `on`/`off` and that `homeassistant.toggle` handles. An
// allow-list, because Home Assistant ignores the call for any other domain
// (`schedule`, `calendar`, `water_heater`, ...) and the switch would do nothing.
const TOGGLEABLE_DOMAINS = new Set([
  'alert',
  'automation',
  'climate',
  'fan',
  'group',
  'humidifier',
  'input_boolean',
  'light',
  'media_player',
  'remote',
  'script',
  'siren',
  'switch',
]);

/** A group is toggled through its members, so at least one has to support it. */
function canToggle(entityId: string, stateObj: HassEntity): boolean {
  const ids = entityId.startsWith('group.')
    ? ((stateObj.attributes.entity_id as string[] | undefined) ?? [])
    : [entityId];
  return ids.some((id) => TOGGLEABLE_DOMAINS.has(id.split('.')[0]));
}

// Only `not_configured` reaches this map today. `not_found` is listed but never
// read - _renderProblemRow branches to Home Assistant's own "Unavailable"
// wording for it, which is what the card has always shown - and `wrong_domain`
// and `not_numeric` cannot be produced at all, because the render path calls
// resolveEntity() without the options that raise them. The entries stay because
// the Record type demands one per reason; they become live the moment a caller
// passes `domains` or `numeric`.
const PROBLEM_MESSAGE_KEYS: Record<EntityProblem, string> = {
  not_configured: 'no_entity',
  not_found: 'not_found',
  wrong_domain: 'wrong_domain',
  unavailable: 'no_entity',
  not_numeric: 'not_numeric',
};

// Quantities that change slowly enough to draw a smooth background line. Power,
// current, battery and the like are left out: the card fits any numeric sensor,
// and suggesting it for every one of them would crowd the picker. Plain
// `pressure` is left out too - it also covers appliance, water and tyre pressure.
const SUGGESTED_DEVICE_CLASSES = new Set([
  'temperature',
  'humidity',
  'atmospheric_pressure',
  'carbon_dioxide',
  'pm25',
  'pm10',
  'moisture',
]);

/** Whether the card picker's "by entity" tab should offer this card for an entity. */
function isSuggestedEntity(hass: HomeAssistant | undefined, entityId: string): boolean {
  if (typeof entityId !== 'string' || !entityId.startsWith('sensor.')) return false;
  const attributes = hass?.states?.[entityId]?.attributes;
  if (attributes?.state_class !== 'measurement') return false;
  if (!SUGGESTED_DEVICE_CLASSES.has(String(attributes.device_class ?? ''))) return false;
  const entry = hass?.entities?.[entityId];
  return !entry?.entity_category && !entry?.hidden;
}

const CURVE_FACTORIES = {
  linear: curveLinear,
  step: curveStep,
  spline: curveBasis,
  natural: curveNatural,
};

declare global {
  interface Window {
    customCards?: {
      type: string;
      name: string;
      description: string;
      documentationURL: string;
      preview?: boolean;
      getEntitySuggestion?: (hass: HomeAssistant, entityId: string) => { config: LovelaceCardConfig } | null;
    }[];
  }
}

interface HistorySeries {
  raw: { timestamp: Date; value: number }[];
  downsampled: { timestamp: Date; value: number }[];
}

type HistoryMap = Map<string, HistorySeries>;

interface LovelaceCardHelpers {
  createCardElement(config: LovelaceCardConfig): Promise<LovelaceCard>;
}

interface CustomWindow extends Window {
  loadCardHelpers?: () => Promise<LovelaceCardHelpers>;
}

type LovelaceCardConstructor = {
  new (): LovelaceCard;
  getConfigElement(): Promise<LovelaceCardEditor>;
};

export class BackgroundGraphEntities extends LitElement implements LovelaceCard {
  @property({ attribute: false }) public hass!: HomeAssistant;
  @property({ type: Boolean, reflect: true }) public editMode = false;
  @state() private _config!: BackgroundGraphEntitiesConfig;
  @state() private _entities: EntityConfig[] = [];
  @state() private _history: HistoryMap = new Map();
  // Sequence number of the latest history request; older responses are dropped.
  private _historyRequestSeq = 0;
  private _historyFetched = false;
  private _lastFetchAt = 0;
  private _lastFetchFailed = false;
  // The history-relevant slice of the config, so an unrelated edit does not
  // throw away data that is still correct.
  private _historySignature?: string;
  private _timerId?: number;
  // Compiled value_transform functions, memoized per entity+expression so config
  // rebuilds (e.g. editor edits) neither recompile nor re-warn. `null` caches a
  // failed compile.
  private _transformCache = new Map<string, ValueTransform | null>();
  // Memoized _pickHistoryValue results; see the comment there.
  private _aggregateCache = new WeakMap<HistorySeries, Map<string, Map<ValueTransform | null, number | undefined>>>();

  private _renderRetryMap = new Map<HTMLElement, number>();
  private _resizeObserver?: ResizeObserver;
  private _resizeFrame?: number;
  private _sortedEntities: EntityConfig[] = [];
  private _lastSortedEntityIds: string[] = [];

  public setConfig(config: BackgroundGraphEntitiesConfig): void {
    // An empty list item (a stray `-` in YAML) arrives as null.
    const entities = Array.isArray(config?.entities) ? config.entities.filter(Boolean) : [];
    if (entities.length === 0) {
      // setConfig can run before `hass` is set, and `localize` needs it.
      throw new Error(
        this.hass
          ? localize(this.hass, 'component.bge.card.no_entities_defined')
          : 'You need to define at least one entity',
      );
    }

    this._config = config;
    this._entities = entities.map((entityConf) =>
      typeof entityConf === 'string' ? { entity: entityConf } : entityConf,
    );

    // Only refetch when the config actually changes what the recorder would be
    // asked for. Typing in the visual editor calls setConfig on every keystroke,
    // and unconditional invalidation turned ten characters in the title field
    // into ten full history reloads.
    const signature = JSON.stringify([
      this._entities.map((entityConf) => entityConf.graph_entity || entityConf.entity),
      config.hours_to_show ?? null,
      config.points_per_hour ?? null,
      config.show_gaps === true,
    ]);
    if (signature !== this._historySignature) {
      this._historySignature = signature;
      this._historyFetched = false;
      this._history = new Map();
    }
    this._scheduleFetch();
  }

  connectedCallback(): void {
    super.connectedCallback();
    this._scheduleFetch();
    this._observeResize();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this._timerId);
    this._resizeObserver?.disconnect();
    this._resizeObserver = undefined;
    if (this._resizeFrame !== undefined) {
      cancelAnimationFrame(this._resizeFrame);
      this._resizeFrame = undefined;
    }
    this._renderRetryMap.clear();
  }

  // Each graph is an svg with a pixel viewBox and `preserveAspectRatio="none"`,
  // so a column that changes width stretches the strokes instead of redrawing
  // them. Redraw on resize; coalesced into one frame because the observer fires
  // for every step of a drag.
  private _observeResize(): void {
    if (this._resizeObserver || typeof ResizeObserver === 'undefined') return;
    this._resizeObserver = new ResizeObserver(() => {
      if (this._resizeFrame !== undefined) cancelAnimationFrame(this._resizeFrame);
      this._resizeFrame = requestAnimationFrame(() => {
        this._resizeFrame = undefined;
        this._renderAllGraphs();
      });
    });
    this._resizeObserver.observe(this);
  }

  // Home Assistant keeps the element when the user switches views, so the wait
  // counts from the last request, not from the moment the card is shown again.
  private _scheduleFetch(): void {
    clearTimeout(this._timerId);
    // The first request for a config is made by updated().
    if (!this._historyFetched || !this.isConnected) return;
    // An explicit 0 is the documented way to switch refreshing off; anything
    // negative is not a shorter interval but a typo, so it falls back instead.
    // A quoted YAML `"0"` means the same as a bare `0`, so coerce before both.
    const configured = coerceNumber(this._config.update_interval);
    const interval = configured === 0 ? 0 : positiveOr(configured, DEFAULT_UPDATE_INTERVAL);
    const wait = this._lastFetchFailed ? RETRY_INTERVAL : interval;
    if (wait === 0) return;
    const due = this._lastFetchAt + wait * MS_IN_S - Date.now();
    this._timerId = window.setTimeout(() => this._fetchAndStoreAllHistory(), Math.max(0, due));
  }

  public static async getConfigElement(): Promise<LovelaceCardEditor> {
    // Ensure that the required Home Assistant components are loaded before creating the editor
    // by loading a core editor that uses them. This card requires Home Assistant 2023.4+
    // which provides `loadCardHelpers`.
    const loadHelpers = (window as CustomWindow).loadCardHelpers;
    if (!loadHelpers) {
      throw new Error('This card requires Home Assistant 2023.4+ and `loadCardHelpers` is not available.');
    }
    const helpers = await loadHelpers();
    // This is a trick to load the editor dependencies (e.g., ha-entity-picker)
    // by creating an instance of an entities card and triggering its editor to load.
    const entitiesCard = await helpers.createCardElement({ type: 'entities', entities: [] });
    await (entitiesCard.constructor as LovelaceCardConstructor).getConfigElement();

    await import('./editor.js');
    return document.createElement(EDITOR_ELEMENT_NAME) as LovelaceCardEditor;
  }

  /**
   * The config the card picker previews with.
   *
   * It used to hard-code `sun.sun`, whose state is a word and whose history is
   * therefore ungraphable - the preview showed a row and no graph at all. A
   * numeric sensor is picked instead, from the ids Home Assistant offers and
   * otherwise from the whole state machine, preferring smooth measurements. `hours_to_show` is gone: it only
   * repeated the default, and a stub should carry nothing a user did not choose.
   */
  public static getStubConfig(hass?: HomeAssistant, entities?: string[]): Record<string, unknown> {
    // `hass` is genuinely absent on some picker paths, so nothing here may
    // dereference it without a guard.
    const candidates = entities?.length ? entities : Object.keys(hass?.states ?? {});
    const graphable = (id: string, domains?: string[]): boolean =>
      resolveEntity(hass, id, { domains, numeric: true }).ok;
    const primaryMeasurement = (id: string): boolean => {
      const entry = hass?.entities?.[id];
      return hass?.states?.[id]?.attributes?.state_class === 'measurement' && !entry?.entity_category && !entry?.hidden;
    };

    // Best first: what the "by entity" tab would suggest, then any primary
    // measurement sensor, so a diagnostic or a counter is only the last resort.
    const pick =
      candidates.find((id) => isSuggestedEntity(hass, id) && graphable(id)) ??
      candidates.find((id) => graphable(id, ['sensor']) && primaryMeasurement(id)) ??
      candidates.find((id) => graphable(id, ['sensor'])) ??
      candidates.find((id) => graphable(id)) ??
      candidates[0];

    // An empty id renders the card's own "no entity configured" row, which is a
    // better preview than a throw from setConfig.
    return { entities: [{ entity: pick ?? '' }] };
  }

  /**
   * The card the picker's "by entity" tab offers (HA 2026.6+), for smooth sensors
   * only. It is the stub config for that one entity, plus the `custom:` type HA
   * would otherwise add itself - a config returned from here is taken literally.
   */
  public static getEntitySuggestion(hass: HomeAssistant, entityId: string): { config: LovelaceCardConfig } | null {
    if (!isSuggestedEntity(hass, entityId)) return null;
    return { config: { type: `custom:${ELEMENT_NAME}`, ...BackgroundGraphEntities.getStubConfig(hass, [entityId]) } };
  }

  /**
   * Sizing for sections dashboards.
   *
   * `rows: 'auto'` rather than a height worked out from the entity count, the
   * row height and the header: the estimate and what the card paints are two
   * separate calculations, and they drift apart. Every row the card does not
   * render - an entity that is gone, a header the config turned off - is then
   * space the section still reserves, and the card sits above a gap. Home
   * Assistant measures the rendered height instead, which is always right.
   */
  public getGridOptions(): LovelaceGridOptions {
    return { columns: 'full', min_columns: 6, rows: 'auto', min_rows: 1 };
  }

  // `hass` is a new object on every state change in the house. Only the parts a
  // row reads are worth a render.
  protected shouldUpdate(changedProperties: Map<string | number | symbol, unknown>): boolean {
    if (!changedProperties.has('hass') || changedProperties.size > 1) return true;
    const oldHass = changedProperties.get('hass') as HomeAssistant | undefined;
    const hass = this.hass;
    if (!oldHass || !hass) return true;
    return (
      (['locale', 'language', 'localize', 'themes', 'formatEntityName'] as const).some(
        (key) => oldHass[key] !== hass[key],
      ) ||
      this._entities.some((conf) =>
        [conf.entity, conf.graph_entity, conf.extra_value_entity].some(
          (id) => id && (oldHass.states[id] !== hass.states[id] || oldHass.entities?.[id] !== hass.entities?.[id]),
        ),
      )
    );
  }

  protected updated(changedProperties: Map<string | number | symbol, unknown>): void {
    if (this._config && this.hass && !this._historyFetched) {
      this._historyFetched = true; // Prevent re-fetching on every subsequent update
      this._fetchAndStoreAllHistory();
    }

    const sortedIds = this._sortedEntities.map((e) => e.entity);
    const orderChanged =
      sortedIds.length !== this._lastSortedEntityIds.length ||
      sortedIds.some((id, idx) => id !== this._lastSortedEntityIds[idx]);

    if (orderChanged) {
      this._lastSortedEntityIds = sortedIds;
    }

    // Rerender graphs when history data, config, edit mode, or entity order changes.
    if (
      changedProperties.has('_history') ||
      changedProperties.has('_config') ||
      changedProperties.has('editMode') ||
      orderChanged
    ) {
      // Defer rendering to the next frame to ensure the DOM is fully updated.
      requestAnimationFrame(() => this._renderAllGraphs());
    }
  }

  private _getCurveFactory(): CurveFactory {
    const curveType = this._config?.curve || DEFAULT_CURVE;
    // Fallback to spline (curveBasis) if an invalid curve type is provided from the config.
    return CURVE_FACTORIES[curveType as keyof typeof CURVE_FACTORIES] ?? CURVE_FACTORIES.spline;
  }

  private _renderAllGraphs(): void {
    // If the component is no longer connected to the DOM, stop.
    if (!this.isConnected) return;

    const containers = this.renderRoot.querySelectorAll<HTMLElement>('.graph-container');
    if (!this._config?.entities) return;

    containers.forEach((container) => {
      const entityId = container.dataset.entityId;
      if (entityId) {
        // Resolve by row index: the same entity can appear in several rows with
        // different transforms/appearance, and find-by-id would give them all
        // the first row's config.
        const indexed = this._entities[Number(container.dataset.entityIndex)];
        const entityConfig = indexed?.entity === entityId ? indexed : this._entities.find((e) => e.entity === entityId);
        if (!entityConfig) return;
        const graphEntityId = entityConfig.graph_entity || entityId;
        const historyData = this._history.get(graphEntityId);
        // Transform here rather than at fetch time: stored history can be shared
        // by rows with different transforms. Downstream (y-domain, graph_min/max,
        // thresholds, dots) then operates entirely in transformed units. The
        // row's transform deliberately applies even when graph_entity is a
        // different entity: row-scoped thresholds/bounds must match the line.
        const transform = this._getTransform(entityConfig);
        const data =
          transform && historyData?.downsampled
            ? historyData.downsampled.map((d) => ({ timestamp: d.timestamp, value: transform(d.value) }))
            : historyData?.downsampled;
        this._renderD3Graph(container, data, entityConfig);
      }
    });
  }

  private _createGradient(
    svg: Selection<SVGSVGElement, unknown, null, undefined>,
    yScale: ScaleLinear<number, number>,
    gradientId: string,
    thresholds: ColorThreshold[],
  ): string {
    const thresholdDomain = extent(thresholds, (t) => t.value) as [number, number];
    const gradient = svg
      .append('defs')
      .append('linearGradient')
      .attr('id', gradientId)
      .attr('gradientUnits', 'userSpaceOnUse')
      .attr('x1', 0)
      .attr('y1', yScale(thresholdDomain[0]))
      .attr('x2', 0)
      .attr('y2', yScale(thresholdDomain[1]));

    const sortedThresholds = [...thresholds].sort((a, b) => a.value - b.value);
    sortedThresholds.forEach((threshold) => {
      const range = thresholdDomain[1] - thresholdDomain[0];
      const offset = range > 0 ? (threshold.value - thresholdDomain[0]) / range : 0;
      gradient
        .append('stop')
        .attr('offset', `${Math.max(0, Math.min(1, offset)) * 100}%`)
        .attr('stop-color', threshold.color);
    });

    return `url(#${gradientId})`;
  }

  // One order of precedence for line, dots and icon: the row's thresholds, the
  // row's line color, the global thresholds, the global line color, the theme.
  private _getGraphColors(entityConfig?: EntityConfig): { thresholds: ColorThreshold[]; lineColor: string } {
    const row = entityConfig?.overwrite_graph_appearance ? entityConfig : undefined;
    return {
      thresholds: row?.color_thresholds ?? (row?.line_color ? undefined : this._config.color_thresholds) ?? [],
      lineColor: row?.line_color ?? this._config.line_color ?? (this.hass.themes?.darkMode ? 'white' : 'black'),
    };
  }

  private _setupGradient(
    svg: Selection<SVGSVGElement, unknown, null, undefined>,
    yScale: ScaleLinear<number, number>,
    gradientId: string,
    entityConfig?: EntityConfig,
  ): string {
    const { thresholds, lineColor } = this._getGraphColors(entityConfig);
    return thresholds.length > 0 ? this._createGradient(svg, yScale, gradientId, thresholds) : lineColor;
  }

  private _getDotColor(value: number, entityConfig?: EntityConfig): string {
    const { thresholds, lineColor } = this._getGraphColors(entityConfig);
    if (thresholds.length === 0) return lineColor;

    const sortedThresholds = [...thresholds].sort((a, b) => a.value - b.value);
    const colorScale = scaleLinear<string>()
      .domain(sortedThresholds.map((t) => t.value))
      .range(sortedThresholds.map((t) => t.color))
      .clamp(true);
    return colorScale(value);
  }

  private _pickHistoryValue(
    historyData: HistorySeries | undefined,
    source: 'latest' | 'max' | 'min' | 'avg' | 'median',
    transform?: ValueTransform,
  ): number | undefined {
    if (!historyData) return undefined;
    // History is immutable between fetches, so an aggregate cannot change until
    // _history is replaced — yet every hass-driven render used to re-scan the
    // full raw array (one transform call per sample) for each consumer: row
    // value, sort comparator (both operands, per comparison), title average,
    // and icon color. Memoize per series object; a fetch builds fresh series
    // objects, so the WeakMap invalidates itself and old entries are GC'd. The
    // transform key is the compiled function's reference, which is stable via
    // _transformCache, so rows sharing a graph_entity with different transforms
    // get separate entries.
    let bySource = this._aggregateCache.get(historyData);
    if (!bySource) {
      bySource = new Map();
      this._aggregateCache.set(historyData, bySource);
    }
    let byTransform = bySource.get(source);
    if (!byTransform) {
      byTransform = new Map();
      bySource.set(source, byTransform);
    }
    const transformKey = transform ?? null;
    if (byTransform.has(transformKey)) return byTransform.get(transformKey);
    const value = this._computeHistoryValue(historyData, source, transform);
    byTransform.set(transformKey, value);
    return value;
  }

  private _computeHistoryValue(
    historyData: HistorySeries,
    source: 'latest' | 'max' | 'min' | 'avg' | 'median',
    transform?: ValueTransform,
  ): number | undefined {
    // Skip the start anchor of downsampled: it repeats the first bucket's value and would weigh it twice.
    const history = source === 'max' || source === 'min' ? historyData.raw : historyData.downsampled.slice(1);
    if (!history || history.length === 0) return undefined;
    // Transform before aggregating: for a decreasing transform (e.g. `50 - x`)
    // the max of transformed values is not the transform of the raw max.
    const finite = history.map((h) => (transform ? transform(h.value) : h.value)).filter((v) => Number.isFinite(v));
    if (finite.length === 0) return undefined;
    if (source === 'max') return d3max(finite);
    if (source === 'min') return d3min(finite);
    if (source === 'avg') return finite.reduce((sum, v) => sum + v, 0) / finite.length;
    if (source === 'median') {
      // Median of the points: sort a copy (don't mutate finite),
      // then average the two middle values for an even count.
      const sorted = [...finite].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    }
    return finite[finite.length - 1];
  }

  private _getCompiledTransform(expression: string | undefined, entityId: string): ValueTransform | undefined {
    if (!expression) return undefined;
    const key = `${entityId}\n${expression}`;
    let compiled = this._transformCache.get(key);
    if (compiled === undefined) {
      compiled = compileValueTransform(expression, entityId) ?? null;
      this._transformCache.set(key, compiled);
    }
    return compiled ?? undefined;
  }

  private _getTransform(entityConfig: EntityConfig): ValueTransform | undefined {
    return this._getCompiledTransform(entityConfig.value_transform, entityConfig.entity);
  }

  /**
   * Resolves the number a row displays, sorts, and averages by: parse the state,
   * apply the row's value_transform, then override from history when
   * value_source demands it. `broken` marks a configured transform that failed
   * (compile error, or a finite state mapped to a non-finite result); the value
   * then falls back to raw, and the caller must fall back to the raw unit too —
   * keeping the override would label raw numbers with the wrong unit.
   */
  private _getEffectiveValue(
    entityConfig: EntityConfig,
    stateObj: HassEntity,
  ): { num: number; str: string; broken: boolean; canUseValueSource: boolean } {
    // The whole state has to be a number: parseFloat read a timestamp like
    // `2026-09-26T04:58:37+00:00` as 2026 and the row showed "2,026".
    const stateNum = coerceNumber(stateObj.state) ?? NaN;
    const isBooleanState = stateObj.state === 'on' || stateObj.state === 'off';
    // value_source only applies for numeric entities whose graph shares the same
    // entity — otherwise max/min would be over a different series.
    const canUseValueSource =
      !isBooleanState && (!entityConfig.graph_entity || entityConfig.graph_entity === entityConfig.entity);
    const valueSource = canUseValueSource ? (entityConfig.value_source ?? 'latest') : 'latest';

    let transform = this._getTransform(entityConfig);
    const transformedNum = transform ? transform(stateNum) : stateNum;
    const broken =
      !!entityConfig.value_transform && (!transform || (Number.isFinite(stateNum) && !Number.isFinite(transformedNum)));
    if (broken) transform = undefined;

    let num = broken ? stateNum : transformedNum;
    // A non-finite stateNum (boolean/unavailable/unknown) keeps the raw state
    // string so _localizeSpecialState still recognizes it.
    let str = transform && Number.isFinite(stateNum) ? String(num) : stateObj.state;
    if (valueSource !== 'latest') {
      const historyValue = this._pickHistoryValue(this._history.get(entityConfig.entity), valueSource, transform);
      if (historyValue !== undefined) {
        num = historyValue;
        str = String(historyValue);
      }
    }
    return { num, str, broken, canUseValueSource };
  }

  // A shrinking transform (e.g. kB/s → Mb/s) can push a value below the
  // precision inferred from the raw state string ('50' → 0 decimals → '0 Mb/s'),
  // so guarantee two significant digits when the transformed magnitude is < 10.
  // Clamped because the result feeds Intl.NumberFormat, which throws above 100
  // fraction digits: an expression like `Math.exp(-x)` would otherwise break the
  // row instead of degrading. Past ~17 digits a double carries no more precision.
  private _transformPrecisionFloor(value: number): number {
    const abs = Math.abs(value);
    if (!Number.isFinite(value) || abs === 0 || abs >= 10) return 0;
    return Math.min(Math.ceil(-Math.log10(abs)) + 1, MAX_FRACTION_DIGITS);
  }

  private _getAutoIconColor(entityConfig: EntityConfig): string | undefined {
    if (!entityConfig.auto_icon_color) return undefined;
    const graphEntityId = entityConfig.graph_entity || entityConfig.entity;
    const history = this._history.get(graphEntityId);
    const source = entityConfig.auto_icon_color_source ?? 'latest';
    const transform = this._getTransform(entityConfig);
    const value = this._pickHistoryValue(history, source, transform);
    if (value === undefined) return undefined;
    // `latest` is the live state: the last history bucket is an average from the last fetch.
    const liveNum = source === 'latest' ? coerceNumber(this.hass?.states[graphEntityId]?.state) : undefined;
    const live = liveNum !== undefined && transform ? transform(liveNum) : liveNum;
    return this._getDotColor(live !== undefined && Number.isFinite(live) ? live : value, entityConfig);
  }

  private _getSortedEntities(): EntityConfig[] {
    if (!this.hass || !this._config || !this._entities) {
      return [];
    }
    if (!this._config.sort || !this._config.sort.method || this._config.sort.method === 'none') {
      return this._entities;
    }

    const { method, reverse, numeric = true } = this._config.sort;
    const sorted = [...this._entities];

    // Keep track of the original indexes to maintain stable sorting for equal items.
    const originalIndexes = new Map<EntityConfig, number>();
    this._entities.forEach((entity, index) => originalIndexes.set(entity, index));

    sorted.sort((a, b) => {
      const stateObjA = this.hass.states[a.entity];
      const stateObjB = this.hass.states[b.entity];

      const isAvailableA = !!stateObjA && stateObjA.state !== 'unavailable' && stateObjA.state !== 'unknown';
      const isAvailableB = !!stateObjB && stateObjB.state !== 'unavailable' && stateObjB.state !== 'unknown';

      // For state and value sorting, always push unavailable entities to the bottom
      if (method !== 'name') {
        if (isAvailableA !== isAvailableB) {
          return isAvailableA ? -1 : 1;
        }

        if (!isAvailableA && !isAvailableB) {
          return (originalIndexes.get(a) ?? 0) - (originalIndexes.get(b) ?? 0);
        }
      }

      let comparison = 0;

      if (method === 'name') {
        // `|| ''` because a row can be missing its `entity` key entirely, and
        // `undefined.localeCompare` took the whole card down.
        const nameA = entityDisplayName(this.hass, a.entity, a.name);
        const nameB = entityDisplayName(this.hass, b.entity, b.name);
        comparison = nameA.localeCompare(nameB, this.hass.language || 'en', {
          sensitivity: 'base',
          numeric: numeric,
        });
      } else if (method === 'state' || method === 'value') {
        let valA: string | number;
        let valB: string | number;

        if (method === 'state') {
          valA = stateObjA.state;
          valB = stateObjB.state;
        } else {
          // method === 'value'
          const effectiveNumA = this._getEffectiveValue(a, stateObjA).num;
          valA = isNaN(effectiveNumA) ? stateObjA.state : effectiveNumA;
          const effectiveNumB = this._getEffectiveValue(b, stateObjB).num;
          valB = isNaN(effectiveNumB) ? stateObjB.state : effectiveNumB;
        }

        if (numeric) {
          const numA = coerceNumber(valA);
          const numB = coerceNumber(valB);

          const isNumA = numA !== undefined;
          const isNumB = numB !== undefined;

          if (isNumA && isNumB) {
            comparison = numA - numB;
          } else if (isNumA !== isNumB) {
            comparison = isNumA ? -1 : 1;
          } else {
            comparison = String(valA).localeCompare(String(valB), this.hass.language || 'en', {
              sensitivity: 'base',
              numeric: true,
            });
          }
        } else {
          comparison = String(valA).localeCompare(String(valB), this.hass.language || 'en', {
            sensitivity: 'base',
          });
        }
      }

      if (reverse) {
        comparison = -comparison;
      }

      // Maintain stable sort order for identical values
      if (comparison === 0) {
        return (originalIndexes.get(a) ?? 0) - (originalIndexes.get(b) ?? 0);
      }

      return comparison;
    });

    return sorted;
  }

  public getCardSize(): number {
    return this._entities.length + 1;
  }

  private _openEntityPopup(entityId: string): void {
    const event = new CustomEvent('hass-more-info', {
      bubbles: true,
      cancelable: false,
      composed: true,
      detail: { entityId },
    });
    this.dispatchEvent(event);
  }

  private _toggleEntity(entityId: string, toggle?: HTMLElement & { checked?: boolean }): void {
    this.hass.callService('homeassistant', 'toggle', { entity_id: entityId }).catch(() => {
      // Home Assistant has already shown the error. The state did not change, so
      // no render moves the switch back.
      if (toggle) toggle.checked = this.hass.states[entityId]?.state === 'on';
    });
  }

  // HA reports these two states for every domain. They are words, not measurements, so
  // they must never be run through number formatting or get a unit appended ("unknown °C").
  private _localizeSpecialState(state: string): string | undefined {
    if (state === 'unavailable')
      return this.hass.localize('state.default.unavailable') || localize(this.hass, UNAVAILABLE_KEY);
    if (state === 'unknown') return this.hass.localize('state.default.unknown') || localize(this.hass, UNKNOWN_KEY);
    return undefined;
  }

  // Formats another entity's state for display next to the main value, shared by
  // graph_entity and extra_value_entity so both read the same. nameConfig (extra_value_name
  // only) labels it: a string verbatim, `true` the entity's name. The label survives an
  // unavailable entity, so the row still says which value is missing.
  private _formatCompanionValue(
    entityId: string,
    nameConfig?: string | boolean,
    transformExpr?: string,
    unitConfig?: string | false,
  ): string {
    const stateObj = this.hass.states[entityId];

    const label =
      nameConfig === true
        ? entityDisplayName(this.hass, entityId)
        : typeof nameConfig === 'string'
          ? nameConfig
          : undefined;

    let value: string;
    if (!stateObj) {
      value = this.hass.localize('state.default.unavailable') || localize(this.hass, UNAVAILABLE_KEY);
    } else {
      const specialState = this._localizeSpecialState(stateObj.state);
      if (specialState) {
        value = specialState;
      } else {
        const stateNum = coerceNumber(stateObj.state) ?? NaN;
        const transform = this._getCompiledTransform(transformExpr, entityId);
        const transformedNum = transform ? transform(stateNum) : stateNum;
        // Same fail-safe as the main value: a broken transform falls back to
        // the raw value AND the raw unit rather than mislabeling.
        const broken =
          !!transformExpr && (!transform || (Number.isFinite(stateNum) && !Number.isFinite(transformedNum)));
        const num = broken ? stateNum : transformedNum;
        const unitOverride = unitConfig === false ? '' : unitConfig;
        const unit = (broken ? undefined : unitOverride) ?? stateObj.attributes.unit_of_measurement ?? '';
        let precision = this.hass.entities[entityId]?.display_precision;
        if (!broken && transform && precision === undefined && !isNaN(stateNum)) {
          // Companions normally format only with an explicit registry precision,
          // but a transformed number must be formatted (String(num) can carry
          // float artifacts) — infer from the raw state like the main value.
          const rawDecimals = stateObj.state.includes('.')
            ? stateObj.state.length - stateObj.state.indexOf('.') - 1
            : 0;
          precision = Math.max(rawDecimals, this._transformPrecisionFloor(num));
        }
        if (!Number.isFinite(num)) {
          // Same rule as the main value: a text state gets no unit.
          value = stateObj.state;
        } else {
          const formattedValue =
            typeof precision === 'number' ? formatNumber(num, this.hass.locale, precision) : stateObj.state;
          value = [formattedValue, unit].filter(Boolean).join(' ');
        }
      }
    }

    return label ? `${label}: ${value}` : value;
  }

  private _renderEntityRow(entityConfig: EntityConfig): TemplateResult {
    const resolved = resolveEntity(this.hass, entityConfig.entity);
    // `unavailable`/`unknown` keep a normal row: the value column localises the
    // state, which tells the user more than a warning row would. Everything else
    // is a configuration problem the row has to name.
    if (!resolved.ok && resolved.reason !== 'unavailable') {
      return this._renderProblemRow(entityConfig, resolved.reason);
    }
    const stateObj = this.hass.states[entityConfig.entity];
    const entityDisplay = this.hass.entities[entityConfig.entity];
    // Lets _renderAllGraphs resolve THIS row's config even when the same entity
    // appears in several rows (reference identity, so duplicates resolve too).
    const entityIndex = this._entities.indexOf(entityConfig);
    const stateNum = coerceNumber(stateObj.state) ?? NaN;
    let displayValue: string;
    const isBooleanState = stateObj.state === 'on' || stateObj.state === 'off';
    const isToggleable = isBooleanState && canToggle(entityConfig.entity, stateObj);
    const isTileStyle = this._config.tile_style === true;
    const isActive = isBooleanState && stateObj.state === 'on';
    const autoIconColor = this._getAutoIconColor(entityConfig);
    const iconColor = autoIconColor ?? entityConfig.icon_color;
    const showGraphState = entityConfig.show_graph_entity_state ?? false;
    const showIcon = entityConfig.show_icon ?? this._config.show_icon ?? true;

    const secondaryDisplayValue =
      entityConfig.graph_entity && showGraphState ? this._formatCompanionValue(entityConfig.graph_entity) : undefined;

    // Unlike graph_entity, extra_value_entity never affects the graph or the click target.
    const extraDisplayValue = entityConfig.extra_value_entity
      ? this._formatCompanionValue(
          entityConfig.extra_value_entity,
          entityConfig.extra_value_name,
          entityConfig.extra_value_transform,
          entityConfig.extra_value_unit,
        )
      : undefined;

    const iconStyle = iconColor ? `color: ${iconColor}` : '';
    // The row is a click target, so it has to be reachable and operable from the
    // keyboard too. Keys that reach a nested control (the icon toggle, the
    // switch) are left alone - those bring their own handlers.
    const rowLabel = entityDisplayName(this.hass, entityConfig.entity, entityConfig.name);
    // The same name the row shows: skipping the entity's name made a row reading
    // "Test Switch" announce itself as "switch.test".
    const toggleLabel = localize(this.hass, 'component.bge.card.toggle_entity', { name: rowLabel });
    const handleRowKeydown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      this._openEntityPopup(entityConfig.entity);
    };
    const handleKeyboardToggle = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        this._toggleEntity(entityConfig.entity);
      }
    };

    const {
      num: effectiveNum,
      str: effectiveStateString,
      broken,
      canUseValueSource,
    } = this._getEffectiveValue(entityConfig, stateObj);
    // value_label shares value_source's availability rules.
    const valueLabel = canUseValueSource ? entityConfig.value_label : undefined;
    // A broken transform falls back to the raw value, so the raw unit must
    // follow — the override would label raw numbers with the wrong unit.
    // value_unit: false suppresses the unit entirely.
    const unitOverride = entityConfig.value_unit === false ? '' : entityConfig.value_unit;
    const unit = (broken ? undefined : unitOverride) ?? stateObj.attributes.unit_of_measurement ?? '';

    // Checked against the effective value, so a max/min/avg drawn from history still shows
    // even while the entity itself is currently unknown or unavailable.
    const specialState = this._localizeSpecialState(effectiveStateString);

    if (specialState) {
      displayValue = specialState;
    } else if (!Number.isFinite(effectiveNum)) {
      // A text state ("above_horizon", "heating", "on") is a word, not a
      // measurement. Running it through the numeric paths produced
      // "above_horizon °C" and, for a minutes unit, "NaN min".
      displayValue = effectiveStateString;
    } else if (unit.toLowerCase() === 'min') {
      // Special formatting for time in minutes. The numbers go through the same
      // locale-aware formatter as every other value - built straight from a JS
      // number they carried no thousands separator, so a four-digit hour count
      // read differently from every other number on the card.
      if (effectiveNum >= S_IN_MIN) {
        const hours = Math.floor(effectiveNum / S_IN_MIN);
        const minutes = Math.floor(effectiveNum % S_IN_MIN);
        displayValue = localize(this.hass, 'component.bge.card.duration_hours_minutes', {
          hours: formatNumber(hours, this.hass.locale),
          minutes: formatNumber(minutes, this.hass.locale),
        });
      } else {
        displayValue = `${formatNumber(Math.floor(effectiveNum), this.hass.locale)} ${unit}`;
      }
    } else {
      // Prefer the entity registry's display_precision. When that isn't set,
      // infer the precision from the current state string so that max/min
      // values match the formatting users already see for `latest`.
      let inferredPrecision =
        !isNaN(stateNum) && stateObj.state.includes('.')
          ? stateObj.state.length - stateObj.state.indexOf('.') - 1
          : !isNaN(stateNum)
            ? 0
            : undefined;
      if (!broken && entityConfig.value_transform && inferredPrecision !== undefined) {
        inferredPrecision = Math.max(inferredPrecision, this._transformPrecisionFloor(effectiveNum));
      }
      const displayPrecision = entityDisplay?.display_precision ?? inferredPrecision;
      let valueToDisplay = effectiveStateString;
      if (!isNaN(effectiveNum) && typeof displayPrecision === 'number') {
        // Use the user's HA locale so thousands separators / decimal mark match
        // the rest of the UI, while still honoring display_precision.
        valueToDisplay = formatNumber(effectiveNum, this.hass.locale, displayPrecision);
      }
      displayValue = [valueToDisplay, unit].filter(Boolean).join(' ');
    }

    if (isTileStyle) {
      return html`
        <div
          class="entity-row ${showIcon ? '' : 'no-icon'}"
          style=${
            iconColor
              ? `--bge-icon-color: ${iconColor};${autoIconColor ? ` --state-active-color: ${autoIconColor};` : ''}`
              : ''
          }
          role="button"
          tabindex="0"
          aria-label=${rowLabel}
          @click=${() => this._openEntityPopup(entityConfig.entity)}
          @keydown=${handleRowKeydown}
        >
          ${
            showIcon
              ? html`
                  <div
                    class="icon-container ${isBooleanState ? (isActive ? 'active' : 'inactive') : ''}"
                    role=${isToggleable ? 'button' : 'img'}
                    aria-label=${isToggleable ? toggleLabel : ''}
                    aria-pressed=${isToggleable ? isActive : 'false'}
                    tabindex=${isToggleable ? '0' : '-1'}
                    @click=${(e: Event) => {
                      if (isToggleable) {
                        e.stopPropagation();
                        this._toggleEntity(entityConfig.entity);
                      }
                    }}
                    @keydown=${isToggleable ? handleKeyboardToggle : null}
                  >
                    ${
                      entityConfig.icon
                        ? html`<ha-icon class="entity-icon" .icon=${entityConfig.icon} style=${iconStyle}></ha-icon>`
                        : html`<ha-state-icon
                            class="entity-icon"
                            .hass=${this.hass}
                            .stateObj=${stateObj}
                            .stateColor=${isTileStyle && !autoIconColor}
                            style=${iconStyle}
                          ></ha-state-icon>`
                    }
                  </div>
                `
              : ''
          }
          <div class="entity-info">
            <div class="entity-name">
              <span class="name-text" title=${rowLabel}>${rowLabel}</span>
            </div>
            <div class="entity-value">
              <span class="primary-value">${displayValue}</span>
              ${valueLabel ? html`<span class="value-label">${valueLabel}</span>` : ''}
              ${secondaryDisplayValue ? html`<span class="secondary-value">· ${secondaryDisplayValue}</span>` : ''}
              ${extraDisplayValue ? html`<span class="extra-value">· ${extraDisplayValue}</span>` : ''}
            </div>
          </div>
          <div class="graph-container" data-entity-id=${entityConfig.entity} data-entity-index=${entityIndex}></div>
        </div>
      `;
    }

    return html`
      <div
        class="entity-row ${showIcon ? '' : 'no-icon'}"
        role="button"
        tabindex="0"
        aria-label=${rowLabel}
        @click=${() => this._openEntityPopup(entityConfig.entity)}
        @keydown=${handleRowKeydown}
      >
        ${
          showIcon
            ? entityConfig.icon
              ? html`<ha-icon class="entity-icon" .icon=${entityConfig.icon} style=${iconStyle}></ha-icon>`
              : html`<ha-state-icon
                  class="entity-icon"
                  .hass=${this.hass}
                  .stateObj=${stateObj}
                  .stateColor=${isTileStyle && !autoIconColor}
                  style=${iconStyle}
                ></ha-state-icon>`
            : ''
        }
        <div class="entity-name">
          <span class="name-text" title=${rowLabel}>${rowLabel}</span>
          ${
            isToggleable && !isTileStyle && secondaryDisplayValue
              ? html`<span class="secondary-value-inline">${secondaryDisplayValue}</span>`
              : ''
          }
          ${
            isToggleable && !isTileStyle && extraDisplayValue
              ? html`<span class="extra-value-inline">${extraDisplayValue}</span>`
              : ''
          }
        </div>
        <div class="graph-container" data-entity-id=${entityConfig.entity} data-entity-index=${entityIndex}></div>
        ${
          isToggleable && !isTileStyle
            ? html`
                <div class="entity-value entity-with-toggle">
                  <!-- Toggles on change, not click: Material's switch redispatches an activation
                       click, so a click handler fired twice per tap and flipped the entity on and
                       off 1ms apart. The click handler only keeps the row from opening more-info. -->
                  <ha-switch
                    aria-label=${toggleLabel}
                    .checked=${stateObj.state === 'on'}
                    @click=${(e: Event) => e.stopPropagation()}
                    @change=${(e: Event) => {
                      e.stopPropagation();
                      this._toggleEntity(entityConfig.entity, e.currentTarget as HTMLElement);
                    }}
                  ></ha-switch>
                </div>
              `
            : html`<div class="entity-value">
                <span class="value-line">
                  <span class="primary-value">${displayValue}</span>
                  ${valueLabel ? html`<span class="value-label">${valueLabel}</span>` : ''}
                </span>
                ${
                  // Companion values sit on their own line under the main value so long
                  // labels don't stretch across the graph. A separator is only drawn
                  // between them, by CSS, when both are present.
                  !isToggleable && (secondaryDisplayValue || extraDisplayValue)
                    ? html`<span class="companion-line">
                        ${secondaryDisplayValue ? html`<span class="secondary-value">${secondaryDisplayValue}</span>` : ''}
                        ${extraDisplayValue ? html`<span class="extra-value">${extraDisplayValue}</span>` : ''}
                      </span>`
                    : ''
                }
              </div>`
        }
      </div>
    `;
  }

  // The one row the card can still draw when an entity cannot be resolved. It
  // keeps the `unavailable` look for a missing entity - that is what users
  // already know - and names the other reasons instead of rendering an empty row.
  private _renderProblemRow(entityConfig: EntityConfig, reason: EntityProblem): TemplateResult {
    const showIcon = entityConfig.show_icon ?? this._config.show_icon ?? true;
    const message =
      reason === 'not_found'
        ? this.hass.localize('state.default.unavailable') || localize(this.hass, UNAVAILABLE_KEY)
        : localize(this.hass, `component.bge.card.${PROBLEM_MESSAGE_KEYS[reason]}`);

    return html`
      <div
        class="entity-row unavailable ${showIcon ? '' : 'no-icon'}"
        role=${entityConfig.entity ? 'button' : 'listitem'}
        tabindex=${entityConfig.entity ? '0' : '-1'}
        aria-label=${entityConfig.name || entityConfig.entity || message}
        @click=${() => entityConfig.entity && this._openEntityPopup(entityConfig.entity)}
        @keydown=${(e: KeyboardEvent) => {
          if (!entityConfig.entity || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          this._openEntityPopup(entityConfig.entity);
        }}
      >
        ${showIcon ? html`<ha-icon class="entity-icon" icon=${UNAVAILABLE_ICON}></ha-icon>` : ''}
        <div class="entity-name">
          <span class="name-text" title=${entityConfig.name || entityConfig.entity || ''}
            >${entityConfig.name || entityConfig.entity || ''}</span
          >
        </div>
        ${
          // A row with no entity id has nothing to graph, and an empty
          // `data-entity-id` would send the renderer looking for a config that
          // does not exist.
          entityConfig.entity
            ? html`<div
                class="graph-container"
                data-entity-id=${entityConfig.entity}
                data-entity-index=${this._entities.indexOf(entityConfig)}
              ></div>`
            : ''
        }
        <div class="entity-value">${message}</div>
      </div>
    `;
  }

  private _renderD3Graph(
    container: HTMLElement,
    history: { timestamp: Date; value: number }[] | undefined,
    entityConfig?: EntityConfig,
  ): void {
    const MAX_RETRIES = 10;
    const retryCount = this._renderRetryMap.get(container) || 0;

    if (!container.isConnected || container.clientWidth === 0 || container.clientHeight === 0) {
      if (retryCount < MAX_RETRIES) {
        this._renderRetryMap.set(container, retryCount + 1);
        // If container is not ready, retry shortly.
        requestAnimationFrame(() => this._renderD3Graph(container, history, entityConfig));
      }
      return;
    }

    // Reset retry count on successful render
    this._renderRetryMap.delete(container);

    // Clear any previous graph
    select(container).html('');

    if (!history || history.length === 0) {
      return;
    }

    const width = container.clientWidth;
    const height = container.clientHeight;

    const hoursToShow = positiveOr(this._config?.hours_to_show, DEFAULT_HOURS_TO_SHOW);
    const end = new Date();
    // Elapsed hours, not wall-clock hours: `setHours` moves by calendar hour, so
    // across a DST switch the axis covered 23 or 25 real hours while the buckets
    // covered 24, and every point sat an hour off.
    const start = new Date(end.getTime() - hoursToShow * MS_IN_H);

    const xDomain: [Date, Date] = [start, end];

    // Clone history to avoid mutating the state, and add a point at the end
    // to extend the graph to the current time.
    const processedHistory = [...history];
    const lastHistory = processedHistory[processedHistory.length - 1];
    if (lastHistory) {
      processedHistory.push({
        timestamp: end,
        value: lastHistory.value,
      });
    }

    // Only finite points can be drawn. Gap markers (NaN, from `show_gaps`) are
    // skipped by the line generator below and must not be counted here, or an
    // all-gap series would produce an empty path and a NaN y-domain.
    if (processedHistory.filter((d) => Number.isFinite(d.value)).length < 2) {
      return; // Not enough points to draw a line
    }

    // `extent` ignores non-finite values, so this is the range of the real data.
    const yDomain = extent(processedHistory, (d) => d.value) as [number, number];

    // Determine min and max from config, with entity override
    const graphMin =
      entityConfig?.overwrite_graph_appearance && entityConfig.graph_min !== undefined
        ? entityConfig.graph_min
        : this._config.graph_min;
    const graphMax =
      entityConfig?.overwrite_graph_appearance && entityConfig.graph_max !== undefined
        ? entityConfig.graph_max
        : this._config.graph_max;

    // Both bounds may legally be quoted in YAML, and a bare `typeof === 'number'`
    // gate dropped such a bound without a word.
    const graphMinNum = coerceNumber(graphMin);
    const graphMaxNum = coerceNumber(graphMax);
    if (graphMinNum !== undefined) yDomain[0] = graphMinNum;
    if (graphMaxNum !== undefined) yDomain[1] = graphMaxNum;

    if (yDomain[0] === yDomain[1]) {
      yDomain[0] -= 1;
      yDomain[1] += 1;
    }

    const yPadding = (yDomain[1] - yDomain[0]) * Y_AXIS_PADDING_FACTOR; // Use padding only if bounds are not fixed
    if (graphMinNum === undefined) yDomain[0] -= yPadding;
    if (graphMaxNum === undefined) yDomain[1] += yPadding;

    const xScale = scaleTime().domain(xDomain).range([0, width]);
    const yScale = scaleLinear().domain(yDomain).range([height, 0]);

    const svg = select(container)
      .append('svg')
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('preserveAspectRatio', 'none');

    const lineWidth = positiveOr(this._config?.line_width, DEFAULT_LINE_WIDTH);
    const lineOpacity =
      entityConfig?.overwrite_graph_appearance && entityConfig.line_opacity !== undefined
        ? entityConfig.line_opacity
        : (this._config?.line_opacity ?? DEFAULT_LINE_OPACITY);

    // The row index is part of the id: ids are document-wide, so two rows on the
    // same entity produced one gradient and the second row silently painted
    // itself with the first row's colours.
    const gradientId = `bge-gradient-${container.dataset.entityIndex}-${container.dataset.entityId?.replace(/\./g, '_')}`;
    const strokeColor = this._setupGradient(svg, yScale, gradientId, entityConfig);

    const lineGenerator = d3Line<{ timestamp: Date; value: number }>()
      .defined((d) => Number.isFinite(d.value))
      .x((d) => xScale(d.timestamp))
      .y((d) => yScale(d.value))
      .curve(this._getCurveFactory());

    if (this._config.line_glow) {
      svg
        .append('path')
        .datum(processedHistory)
        .attr('class', 'graph-path-glow-outer')
        .attr('d', lineGenerator)
        .attr('stroke', strokeColor)
        .attr('stroke-opacity', Number((lineOpacity * 0.35).toFixed(3)))
        .attr('stroke-width', lineWidth + 1.5)
        .style('filter', 'blur(3px)');

      svg
        .append('path')
        .datum(processedHistory)
        .attr('class', 'graph-path-glow-inner')
        .attr('d', lineGenerator)
        .attr('stroke', strokeColor)
        .attr('stroke-opacity', Number((lineOpacity * 0.65).toFixed(3)))
        .attr('stroke-width', lineWidth + 0.5)
        .style('filter', 'blur(1px)');
    }

    svg
      .append('path')
      .datum(processedHistory)
      .attr('class', 'graph-path')
      .attr('d', lineGenerator)
      .attr('stroke', strokeColor)
      .attr('stroke-opacity', lineOpacity)
      .attr('stroke-width', lineWidth);

    // The first point in history is an anchor at the start time, not a bucket.
    // We only want to show dots for the actual data buckets. Gap markers have no
    // position on the y-axis, so they are skipped rather than drawn at NaN.
    const dotData = history.slice(1).filter((d) => Number.isFinite(d.value));
    if (this.editMode) {
      svg
        .selectAll('.graph-dot')
        .data(dotData)
        .enter()
        .append('circle')
        .attr('class', 'graph-dot')
        .attr('cx', (d) => xScale(d.timestamp))
        .attr('cy', (d) => yScale(d.value))
        .attr('r', GRAPH_DOT_RADIUS)
        .attr('fill', (d) => this._getDotColor(d.value, entityConfig));
    }
  }

  private async _fetchAndStoreAllHistory(): Promise<void> {
    if (this._entities.length === 0) {
      // Invalidate any request still in flight.
      this._historyRequestSeq++;
      if (this._history.size > 0) this._history = new Map();
      return;
    }
    // One request for every row the card draws. The same entity can back several
    // rows (and `graph_entity` can point rows at a shared series), so the ids are
    // de-duplicated first: a 60-row card used to issue 60 websocket calls for
    // what the recorder answers in one.
    // HA rejects the whole request if one id is neither a known entity nor a valid entity id,
    // so a typo would blank every graph.
    const entityIds = [
      ...new Set(this._entities.map((conf) => conf.graph_entity || conf.entity).filter(Boolean)),
    ].filter((id) => this.hass?.states?.[id] || VALID_ENTITY_ID.test(id));
    const seq = ++this._historyRequestSeq;
    this._lastFetchAt = Date.now();
    const history = await this._fetchHistory(entityIds);
    // A response that arrives after a newer request was started belongs to an
    // outdated window/config and must not overwrite the newer data.
    if (seq !== this._historyRequestSeq) return;
    // A failed fetch keeps the last good data instead of blanking every graph,
    // and is tried again after RETRY_INTERVAL.
    if (history) this._history = history;
    this._lastFetchFailed = !history;
    this._scheduleFetch();
  }

  private async _fetchHistory(entityIds: string[]): Promise<HistoryMap | null> {
    const result: HistoryMap = new Map();
    if (!this.hass?.callWS || entityIds.length === 0) return result;

    const hoursToShow = positiveOr(this._config?.hours_to_show, DEFAULT_HOURS_TO_SHOW);
    const pointsPerHour = positiveOr(this._config?.points_per_hour, DEFAULT_POINTS_PER_HOUR);
    const end = new Date();
    // Same elapsed-hours arithmetic as the axis and the bucket grid, so all
    // three describe the same window across a DST switch.
    const start = new Date(end.getTime() - hoursToShow * MS_IN_H);

    try {
      const history = await this.hass.callWS<{
        [key: string]: { s: string; lu: number }[];
      }>({
        type: 'history/history_during_period',
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        entity_ids: entityIds,
        minimal_response: true,
        no_attributes: true,
        include_start_time_state: true,
      });

      // With `show_gaps` enabled, non-numeric states (`unavailable`/`unknown`) are
      // kept as NaN so the graph can render a break for them. Otherwise they are
      // dropped, which makes the line carry the last known value across the outage.
      const showGaps = this._config?.show_gaps === true;
      for (const entityId of entityIds) {
        const states = history?.[entityId];
        if (!states) {
          result.set(entityId, { raw: [], downsampled: [] });
          continue;
        }
        const mappedStates = states.map((s) => {
          let value: number;
          if (s.s === 'on') value = 1;
          else if (s.s === 'off') value = 0;
          else value = Number(s.s);
          return { timestamp: new Date(s.lu * MS_IN_S), value };
        });
        const finalStates = showGaps ? mappedStates : mappedStates.filter((s) => !isNaN(s.value));
        result.set(entityId, {
          raw: finalStates,
          downsampled: downsampleHistory(finalStates, hoursToShow, pointsPerHour),
        });
      }
    } catch (err) {
      console.error(`Error fetching history for ${entityIds.join(', ')}:`, err);
      return null;
    }
    return result;
  }

  private _getAverageTitleSuffix(): string {
    if (!this._config?.average_in_title) {
      return '';
    }

    let sum = 0;
    let count = 0;
    let firstUnit: string | null = null;
    let allSameUnit = true;
    let maxPrecision = 0;

    for (const entityConfig of this._entities) {
      const stateObj = this.hass.states[entityConfig.entity];
      if (!stateObj) continue;

      const { num: effectiveNum, broken } = this._getEffectiveValue(entityConfig, stateObj);
      // Non-numeric/boolean states parse to NaN; a broken transform can't
      // produce a value in its labeled units. Both are excluded.
      if (broken || !Number.isFinite(effectiveNum)) continue;

      sum += effectiveNum;
      count++;

      // Unit
      const unitOverride = entityConfig.value_unit === false ? '' : entityConfig.value_unit;
      const unit = unitOverride ?? stateObj.attributes.unit_of_measurement ?? '';
      if (firstUnit === null) {
        firstUnit = unit;
      } else if (firstUnit !== unit) {
        allSameUnit = false;
      }

      // Precision
      const entityDisplay = this.hass.entities[entityConfig.entity];
      let inferredPrecision = stateObj.state.includes('.')
        ? stateObj.state.length - stateObj.state.indexOf('.') - 1
        : 0;
      if (entityConfig.value_transform) {
        inferredPrecision = Math.max(inferredPrecision, this._transformPrecisionFloor(effectiveNum));
      }
      const displayPrecision = entityDisplay?.display_precision ?? inferredPrecision;
      if (displayPrecision !== undefined && displayPrecision > maxPrecision) {
        maxPrecision = displayPrecision;
      }
    }

    if (count === 0) return '';

    const average = sum / count;
    const formattedAverage = formatNumber(average, this.hass.locale, maxPrecision);

    const unitStr = allSameUnit && firstUnit ? ` ${firstUnit}` : '';
    return formattedAverage + unitStr;
  }

  protected render(): TemplateResult {
    if (!this._config || !this.hass) {
      return html``;
    }

    this._sortedEntities = this._getSortedEntities();
    const title = this._config.title;
    const averageSuffix = this._getAverageTitleSuffix();

    return html`
      <ha-card>
        ${
          title || averageSuffix
            ? html`
                <div class="card-header">
                  <div class="name">${title}</div>
                  <div class="value">${averageSuffix}</div>
                </div>
              `
            : ''
        }
        <div
          class="card-content ${this._config.tile_style ? 'tile' : ''} ${
            this._config.line_length === 'short' ? 'short' : ''
          }"
        >
          ${this._sortedEntities.map((entity) => this._renderEntityRow(entity))}
        </div>
      </ha-card>
    `;
  }

  static styles = css`
    ${unsafeCSS(styles)}
  `;
}

// `ha-switch` is never registered here. Home Assistant ships it in a lazily loaded
// chunk, so a placeholder definition can win the race and make Home Assistant's own
// `customElements.define('ha-switch', ...)` throw, which breaks every toggle and the
// settings pages. The element is rendered unconditionally instead: Lit keeps the
// properties we set on it and applies them once Home Assistant upgrades the element.

// A duplicate Lovelace resource entry loads this bundle twice. An unguarded define
// throws on the second pass and takes the whole card down, so only register once.
if (typeof window !== 'undefined' && !customElements.get(ELEMENT_NAME)) {
  customElements.define(ELEMENT_NAME, BackgroundGraphEntities);
}

if (typeof window !== 'undefined') {
  window.customCards = window.customCards || [];
  // Same reason: a second load must not add a second card-picker entry.
  if (!window.customCards.some((card) => card.type === ELEMENT_NAME)) {
    window.customCards.push({
      type: ELEMENT_NAME,
      name: 'Background Graph Entities',
      description: 'A card to display entities with a background graph.',
      preview: true,
      documentationURL: 'https://github.com/timmaurice/lovelace-background-graph-entities',
      getEntitySuggestion: (hass: HomeAssistant, entityId: string) =>
        BackgroundGraphEntities.getEntitySuggestion(hass, entityId),
    });
  }
}
