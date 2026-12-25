import { StoreError } from './store.js';

export const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

export async function readJsonBody(request) {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new StoreError(400, 'Request body must be valid JSON.');
  }
}
