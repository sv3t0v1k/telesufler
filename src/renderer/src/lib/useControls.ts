import { useCallback, useEffect, useRef, useState } from 'react';
import { actions, midiSignal, shortcuts, wheelSteps, type Action } from './controls';

const key = 'telesufler:bindings:v1';
type Bindings = Record<string, Action>;
function readBindings(): Bindings {
  try {
    const source = JSON.parse(localStorage.getItem(key) ?? '{}');
    return Object.fromEntries(
      Object.entries(source).filter(([, v]) => typeof v === 'string' && Object.hasOwn(actions, v)),
    ) as Bindings;
  } catch {
    return {};
  }
}

export function useControls(run: (action: Action, amount?: number) => void, screen = false) {
  const [bindings, setBindings] = useState(readBindings);
  const [learn, setLearn] = useState<'key' | 'midi' | null>(null);
  const [action, setAction] = useState<Action>('play');
  const [error, setError] = useState('');
  const handler = useRef(run);
  handler.current = run;
  const current = useRef({ bindings, learn, action });
  current.current = { bindings, learn, action };
  const save = useCallback((next: Bindings) => {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      current.current = { ...current.current, bindings: next, learn: null };
      setBindings(next);
      setError('');
    } catch {
      setError('Не удалось сохранить назначения');
    }
    setLearn(null);
  }, []);
  const bind = useCallback(
    (id: string) => save({ ...current.current.bindings, [id]: current.current.action }),
    [save],
  );

  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === key) setBindings(readBindings());
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const config = current.current;
      if (config.learn) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.code === 'Escape') setLearn(null);
        else if (config.learn === 'key' && !e.repeat && e.code && !e.code.startsWith('Shift'))
          bind(e.code);
        return;
      }
      if (
        (e.target as HTMLElement)?.closest?.(
          'textarea,input:not([type=range]),select,[contenteditable=true]',
        )
      )
        return;
      const command = config.bindings[e.code] ?? shortcuts[e.code];
      if (!command) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat || command === 'faster' || command === 'slower') handler.current(command);
    };
    let remainder = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || !e.deltaY) return;
      if (
        !screen &&
        !(e.target as HTMLElement).closest('.tempo, .preview-zone[data-playing=true] .preview')
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      const result = wheelSteps(
        remainder,
        e.deltaY * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 120 : 1),
      );
      remainder = result.remainder;
      if (result.steps)
        handler.current(result.steps > 0 ? 'faster' : 'slower', Math.abs(result.steps));
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('wheel', onWheel, true);
      window.removeEventListener('storage', sync);
    };
  }, [screen, bind]);

  const [access, setAccess] = useState<MIDIAccess | null>(null);
  const [ports, setPorts] = useState<MIDIInput[]>([]);
  const [portId, setPortId] = useState('');
  const [last, setLast] = useState('');
  const connect = async () => {
    setError('');
    if (access) {
      setAccess(null);
      setLearn(null);
      setLast('');
      return;
    }
    try {
      setAccess(await navigator.requestMIDIAccess({ sysex: false }));
    } catch {
      setError('MIDI недоступен. Проверьте подключение и разрешения системы.');
    }
  };
  useEffect(() => {
    if (!access) return;
    const sync = () => {
      const next: MIDIInput[] = [];
      access.inputs.forEach((p) => {
        if (p.state === 'connected') next.push(p);
      });
      setPorts(next);
      setPortId((id) => id || next[0]?.id || '');
    };
    sync();
    access.onstatechange = sync;
    return () => {
      access.onstatechange = null;
    };
  }, [access]);
  const port = ports.find((p) => p.id === portId);
  useEffect(() => {
    if (!access || !port) return;
    const held = new Set<string>();
    port.onmidimessage = (e) => {
      const signal = e.data && midiSignal(e.data);
      if (!signal) return;
      const { id, value } = signal;
      setLast(id + ' · ' + value);
      const config = current.current;
      const mapped = config.bindings[id];
      if (id.startsWith('CC') && (config.learn ? config.action : mapped) !== 'tempo') {
        if (value < 64) {
          held.delete(id);
          return;
        }
        if (held.has(id)) return;
        held.add(id);
      }
      if (config.learn === 'midi') {
        if (config.action !== 'tempo' || id.startsWith('CC')) bind(id);
      } else if (!config.learn && mapped) handler.current(mapped, mapped === 'tempo' ? value : 1);
    };
    return () => {
      port.onmidimessage = null;
      void port.close?.();
    };
  }, [access, port, bind]);
  return {
    bindings,
    save,
    learn,
    setLearn,
    action,
    setAction,
    error,
    connect,
    connected: !!access,
    ports,
    portId,
    setPortId,
    port,
    last,
  };
}
