import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../worker/index.js';

const origin = 'https://junken.example';
const clientIp = '192.0.2.10';
const handInput = { handShape: '指を強く曲げて握った手' };
const battleInput = {
  requestType: 'battleComment',
  matchOutcome: 'プレイヤー1の勝利',
  p1Label: '不屈の鉄拳',
  p1Comment: '固く結ばれた拳に意志が宿る。',
  p2Label: '月影の双刃',
  p2Comment: '月明かりを切り裂く二本の刃。',
};
const handOutput = {
  poeticLabel: '不屈の鉄拳',
  impressionCriterion: '力強さ',
  impressionScore: 87,
  impressionComment: '固く結ばれた拳には、決して折れぬ意志が宿っている。',
};

function completion(content, finishReason = 'stop') {
  return {
    choices: [{
      finish_reason: finishReason,
      message: { content: typeof content === 'string' ? content : JSON.stringify(content) },
    }],
  };
}

function bindings({ run = () => completion(handOutput), limit = () => ({ success: true }) } = {}) {
  const aiCalls = [];
  const limitCalls = [];
  const env = {
    AI: {
      async run(...args) {
        aiCalls.push(args);
        return run(...args);
      },
    },
    AI_RATE_LIMITER: {
      async limit(args) {
        limitCalls.push(args);
        return limit(args);
      },
    },
    ASSETS: { fetch: request => new Response(new URL(request.url).pathname) },
  };
  return { env, aiCalls, limitCalls };
}

function post(body, { headers, raw = false } = {}) {
  const requestHeaders = new Headers({ 'Content-Type': 'application/json', 'CF-Connecting-IP': clientIp, ...headers });
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (value === null) requestHeaders.delete(name);
  }
  return new Request(`${origin}/api/llm`, {
    method: 'POST',
    headers: requestHeaders,
    body: raw ? body : JSON.stringify(body),
    duplex: 'half',
  });
}

function checkHeaders(response) {
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  assert.match(response.headers.get('Permissions-Policy'), /microphone=\(\)/);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
}

async function checkError(response, status, code) {
  assert.equal(response.status, status);
  checkHeaders(response);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['code', 'error']);
  assert.equal(body.code, code);
  assert.equal(typeof body.error, 'string');
  return body.error;
}

test('routes the two API operations and serves other paths through Static Assets', async () => {
  const { env, aiCalls } = bindings();
  for (const path of ['/api', '/api/missing', '/api/llm/']) {
    await checkError(await worker.fetch(new Request(origin + path), env), 404, 'NOT_FOUND');
  }
  for (const method of ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']) {
    const response = await worker.fetch(new Request(`${origin}/api/llm`, { method }), env);
    assert.equal(response.headers.get('Allow'), 'POST');
    await checkError(response, 405, 'METHOD_NOT_ALLOWED');
  }
  const asset = await worker.fetch(new Request(`${origin}/main.html`), env);
  assert.equal(await asset.text(), '/main.html');
  assert.equal(aiCalls.length, 0);
});

test('disabling AI rejects both operations without calling either binding', async () => {
  const { env, aiCalls, limitCalls } = bindings();
  for (const disabled of ['false', false]) {
    env.AI_ENABLED = disabled;
    for (const input of [handInput, battleInput]) {
      await checkError(await worker.fetch(post(input), env), 503, 'AI_UNAVAILABLE');
    }
  }
  assert.deepEqual(aiCalls, []);
  assert.deepEqual(limitCalls, []);
});

test('evaluates a hand with the server-selected criterion and documented Gemma parameters', async t => {
  t.mock.method(Math, 'random', () => 0);
  const { env, aiCalls, limitCalls } = bindings();
  const handShape = '握った手の記述には「<形状>」という文字も含まれる。';
  const response = await worker.fetch(post({ handShape }, { headers: { 'Content-Type': 'application/json; charset=utf-8' } }), env);
  assert.equal(response.status, 200);
  checkHeaders(response);
  assert.deepEqual(await response.json(), handOutput);
  assert.deepEqual(limitCalls, [{ key: clientIp }]);
  assert.equal(aiCalls.length, 1);

  const [model, options, bindingOptions] = aiCalls[0];
  assert.equal(model, '@cf/google/gemma-4-26b-a4b-it');
  assert.deepEqual(options.chat_template_kwargs, { enable_thinking: false });
  assert.deepEqual(options.response_format, { type: 'json_object' });
  assert.equal(options.temperature, 0.7);
  assert.equal(options.max_completion_tokens, 256);
  assert.equal(options.stream, false);
  assert.equal(bindingOptions.rejectIfBusy, true);
  assert.equal(options.messages[0].role, 'system');
  assert.match(options.messages[0].content, /力強さ/);
  assert.match(options.messages[0].content, /手の形や動作/);
  assert.match(options.messages[0].content, /人格や身体的特徴を批判しない/);
  assert.match(options.messages[0].content, /差別的、性的、侮辱的な表現や、過度に残虐な描写/);
  assert.match(options.messages[0].content, /ダークファンタジー/);
  assert.ok(!options.messages[0].content.includes(handShape));
  assert.equal(options.messages[1].role, 'user');
  assert.deepEqual(JSON.parse(options.messages[1].content), { handShape });
});

test('accepts a matching criterion with surrounding whitespace', async t => {
  t.mock.method(Math, 'random', () => 0);
  const { env, aiCalls } = bindings({
    run: () => completion({ ...handOutput, impressionCriterion: '\n　力強さ \t' }),
  });
  const response = await worker.fetch(post(handInput), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), handOutput);
  assert.equal(aiCalls.length, 1);
});

test('uses an allowed versus criterion for both hands without a server random selection', async t => {
  const random = t.mock.method(Math, 'random', () => 0);
  const output = { ...handOutput, impressionCriterion: '神秘性' };
  const { env, aiCalls } = bindings({ run: () => completion(output) });
  for (const handShape of [handInput.handShape, '指を交差させて構えた手']) {
    const response = await worker.fetch(post({ handShape, criterionId: 'mystery' }), env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), output);
    const [, { messages }] = aiCalls.at(-1);
    assert.match(messages[0].content, /impressionCriterionは「神秘性」/);
    assert.deepEqual(JSON.parse(messages[1].content), { handShape });
  }
  assert.equal(aiCalls.length, 2);
  assert.equal(random.mock.callCount(), 0);
});

test('rejects a different criterion without returning the evaluation or retrying', async t => {
  t.mock.method(Math, 'random', () => 0);
  const logger = t.mock.method(console, 'warn', () => {});
  const { env, aiCalls } = bindings({
    run: () => completion({ ...handOutput, impressionCriterion: ' 力強さ ' }),
  });
  const response = await worker.fetch(post({ ...handInput, criterionId: 'mystery' }), env);
  const message = await checkError(response, 502, 'AI_INVALID_RESPONSE');
  assert.equal(message, 'AI解析の結果を取得できませんでした。');
  assert.equal(aiCalls.length, 1);
  assert.deepEqual(logger.mock.calls.map(call => call.arguments), [['AI_INVALID_RESPONSE']]);
});

test('generates a battle comment with the configured model', async () => {
  const battleComment = '折れぬ拳が月影の刃を受け止め、静かに決着の時を告げた。';
  const { env, aiCalls } = bindings({ run: () => completion({ battleComment }) });
  env.AI_ENABLED = 'true';
  env.AI_MODEL = '@cf/example/configured-model';
  const input = { ...battleInput, matchOutcome: 'プレイヤー1の逆転勝利' };
  const response = await worker.fetch(post(input), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { battleComment });
  assert.equal(aiCalls[0][0], env.AI_MODEL);
  const { requestType, ...data } = input;
  assert.match(aiCalls[0][1].messages[0].content, /逆転勝利の場合/);
  assert.match(aiCalls[0][1].messages[0].content, /人格や身体的特徴を批判しない/);
  assert.deepEqual(JSON.parse(aiCalls[0][1].messages[1].content), data);
});

test('rejects unknown criterion IDs, criterion names, and criteria supplied for battle comments', async () => {
  const { env, aiCalls, limitCalls } = bindings();
  for (const criterionId of ['unknown', '力強さ', ' power ', 'constructor', '__proto__', null, 0, []]) {
    await checkError(await worker.fetch(post({ ...handInput, criterionId }), env), 400, 'INVALID_REQUEST');
  }
  await checkError(await worker.fetch(post({ ...handInput, impressionCriterion: '力強さ' }), env), 400, 'INVALID_REQUEST');
  await checkError(await worker.fetch(post({ ...battleInput, criterionId: 'power' }), env), 400, 'INVALID_REQUEST');
  assert.equal(aiCalls.length, 0);
  assert.equal(limitCalls.length, 0);
});

test('rejects malformed, incomplete, oversized, and non-text requests before invoking bindings', async () => {
  const { env, aiCalls, limitCalls } = bindings();
  const invalid = [
    post('{', { raw: true }),
    post(new Uint8Array([0xff]), { raw: true }),
    post(null),
    post([]),
    post({}),
    post({ handShape: 5 }),
    post({ handShape: '短い' }),
    post({ handShape: '手'.repeat(501) }),
    post({ ...handInput, requestType: 'other' }),
    post({ ...handInput, requestType: null }),
    post({ ...handInput, requestType: '' }),
    post({ ...handInput, image: 'data:image/png;base64,abc' }),
    post({ handShape: 'data:image/png;base64,abc' }),
    post({ handShape: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' }),
    post({ ...battleInput, p1Label: '長'.repeat(33) }),
    post({ ...battleInput, p2Comment: ' ' }),
    post({ ...battleInput, p1Comment: undefined }),
    post({ ...battleInput, scores: [90, 10] }),
  ];
  for (const request of invalid) {
    await checkError(await worker.fetch(request, env), 400, 'INVALID_REQUEST');
  }
  await checkError(await worker.fetch(post(handInput, { headers: { 'Content-Type': 'text/plain' } }), env), 415, 'INVALID_REQUEST');
  await checkError(await worker.fetch(post(handInput, { headers: { 'Content-Length': '8193' } }), env), 413, 'INVALID_REQUEST');
  assert.equal(aiCalls.length, 0);
  assert.equal(limitCalls.length, 0);
});

test('checks bytes as the stream is read, even with a short or missing Content-Length', async t => {
  t.mock.method(Math, 'random', () => 0);
  const { env, aiCalls } = bindings();
  for (const headers of [{}, { 'Content-Length': '20' }]) {
    let cancelled = false;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"handShape":"'));
        controller.enqueue(new Uint8Array(8192));
      },
      cancel() { cancelled = true; },
    });
    const request = post(stream, { raw: true, headers });
    await checkError(await worker.fetch(request, env), 413, 'INVALID_REQUEST');
    assert.equal(cancelled, true);
  }
  assert.equal(aiCalls.length, 0);

  const compact = JSON.stringify({ handShape: '手'.repeat(500) });
  const padded = compact + ' '.repeat(8192 - new TextEncoder().encode(compact).length);
  assert.equal((await worker.fetch(post(padded, { raw: true }), env)).status, 200);
});

test('both operations share the client IP rate limit and stop before AI on rejection', async () => {
  const { env, aiCalls, limitCalls } = bindings({ limit: () => ({ success: false }) });
  for (const input of [handInput, battleInput]) {
    const request = post(input, { headers: { 'X-Forwarded-For': '198.51.100.15', 'X-Real-IP': '198.51.100.20' } });
    await checkError(await worker.fetch(request, env), 429, 'RATE_LIMITED');
  }
  assert.deepEqual(limitCalls, [{ key: clientIp }, { key: clientIp }]);
  assert.equal(aiCalls.length, 0);
});

test('fails closed on missing client IP, missing bindings, or a failed rate limiter', async t => {
  t.mock.method(console, 'warn', () => {});
  const { env, aiCalls, limitCalls } = bindings();
  const requestWithoutIp = post(handInput, { headers: { 'CF-Connecting-IP': null, 'X-Forwarded-For': clientIp } });
  await checkError(await worker.fetch(requestWithoutIp, env), 503, 'AI_UNAVAILABLE');
  await checkError(await worker.fetch(post(handInput), { ...env, AI_RATE_LIMITER: undefined }), 503, 'AI_UNAVAILABLE');
  await checkError(await worker.fetch(post(handInput), { ...env, AI: undefined }), 503, 'AI_UNAVAILABLE');
  assert.equal(limitCalls.length, 0);
  for (const limit of [() => ({}), () => { throw new Error('internal limiter detail'); }]) {
    const broken = { ...env, AI_RATE_LIMITER: { limit } };
    await checkError(await worker.fetch(post(handInput), broken), 503, 'AI_UNAVAILABLE');
  }
  assert.equal(aiCalls.length, 0);
});

test('isolates and classifies provider errors without returning or logging details', async t => {
  const logger = t.mock.method(console, 'warn', () => {});
  const examples = [
    [Object.assign(new Error('private detail'), { internalCode: 3036, httpCode: 429 }), 429, 'AI_QUOTA_EXCEEDED'],
    [new Error('3040: private detail'), 503, 'AI_BUSY'],
    [Object.assign(new Error('private detail'), { status: 429 }), 503, 'AI_BUSY'],
    [new Error('AiError: 3007: private detail'), 504, 'AI_TIMEOUT'],
    [new Error("JSON Mode couldn't be met: private detail"), 502, 'AI_INVALID_RESPONSE'],
    [new Error('private detail'), 503, 'AI_UNAVAILABLE'],
  ];
  for (const [error, status, code] of examples) {
    const { env, aiCalls } = bindings({ run: () => { throw error; } });
    const message = await checkError(await worker.fetch(post(handInput), env), status, code);
    assert.ok(!message.includes('private detail'));
    assert.equal(aiCalls.length, 1);
  }
  assert.deepEqual(logger.mock.calls.map(call => call.arguments), examples.map(([, , code]) => [code]));
});

test('bounds the wait for inference even when the binding never resolves', async t => {
  t.mock.method(console, 'warn', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const started = Promise.withResolvers();
  const { env, aiCalls } = bindings({
    run() {
      started.resolve();
      return new Promise(() => {});
    },
  });
  const pending = worker.fetch(post(handInput), env);
  await started.promise;
  t.mock.timers.tick(15_000);
  await checkError(await pending, 504, 'AI_TIMEOUT');
  assert.equal(aiCalls.length, 1);
});

test('rejects truncated, malformed, and out-of-range model output without retrying', async t => {
  t.mock.method(Math, 'random', () => 0);
  t.mock.method(console, 'warn', () => {});
  const outputs = [
    completion('{"poeticLabel":'),
    completion(handOutput, 'length'),
    completion({ ...handOutput, impressionCriterion: undefined }),
    completion({ ...handOutput, poeticLabel: '長'.repeat(33) }),
    completion({ ...handOutput, impressionComment: ['手の説明'] }),
    ...[0, 101, 87.5, '87', null].map(impressionScore => completion({ ...handOutput, impressionScore })),
  ];
  for (const output of outputs) {
    const { env, aiCalls } = bindings({ run: () => output });
    await checkError(await worker.fetch(post(handInput), env), 502, 'AI_INVALID_RESPONSE');
    assert.equal(aiCalls.length, 1);
  }
  const { env } = bindings({ run: () => completion({ battleComment: '長'.repeat(141) }) });
  await checkError(await worker.fetch(post(battleInput), env), 502, 'AI_INVALID_RESPONSE');
});
