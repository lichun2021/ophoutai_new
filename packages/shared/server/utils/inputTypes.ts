function invalidInput(): never {
  throw Object.assign(new TypeError('请求参数类型不正确'), { status: 400, statusCode: 400 });
}

// Optional fields may be absent during token login. Never coerce a credential.
export function checkTextFields(body: unknown, ...fields: string[]): void {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalidInput();
  for (const field of fields) {
    const value = (body as Record<string, unknown>)[field];
    if (value != null && typeof value !== 'string') invalidInput();
  }
}

// The mobile and web clients send both numeric and text identifiers.
export function identifier(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (value == null) return '';
  return invalidInput();
}

export function checkPaymentFields(params: Record<string, unknown>): void {
  checkTextFields(params, 'f');
  for (const value of Object.values(params)) {
    if (value == null || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)) continue;
    invalidInput();
  }
}

// mysql2 query() can expand a nested object or array into SQL. Each placeholder
// here is one value. Existing IN lists already generate one placeholder per ID.
export function checkSqlValues(values: unknown[]): void {
  if (!Array.isArray(values)) invalidInput();
  for (const value of values) {
    if (value == null || typeof value === 'string' || typeof value === 'boolean' ||
        typeof value === 'bigint' || (typeof value === 'number' && Number.isFinite(value)) ||
        value instanceof Date || Buffer.isBuffer(value)) continue;
    invalidInput();
  }
}
