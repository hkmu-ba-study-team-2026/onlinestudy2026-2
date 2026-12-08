const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const MODEL_NAME = (process.env.GEMINI_MODEL || "gemini-3.8-flash").trim();

const FEATURE_LABELS = {
    q01_sensory_experience: "The product provides an enjoyable sensory experience.",
    q05_healthy: "The product is healthy.",
    q06_safe_to_consume: "The product is safe to consume.",
    q08_price_justified: "The benefits I receive from the product justify its price.",
    q11_versatile_use: "The product can be used in different meals or recipes.",
    q15_fresh: "The product is fresh.",
    q15_no_exploitation: "The product is produced without exploitation."
};

function resolveMostImportantFeature(preferences = {}) {
    if (!preferences || typeof preferences !== "object") {
        return "Eco-sustainability and product quality";
    }

    if (typeof preferences.mostImportantFeature === "string" && preferences.mostImportantFeature.trim()) {
        return preferences.mostImportantFeature.trim();
    }

    if (typeof preferences.mostImportantFeatureKey === "string" && FEATURE_LABELS[preferences.mostImportantFeatureKey]) {
        return FEATURE_LABELS[preferences.mostImportantFeatureKey];
    }

    if (typeof preferences.selectedFeatureLabel === "string" && preferences.selectedFeatureLabel.trim()) {
        return preferences.selectedFeatureLabel.trim();
    }

    if (typeof preferences.selectedFeatureKey === "string" && FEATURE_LABELS[preferences.selectedFeatureKey]) {
        return FEATURE_LABELS[preferences.selectedFeatureKey];
    }

    // Backward compatibility for legacy ranking payloads
    if (preferences.surveyResponses && typeof preferences.surveyResponses === "object") {
        for (const [key, value] of Object.entries(preferences.surveyResponses)) {
            if (value === 1 || value === "1") {
                return FEATURE_LABELS[key] || key;
            }
        }
    }

    return "Eco-sustainability and product quality";
}

async function getAiRecommendationsFromGemini(products, preferences) {
    if (!GEMINI_API_KEY) {
        throw new Error("Missing GEMINI_API_KEY in environment variables.");
    }

    const simplifiedProducts = Array.isArray(products)
        ? products.map(p => (typeof p === 'string' ? p : (p.name || String(p))))
        : [];

    const mostImportantFeature = resolveMostImportantFeature(preferences);

    const promptText = `
User's Most Important Product Feature: ${mostImportantFeature}
Featured Products (with descriptions): ${JSON.stringify(simplifiedProducts)}

Task:
Write a single concise sentence recommending these featured products.
Rules:
1. Promote their eco-sustainability while emphasizing how the product features satisfy the user's most important product feature.
2. Focus heavily on describing the product features, advantages, and benefits that satisfy that single most important feature.
3. The recommendation MUST STRICTLY begin with "Consider items with an ‘eco-friendly’ badge, which are produced using sustainable practices.", followed by a single space and the tailored addition which should be STRICTLY LESS THAN 13 WORDS.
4. Do NOT mention words like "survey", "based on your preference", "align with you", "selected", or "scale".
5. Do NOT use wordings implying taking user preferences or referring to user preferences.
6. Do NOT directly mention the name of the products. ONLY mention the features, advantages, and benefits of them.
7. Output plain text only. No markdown, no quotes, no explanation.
`;

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_NAME}:generateContent`;

    const requestBody = {
        contents: [
            {
                parts: [
                    { text: promptText }
                ]
            }
        ]
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    const response = await fetch(endpoint, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-goog-api-key": GEMINI_API_KEY
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
    });

    clearTimeout(timeoutId);

    const rawResponseText = await response.text();

    if (!response.ok) {
        throw new Error(`Google Gemini API Error (${response.status}): ${rawResponseText}`);
    }

    let data;
    try {
        data = JSON.parse(rawResponseText);
    } catch (e) {
        throw new Error(`Failed to parse Gemini response: ${rawResponseText}`);
    }

    let content = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";

    if (!content) {
        throw new Error(`Empty text returned from Gemini API: ${rawResponseText}`);
    }

    // 清理 markdown 語法與多餘引號
    content = content.replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "").trim();
    content = content.replace(/^["']|["']$/g, '');

    return content;
}

module.exports = async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, X-goog-api-key");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

    if (req.method === "OPTIONS") {
        return res.status(200).end();
    }

    if (req.method === "GET") {
        return res.status(200).json({
            status: "ok",
            message: "Gemini Handler Ready",
            has_key: Boolean(GEMINI_API_KEY),
            key_preview: GEMINI_API_KEY ? `${GEMINI_API_KEY.substring(0, 6)}...${GEMINI_API_KEY.slice(-4)}` : "None",
            key_length: GEMINI_API_KEY.length,
            model: MODEL_NAME
        });
    }

    if (req.method === "POST") {
        try {
            const { products = [], preferences = {} } = req.body || {};

            if (!products || products.length < 3) {
                return res.status(400).json({ error: "Products list must contain at least 3 items." });
            }

            const recommendation = await getAiRecommendationsFromGemini(products, preferences);

            return res.status(200).json({
                recommendation: recommendation,
                source: "Gemini_API_Live"
            });

        } catch (err) {
            console.error("[Backend Gemini Call Failed]:", err.message);
            return res.status(500).json({
                error: err.message,
                source: "Fallback_Due_To_Error"
            });
        }
    }

    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
};