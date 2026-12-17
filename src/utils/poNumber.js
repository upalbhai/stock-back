import { Counter } from "../models/Counter.js";

export async function getNextPoNumber(businessId) {
  const year = new Date().getFullYear();
  const counter = await Counter.findOneAndUpdate(
    { _id: `po:${year}:${businessId}` },
    { $inc: { seq: 1 } },
    { upsert: true, new: true }
  );
  return `PO-${year}-${String(counter.seq).padStart(4, "0")}`;
}
