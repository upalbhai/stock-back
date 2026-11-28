import { successResponse } from "../utils/successResponse.js";
import { errorResponse } from "../utils/errorResponse.js";
import bcrypt from "bcryptjs";
import { v4 as uuidv4 } from "uuid";
import jwt from "jsonwebtoken";

import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { Invite } from "../models/Invite.js";
import { Role } from "../models/Role.js";
import { AuditLog } from "../models/AuditLog.js";
import { AgentProfile } from "../models/AgentProfile.js";
import { canAssignPermissions, mergePermissions } from "../utils/permissions.js";
import mailer from "../utils/mailer.js";
import { assertCanAddStaff } from "../utils/planLimits.js";
import { getIO } from "../config/socket.js";

async function listUsers(req, res, next) {
  try {
    let businessId = null;
    if (req.user.role === "superadmin") {
      if (req.query.businessId && req.query.businessId !== "all") {
        businessId = req.query.businessId;
      }
    } else {
      businessId = req.user.businessId;
    }
    const { outletId, role, isActive, search } = req.query;
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 100;
    const skip = (page - 1) * limit;

    const query = {};
    if (businessId) query.businessId = businessId;
    if (outletId) query.outletIds = outletId;
    if (role && role !== "all") {
      if (role === "staff") {
        query.role = { $in: ["manager", "cashier", "staff"] };
      } else {
        query.role = role;
      }
    }

    if (search && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const matchingProfiles = await AgentProfile.find({
        agentCode: { $regex: escaped, $options: "i" }
      }).select("userId").lean();
      const agentUserIdsFromCode = matchingProfiles.map((p) => p.userId);

      query.$or = [
        { name: { $regex: escaped, $options: "i" } },
        { email: { $regex: escaped, $options: "i" } },
        { phone: { $regex: escaped, $options: "i" } }
      ];
      if (agentUserIdsFromCode.length > 0) {
        query.$or.push({ _id: { $in: agentUserIdsFromCode } });
      }
    }

    if (isActive !== void 0 && isActive !== "all") {
      query.isActive = isActive === "true" || isActive === true;
    } else if (req.user.role !== "superadmin" && isActive === void 0) {
      query.isActive = true;
    }

    const [users, total] = await Promise.all([
      User.find(query)
        .select("-passwordHash -inviteToken")
        .populate("roleId", "name permissions")
        .populate("businessId", "name code email phone subscriptionStatus")
        .populate("outletIds", "name code")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(query)
    ]);

    const agentUserIds = users.filter((u) => u.role === "agent").map((u) => u._id);
    if (agentUserIds.length > 0) {
      const agentProfiles = await AgentProfile.find({ userId: { $in: agentUserIds } }).lean();
      const profileMap = new Map(agentProfiles.map((p) => [p.userId.toString(), p]));
      for (const u of users) {
        if (u.role === "agent") {
          u.agentProfile = profileMap.get(u._id.toString()) || null;
        }
      }
    }

    return successResponse({
      res: res,

      data: {
        users
      },
      meta: {
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit)
        }
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function getUser(req, res, next) {
  try {
    const query = { _id: req.params.id };
    if (req.user.role !== "superadmin") {
      query.businessId = req.user.businessId;
    }
    const user = await User.findOne(query)
      .select("-passwordHash -inviteToken")
      .populate("roleId", "name permissions outletScope outletIds")
      .populate("businessId", "name code email phone subscriptionStatus")
      .populate("outletIds", "name code")
      .lean();

    if (!user) return errorResponse({
      res: res,
      statusCode: 404,
      message: "User not found"
    });

    if (user.role === "agent") {
      user.agentProfile = await AgentProfile.findOne({ userId: user._id }).lean();
    }

    return successResponse({
      res: res,

      data: {
        user
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function createUser(req, res, next) {
  try {
    const canAdd = await assertCanAddStaff(req, res);
    if (!canAdd) return;

    const { businessId } = req.user;
    const { name, phone, email, role, roleId, outletIds, customPermissions } = req.body;

    const existingPhone = await User.findOne({ phone });
    if (existingPhone) return errorResponse({
      res: res,
      statusCode: 409,
      message: "Phone number already exists"
    });

    if (email) {
      const existingEmail = await User.findOne({ email: email.toLowerCase() });
      if (existingEmail) return errorResponse({
        res: res,
        statusCode: 409,
        message: "Email already exists"
      });
    }

    if (roleId) {
      const targetRole = await Role.findOne({ _id: roleId, businessId }).lean();
      if (!targetRole) return errorResponse({
        res: res,
        statusCode: 404,
        message: "Role not found"
      });
      const ok = await canAssignPermissions(req, targetRole.permissions);
      if (!ok) {
        return errorResponse({
          res: res,
          statusCode: 403,
          message: "Cannot assign role with permissions you don't have"
        });
      }
    }

    const user = await User.create({
      businessId,
      name,
      phone,
      email,
      role: role || "staff",
      roleId: roleId || null,
      outletIds: outletIds || [],
      customPermissions: customPermissions || [],
      passwordHash: null,
      emailVerified: false
    });

    if (email) {
      const loginLink = `${process.env.FRONTEND_URL || "http://localhost:3000"}/login`;
      try {
        await mailer.sendInviteEmail(email, loginLink, name); // reusing invite email template for welcome
      } catch (e) {
        console.warn("Failed to send welcome email", e.message);
      }
    }

    await AuditLog.create({
      businessId,
      actorId: req.user?.userId,
      module: "users",
      action: "create",
      targetType: "User",
      targetId: user._id,
      targetName: user.name,
      message: `Staff added: ${user.name}`,
      ip: req.ip
    });

    const clean = { ...user.toObject(), passwordHash: void 0 };
    return successResponse({
      res: res,
      statusCode: 201,

      data: {
        user: clean
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function updateUser(req, res, next) {
  try {
    const { businessId } = req.user;
    const allowed = ["name", "email", "role", "roleId", "outletIds", "isActive", "emailVerified", "customPermissions"];
    const update = {};
    for (const key of allowed) {
      if (req.body[key] !== void 0) update[key] = req.body[key];
    }

    if (req.body.password) {
      update.passwordHash = await bcrypt.hash(req.body.password, 10);
    }

    if (update.roleId) {
      const targetRole = await Role.findOne({ _id: update.roleId, businessId }).lean();
      if (!targetRole) return errorResponse({
        res: res,
        statusCode: 404,
        message: "Role not found"
      });
      const ok = await canAssignPermissions(req, targetRole.permissions);
      if (!ok) {
        return errorResponse({
          res: res,
          statusCode: 403,
          message: "Cannot assign role with permissions you don't have"
        });
      }
    }

    const userQuery = { _id: req.params.id };
    if (req.user.role !== "superadmin") {
      userQuery.businessId = businessId;
    }

    const shouldPushPermissions = ["role", "roleId", "customPermissions", "outletIds", "isActive"].some(
      (k) => update[k] !== void 0
    );

    let query = User.findOneAndUpdate(
      userQuery,
      { $set: update },
      { new: true }
    ).select("-passwordHash -inviteToken");

    if (shouldPushPermissions) {
      query = query.populate("roleId", "permissions");
    }

    const user = await query;

    if (!user) return errorResponse({
      res: res,
      statusCode: 404,
      message: "User not found"
    });

    if (shouldPushPermissions) {
      try {
        const mergedPermissions = mergePermissions(user.roleId?.permissions, user.customPermissions);
        getIO().to(`user:${user._id}`).emit("user:permissions-updated", {
          userId: user._id.toString(),
          role: user.role,
          roleId: user.roleId?._id?.toString() || null,
          customPermissions: user.customPermissions || [],
          permissions: mergedPermissions,
          outletIds: (user.outletIds || []).map((id) => id.toString()),
          isActive: user.isActive
        });
      } catch {
        // Socket.IO may not be initialized in isolated test runs
      }
    }

    return successResponse({
      res: res,

      data: {
        user
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function deleteUser(req, res, next) {
  try {
    const { businessId } = req.user;
    const deleteQuery = { _id: req.params.id };
    if (req.user.role !== "superadmin") {
      deleteQuery.businessId = businessId;
    }
    const user = await User.findOneAndUpdate(
      deleteQuery,
      { $set: { isActive: false } },
      { new: true }
    );
    if (!user) return errorResponse({
      res: res,
      statusCode: 404,
      message: "User not found"
    });

    try {
      getIO().to(`user:${user._id}`).emit("user:permissions-updated", {
        userId: user._id.toString(),
        isActive: false
      });
    } catch {
      // Socket.IO may not be initialized in isolated test runs
    }

    return successResponse({
      res: res,
      message: "User deactivated"
    });
  } catch (error) {
    return next(error);
  }
}

async function createInvite(req, res, next) {
  try {
    const { businessId } = req.user;
    const { outletIds, roleId, role, name, phone, email, customPermissions } = req.body;

    if (roleId) {
      const targetRole = await Role.findOne({ _id: roleId, businessId }).lean();
      if (!targetRole) return errorResponse({
        res: res,
        statusCode: 404,
        message: "Role not found"
      });
      const ok = await canAssignPermissions(req, targetRole.permissions);
      if (!ok) {
        return errorResponse({
          res: res,
          statusCode: 403,
          message: "Cannot invite with a role you can't assign"
        });
      }
    }

    const token = uuidv4();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const invite = await Invite.create({
      businessId,
      outletIds: outletIds || [],
      roleId,
      role: role || "staff",
      name,
      phone,
      email: email?.toLowerCase(),
      customPermissions: customPermissions || [],
      token,
      expiresAt,
      createdBy: req.user?.userId
    });

    const inviteLink = `${process.env.FRONTEND_URL || "http://localhost:3000"}/invite/${token}`;

    if (email) {
      try {
        await mailer.sendInviteEmail(email, inviteLink, name);
      } catch (e) {
        console.warn("Failed to send invite email", e.message);
      }
    }

    return successResponse({
      res: res,
      statusCode: 201,

      data: {
        invite,
        inviteLink
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function getInvite(req, res, next) {
  try {
    const invite = await Invite.findOne({ token: req.params.token, usedAt: null })
      .populate("businessId", "name logo")
      .populate("roleId", "name")
      .lean();

    if (!invite) return errorResponse({
      res: res,
      statusCode: 404,
      message: "Invite not found or already used"
    });
    if (new Date() > invite.expiresAt) return errorResponse({
      res: res,
      statusCode: 410,
      message: "Invite expired"
    });

    return successResponse({
      res: res,

      data: {
        invite,
        businessName: invite.businessId?.name
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function acceptInvite(req, res, next) {
  try {
    const invite = await Invite.findOne({ token: req.params.token, usedAt: null });
    if (!invite) return errorResponse({
      res: res,
      statusCode: 404,
      message: "Invite not found or already used"
    });
    if (new Date() > invite.expiresAt) return errorResponse({
      res: res,
      statusCode: 410,
      message: "Invite expired"
    });

    const { name, password } = req.body;
    const existingPhone = invite.phone ? await User.findOne({ phone: invite.phone }) : null;
    if (existingPhone) return errorResponse({
      res: res,
      statusCode: 409,
      message: "Phone number already registered on the platform"
    });
    const existingEmail = invite.email ? await User.findOne({ email: invite.email }) : null;
    if (existingEmail) return errorResponse({
      res: res,
      statusCode: 409,
      message: "Email already registered on the platform"
    });

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      businessId: invite.businessId,
      name,
      phone: invite.phone,
      email: invite.email,
      role: invite.role,
      roleId: invite.roleId || null,
      outletIds: invite.outletIds || [],
      customPermissions: invite.customPermissions || [],
      passwordHash,
      emailVerified: !!invite.email
    });

    invite.usedAt = new Date();
    invite.usedBy = user._id;
    await invite.save();

    await AuditLog.create({
      businessId: invite.businessId,
      actorId: user._id,
      actorName: user.name,
      actorRole: user.role,
      module: "auth",
      action: "register",
      message: `Staff accepted invite: ${user.name} (${invite.role})`,
      ip: req.ip,
      userAgent: req.headers["user-agent"]
    });

    const jwtToken = jwt.sign(
      {
        userId: user._id.toString(),
        role: user.role,
        businessId: invite.businessId.toString(),
        outletId: invite.outletIds?.[0]?.toString() || "",
        outletIds: invite.outletIds?.map((id) => id.toString()) || []
      },
      env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    return successResponse({
      res: res,
      statusCode: 201,

      data: {
        token: jwtToken,

        user: {
          id: user._id,
          name: user.name,
          role: user.role,
          businessId: invite.businessId,
          outletId: invite.outletIds?.[0] || null,
          outletIds: invite.outletIds || []
        }
      }
    });
  } catch (error) {
    return next(error);
  }
}

async function changeUserPassword(req, res, next) {
  try {
    const { businessId } = req.user;
    const { newPassword } = req.body;
    
    const user = await User.findOne({ _id: req.params.id, businessId });
    if (!user) return errorResponse({
      res: res,
      statusCode: 404,
      message: "User not found"
    });

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    await user.save();

    await AuditLog.create({
      businessId,
      actorId: req.user?.userId,
      module: "users",
      action: "change_user_password",
      targetType: "User",
      targetId: user._id,
      targetName: user.name,
      message: `Password changed by owner for staff: ${user.name}`,
      ip: req.ip
    });

    return successResponse({
      res: res,
      message: "Password updated successfully"
    });
  } catch (error) {
    return next(error);
  }
}

export {
  acceptInvite,
  changeUserPassword,
  createInvite,
  createUser,
  deleteUser,
  getInvite,
  getUser,
  listUsers,
  updateUser
};
