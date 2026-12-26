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
  const firstTime = new Date(first.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const lastTime = new Date(last.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `Best outdoor window in the next 18 hours: approximately ${firstTime}–${lastTime}.`;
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
    title = 'A wetter stretch is the main story.';
    body = `Expect ${todayText} with precipitation becoming a meaningful part of the forecast${tomorrow ? ` as ${tomorrowText} follows` : ''}.`;
  } else if (today && nextPop !== null && nextPop >= 30) {
    title = 'Some unsettled weather is possible.';
    body = `The pattern leans ${todayText}, with a chance for precipitation${tomorrow ? ` around the transition into ${tomorrowText}` : ''}. Timing may still shift.`;
  } else if (today && high !== null && low !== null && high - low >= 20) {
    title = 'A wide temperature range is the headline.';
    body = `Temperatures span about ${Math.round(high - low)} degrees today, from ${formatTemperature(low)} to ${formatTemperature(high)}. Conditions are ${todayText}.`;
  } else if (today) {
    title = 'A relatively quiet forecast window.';
    body = `The near-term pattern looks ${todayText}${tomorrow ? `, followed by ${tomorrowText}` : ''}.`;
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
