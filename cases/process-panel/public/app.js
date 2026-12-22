const projects = document.querySelector('#projects');
const status = document.querySelector('#status');
const refresh = document.querySelector('#refresh');
let loading = false;
let groups = [];
const failures = new Map();
const pending = new Set();

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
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
        const failure = failures.get(run.id);
        const stop = element('button', 'Остановить');
        stop.type = 'button';
        stop.disabled = pending.has(run.id);
        const error = element('span');
        error.setAttribute('role', 'alert');
        error.textContent = failure?.message || '';
        stop.addEventListener('click', () => void stopRun(run));
        row.append(stop, error);
        if (failure?.requiresForce) {
          const force = element('button', 'Принудительно остановить');
          force.type = 'button';
          force.disabled = pending.has(run.id);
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
void update();
setInterval(update, 5000);
