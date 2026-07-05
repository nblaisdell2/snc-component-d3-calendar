/**
 * Sanity test for the D3CalendarData Script Include.
 * Run in System Definition → Scripts - Background (Global scope) AFTER creating
 * the D3CalendarData Script Include. Logs the per-day JSON so you can confirm the
 * shape before wiring it in. Adjust the cfg objects to your data.
 */
(function () {
	var api = new global.D3CalendarData();

	gs.info("--- fromAggregate: incidents opened per day (2025) ---");
	gs.info(
		JSON.stringify(
			api.fromAggregate({
				table: "incident",
				dateField: "opened_at",
				metric: "count",
				from: "2025-01-01",
				to: "2025-12-31",
				fillGaps: true,
			}),
			null,
			2,
		),
	);

	gs.info("--- fromRows: reshape plain {day,n} objects ---");
	var rows = [
		{ day: "2025-01-01", n: 4 },
		{ day: "2025-01-01", n: 2 },
		{ day: "2025-01-02", n: 7 },
	];
	gs.info(
		JSON.stringify(
			api.fromRows(rows, { dateField: "day", valueField: "n", metric: "sum" }),
			null,
			2,
		),
	);

	// PA example (uncomment and set a real indicator sys_id/name):
	// gs.info(JSON.stringify(api.fromIndicator({
	//   indicator: 'Number of open incidents', from: '2025-01-01', to: '2025-03-31'
	// }), null, 2));
})();
