/**
 * Script for the "D3 Calendar Data" Transform data resource
 * (table: sys_ux_data_broker_transform, "Mutates server data" = false).
 *
 * Paste this into the data resource's Script field. `input` is an object whose
 * keys are the data resource's Properties (see d3-calendar-data.properties.json).
 * The returned value is the data resource output, bound in UI Builder via
 *   @data.<data_resource_name>.output
 * to the component's "Data · Days" property.
 *
 * Buckets a date/datetime field to the DAY (GlideAggregate trend) and aggregates
 * a metric per day. All logic lives in the global D3CalendarData Script Include.
 */
function transform(input) {
	return new global.D3CalendarData().fromAggregate(input);
}
