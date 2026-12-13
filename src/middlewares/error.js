import { logger } from "../utils/logger.js";

function clientStatus(err) {
  const raw = Number(err.status || err.statusCode);
  if (!Number.isFinite(raw) || raw < 400 || raw > 599) return 500;
  return raw;
}

function errorHandler(err, _req, res, _next) {
  let status = clientStatus(err);
  let message = typeof err.message === "string" && err.message
    ? err.message
    : "Internal server error";

  if (err.code === 11000) {
    status = 409;
    const keys = Object.keys(err.keyValue || {});
    if (keys.length > 0) {
      const field = keys[0];
      const val = err.keyValue[field];
      message = `A record with ${field} "${val}" already exists.`;
    } else {
      message = "A duplicate record already exists.";
    }
  } else if (err.name === "CastError" || err.name === "BSONError") {
    status = 400;
    message = "Invalid request";
  }

  if (status >= 500) {
    logger.error(err.message || message, err);
    status = 500;
    message = "Internal server error";
  }

  res.status(status).json({ message });
}
export {
  errorHandler
};
