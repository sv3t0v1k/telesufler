import { actions, type Action } from '../lib/controls';
import type { useControls } from '../lib/useControls';

export function ControllerPanel({ controls: c }: { controls: ReturnType<typeof useControls> }) {
  return (
    <div className="stack">
      <section className="section">
        <h2>Педаль и пульт</h2>
        <p>
          Пробел или Page Down — пуск и пауза. Page Up или R — смена направления. Стрелки ← и →
          перемещают на 5 секунд, ↑ и ↓ меняют темп.
        </p>
        <p>
          Во время чтения вращайте колесо над превью для изменения темпа. На паузе колесо
          перематывает текст.
        </p>
        <button className="btn" onClick={() => void c.connect()}>
          {c.connected ? 'Отключить MIDI' : 'Подключить MIDI'}
        </button>
        {c.connected && (
          <>
            <label className="field">
              Вход MIDI
              <select value={c.portId} onChange={(e) => c.setPortId(e.target.value)}>
                {!c.port && <option value="">Нет подключённого входа</option>}
                {c.ports.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name || p.id}
                  </option>
                ))}
              </select>
            </label>
            <p>{c.last || 'Ожидание сигнала Note On или Control Change'}</p>
          </>
        )}
      </section>
      <section className="section">
        <h2>Назначения</h2>
        <label className="field">
          Действие
          <select
            disabled={!!c.learn}
            value={c.action}
            onChange={(e) => c.setAction(e.target.value as Action)}
          >
            {Object.entries(actions).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {c.learn ? (
          <button className="btn primary" onClick={() => c.setLearn(null)}>
            {c.learn === 'key' ? 'Нажмите клавишу' : 'Подайте сигнал MIDI'} · Esc отменяет
          </button>
        ) : (
          <>
            <button
              className="btn"
              disabled={c.action === 'tempo'}
              onClick={() => c.setLearn('key')}
            >
              Назначить клавишу
            </button>
            <button
              className="btn"
              disabled={!c.connected || !c.port}
              onClick={() => c.setLearn('midi')}
            >
              Назначить MIDI
            </button>
          </>
        )}
        {c.error && <p role="alert">{c.error}</p>}
        {Object.entries(c.bindings).map(([input, action]) => (
          <div key={input} className="mapping">
            <strong>{input}</strong>
            <span>{actions[action]}</span>
            <button
              aria-label={'Удалить назначение ' + input}
              className="btn ghost"
              onClick={() => {
                const next = { ...c.bindings };
                delete next[input];
                c.save(next);
              }}
            >
              ×
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
