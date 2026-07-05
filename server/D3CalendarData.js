/**
 * D3CalendarData — Script Include (global, accessible from all application
 * scopes, Client callable = false)
 * ---------------------------------------------------------------------------
 * Reusable transform that turns platform data into the JSON shape expected by
 * the x-2114311-calendar-chart-uic component's "Data · Days" property:
 *
 *   [ { date: "YYYY-MM-DD", value: <number> }, ... ]   // one entry per day
 *
 * A calendar heatmap colours one cell per calendar day, so the output is a FLAT
 * per-day series — not the `series` array used by the line/column charts. This is
 * its own Script Include.
 *
 * Three entry points:
 *   - fromAggregate(cfg) : GlideAggregate bucketing a date/datetime field to the
 *                          DAY (count/sum/avg/min/max), optionally gap-filling
 *                          missing days with zero between From/To.
 *   - fromIndicator(cfg) : a Performance/Platform Analytics indicator's daily
 *                          pa_scores -> one { date, value } per collection day.
 *   - fromRows(rows,cfg) : reshape an array of already-fetched plain objects.
 *
 * Day bucketing uses GlideAggregate.addTrend(dateField, 'Date'), the supported
 * way to group a datetime field by day; the trend value is read back and
 * normalised to YYYY-MM-DD.
 *
 * Written in ES5 for broad scoped/global compatibility (no let/const, arrow
 * functions, or template literals).
 */
var D3CalendarData = Class.create();
D3CalendarData.prototype = {
	initialize: function () {},

	/**
	 * Aggregate a table into per-day values.
	 * cfg: {
	 *   table, filter,
	 *   dateField (the date/datetime to bucket by day, e.g. 'opened_at'),
	 *   metric (count|sum|avg|min|max), valueField (required if metric!=count),
	 *   from (YYYY-MM-DD), to (YYYY-MM-DD), fillGaps (default false),
	 *   fillValue (default 0)
	 * }
	 * Returns: [ { date, value }, … ] sorted ascending by date.
	 */
	fromAggregate: function (cfg) {
		cfg = cfg || {};
		var table = this._str(cfg.table);
		var dateField = this._str(cfg.dateField);
		if (!table || !dateField) {
			return [];
		}
		var metric = (this._str(cfg.metric) || "count").toLowerCase();
		var valueField = this._str(cfg.valueField);
		if (metric !== "count" && !valueField) {
			return []; // sum/avg/min/max need a numeric field
		}
		var from = this._str(cfg.from);
		var to = this._str(cfg.to);

		var ga = new GlideAggregate(table);
		var q = [];
		if (this._str(cfg.filter)) {
			q.push(cfg.filter);
		}
		if (from) {
			q.push(dateField + ">=" + from + " 00:00:00");
		}
		if (to) {
			q.push(dateField + "<=" + to + " 23:59:59");
		}
		if (q.length) {
			ga.addEncodedQuery(q.join("^"));
		}
		ga.addNotNullQuery(dateField);
		ga.addTrend(dateField, "Date"); // bucket by day
		if (metric === "count") {
			ga.addAggregate("COUNT");
		} else {
			ga.addAggregate(metric.toUpperCase(), valueField);
		}
		ga.query();

		var map = {};
		var order = [];
		while (ga.next()) {
			var day = this._dateOnly(ga.getValue(dateField));
			if (!day) {
				continue;
			}
			var value;
			if (metric === "count") {
				value = parseInt(ga.getAggregate("COUNT"), 10);
			} else {
				value = parseFloat(ga.getAggregate(metric.toUpperCase(), valueField));
			}
			if (map[day] === undefined) {
				order.push(day);
			}
			map[day] = isNaN(value) ? 0 : value;
		}
		return this._finalize(map, order, cfg, from, to);
	},

	/**
	 * Build per-day values from a Performance Analytics indicator's daily scores.
	 * cfg: { indicator (sys_id or name), from, to, source (auto|scores|scorecard),
	 *        dateField (pa_scores date column, default 'date'),
	 *        valueField (pa_scores value column, default 'value'),
	 *        fillGaps, fillValue }
	 */
	fromIndicator: function (cfg) {
		cfg = cfg || {};
		var ind = this._resolveIndicator(cfg.indicator);
		if (!ind) {
			return [];
		}
		var from = this._str(cfg.from);
		var to = this._str(cfg.to);
		var src = (this._str(cfg.source) || "auto").toLowerCase();
		var pts = [];
		if (src !== "scorecard") {
			pts = this._scoresDaily(ind, cfg);
		}
		if (src === "scorecard" || (src === "auto" && !pts.length)) {
			pts = this._scorecardDaily(ind, cfg);
		}
		var map = {};
		var order = [];
		for (var i = 0; i < pts.length; i++) {
			var day = this._dateOnly(pts[i].date);
			if (!day) {
				continue;
			}
			if (map[day] === undefined) {
				order.push(day);
			}
			map[day] = pts[i].value;
		}
		return this._finalize(map, order, cfg, from, to);
	},

	/**
	 * Reshape an array of plain objects into per-day values.
	 * cfg: { dateField, valueField, metric? (combine dups; default sum),
	 *        fillGaps?, fillValue?, from?, to? }
	 */
	fromRows: function (rows, cfg) {
		cfg = cfg || {};
		rows = rows || [];
		var dateField = this._str(cfg.dateField) || "date";
		var valueField = this._str(cfg.valueField) || "value";
		var metric = (this._str(cfg.metric) || "sum").toLowerCase();

		var map = {};
		var counts = {};
		var order = [];
		for (var i = 0; i < rows.length; i++) {
			var r = rows[i] || {};
			var day = this._dateOnly(this._readField(r, dateField));
			if (!day) {
				continue;
			}
			var v = parseFloat(this._readField(r, valueField));
			if (isNaN(v)) {
				v = metric === "count" ? 1 : 0;
			}
			if (map[day] === undefined) {
				map[day] = metric === "count" ? 1 : v;
				counts[day] = 1;
				order.push(day);
			} else {
				if (metric === "count") {
					map[day] += 1;
				} else if (metric === "min") {
					map[day] = Math.min(map[day], v);
				} else if (metric === "max") {
					map[day] = Math.max(map[day], v);
				} else {
					map[day] += v;
				}
				counts[day]++;
			}
		}
		if (metric === "avg") {
			for (var d in map) {
				if (map.hasOwnProperty(d)) {
					map[d] = map[d] / counts[d];
				}
			}
		}
		return this._finalize(
			map,
			order,
			cfg,
			this._str(cfg.from),
			this._str(cfg.to),
		);
	},

	// ----- PA internals ----------------------------------------------------

	_resolveIndicator: function (idOrName) {
		idOrName = this._str(idOrName);
		if (!idOrName) {
			return null;
		}
		var gr = new GlideRecord("pa_indicators");
		if (/^[0-9a-f]{32}$/i.test(idOrName)) {
			if (gr.get(idOrName)) {
				return { sysId: gr.getUniqueValue(), name: gr.getValue("name") };
			}
			return { sysId: idOrName, name: idOrName };
		}
		gr.addQuery("name", idOrName);
		gr.setLimit(1);
		gr.query();
		if (gr.next()) {
			return { sysId: gr.getUniqueValue(), name: gr.getValue("name") };
		}
		return null;
	},

	_scoresDaily: function (ind, cfg) {
		var dateCol = this._str(cfg.dateField) || "date";
		var valCol = this._str(cfg.valueField) || "value";
		var from = this._str(cfg.from);
		var to = this._str(cfg.to);
		var gr = new GlideRecord("pa_scores");
		gr.addQuery("indicator", ind.sysId);
		gr.addNullQuery("breakdown");
		if (from) {
			gr.addQuery(dateCol, ">=", from);
		}
		if (to) {
			gr.addQuery(dateCol, "<=", to);
		}
		gr.orderBy(dateCol);
		gr.query();
		var out = [];
		while (gr.next()) {
			var v = parseFloat(gr.getValue(valCol));
			out.push({ date: gr.getValue(dateCol), value: isNaN(v) ? 0 : v });
		}
		return out;
	},

	_scorecardDaily: function (ind, cfg) {
		var out = [];
		var from = this._str(cfg.from);
		var to = this._str(cfg.to);
		try {
			var sc = new PAScorecard();
			sc.addParam("uuid", ind.sysId);
			sc.addParam("display_value", "true");
			sc.addParam("step", "day");
			if (from) {
				sc.addParam("from", from);
			}
			if (to) {
				sc.addParam("to", to);
			}
			sc.query();
			while (sc.hasNext()) {
				sc.next();
				var d = "";
				try {
					d = sc.getStart();
				} catch (e) {
					d = "";
				}
				var v;
				try {
					v = parseFloat(sc.getScore());
				} catch (e2) {
					v = NaN;
				}
				out.push({ date: d, value: isNaN(v) ? 0 : v });
			}
		} catch (e3) {
			return [];
		}
		return out;
	},

	// ----- internals -------------------------------------------------------

	/** Sort ascending, optionally fill missing days between from..to with fillValue. */
	_finalize: function (map, order, cfg, from, to) {
		var fill = cfg.fillGaps === true || cfg.fillGaps === "true";
		var fillValue = parseFloat(cfg.fillValue);
		if (isNaN(fillValue)) {
			fillValue = 0;
		}
		var days = order.slice();
		days.sort();
		if (fill) {
			var start = from || (days.length ? days[0] : "");
			var end = to || (days.length ? days[days.length - 1] : "");
			if (start && end) {
				var filled = [];
				var cur = this._parseDay(start);
				var last = this._parseDay(end);
				while (cur && last && cur.getTime() <= last.getTime()) {
					var key = this._fmtDay(cur);
					filled.push(key);
					if (map[key] === undefined) {
						map[key] = fillValue;
					}
					cur.setDate(cur.getDate() + 1);
				}
				days = filled;
			}
		}
		var out = [];
		for (var i = 0; i < days.length; i++) {
			out.push({
				date: days[i],
				value: map[days[i]] === undefined ? 0 : map[days[i]],
			});
		}
		return out;
	},

	/** Normalise a date/datetime string to 'YYYY-MM-DD'. */
	_dateOnly: function (raw) {
		if (raw === undefined || raw === null || raw === "") {
			return "";
		}
		var s = "" + raw;
		if (s.indexOf(" ") > -1) {
			s = s.split(" ")[0];
		}
		if (s.indexOf("T") > -1) {
			s = s.split("T")[0];
		}
		return s;
	},

	_parseDay: function (ymd) {
		var m = /^(\d{4})-(\d{2})-(\d{2})/.exec("" + ymd);
		if (!m) {
			return null;
		}
		return new Date(
			parseInt(m[1], 10),
			parseInt(m[2], 10) - 1,
			parseInt(m[3], 10),
		);
	},

	_fmtDay: function (d) {
		var mm = d.getMonth() + 1;
		var dd = d.getDate();
		return (
			d.getFullYear() +
			"-" +
			(mm < 10 ? "0" + mm : "" + mm) +
			"-" +
			(dd < 10 ? "0" + dd : "" + dd)
		);
	},

	_readField: function (obj, field) {
		if (!field) {
			return "";
		}
		var v = obj[field];
		if (v && typeof v === "object") {
			if (typeof v.getDisplayValue === "function") {
				return v.getDisplayValue();
			}
			if (v.displayValue !== undefined) {
				return v.displayValue;
			}
			if (v.value !== undefined) {
				return v.value;
			}
		}
		return v === undefined || v === null ? "" : v;
	},

	_str: function (v) {
		return v === undefined || v === null
			? ""
			: ("" + v).replace(/^\s+|\s+$/g, "");
	},

	type: "D3CalendarData",
};
