import { MAX_WPM, type PrompterState } from '../../../shared/types';

export const actions = {
  play: 'Пуск / пауза',
  reverse: 'Обратный ход',
  stop: 'Стоп и в начало',
  faster: 'Ускорить',
  slower: 'Замедлить',
  back: 'Назад на 5 с',
  ahead: 'Вперёд на 5 с',
  end: 'В конец',
  tempo: 'Скорость от 1 до 400 (CC)',
};
export type Action = keyof typeof actions;
export const shortcuts: Record<string, Action> = {
  Space: 'play',
  PageDown: 'play',
  PageUp: 'reverse',
  KeyR: 'reverse',
  ArrowUp: 'faster',
  ArrowDown: 'slower',
  Home: 'stop',
  End: 'end',
  ArrowLeft: 'back',
  ArrowRight: 'ahead',
};

export function midiSignal(data: Uint8Array) {
  const [status, key, value] = data;
  if (data.length !== 3 || key > 127 || value > 127) return null;
  const type = status >> 4;
  if (type !== 11 && (type !== 9 || !value)) return null;
  return { id: (type === 9 ? 'Note ' : 'CC ') + key + ' · ' + ((status & 15) + 1), value };
}

export function wheelSteps(remainder: number, delta: number) {
  const sum = remainder - delta;
  return { steps: Math.max(-10, Math.min(10, Math.trunc(sum / 20))), remainder: sum % 20 };
}

export function controlPatch(
  action: Exclude<Action, 'play'>,
  state: PrompterState,
  pos: number,
  max: number,
  speed: number,
  amount = 1,
): Partial<PrompterState> {
  const settings = state.settings;
  switch (action) {
    case 'reverse':
      return { reverse: !state.reverse };
    case 'stop':
      return { scrollPx: 0, reverse: false, playing: false, countdown: null };
    case 'end':
      return { scrollPx: max, playing: false, countdown: null };
    case 'ahead':
    case 'back':
      return {
        scrollPx: Math.min(max, Math.max(0, pos + (action === 'ahead' ? 1 : -1) * 5 * speed)),
        playing: false,
        countdown: null,
      };
    default: {
      const wpm =
        action === 'tempo'
          ? 1 + Math.round((amount * (MAX_WPM - 1)) / 127)
          : settings.wpm + (action === 'faster' ? amount : -amount);
      return { settings: { ...settings, wpm: Math.max(1, Math.min(MAX_WPM, wpm)) } };
    }
  }
}
