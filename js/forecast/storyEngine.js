const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : null;

function dayLabel(day, fallback = 'The next forecast period') {
  if (day?.shortText) return String(day.shortText).toLowerCase();
  return fallback;
}

function maxFinite(values) {
  const numbers = values.map(finite).filter((value) => value !== null);
  return numbers.length ? Math.max(...numbers) : null;
}

function formatTemperature(value) {
  const number = finite(value);
  return number === null ? null : `${Math.round(number)}°F`;
}

function formatPercent(value) {
  const number = finite(value);
  return number === null ? null : `${Math.round(number)}%`;
}

function buildOutdoorWindow(hourly) {
  const usable = hourly.filter((hour) => finite(hour.temp) !== null);
  if (!usable.length) return null;

  const dryHours = usable.filter((hour) => {
    const rainChance = finite(hour.precipChance);
    const wind = finite(hour.windSpeedMph);
    return (rainChance === null || rainChance <= 20) && (wind === null || wind <= 20);
  });

  if (dryHours.length < 2) return null;
  const first = dryHours[0];
  const last = dryHours[dryHours.length - 1];
  const firstDate = new Date(first.timestamp);
  const lastDate = new Date(last.timestamp);
  const firstDay = firstDate.toLocaleDateString([], { year: 'numeric', month: 'numeric', day: 'numeric' });
  const lastDay = lastDate.toLocaleDateString([], { year: 'numeric', month: 'numeric', day: 'numeric' });
  const timeOptions = { hour: 'numeric', minute: '2-digit' };
  const firstTime = firstDate.toLocaleTimeString([], timeOptions);
  const lastTime = lastDate.toLocaleTimeString([], timeOptions);
  const firstLabel = firstDay === lastDay
    ? firstTime
    : `${firstDate.toLocaleDateString([], { weekday: 'short' })} ${firstTime}`;
  const lastLabel = firstDay === lastDay
    ? lastTime
    : `${lastDate.toLocaleDateString([], { weekday: 'short' })} ${lastTime}`;
  return `Best outdoor window across the next 18 hours: approximately ${firstLabel}–${lastLabel}.`;
}

export function buildForecastStory({ daily = [], hourly = [], alerts = [] } = {}) {
  const today = daily[0] || null;
  const tomorrow = daily[1] || null;
  const todayPop = finite(today?.precipChance);
  const tomorrowPop = finite(tomorrow?.precipChance);
  const nextPop = maxFinite([todayPop, tomorrowPop, ...hourly.map((hour) => hour.precipChance)]);
  const high = finite(today?.high);
  const low = finite(today?.low);
  const tomorrowHigh = finite(tomorrow?.high);
  const wind = maxFinite(hourly.map((hour) => hour.windSpeedMph));
  const todayText = dayLabel(today, 'conditions are still loading');
  const tomorrowText = dayLabel(tomorrow, 'the following period');

  let title = 'The forecast is still taking shape.';
  let body = 'The selected source has not supplied enough information for a plain-language summary yet.';

  if (today && nextPop !== null && nextPop >= 60) {
    title = 'Precipitation is the main story.';
    body = `Expect ${todayText} today, with the highest rain chance reaching ${formatPercent(nextPop)} in the current forecast window.`;
  } else if (today && nextPop !== null && nextPop >= 30) {
    title = 'Watch the timing of precipitation.';
    body = `The next forecast period is ${todayText}, with rain chances peaking near ${formatPercent(nextPop)}. Timing may still shift.`;
  } else if (today && high !== null && low !== null && high - low >= 20) {
    title = 'A wide temperature swing today.';
    body = `Temperatures range from ${formatTemperature(low)} to ${formatTemperature(high)}, with ${todayText} conditions through the day.`;
  } else if (today) {
    title = 'A quieter weather window.';
    body = `Expect ${todayText} today${tomorrow ? ` and ${tomorrowText} tomorrow` : ''}, with rain chances staying low in the current forecast.`;
  }

  if (alerts.length) {
    body += ` ${alerts.length} active NWS alert${alerts.length === 1 ? ' is' : 's are'} posted for this location; review the official alert panel for details.`;
  }

  const facts = [];
  if (high !== null || low !== null) {
    facts.push({ label: 'Today', value: `${formatTemperature(high) || '--'} / ${formatTemperature(low) || '--'}` });
  }
  if (nextPop !== null) facts.push({ label: 'Highest rain chance shown', value: formatPercent(nextPop) });
  if (tomorrowHigh !== null) facts.push({ label: 'Tomorrow’s high', value: formatTemperature(tomorrowHigh) });
  if (wind !== null) facts.push({ label: 'Peak hourly wind', value: `${Math.round(wind)} mph` });

  return {
    title,
    body,
    facts,
    outdoorWindow: buildOutdoorWindow(hourly)
  };
}
