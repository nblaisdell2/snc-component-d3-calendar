/**
 * D3 calendar-heatmap renderer (GitHub-style year-of-days grid).
 *
 * `drawChart` fully (re)renders the chart into `container` on every call. It owns
 * the SVG subtree imperatively while the Seismic/snabbdom view only provides the
 * stable host container. Re-rendering on each property change keeps the
 * look-and-feel fully driven by the UI Builder property panel.
 *
 * We import the specific d3 functions we use as NAMED imports (rather than
 * `import * as d3`): the ServiceNow production build tree-shakes a namespace
 * object that's passed around, which would strip methods like `select`.
 *
 * No `d3-transition` -- it gets tree-shaken out of the prod bundle. The fade-in
 * animation runs on `requestAnimationFrame`.
 *
 * dispatch(actionName, payload) emits the custom actions declared in now-ui.json
 * (CHART_CLICKED / DAY_CLICKED / DAY_HOVERED) so page authors can hook them.
 *
 * DATA SHAPE: a flat array of day records
 *   [ { date: 'YYYY-MM-DD', value }, ... ]
 * 'date' is parsed with d3-time-format ('%Y-%m-%d'); Date objects are also
 * accepted. Each day cell is colored by its value via a sequential / diverging /
 * quantized color scale (the same machinery as the matrix heatmap). Days with no
 * data render in `noDataColor`.
 */
import { select } from 'd3-selection';
import { scaleSequential, scaleDiverging, scaleQuantize, scaleLinear } from 'd3-scale';
import { axisBottom, axisLeft, axisRight } from 'd3-axis';
import { timeDay } from 'd3-time';
import { timeParse, timeFormat } from 'd3-time-format';
import {
	interpolateBlues, interpolateGreens, interpolateOranges, interpolateReds,
	interpolatePurples, interpolateViridis, interpolateInferno, interpolateMagma,
	interpolateCividis, interpolateYlOrRd, interpolateYlGnBu,
	interpolateRdYlGn, interpolateRdBu, interpolateSpectral,
	interpolateGreys, interpolatePlasma, interpolateTurbo, interpolateWarm, interpolateCool
} from 'd3-scale-chromatic';
import { format } from 'd3-format';
import { color as d3color } from 'd3-color';
import { interpolateHcl } from 'd3-interpolate';
import {
	easeLinear, easeCubicOut, easeCubicInOut, easeQuadOut,
	easeExpOut, easeBackOut, easeBounceOut, easeElasticOut
} from 'd3-ease';

// Color interpolators selectable via the `colorScheme` property.
const INTERPOLATORS = {
	blues: interpolateBlues,
	greens: interpolateGreens,
	oranges: interpolateOranges,
	reds: interpolateReds,
	purples: interpolatePurples,
	viridis: interpolateViridis,
	inferno: interpolateInferno,
	magma: interpolateMagma,
	cividis: interpolateCividis,
	YlOrRd: interpolateYlOrRd,
	YlGnBu: interpolateYlGnBu,
	RdYlGn: interpolateRdYlGn,
	RdBu: interpolateRdBu,
	spectral: interpolateSpectral,
	greys: interpolateGreys,
	plasma: interpolatePlasma,
	turbo: interpolateTurbo,
	warm: interpolateWarm,
	cool: interpolateCool,
	ylGnBu: interpolateYlGnBu,
	ylOrRd: interpolateYlOrRd
};

// Easing curves selectable via the `animationEasing` property.
const EASINGS = {
	linear: easeLinear,
	cubicOut: easeCubicOut,
	cubicInOut: easeCubicInOut,
	quadOut: easeQuadOut,
	expOut: easeExpOut,
	backOut: easeBackOut,
	bounceOut: easeBounceOut,
	elasticOut: easeElasticOut
};

const num = (v, fallback) => {
	const n = typeof v === 'string' ? parseFloat(v) : v;
	return Number.isFinite(n) ? n : fallback;
};

const isBlank = (v) => v === undefined || v === null || v === '';

const escapeHtml = (s) => String(s)
	.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
	.replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const swatchHtml = (cssColor) => {
	const safe = String(cssColor).replace(/[^a-zA-Z0-9#(),.%\s-]/g, '');
	return `<span class="cc-tt-swatch" style="background:${safe}"></span>`;
};

/** Relative luminance of a CSS color -> pick black or white for contrast. */
const contrastColor = (cssColor) => {
	const c = d3color(cssColor);
	if (!c) return '#111827';
	const rgb = c.rgb();
	const lin = (v) => {
		const s = v / 255;
		return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
	};
	const L = 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
	return L > 0.55 ? '#111827' : '#ffffff';
};

const parseYmd = timeParse('%Y-%m-%d');

const toDate = (raw) => {
	if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
	if (typeof raw === 'string') {
		const d = parseYmd(raw.slice(0, 10));
		if (d && !Number.isNaN(d.getTime())) return d;
		const d2 = new Date(raw);
		return Number.isNaN(d2.getTime()) ? null : d2;
	}
	return null;
};

const keyOf = timeFormat('%Y-%m-%d');

/**
 * Normalize the `data` property into a per-day value map + a sorted list of the
 * years present. Invalid dates are dropped. Later entries for the same day win.
 */
const normalizeData = (raw) => {
	const arr = Array.isArray(raw) ? raw : [];
	const dayMap = {};
	const days = [];
	const yearsSeen = {};
	for (let i = 0; i < arr.length; i += 1) {
		const rec = arr[i];
		if (!rec) continue;
		const date = toDate(rec.date);
		if (!date) continue;
		const value = num(rec.value, NaN);
		const k = keyOf(date);
		const entry = { key: k, date, value, raw: rec };
		if (!dayMap[k]) days.push(entry);
		dayMap[k] = entry;
		yearsSeen[date.getFullYear()] = true;
	}
	// keep dayMap entries authoritative even if a duplicate replaced one in `days`
	days.forEach((d) => { if (dayMap[d.key] !== d) { const real = dayMap[d.key]; d.value = real.value; d.raw = real.raw; } });
	const years = Object.keys(yearsSeen).map((y) => parseInt(y, 10)).sort((a, b) => a - b);
	return { dayMap, days, years };
};

export function drawChart(container, props, dispatch) {
	// ----- normalize data -----
	const { dayMap, days, years: years0 } = normalizeData(props.data);

	// ----- normalize look-and-feel props -----
	const colorScaleType = ['sequential', 'diverging', 'quantize'].indexOf(props.colorScaleType) > -1 ? props.colorScaleType : 'sequential';
	const colorScheme = INTERPOLATORS[props.colorScheme] ? props.colorScheme : 'greens';
	const valueScheme = INTERPOLATORS[props.valueColorScheme] ? props.valueColorScheme : colorScheme;
	const colorMode = props.colorMode === 'custom' ? 'custom' : 'scheme';
	// custom-gradient endpoints; fall back to defaults when a color fails to parse
	const customColorStart = d3color(props.customColorStart) ? props.customColorStart : '#ebedf0';
	const customColorEnd = d3color(props.customColorEnd) ? props.customColorEnd : '#216e39';
	const reverseColors = props.reverseColors === true;
	const quantizeSteps = Math.max(2, Math.round(num(props.quantizeSteps, 5)));

	const fixedCellSize = Math.max(4, num(props.cellSize, 14));
	const cellGap = Math.max(0, num(props.cellGap, 3));
	const cellRadius = Math.max(0, num(props.cellRadius, 2));
	const cellSizeMode = props.cellSizeMode === 'fixed' ? 'fixed' : 'fit';

	const weekStart = props.weekStart === 'monday' ? 'monday' : 'sunday';
	const yearOrder = props.yearOrder === 'desc' ? 'desc' : 'asc';
	const noDataColor = props.noDataColor || '#ebedf0';

	const showToday = props.showToday !== false;
	const todayColor = props.todayColor || '#ef4444';
	const todayDate = isBlank(props.todayDate) ? new Date() : toDate(props.todayDate);
	const showWeekends = props.showWeekends === true;
	const weekendColor = props.weekendColor || '#f3f4f6';

	const showMonthLabels = props.showMonthLabels !== false;
	const showWeekdayLabels = props.showWeekdayLabels !== false;
	const weekdayLabelMode = props.weekdayLabelMode === 'all' ? 'all' : 'alternate';
	const showMonthBorders = props.showMonthBorders === true;
	const monthBorderColor = props.monthBorderColor || '#c6c6c6';

	const titleFontSize = num(props.titleFontSize, 18);
	const axisFontSize = num(props.axisFontSize, 12);

	const animationDuration = Math.max(0, num(props.animationDuration, 800));
	const animate = props.animate !== false && animationDuration > 0;
	const easeFn = EASINGS[props.animationEasing] || easeCubicOut;
	const animationStagger = Math.max(0, num(props.animationStagger, 0)); // ms delay per cell

	const hoverHighlight = props.hoverHighlight !== false;
	const hoverColor = props.hoverColor || '';
	const hoverDimOthers = props.hoverDimOthers === true;
	const dropShadow = props.dropShadow !== false;
	const shadowBlur = Math.max(0, num(props.shadowBlur, 4));
	const showColorLegend = props.showColorLegend !== false;
	const colorLegendPosition = props.colorLegendPosition === 'right' ? 'right' : 'bottom';
	const colorLegendTitle = props.colorLegendTitle || '';
	const colorLegendMargin = Math.max(0, num(props.colorLegendMargin, 8));
	const colorLegendTitlePosition = ['top', 'bottom', 'left', 'right'].indexOf(props.colorLegendTitlePosition) > -1
		? props.colorLegendTitlePosition
		: 'top';

	const axisColor = props.axisColor || '#6b7280';
	const axisTextColor = props.axisTextColor || '#6b7280';
	const backgroundColor = props.backgroundColor || 'transparent';
	const fontFamily = props.fontFamily || 'inherit';
	const axisFontFamily = props.axisFontFamily || fontFamily;
	const chartTitle = props.chartTitle || '';
	const titleColor = props.titleColor || '#374151';

	const dateFormatSpec = isBlank(props.dateFormat) ? '%b %-d, %Y' : props.dateFormat;
	let fmtDate;
	try { fmtDate = timeFormat(dateFormatSpec); } catch (e) { fmtDate = timeFormat('%b %-d, %Y'); }
	const fmtWeekday = timeFormat('%A');
	const fmtMonth = timeFormat('%B');
	const fmtMonthShort = timeFormat('%b');

	const showTooltip = props.showTooltip !== false;
	const tooltipTemplate = isBlank(props.tooltipTemplate)
		? '{swatch}<strong>{date}</strong><br/>{formattedValue}'
		: props.tooltipTemplate;
	const tooltipFollowCursor = props.tooltipFollowCursor !== false;
	const tooltipBackground = props.tooltipBackground || 'rgba(17,24,39,0.92)';
	const tooltipTextColor = props.tooltipTextColor || '#ffffff';
	const tooltipFontSize = num(props.tooltipFontSize, 12);

	const makeFmt = (spec) => {
		if (isBlank(spec)) return (n) => `${n}`;
		try { return format(spec); } catch (e) { return (n) => `${n}`; }
	};
	const valueFmt = makeFmt(props.colorLegendFormat);

	// ----- in-cell day values -----
	const showDayValues = props.showDayValues === true;
	const dayValueColor = props.dayValueColor || '';
	const dayValueFontSize = Math.max(0, num(props.dayValueFontSize, 0));
	const dayValueFmt = isBlank(props.dayValueFormat) ? valueFmt : makeFmt(props.dayValueFormat);

	// ----- value domain (drives the color scale) -----
	const finite = days.map((d) => d.value).filter((v) => Number.isFinite(v));
	const dataMin = finite.length ? Math.min.apply(null, finite) : 0;
	const dataMax = finite.length ? Math.max.apply(null, finite) : 1;
	const dataMean = finite.length ? finite.reduce((a, b) => a + b, 0) / finite.length : 0;
	const domMin = isBlank(props.colorMin) ? dataMin : num(props.colorMin, dataMin);
	let domMax = isBlank(props.colorMax) ? dataMax : num(props.colorMax, dataMax);
	if (domMax === domMin) domMax = domMin + 1;

	// Custom gradients interpolate in HCL for perceptually even ramps; everything
	// downstream (cells, legend gradient, day-value contrast) consumes `interp`.
	const baseInterp = colorMode === 'custom'
		? interpolateHcl(customColorStart, customColorEnd)
		: INTERPOLATORS[valueScheme];
	const interp = reverseColors ? (t) => baseInterp(1 - t) : baseInterp;

	let colorScale;
	if (colorScaleType === 'diverging') {
		const autoMid = (dataMean >= domMin && dataMean <= domMax) ? dataMean : (domMin + domMax) / 2;
		const mid = isBlank(props.divergingMidpoint) ? autoMid : num(props.divergingMidpoint, autoMid);
		colorScale = scaleDiverging([domMin, mid, domMax], interp).clamp(true);
	} else if (colorScaleType === 'quantize') {
		const range = [];
		for (let i = 0; i < quantizeSteps; i += 1) {
			range.push(interp(quantizeSteps === 1 ? 0.5 : i / (quantizeSteps - 1)));
		}
		colorScale = scaleQuantize().domain([domMin, domMax]).range(range);
	} else {
		// clamp: days outside a fixed colorMin/colorMax domain render at the
		// endpoint colors instead of extrapolating (HCL extrapolation goes black)
		colorScale = scaleSequential([domMin, domMax], interp).clamp(true);
	}
	const fillFor = (v) => (Number.isFinite(v) ? colorScale(v) : noDataColor);
	const isWeekendDay = (date) => { const wd = date.getDay(); return wd === 0 || wd === 6; };
	const cellFill = (d) => (d.value === null
		? (showWeekends && isWeekendDay(d.date) ? weekendColor : noDataColor)
		: fillFor(d.value));

	// ----- clear previous render -----
	const root = select(container);
	root.selectAll('*').remove();

	// ----- dimensions -----
	const rect = container.getBoundingClientRect();
	const measuredW = Math.floor(rect.width) || container.clientWidth || 0;
	const width = Math.max(220, measuredW || 600);

	// week-of-year index for a date, respecting weekStart.
	// d3 timeWeek = Sunday-based; timeMonday-style we emulate by shifting.
	const dowOf = (date) => {
		const wd = date.getDay(); // 0 Sun .. 6 Sat
		return weekStart === 'monday' ? (wd === 0 ? 6 : wd - 1) : wd;
	};
	const weekIndexOf = (date, yearStart) => {
		// number of week-boundaries between yearStart and date for the chosen weekStart.
		// Use day offset adjusted by the year-start weekday.
		const startOffset = dowOf(yearStart);
		const dayDiff = Math.round((date - yearStart) / 86400000);
		return Math.floor((dayDiff + startOffset) / 7);
	};

	// ----- block geometry (partial; cell-dependent metrics computed after margins) -----
	const monthLabelH = showMonthLabels ? axisFontSize + 6 : 0;

	const margin = { top: 8, right: 12, bottom: 8, left: 12 };
	if (chartTitle) margin.top += titleFontSize + 18;

	// reserve for the color legend
	const legendThick = 14;
	const legendTickRoom = axisFontSize + 8; // vertical room for tick labels (bottom legend)
	const legendTitleRoom = colorLegendTitle ? axisFontSize + 6 : 0;
	// Estimate the widest tick label so the right legend reserves enough horizontal
	// room (and its title clears the labels) for whatever value format is in use.
	const legendTickFmt = isBlank(props.colorLegendFormat) ? (n) => `${n}` : valueFmt;
	const legendMaxChars = Math.max(1, ...[domMin, (domMin + domMax) / 2, domMax]
		.map((v) => String(legendTickFmt(v)).length));
	const estTickLabelW = Math.ceil(legendMaxChars * axisFontSize * 0.62);
	const legendTickRoomRight = 4 + estTickLabelW + 4; // tickSize + label width + pad
	if (showColorLegend) {
		if (colorLegendPosition === 'right') {
			margin.right += colorLegendMargin + legendThick + legendTickRoomRight + legendTitleRoom;
		} else {
			margin.bottom += colorLegendMargin + legendThick + legendTickRoom + legendTitleRoom;
		}
	}

	// ----- cell geometry (width-aware) -----
	let cellSize, cellStep, weekdayLabelW;
	if (cellSizeMode === 'fixed') {
		cellSize = fixedCellSize;
		cellStep = cellSize + cellGap;
		weekdayLabelW = showWeekdayLabels ? Math.round(cellSize * 2.2) + 6 : 0;
	} else {
		// fit-to-width: fill the horizontal space with 53 week columns.
		// Reserve the weekday gutter from font size (stable) to avoid a circular
		// dependency on cellSize, then split the remaining width across 53 columns.
		weekdayLabelW = showWeekdayLabels ? Math.round(axisFontSize * 2) + 8 : 0;
		const availGrid = width - margin.left - margin.right - weekdayLabelW;
		cellStep = Math.max(5, availGrid / 53);
		cellSize = Math.max(4, cellStep - cellGap);
	}
	const gridW = 53 * cellStep; // up to 53 week columns
	const gridH = 7 * cellStep;
	const blockGap = Math.round(cellSize * 1.6) + axisFontSize + 8; // space between stacked year blocks (incl. year label)
	const yearLabelH = axisFontSize + 6;

	// ----- root svg + click target -----
	const svg = root
		.append('svg')
		.attr('class', 'cc-svg')
		.style('font-family', fontFamily)
		.style('display', 'block')
		.on('click', () => {
			dispatch('CHART_CLICKED', { dayCount: days.length, yearCount: years0.length });
		});

	// drop-shadow filter
	if (dropShadow) {
		const shadowDefs = svg.append('defs');
		const filter = shadowDefs.append('filter')
			.attr('id', 'cc-shadow')
			.attr('x', '-30%').attr('y', '-30%')
			.attr('width', '160%').attr('height', '160%');
		filter.append('feDropShadow')
			.attr('dx', 0)
			.attr('dy', 1)
			.attr('stdDeviation', shadowBlur)
			.attr('flood-color', props.shadowColor || 'rgba(0,0,0,0.25)');
	}

	const drawTitle = (w) => {
		if (!chartTitle) return;
		svg.append('text').attr('class', 'cc-title')
			.attr('x', w / 2).attr('y', titleFontSize + 2)
			.attr('text-anchor', 'middle').attr('fill', titleColor)
			.style('font-size', `${titleFontSize}px`).style('font-weight', '600').text(chartTitle);
	};

	// ----- empty state -----
	if (!days.length || !years0.length) {
		const h = Math.max(120, num(props.chartHeight, 200));
		svg.attr('width', width).attr('height', h).attr('viewBox', `0 0 ${width} ${h}`);
		svg.append('rect').attr('class', 'cc-bg').attr('width', width).attr('height', h).attr('fill', backgroundColor);
		drawTitle(width);
		svg.append('text')
			.attr('x', width / 2).attr('y', h / 2)
			.attr('text-anchor', 'middle').attr('fill', axisColor)
			.style('font-size', `${axisFontSize}px`).text('No data to display');
		return;
	}

	const years = yearOrder === 'desc' ? years0.slice().reverse() : years0.slice();

	// one block's full height (month labels + grid)
	const blockGridTop = monthLabelH;
	const blockHeight = yearLabelH + blockGridTop + gridH;
	const stacksH = years.length * blockHeight + (years.length - 1) * (blockGap - yearLabelH);

	// derive total height; chartHeight acts as a minimum.
	const naturalH = margin.top + stacksH + margin.bottom;
	const minH = num(props.chartHeight, 200);
	const height = Math.max(minH, naturalH);

	svg.attr('width', width).attr('height', height).attr('viewBox', `0 0 ${width} ${height}`);
	svg.append('rect').attr('class', 'cc-bg').attr('width', width).attr('height', height).attr('fill', backgroundColor);
	drawTitle(width);

	// inner plot area (after weekday labels reserved on the left)
	const plotLeft = margin.left + weekdayLabelW;
	const plot = svg.append('g').attr('transform', `translate(${plotLeft},${margin.top})`);

	// ----- tooltip -----
	const tooltipEl = showTooltip
		? root.append('div').attr('class', 'cc-tooltip')
			.style('background', tooltipBackground).style('color', tooltipTextColor)
			.style('font-size', `${tooltipFontSize}px`).style('font-family', fontFamily)
			.style('opacity', 0).style('display', 'none')
		: null;

	const renderTemplate = (d) => {
		const fill = fillFor(d.value);
		const hasVal = Number.isFinite(d.value);
		const ctx = Object.assign({}, d.raw || {}, {
			date: fmtDate(d.date),
			value: hasVal ? d.value : '',
			formattedValue: hasVal ? valueFmt(d.value) : 'no data',
			weekday: fmtWeekday(d.date),
			month: fmtMonth(d.date),
			color: fill
		});
		return tooltipTemplate.replace(/\{(\w+)\}/g, (m, key) => {
			if (key === 'swatch') return swatchHtml(fill);
			const v = ctx[key];
			return (v === undefined || v === null) ? '' : escapeHtml(v);
		});
	};

	const placeTooltip = (clientX, clientY, anchorPx, anchorPy) => {
		if (!tooltipEl) return;
		const cr = container.getBoundingClientRect();
		const node = tooltipEl.node();
		const tw = node.offsetWidth;
		const th = node.offsetHeight;
		let xPos;
		let yPos;
		if (tooltipFollowCursor) {
			xPos = clientX - cr.left + 14;
			yPos = clientY - cr.top + 14;
			if (yPos + th > cr.height) yPos = clientY - cr.top - th - 14;
		} else {
			xPos = anchorPx - tw / 2;
			yPos = anchorPy - th - 10;
			if (yPos < 0) yPos = anchorPy + cellSize + 10;
		}
		if (xPos + tw > cr.width) xPos = cr.width - tw - 4;
		if (xPos < 0) xPos = 4;
		if (yPos < 0) yPos = 4;
		tooltipEl.style('left', `${xPos}px`).style('top', `${yPos}px`);
	};

	// weekday label rows to show
	const weekdayNames = weekStart === 'monday'
		? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
		: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	const showRow = (row) => (weekdayLabelMode === 'all' ? true : row % 2 === 1);

	// collect every cell across blocks so animation + hover share one selection.

	years.forEach((year, yi) => {
		const blockTop = yi * (blockHeight + (blockGap - yearLabelH));
		const block = plot.append('g').attr('class', 'cc-year').attr('transform', `translate(0,${blockTop})`);

		// year label
		block.append('text').attr('class', 'cc-year-label')
			.attr('x', 0).attr('y', axisFontSize)
			.attr('fill', axisTextColor).style('font-size', `${axisFontSize}px`).style('font-weight', '600')
			.style('font-family', axisFontFamily)
			.text(String(year));

		const gridG = block.append('g').attr('transform', `translate(0,${yearLabelH + blockGridTop})`);

		const yearStart = new Date(year, 0, 1);
		const yearEnd = new Date(year + 1, 0, 1);

		// weekday labels (left)
		if (showWeekdayLabels) {
			weekdayNames.forEach((name, row) => {
				if (!showRow(row)) return;
				gridG.append('text')
					.attr('x', -8)
					.attr('y', row * cellStep + cellSize / 2)
					.attr('text-anchor', 'end')
					.attr('dominant-baseline', 'central')
					.attr('fill', axisTextColor)
					.style('font-size', `${Math.max(9, axisFontSize - 2)}px`)
					.style('font-family', axisFontFamily)
					.text(name);
			});
		}

		// build day cells for the year
		const dayList = timeDay.range(yearStart, yearEnd);
		const cells = dayList.map((date) => {
			const k = keyOf(date);
			const rec = dayMap[k];
			return {
				key: k,
				date,
				value: rec && Number.isFinite(rec.value) ? rec.value : null,
				present: !!rec,
				raw: rec ? rec.raw : null,
				col: weekIndexOf(date, yearStart),
				row: dowOf(date)
			};
		});

		const cellLayer = gridG.append('g').attr('class', 'cc-cells')
			.attr('filter', dropShadow ? 'url(#cc-shadow)' : null);
		const sel = cellLayer.selectAll('rect').data(cells).join('rect')
			.attr('class', 'cc-day')
			.attr('x', (d) => d.col * cellStep)
			.attr('y', (d) => d.row * cellStep)
			.attr('width', cellSize)
			.attr('height', cellSize)
			.attr('rx', Math.min(cellRadius, cellSize / 2))
			.attr('ry', Math.min(cellRadius, cellSize / 2))
			.attr('fill', cellFill)
			.style('cursor', 'pointer');

		// in-cell value labels (contrast-aware); drawn above the rects but transparent to the mouse
		if (showDayValues) {
			const labelLayer = gridG.append('g').attr('class', 'cc-day-values')
				.style('pointer-events', 'none');
			cells.filter((d) => d.value !== null).forEach((d) => {
				const text = dayValueFmt(d.value);
				// auto-fit: bounded by cell height and by width (~0.62em avg char width)
				const autoPx = Math.min(cellSize * 0.55, (cellSize - 2) / (0.62 * Math.max(1, text.length)));
				const fontPx = dayValueFontSize > 0 ? dayValueFontSize : autoPx;
				if (dayValueFontSize <= 0 && fontPx < 7) return; // auto mode: skip unreadable labels
				labelLayer.append('text').attr('class', 'cc-day-value')
					.attr('x', d.col * cellStep + cellSize / 2)
					.attr('y', d.row * cellStep + cellSize / 2)
					.attr('text-anchor', 'middle').attr('dominant-baseline', 'central')
					.attr('fill', dayValueColor || contrastColor(fillFor(d.value)))
					.style('font-size', `${fontPx}px`)
					.datum(d) // matches the rects' datum so the fade-in stagger works for both
					.text(text);
			});
		}

		// month labels + borders
		const months = [];
		for (let m = 0; m < 12; m += 1) {
			months.push(new Date(year, m, 1));
		}
		if (showMonthLabels) {
			months.forEach((mDate) => {
				const col = weekIndexOf(mDate, yearStart);
				block.append('text').attr('class', 'cc-month-label')
					.attr('x', col * cellStep)
					.attr('y', yearLabelH + axisFontSize)
					.attr('fill', axisTextColor)
					.style('font-size', `${Math.max(9, axisFontSize - 1)}px`)
					.style('font-family', axisFontFamily)
					.text(fmtMonthShort(mDate));
			});
		}
		if (showMonthBorders) {
			const borderG = gridG.append('g').attr('class', 'cc-month-borders').style('pointer-events', 'none');
			months.forEach((mDate) => {
				if (mDate.getMonth() === 0) return; // skip the very first boundary
				const col = weekIndexOf(mDate, yearStart);
				const row = dowOf(mDate);
				// vertical separator before this month's first week
				borderG.append('line')
					.attr('x1', col * cellStep - cellGap / 2)
					.attr('y1', row * cellStep - cellGap / 2)
					.attr('x2', col * cellStep - cellGap / 2)
					.attr('y2', 7 * cellStep - cellGap / 2)
					.attr('stroke', monthBorderColor).attr('stroke-width', 1);
				if (row > 0) {
					borderG.append('line')
						.attr('x1', col * cellStep - cellGap / 2)
						.attr('y1', row * cellStep - cellGap / 2)
						.attr('x2', (col + 1) * cellStep - cellGap / 2)
						.attr('y2', row * cellStep - cellGap / 2)
						.attr('stroke', monthBorderColor).attr('stroke-width', 1);
					borderG.append('line')
						.attr('x1', (col + 1) * cellStep - cellGap / 2)
						.attr('y1', -cellGap / 2)
						.attr('x2', (col + 1) * cellStep - cellGap / 2)
						.attr('y2', row * cellStep - cellGap / 2)
						.attr('stroke', monthBorderColor).attr('stroke-width', 1);
				}
			});
		}

		// today marker: outline today's cell (todayDate overrides which day counts)
		if (showToday && todayDate && todayDate.getFullYear() === year) {
			const td = timeDay.floor(todayDate);
			gridG.append('rect').attr('class', 'cc-today').style('pointer-events', 'none')
				.attr('x', weekIndexOf(td, yearStart) * cellStep)
				.attr('y', dowOf(td) * cellStep)
				.attr('width', cellSize)
				.attr('height', cellSize)
				.attr('rx', Math.min(cellRadius, cellSize / 2))
				.attr('ry', Math.min(cellRadius, cellSize / 2))
				.attr('fill', 'none')
				.attr('stroke', todayColor).attr('stroke-width', 2);
		}

		// hover outline overlay for this block
		const hoverRect = hoverHighlight
			? gridG.append('rect').attr('class', 'cc-hover').style('pointer-events', 'none')
				.attr('fill', 'none').attr('stroke-width', 2)
				.attr('rx', Math.min(cellRadius, cellSize / 2))
				.style('opacity', 0)
			: null;

		sel
			.on('mouseenter', function (event, d) {
				if (hoverRect) {
					hoverRect
						.attr('x', d.col * cellStep).attr('y', d.row * cellStep)
						.attr('width', cellSize).attr('height', cellSize)
						.attr('stroke', d.value === null ? axisColor : contrastColor(fillFor(d.value)))
						.style('opacity', 1);
				}
				if (hoverHighlight && hoverColor) select(this).attr('fill', hoverColor);
				if (hoverDimOthers) {
					svg.selectAll('.cc-day').style('opacity', 0.3);
					select(this).style('opacity', 1);
				}
				if (tooltipEl) {
					tooltipEl.html(renderTemplate(d)).style('display', 'block').style('opacity', 1);
				}
				const anchorPx = plotLeft + d.col * cellStep + cellSize / 2;
				const anchorPy = margin.top + blockTop + yearLabelH + blockGridTop + d.row * cellStep;
				if (tooltipEl) placeTooltip(event.clientX, event.clientY, anchorPx, anchorPy);
				dispatch('DAY_HOVERED', { date: d.key, value: d.value });
			})
			.on('mousemove', function (event, d) {
				const anchorPx = plotLeft + d.col * cellStep + cellSize / 2;
				const anchorPy = margin.top + blockTop + yearLabelH + blockGridTop + d.row * cellStep;
				if (tooltipEl) placeTooltip(event.clientX, event.clientY, anchorPx, anchorPy);
			})
			.on('mouseleave', function (event, d) {
				if (hoverRect) hoverRect.style('opacity', 0);
				if (hoverHighlight && hoverColor) select(this).attr('fill', cellFill(d));
				if (hoverDimOthers) svg.selectAll('.cc-day').style('opacity', 1);
				if (tooltipEl) tooltipEl.style('opacity', 0).style('display', 'none');
			})
			.on('click', function (event, d) {
				event.stopPropagation();
				dispatch('DAY_CLICKED', { date: d.key, value: d.value });
			});

	});

	// ----- color legend (gradient bar) reused from the heatmap -----
	if (showColorLegend) {
		const legend = svg.append('g').attr('class', 'cc-legend');
		const defs = svg.append('defs');
		const gradId = 'cc-legend-grad';
		const STOPS = 24;
		const valueAt = (t) => domMin + t * (domMax - domMin);
		const innerW = width - margin.left - margin.right - weekdayLabelW;
		const legendFmtSpec = props.colorLegendFormat;

		if (colorLegendPosition === 'right') {
			// title on the left of the bar reserves a slot; otherwise it sits after the ticks
			const titleLeft = colorLegendTitle && colorLegendTitlePosition === 'left';
			const gridRight = plotLeft + Math.min(gridW, innerW);
			const barH = Math.max(40, Math.min(stacksH * 0.8, 240));
			const barX = gridRight + colorLegendMargin + (titleLeft ? legendTitleRoom : 0);
			const barY = margin.top + (stacksH - barH) / 2;
			const grad = defs.append('linearGradient').attr('id', gradId)
				.attr('x1', 0).attr('y1', 1).attr('x2', 0).attr('y2', 0);
			for (let i = 0; i <= STOPS; i += 1) {
				const t = i / STOPS;
				grad.append('stop').attr('offset', `${t * 100}%`).attr('stop-color', fillFor(valueAt(t)));
			}
			legend.append('rect')
				.attr('x', barX).attr('y', barY).attr('width', legendThick).attr('height', barH)
				.attr('fill', `url(#${gradId})`).attr('stroke', axisColor).attr('stroke-width', 0.5);
			const ls = scaleLinear().domain([domMin, domMax]).range([barY + barH, barY]);
			const axis = legend.append('g').attr('class', 'cc-legend-axis')
				.attr('transform', `translate(${barX + legendThick},0)`)
				.call(axisRight(ls).ticks(5).tickSize(4).tickFormat(isBlank(legendFmtSpec) ? null : valueFmt));
			axis.selectAll('line').attr('stroke', axisColor);
			axis.selectAll('text').attr('fill', axisTextColor).style('font-size', `${axisFontSize}px`).style('font-family', axisFontFamily);
			axis.select('.domain').remove();
			if (colorLegendTitle) {
				// measure the rendered axis so a right-side title clears the actual tick labels
				const axisNode = axis.node();
				const axisW = (axisNode && axisNode.getBBox && axisNode.getBBox().width) || (4 + estTickLabelW);
				const titleX = titleLeft
					? gridRight + colorLegendMargin
					: barX + legendThick + axisW + axisFontSize;
				legend.append('text')
					.attr('transform', `translate(${titleX},${barY + barH / 2}) rotate(-90)`)
					.attr('text-anchor', 'middle').attr('fill', axisTextColor)
					.style('font-size', `${axisFontSize}px`).style('font-weight', '600')
					.style('font-family', axisFontFamily).text(colorLegendTitle);
			}
		} else {
			const barW = Math.max(60, Math.min(gridW, innerW) * 0.6);
			const barX = plotLeft + (Math.min(gridW, innerW) - barW) / 2;
			// anchor the legend group a clean margin below the calendar grid
			const gridBottom = margin.top + stacksH;
			const groupTop = gridBottom + colorLegendMargin;
			const titleBelow = colorLegendTitle && colorLegendTitlePosition === 'bottom';
			const barY = groupTop + (colorLegendTitle && !titleBelow ? legendTitleRoom : 0);
			const grad = defs.append('linearGradient').attr('id', gradId)
				.attr('x1', 0).attr('y1', 0).attr('x2', 1).attr('y2', 0);
			for (let i = 0; i <= STOPS; i += 1) {
				const t = i / STOPS;
				grad.append('stop').attr('offset', `${t * 100}%`).attr('stop-color', fillFor(valueAt(t)));
			}
			legend.append('rect')
				.attr('x', barX).attr('y', barY).attr('width', barW).attr('height', legendThick)
				.attr('fill', `url(#${gradId})`).attr('stroke', axisColor).attr('stroke-width', 0.5);
			const ls = scaleLinear().domain([domMin, domMax]).range([barX, barX + barW]);
			const axis = legend.append('g').attr('class', 'cc-legend-axis')
				.attr('transform', `translate(0,${barY + legendThick})`)
				.call(axisBottom(ls).ticks(5).tickSize(4).tickFormat(isBlank(legendFmtSpec) ? null : valueFmt));
			axis.selectAll('line').attr('stroke', axisColor);
			axis.selectAll('text').attr('fill', axisTextColor).style('font-size', `${axisFontSize}px`).style('font-family', axisFontFamily);
			axis.select('.domain').remove();
			if (colorLegendTitle) {
				const titleY = titleBelow
					? barY + legendThick + legendTickRoom + axisFontSize
					: groupTop + axisFontSize;
				legend.append('text')
					.attr('x', barX + barW / 2).attr('y', titleY)
					.attr('text-anchor', 'middle').attr('fill', axisTextColor)
					.style('font-size', `${axisFontSize}px`).style('font-weight', '600')
					.style('font-family', axisFontFamily).text(colorLegendTitle);
			}
		}
	}

	// ----- fade-in animation (cells) via requestAnimationFrame, optional diagonal stagger -----
	if (animate && typeof requestAnimationFrame === 'function') {
		const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : new Date().getTime());
		const t0 = now();
		const staggerPer = 4; // ms per diagonal step (default wave when no explicit stagger)
		const delayOf = (d) => (animationStagger > 0
			? animationStagger * (d.col * 7 + d.row)
			: staggerPer * (d.col + d.row));
		const maxDelay = animationStagger > 0 ? animationStagger * 53 * 7 : staggerPer * (53 + 7);
		const total = animationDuration + maxDelay;
		const sels = svg.selectAll('.cc-day, .cc-day-value').style('opacity', 0);
		const tick = () => {
			const elapsed = now() - t0;
			sels.each(function (d) {
				const delay = delayOf(d);
				const k = easeFn(Math.max(0, Math.min(1, (elapsed - delay) / animationDuration)));
				select(this).style('opacity', k);
			});
			if (elapsed < total) {
				requestAnimationFrame(tick);
			} else {
				sels.style('opacity', 1);
			}
		};
		requestAnimationFrame(tick);
	}
}
