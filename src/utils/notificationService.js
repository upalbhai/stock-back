import { Notification } from "../models/Notification.js";
import { emitToUser } from "./socketEmitter.js";
import { logger } from "./logger.js";
import { User } from "../models/User.js";

/**
 * Create and emit a single notification.
 */
export async function notify({ businessId, recipientId, type, title, body, metadata, link }) {
  try {
    const notification = await Notification.create({
      businessId,
      recipientId,
      type,
      title,
      body,
      metadata,
      link
    });

    emitToUser(recipientId, "notification:new", notification);
    return notification;
  } catch (err) {
    logger.error("Failed to create notification", err);
  }
}

/**
 * Bulk notify active users in a business (defaults to owners & managers, optionally excluding actor).
 */
export async function notifyBusiness({
  businessId,
  type,
  title,
  body,
  metadata,
  link,
  excludeUserId,
  roles = ["owner", "manager"]
}) {
  try {
    const query = { businessId, isActive: true };
    if (Array.isArray(roles) && roles.length > 0) {
      query.role = { $in: roles };
    }
    if (excludeUserId) {
      query._id = { $ne: excludeUserId };
    }
    
    const users = await User.find(query).select("_id").lean();
    
    if (users.length === 0) return;
    
    const notifications = users.map(u => ({
      businessId,
      recipientId: u._id,
      type,
      title,
      body,
      metadata,
      link
    }));
    
    const inserted = await Notification.insertMany(notifications, { ordered: false });
    
    inserted.forEach(notification => {
      emitToUser(notification.recipientId.toString(), "notification:new", notification);
    });
    
    return inserted;
  } catch (err) {
    logger.error("Failed to bulk create notifications", err);
  }
}
