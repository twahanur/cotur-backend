import { CookieOptions, Request, Response } from "express";
import catchAsync from "../../utils/catchAsync";
import sendResponse from "../../utils/sendResponse";
import { AuthService } from "./auth.service";
import { logActivity } from "../../middlewares/audit.middleware";
import { env } from "../../config/env";
import ApiError from "../../utils/ApiError";

const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "strict",
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days matching token
};

const login = catchAsync(async (req: Request, res: Response) => {
  const { email, password } = req.body;
  
  try {
    const result = await AuthService.login(email, password);

    // Set refresh token cookie
    res.cookie("refreshToken", result.refreshToken, cookieOptions);

    // Log Successful Login
    await logActivity(req, {
      userId: result.user.id,
      userName: result.user.fullName,
      role: result.user.role,
      action: "LOGIN_SUCCESS",
      module: "AUTH",
      metadata: { email },
    });

    sendResponse(res, {
      statusCode: 200,
      success: true,
      message: "Logged in successfully",
      data: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        user: result.user,
      },
    });
  } catch (error: any) {
    // Log Failed Login
    await logActivity(req, {
      action: "LOGIN_FAILED",
      module: "AUTH",
      metadata: { email, reason: error.message || "Unknown error" },
    });
    throw error;
  }
});

const logout = catchAsync(async (req: Request, res: Response) => {
  const refreshToken = req.cookies.refreshToken || req.headers.authorization;

  if (refreshToken) {
    await AuthService.logout(refreshToken);
  }

  // Clear cookie
  res.clearCookie("refreshToken", {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
  });

  // Log Logout
  if (req.user) {
    await logActivity(req, {
      action: "LOGOUT",
      module: "AUTH",
    });
  }

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Logged out successfully",
  });
});

const refreshToken = catchAsync(async (req: Request, res: Response) => {
  const token = req.cookies.refreshToken || req.headers.authorization;

  if (!token) {
    throw new ApiError(400, "Refresh token is missing");
  }

  const result = await AuthService.rotateTokens(token);

  // Set new refresh token cookie
  res.cookie("refreshToken", result.refreshToken, cookieOptions);

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Access token refreshed successfully",
    data: {
      accessToken: result.accessToken,
    },
  });
});

const changePassword = catchAsync(async (req: Request, res: Response) => {
  const { oldPassword, newPassword } = req.body;
  const userId = req.user!.userId;

  await AuthService.changePassword(userId, oldPassword, newPassword);

  // Clear cookie since old sessions are invalidated
  res.clearCookie("refreshToken", {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
  });

  // Log Password Change
  await logActivity(req, {
    action: "PASSWORD_CHANGE",
    module: "AUTH",
  });

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Password changed successfully. Please log in again.",
  });
});

const forgotPassword = catchAsync(async (req: Request, res: Response) => {
  const { method, target } = req.body;

  await AuthService.forgotPassword(method, target);

  // Log OTP Sent
  await logActivity(req, {
    action: "OTP_SENT",
    module: "AUTH",
    metadata: { method, target },
  });

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: `Verification OTP sent to your ${method.toLowerCase()}`,
  });
});

const verifyResetOtp = catchAsync(async (req: Request, res: Response) => {
  const { method, target, code } = req.body;

  await AuthService.verifyResetOtp(method, target, code);

  // Log OTP Verified
  await logActivity(req, {
    action: "OTP_VERIFIED",
    module: "AUTH",
    metadata: { method, target },
  });

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "OTP verified successfully. You may now reset your password.",
  });
});

const resetPassword = catchAsync(async (req: Request, res: Response) => {
  const { target, code, newPassword } = req.body;

  await AuthService.resetPassword(target, code, newPassword);

  // Log Password Reset
  await logActivity(req, {
    action: "PASSWORD_RESET",
    module: "AUTH",
    metadata: { target },
  });

  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: "Password reset successfully. You can now login with your new password.",
  });
});

export const AuthController = {
  login,
  logout,
  refreshToken,
  changePassword,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
};
