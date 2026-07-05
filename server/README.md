# server/

Platform-side sources for binding real data to the **D3 Calendar Heatmap**
component. Create these as records on the instance — they are NOT shipped by
`snc ui-component deploy`; the `server/` files are the version-controlled source.

The component's `data` property is a FLAT per-day series
`[ { date: "YYYY-MM-DD", value } ]` — one entry per calendar day. Unlike the
line/column chart's `series` array there is no categorical x-axis, so this is its
own Script Include, **`D3CalendarData`**.

| File | What it is |
|---|---|
| `D3CalendarData.js` | Script Include — `fromAggregate()`, `fromIndicator()`, `fromRows()` |
| `d3-calendar-data.transform.js` | Table day-aggregate data resource script |
| `d3-calendar-data.properties.json` | Table day-aggregate inputs (bare array) |
| `d3-calendar-data-pa.transform.js` | Performance Analytics daily-scores data resource script |
| `d3-calendar-data-pa.properties.json` | PA inputs (bare array) |
| `sanity-test.background.js` | Logs the per-day JSON to verify the shape |

## Two data brokers — why

The per-day series can be sourced two ways:

- **`d3-calendar-data`** (table): buckets a date/datetime field to the **day**
  via `GlideAggregate.addTrend(dateField, 'Date')` and aggregates a metric per
  day. Optional gap-filling emits zero-value days so the calendar has no holes.
- **`d3-calendar-data-pa`** (Performance Analytics): reads an indicator's daily
  `pa_scores` (or computes them with the scorecard engine at `step = day`) — a
  natural fit since PA already stores a daily time series.

Create whichever you need (or both). Each broker needs its **own** execute ACL.

## Setup (one time)

1. **Create the Script Include.** *System Definition → Script Includes → New*.
   Name it `D3CalendarData`, **Accessible from = All application scopes**,
   **Client callable = false**, paste `D3CalendarData.js`. Save.
2. **Create the Transform data resource(s).** In UI Builder: **Add data resource
   → Transform**, **Mutates server data** unchecked. Paste the matching
   `*.transform.js` into **Script** and the matching **bare JSON array**
   (`*.properties.json`) into **Properties** (must be just the `[ … ]` array — a
   wrapping object or a `"readOnly"` entry leaves the panel blank).
3. **Create the execute ACL** (required — else "ACL failed for databroker"):
   data broker **sys_id** from `sys_ux_data_broker_transform.list`; elevate to
   **security_admin**; **System Security → Access Control (ACL) → New**: Type =
   `ux_data_broker`, Operation = `execute`, Name = the broker sys_id (padlock →
   free text), Active = true, one permissive criterion (e.g. `UserIsAuthenticated`).
   Each data resource needs its own ACL.

## Bind it

In UI Builder, set the component's **Data · Days** property to
`@data.<resource_name>.output` (e.g. `@data.d3_calendar_data.output`).

## Entry-point inputs

- `fromAggregate(cfg)`: `table`, `filter`, `dateField`, `metric`
  (count/sum/avg/min/max), `valueField`, `from`, `to`, `fillGaps`, `fillValue`.
- `fromIndicator(cfg)`: `indicator`, `source` (auto/scores/scorecard), `from`,
  `to`, `fillGaps`, `fillValue`, `dateField`/`valueField` overrides.
- `fromRows(rows, cfg)`: `dateField`, `valueField`, `metric` (combine dups;
  default sum), `fillGaps?`, `from?`, `to?`.

## Verify

Run `sanity-test.background.js` in *Scripts - Background* (Global scope) to log
the per-day JSON before wiring it into a page.

> These are **platform records** (Script Include / data resources / ACLs), not
> part of the component bundle. The `server/` files are the version-controlled
> source.
