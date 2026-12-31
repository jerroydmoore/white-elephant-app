import { el } from './common.js';

/**
 * The fields for choosing a game's rules, put into `container`.
 * Returns read(), which gives what the server expects, and write(rules).
 */
export function rulesForm(container, { needsLimit = false } = {}) {
  const option = (id, text, props) => {
    const input = el('input', { id, ...props });
    const label = el('label', { htmlFor: id }, text);
    return [input, el('div', { className: 'option' }, label, input)];
  };
  const number = (id, text, min, max, value = '') =>
    option(id, text, { type: 'number', inputMode: 'numeric', min, max, defaultValue: value, required: true });

  const [steals, stealsRow] = number('max-steals', 'Steals before a gift is locked', 1, 10, 2);
  const [players, playersRow] = number('max-players', needsLimit ? 'Most people who can play' : 'Player limit (optional)', 2, 500);
  const [hasBreak, hasBreakRow] = option('has-break', 'Take breaks', { type: 'checkbox', defaultChecked: true });
  const [after, afterRow] = number('break-after', 'Turns between breaks', 1, 500, 20);
  const [minutes, minutesRow] = number('break-minutes', 'Minutes per break', 1, 60, 10);
  players.required = needsLimit;
  if (!needsLimit) players.placeholder = 'None';

  const breaks = el('fieldset', {}, afterRow, minutesRow);
  breaks.setAttribute('aria-label', 'Breaks');
  // Turned off, the fields for breaks can't be filled in and don't have to be valid.
  const showBreaks = () => {
    breaks.hidden = breaks.disabled = !hasBreak.checked;
  };
  hasBreak.addEventListener('change', showBreaks);
  container.replaceChildren(stealsRow, playersRow, hasBreakRow, breaks);
  // A form's own reset happens just after this event.
  container.closest('form').addEventListener('reset', () => setTimeout(showBreaks));

  return {
    read: () => ({
      maxSteals: Number(steals.value),
      maxPlayers: players.value ? Number(players.value) : null,
      breakAfter: hasBreak.checked ? Number(after.value) : null,
      ...(hasBreak.checked && { breakMinutes: Number(minutes.value) }),
    }),
    write({ maxSteals, maxPlayers, breakAfter, breakMinutes }) {
      steals.value = maxSteals;
      players.value = maxPlayers ?? '';
      hasBreak.checked = breakAfter !== null;
      if (breakAfter !== null) after.value = breakAfter;
      minutes.value = breakMinutes;
      showBreaks();
    },
  };
}
