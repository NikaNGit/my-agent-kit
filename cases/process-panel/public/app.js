const projects = document.querySelector('#projects');
const status = document.querySelector('#status');
const refresh = document.querySelector('#refresh');
const stopSelected = document.querySelector('#stop-selected');
let loading = false;
let batchPending = false;
let groups = [];
const selected = new Set();
const failures = new Map();
const pending = new Set();

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function updateSelectionButton() {
  stopSelected.disabled = batchPending || pending.size > 0 || selected.size === 0;
  stopSelected.textContent = batchPending ? 'Останавливаем выбранные…' : 'Остановить выбранные';
}

async function stopSelection() {
  const runs = groups.flatMap(group => group.runs).filter(run => selected.has(run.id));
  if (!runs.length || batchPending) return;
  const list = runs.map(run => `${run.name || run.path || 'Неизвестный проект'} — PID ${run.pid}, ${run.startedAt || 'время неизвестно'}`).join('\n');
  if (!window.confirm(`Остановить выбранные запуски?\n${list}`)) return;
  batchPending = true;
  updateSelectionButton();
  render(groups);
  try {
    const response = await fetch('/api/runs/stop-selected', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: runs.map(run => run.id), confirmed: true })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Не удалось остановить выбранные запуски');
    for (const item of result.results) {
      selected.delete(item.id);
      if (item.httpStatus === 200) failures.delete(item.id);
      else failures.set(item.id, { message: item.error, requiresForce: item.requiresForce === true });
    }
  } catch (error) {
    for (const run of runs) failures.set(run.id, { message: error.message || 'Не удалось связаться с панелью.' });
  } finally {
    batchPending = false;
    updateSelectionButton();
    render(groups);
  }
  await update();
}

async function stopRun(run, force = false) {
  if (force && !window.confirm(`Принудительно остановить PID ${run.pid}? Приложение может не успеть сохранить данные.`)) return;
  const unknown = !run.path;
  if (!force && unknown && !window.confirm(`Остановить неизвестный проект, PID ${run.pid}, запущенный ${run.startedAt || 'в неизвестное время'}?`)) return;
  pending.add(run.id);
  failures.delete(run.id);
  render(groups);
  try {
    const response = await fetch(`/api/runs/${encodeURIComponent(run.id)}/stop${force ? '/force' : ''}`, {
      method: 'POST',
      ...(force || unknown ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmed: true }) } : {})
    });
    const result = await response.json();
    if (!response.ok) {
      failures.set(run.id, { message: result.error || 'Не удалось остановить запуск', requiresForce: result.requiresForce === true });
    }
  } catch {
    failures.set(run.id, { message: 'Не удалось связаться с панелью.' });
  } finally {
    pending.delete(run.id);
    render(groups);
  }
  if (!failures.has(run.id)) await update();
}

function render(groups) {
  const available = new Set(groups.flatMap(group => group.runs)
    .filter(run => run.source === 'windows' && run.status !== 'stopped').map(run => run.id));
  for (const id of selected) if (!available.has(id)) selected.delete(id);
  updateSelectionButton();
  projects.replaceChildren();
  for (const group of groups) {
    const card = element('article', undefined, 'project');
    card.append(element('h2', group.name || (group.path ? 'Название неизвестно' : 'Неизвестный проект')));
    card.append(element('p', group.path || 'Путь неизвестен', 'path'));
    for (const run of group.runs) {
      const row = element('div', undefined, 'run');
      const started = run.startedAt ? new Date(run.startedAt).toLocaleString('ru-RU') : 'неизвестно';
      row.append(element('strong', `PID ${run.pid}`));
      row.append(element('span', run.status === 'stopped' ? 'Остановлен' : 'Работает'));
      row.append(element('span', `Запущен: ${started}`));
      row.append(element('span', `Порты: ${run.ports.length ? run.ports.join(', ') : 'неизвестны'}`));
      row.append(element('span', run.source === 'windows' ? 'Источник: Windows' : 'Источник: проект'));
      if (run.status !== 'stopped' && run.source === 'windows') {
        const select = element('input');
        select.type = 'checkbox';
        select.checked = selected.has(run.id);
        select.disabled = batchPending || pending.has(run.id);
        select.setAttribute('aria-label', `Выбрать PID ${run.pid}`);
        select.addEventListener('change', () => {
          if (select.checked) selected.add(run.id); else selected.delete(run.id);
          updateSelectionButton();
        });
        row.prepend(select);
        const failure = failures.get(run.id);
        const stop = element('button', 'Остановить');
        stop.type = 'button';
        stop.disabled = batchPending || pending.has(run.id);
        const error = element('span');
        error.setAttribute('role', 'alert');
        error.textContent = failure?.message || '';
        stop.addEventListener('click', () => void stopRun(run));
        row.append(stop, error);
        if (failure?.requiresForce) {
          const force = element('button', 'Принудительно остановить');
          force.type = 'button';
          force.disabled = batchPending || pending.has(run.id);
          force.addEventListener('click', () => void stopRun(run, true));
          row.append(force);
        }
      }
      card.append(row);
    }
    projects.append(card);
  }
}

async function update() {
  if (loading) return;
  loading = true;
  refresh.disabled = true;
  try {
    const response = await fetch('/api/runs', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    groups = await response.json();
    render(groups);
    const discovery = response.headers.get('x-discovery-status');
    const message = groups.length ? `Обновлено в ${new Date().toLocaleTimeString('ru-RU')}` : 'Запуски не найдены.';
    status.textContent = discovery === 'unavailable' ? `${message} Поиск Windows недоступен.` : message;
  } catch {
    status.textContent = 'Не удалось обновить список. Повторим через 5 секунд.';
  } finally {
    loading = false;
    refresh.disabled = false;
  }
}

refresh.addEventListener('click', update);
stopSelected.addEventListener('click', () => void stopSelection());
void update();
setInterval(update, 5000);
