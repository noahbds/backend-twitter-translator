import fetch from 'node-fetch';
import { translate as googleTranslate } from 'google-translate-api-x';
import { translate as bingTranslate } from 'bing-translate-api';

// --- DeepL Provider ---
export class DeepLProvider {
  constructor(apiKey) {
    this.name = "DeepL";
    this.apiKey = apiKey;
    this.isAvailable =!!apiKey;
  }

  async translate(texts, targetLang) {
    if (!this.isAvailable) throw new Error("DeepL Unavailable");

    // DeepL expects 'text' parameter to be repeated for batching
    const params = new URLSearchParams();
    texts.forEach(t => params.append("text", t));
    params.append("target_lang", targetLang.toUpperCase());

    const response = await fetch("https://api-free.deepl.com/v2/translate", {
      method: "POST",
      headers: {
        "Authorization": `DeepL-Auth-Key ${this.apiKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params,
    });

    // CRITICAL: Handle Quota Exceeded
    if (response.status === 456) {
      console.warn("⚠️ DeepL Quota Exceeded (HTTP 456). Switching to fallback.");
      this.isAvailable = false;
      throw new Error("QUOTA_EXCEEDED");
    }

    if (!response.ok) {
      throw new Error(`DeepL API Error: ${response.status}`);
    }

    const data = await response.json();
    return data.translations.map((t, i) => ({
      original: texts[i],
      translated: t.text,
      provider: this.name,
      fromLang: t.detected_source_language
    }));
  }
}

// --- Google Provider (Fallback 1) ---
export class GoogleProvider {
  constructor() {
    this.name = "Google";
    this.isAvailable = true;
  }

  async translate(texts, targetLang) {
    // google-translate-api-x supports array input directly [3]
    try {
      const res = await googleTranslate(texts, { to: targetLang, autoCorrect: true });
      const results = Array.isArray(res)? res : [res];

      return results.map((r, i) => ({
        original: texts[i],
        translated: r.text,
        provider: this.name,
        fromLang: r.from?.language?.iso
      }));
    } catch (error) {
      console.error("Google Translate Error:", error.message);
      throw error;
    }
  }
}

// --- Bing Provider (Fallback 2) ---
export class BingProvider {
  constructor() {
    this.name = "Bing";
    this.isAvailable = true;
  }

  async translate(texts, targetLang) {
    // Bing wrapper often prefers single strings, so we map the array using Promise.all
    // Note: This might hit rate limits faster, but it's a tertiary fallback.
    const promises = texts.map(async (text) => {
      try {
        const res = await bingTranslate(text, null, targetLang);
        return {
          original: text,
          translated: res.translation,
          provider: this.name,
          fromLang: res.language.from
        };
      } catch (e) {
        return null;
      }
    });

    const results = await Promise.all(promises);
    const validResults = results.filter(r => r!== null);
    
    if (validResults.length === 0 && texts.length > 0) throw new Error("Bing All Failed");
    return validResults;
  }
}