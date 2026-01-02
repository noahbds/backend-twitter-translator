// server.ts
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import LRUCache from "lru-cache";
import { DeepLProvider, GoogleProvider, BingProvider } from './providers.js';
dotenv.config();
const app = express();
const PORT = process.env.PORT || 3000;
// Security
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "2mb" }));
// Rate limiter
const limiter = rateLimit({
    windowMs: 60000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
});
app.use(limiter);
// Cache
const translationCache = new LRUCache({
    max: 5000,
    ttl: 1000 * 60 * 60 * 24,
});
// Providers
const providers = [
    new DeepLProvider(process.env.DEEPL_API_KEY),
    new GoogleProvider(process.env.GOOGLE_API_KEY),
    new BingProvider(process.env.BING_API_KEY),
];
// Orchestrator
async function getTranslations(texts, targetLang) {
    const results = {};
    const uncachedTexts = [];
    for (const text of texts) {
        const cacheKey = `${targetLang}:${text.trim()}`;
        if (translationCache.has(cacheKey)) {
            results[text] = { original: text, translated: translationCache.get(cacheKey), provider: "Cache" };
        }
        else {
            uncachedTexts.push(text);
        }
    }
    if (uncachedTexts.length > 0) {
        let success = false;
        for (const provider of providers) {
            if (!provider.isAvailable)
                continue;
            try {
                const providerResults = await provider.translate(uncachedTexts, targetLang);
                providerResults.forEach(res => {
                    const cacheKey = `${targetLang}:${res.original.trim()}`;
                    translationCache.set(cacheKey, res.translated);
                    results[res.original] = res;
                });
                success = true;
                break;
            }
            catch {
                console.error(`${provider.name} failed`);
            }
        }
        if (!success)
            throw new Error("All translation providers failed.");
    }
    return texts.map(t => results[t] || { original: t, error: "Translation Failed" });
}
// Endpoint
app.post("/translate", async (req, res) => {
    const { text, targetLang = "EN" } = req.body;
    if (!text)
        return res.status(400).json({ error: "Missing text" });
    const inputs = Array.isArray(text) ? text : [text];
    try {
        const translations = await getTranslations(inputs, targetLang);
        res.json({ translations });
    }
    catch (err) {
        res.status(500).json({ error: "Internal Server Error", details: err.message });
    }
});
app.listen(PORT, () => {
    console.log(`🚀 Translation Proxy running on port ${PORT}`);
});
