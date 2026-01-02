import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import fs from "fs/promises";
import path from "path";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { LRUCache } from "lru-cache";
import { DeepLProvider, GoogleProvider, BingProvider } from "./providers.js";

dotenv.config();

const app = express();
// FIX: Corrected syntax for PORT assignment
const PORT = process.env.PORT || 3000;

// Security Middleware
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "1mb" })); 

// Rate Limiting [4]
const limiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 300, // Limit each IP to 300 requests per windowMs
});
app.use(limiter);

// Cache Setup: Stores 5000 recent translations to save API quota
const cache = new LRUCache({
  max: 5000,
  ttl: 1000 * 60 * 60 * 24, // 24 hours
});

const CACHE_FILE = path.join(process.cwd(), "translation-cache.json");
const CACHE_PERSIST_DEBOUNCE_MS = 2000;
let persistTimer;

async function loadCacheFromDisk() {
  try {
    const raw = await fs.readFile(CACHE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.dump)) {
      cache.load(parsed.dump);
      console.log(`[Cache] Warmed from disk with ${cache.size} entries`);
    }
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.error(`[Cache] Failed to load persisted cache: ${err.message}`);
    }
  }
}

async function persistCache() {
  const dump = cache.dump();
  const payload = JSON.stringify({ dump }, null, 2);
  const tmpPath = `${CACHE_FILE}.tmp`;

  try {
    await fs.writeFile(tmpPath, payload, "utf8");
    await fs.rename(tmpPath, CACHE_FILE);
    console.log(`[Cache] Persisted ${dump.length} entries to disk`);
  } catch (err) {
    console.error(`[Cache] Failed to persist cache: ${err.message}`);
  }
}

function scheduleCachePersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistCache().catch(err => {
      console.error(`[Cache] Persist debounce failed: ${err.message}`);
    });
  }, CACHE_PERSIST_DEBOUNCE_MS);
}

function setupShutdownHandlers() {
  const shutdown = async () => {
    if (persistTimer) clearTimeout(persistTimer);
    await persistCache();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

loadCacheFromDisk();
setupShutdownHandlers();

// Initialize Providers
const deepl = new DeepLProvider(process.env.DEEPL_API_KEY);
const google = new GoogleProvider();
const bing = new BingProvider();
const providers = [deepl, google, bing];

// Orchestrator Function
async function orchestrateTranslation(texts, targetLang) {
  const results = {};
  const uncachedTexts = [];

  // 1. Check Cache
  for (const text of texts) {
    const cacheKey = `${targetLang}:${text.trim()}`;
    if (cache.has(cacheKey)) {
      results[text] = {
        original: text,
        translated: cache.get(cacheKey),
        provider: "CACHE",
        fromLang: "cached"
      };
    } else {
      uncachedTexts.push(text);
    }
  }

  // Log cache statistics
  const cacheHits = texts.length - uncachedTexts.length;
  if (cacheHits > 0 || uncachedTexts.length > 0) {
    console.log(`[Cache] ${cacheHits}/${texts.length} hits | ${uncachedTexts.length} miss | Size: ${cache.size}/${cache.max} | TTL: 24h`);
  }

  // 2. Fetch Uncached
  if (uncachedTexts.length > 0) {
    let success = false;
    
    // Iterate through providers chain
    for (const provider of providers) {
      if (!provider.isAvailable) continue;

      try {
        console.log(`[Orchestrator] Sending ${uncachedTexts.length} items to ${provider.name}...`);
        const providerResults = await provider.translate(uncachedTexts, targetLang);
        
        // Save to cache and results
        for (const res of providerResults) {
          const cacheKey = `${targetLang}:${res.original.trim()}`;
          cache.set(cacheKey, res.translated);
          results[res.original] = res;
        }
        scheduleCachePersist();
        console.log(`[Cache] Added ${providerResults.length} new entries | New size: ${cache.size}/${cache.max}`);
        success = true;
        break; // Stop loop on success
      } catch (err) {
        console.error(`[Orchestrator] Provider ${provider.name} failed:`, err.message);
        // Loop continues to next provider
      }
    }

    if (!success) {
      uncachedTexts.forEach(t => {
        results[t] = { original: t, error: "All providers failed" };
      });
    }
  }

  // 3. Reassemble order
  return texts.map(t => results[t] || { original: t, error: "Unknown error" });
}

// Endpoint
app.post("/translate", async (req, res) => {
  const { text, targetLang = "EN" } = req.body;

  if (!text) return res.status(400).json({ error: "Missing text" });

  // Normalize input to array for batching
  const inputs = Array.isArray(text)? text : [text];
  
  if (inputs.length === 0) return res.json({ translations: [] });

  try {
    const translations = await orchestrateTranslation(inputs, targetLang);
    res.json({ translations });
  } catch (err) {
    console.error("Server Error:", err);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Translation Backend running on http://localhost:${PORT}`);
  console.log(`   Primary Provider: DeepL (Key present: ${deepl.isAvailable})`);
});