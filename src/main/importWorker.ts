// Процесс-потребитель: разбор документов выполняется ЗДЕСЬ (в utilityProcess),
// а не в главном процессе — чтобы память/CPU уходили в изолированный worker,
// который можно убить по таймауту. Это закрывает zip-бомбы и патологические
// PDF: тупой парсинг не может уронить само приложение.
import fs from 'node:fs';
import path from 'node:path';
import mammoth from 'mammoth';
import JSZip from 'jszip';

const MAX_TEXT_LENGTH = 200_000;
// DOCX — это ZIP: лимитируем СУММАРНЫЙ несжатый размер распаковки (25 МБ сжатого
// файла могут разворачиваться в десятки МБ XML с алгоритмическим сжатием).
const MAX_UNCOMPRESSED_BYTES = 96 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 20_000;
// PDF: лимит страниц, чтобы битый/гигантский документ не жёг CPU бесконечно.
const MAX_PDF_PAGES = 1000;

type ImportResult = { ok: true; text: string } | { ok: false; error: string };

// ---------------------------------------------------------------------------
async function extractDocument(filePath: string): Promise<string> {
  const ext = path.extname(filePath).toLowerCase();

  switch (ext) {
    case '.docx': {
      const buffer = fs.readFileSync(filePath);
      await assertZipSafe(buffer);
      const result = await mammoth.extractRawText({ buffer });
      return result.value ?? '';
    }
    case '.pdf': {
      const buffer = fs.readFileSync(filePath);
      if (buffer.length === 0) {
        throw new Error('PDF файл пуст');
      }
      // Проверка сигнатуры PDF (%PDF-)
      if (buffer.length < 5 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
        throw new Error('Файл не является корректным PDF');
      }
      const { PDFParse } = await import('pdf-parse');
      if (typeof PDFParse !== 'function') {
        throw new Error('Модуль PDF недоступен');
      }
      const parser = new PDFParse({ data: buffer });
      try {
        const info = await parser.getInfo().catch((err) => {
          throw new Error(
            `Не удалось прочитать метаданные PDF: ${err instanceof Error ? err.message : 'неизвестная ошибка'}`,
          );
        });
        const pages = info?.total ?? 0;
        if (pages === 0) {
          throw new Error('PDF не содержит страниц');
        }
        if (pages > MAX_PDF_PAGES) {
          throw new Error(`PDF слишком большой (${pages} страниц, лимит ${MAX_PDF_PAGES})`);
        }
        const data = await parser.getText().catch((err) => {
          throw new Error(
            `Не удалось извлечь текст из PDF: ${err instanceof Error ? err.message : 'неизвестная ошибка'}`,
          );
        });
        const text = data?.text ?? '';
        if (!text.trim()) {
          throw new Error(
            'PDF не содержит извлекаемого текста (возможно, это сканированный документ)',
          );
        }
        return text;
      } finally {
        await parser.destroy().catch(() => {});
      }
    }
    case '.rtf': {
      return rtfToText(fs.readFileSync(filePath, 'utf8'));
    }
    default: {
      // TXT/MD/SRT: читаем как UTF-8, при искажении пробуем Windows-1251/CP866
      const buffer = fs.readFileSync(filePath);
      let text = buffer.toString('utf8');
      if (text.includes('\uFFFD')) {
        const win1251 = decodeWindows1251(buffer);
        text = win1251.includes('\uFFFD') ? text : win1251;
      }
      return text;
    }
  }
}

// Pre-flight самозучка ZIP: сумма несжатых размеров записей и лимит кол-ва
// записей — до того, как mammoth начнёт распаковывать весь архив.
async function assertZipSafe(buffer: Buffer): Promise<void> {
  const zip = await JSZip.loadAsync(buffer);
  const files = zip.files;
  const names = Object.keys(files);
  if (names.length > MAX_ZIP_ENTRIES) {
    throw new Error(`В файле слишком много записей (${names.length})`);
  }
  let total = 0;
  for (const name of names) {
    // _data.uncompressedSize — несжатый размер записи (jszip хранит его в
    // приватном поле; это стабильный способ проверить распаковку до парсинга)
    const entry = files[name] as unknown as { _data?: { uncompressedSize?: number } } | null;
    const size = entry?._data?.uncompressedSize ?? 0;
    if (size > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('В файле найдена слишком большая запись');
    }
    total += size;
    if (total > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('Файл слишком большой после распаковки');
    }
  }
}

// RTF → текст: снимаем управляющие группы и коды (достаточно для сценариев Word)
function rtfToText(rtf: string): string {
  return rtf
    .replace(/{\\fonttbl[^}]*}/g, '')
    .replace(/{\\colortbl[^}]*}/g, '')
    .replace(/{\\stylesheet[^}]*}/g, '')
    .replace(/{\\info[^}]*}/g, '')
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\u(-?\d+)\s?/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-z]+-?\d* ?/g, '')
    .replace(/[{}\\*]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Декодирование Windows-1251 для старых TXT (важно для русских сценариев).
const win1251Decoder = new TextDecoder('windows-1251');

function decodeWindows1251(buf: Buffer): string {
  return win1251Decoder.decode(buf);
}

// ---------------------------------------------------------------------------
const port = process.parentPort;
if (!port) {
  console.error('importWorker: parentPort не доступен');
  process.exit(1);
}

port.on('message', (e) => {
  // В utilityProcess главный шлёт данные напрямую; форма обёртки (MessageEvent c
  // .data) зависит от версии Electron — разруливаем оба варианта.
  const payload =
    e && typeof e === 'object' && 'data' in (e as { data?: unknown })
      ? (e as { data?: unknown }).data
      : e;
  const { id, filePath } = (payload ?? {}) as { id?: number; filePath?: string };
  void (async (): Promise<void> => {
    let result: ImportResult;
    try {
      if (!filePath) throw new Error('Файл не найден');
      if (!fs.existsSync(filePath)) throw new Error('Файл не найден');
      const raw = await extractDocument(filePath);
      const text = raw.slice(0, MAX_TEXT_LENGTH);
      result =
        text.trim().length > 0 ? { ok: true, text } : { ok: false, error: 'В файле нет текста' };
    } catch (err) {
      const message =
        err instanceof Error && err.message ? err.message : 'Не удалось разобрать файл';
      result = { ok: false, error: message };
    }
    port.postMessage({ id, result });
  })();
});
