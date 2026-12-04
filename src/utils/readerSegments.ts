// Turns an article into short pieces to read aloud. Shared by the browser reader
// and the /api/tts route, so both sides agree on what segment N says. Pure
// string handling (no DOM) so it also runs on the server.

export interface ReaderSegment {
  text: string;
  /** Which on-page block this piece belongs to: 'title', 'summary' or 'p{index}'. */
  block: string;
}

export interface ReadableArticle {
  title: string;
  summary: string;
  content: string;
}

/** Browser voices: Chrome cuts long utterances off after ~15s, so keep them short. */
export const DEVICE_SEGMENT_LENGTH = 220;
/** Google voice: Google's free speech service rejects text much past ~250 characters. */
export const CLOUD_SEGMENT_LENGTH = 200;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const toPlainText = (raw: string): string =>
  raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
      if (code[0] === '#') {
        const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
      }
      return ENTITIES[code.toLowerCase()] ?? m;
    })
    .replace(/^\s*[+*\-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

// Split on sentence ends, then on commas/spaces for any sentence still too long.
const splitForSpeech = (text: string, maxLength: number): string[] => {
  const sentences = text.match(/[^.!?…;]+[.!?…;]*\s*/g) || [text];
  const pieces: string[] = [];
  let current = '';
  const push = (s: string) => {
    if ((current + s).length > maxLength && current) {
      pieces.push(current);
      current = '';
    }
    current += s;
  };
  for (const sentence of sentences) {
    if (sentence.length <= maxLength) {
      push(sentence);
      continue;
    }
    for (const part of sentence.match(/[^,]+,?/g) || [sentence]) {
      if (part.length <= maxLength) push(part + ' ');
      else for (const word of part.split(/\s+/)) push(word + ' ');
    }
  }
  pieces.push(current);
  return pieces.map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => /[\p{L}\p{N}]/u.test(p));
};

const normalizeForCompare = (text: string) =>
  toPlainText(text)
    .replace(/[“”"'‘’]/g, '')
    .toLowerCase()
    .trim();

const IMAGE_LINE = /^\s*!\[[^\]]*\]\([^)\s]+\)\s*$/;

/**
 * Splits article content into paragraphs on blank lines. An image line written right
 * against text (only a single line break between them) becomes its own paragraph, so it
 * renders as an image instead of showing the raw ![](url) markup.
 */
export const splitArticleParagraphs = (content: string): string[] =>
  (content || '').split('\n\n').flatMap((paragraph) => {
    if (paragraph.trimStart().startsWith('```')) return [paragraph];
    const lines = paragraph.split('\n');
    if (lines.length < 2 || !lines.some((line) => IMAGE_LINE.test(line))) return [paragraph];
    const out: string[] = [];
    let buffer: string[] = [];
    const flush = () => {
      if (buffer.some((line) => line.trim())) out.push(buffer.join('\n'));
      buffer = [];
    };
    for (const line of lines) {
      if (IMAGE_LINE.test(line)) {
        flush();
        out.push(line.trim());
      } else buffer.push(line);
    }
    flush();
    return out;
  });

/**
 * Many posts paste their summary in again as a body paragraph (usually the first),
 * so showing the summary box too would print — and read aloud — the same text twice.
 */
export const isSummaryRepeatedInBody = (article: ReadableArticle): boolean => {
  const summary = normalizeForCompare(article.summary || '');
  if (summary.length < 20) return false;
  return splitArticleParagraphs(article.content)
    .some((paragraph) => normalizeForCompare(paragraph).startsWith(summary));
};

/** Title, summary and body paragraphs (no images or code), split into readable pieces. */
export const buildReaderSegments = (article: ReadableArticle, maxLength: number): ReaderSegment[] => {
  const blocks: { block: string; text: string }[] = [
    { block: 'title', text: article.title || '' },
  ];
  if (!isSummaryRepeatedInBody(article)) blocks.push({ block: 'summary', text: article.summary || '' });
  splitArticleParagraphs(article.content).forEach((paragraph, index) => {
    const trimmed = paragraph.trim();
    if (!trimmed || trimmed.startsWith('```') || /^!\[[^\]]*\]\([^)]*\)$/.test(trimmed)) return;
    let text = trimmed;
    if (text.startsWith('### ')) text = text.slice(4);
    // List items each become their own sentence.
    else if (/^([*\-]|\d+\.)\s+/.test(text))
      text = text
        .split('\n')
        .map((line) => line.replace(/^([*\-]|\d+\.)\s+/, '').replace(/[.!?…;:]?\s*$/, '.'))
        .join(' ');
    blocks.push({ block: `p${index}`, text });
  });
  return blocks.flatMap(({ block, text }) => splitForSpeech(toPlainText(text), maxLength).map((t) => ({ block, text: t })));
};

/** Short stable fingerprint of a segment's text, so a cached recording always matches what's highlighted. */
export const segmentHash = (text: string): string => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

/** Voices voiced on the server (Google's free Vietnamese voice). */
export const CLOUD_VOICES = [{ id: 'google', label: 'Giọng Google' }] as const;
export type CloudVoiceId = (typeof CLOUD_VOICES)[number]['id'];
