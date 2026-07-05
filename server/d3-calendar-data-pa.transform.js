/**
 * Script for the "D3 Calendar Data (PA)" Transform data resource
 * (table: sys_ux_data_broker_transform, "Mutates server data" = false).
 *
 * Turns a Performance/Platform Analytics indicator's DAILY scores (pa_scores)
 * into the component's per-day JSON. `input` keys are the data resource's
 * Properties (see d3-calendar-data-pa.properties.json). Bind the output in UI
 * Builder via @data.<data_resource_name>.output to "Data · Days".
 *
 * Logic lives in the global D3CalendarData Script Include (fromIndicator).
 */
function transform(input) {
	return new global.D3CalendarData().fromIndicator(input);
}
