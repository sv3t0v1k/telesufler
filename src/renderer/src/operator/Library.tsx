import { useEffect, useRef, useState } from 'react';
import { type AppSettings } from '@shared/types';
import { sanitizeSettings } from '@shared/validate';

interface Item {
  id: string;
  name: string;
}
interface Script extends Item {
  text: string;
}
interface Playlist extends Item {
  scripts: Script[];
}
interface Profile extends Item {
  settings: AppSettings;
}
export interface Cue extends Item {
  color: string;
  fraction: number;
  anchor?: number;
}
interface Studio {
  playlists: Playlist[];
  selected: string;
  active: string;
  profiles: Profile[];
  notes: { text: string; cues: Cue[] }[];
}
const empty: Studio = { playlists: [], selected: '', active: '', profiles: [], notes: [] };
const id = () => crypto.randomUUID();
const colors = {
  Голубой: '#72cbff',
  Красный: '#ff7979',
  Жёлтый: '#ffcb65',
  Зелёный: '#63d6a0',
  Сиреневый: '#c8a4ff',
};

// Библиотека принадлежит оператору. Она не пересылается в окно ведущего с каждым кадром.
export function useLibrary() {
  const [data, setData] = useState<Studio>(empty);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const db = useRef<IDBDatabase | null>(null);
  useEffect(() => {
    let active = true;
    const fail = () =>
      setError('Библиотека недоступна. Проверьте свободное место и перезапустите приложение.');
    const req = indexedDB.open('telesufler-studio', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('library');
    req.onerror = fail;
    req.onsuccess = () => {
      if (!active) {
        req.result.close();
        return;
      }
      db.current = req.result;
      const get = req.result.transaction('library').objectStore('library').get('studio');
      get.onerror = fail;
      get.onsuccess = () => {
        if (!active) return;
        const stored = get.result;
        if (stored && ![stored.playlists, stored.profiles, stored.notes].every(Array.isArray))
          return fail();
        setData(stored ?? empty);
        setReady(true);
      };
    };
    return () => {
      active = false;
      db.current?.close();
      db.current = null;
    };
  }, []);
  const save = (patch: Partial<Studio>) => {
    if (!db.current || !ready) return;
    const next = { ...data, ...patch };
    const fail = () =>
      setError('Изменения не сохранены. Проверьте свободное место и повторите операцию.');
    try {
      const tx = db.current.transaction('library', 'readwrite');
      tx.onabort = fail;
      tx.oncomplete = () => setError('');
      tx.objectStore('library').put(next, 'studio');
      setData(next);
    } catch {
      fail();
    }
  };
  return { data, save, ready, error };
}
type Library = ReturnType<typeof useLibrary>;

export function PlaylistPanel({
  library,
  draft,
  liveText,
  locked,
  open,
}: {
  library: Library;
  draft: string;
  liveText: string;
  locked: boolean;
  open: (text: string) => void;
}) {
  const { data, save, ready } = library;
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const list = data.playlists.find((l) => l.id === data.selected);
  const scripts = list?.scripts ?? [];
  const index = scripts.findIndex((s) => s.id === data.active && s.text === liveText);
  const change = (next: Script[]) =>
    save({ playlists: data.playlists.map((l) => (l === list ? { ...l, scripts: next } : l)) });
  const select = (script: Script) => {
    if (locked || !script) return;
    if (
      draft !== liveText &&
      draft !== script.text &&
      !data.playlists.some((l) => l.scripts.some((s) => s.text === draft)) &&
      !window.confirm('Заменить несохранённый черновик выбранным сценарием?')
    )
      return;
    save({ active: script.id });
    open(script.text);
  };
  const move = (i: number, delta: number) => {
    const next = scripts.slice();
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    change(next);
  };
  return (
    <div className="stack">
      <section className="section">
        <h2>Плейлисты</h2>
        <div className="row">
          <input
            className="entry"
            maxLength={70}
            placeholder="Новый плейлист"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            className="btn"
            disabled={!ready || !name.trim()}
            onClick={() => {
              const item = { id: id(), name: name.trim(), scripts: [] };
              save({ selected: item.id, playlists: [...data.playlists, item] });
              setName('');
            }}
          >
            Создать
          </button>
        </div>
        {list ? (
          <>
            <label className="field">
              Текущий плейлист
              <select value={list.id} onChange={(e) => save({ selected: e.target.value })}>
                {data.playlists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="row">
              <input
                className="entry"
                maxLength={90}
                placeholder="Название сценария"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <button
                className="btn primary"
                disabled={!draft.trim()}
                onClick={() => {
                  change([
                    ...scripts,
                    {
                      id: id(),
                      name: title.trim() || draft.trim().split('\n')[0].slice(0, 55),
                      text: draft,
                    },
                  ]);
                  setTitle('');
                }}
              >
                Добавить черновик
              </button>
            </div>
          </>
        ) : (
          <p>Создайте плейлист и добавьте в него текст из редактора.</p>
        )}
      </section>
      {list && (
        <section className="section">
          <h2>Порядок показа · {scripts.length}</h2>
          <p>
            Выбор сценария заменяет текст в редакторе и на экране. Запускать чтение нужно отдельно.
          </p>
          <div className="row">
            <button
              className="btn"
              disabled={locked || index <= 0}
              onClick={() => select(scripts[index - 1])}
            >
              Предыдущий
            </button>
            <button
              className="btn"
              disabled={locked || index + 1 >= scripts.length}
              onClick={() => select(scripts[index + 1])}
            >
              Следующий
            </button>
          </div>
          {scripts.map((s, i) => (
            <div className="record" key={s.id} data-current={i === index}>
              <button
                className="record-title"
                disabled={locked}
                aria-label={'Открыть · ' + s.name}
                onClick={() => select(s)}
              >
                <span className="script-name">{s.name}</span>
                <small>
                  {i + 1} / {scripts.length} · {s.text.trim().split(/\s+/).length} слов
                </small>
              </button>
              <button
                className="btn"
                disabled={!i}
                aria-label={'Выше · ' + s.name}
                onClick={() => move(i, -1)}
              >
                ↑
              </button>
              <button
                className="btn"
                disabled={i === scripts.length - 1}
                aria-label={'Ниже · ' + s.name}
                onClick={() => move(i, 1)}
              >
                ↓
              </button>
              <button
                className="btn"
                aria-label={'Удалить · ' + s.name}
                onClick={() => {
                  if (window.confirm('Удалить «' + s.name + '» из плейлиста?'))
                    change(scripts.filter((v) => v !== s));
                }}
              >
                ×
              </button>
            </div>
          ))}
          <button
            className="btn ghost"
            onClick={() => {
              if (window.confirm('Удалить плейлист «' + list.name + '» со всеми сценариями?')) {
                const playlists = data.playlists.filter((l) => l !== list);
                save({ playlists, selected: playlists[0]?.id ?? '' });
              }
            }}
          >
            Удалить плейлист
          </button>
        </section>
      )}
    </div>
  );
}

export function Profiles({
  library,
  settings,
  apply,
  busy,
}: {
  library: Library;
  settings: AppSettings;
  apply: (s: AppSettings) => void;
  busy: boolean;
}) {
  const [name, setName] = useState('');
  const { data, save, ready } = library;
  return (
    <section className="section">
      <h2>Профили ведущих</h2>
      <div className="row">
        <input
          className="entry"
          value={name}
          maxLength={60}
          placeholder="Имя ведущего"
          onChange={(e) => setName(e.target.value)}
        />
        <button
          className="btn"
          disabled={!ready || !name.trim()}
          onClick={() => {
            const old = data.profiles.find((p) => p.name === name.trim());
            if (old && !window.confirm('Обновить настройки профиля «' + old.name + '»?')) return;
            const profile = { id: old?.id ?? id(), name: name.trim(), settings };
            save({ profiles: [...data.profiles.filter((p) => p !== old), profile] });
            setName('');
          }}
        >
          Сохранить профиль
        </button>
      </div>
      {data.profiles.map((p) => (
        <div key={p.id} className="record">
          <button
            className="record-title"
            aria-label={'Выбрать · ' + p.name}
            disabled={busy}
            onClick={() => apply(sanitizeSettings(p.settings, settings))}
          >
            {p.name}
            <small>
              {p.settings.wpm} слов/мин · {p.settings.fontSize} px
            </small>
          </button>
          <button
            className="btn"
            aria-label={'Удалить профиль · ' + p.name}
            onClick={() => {
              if (window.confirm('Удалить профиль «' + p.name + '»?'))
                save({ profiles: data.profiles.filter((v) => v !== p) });
            }}
          >
            ×
          </button>
        </div>
      ))}
    </section>
  );
}

export type Pin = Cue & { px: number };
export function Notes({
  library,
  text,
  pins,
  seek,
  location,
}: {
  library: Library;
  text: string;
  pins: Pin[];
  seek: (px: number) => void;
  location: () => Pick<Cue, 'fraction' | 'anchor'>;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(colors.Голубой);
  const { data, save, ready } = library;
  const cues = data.notes.find((n) => n.text === text)?.cues ?? [];
  const update = (items: Cue[]) => {
    const notes = data.notes.filter((n) => n.text !== text);
    if (items.length) notes.push({ text, cues: items });
    save({ notes });
  };
  return (
    <section className="section">
      <h2>Метки оператора</h2>
      <div className="row">
        <input
          className="entry"
          placeholder="Пометка оператора"
          value={name}
          maxLength={140}
          onChange={(e) => setName(e.target.value)}
        />
        <select
          className="entry palette"
          aria-label="Цвет маркера"
          style={{ color }}
          value={color}
          onChange={(e) => setColor(e.target.value)}
        >
          {Object.entries(colors).map(([label, v]) => (
            <option value={v} key={v}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <button
        className="btn"
        disabled={!ready || !text.trim()}
        onClick={() => {
          update([
            ...cues,
            { id: id(), name: name.trim() || 'Метка ' + (cues.length + 1), color, ...location() },
          ]);
          setName('');
        }}
      >
        Поставить маркер
      </button>
      <p>Привязаны к версии на экране. Ведущий их не видит.</p>
      {pins.map((pin) => (
        <div className="record" key={pin.id}>
          <button
            className="record-title"
            style={{ color: pin.color }}
            onClick={() => seek(pin.px)}
          >
            {pin.name}
          </button>
          <button
            className="btn"
            aria-label={'Удалить метку · ' + pin.name}
            onClick={() => update(cues.filter((v) => v.id !== pin.id))}
          >
            ×
          </button>
        </div>
      ))}
    </section>
  );
}
