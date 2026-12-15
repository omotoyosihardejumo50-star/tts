import { handleOptions } from './src/utils/cors.js';
import { makeCORSHeaders } from './src/utils/cors.js';
import { handleAudioTranscription } from './src/handlers/stt-handler.js';
import { handleTTSJson, handleTTSFileUpload } from './src/handlers/tts-handler.js';
import { handleVoicesRequest, handleLocalesRequest, handleModelsRequest } from './src/handlers/voices-handler.js';
import { handleStatsRequest, incrementStats } from './src/handlers/stats-handler.js';
import { handleTTSSourceRequest } from './src/handlers/tts-source-handler.js';
import { getHTMLPage } from './src/templates/html-template.js';
import { createStatsService } from './src/services/stats-factory.js';

function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

function splitTeachingSegments(text) {
    const clean = String(text || '').replace(/\r/g, '').trim();
    if (!clean) return [];
    const paragraphs = clean.split(/\n+/).map(p => p.trim()).filter(Boolean);
    const segments = [];
    const MAX_LEN = 380;

    for (const para of paragraphs) {
        if (para.length <= MAX_LEN) { segments.push(para); continue; }
        const sentences = para.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [para];
        let buf = '';
        for (const s of sentences) {
            const t = s.trim();
            if (!t) continue;
            if ((buf + ' ' + t).trim().length > MAX_LEN && buf) {
                segments.push(buf.trim());
                buf = '';
            }
            buf = (buf ? buf + ' ' : '') + t;
        }
        if (buf.trim()) segments.push(buf.trim());
    }
    if (segments.length > 18) {
        const head = segments.slice(0, 17);
        head.push(segments.slice(17).join(' '));
        return head;
    }
    return segments;
}

function detectRole(segment) {
    const s = segment.trim();
    if (/\?\s*$/.test(s) || /^(why|what|how|which|when|where|who|remember|ask yourself)\b/i.test(s)) return 'question';
    if (/\b(lab|patient|clinical|diagnos|disease|disorder|deficien|test|result|complication|trap|watch for|important|remember|exam)\b/i.test(s)) return 'clinical';
    if (/\b(is defined as|refers to|means|is called|definition|nomenclature)\b/i.test(s) || /[:—]\s/.test(s)) return 'definition';
    return 'explain';
}

function buildSegmentBody(baseBody, segment, role) {
    const baseSpeed = Number(baseBody.speed || 1.0);
    const isDragonHD = /DragonHD/i.test(String(baseBody.voice || ''));
    const rawStyle = baseBody.style ? String(baseBody.style) : '';
    const hasStyle = rawStyle && !/^(none|normal|calm)$/i.test(rawStyle);

    let mult = 1.0;
    if (role === 'definition') mult = 0.93;
    else if (role === 'clinical') mult = 0.97;
    else if (role === 'question') mult = 1.04;

    const speed = clamp(Number((baseSpeed * mult).toFixed(2)), 0.75, 1.4);

    const out = {
        ...baseBody,
        input: segment,
        speed
    };

    if (isDragonHD) {
        // DragonHD ignores styles on VoiceCafe; keep it safe and rely on pace variation
        delete out.style;
        delete out.styleDegree;
    } else if (hasStyle) {
        out.style = rawStyle;
        out.styleDegree = 1.35;
    }

    return out;
}

function stripMp3Id3v2(u8) {
    if (u8.length >= 10 && u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) {
        const size = ((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f);
        const end = 10 + size;
        if (end < u8.length) return u8.subarray(end);
    }
    return u8;
}
function stripMp3Id3v1(u8) {
    if (u8.length > 128) {
        const idx = u8.length - 128;
        if (u8[idx] === 0x54 && u8[idx + 1] === 0x41 && u8[idx + 2] === 0x47) return u8.subarray(0, idx);
    }
    return u8;
}
function concatUint8(arrays) {
    const total = arrays.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const a of arrays) { out.set(a, o); o += a.length; }
    return out;
}
function stitchAudio(buffers) {
    if (!buffers.length) return null;
    if (buffers.length === 1) return buffers[0];
    const first = buffers[0];
    const isWav = first.length >= 12 && first[0] === 0x52 && first[1] === 0x49 && first[2] === 0x46 && first[3] === 0x46;
    if (isWav) {
        const pcmParts = buffers.map(b => b.length > 44 ? b.subarray(44) : new Uint8Array(0));
        const fullPcm = concatUint8(pcmParts);
        const view = new DataView(first.buffer, first.byteOffset, 44);
        const sampleRate = view.getUint32(24, true) || 24000;
        const channels = view.getUint16(22, true) || 1;
        const bitsPerSample = view.getUint16(34, true) || 16;
        const byteRate = sampleRate * channels * (bitsPerSample / 8);
        const blockAlign = channels * (bitsPerSample / 8);
        const header = new Uint8Array(44);
        const hv = new DataView(header.buffer);
        header.set([0x52,0x49,0x46,0x46],0); hv.setUint32(4,36+fullPcm.length,true);
        header.set([0x57,0x41,0x56,0x45],8); header.set([0x66,0x6d,0x74,0x20],12);
        hv.setUint32(16,16,true); hv.setUint16(20,1,true); hv.setUint16(22,channels,true);
        hv.setUint32(24,sampleRate,true); hv.setUint32(28,byteRate,true); hv.setUint16(32,blockAlign,true);
        hv.setUint16(34,bitsPerSample,true); header.set([0x64,0x61,0x74,0x61],36); hv.setUint32(40,fullPcm.length,true);
        return concatUint8([header, fullPcm]);
    }
    return concatUint8(buffers.map((b, i) => i > 0 ? stripMp3Id3v2(stripMp3Id3v1(b)) : stripMp3Id3v1(b)));
}

async function sha256Hex(text) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2,'0')).join('');
}

async function handleExpressiveTTS(requestBody) {
    const text = String(requestBody.input || '').trim();
    if (!text) return await handleTTSJson(requestBody);

    const cache = caches.default;
    const hash = await sha256Hex(JSON.stringify({
        v: requestBody.voice,
        s: requestBody.style || '',
        sp: requestBody.speed || 1,
        t: text
    }));
    const cacheKey = new Request(`https://voicecafe.internal/tts/${hash}`, { method: 'GET' });
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    if (text.length < 140 && !/[.!?]\s+/.test(text)) {
        const res = await handleTTSJson(requestBody);
        if (res.ok) await cache.put(cacheKey, res.clone());
        return res;
    }

    const segments = splitTeachingSegments(text);
    if (segments.length <= 1) {
        const res = await handleTTSJson(requestBody);
        if (res.ok) await cache.put(cacheKey, res.clone());
        return res;
    }

    try {
        const buffers = [];
        let contentType = 'audio/mpeg';
        const CONCURRENCY = 3;

        for (let i = 0; i < segments.length; i += CONCURRENCY) {
            const batch = segments.slice(i, i + CONCURRENCY);
            const results = await Promise.all(batch.map(async (seg) => {
                const role = detectRole(seg);
                const segBody = buildSegmentBody(requestBody, seg, role);
                const res = await handleTTSJson(segBody);
                if (!res.ok) throw new Error(`Segment failed: ${res.status}`);
                return {
                    ct: res.headers.get('content-type') || 'audio/mpeg',
                    u8: new Uint8Array(await res.arrayBuffer())
                };
            }));
            for (const r of results) {
                if (r.ct) contentType = r.ct;
                buffers.push(r.u8);
            }
        }

        const stitched = stitchAudio(buffers);
        const finalRes = new Response(stitched, {
            status: 200,
            headers: {
                'Content-Type': contentType,
                'Cache-Control': 'public, max-age=31536000',
                ...makeCORSHeaders()
            }
        });
        await cache.put(cacheKey, finalRes.clone());
        return finalRes;
    } catch (err) {
        return await handleTTSJson(requestBody);
    }
}

async function handleRequest(request, env) {
    const statsService = createStatsService(env);
    if (request.method === "OPTIONS") return handleOptions(request);

    const requestUrl = new URL(request.url);
    const path = requestUrl.pathname;

    if (path === "/" || path === "/index.html") {
        await incrementStats(statsService, 'pageViews', 1);
        return new Response(getHTMLPage(env.GA_MEASUREMENT_ID || null, statsService.isEnabled()), {
            headers: { "Content-Type": "text/html; charset=utf-8", ...makeCORSHeaders() }
        });
    }

    if (path === "/v1/stats") return handleStatsRequest(statsService);
    if (path === "/v1/locales") return await handleLocalesRequest(request);

    if (path === "/v1/voices") {
        const englishLocales = ["en-US","en-GB","en-AU","en-CA","en-IE","en-IN","en-NZ","en-ZA","en-SG","en-HK","en-KE","en-NG","en-PH","en-TZ"];
        const all = new Map();
        const results = await Promise.all(englishLocales.map(async (loc) => {
            const u = new URL(request.url);
            u.searchParams.set("locale", loc);
            try {
                const res = await handleVoicesRequest(new Request(u.toString(), request));
                if (!res.ok) return [];
                const data = await res.json();
                return Array.isArray(data) ? data : (data.voices || data.data || []);
            } catch (e) { return []; }
        }));
        for (const list of results) {
            for (const v of list) if (v && v.shortName) all.set(v.shortName, v);
        }
        const original = await handleVoicesRequest(request);
        let base = {};
        try { base = await original.clone().json(); } catch (e) {}
        const merged = Array.from(all.values());
        const out = Array.isArray(base) ? merged : { ...base, voices: merged };
        return new Response(JSON.stringify(out), {
            headers: { "Content-Type": "application/json", ...makeCORSHeaders() }
        });
    }

    if (path === "/v1/models") return await handleModelsRequest(request);
    if (path === "/tts.json") return await handleTTSSourceRequest(request, env);
    if (path === "/v1/audio/transcriptions") return await handleAudioTranscription(request, env);

    if (path === "/v1/audio/speech") {
        try {
            const contentType = request.headers.get("content-type") || "";
            if (contentType.includes("multipart/form-data")) return await handleTTSFileUpload(request);
            const requestBody = await request.json();
            return await handleExpressiveTTS(requestBody);
        } catch (error) {
            return new Response(JSON.stringify({
                error: { message: error.message, type: "api_error" }
            }), {
                status: 500,
                headers: { "Content-Type": "application/json", ...makeCORSHeaders() }
            });
        }
    }

    return new Response("Not Found", { status: 404 });
}

export default {
    async fetch(request, env, ctx) {
        return handleRequest(request, env);
    }
};
