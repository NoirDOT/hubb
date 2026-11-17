/** Shared OpenAlice utilities */

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-');
}

export function safeParse<T = unknown>(
  jsonString: string,
  fallback: T,
): T {
  try {
    return JSON.parse(jsonString) as T;
  } catch {
    return fallback;
  }
}

export const OA_TYPE_PREFIX = 'oa:';
