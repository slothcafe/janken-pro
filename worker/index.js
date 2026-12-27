import { readLlmRequest, RequestError, runLlm } from './llm.js';

const apiHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

const errors = {
  INVALID_REQUEST: [400, 'リクエストの形式または入力内容が不正です。'],
  NOT_FOUND: [404, '指定されたAPIが見つかりません。'],
  METHOD_NOT_ALLOWED: [405, 'このAPIはPOSTリクエストを受け付けます。'],
  RATE_LIMITED: [429, 'AIへのリクエストが集中しています。少し時間をおいてから再度お試しください。'],
  AI_QUOTA_EXCEEDED: [429, '本日のAI解析の利用上限に達しました。通常のじゃんけん判定は引き続き利用できます。'],
  AI_BUSY: [503, '現在AI解析が混み合っています。'],
  AI_TIMEOUT: [504, 'AI解析の待ち時間を超えました。'],
  AI_INVALID_RESPONSE: [502, 'AI解析の結果を取得できませんでした。'],
  AI_UNAVAILABLE: [503, '現在AI解析を利用できません。'],
};

function apiError(code, { status = errors[code][0], headers } = {}) {
  return Response.json({ code, error: errors[code][1] }, {
    status,
    headers: { ...apiHeaders, ...headers },
  });
}

async function handleLlm(request, env) {
  let input;
  try {
    input = await readLlmRequest(request);
  } catch (error) {
    return apiError('INVALID_REQUEST', { status: error instanceof RequestError ? error.status : 400 });
  }

  if (env.AI_ENABLED === 'false' || env.AI_ENABLED === false) {
    return apiError('AI_UNAVAILABLE');
  }

  const clientIp = request.headers.get('CF-Connecting-IP');
  if (!clientIp || typeof env.AI_RATE_LIMITER?.limit !== 'function' || typeof env.AI?.run !== 'function') {
    console.warn('LLM_BINDING_OR_CLIENT_IP_MISSING');
    return apiError('AI_UNAVAILABLE');
  }

  try {
    const limit = await env.AI_RATE_LIMITER.limit({ key: clientIp });
    if (limit?.success === false) return apiError('RATE_LIMITED');
    if (limit?.success !== true) throw new Error('Invalid rate limit result');
  } catch {
    console.warn('LLM_RATE_LIMITER_FAILED');
    return apiError('AI_UNAVAILABLE');
  }

  const { data, code } = await runLlm(input, env);
  if (code) {
    console.warn(code);
    return apiError(code);
  }
  return Response.json(data, { headers: apiHeaders });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/llm') {
      if (request.method !== 'POST') {
        return apiError('METHOD_NOT_ALLOWED', { headers: { Allow: 'POST' } });
      }
      return handleLlm(request, env);
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return apiError('NOT_FOUND');
    }
    return env.ASSETS.fetch(request);
  },
};
