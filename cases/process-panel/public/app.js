const projects = document.querySelector('#projects');
const status = document.querySelector('#status');
const refresh = document.querySelector('#refresh');
let loading = false;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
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
      if (run.status !== 'stopped' && group.path && run.source === 'windows') {
        const stop = element('button', 'Остановить');
        stop.type = 'button';
        const error = element('span');
        error.setAttribute('role', 'alert');
        stop.addEventListener('click', async () => {
          stop.disabled = true;
          try {
            const response = await fetch(`/api/runs/${encodeURIComponent(run.id)}/stop`, { method: 'POST' });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error);
            await update();
          } catch (failure) {
            error.textContent = failure.message || 'Не удалось остановить запуск';
          } finally { stop.disabled = false; }
        });
        row.append(stop, error);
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
    const groups = await response.json();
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
