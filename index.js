import { handleOptions } from './src/utils/cors.js';
import { makeCORSHeaders } from './src/utils/cors.js';
import { handleAudioTranscription } from './src/handlers/stt-handler.js';
import { handleTTSJson, handleTTSFileUpload } from './src/handlers/tts-handler.js';
import { handleVoicesRequest, handleLocalesRequest, handleModelsRequest } from './src/handlers/voices-handler.js';
import { handleStatsRequest, incrementStats } from './src/handlers/stats-handler.js';
import { handleTTSSourceRequest } from './src/handlers/tts-source-handler.js';
import { getHTMLPage } from './src/templates/html-template.js';
import { createStatsService } from './src/services/stats-factory.js';

/* ============================================================
   GEMINI TTS ADD-ON (keeps VoiceCafe unchanged)
   ============================================================ */

const GEMINI_PRESETS = {
  Storyteller: {
    label: 'The Master Storyteller',
    voice: 'Charon',
    prompt: 'Crafts storytelling narration, engaging and clear'
  },
  PodcastHost: {
    label: 'The Energetic Co-Host',
    voice: 'Puck',
    prompt: 'Podcast style conversation, energetic and lively'
  },
  TrainingGuide: {
    label: 'The Training Guide',
    voice: 'Kore',
    prompt: 'A clear and authoritative trainer'
  },
  Meditation: {
    label: 'The Meditation Guide',
    voice: 'Aoede',
    prompt: 'Airy, hushed, endlessly patient'
  },
  HypeAnnouncer: {
    label: 'The Hype Announcer',
    voice: 'Fenrir',
    prompt: 'Booming, rapid, high-energy announcer'
  },
  RegalMonarch: {
    label: 'The Regal Monarch',
    voice: 'Charon',
    prompt: 'Measured, precise, quietly commanding'
  },
  LateNightDJ: {
    label: 'The Late-Night DJ',
    voice: 'Zephyr',
    prompt: 'Smooth, velvety, warm late-night radio host'
  },
  CheekySidekick: {
    label: 'The Cheeky Sidekick',
    voice: 'Puck',
    prompt: 'Bright, quick, playful and mischievous'
  },
  MadScientist: {
    label: 'The Mad Scientist',
    voice: 'Fenrir',
    prompt: 'Erratic, nasal, gleefully unhinged'
  },
  AdVoiceover: {
    label: 'The Ad Voiceover',
    voice: 'Kore',
    prompt: 'Smooth, premium commercial voiceover'
  },
  GuardedNPC: {
    label: 'The Guarded NPC',
    voice: 'Orus',
    prompt: 'Expressive character dialogue in a fantasy setting'
  },
  GameShowHost: {
    label: 'The Game Show Host',
    voice: 'Puck',
    prompt: 'Vibrant and theatrical game show host'
  }
};

const GEMINI_BASE_VOICES = [
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede',
  'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba',
  'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar',
  'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi',
  'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat'
];

function makeGeminiVoiceEntries() {
  const entries = [];

  for (const [key, preset] of Object.entries(GEMINI_PRESETS)) {
    const id = `en-US-${key}:GeminiTTS`;
    entries.push({
      id,
      name: id,
      voice: id,
      shortName: id,
      friendlyName: `${preset.label} (Gemini HD)`,
      displayName: `${id} · Gemini · HD`,
      display: `${id} · Gemini · HD`,
      gender: 'Neutral',
      Gender: 'Neutral',
      locale: 'en-US',
      Locale: 'en-US',
      language: 'en-US',
      category: 'HD',
      tags: ['HD', 'Gemini', preset.label],
      VoiceTag: {
        ContentCategories: ['Gemini', 'HD'],
        VoicePersonalities: [preset.label]
      }
    });
  }

  for (const v of GEMINI_BASE_VOICES) {
    const id = `en-US-${v}:GeminiTTS`;
    entries.push({
      id,
      name: id,
      voice: id,
      shortName: id,
      friendlyName: `Gemini ${v}`,
      displayName: `${id} · Gemini · HD`,
      display: `${id} · Gemini · HD`,
      gender: 'Neutral',
      Gender: 'Neutral',
      locale: 'en-US',
      Locale: 'en-US',
      language: 'en-US',
      category: 'HD',
      tags: ['HD', 'Gemini'],
      VoiceTag: {
        ContentCategories: ['Gemini', 'HD'],
        VoicePersonalities: []
      }
    });
  }

  return entries;
}

function resolveGeminiVoice(voiceId) {
  const clean = String(voiceId || '').trim();
  const parts = clean.split(':');
  const left = parts[0] || '';
  const short = left.replace(/^en-[A-Z]{2}-/i, '');

  if (GEMINI_PRESETS[short]) {
    const p = GEMINI_PRESETS[short];
    return { voiceName: p.voice, basePrompt: p.prompt };
  }

  const matchBase = GEMINI_BASE_VOICES.find(
    v => v.toLowerCase() === short.toLowerCase()
  );

  if (matchBase) {
    return { voiceName: matchBase, basePrompt: '' };
  }

  return { voiceName: 'Kore', basePrompt: '' };
}

function splitTextForGemini(text, maxChars = 3200) {
  const src = String(text || '').replace(/\s+/g, ' ').trim();
  if (!src) return [];
  if (src.length <= maxChars) return [src];

  const sentences = src.match(/[^.!?\n]+[.!?]*\s*/g) || [src];
  const chunks = [];
  let current = '';

  for (const s of sentences) {
    if ((current + s).length > maxChars && current) {
      chunks.push(current.trim());
      current = '';
    }
    current += s;
  }
  if (current.trim()) chunks.push(current.trim());

  // Fallback if a single sentence is absurdly long
  const finalChunks = [];
  for (const c of chunks) {
    if (c.length <= maxChars) {
      finalChunks.push(c);
    } else {
      for (let i = 0; i < c.length; i += maxChars) {
        finalChunks.push(c.slice(i, i + maxChars));
      }
    }
  }
  return finalChunks;
}

function pcmBase64ToUint8Array(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function createWavHeader(pcmLength, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);

  const writeString = (offset, string) => {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  };

  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + pcmLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, 'data');
  view.setUint32(40, pcmLength, true);

  return new Uint8Array(header);
}

function concatUint8Arrays(arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function callGeminiChunk(text, voiceName, stylePrompt, apiKey) {
  const candidateModels = [
    'gemini-2.5-flash-preview-tts',
    'gemini-2.5-flash-tts',
    'gemini-2.5-pro-preview-tts',
    'gemini-2.5-pro-tts'
  ];

  let fullPrompt = text;
  const prefix = [stylePrompt].filter(Boolean).join('. ');
  if (prefix) {
    fullPrompt = `Speak with this style: ${prefix}. Text: ${text}`;
  }

  let lastError = null;

  for (const model of candidateModels) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const payload = {
      contents: [{
        parts: [{ text: fullPrompt }]
      }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName
            }
          }
        }
      }
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.status === 404) {
      lastError = new Error(`Model ${model} not found`);
      continue;
    }

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }

    const b64 = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!b64) {
      throw new Error('Gemini returned no audio data');
    }

    return pcmBase64ToUint8Array(b64);
  }

  throw lastError || new Error('No Gemini TTS model available');
}

async function handleGeminiTTS(body, env) {
  const text = String(body.input || body.text || '').trim();
  if (!text) {
    return new Response(JSON.stringify({
      error: { message: 'Empty input text' }
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...makeCORSHeaders() }
    });
  }

  const rawKeys = env.GEMINI_API_KEYS || env.GEMINI_API_KEY || body.apiKey || '';
  const keys = String(rawKeys).split(',').map(k => k.trim()).filter(Boolean);

  if (!keys.length) {
    return new Response(JSON.stringify({
      error: {
        message: 'Add GEMINI_API_KEYS in Cloudflare Worker Variables and Secrets (comma-separated)'
      }
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...makeCORSHeaders() }
    });
  }

  const { voiceName, basePrompt } = resolveGeminiVoice(body.voice);
  const style = body.style && body.style !== 'none'
    ? String(body.style)
    : '';

  const combinedStyle = [basePrompt, style].filter(Boolean).join('. ');

  const cache = caches.default;
  const textHash = await sha256Hex(`${body.voice}|${combinedStyle}|${text}`);
  const cacheUrl = `https://tts-cache.internal/gemini/${textHash}`;
  const cacheKey = new Request(cacheUrl, { method: 'GET' });

  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    const chunks = splitTextForGemini(text, 3200);
    const pcmParts = [];

    for (let i = 0; i < chunks.length; i++) {
      const key = keys[i % keys.length];
      let attempt = 0;
      let success = false;

      while (attempt < 2 && !success) {
        try {
          const pcm = await callGeminiChunk(chunks[i], voiceName, combinedStyle, key);
          pcmParts.push(pcm);
          success = true;
        } catch (err) {
          attempt++;
          if (err.status === 429 || err.status === 403) {
            // Try next key if available
            if (keys.length > 1 && attempt === 1) {
              continue;
            }
            // Short delay for rate limit
            if (attempt === 1) {
              await new Promise(r => setTimeout(r, 4000));
            } else {
              throw err;
            }
          } else {
            throw err;
          }
        }
      }
    }

    const fullPcm = concatUint8Arrays(pcmParts);
    const wavHeader = createWavHeader(fullPcm.length, 24000, 1, 16);
    const wavBytes = concatUint8Arrays([wavHeader, fullPcm]);

    const response = new Response(wavBytes, {
      status: 200,
      headers: {
        'Content-Type': 'audio/wav',
        'Cache-Control': 'public, max-age=31536000',
        ...makeCORSHeaders()
      }
    });

    // Store in Cloudflare edge cache so replays cost 0 Gemini requests
    await cache.put(cacheKey, response.clone());
    return response;
  } catch (error) {
    return new Response(JSON.stringify({
      error: {
        message: error.message || 'Gemini TTS failed',
        type: 'gemini_tts_error'
      }
    }), {
      status: error.status || 500,
      headers: { 'Content-Type': 'application/json', ...makeCORSHeaders() }
    });
  }
}

function isGeminiVoice(voice) {
  return typeof voice === 'string' && /gemini/i.test(voice);
}

/* ============================================================
   MAIN REQUEST HANDLER
   ============================================================ */

async function handleRequest(request, env, ctx) {
  const statsService = createStatsService(env);

  if (request.method === 'OPTIONS') {
    return handleOptions(request);
  }

  const requestUrl = new URL(request.url);
  const path = requestUrl.pathname;

  if (path === '/' || path === '/index.html') {
    await incrementStats(statsService, 'pageViews', 1);
    const gaMeasurementId = env.GA_MEASUREMENT_ID || null;
    const statsEnabled = statsService.isEnabled();

    return new Response(getHTMLPage(gaMeasurementId, statsEnabled), {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        ...makeCORSHeaders()
      }
    });
  }

  if (path === '/v1/stats') {
    return handleStatsRequest(statsService);
  }

  if (path === '/v1/locales') {
    return await handleLocalesRequest(request);
  }

  // Inject Gemini voices into the existing VoiceCafe voice list
  if (path === '/v1/voices') {
    const originalRes = await handleVoicesRequest(request);
    try {
      const data = await originalRes.json();
      const geminiList = makeGeminiVoiceEntries();

      if (Array.isArray(data)) {
        data.unshift(...geminiList);
      } else if (data && Array.isArray(data.data)) {
        data.data.unshift(...geminiList);
      } else if (data && Array.isArray(data.voices)) {
        data.voices.unshift(...geminiList);
      }

      return new Response(JSON.stringify(data), {
        status: originalRes.status,
        headers: {
          'Content-Type': 'application/json',
          ...makeCORSHeaders()
        }
      });
    } catch (e) {
      return originalRes;
    }
  }

  if (path === '/v1/models') {
    return await handleModelsRequest(request);
  }

  if (path === '/tts.json') {
    return await handleTTSSourceRequest(request, env);
  }

  if (path === '/v1/audio/transcriptions') {
    try {
      return await handleAudioTranscription(request, env);
    } catch (error) {
      console.error('Audio transcription error:', error);
      return new Response(JSON.stringify({
        error: {
          message: error.message,
          type: 'api_error',
          param: null,
          code: 'transcription_error'
        }
      }), {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          ...makeCORSHeaders()
        }
      });
    }
  }

  if (path === '/v1/audio/speech') {
    try {
      const contentType = request.headers.get('content-type') || '';

      if (contentType.includes('multipart/form-data')) {
        const formData = await request.formData();
        const file = formData.get('file');
        let textLength = 0;
        if (file) {
          const text = await file.text();
          textLength = text.length;
        }

        const response = await handleTTSFileUpload(request);
        if (response.ok) {
          await incrementStats(statsService, 'ttsCalls', 1);
          await incrementStats(statsService, 'ttsChars', textLength);
        }
        return response;
      }

      const requestBody = await request.json();

      // Route Gemini voices to Gemini TTS; everything else stays on VoiceCafe
      if (isGeminiVoice(requestBody.voice)) {
        return await handleGeminiTTS(requestBody, env);
      }

      const textLength = requestBody.input ? requestBody.input.length : 0;
      const response = await handleTTSJson(requestBody);

      if (response.ok) {
        await incrementStats(statsService, 'ttsCalls', 1);
        await incrementStats(statsService, 'ttsChars', textLength);
      }

      return response;

    } catch (error) {
      console.error('Error:', error);
      return new Response(JSON.stringify({
        error: {
          message: error.message,
          type: 'api_error',
          param: null,
          code: 'edge_tts_error'
        }
      }), {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          ...makeCORSHeaders()
        }
      });
    }
  }

  return new Response('Not Found', { status: 404 });
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  }
};
