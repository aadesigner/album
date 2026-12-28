import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import configRouter from "./config";
import categoriesRouter from "./categories";
import templatesRouter from "./templates";
import settingsRouter from "./settings";
import projectsRouter from "./projects";
import ordersRouter from "./orders";
import uploadsRouter from "./uploads";
import adminRouter from "./admin";
import marketingPagesRouter from "./marketingPages";
import geoRouter from "./geo";
import analyticsRouter from "./analytics";
import designsRouter from "./designs";

import { verifyAccessToken } from "../lib/auth";
import { extractUploadFilenamesFromText, hasDeviceOnlyImage } from "../lib/uploadCleanup";
import { scheduleAdminUploadProtection } from "../lib/sharedUploads";

const router: IRouter = Router();

const ADMIN_CONTENT_WRITE = /^\/admin\/(?:settings|categories|subcategories|templates|layouts|pages)(?:\/|$)/;
router.use((req, res, next) => {
  if ((req.method === "POST" || req.method === "PATCH" || req.method === "PUT") && ADMIN_CONTENT_WRITE.test(req.path)) {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? verifyAccessToken(header.slice(7)) : null;
    if (token?.role === "admin" && hasDeviceOnlyImage(req.body)) {
      res.status(400).json({ error: "An image was not uploaded to the server. Upload it again before saving." });
      return;
    }
    res.on("finish", () => {
      if (res.statusCode >= 400 || !req.body) return;
      if (extractUploadFilenamesFromText(JSON.stringify(req.body)).length) scheduleAdminUploadProtection();
    });
  }
  next();
});

router.use(healthRouter);
router.use(authRouter);
router.use(configRouter);
router.use(categoriesRouter);
router.use(templatesRouter);
router.use(settingsRouter);
router.use(projectsRouter);
router.use(ordersRouter);
router.use(uploadsRouter);
router.use(marketingPagesRouter);
router.use(adminRouter);
router.use(geoRouter);
router.use(analyticsRouter);
router.use(designsRouter);

export default router;
