# Background Graph Entities Custom Component

[![Marketplace / HACS](https://img.shields.io/badge/Marketplace%20%2F%20HACS-Default-41BDF5.svg?style=flat-square)](https://hacs.xyz/docs/marketplace/)
![GitHub release (latest by date)](https://img.shields.io/github/v/release/timmaurice/lovelace-background-graph-entities?style=flat-square)
[![GH-downloads](https://img.shields.io/github/downloads/timmaurice/lovelace-background-graph-entities/total?style=flat-square)](https://github.com/timmaurice/lovelace-background-graph-entities/releases)
[![GH-last-commit](https://img.shields.io/github/last-commit/timmaurice/lovelace-background-graph-entities.svg?style=flat-square)](https://github.com/timmaurice/lovelace-background-graph-entities/commits/master)
[![GH-code-size](https://img.shields.io/github/languages/code-size/timmaurice/lovelace-background-graph-entities.svg?style=flat-square)](https://github.com/timmaurice/lovelace-background-graph-entities)
![GitHub](https://img.shields.io/github/license/timmaurice/lovelace-background-graph-entities?style=flat-square)

## Overview

The `background-graph-entities` custom component for Home Assistant displays a list of entities with their current state and a mini graph showing the entity's history. This component is ideal for monitoring various sensor data, such as temperature, humidity, or other metrics.

<p align="center">
  <img src="https://raw.githubusercontent.com/timmaurice/lovelace-background-graph-entities/main/assets/image.png" alt="Card Screenshot" width="260">
  <img src="https://raw.githubusercontent.com/timmaurice/lovelace-background-graph-entities/main/assets/image-entity.png" alt="Entity Editor Screenshot" width="260">
  <img src="https://raw.githubusercontent.com/timmaurice/lovelace-background-graph-entities/main/assets/image-color-thresholds.png" alt="Color Thresholds Editor Screenshot" width="260">
</p>

## Features

- **Dynamic Background Graphs:** Each entity row features a beautiful, live-updating graph of its history as a background, with smooth, rounded lines.
- **Highly Customizable:**
  - **Global & Per-Entity Styling:** Configure graph appearance globally or override settings for each entity individually.
  - **Dynamic Line Colors:** Use a single color or define value-based thresholds to create stunning color gradients.
  - **Adjustable Graph Appearance:** Control line width, opacity, and an optional glow effect to match your dashboard's theme.
  - **Multiple Curve Styles:** Choose between `spline` (default), `linear`, `natural`, or `step` curves to customize the graph's appearance.
  - **Honest Gaps:** Enable `show_gaps` to break the line while an entity is `unavailable` or `unknown`, rather than implying a measurement that never happened.
- **Powerful UI Editor:** A user-friendly editor makes configuration a breeze.
  - **Drag & Drop:** Easily reorder entities and color thresholds.
  - **Live Previews:** See your changes instantly.
  - **Color Pickers:** Choose colors with ease.
- **Interactive Editing:** Dots appear on the graph only in edit mode, helping you visualize the data points without cluttering the normal view.
- **Performance-Tuned:**
  - **Data Downsampling:** Configure `points_per_hour` to show smooth graphs over long periods without slowing down your browser.
  - **Configurable Update Interval:** Control how often data is fetched.
- **User-Friendly:**
  - **Clickable Entities:** Tap any entity to open its "More Info" dialog.
  - **Smart Formatting:** Automatically formats time-based sensors (e.g., travel time) into a human-readable format.
  - **Interactive Toggles:** Entities that can be turned on or off (like switches and lights) will display an interactive toggle. Read-only on/off entities (like `binary_sensor`, `schedule` or `calendar`) will safely display their state as text instead of a toggle.
  - **Tile Style:** A compact mode that replaces the toggle with an interactive, state-aware icon and provides a cleaner layout.
  - **Separate Graph Data:** Optionally display one entity (like a switch) while graphing the history of another (like its power consumption sensor).
- **Secondary State Display:** When using a separate `graph_entity`, you can optionally display its current state next to the main entity's state.

## Localization

The editor is available in the following languages:

- English
- German
- French

<details>
<summary>Contributing Translations</summary>

If you would like to contribute a new translation:

1.  Fork the repository on GitHub.
2.  Copy the `src/translation/en.json` file and rename it to your language code (e.g., `es.json` for Spanish).
3.  Translate all the values in the new file.
4.  Submit a pull request with your changes.

</details>

<!-- ha-marketplace:exclude-start -->

## Installation

This card is in the default catalog. From Home Assistant 2026.11, find it under **Settings** → **Marketplace**; on earlier versions, in the [Home Assistant Community Store (HACS)](https://hacs.xyz/). The button opens it in whichever of the two your Home Assistant has:

[![Open this repository in the Marketplace or HACS of your Home Assistant instance.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=timmaurice&repository=lovelace-background-graph-entities&category=Dashboard)

<!-- ha-marketplace:exclude-end -->

## Configuration

This card can be configured via the UI editor or by using YAML.

### UI Editor

The card is fully configurable through the UI editor.

1.  Add a new card to your dashboard.
2.  Search for "Background Graph Entities" and select it.
3.  Use the editor to configure the card title, entities, and global graph appearance.
4.  To customize an individual entity, click the "Edit" icon next to it in the entity list.

### YAML Configuration

#### Card Options

| Name               | Type    | Default      | Description                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | ------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`             | string  | **Required** | `custom:background-graph-entities`                                                                                                                                                                                                                                                                                                                                   |
| `tile_style`       | boolean | `false`      | Enables a more compact, tile-like layout. The entity value is placed below the name, and toggles are replaced by an interactive icon.                                                                                                                                                                                                                                |
| `title`            | string  | `''`         | The title of the card.                                                                                                                                                                                                                                                                                                                                               |
| `average_in_title` | boolean | `false`      | Automatically calculates the average of all numeric entities and displays it on the right side of the card's title. If no title is defined, it will display the average as the title itself. **Note:** This option only makes sense when comparing data of the same type (e.g., all temperatures or all humidities); averaging different metrics is not recommended. |
| `hours_to_show`    | number  | `24`         | The number of hours of history to display in the graphs. Must be greater than `0`; a zero or negative value is ignored and the default applies.                                                                                                                                                                                                                      |
| `line_width`       | number  | `3`          | The width of the graph line in pixels. Must be greater than `0`; a zero or negative value is ignored and the default applies.                                                                                                                                                                                                                                        |
| `line_opacity`     | number  | `0.2`        | The opacity of the graph line. The UI slider allows values from 0.05 (mostly transparent) to 0.8 (more opaque).                                                                                                                                                                                                                                                      |
| `line_color`       | string  | Theme-aware  | The color of the graph line. Can be any valid CSS color. Defaults to `white` in dark mode and `black` in light mode. Ignored if `color_thresholds` is used.                                                                                                                                                                                                          |
| `line_length`      | string  | `long`       | The length of the graph. Can be `long` or `short`. `short` provides more space for the entity value.                                                                                                                                                                                                                                                                 |
| `line_glow`        | boolean | `false`      | Adds a subtle glow effect to the graph line.                                                                                                                                                                                                                                                                                                                         |
| `show_gaps`        | boolean | `false`      | Draws a break in the line for periods where the entity was `unavailable` or `unknown`, instead of carrying the last known value across them. Useful for sensors where a flat line would falsely imply a measurement was taken.                                                                                                                                       |
| `curve`            | string  | `spline`     | The interpolation type for the graph line. Can be `spline`, `linear`, `natural`, or `step`.                                                                                                                                                                                                                                                                          |
| `color_thresholds` | list    | `[]`         | A list of color thresholds to create a gradient line. See Advanced Example.                                                                                                                                                                                                                                                                                          |
| `graph_min`        | number  | `undefined`  | Sets a fixed lower bound for the Y-axis of the graph.                                                                                                                                                                                                                                                                                                                |
| `graph_max`        | number  | `undefined`  | Sets a fixed upper bound for the Y-axis of the graph.                                                                                                                                                                                                                                                                                                                |
| `points_per_hour`  | number  | `1`          | The number of time buckets per hour. The card calculates a time-weighted average for each bucket and fills in any gaps with the last known value to create a continuous graph (unless `show_gaps` is enabled). Higher values provide more detail but may impact performance. Must be greater than `0`; a zero or negative value is ignored and the default applies.  |
| `update_interval`  | number  | `600`        | How often to fetch history data, in seconds (e.g., 600 = 10 minutes). Set to `0` to never refresh. A negative value is a typo rather than a shorter interval, so it is ignored and the default applies.                                                                                                                                                              |
| `show_icon`        | boolean | `true`       | Set to `false` to hide the entity icon.                                                                                                                                                                                                                                                                                                                              |
| `sort`             | object  | `undefined`  | Optional settings to auto-sort the entity list dynamically. See [Sorting Configuration](#sorting-configuration) below.                                                                                                                                                                                                                                               |

> [!NOTE]
> **Out-of-range numbers already saved in a dashboard.** Older releases passed a negative
> `hours_to_show`, `line_width` or `points_per_hour` straight through: a negative `hours_to_show`
> opened a window that ended before it started and drew nothing at all, and a negative
> `line_width` wrote invalid SVG. A negative `update_interval` switched refreshing off entirely,
> as silently as the documented `0`. Such a value is now ignored in favour of the documented
> default, so a card that carries one draws a normal 24h graph and polls every 600s after the
> upgrade. Nothing is rewritten: the visual editor keeps showing the number that is stored until
> you edit that field, so correct it there or in YAML. `update_interval: 0` is unaffected - it is
> the documented way to switch refreshing off, not an out-of-range value.

### Sorting Configuration

The `sort` configuration block allows you to automatically sort the displayed entities list:

| Name      | Type    | Default | Description                                                                                                                                                                                                            |
| --------- | ------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `method`  | string  | `none`  | The sorting method. Can be `none` (use original configuration order), `name` (sort by friendly/configured name), `state` (sort by raw state), or `value` (sort by displayed value taking `value_source` into account). |
| `reverse` | boolean | `false` | Set to `true` to sort in descending order (e.g., highest value first).                                                                                                                                                 |
| `numeric` | boolean | `true`  | Set to `true` to sort states or values numerically. When `false`, they are sorted alphabetically.                                                                                                                      |

#### Entity Options

Each entry in the `entities` list can be a string (the entity ID) or an object with more specific configurations.

| Name                         | Type           | Default                   | Description                                                                                                                                                                                                                                                     |
| ---------------------------- | -------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entity`                     | string         | **Required**              | The ID of the entity to display.                                                                                                                                                                                                                                |
| `name`                       | string         | Entity's friendly name    | A custom name for the entity.                                                                                                                                                                                                                                   |
| `icon`                       | string         | Entity's icon             | A custom icon for the entity (e.g., `mdi:thermometer`).                                                                                                                                                                                                         |
| `icon_color`                 | string         | Theme-aware               | A custom color for the icon (e.g., `orange` or `#ffaa00`). Defaults to the theme's icon color. Ignored when `auto_icon_color` is `true` and history is available.                                                                                               |
| `auto_icon_color`            | boolean        | `false`                   | When `true`, the icon color follows the graph color of the chosen history point (see `auto_icon_color_source`) using smooth interpolation between `color_thresholds` to match the graph's visual fade. Falls back to `icon_color` when no history is available. |
| `auto_icon_color_source`     | string         | `latest`                  | Which value feeds `auto_icon_color`: `latest` (current state), or `max`, `min`, `avg` (mean), `median` of history.                                                                                                                                              |
| `value_source`               | string         | `latest`                  | Which value to display: `latest` (current state), `max`, `min`, `avg` (mean), or `median` of history. Only applies when the entity is numeric and has no separate `graph_entity`.                                                                               |
| `value_label`                | string         | `''`                      | Optional suffix shown after the displayed value, e.g. `(peak)`. Same availability constraints as `value_source`.                                                                                                                                                |
| `value_transform`            | string         | `undefined`               | JavaScript expression applied to every value of this row; `x` is the raw number (e.g. `x * 8`). See example 6 for scope and caveats.                                                                                                                            |
| `value_unit`                 | string/false   | Entity's unit             | Overrides the unit shown after displayed values, typically together with `value_transform`. Set `false` to show the number without any unit.                                                                                                                    |
| `graph_entity`               | string         | `entity` ID               | An optional entity ID to use for the graph's history data, instead of the main entity.                                                                                                                                                                          |
| `show_graph_entity_state`    | boolean        | `false`                   | If `graph_entity` is set, set this to `true` to display its state next to the main entity's state.                                                                                                                                                              |
| `extra_value_entity`         | string         | `undefined`               | An independent extra entity whose current state is shown next to the main value. Unlike `graph_entity`, it never affects what's graphed or the row's click target (clicking always opens `entity`'s more-info) — it's purely a second value.                    |
| `extra_value_name`           | string/boolean | `undefined`               | Only used with `extra_value_entity`. Set a custom label shown before the value (`"Label: value"`), or `true` to use that entity's friendly name as the label. Omit for just the bare value.                                                                     |
| `extra_value_transform`      | string         | `undefined`               | Like `value_transform`, but applied to the extra value. See example 6.                                                                                                                                                                                          |
| `extra_value_unit`           | string/false   | Extra entity's unit       | Like `value_unit`, but applied to the extra value.                                                                                                                                                                                                              |
| `overwrite_graph_appearance` | boolean        | `false`                   | Set to `true` to enable entity-specific graph settings below. Required for per-entity overrides to apply.                                                                                                                                                       |
| `line_color`                 | string         | Global `line_color`       | Overrides the global `line_color` and the global `color_thresholds` for this entity only. Ignored if the entity has its own `color_thresholds`.                                                                                                                 |
| `line_opacity`               | number         | Global `line_opacity`     | Overrides the global `line_opacity` for this entity only.                                                                                                                                                                                                       |
| `color_thresholds`           | list           | Global `color_thresholds` | Overrides the global `color_thresholds` for this entity only. An empty list (`[]`) turns the global thresholds off for this entity.                                                                                                                             |
| `graph_min`                  | number         | Global `graph_min`        | Overrides the global `graph_min` for this entity only.                                                                                                                                                                                                          |
| `graph_max`                  | number         | Global `graph_max`        | Overrides the global `graph_max` for this entity only.                                                                                                                                                                                                          |
| `show_icon`                  | boolean        | Global `show_icon`        | Overrides the global `show_icon` for this entity only.                                                                                                                                                                                                          |

### Examples

#### 1. Minimal Configuration

The simplest way to use the card is by providing a list of entity IDs.

```yaml
type: custom:background-graph-entities
entities:
  - sensor.outside_temperature
  - sensor.living_room_humidity
```

#### 2. Basic Configuration

This example sets a title and customizes the appearance of all graphs.

```yaml
type: custom:background-graph-entities
title: Office Sensors
hours_to_show: 48
line_width: 2
line_color: 'var(--primary-color)'
line_opacity: 0.3
entities:
  - entity: sensor.office_temperature
    name: Temperature
    icon: mdi:thermometer
  - entity: sensor.office_humidity
    name: Humidity
    icon: mdi:water-percent
```

#### 3. Advanced Configuration with Overrides

This example demonstrates how to use global settings and override them for specific entities.

```yaml
type: custom:background-graph-entities
title: Advanced Sensor Graphs
hours_to_show: 72
line_color: '#9da0a2' # A default grey color for graphs
line_width: 2
line_opacity: 0.2
curve: linear
line_glow: true
tile_style: true
entities:
  # This entity uses the global settings
  - entity: sensor.living_room_temperature

  # This entity has its own line color and opacity
  - entity: sensor.bedroom_temperature
    icon: mdi:thermometer-lines
    icon_color: '#3498db'
    overwrite_graph_appearance: true
    line_color: '#3498db' # blue
    line_opacity: 0.5

  # This entity uses color thresholds, which creates a gradient
  # auto_icon_color makes the icon follow the same threshold color
  # auto_icon_color_source makes the icon reflect the worst-case (max) over history
  - entity: sensor.co2_level
    name: CO2 Level
    auto_icon_color: true
    auto_icon_color_source: max
    overwrite_graph_appearance: true
    color_thresholds:
      - value: 400
        color: '#2ecc71' # green
      - value: 1000
        color: '#f1c40f' # yellow
      - value: 2000
        color: '#e74c3c' # red

  # Display the peak temperature observed over the history window with a label
  - entity: sensor.outside_temperature
    name: Outside
    value_source: max
    value_label: '(peak)'

  # This entity shows a switch but graphs its power sensor
  - entity: switch.office_light
    name: Office Light
    graph_entity: sensor.office_light_power
    show_graph_entity_state: true
```

#### 4. Independent Extra Value (graph stays on the main entity)

Unlike `graph_entity`, `extra_value_entity` is a plain extra value — it doesn't change what's
graphed and doesn't change the row's click target. Here the graph and the click both stay on the
temperature sensor, while humidity is shown alongside it as plain text.

Extra values — both this one and `graph_entity`'s `show_graph_entity_state` — render on a second
line beneath the main value, so long labels don't cover the graph. Row height is unchanged. In
`tile_style` they stay on one line, separated by a middle dot.

```yaml
type: custom:background-graph-entities
title: Rooms
entities:
  - entity: sensor.kitchen_temperature
    name: Kitchen
    extra_value_entity: sensor.kitchen_humidity
```

Add `extra_value_name` to label it — a string of your own, or `true` to reuse the extra entity's
friendly name:

```yaml
entities:
  - entity: sensor.kitchen_temperature
    name: Kitchen
    extra_value_entity: sensor.kitchen_humidity
    extra_value_name: Humidity # renders as "21.3 °C · Humidity: 54 %"
```

#### 5. Auto Sorting Example

This example displays temperatures sorted by the hottest state at the top.

```yaml
type: custom:background-graph-entities
title: Temperatures
hours_to_show: 24
sort:
  method: state
  numeric: true
  reverse: true
entities:
  - sensor.outside_temperature
  - sensor.living_room_temperature
  - sensor.bedroom_temperature
```

#### 6. Value Transform & Unit Override

Rescale a value without creating a template sensor. `value_transform` is a JavaScript expression
evaluated in the browser, with `x` as the raw number; `value_unit` replaces the displayed unit. The
transform applies to the row's displayed value, its graph line (including a `graph_entity`'s
series), `value_source` aggregates, sorting by value, the title average, and `auto_icon_color`.
Because the graph is drawn in transformed units, `graph_min`, `graph_max`, and `color_thresholds`
for the row are interpreted in **transformed (displayed) units**, not raw units. The extra value has
its own `extra_value_transform` / `extra_value_unit` pair; `show_graph_entity_state` text always
shows the raw state. Set a unit override to `false` to show the number with no unit at all. A
broken expression logs a console warning and the affected value falls back to the raw number _and_
raw unit.

> [!WARNING]
> `value_transform` and `extra_value_transform` run as **real JavaScript** in the browser of
> everyone who views the dashboard — not just arithmetic on `x`. An expression can reach anything
> the page can, including your Home Assistant session tokens. Only use expressions you wrote or
> have read and understood. Treat a card config copied from a forum, a blog, or a chat the way you
> would treat a script someone asked you to run: read the transforms before you paste it. The same
> trust model applies to `apexcharts-card`'s `transform`.

```yaml
type: custom:background-graph-entities
title: Network
entities:
  # Peak throughput as the main value with the live reading alongside —
  # the same sensor twice, both converted from kB/s to Mb/s
  - entity: sensor.inbytes_kilobytes_per_second
    name: Download
    icon: mdi:arrow-down
    value_source: max
    value_label: Peak
    value_transform: x / 125 # kB/s → Mb/s (× 8 bits, ÷ 1000)
    value_unit: Mb/s
    extra_value_entity: sensor.inbytes_kilobytes_per_second
    extra_value_name: Live
    extra_value_transform: x / 125
    extra_value_unit: Mb/s
  - entity: sensor.wan_upload # reports kB/s
    name: Upload
    value_transform: x / 125
    value_unit: Mb/s
    overwrite_graph_appearance: true
    color_thresholds: # thresholds are in the transformed unit: Mb/s, not kB/s
      - value: 0
        color: '#2ecc71'
      - value: 80
        color: '#e74c3c'
```

<!-- ha-marketplace:exclude-start -->

## Development

<details>
<summary><b>Developer Instructions (Click to expand)</b></summary>

To contribute to the development, you'll need to set up a build environment.

1.  **Clone the repository:**

    ```bash
    git clone https://github.com/timmaurice/lovelace-background-graph-entities.git
    cd lovelace-background-graph-entities
    ```

2.  **Install dependencies:**

    ```bash
    npm install
    ```

3.  **Build the card:**
    This command will compile the card and place the output in the `dist/` directory.

    ```bash
    npm run build
    ```

4.  In your Home Assistant instance, you will need to configure Lovelace to use the local development version of the card from `dist/background-graph-entities.js`.

5.  **Run Unit Tests:**

    ```bash
    npm run test
    ```

6.  **Run End-to-End Tests:**
    We use Playwright for component testing to render the card in a headless browser and verify all visual features and configurations.
    To run the E2E tests using the isolated Docker environment (recommended):

    ```bash
    npm run test:e2e
    ```

    To run them locally on your host machine, first build the project, then run Playwright:

    ```bash
    npm run build
    npx playwright test
    ```

    The second suite drives a real Home Assistant (`docker-compose.yml`, port 8127). It works from a
    fresh clone with one command: it builds the bundle, starts the container, onboards the instance
    (user `admin` / `password`), registers the bundle as a Lovelace resource and runs the specs.
    It also runs in CI (job `e2e`). Needs Docker:

    ```bash
    npm run test:e2e:ha
    ```

7.  **Interactive Demo:**
    You can view a fully interactive visual demo of the component featuring all layouts, overrides, and toggles without running a Home Assistant instance!

    To start the demo server:

    ```bash
    npm run demo
    ```

    Then, open your browser and navigate to `http://localhost:3000/demo/`.

    > Keep the trailing slash. `serve` rewrites `/demo/index.html` to `/demo`, and from
    > there the page's relative `mocks.js` and `main.js` resolve against the site root
    > and 404, so the demo comes up empty.

    For a complete development environment (build watcher + demo server):

    ```bash
    npm run dev
    ```

</details>

<!-- ha-marketplace:exclude-end -->

---

For further assistance or to report issues, please visit the [GitHub repository](https://github.com/timmaurice/lovelace-background-graph-entities).

## ☕ Support My Work

[<img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" height="30" />](https://www.buymeacoffee.com/timmaurice)
