const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidStudentIdFormat(id: string): boolean {
  return VALID_ID_REGEX.test(id.trim());
}

export function stripInvisibleDirectionChars(text: string): string {
  return text.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
}
