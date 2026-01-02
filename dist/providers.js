// providers.ts
import fetch from 'node-fetch';
import { translate as googleTranslate } from 'google-translate-api-x';
import { translate as bingTranslate } from 'microsoft-translate-api';
export class DeepLProvider {
    constructor(apiKey) {
        this.name = "DeepL";
        this.isAvailable = true;
        this.apiKey = apiKey || '';
        if (!this.apiKey)
            this.isAvailable = false;
    }
    async translate(texts, targetLang) {
        if (!this.isAvailable)
            throw new Error("DeepL Provider Unavailable");
        const url = "https://api-free.deepl.com/v2/translate";
        const params = new URLSearchParams();
        texts.forEach(t => params.append("text", t));
        params.append("target_lang", targetLang.toUpperCase());
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Authorization": `DeepL-Auth-Key ${this.apiKey}`,
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: params,
        });
        if (response.status === 456) {
            this.isAvailable = false;
            throw new Error("DeepL Quota Exceeded");
        }
        if (!response.ok)
            throw new Error(`DeepL API Error: ${response.status} ${response.statusText}`);
        const data = await response.json();
        return data.translations.map((t, i) => ({
            original: texts[i],
            translated: t.text,
            provider: this.name,
            fromLang: t.detected_source_language
        }));
    }
}
export class GoogleProvider {
    constructor(apiKey) {
        this.apiKey = apiKey;
        this.name = "Google";
        this.isAvailable = true;
    }
    async translate(texts, targetLang) {
        try {
            const res = await googleTranslate(texts, { to: targetLang, autoCorrect: true });
            const results = Array.isArray(res) ? res : [res];
            return results.map((r, i) => ({
                original: texts[i],
                translated: r.text,
                provider: this.name,
                fromLang: r.from?.language?.iso
            }));
        }
        catch (error) {
            console.error("Google Translate Error:", error);
            throw error;
        }
    }
}
export class BingProvider {
    constructor(apiKey) {
        this.apiKey = apiKey;
        this.name = "Bing";
        this.isAvailable = true;
    }
    async translate(texts, targetLang) {
        const promises = texts.map(async (text) => {
            try {
                const res = await bingTranslate(text, null, targetLang);
                return {
                    original: text,
                    translated: res.translation,
                    provider: this.name,
                    fromLang: res.language.from
                };
            }
            catch {
                return null;
            }
        });
        const results = await Promise.all(promises);
        const validResults = results.filter((r) => r !== null);
        if (validResults.length === 0 && texts.length > 0)
            throw new Error("Bing All Failed");
        return validResults;
    }
}
