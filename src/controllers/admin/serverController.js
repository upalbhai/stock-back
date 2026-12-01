import { successResponse } from "../../utils/successResponse.js";
import { errorResponse } from "../../utils/errorResponse.js";
import { getServerDiagnostics, runServerCleanup } from "../../services/server/serverMonitorService.js";

export async function getServerStatus(req, res, next) {
  try {
    const diagnostics = await getServerDiagnostics();
    return successResponse({ res, data: diagnostics });
  } catch (error) {
    return next(error);
  }
}

export async function triggerServerCleanup(req, res, next) {
  try {
    const { action } = req.body;
    const outcome = await runServerCleanup(action, {
      actorId: req.user?.userId,
      ip: req.ip
    });
    const diagnostics = await getServerDiagnostics();
    return successResponse({
      res,
      message: outcome.summary,
      data: { outcome, diagnostics }
    });
  } catch (error) {
    if (error.statusCode) {
      return errorResponse({ res, statusCode: error.statusCode, message: error.message });
    }
    return next(error);
  }
}
