// types.ts
export interface TranslationResult {
  original: string;
  translated: string;
  provider: string; // e.g., "DeepL", "Google"
  fromLang?: string;
}

export interface ITranslationProvider {
  name: string;
  isAvailable: boolean;
  translate(texts: string[], targetLang: string): Promise<TranslationResult[]>;
}
