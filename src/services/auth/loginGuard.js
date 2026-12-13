import bcrypt from "bcryptjs";
import { User } from "../../models/User.js";
import { errorResponse } from "../../utils/errorResponse.js";

const FAILURES_PER_LOCK = 5;
const LOCK_STEPS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
const memoryFailures = new Map();
let dummyHash = null;

function lockDurationMs(failures) {
  if (failures < FAILURES_PER_LOCK) return 0;
  const index = Math.min(Math.floor(failures / FAILURES_PER_LOCK), LOCK_STEPS_MS.length) - 1;
  return LOCK_STEPS_MS[Math.max(0, index)];
}

function applyFailure(previous, now = Date.now()) {
  const failures = (previous?.failures || 0) + 1;
  let lockUntil = previous?.lockUntil > now ? previous.lockUntil : 0;
  if (failures % FAILURES_PER_LOCK === 0) {
    lockUntil = now + lockDurationMs(failures);
  }
  return { failures, lockUntil };
}

function retryAfterSeconds(lockUntil, now = Date.now()) {
  if (!lockUntil || lockUntil <= now) return 0;
  return Math.ceil((lockUntil - now) / 1000);
}

function getDummyHash() {
  if (!dummyHash) {
    dummyHash = bcrypt.hashSync("login-timing-placeholder", 10);
  }
  return dummyHash;
}

function sendLocked(res, retryAfter) {
  const seconds = Math.max(1, retryAfter || 1);
  res.set("Retry-After", String(seconds));
  return errorResponse({
    res,
    statusCode: 429,
    message: "Too many failed attempts. Try again later.",
  });
}

async function obscurePasswordCheck(password) {
  await bcrypt.compare(String(password ?? ""), getDummyHash());
}

function memoryLockRetry(email, now = Date.now()) {
  return retryAfterSeconds(memoryFailures.get(email)?.lockUntil, now);
}

function recordMemoryFailure(email, now = Date.now()) {
  const next = applyFailure(memoryFailures.get(email), now);
  memoryFailures.set(email, next);
  if (memoryFailures.size > 5000) {
    const oldest = memoryFailures.keys().next().value;
    memoryFailures.delete(oldest);
  }
  return retryAfterSeconds(next.lockUntil, now);
}

function clearMemoryFailure(email) {
  memoryFailures.delete(email);
}

function accountLockRetry(user, now = Date.now()) {
  if (!user?.lockUntil) return 0;
  return retryAfterSeconds(new Date(user.lockUntil).getTime(), now);
}

async function recordAccountFailure(user, now = Date.now()) {
  const next = applyFailure({
    failures: user.failedLoginAttempts || 0,
    lockUntil: user.lockUntil ? new Date(user.lockUntil).getTime() : 0,
  }, now);
  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        failedLoginAttempts: next.failures,
        lockUntil: next.lockUntil ? new Date(next.lockUntil) : null,
      },
    }
  );
  return retryAfterSeconds(next.lockUntil, now);
}

async function clearAccountFailure(user, email) {
  clearMemoryFailure(email);
  if (!user?.failedLoginAttempts && !user?.lockUntil) return;
  await User.updateOne(
    { _id: user._id },
    { $set: { failedLoginAttempts: 0, lockUntil: null } }
  );
}

export {
  FAILURES_PER_LOCK,
  lockDurationMs,
  applyFailure,
  sendLocked,
  obscurePasswordCheck,
  memoryLockRetry,
  recordMemoryFailure,
  clearMemoryFailure,
  accountLockRetry,
  recordAccountFailure,
  clearAccountFailure,
};
