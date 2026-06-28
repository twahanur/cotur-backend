import express, { Application, Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import globalErrorHandler from "./middlewares/globalErrorHandler";
import ApiError from "./utils/ApiError";

// Import modular routes
import { AuthRoutes } from "./modules/auth/auth.routes";
import { UserRoutes } from "./modules/users/user.routes";
import { AgentRoutes } from "./modules/agents/agent.routes";
import { CustomerRoutes } from "./modules/customers/customer.routes";
import { CustomerHistoryRoutes } from "./modules/customer-history/customerHistory.routes";
import { TargetRoutes } from "./modules/targets/target.routes";
import { AuditLogRoutes } from "./modules/audit-logs/auditLog.routes";
import { DashboardRoutes } from "./modules/dashboard/dashboard.routes";
import { ExportRoutes } from "./modules/export/export.routes";

const app: Application = express();

// Apply security headers
app.use(helmet());

// Cross-Origin Resource Sharing
app.use(
  cors({
    origin: true, // Allow client dynamically, or specify domains in production
    credentials: true,
  }),
);

// Body parsers
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Rate limiting (apply globally but with relaxed rules; stricter rules applied on OTP routes)
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500, // limit each IP to 500 requests per windowMs
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message:
      "Too many requests from this IP, please try again after 15 minutes",
  },
});
app.use(globalLimiter);
// Health check endpoint
app.get("/health", (req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: "Cotur Backend API is healthy and running",
    timestamp: new Date(),
  });
});

// Mount API routes
app.use("/api/v1/auth", AuthRoutes);
app.use("/api/v1/users", UserRoutes);
app.use("/api/v1/agents", AgentRoutes);
app.use("/api/v1/customers", CustomerRoutes);
app.use("/api/v1/customer-histories", CustomerHistoryRoutes);
app.use("/api/v1/targets", TargetRoutes);
app.use("/api/v1/audit-logs", AuditLogRoutes);
app.use("/api/v1/dashboard", DashboardRoutes);
app.use("/api/v1/export", ExportRoutes);

// Handle unknown route 404s
app.use((req: Request, res: Response, next: NextFunction) => {
  next(new ApiError(404, `API Route not found: ${req.originalUrl}`));
});

// Centralized error handler
app.use(globalErrorHandler);

export default app;
