import express from "express";
import { protect } from "../../middlewares/authMiddleware.js";
import {
  getNotifications,
  markAllAsRead,
  markAsRead,
} from "./notification.controller.js";

const router = express.Router();

router.use(protect);

router.get("/", getNotifications);
router.patch("/read-all", markAllAsRead);
router.patch("/:id/read", markAsRead);

export default router;
