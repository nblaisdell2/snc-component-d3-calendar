/**
 * Built-in sample data so the calendar heatmap renders on drop, before `data`
 * is bound. Shape: Array<{ date: 'YYYY-MM-DD', value }> — one entry per day of
 * the 2025 calendar year (~365 objects). The pattern is weekday-heavy (higher
 * Mon–Fri, lower on weekends), with mild seasonal variation and occasional
 * spikes, to read like daily ticket volume.
 *
 * It's computed once at module load with a deterministic pseudo-random sequence
 * (so the file behaves like a literal array) and exported as `SAMPLE_DATA`.
 */
const pad = (n) => (n < 10 ? `0${n}` : `${n}`);

// Small deterministic PRNG so the "random" spikes are stable across reloads.
const makeRng = (seed) => {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 4294967296;
	};
};

const buildSampleData = () => {
	const out = [];
	const rng = makeRng(20250101);
	const start = new Date(2025, 0, 1);
	const end = new Date(2026, 0, 1);
	const cur = new Date(start);
	while (cur < end) {
		const y = cur.getFullYear();
		const m = cur.getMonth(); // 0-based
		const d = cur.getDate();
		const dow = cur.getDay(); // 0 = Sun .. 6 = Sat
		const dateStr = `${y}-${pad(m + 1)}-${pad(d)}`;

		// Weekday baseline: weekends much lower than weekdays.
		const isWeekend = dow === 0 || dow === 6;
		let base = isWeekend ? 6 : 28;
		// Mid-week (Tue–Thu) peak.
		if (dow >= 2 && dow <= 4) base += 8;

		// Seasonal swell: busier in spring and fall, quieter mid-summer/holidays.
		const seasonal = Math.round(10 * Math.sin(((m + 0.5) / 12) * Math.PI * 2 - Math.PI / 2));
		base += seasonal;

		// Holiday lull around late December.
		if (m === 11 && d >= 22) base = Math.round(base * 0.4);
		// New-year ramp-down.
		if (m === 0 && d <= 2) base = Math.round(base * 0.5);

		// Day-to-day noise.
		let value = Math.max(0, Math.round(base + (rng() - 0.5) * 12));

		// Occasional spike (incident days).
		if (rng() > 0.96) value += Math.round(20 + rng() * 40);

		out.push({ date: dateStr, value });
		cur.setDate(cur.getDate() + 1);
	}
	return out;
};

export const SAMPLE_DATA = buildSampleData();
