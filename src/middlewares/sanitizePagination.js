import { sanitizeLimit, sanitizePage } from "../utils/pagination.js";

function sanitizePagination(req, _res, next) {
  const query = req.query;
  if (!query || typeof query !== "object") return next();

  if (Object.prototype.hasOwnProperty.call(query, "page")) {
    query.page = String(sanitizePage(query.page, 1));
  }
  if (Object.prototype.hasOwnProperty.call(query, "limit")) {
    query.limit = String(sanitizeLimit(query.limit, 50));
  }
  return next();
}

export { sanitizePagination };
