const MAX_PAGE = 1_000_000;
const MAX_LIMIT = 200;

function sanitizePage(value, fallback = 1) {
  const page = Number.parseInt(value, 10);
  if (!Number.isFinite(page) || page < 1) return fallback;
  return Math.min(page, MAX_PAGE);
}

function sanitizeLimit(value, fallback = 50, max = MAX_LIMIT) {
  const limit = Number.parseInt(value, 10);
  if (!Number.isFinite(limit) || limit < 1) return fallback;
  return Math.min(limit, max);
}

function paginationSkip(page, limit) {
  const safePage = sanitizePage(page, 1);
  const safeLimit = sanitizeLimit(limit, 50);
  return (safePage - 1) * safeLimit;
}

export { sanitizePage, sanitizeLimit, paginationSkip, MAX_PAGE, MAX_LIMIT };
