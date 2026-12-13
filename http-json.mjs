import { checkSignal, throwIfCancelled } from './check-control.mjs';
// Bound both response size and time; never expose a remote error body to the UI.
export async function requestJson(url, { method = 'GET', headers = {}, body, timeout = 20000,
  fetchImpl = fetch } = {}) {
  throwIfCancelled();
  const signal = checkSignal();
  const deadline = AbortSignal.timeout(timeout);
  const response = await fetchImpl(url, { method, headers, redirect: 'error',
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline, ...(body === undefined ? {} : {body: JSON.stringify(body)}) });
  const reader = response.body?.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 2 * 1024 * 1024) throw new Error('Service response exceeded the size limit.');
      chunks.push(Buffer.from(value));
    }
  } finally { await reader?.cancel().catch(() => {}); }
  const text = Buffer.concat(chunks).toString('utf8');
  let data = null;
  if (response.ok && text) {
    try { data = JSON.parse(text); } catch { throw new Error('Service returned an unreadable response.'); }
  }
  return { status: response.status, ok: response.ok, data };
}
