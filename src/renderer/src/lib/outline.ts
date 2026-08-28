export interface OutlineHeading {
  level: number;
  text: string;
  charOffset: number;
}

/**
 * Парсит MD-заголовки из текста.
 * Поддерживает стиль ATX (# Heading) — от 1 до 6 решёток.
 */
export function parseHeadings(text: string): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  const lines = text.split('\n');
  let charOffset = 0;

  for (const line of lines) {
    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (match) {
      headings.push({
        level: match[1].length,
        text: match[2].trim(),
        charOffset,
      });
    }
    charOffset += line.length + 1; // +1 for \n
  }

  return headings;
}

/**
 * Находит ближайший заголовок к указанному charOffset.
 * Возвращает индекс заголовка в массиве.
 */
export function findHeadingAtOffset(headings: OutlineHeading[], offset: number): number {
  if (headings.length === 0) return -1;
  let result = 0;
  for (let i = 0; i < headings.length; i++) {
    if (headings[i].charOffset <= offset) {
      result = i;
    } else {
      break;
    }
  }
  return result;
}
