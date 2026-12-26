// Средняя скорость на всей дистанции, включая подвод первой и уход последней строки.
export function scrollSpeed(distance: number, words: number, wpm: number): number {
  return words > 0 ? (distance * wpm) / (60 * words) : 0;
}

export function formatRemaining(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds - 1e-9));
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}
